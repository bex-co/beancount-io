"""The `bea` console script: Ctrl-C at any point is the documented silent exit 130.

`cli.main` turns an interrupt into exit 130 once the root group invokes a
command. Before that, Python imports the command modules and Typer builds
the command tree, which together take most of a warm start (about 70 ms) and
longer on a cold one. A Ctrl-C landing there reached the interpreter's default
handler, which printed a coloured `KeyboardInterrupt` traceback and died of
SIGINT (w5/342). This wrapper owns that window; it imports nothing heavy
itself, so startup time is unchanged.

It also owns the interpreter's optimisation level. bea's help, its completion
candidates and `bea ask`'s tool contract are written as docstrings, which
Typer and pydantic-ai read, and `-OO` (`PYTHONOPTIMIZE=2`) drops them: bea
printed bare command names and sent the model tools with empty descriptions
(w1/507). Under that level only, `main` runs the same command again without
it, before anything else is imported.
"""

from __future__ import annotations

import sys

#: Marks the run `main` started again, so a level it cannot lower never loops.
_RESTARTED = "_BEA_RESTARTED_WITHOUT_OO"


def main() -> None:
    import os

    try:
        restarted = os.environ.pop(_RESTARTED, None) is not None
        if sys.flags.optimize >= 2 and not restarted:
            _restart_with_docstrings()
        if "_BEA_COMPLETE" in os.environ:
            # Typer renders each fish candidate's help through Rich at the terminal
            # width, and a completion process has no terminal: help wrapped onto
            # lines without a tab, which fish offered as candidates (w5/421).
            os.environ["TERMINAL_WIDTH"] = "100000"
        from cli.engine.launch import own_process
        from cli.main import app

        own_process()
        app()
    except KeyboardInterrupt:
        sys.exit(130)


def _restart_with_docstrings() -> None:
    """Run this command again in this interpreter, without `-OO` or `PYTHONOPTIMIZE`.

    On POSIX the process is replaced, so its streams, signals and exit status
    stay the command's own. Windows has no such exec: a child runs and its
    status is this process's. Returns only when the command line cannot be
    rebuilt or the interpreter cannot be started; bea then runs here as it is.
    """
    import os

    argv = _command_without_optimize(sys.orig_argv, sys.argv)
    if argv is None or not sys.executable:
        return
    env = {name: value for name, value in os.environ.items() if name != "PYTHONOPTIMIZE"}
    env[_RESTARTED] = "1"
    if os.name != "nt":
        try:
            os.execve(sys.executable, [sys.executable, *argv], env)
        except OSError:
            return
    import subprocess

    try:
        child = subprocess.Popen([sys.executable, *argv], env=env)
    except OSError:
        return
    while True:
        try:
            sys.exit(child.wait())
        except KeyboardInterrupt:
            # The console delivers Ctrl-C to the child too; its exit, 130, is the answer.
            continue


def _command_without_optimize(orig_argv: list[str], argv: list[str]) -> list[str] | None:
    """The interpreter's arguments with every `-O` removed, or None when they cannot be told apart.

    `orig_argv` is the interpreter's whole command line; `argv` ends with the
    same arguments, after the script or `-c`/`-m` operand that sits where its
    first item is.
    """
    split = len(orig_argv) - len(argv)
    if split < 1 or orig_argv[split + 1 :] != argv[1:]:
        return None
    options: list[str] = []
    takes_value = False
    for option in orig_argv[1:split]:
        if takes_value or not option.startswith("-") or option.startswith("--"):
            options.append(option)
            takes_value = False
            continue
        letters = ""
        for index, letter in enumerate(option[1:], start=1):
            if letter in "cmWX":
                # These take a value: the rest of the cluster, or the next
                # argument when nothing follows the letter.
                letters += option[index:]
                takes_value = index == len(option) - 1
                break
            if letter != "O":
                letters += letter
        if letters:
            options.append("-" + letters)
    return [*options, *orig_argv[split:]]
