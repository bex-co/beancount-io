"""Completion callbacks with an explicit shell when detection is unavailable."""

import os
import re
import subprocess
from collections.abc import Callable, Iterable
from pathlib import Path
from typing import Any, NoReturn

from typer._completion_classes import BashComplete, ZshComplete

from cli.errors import BeaError, UsageError

_SHELLS = ("bash", "zsh", "fish", "powershell", "pwsh")

#: Execution policies under which PowerShell refuses an unsigned profile.
_POLICIES_BLOCKING_PROFILES = ("restricted", "allsigned")

#: `compinit` autoloads the installed file as the function `_bea` on the first
#: TAB. Typer's script only registers the completer for the TABs after it, so
#: that first one offered nothing (w1/682). Read by `eval` instead, the script
#: is in no such function; `-` keeps `setopt nounset` quiet there. `compdef`
#: has just put the completer in `_comps`.
_ZSH_AUTOLOADED = """

if [[ "${funcstack[1]-}" == "_%(program)s" ]]; then
  "${_comps[%(program)s]}" "$@"
fi"""

#: What `.zshrc` needs, as Typer writes it: an older installation is recognized.
_ZSH_LOAD = "fpath+=~/.zfunc; autoload -Uz compinit; compinit"
_ZSH_MENU = "zstyle ':completion:*' menu select"

#: A word readline made of the characters it splits at (`COMP_WORDBREAKS`).
_BASH_WORD_BREAK = re.compile(r"[=:]+")

_BASH_GLOB_ESCAPES = str.maketrans({"*": r"\*", "?": r"\?", "[": r"\["})


def fixed_values(values: Iterable[str] | Callable[[], Iterable[str]]) -> Callable[[str], list[str]]:
    """Shell completion for an option that takes one of a fixed set of words.

    Such options are plain strings validated by hand, so completion fell back
    to file names (w5/421). `values` may be a function, called only when a
    shell asks, so a vocabulary read from a catalog file costs nothing on a
    command line that is not being completed, and comes from the same file
    its validator reads (w1/483).
    """
    source = values if callable(values) else tuple(values)

    def complete(incomplete: str) -> list[str]:
        words = source() if callable(source) else source
        offered = [word for word in words if word.startswith(incomplete)]
        if os.environ.get("_BEA_COMPLETE") == "complete_bash":
            # Typer's bash script assigns `COMPREPLY=( $(...) )` unquoted, so
            # bash globbed a bare `*` into the folder's file names, and would
            # glob it again when the completed command ran. `\*` survives the
            # script and runs as a literal `*` (w1/404).
            return [word.translate(_BASH_GLOB_ESCAPES) for word in offered]
        return offered

    return complete


complete_shell = fixed_values(_SHELLS)

#: `--flag` on `add`, `update` and `list transaction` offers complete and
#: incomplete. Beancount's other one-character flags are accepted, but rarely
#: what a user is after; the listing filter gained it late (w1/412).
complete_transaction_flag = fixed_values(("*", "!"))


class _Bash(BashComplete):
    """bash 4 and later pass `--file=main.bean` as the words `--file`, `=` and `main.bean`.

    Parsed as three, `--file` took `=` and `main.bean` became the command, so
    TAB offered the top-level commands (w1/684). Account names split at `:`
    the same way. bash 3.2 passes the word whole.
    """

    def get_completion_args(self) -> tuple[list[str], str]:
        # bea's script puts one word on each line.
        words = os.environ["COMP_WORDS"].split("\n")
        current = cword = int(os.environ["COMP_CWORD"])
        whole = words[:1]
        for index in range(1, len(words)):
            word, before = words[index], words[index - 1]
            # An empty word is one the user has only just begun, after a space.
            if word and (_BASH_WORD_BREAK.fullmatch(word) or _BASH_WORD_BREAK.fullmatch(before)):
                whole[-1] += word
                current -= index <= cword
            else:
                whole.append(word)
        os.environ.update(COMP_WORDS="\n".join(whole), COMP_CWORD=str(current))
        return super().get_completion_args()


class _Zsh(ZshComplete):
    """zsh completes `--interval=mon` as one word, which no bare value matches (w1/684)."""

    def complete(self) -> str:
        offered = super().complete()
        _, word = self.get_completion_args()
        if word.startswith("--") and "=" in word:
            # The shell evaluates this: it sets the word up to its first `=`
            # aside, for the values and the file names alike.
            return f"compset -P 1 '--*='; {offered}"
        return offered


def register_shells() -> None:
    """Give Typer the shell protocols bea answers TAB with."""
    from typer._click.shell_completion import add_completion_class
    from typer.completion import get_completion_inspect_parameters

    get_completion_inspect_parameters()  # Registers Typer's own.
    add_completion_class(_Bash, "bash")
    add_completion_class(_Zsh, "zsh")


def _shell(ctx: Any) -> str:
    # The root parser has read all global flags before an eager callback runs,
    # so --shell works on either side of --show/--install-completion.
    shell = ctx.find_root().meta.get("completion_shell")
    if not shell:
        # Shellingham is supplied by Typer. Use its detector directly because
        # Typer has moved the private detection helper between releases.
        import shellingham

        try:
            shell = shellingham.detect_shell()[0]
        except (shellingham.ShellDetectionFailure, OSError):
            shell = None
    if not shell:
        raise UsageError(
            "Could not detect your shell. Specify one, for example: bea --shell zsh --show-completion. "
            f"Available shells: {', '.join(_SHELLS)}."
        )
    if shell not in _SHELLS:
        raise UsageError(f"Shell {shell!r} is not supported. Choose --shell from: {', '.join(_SHELLS)}.")
    return str(shell)


def show(ctx: Any, param: Any, value: bool) -> None:
    if value and not ctx.resilient_parsing:
        import typer

        typer.echo(_script(ctx, _shell(ctx)))
        raise typer.Exit


def install(ctx: Any, param: Any, value: bool) -> None:
    if value and not ctx.resilient_parsing:
        import typer
        from typer._completion_shared import install as install_files

        shell = _shell(ctx)
        script = _script(ctx, shell)
        if shell in ("powershell", "pwsh"):
            _install_powershell(shell, script)
        if shell == "zsh":
            path = _install_zsh(str(ctx.find_root().info_name), script)
        elif shell == "fish":
            path = _install_fish(str(ctx.find_root().info_name), script)
        else:
            _, path = install_files(shell=shell)
        typer.secho(f"{shell} completion installed in {path}", fg="green")
        typer.echo("Completion will take effect once you restart the terminal")
        raise typer.Exit


def _script(ctx: Any, shell: str) -> str:
    """The completion script that `show` prints and `install` writes."""
    from typer._completion_shared import get_completion_script

    name = str(ctx.find_root().info_name)
    variable = f"_{name.replace('-', '_').upper()}_COMPLETE"
    script = get_completion_script(prog_name=name, complete_var=variable, shell=shell)
    if shell == "zsh":
        script += _ZSH_AUTOLOADED % {"program": name}
    return script


def _install_zsh(name: str, script: str) -> Path:
    """Write the script to `~/.zfunc` and load it from the `.zshrc` zsh reads.

    That file is `$ZDOTDIR/.zshrc` when the variable is set. Typer's installer
    always edits `~/.zshrc`, which zsh then never opens (w1/683). The file is
    only appended to, so its content, mode and any symlink stay.
    """
    folder = Path(os.environ.get("ZDOTDIR") or Path.home())
    if not folder.is_absolute():
        raise UsageError(
            f"ZDOTDIR is {str(folder)!r}, which zsh looks up from whatever folder it starts in. "
            "Set it to an absolute path, then install completion again."
        )
    path = Path.home() / ".zfunc" / f"_{name}"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(script, encoding="utf-8")

    startup = folder / ".zshrc"
    missing = [_ZSH_LOAD]
    try:
        # Bytes: the file is the user's and may be in any encoding.
        present = startup.read_bytes() if startup.exists() else b""
        active = [line for line in present.splitlines() if not line.lstrip().startswith(b"#")]
        if any(_ZSH_LOAD.encode() in line for line in active):
            missing = []
        if b"zstyle" not in present:
            missing.append(_ZSH_MENU)
        if missing:
            folder.mkdir(parents=True, exist_ok=True)
            before = "" if not present else "\n" if present.endswith(b"\n") else "\n\n"
            with startup.open("ab") as file:
                file.write((before + "\n\n".join(missing) + "\n").encode())
    except OSError as exc:
        if _ZSH_LOAD not in missing:
            return path  # Only the menu style is left out; completion loads.
        raise BeaError(
            f"The zsh completion script is in {path}, but bea could not update {startup}: {exc.strerror}. "
            f"To load the script, add this line to that file yourself:\n  {_ZSH_LOAD}"
        ) from None
    return path


def _install_fish(name: str, script: str) -> Path:
    """Write the script where fish looks: under `$XDG_CONFIG_HOME`, else `~/.config`."""
    from cli.config import user_config_home

    path = user_config_home() / "fish" / "completions" / f"{name}.fish"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f"{script}\n", encoding="utf-8")
    return path


def _install_powershell(shell: str, script: str) -> NoReturn:
    """Add the script to the user's PowerShell profile and exit.

    Typer's installer first runs `Set-ExecutionPolicy Unrestricted -Scope
    CurrentUser`, which lets every unsigned script run for that user and says
    nothing about it (w1/687). The policy is the user's to change: bea reads
    it and prints the command when the profile cannot load under it.
    """
    import typer

    profile = _ask_powershell(shell, "echo $profile")
    if not profile:
        raise BeaError(f"{shell} did not report the path of its profile, so completion was not installed.")
    policy = _ask_powershell(shell, "Get-ExecutionPolicy")
    path = Path(profile)
    path.parent.mkdir(parents=True, exist_ok=True)
    present = path.read_text(encoding="utf-8", errors="replace") if path.is_file() else ""
    if script not in present:
        with path.open("a", encoding="utf-8") as file:
            # The profile's last line may lack its newline.
            file.write(f"\n{script}\n" if present else f"{script}\n")
    typer.secho(f"{shell} completion installed in {path}", fg="green")
    if policy.lower() in _POLICIES_BLOCKING_PROFILES:
        typer.echo(
            f"{shell} will not load that profile while its execution policy is {policy}, "
            "and bea does not change the policy.\n"
            "To let scripts written on this computer run unsigned, run this in "
            f"{shell}, then restart the terminal:\n"
            "  Set-ExecutionPolicy RemoteSigned -Scope CurrentUser"
        )
    else:
        typer.echo("Completion will take effect once you restart the terminal")
    raise typer.Exit


def _ask_powershell(shell: str, command: str) -> str:
    """What a new session of `shell` answers to `command`; empty when it fails."""
    # A session started with `-ExecutionPolicy` hands that policy to its
    # children in this variable; the next terminal will not have it.
    env = {key: value for key, value in os.environ.items() if key.upper() != "PSEXECUTIONPOLICYPREFERENCE"}
    try:
        answer = subprocess.run(
            [shell, "-NoProfile", "-Command", command], stdin=subprocess.DEVNULL, capture_output=True, env=env
        )
    except OSError as exc:
        raise UsageError(f"Cannot run {shell} to find its profile: {exc.strerror}.") from None
    if answer.returncode:
        return ""
    for encoding in ("utf-8", "cp1252"):
        try:
            return answer.stdout.decode(encoding).strip()
        except UnicodeDecodeError:
            continue
    return answer.stdout.decode("cp850").strip()
