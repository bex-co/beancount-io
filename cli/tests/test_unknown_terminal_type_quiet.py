"""A command that opens no session says nothing about the terminal type (w1/685).

`beanquery.shell` imports `readline` whatever it is imported for, and libedit's
prints "No entry for terminal type" on stderr as it loads under a `TERM` the
system does not know (kitty, Ghostty or Alacritty over ssh). Every one-shot
query said it, and every report: Fava's ledger module imports its query shell,
which imports Beanquery's. GNU readline prints nothing, so the tests of what is
loaded carry the claim there.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

from tests.query_terminal import ROOT, QueryTerminal

PROMPT = "beanquery> "
UNKNOWN_TERM = "bea-no-such-terminal"
LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:Cash USD
2026-01-01 open Expenses:Food USD
2026-01-05 * "Cafe" "Coffee"
  Expenses:Food  4.00 USD
  Assets:Cash
"""
QUERY = "SELECT sum(position) AS total WHERE account ~ 'Food'"


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    path = tmp_path / "main.bean"
    path.write_text(LEDGER, encoding="utf-8")
    return path


@pytest.mark.parametrize(
    "args",
    [
        ["--file", "main.bean", "balance"],
        ["--file", "main.bean", "--json", "balance"],
        ["--file", "main.bean", "report", "trial-balance"],
        ["--file", "main.bean", "query", QUERY],
        ["query", "--source", "main.bean", QUERY],
    ],
    ids=["balance", "balance-json", "report", "query-file", "query-source"],
)
def test_a_one_shot_under_an_unknown_terminal_type_leaves_stderr_empty(ledger: Path, args: list[str]) -> None:
    result = subprocess.run(
        [str(ROOT / ".venv/bin/bea"), *args],
        cwd=ledger.parent,
        env={**os.environ, "TERM": UNKNOWN_TERM},
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )

    assert result.returncode == 0, result.stderr
    assert "4.00" in result.stdout
    assert result.stderr == ""


ONE_SHOTS = """import io, sys
from pathlib import Path

from bea_engine import query

ledger = Path(sys.argv[1])
query.build_shell(ledger, io.StringIO()).onecmd("SELECT account")
import fava.ledger

print("line editor loaded:", "readline" in sys.modules, flush=True)
"""


def test_neither_a_one_shot_query_nor_the_reports_load_the_line_editor(ledger: Path) -> None:
    result = subprocess.run(
        [sys.executable, "-c", ONE_SHOTS, str(ledger)],
        env={**os.environ, "PYTHONPATH": str(ROOT / "src")},
        capture_output=True,
        text=True,
        timeout=120,
    )

    assert result.returncode == 0, result.stderr
    assert result.stdout == "line editor loaded: False\n"


@pytest.mark.parametrize("session", ["query.interactive(ledger)", "query.native_interactive(str(ledger))"])
def test_a_session_keeps_its_line_editor_after_a_one_shot_in_the_same_process(ledger: Path, session: str) -> None:
    """Beanquery's shell module is by then cached without `readline`; the session still needs it."""
    pytest.importorskip("readline")
    script = ledger.with_name("session.py")
    script.write_text(ONE_SHOTS + session + "\n", encoding="utf-8")

    with QueryTerminal(ledger.parent, [str(script), str(ledger)], program=Path(sys.executable)) as terminal:
        assert "line editor loaded: False" in terminal.read(PROMPT)
        # Each read waits for the answer: a dumb terminal's redraw may repeat the prompt.
        answer = "42\n" + PROMPT
        # Editing: Ctrl-A goes back to the start of the line to finish it there.
        os.write(terminal.fd, b"41 + 1 AS n\x01SELECT \n")
        terminal.read(answer)
        # History: Ctrl-P brings the line back, and it answers again.
        os.write(terminal.fd, b"\x10\n")
        assert "SELECT 41 + 1 AS n" in terminal.read(answer)
        # Completion: TAB finishes `.hist`, whose own answer is the history.
        os.write(terminal.fd, b".hist\t\n")
        terminal.read("SELECT 41 + 1 AS n\n")
        assert terminal.finish() == 0
        assert "unknown command" not in terminal.screen

    history = Path(os.environ["HOME"]) / ".config/beanquery/history"
    assert "41" in history.read_text(encoding="utf-8")
