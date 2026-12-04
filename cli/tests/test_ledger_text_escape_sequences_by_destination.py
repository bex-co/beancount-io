"""Ledger text keeps its escape sequences in data and off the terminal on every path (w1/491).

w5/245 set the rule for `query`: a pipe, a redirect and `-o` get the ledger's
exact bytes, and a terminal shows each control character as `\\xNN`. `format`
and report CSV printed raw to a terminal, and a redirected `list --details`
went through `typer.echo`, which deleted the CSI sequences from its payee.
"""

from __future__ import annotations

import os
import pty
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
ESC = "\x1b"
# Cursor up and erase line: it would wipe the line printed above it.
CSI = f"{ESC}[1A{ESC}[2K"
# An OSC window title, ended by BEL: click's ANSI stripping misses it.
OSC = f"{ESC}]0;PWNED\x07"
HEADER = f'2026-01-04 * "ACME{CSI}" "lunch{OSC}"'
LEDGER = f"""option "operating_currency" "USD"

2026-01-01 open Assets:Checking USD
2026-01-01 open Assets:Brokerage VTI
2026-01-01 open Expenses:Food USD
2026-01-01 open Income:Gains USD

{HEADER}
\tmemo: "note{CSI}"
  Expenses:Food  10.00 USD
  Assets:Checking

2026-01-12 * "Buy"
  Assets:Brokerage  10 VTI {{100 USD, "lot{CSI}"}}
  Assets:Checking  -1000 USD

2026-02-12 * "Sell"
  Assets:Brokerage  -4 VTI {{100 USD, "lot{CSI}"}} @ 120 USD
  Assets:Checking  480 USD
  Income:Gains
"""
FORMAT = ["format", "main.bean"]
REGISTER = ["--file", "main.bean", "report", "register", "Assets:Checking", "--format", "csv"]
GAINS = ["--file", "main.bean", "report", "capital-gains", "--format", "csv"]
DETAILS = ["--file", "main.bean", "list", "transaction", "--details"]
PRINT = ["--file", "main.bean", "query", "-f", "beancount", "PRINT"]
# Each command and a string of the ledger it carries as data.
EXPORTS = [
    pytest.param(FORMAT, HEADER, id="format"),
    pytest.param(REGISTER, f"ACME{CSI},lunch{OSC}", id="register-csv"),
    pytest.param(GAINS, f"lot{CSI}", id="capital-gains-csv"),
]
SCREENS = [*EXPORTS, pytest.param(DETAILS, HEADER, id="details")]


def _env(tmp_path: Path) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k not in {"COLUMNS", "CI"}}
    env.update(
        HOME=str(tmp_path / "home"),
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="xterm-256color",
    )
    return env


def _argv(tmp_path: Path, args: list[str]) -> list[str]:
    (tmp_path / "main.bean").write_text(LEDGER)
    return [sys.executable, "-m", "cli.main", *args]


def _piped(tmp_path: Path, args: list[str]) -> bytes:
    result = subprocess.run(
        _argv(tmp_path, args),
        env=_env(tmp_path),
        cwd=tmp_path,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        timeout=60,
    )
    assert result.returncode == 0, result.stderr.decode()
    return result.stdout


def _on_terminal(tmp_path: Path, args: list[str]) -> bytes:
    """Everything the command sends to a real pseudo-terminal on stdout."""
    master, slave = pty.openpty()
    try:
        process = subprocess.Popen(
            _argv(tmp_path, args),
            env=_env(tmp_path),
            cwd=tmp_path,
            stdin=subprocess.DEVNULL,
            stdout=slave,
            stderr=subprocess.PIPE,
        )
        os.close(slave)
        slave = -1
        chunks = []
        while True:
            try:
                chunk = os.read(master, 4096)
            except OSError:  # Linux reports the closed slave as EIO, macOS as EOF.
                break
            if not chunk:
                break
            chunks.append(chunk)
        _, stderr = process.communicate(timeout=60)
    finally:
        if slave >= 0:
            os.close(slave)
        os.close(master)
    assert process.returncode == 0, stderr.decode()
    return b"".join(chunks).replace(b"\r\n", b"\n")


def _shown(text: str) -> str:
    """The ledger's control characters as a terminal is meant to show them."""
    return text.replace(ESC, "\\x1b").replace("\x07", "\\x07")


@pytest.mark.parametrize(("args", "data"), EXPORTS)
def test_a_pipe_and_an_output_file_hold_the_same_verbatim_bytes(tmp_path: Path, args: list[str], data: str) -> None:
    piped = _piped(tmp_path, args)
    exported = tmp_path / "out.txt"
    assert _piped(tmp_path, [*args, "-o", str(exported)]) == b""

    assert data.encode() in piped
    assert exported.read_bytes() == piped


@pytest.mark.parametrize(("args", "data"), SCREENS)
def test_a_terminal_is_shown_the_escape_instead_of_receiving_it(tmp_path: Path, args: list[str], data: str) -> None:
    screen = _on_terminal(tmp_path, args)

    assert ESC.encode() not in screen
    assert b"\x07" not in screen
    assert _shown(data).encode() in screen
    # Nothing but the control characters changed: the terminal shows the piped
    # result line for line.
    assert screen.decode().splitlines() == _shown(_piped(tmp_path, args).decode()).splitlines()


def test_a_terminal_keeps_the_formatted_files_tabs(tmp_path: Path) -> None:
    # A tab cannot move the cursor back, and the file's own indentation is not
    # an oddity worth `\x09` on every line (w1/403).
    screen = _on_terminal(tmp_path, FORMAT)

    assert f'\tmemo: "{_shown(f"note{CSI}")}"'.encode() in screen
    assert b"\\x09" not in screen


def test_a_redirected_details_header_is_the_ledgers_own(tmp_path: Path) -> None:
    details = _piped(tmp_path, DETAILS).decode()
    printed = _piped(tmp_path, PRINT).decode()

    def header(text: str) -> list[str]:
        return [line for line in text.splitlines() if line.startswith("2026-01-04 ")]

    assert header(details) == header(printed) == [HEADER]
