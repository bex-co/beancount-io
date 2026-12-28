"""The first TAB in a new zsh completes from the installed script (w1/682).

`compinit` autoloads `~/.zfunc/_bea` as a function on the first TAB. Typer's
script only registered its completer there, so that TAB offered nothing and
the next one worked. These tests press TAB in a real zsh on a terminal, in a
home of their own.
"""

from __future__ import annotations

import os
import re
import select
import shlex
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

import pytest

if sys.platform == "win32":
    pytest.skip("needs a POSIX terminal", allow_module_level=True)

import fcntl
import pty
import termios

ROOT = Path(__file__).resolve().parents[1]
ZSH = shutil.which("zsh")

# The script names the program it was asked by, so it has to be called `bea`.
RUN = "from cli.main import app; app(prog_name='bea')"

PROMPT = "ready> "
ESCAPES = re.compile(r"\x1b\[[0-9;?]*[a-zA-Z]|\x1b[>=]|[\x07\r]")

# Completions installed on this machine: one may be bea's own, and `compinit`
# stops to ask about a folder that others can write.
OWN_FUNCTIONS_ONLY = "fpath=(${fpath:#*site-functions*})\n"

needs_zsh = pytest.mark.skipif(ZSH is None, reason="needs zsh")


class Home:
    """A folder that stands in for the user's, with `bea` on its PATH."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self.home = folder / "home"
        self.home.mkdir()
        self.installed = self.home / ".zfunc" / "_bea"
        programs = folder / "bin"
        programs.mkdir()
        bea = programs / "bea"
        bea.write_text(f'#!/bin/sh\nexec {shlex.quote(sys.executable)} -c {shlex.quote(RUN)} "$@"\n')
        bea.chmod(0o755)
        # An inherited FPATH would load the `_bea` installed on this machine.
        dropped = ("BEA_", "XDG_", "ZDOTDIR", "FPATH", "_BEA_", "_TYPER_")
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(dropped)}
        self.env.update(
            HOME=str(self.home),
            BEA_CONFIG_DIR=str(folder / "config"),
            XDG_CACHE_HOME=str(folder / "cache"),
            XDG_DATA_HOME=str(folder / "data"),
            BEA_NO_UPDATE_NOTIFIER="1",
            PYTHONPATH=str(ROOT / "src"),
            PATH=f"{programs}{os.pathsep}/usr/bin{os.pathsep}/bin",
            TERM="xterm",
        )

    def bea(self, *args: str) -> str:
        done = subprocess.run(
            [str(self.folder / "bin" / "bea"), *args],
            capture_output=True,
            text=True,
            env=self.env,
            cwd=self.folder,
            stdin=subprocess.DEVNULL,
        )
        assert done.returncode == 0, done.stderr
        return done.stdout


@pytest.fixture
def home(tmp_path: Path) -> Home:
    return Home(tmp_path)


class Zsh:
    """An interactive zsh on a terminal of its own."""

    def __init__(self, home: Home) -> None:
        assert ZSH is not None
        self.fd, slave = pty.openpty()
        try:
            self.process = subprocess.Popen(
                # `-d` skips the machine's own /etc/zshrc; ~/.zshrc is read.
                [ZSH, "-d", "-i"],
                cwd=home.folder,
                env=home.env,
                stdin=slave,
                stdout=slave,
                stderr=slave,
                start_new_session=True,
                preexec_fn=lambda: fcntl.ioctl(0, termios.TIOCSCTTY, 0),
            )
        finally:
            os.close(slave)
        self.screen = ""

    def __enter__(self) -> Zsh:
        try:
            # Assembled by the shell, so the echoed command is not taken for it.
            self.type(f"PS1='rea''{PROMPT[3:]}'\n")
            self.wait_for(PROMPT)
        except BaseException:
            self.__exit__()
            raise
        return self

    def __exit__(self, *_: object) -> None:
        # Darwin keeps a killed shell from exiting until its terminal closes.
        self.process.send_signal(signal.SIGKILL)
        os.close(self.fd)
        self.process.wait(timeout=30)

    def type(self, keys: str) -> None:
        self.screen = ""
        os.write(self.fd, keys.encode())

    def wait_for(self, pattern: str, timeout: float = 60) -> re.Match[str]:
        """The first match in what the shell drew since the last keys."""
        deadline = time.monotonic() + timeout
        while (found := re.search(pattern, ESCAPES.sub("", self.screen), re.DOTALL)) is None:
            left = deadline - time.monotonic()
            ready = left > 0 and select.select([self.fd], [], [], left)[0]
            assert ready, f"no {pattern!r} in {self.screen!r}"
            self.screen += os.read(self.fd, 65536).decode("utf-8", "replace")
        return found

    def after_one_tab(self) -> str:
        """The line `bea rep` as one press of TAB leaves it."""
        self.type("bea rep\t")
        # zsh reads these keys once the completion has ended, then prints the
        # line; the quotes tell that output from the echoed command.
        self.type('\x01print -r -- "line:" \x05:end\n')
        return self.wait_for(rf"line: (bea \w+) *:end.*{PROMPT}")[1]


@needs_zsh
def test_the_first_tab_completes_from_the_installed_file(home: Home) -> None:
    home.installed.parent.mkdir()
    (home.home / ".zshrc").write_text(OWN_FUNCTIONS_ONLY)
    home.installed.write_text("#compdef bea\n# an older installation\n")
    printed = home.bea("--shell", "zsh", "--install-completion")
    assert f"zsh completion installed in {home.installed}" in printed

    with Zsh(home) as shell:
        assert [shell.after_one_tab() for _ in range(3)] == ["bea report"] * 3


@needs_zsh
def test_the_first_tab_completes_after_eval(home: Home) -> None:
    (home.home / ".zshrc").write_text(
        f"{OWN_FUNCTIONS_ONLY}setopt nounset\nautoload -Uz compinit; compinit -u\n"
        'eval "$(bea --shell zsh --show-completion)"\n'
    )
    with Zsh(home) as shell:
        assert "parameter not set" not in shell.screen
        assert [shell.after_one_tab() for _ in range(2)] == ["bea report"] * 2


def test_the_installed_file_is_the_printed_script(home: Home) -> None:
    home.bea("--shell", "zsh", "--install-completion")
    assert home.installed.read_text().rstrip("\n") == home.bea("--shell", "zsh", "--show-completion").rstrip("\n")
