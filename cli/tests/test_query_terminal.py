"""The PTY helper's teardown outlasts a child that exits on its own (w1/461).

`QueryTerminal` kills the session it started unless the child has already
ended. A one-shot command's output ends as the child exits, so the check can
still see it running while the kill reaches a group whose leader has just
become a zombie. Darwin refuses that kill with EPERM, which failed the test
under load with `PermissionError`.
"""

from __future__ import annotations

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


def test_teardown_survives_an_exit_between_the_check_and_the_kill(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    terminal = QueryTerminal(tmp_path, ["--version"])
    assert terminal.read().startswith("bea ")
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
