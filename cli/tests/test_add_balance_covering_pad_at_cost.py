"""A plain `add balance` a pad in the books would fill beside lots at cost says why and what to write (w1/590).

w1/557 explained the refusal only for `--pad-from`. A pad `bea add pad`
staged, or one an earlier assertion used for another currency, reaches the
same Beancount refusal from a plain `add balance`, which relayed the bare
"Attempt to pad an entry with cost for balance: (…)" with or without
`--force`, and the used-pad guard offered `--pad-from` and `--force`, neither
of which can work. The plain path now gives w1/557's explanation, names the
pad, and tells a staged pad's owner to delete it first: once the missing
shares are recorded it has nothing to fill.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """option "operating_currency" "USD"

2025-01-01 open Assets:Checking USD
2025-01-01 open Assets:Brokerage
2025-01-01 open Equity:OpeningBalances

2025-01-02 * "Opening"
  Assets:Checking  5000.00 USD
  Equity:OpeningBalances

2025-02-03 * "Buy VTI"
  Assets:Brokerage  10 VTI {100.00 USD}
  Assets:Checking  -1000.00 USD
"""
PAD_LINE = "2025-06-30 pad Assets:Brokerage Equity:OpeningBalances"
# What `bea add pad … --allow-errors` leaves: a pad waiting for its balance.
STAGED = LEDGER + f"\n{PAD_LINE}\n"
# A pad that already filled the brokerage's cash.
USED = STAGED + "2025-07-01 balance Assets:Brokerage 50.00 USD\n"
LOTS = "Assets:Brokerage holds VTI in lots at cost (10 VTI {100.00 USD, 2025-02-03})."
RECORD = (
    "Record the missing VTI as a transaction, filling in their cost and acquisition date: bea add transaction --date "
    "2025-06-30 'VTI missing from the books' -p 'Assets:Brokerage 2 VTI {COST USD, YYYY-MM-DD}' "
    "-p Equity:OpeningBalances"
)
# Dated the day before the assertion: on the used pad's day, shares bought in July are not there yet (w1/765).
RECORD_IN_AUGUST = RECORD.replace("--date 2025-06-30", "--date 2025-07-31")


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


def _ledger(tmp_path: Path, text: str) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(text)
    return ledger


def _assert(
    ledger: Path, date: str, amount: str, *options: str, as_json: bool = False
) -> subprocess.CompletedProcess[str]:
    command = ("--json",) if as_json else ()
    return _bea(
        ledger, *command, "add", "balance", "--date", date, "-a", "Assets:Brokerage", "--amount", amount, *options
    )


def _message(result: subprocess.CompletedProcess[str]) -> str:
    return " ".join((result.stdout + result.stderr).split())


def _refusal(ledger: Path) -> str:
    return (
        f"{LOTS} The pad at {ledger}:15 (2025-06-30 from Equity:OpeningBalances) would add the 2 VTI missing from "
        "the books with no cost beside those lots, which Beancount refuses. Nothing was written."
    )


def _delete(ledger: Path) -> str:
    return (
        f"First delete the pad at {ledger}:15: once the transaction records the 2 VTI, the pad has nothing left "
        "to fill, and Beancount reports an unused pad as an error."
    )


def _again(date: str) -> str:
    return f"Then assert the balance again: bea add balance --date {date} -a Assets:Brokerage --amount '12 VTI'"


@pytest.mark.parametrize("options", [(), ("--force",), ("--allow-errors",)], ids=["plain", "force", "allow-errors"])
def test_a_staged_pad_beside_a_lot_is_refused_with_the_pad_to_delete(tmp_path: Path, options: tuple[str, ...]) -> None:
    ledger = _ledger(tmp_path, STAGED)

    result = _assert(ledger, "2025-07-01", "12 VTI", *options)

    assert result.returncode == 1, result.stderr
    message = _message(result)
    assert _refusal(ledger) in message
    assert f"{_delete(ledger)} {RECORD} {_again('2025-07-01')}" in message
    assert "Attempt to pad" not in message
    assert ledger.read_text() == STAGED


def test_the_staged_refusal_in_json_lists_the_steps_in_order(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, STAGED)

    result = _assert(ledger, "2025-07-01", "12 VTI", as_json=True)

    assert result.returncode == 1, result.stderr
    error: dict[str, Any] = json.loads(result.stdout or result.stderr)["error"]
    assert (error["category"], error["exit_code"]) == ("validation", 1)
    assert error["message"] == _refusal(ledger)
    assert error["details"] == [_delete(ledger), RECORD, _again("2025-07-01")]
    assert ledger.read_text() == STAGED


@pytest.mark.parametrize("options", [(), ("--force",), ("--allow-errors",)], ids=["plain", "force", "allow-errors"])
def test_a_used_pad_beside_a_lot_offers_neither_force_nor_pad_from(tmp_path: Path, options: tuple[str, ...]) -> None:
    ledger = _ledger(tmp_path, USED)

    result = _assert(ledger, "2025-08-01", "12 VTI", *options)

    assert result.returncode == 1, result.stderr
    message = _message(result)
    assert f"{_refusal(ledger)} {RECORD_IN_AUGUST} {_again('2025-08-01')}" in message
    assert "would silently insert" not in message
    assert "--force" not in message and "--pad-from Equity" not in message
    assert "First delete" not in message
    assert "Attempt to pad" not in message
    assert ledger.read_text() == USED


def test_the_used_pad_refusal_in_json(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, USED)

    result = _assert(ledger, "2025-08-01", "12 VTI", as_json=True)

    assert result.returncode == 1, result.stderr
    error: dict[str, Any] = json.loads(result.stdout or result.stderr)["error"]
    assert (error["category"], error["exit_code"]) == ("validation", 1)
    assert error["message"] == _refusal(ledger)
    assert error["details"] == [RECORD_IN_AUGUST, _again("2025-08-01")]
    assert ledger.read_text() == USED


def test_cash_beside_the_lots_completes_a_staged_pad(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, STAGED)

    result = _assert(ledger, "2025-07-01", "50.00 USD")

    assert result.returncode == 0, result.stderr
    assert "2025-07-01 balance Assets:Brokerage" in ledger.read_text()
    assert _bea(ledger, "check").returncode == 0


def test_cash_a_used_pad_would_fill_keeps_the_used_pad_refusal_and_its_force(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, USED)

    refused = _assert(ledger, "2025-08-01", "20.00 EUR")
    forced = _assert(ledger, "2025-08-01", "20.00 EUR", "--force")

    assert refused.returncode == 1, refused.stderr
    assert "would silently insert the 20.00 EUR difference" in _message(refused)
    assert forced.returncode == 0, forced.stderr
    assert "2025-08-01 balance Assets:Brokerage" in ledger.read_text()


def test_a_book_that_already_matches_the_shares_writes(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, USED)

    result = _assert(ledger, "2025-08-01", "10 VTI")

    assert result.returncode == 0, result.stderr
    assert "2025-08-01 balance Assets:Brokerage" in ledger.read_text()


def test_raw_plugin_mode_writes_the_assertion(tmp_path: Path) -> None:
    raw = 'option "plugin_processing_mode" "raw"\n' + STAGED
    ledger = _ledger(tmp_path, raw)

    result = _assert(ledger, "2025-07-01", "12 VTI")

    assert result.returncode == 0, result.stderr
    assert "2025-07-01 balance Assets:Brokerage" in ledger.read_text()


def _record(ledger: Path) -> subprocess.CompletedProcess[str]:
    leg = "Assets:Brokerage 2 VTI {90.00 USD, 2025-03-01}"
    return _bea(
        ledger, "add", "transaction", "--date", "2025-06-30", "VTI missing from the books", "-p", leg,
        "-p", "Equity:OpeningBalances",
    )  # fmt: skip


def test_following_the_staged_remedy_balances_the_books(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, LEDGER)
    staged = _bea(
        ledger, "add", "pad", "--date", "2025-06-30", "-a", "Assets:Brokerage", "--source", "Equity:OpeningBalances",
        "--allow-errors",
    )  # fmt: skip
    assert staged.returncode == 0, staged.stderr
    refused = _assert(ledger, "2025-07-01", "12 VTI")
    assert _delete(ledger) in _message(refused)

    ledger.write_text(ledger.read_text().replace(f"{PAD_LINE}\n", ""))
    recorded = _record(ledger)
    asserted = _assert(ledger, "2025-07-01", "12 VTI")

    assert recorded.returncode == 0, recorded.stderr
    assert asserted.returncode == 0, asserted.stderr
    assert _bea(ledger, "check").returncode == 0


def test_following_the_used_pad_remedy_balances_the_books(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, USED)

    recorded = _record(ledger)
    asserted = _assert(ledger, "2025-08-01", "12 VTI")

    assert recorded.returncode == 0, recorded.stderr
    assert asserted.returncode == 0, asserted.stderr
    assert _bea(ledger, "check").returncode == 0
