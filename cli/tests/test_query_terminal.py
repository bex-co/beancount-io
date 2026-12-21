"""The PTY helper's teardown outlasts a child that exits on its own (w1/461).

`QueryTerminal` kills the session it started unless the child has already
ended. A one-shot command's output ends as the child exits, so the check can
still see it running while the kill reaches a group whose leader has just
become a zombie. Darwin refuses that kill with EPERM, which failed the test
under load with `PermissionError`. It refuses it too while the leader is still
exiting and cannot be reaped yet (w4/m3/002).

The child's output is read here without `QueryTerminal.read`, whose `poll()`
can reap the child first, leaving no zombie to wait for.
"""

from __future__ import annotations

import errno
import os
import select
import subprocess
import sys
import time
from pathlib import Path

import pytest

from tests.query_terminal import QueryTerminal

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="POSIX terminals")


def _await_zombie(pid: int) -> None:
    """Return once `pid` has exited, leaving it unreaped."""
    state = ""
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        state = subprocess.run(
            ["ps", "-o", "stat=", "-p", str(pid)], capture_output=True, text=True, timeout=30
        ).stdout.strip()
        if state.startswith("Z"):
            return
        time.sleep(0.05)
    pytest.fail(f"process {pid} never became a zombie: {state!r}")


def _read_to_end(terminal: QueryTerminal) -> str:
    """The child's output up to the terminal's end of file, leaving the child unreaped."""
    screen = b""
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        if not select.select([terminal.fd], [], [], 0.1)[0]:
            continue
        try:
            chunk = os.read(terminal.fd, 8192)
        except OSError:  # The PTY reports EIO once the child has closed it.
            break
        if not chunk:
            break
        screen += chunk
    return screen.decode()


def test_teardown_survives_an_exit_between_the_check_and_the_kill(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    terminal = QueryTerminal(tmp_path, ["--version"])
    assert _read_to_end(terminal).startswith("bea ")
    _await_zombie(terminal.process.pid)
    # The check ran just before the exit: it saw the child running.
    real_poll = terminal.process.poll
    checked: list[bool] = []

    def poll() -> int | None:
        if not checked:
            checked.append(True)
            return None
        return real_poll()

    monkeypatch.setattr(terminal.process, "poll", poll)

    terminal.__exit__(None, None, None)

    assert checked, "teardown no longer checks before it kills"
    assert terminal.process.returncode == 0


def test_teardown_waits_for_a_leader_whose_exit_is_still_in_progress(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    terminal = QueryTerminal(tmp_path, ["--version"])
    assert _read_to_end(terminal).startswith("bea ")
    # Mid-exit, Darwin refuses the kill while the leader cannot be reaped yet,
    # so the checks on both sides of the refusal see it running.
    monkeypatch.setattr(terminal.process, "poll", lambda: None)
    refused: list[int] = []

    def refuse(pgid: int, signum: int) -> None:
        refused.append(pgid)
        raise PermissionError(errno.EPERM, os.strerror(errno.EPERM))

    monkeypatch.setattr(os, "killpg", refuse)

    terminal.__exit__(None, None, None)

    assert refused == [terminal.process.pid], "teardown no longer kills the session it started"
    assert terminal.process.returncode == 0
