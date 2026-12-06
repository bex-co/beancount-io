"""Repeatable --search AND-combines; documented as such (w3-routine/334)."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """option "operating_currency" "USD"
2020-01-01 open Assets:Cash USD
2020-01-01 open Expenses:Food USD
2020-01-01 open Income:Salary USD
2020-03-01 * "Coffee"
  Expenses:Food  4.50 USD
  Assets:Cash
2020-03-15 * "Salary"
  Assets:Cash  1000.00 USD
  Income:Salary
2020-04-01 * "Netflix" "Subscription"
  Expenses:Food  15.00 USD
  Assets:Cash
"""


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=60,
    )


def test_list_transaction_search_ands_repeatable_terms(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)

    help_text = _bea(tmp_path, "list", "transaction", "--help")
    assert help_text.returncode == 0
    assert "AND" in help_text.stdout

    coffee = _bea(tmp_path, "--file", str(ledger), "list", "transaction", "--search", "Coffee")
    assert coffee.returncode == 0
    assert "Coffee" in coffee.stdout

    both = _bea(
        tmp_path,
        "--file",
        str(ledger),
        "list",
        "transaction",
        "--search",
        "Coffee",
        "--search",
        "Salary",
    )
    assert both.returncode == 0
    text = both.stdout + both.stderr
    assert "No transactions found" in text or "Coffee" not in both.stdout

    combined = _bea(
        tmp_path,
        "--file",
        str(ledger),
        "list",
        "transaction",
        "--search",
        "Netflix",
        "--search",
        "Sub",
    )
    assert combined.returncode == 0
    assert "Netflix" in combined.stdout
