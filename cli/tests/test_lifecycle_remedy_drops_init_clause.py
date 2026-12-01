"""A refusal whose remedy is a proposed or plugin-made open or close ends at that remedy (w1/405).

Every inactive-account refusal ended with "for new books use bea init --date
YYYY-MM-DD", whatever the remedy before it named. `bea init --date` sets only the
opening date of a ledger it creates: it cannot move a proposed open or close,
nor the written close a plugin copies, and on the ledger being edited it exits
4. w1/359 dropped the clause for an entry after a written close; the clause now
stays only for an entry before a written open.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
INIT = "bea init --date"
LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:Old USD
2026-01-01 open Assets:Cash USD
2026-01-01 open Equity:Opening USD
2026-01-02 * "fund"
  Assets:Old 100.00 USD
  Equity:Opening
2026-03-05 * "move out"
  Assets:Cash 100.00 USD
  Assets:Old
"""
LUNCH = """2026-01-05 * "lunch"
  Expenses:Food 5.00 USD
  Assets:Cash
"""
TREE = """option "operating_currency" "USD"
plugin "beancount.plugins.close_tree"
2026-01-01 open Assets:Bank USD
2026-01-01 open Assets:Bank:Checking USD
2026-01-01 open Assets:Cash USD
"""
CHILD_POSTING = """2026-03-05 * "x"
  Assets:Bank:Checking 1.00 USD
  Assets:Cash
"""


def _refused(tmp_path: Path, content: str, *args: str) -> tuple[str, str]:
    """Run a refused write in human and JSON modes; return the flattened text and the flattened JSON details."""
    ledger = tmp_path / "books" / "main.bean"
    ledger.parent.mkdir(exist_ok=True)
    ledger.write_text(content)
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
        COLUMNS="4000",
    )
    outputs = []
    for mode in ((), ("--json",)):
        result = subprocess.run(
            [sys.executable, "-m", "cli.main", *mode, "--file", str(ledger), *args],
            cwd=tmp_path,
            env=env,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )
        assert result.returncode == 1, result.stdout + result.stderr
        assert ledger.read_text() == content
        outputs.append(result.stderr)
    human, envelope = outputs
    details = " ".join(json.loads(envelope)["error"]["details"])
    return " ".join(human.split()), details


def test_a_proposed_close_before_a_later_posting_ends_at_its_remedy(tmp_path: Path) -> None:
    flat, details = _refused(tmp_path, LEDGER, "add", "close", "--date", "2026-03-01", "-a", "Assets:Old")

    tail = (
        "The proposed close would close Assets:Old on 2026-03-01; date it on or after 2026-03-05. "
        "Correct the transaction date or correct the proposed close date."
    )
    assert tail in flat
    assert tail in details
    assert INIT not in flat
    assert INIT not in details


def test_a_proposed_open_after_the_first_posting_ends_at_its_remedy(tmp_path: Path) -> None:
    flat, details = _refused(tmp_path, LEDGER + LUNCH, "add", "open", "--date", "2026-02-01", "-a", "Expenses:Food")

    tail = (
        "The proposed open would open Expenses:Food on 2026-02-01; date it on or before 2026-01-05. "
        "Correct the transaction date or correct the proposed open date."
    )
    assert tail in flat
    assert tail in details
    assert INIT not in flat
    assert INIT not in details


def test_a_proposed_ancestor_close_under_close_tree_ends_at_its_remedy(tmp_path: Path) -> None:
    flat, details = _refused(
        tmp_path, TREE + CHILD_POSTING, "add", "close", "--date", "2026-03-01", "-a", "Assets:Bank"
    )

    tail = (
        "The proposed close would close Assets:Bank on 2026-03-01, and plugin beancount.plugins.close_tree "
        "closes Assets:Bank:Checking with it; date that close on or after 2026-03-05. "
        "Correct the transaction date or correct the proposed close date."
    )
    assert tail in flat
    assert tail in details
    assert INIT not in flat
    assert INIT not in details


def test_a_plugin_close_ends_at_the_written_close_it_copies(tmp_path: Path) -> None:
    flat, details = _refused(
        tmp_path,
        TREE + "2026-03-01 close Assets:Bank\n",
        "add",
        "transaction",
        "--date",
        "2026-03-05",
        "-p",
        "Assets:Bank:Checking 1.00 USD",
        "-p",
        "Assets:Cash",
    )

    ledger = tmp_path / "books" / "main.bean"
    tail = (
        "Account closed 2026-03-01 by plugin beancount.plugins.close_tree, not by a line in the ledger; "
        f"Assets:Bank is closed that day at {ledger}:6. "
        "Correct the transaction date or edit the close of Assets:Bank."
    )
    assert tail in flat
    assert tail in details
    assert INIT not in flat
    assert INIT not in details


def test_an_entry_before_a_written_open_keeps_the_init_clause(tmp_path: Path) -> None:
    flat, details = _refused(
        tmp_path,
        LEDGER,
        "add",
        "transaction",
        "--date",
        "2025-12-05",
        "-p",
        "Assets:Cash 1.00 USD",
        "-p",
        "Equity:Opening",
    )

    tail = "Correct the transaction date or edit that directive; for new books use bea init --date YYYY-MM-DD."
    assert tail in flat
    assert tail in details
