"""`bea cloud login` shows its one-time code while it waits, wherever stdout goes (w1/679).

`bea cloud login | tee log` opened the browser page that asks for the code and
printed nothing: the code sat in stdout's buffer until the login had ended.
"""

from __future__ import annotations

import json
import os
import pty
import select
import subprocess
import sys
import termios
import threading
import time
from collections.abc import Iterator
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
WAITING = "Waiting for authorization (press Ctrl+C to cancel)...\n"

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="needs a POSIX pseudo-terminal")


@dataclass
class Stub:
    """The device-flow routes on loopback, pending until the test approves."""

    url: str = ""
    user_code: str = "BCDF-GHJK"
    polls: int = 0
    approved: threading.Event = field(default_factory=threading.Event)


@pytest.fixture
def stub() -> Iterator[Stub]:
    state = Stub()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: object) -> None:
            pass

        def _reply(self, body: dict[str, object]) -> None:
            data = json.dumps(body).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_POST(self) -> None:
            self.rfile.read(int(self.headers.get("Content-Length") or 0))
            if self.path.endswith("/consume"):
                self._reply({"token": "synthetic", "expireAt": "2099-01-01T00:00:00.000Z"})
            elif self.path.endswith("/poll"):
                state.polls += 1
                # A login nobody can approve ends as denied instead of hanging the test.
                pending = "PENDING" if state.polls < 10 else "DENIED"
                self._reply({"status": "AUTHORIZED" if state.approved.is_set() else pending})
            else:
                self._reply(
                    {
                        "deviceCode": "synthetic-device-code",
                        "userCode": state.user_code,
                        "expiresAt": "2099-01-01T00:00:00.000Z",
                        "pollIntervalSeconds": 1,
                    }
                )

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    state.url = f"http://127.0.0.1:{server.server_port}"
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield state
    server.shutdown()
    server.server_close()
    thread.join()


@dataclass
class Run:
    exit_code: int
    terminal: str
    stdout: str
    stderr: str


def _login(tmp_path: Path, stub: Stub, *, stdout: str, stderr: str) -> Run:
    """Log in with stdin on a PTY and each output there or in a file, approving once the terminal says it waits."""
    browser = tmp_path / "browser"
    browser.write_text(f'#!/bin/sh\necho "$1" >> "{tmp_path / "opened"}"\n')
    browser.chmod(0o755)
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.startswith(("BEA_", "PYTHON")) and k != "CI" and not k.lower().endswith("_proxy")
    }
    env.update(
        HOME=str(tmp_path),
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        BEA_API_URL=stub.url,
        BEA_DASHBOARD_URL=stub.url,
        BROWSER=f"{browser} %s",
        PYTHONPATH=str(ROOT / "src"),
        NO_COLOR="1",
    )
    master, slave = pty.openpty()
    attrs = termios.tcgetattr(slave)
    attrs[3] &= ~termios.ECHO
    termios.tcsetattr(slave, termios.TCSANOW, attrs)
    out_path, err_path = tmp_path / "out", tmp_path / "err"
    screen = b""
    try:
        with out_path.open("wb") as out, err_path.open("wb") as err:
            process = subprocess.Popen(
                [sys.executable, "-m", "cli.main", "cloud", "login"],
                cwd=tmp_path,
                env=env,
                stdin=slave,
                stdout=slave if stdout == "terminal" else out,
                stderr=slave if stderr == "terminal" else err,
                start_new_session=True,
            )
        os.close(slave)
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            exited = process.poll() is not None
            if select.select([master], [], [], 0.1)[0]:
                try:
                    chunk = os.read(master, 4096)
                except OSError:  # Linux: EIO once the child has closed the terminal.
                    break
                if not chunk:
                    break
                screen += chunk
            elif exited:
                break
            if WAITING.strip().encode() in screen or WAITING.strip().encode() in err_path.read_bytes():
                stub.approved.set()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
            raise AssertionError(f"bea cloud login did not end: {screen!r}") from None
    finally:
        os.close(master)
    return Run(process.returncode, screen.decode().replace("\r\n", "\n"), out_path.read_text(), err_path.read_text())


def _instructions(stub: Stub, code: str = "BCDF-GHJK") -> str:
    page = f"{stub.url}/auth/login/device"
    return f"\n  Your one-time code: {code}\n\nOpen {page} and enter the code to authorize this device.\n{WAITING}"


def test_a_redirected_stdout_holds_only_the_result(tmp_path: Path, stub: Stub) -> None:
    run = _login(tmp_path, stub, stdout="file", stderr="terminal")

    assert run.exit_code == 0, run.terminal
    assert run.terminal == _instructions(stub)
    assert run.stdout == "Logged in successfully.\n"
    assert (tmp_path / "opened").read_text() == f"{stub.url}/auth/login/device\n"


def test_a_redirected_stderr_leaves_the_code_on_the_terminal(tmp_path: Path, stub: Stub) -> None:
    run = _login(tmp_path, stub, stdout="terminal", stderr="file")

    assert run.exit_code == 0, run.stderr
    assert run.terminal == _instructions(stub) + "Logged in successfully.\n"
    assert run.stderr == ""


def test_both_redirected_writes_the_code_to_stderr_while_it_waits(tmp_path: Path, stub: Stub) -> None:
    """As under a wrapper that reads bea's output, or `2>&1 | tee log`."""
    run = _login(tmp_path, stub, stdout="file", stderr="file")

    assert run.exit_code == 0, run.stderr
    assert run.stderr == _instructions(stub)
    assert run.stdout == "Logged in successfully.\n"


def test_control_everything_on_the_terminal_reads_as_before(tmp_path: Path, stub: Stub) -> None:
    run = _login(tmp_path, stub, stdout="terminal", stderr="terminal")

    assert run.exit_code == 0, run.terminal
    assert run.terminal == _instructions(stub) + "Logged in successfully.\n"


def test_a_code_with_terminal_controls_is_escaped_on_one_line(tmp_path: Path, stub: Stub) -> None:
    stub.user_code = "BCDF\x1b[2K\r\nGHJK"

    run = _login(tmp_path, stub, stdout="file", stderr="terminal")

    assert run.exit_code == 0, run.terminal
    assert run.terminal == _instructions(stub, "BCDF\\x1b[2K GHJK")
