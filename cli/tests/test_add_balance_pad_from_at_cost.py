"""`add balance --pad-from` on a commodity held in lots at cost says why it cannot pad and what to write (w1/557).

Beancount's pad plugin refuses padding beside lots at cost: the padded units
would have no cost. bea relayed only "Attempt to pad an entry with cost for
balance: (…)", listing every lot with its cost to 28 digits, and `--force`
got the same line. The refusal now names the lots at the ledger's precision,
the units the pad would have added, and the transaction that records them at
cost, before writing anything. A pad in a currency held without cost writes
as before.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """option "operating_currency" "USD"
2025-01-01 open Assets:Brokerage
2025-01-01 open Assets:Brokerage:VTI VTI
2025-01-01 open Assets:Brokerage:Cash USD
2025-01-01 open Assets:Checking USD
2025-01-01 open Equity:OpeningBalances
2025-02-03 * "Buy VTI"
  Assets:Brokerage:VTI 10 VTI {100.00 USD}
  Assets:Checking -1000.00 USD
2025-02-05 * "Fund the brokerage"
  Assets:Brokerage:Cash 100.00 USD
  Assets:Checking
"""
# The lot a total cost leaves at 28 digits per unit (w1/556): 2600.00 / 30.
SPLIT = """2025-02-04 * "Buy VTI"
  Assets:Brokerage:VTI 30 VTI {{2600.00 USD}}
  Assets:Checking -2600.00 USD
"""
PAD = ("--pad-from", "Equity:OpeningBalances")
REFUSAL = (
    "Assets:Brokerage:VTI holds VTI in lots at cost (10 VTI {100.00 USD, 2025-02-03}). A pad would add the 2 VTI "
    "missing from the books with no cost beside those lots, which Beancount refuses. Nothing was written."
)
RECORD = (
    "Record the missing VTI as a transaction, filling in their cost and acquisition date: bea add transaction --date "
    "2025-06-30 'VTI missing from the books' -p 'Assets:Brokerage:VTI 2 VTI {COST USD, YYYY-MM-DD}' "
    "-p Equity:OpeningBalances"
)
ASSERT = (
    "Then assert the balance without --pad-from: bea add balance --date 2025-07-01 -a Assets:Brokerage:VTI "
    "--amount '12 VTI'"
)


def _bea(ledger: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(ledger.parent / "config"),
        XDG_CACHE_HOME=str(ledger.parent / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        NO_COLOR="1",
        COLUMNS="400",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "--no-input", "--file", str(ledger), *args],
        env=env,
        cwd=ledger.parent,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )


def _ledger(tmp_path: Path, text: str = LEDGER) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(text)
    return ledger


def _pad(ledger: Path, account: str, amount: str, *options: str) -> subprocess.CompletedProcess[str]:
    return _bea(ledger, "add", "balance", "--date", "2025-07-01", "-a", account, "--amount", amount, *PAD, *options)


def _message(result: subprocess.CompletedProcess[str]) -> str:
    return " ".join((result.stdout + result.stderr).split())


def test_a_pad_beside_a_lot_at_cost_is_refused_with_the_transaction_to_write(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    result = _pad(ledger, "Assets:Brokerage:VTI", "12 VTI")

    assert result.returncode == 1, result.stderr
    message = _message(result)
    assert REFUSAL in message
    assert RECORD in message
    assert ASSERT in message
    assert "Attempt to pad" not in message
    assert ledger.read_text() == LEDGER


def test_force_does_not_pad_beside_a_lot(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    result = _pad(ledger, "Assets:Brokerage:VTI", "12 VTI", "--force")

    assert result.returncode == 1, result.stderr
    assert REFUSAL in _message(result)
    assert ledger.read_text() == LEDGER


def test_the_json_refusal_carries_the_remedy(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    result = _bea(
        ledger,
        "--json",
        "add",
        "balance",
        "--date",
        "2025-07-01",
        "-a",
        "Assets:Brokerage:VTI",
        "--amount",
        "12 VTI",
        *PAD,
    )

    assert result.returncode == 1, result.stderr
    error: dict[str, Any] = json.loads(result.stdout or result.stderr)["error"]
    assert error["category"] == "validation"
    assert error["exit_code"] == 1
    assert error["message"] == REFUSAL
    assert error["details"] == [RECORD, ASSERT]
    assert ledger.read_text() == LEDGER


def test_cash_beside_the_lots_still_pads(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    result = _pad(ledger, "Assets:Brokerage", "150.00 USD")

    assert result.returncode == 0, result.stderr
    assert "the pad inserts 50.00 USD into Assets:Brokerage from Equity:OpeningBalances" in _message(result)
    assert "2025-06-30 pad Assets:Brokerage Equity:OpeningBalances" in ledger.read_text()


def test_a_book_that_already_matches_writes_the_assertion_alone(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    result = _pad(ledger, "Assets:Brokerage:VTI", "10 VTI")

    assert result.returncode == 0, result.stderr
    assert "omitted the pad from --pad-from and wrote the assertion alone" in _message(result)
    assert "2025-07-01 balance Assets:Brokerage:VTI" in ledger.read_text()
    assert " pad " not in ledger.read_text()


def test_lots_under_the_padded_account_are_listed_at_the_ledger_precision(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, LEDGER + SPLIT)

    result = _pad(ledger, "Assets:Brokerage", "42 VTI")

    assert result.returncode == 1, result.stderr
    message = _message(result)
    assert (
        "Assets:Brokerage holds VTI in lots at cost (in Assets:Brokerage:VTI: 10 VTI {100.00 USD, 2025-02-03}, "
        "30 VTI {86.67 USD, 2025-02-04})." in message
    )
    assert "86.666" not in message
    assert "-p 'Assets:Brokerage:VTI 2 VTI {COST USD, YYYY-MM-DD}'" in message
    assert "bea add balance --date 2025-07-01 -a Assets:Brokerage --amount '42 VTI'" in message


def test_a_book_holding_more_than_the_statement_is_told_to_reduce_a_lot(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    result = _pad(ledger, "Assets:Brokerage:VTI", "8 VTI", "--pad-date", "2025-03-01")

    assert result.returncode == 1, result.stderr
    message = _message(result)
    assert "A pad would take 2 VTI out with no cost beside those lots, which Beancount refuses." in message
    assert (
        "Record the 2 VTI that left as a transaction that reduces a lot: bea add transaction --date 2025-03-01 "
        "'VTI missing from the statement' -p 'Assets:Brokerage:VTI -2 VTI {}' -p Equity:OpeningBalances"
    ) in message
    assert ledger.read_text() == LEDGER


def test_the_remedy_balances_the_books(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    leg = "Assets:Brokerage:VTI 2 VTI {90.00 USD, 2025-03-01}"

    recorded = _bea(
        ledger, "add", "transaction", "--date", "2025-06-30", "VTI missing from the books", "-p", leg,
        "-p", "Equity:OpeningBalances",
    )  # fmt: skip
    asserted = _bea(
        ledger, "add", "balance", "--date", "2025-07-01", "-a", "Assets:Brokerage:VTI", "--amount", "12 VTI"
    )

    assert recorded.returncode == 0, recorded.stderr
    assert asserted.returncode == 0, asserted.stderr
    assert _bea(ledger, "check").returncode == 0
