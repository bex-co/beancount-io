"""Completion callbacks with an explicit shell when detection is unavailable."""

import os
from collections.abc import Callable, Iterable
from typing import Any

from cli.errors import UsageError

_SHELLS = ("bash", "zsh", "fish", "powershell", "pwsh")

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
        from typer import completion

        completion.show_callback(ctx, param, _shell(ctx))


def install(ctx: Any, param: Any, value: bool) -> None:
    if value and not ctx.resilient_parsing:
        from typer import completion

        completion.install_callback(ctx, param, _shell(ctx))
