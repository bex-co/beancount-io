"""Rows that pass alone but conflict refuse only the conflict (w1/388).

`bea update transactions --apply` promises that every valid row writes. When
two rows each loaded alone but broke the ledger together (a `onecommodity`
account fed EUR by one and USD by the other, two moves out of an account with a
toleranced assertion), every row that passed alone was rejected, each reason
named every row as failing together, and apply wrote none of the unrelated
rows. A later include whose edits conflicted with an earlier include's lost all
of its rows the same way. Each test drives the real `bea` command.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any

import pytest

from bea_engine import protocol
from bea_engine.ledger import updating
from tests.report_helpers import bea

OPENS = """\
option "operating_currency" "USD"
plugin "beancount.plugins.onecommodity"
2026-01-01 open Assets:Checking USD
2026-01-01 open Assets:EurCard EUR
2026-01-01 open Expenses:Uncategorized
2026-01-01 open Expenses:Pending-EUR
2026-01-01 open Expenses:Travel
2026-01-01 open Expenses:Groceries
2026-01-01 open Expenses:Coffee
"""
HOTEL_PARIS = '2026-01-05 ! "Hotel Paris"\n  import-id: "h1"\n  Expenses:Pending-EUR  120.00 EUR\n  Assets:EurCard\n'
HOTEL_NYC = '2026-01-06 ! "Hotel NYC"\n  import-id: "h2"\n  Expenses:Uncategorized  200.00 USD\n  Assets:Checking\n'
GROCERIES = '2026-01-07 ! "Whole Foods"\n  import-id: "g1"\n  Expenses:Uncategorized  80.00 USD\n  Assets:Checking\n'
COFFEE = '2026-01-08 ! "Blue Bottle"\n  import-id: "c1"\n  Expenses:Uncategorized  5.00 USD\n  Assets:Checking\n'
# h1 and h2 each load alone; together they put EUR and USD in Expenses:Travel.
QUEUE = [
    {"id": "h1", "account": "Expenses:Pending-EUR=Expenses:Travel", "flag": "*"},
    {"id": "h2", "account": "Expenses:Travel", "flag": "*"},
    {"id": "g1", "account": "Expenses:Groceries", "flag": "*"},
    {"id": "c1", "account": "Expenses:Coffee", "flag": "*"},
]

TOLERANCED = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Assets:Savings USD
2026-01-01 open Assets:Cash USD
2026-01-01 open Equity:Opening USD
2026-01-01 open Expenses:Fees USD
2026-01-01 open Expenses:Uncategorized USD
2026-01-01 open Expenses:Coffee USD

2026-01-02 * "Opening"
  Assets:Checking  200.00 USD
  Equity:Opening

2026-01-05 ! "Payment A"
  import-id: "p1"
  Expenses:Fees  5.00 USD
  Assets:Checking

2026-01-06 ! "Payment B"
  import-id: "p2"
  Expenses:Fees  5.00 USD
  Assets:Checking

2026-01-07 ! "Coffee"
  import-id: "c1"
  Expenses:Uncategorized  3.00 USD
  Assets:Cash

2026-01-10 balance Assets:Checking  190.00 ~ 5.00 USD
"""
# Moving either payment's leg leaves 195.00, inside the tolerance; both leave 200.00.
TOLERANCED_QUEUE = [
    {"id": "p1", "account": "Assets:Checking=Assets:Savings"},
    {"id": "p2", "account": "Assets:Checking=Assets:Savings"},
    {"id": "c1", "account": "Expenses:Coffee", "flag": "*"},
]


def _update(tmp_path: Path, ledger: Path, rows: list[dict[str, Any]], *flags: str) -> subprocess.CompletedProcess[str]:
    mapping = tmp_path / "queue.json"
    mapping.write_text(json.dumps(rows))
    return bea(["--json", "--file", str(ledger), "update", "transactions", "--from", str(mapping), *flags], tmp_path)


def _preview(tmp_path: Path, ledger: Path, rows: list[dict[str, Any]]) -> dict[str, Any]:
    completed = _update(tmp_path, ledger, rows)
    assert completed.returncode == 0, completed.stderr
    data: dict[str, Any] = json.loads(completed.stdout)["data"]
    return data


def _applied(tmp_path: Path, ledger: Path, rows: list[dict[str, Any]]) -> dict[str, Any]:
    """The refused apply's result; the rejection exits 1 and reports on stderr."""
    completed = _update(tmp_path, ledger, rows, "--apply")
    assert completed.returncode == 1, completed.stdout + completed.stderr
    error: dict[str, Any] = json.loads(completed.stderr)["error"]
    return error


def _reasons(rows: list[dict[str, Any]]) -> dict[int, str]:
    return {row["row"]: row["reason"] for row in rows if row["status"] == "rejected"}


def test_a_onecommodity_conflict_refuses_one_row_and_writes_the_rest(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text("\n".join([OPENS, HOTEL_PARIS, HOTEL_NYC, GROCERIES, COFFEE]))
    for row in QUEUE:
        assert [answered["status"] for answered in _preview(tmp_path, ledger, [row])["rows"]] == ["ok"]

    preview = _preview(tmp_path, ledger, QUEUE)
    assert [row["status"] for row in preview["rows"]] == ["ok", "rejected", "ok", "ok"]
    assert (preview["ready"], preview["rejected"]) == (3, 1)
    reason = _reasons(preview["rows"])[2]
    assert reason == (
        "Row 2: valid alone, but fails together with row 1, which is kept: The change would leave the ledger invalid."
    )
    assert any("More than one currency in account 'Expenses:Travel'" in line for line in preview["rows"][1]["details"])

    error = _applied(tmp_path, ledger, QUEUE)
    assert error["message"] == "Updated 3 of 4 transactions; 1 row was rejected."
    assert (error["result"]["written_rows"], error["result"]["rejected_rows"]) == ([0, 2, 3], [1])
    # The located error is printed once, under the one row it refused.
    assert sum("More than one currency" in line for line in error["details"]) == 1
    text = ledger.read_text()
    assert "Expenses:Groceries       80.00 USD" in text and "Expenses:Coffee           5.00 USD" in text
    assert "Expenses:Uncategorized  200.00 USD" in text
    assert bea(["--file", str(ledger), "check"], tmp_path).returncode == 0


def test_a_toleranced_assertion_refuses_the_second_move_and_writes_the_rest(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(TOLERANCED)

    preview = _preview(tmp_path, ledger, TOLERANCED_QUEUE)
    assert [row["status"] for row in preview["rows"]] == ["ok", "rejected", "ok"]
    assert _reasons(preview["rows"])[2].startswith("Row 2: valid alone, but fails together with row 1, which is kept:")
    assert any("Balance failed for 'Assets:Checking'" in line for line in preview["rows"][1]["details"])

    error = _applied(tmp_path, ledger, TOLERANCED_QUEUE)
    assert (error["result"]["written_rows"], error["result"]["rejected_rows"]) == ([0, 2], [1])
    text = ledger.read_text()
    assert text.count("Assets:Savings\n") == 1
    assert "Expenses:Coffee    3.00 USD" in text
    assert bea(["--file", str(ledger), "check"], tmp_path).returncode == 0


def test_a_conflict_with_an_earlier_include_refuses_only_the_conflicting_row(tmp_path: Path) -> None:
    # `feb.bean` writes before `jan.bean`, so h1 is the row that breaks the
    # rows kept before it; c1 beside it used to be refused with it.
    ledger = tmp_path / "main.bean"
    ledger.write_text(OPENS + 'include "2026/*.bean"\n')
    (tmp_path / "2026").mkdir()
    january = tmp_path / "2026" / "jan.bean"
    january.write_text(HOTEL_PARIS + "\n" + COFFEE)
    (tmp_path / "2026" / "feb.bean").write_text(HOTEL_NYC + "\n" + GROCERIES)

    preview = _preview(tmp_path, ledger, QUEUE)
    assert [row["status"] for row in preview["rows"]] == ["rejected", "ok", "ok", "ok"]
    assert _reasons(preview["rows"])[1].startswith("Row 1: valid alone, but fails together with row 2, which is kept:")

    error = _applied(tmp_path, ledger, QUEUE)
    assert (error["result"]["written_rows"], error["result"]["rejected_rows"]) == ([1, 2, 3], [0])
    assert "Expenses:Coffee         5.00 USD" in january.read_text()
    assert "Expenses:Pending-EUR  120.00 EUR" in january.read_text()
    assert bea(["--file", str(ledger), "check"], tmp_path).returncode == 0


def test_rejections_are_listed_in_row_order(tmp_path: Path) -> None:
    # The row the ledger refuses (row 1) was listed after the row whose id
    # matched nothing (row 2), because each check appended its own.
    ledger = tmp_path / "main.bean"
    ledger.write_text("\n".join([OPENS, GROCERIES, COFFEE]))
    rows = [
        {"id": "g1", "account": "Expenses:Typo"},
        {"id": "missing", "account": "Expenses:Coffee"},
        {"id": "c1", "account": "Expenses:Coffee"},
    ]
    with pytest.raises(protocol.LedgerError) as caught:
        updating.answer(ledger, "transactions", {"rows": rows}, apply=True)
    assert caught.value.result is not None
    assert caught.value.result["rejected_rows"] == [0, 1]
    numbered = [line.split(":", 1)[0] for line in caught.value.details if line.startswith("Row ")]
    assert numbered == ["Row 1", "Row 2"]


def test_a_row_that_needs_two_kept_rows_to_fail_names_both(tmp_path: Path) -> None:
    # Any two of the three moves stay inside the tolerance; all three do not.
    ledger = tmp_path / "main.bean"
    ledger.write_text(
        TOLERANCED.replace("190.00 ~ 5.00 USD", "185.00 ~ 10.00 USD").replace(
            '2026-01-07 ! "Coffee"',
            '2026-01-06 ! "Payment C"\n  import-id: "p3"\n  Expenses:Fees  5.00 USD\n  Assets:Checking\n\n'
            '2026-01-07 ! "Coffee"',
        )
    )
    rows = [{"id": f"p{number}", "account": "Assets:Checking=Assets:Savings"} for number in (1, 2, 3)]
    data = updating.answer(ledger, "transactions", {"rows": rows})
    assert [row["status"] for row in data["rows"]] == ["ok", "ok", "rejected"]
    assert data["rows"][2]["reason"] == (
        "Row 3: valid alone, but fails together with row 1 and row 2, which are kept: "
        "The change would leave the ledger invalid."
    )
