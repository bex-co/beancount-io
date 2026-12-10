"""A purchase's lot dated after the purchase is refused, and a sale of one never reports a negative holding (w1/549).

A lot's date is the day its units were acquired. One dated before its entry
is a transfer-in that keeps the original purchase date; one dated after the
entry that buys it cannot happen, so it is almost always a mistyped year.
`{100.00 USD, 2026-06-01}` on a 2025-06-01 buy was written at exit 0, and a
sale on 2025-07-01 then showed `-335 days (short)` in `report capital-gains`,
its gain filed under "One year or less". A reduction that selects a lot by
its date, whatever that date is, still writes, and the report puts a sale of
a lot a hand edit dated after it under `Holding unknown`.
"""

from __future__ import annotations

import csv
import io
import json
from pathlib import Path
from typing import Any

import pytest

from bea_engine import protocol
from bea_engine.ledger import appending
from tests.report_helpers import bea, write_ledger

LEDGER = """\
option "operating_currency" "USD"
2025-01-01 open Assets:Cash USD
2025-01-01 open Assets:Broker
2025-01-01 open Income:Gains USD
2025-01-01 open Equity:Opening USD

2025-01-01 * "Start"
  Assets:Cash  1000.00 USD
  Equity:Opening
"""

# A hand edit the write path refuses: the lot is dated a year after its purchase.
HAND_LATE_LOT = f"""{LEDGER}
2025-06-01 * "Buy"
  Assets:Broker  2 HOOL {{100.00 USD, 2026-06-01}}
  Assets:Cash  -200.00 USD
"""

TAIL = (
    "opens a lot dated 2026-06-01, after its transaction's date 2025-06-01. A lot's date is the day its "
    "units were acquired, so a sale before 2026-06-01 would report a negative holding period."
)
HINT = "Drop the lot's date so booking dates it 2025-06-01, or date the transaction 2026-06-01."


def _add(ledger: Path, date: str, *postings: str, json_output: bool = False) -> Any:
    flags = [part for posting in postings for part in ("-p", posting)]
    head = ["--json"] if json_output else []
    argv = [*head, "--no-input", "--file", str(ledger), "add", "transaction", "Trade", "--date", date, *flags]
    return bea(argv, ledger.parent)


@pytest.mark.parametrize("json_output", [False, True])
def test_a_purchase_lot_dated_after_the_purchase_is_refused(tmp_path: Path, json_output: bool) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    result = _add(
        ledger,
        "2025-06-01",
        "Assets:Cash -200.00 USD",
        "Assets:Broker 2 HOOL {100.00 USD, 2026-06-01}",
        json_output=json_output,
    )
    assert result.returncode == 2, result.stderr
    if json_output:
        error = json.loads(result.stderr)["error"]
        assert error["category"] == "usage"
        message = error["message"]
    else:
        message = " ".join(result.stderr.split())
    # The posting by number and as typed, both dates, and both remedies.
    assert f"--posting 2 'Assets:Broker 2 HOOL {{100.00 USD, 2026-06-01}}' {TAIL} {HINT}" in message
    assert message.endswith("Nothing was written.")
    assert ledger.read_text() == LEDGER


def test_adding_to_a_lot_dated_after_the_purchase_is_refused(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, HAND_LATE_LOT)
    result = _add(ledger, "2025-08-01", "Assets:Broker 1 HOOL {100.00 USD, 2026-06-01}", "Assets:Cash -100.00 USD")
    assert result.returncode == 2, result.stderr
    message = " ".join(result.stderr.split())
    assert "--posting 1 'Assets:Broker 1 HOOL {100.00 USD, 2026-06-01}' adds to a lot dated 2026-06-01" in message
    assert "or date the transaction 2026-06-01." in message
    assert ledger.read_text() == HAND_LATE_LOT


@pytest.mark.parametrize(
    ("ledger_text", "date", "postings"),
    [
        # A transfer-in keeps the original purchase date, before its entry.
        (LEDGER, "2025-06-01", ("Assets:Broker 2 HOOL {100.00 USD, 2020-01-15}", "Equity:Opening -200.00 USD")),
        (LEDGER, "2025-06-01", ("Assets:Broker 2 HOOL {100.00 USD, 0001-01-01}", "Equity:Opening -200.00 USD")),
        # A lot dated its own entry's day, and one booking dates.
        (LEDGER, "2025-06-01", ("Assets:Broker 2 HOOL {100.00 USD, 2025-06-01}", "Assets:Cash -200.00 USD")),
        (LEDGER, "2025-06-01", ("Assets:Broker 2 HOOL {100.00 USD}", "Assets:Cash -200.00 USD")),
        # A sale that selects the hand-edited lot by its date, whatever that date is.
        (
            HAND_LATE_LOT,
            "2025-07-01",
            ("Assets:Broker -1 HOOL {2026-06-01} @ 120.00 USD", "Assets:Cash 120.00 USD", "Income:Gains"),
        ),
        (
            HAND_LATE_LOT,
            "2025-07-01",
            ("Assets:Broker -1 HOOL {100.00 USD, 2026-06-01} @ 120.00 USD", "Assets:Cash 120.00 USD", "Income:Gains"),
        ),
    ],
)
def test_a_lot_dated_on_or_before_its_entry_or_a_sale_by_date_still_writes(
    tmp_path: Path, ledger_text: str, date: str, postings: tuple[str, ...]
) -> None:
    ledger = write_ledger(tmp_path, ledger_text)
    result = _add(ledger, date, *postings)
    assert result.returncode == 0, result.stderr
    assert postings[0].split(" ", 1)[1].split(" @")[0] in ledger.read_text()[len(ledger_text) :]


def _rows() -> list[dict[str, Any]]:
    return [
        {
            "date": "2025-06-01",
            "narration": "Buy",
            "postings": [
                {"account": "Assets:Broker", "amount": "1 HOOL {100 USD}"},
                {"account": "Assets:Cash", "amount": "-100 USD"},
            ],
        },
        {
            "date": "2025-06-02",
            "narration": "Late lot",
            "postings": [
                {"account": "Assets:Cash", "amount": "-150 USD"},
                {
                    "account": "Assets:Broker",
                    "units": {"number": "1", "currency": "HOOL"},
                    "cost": {"number": "150", "currency": "USD", "date": "2027-01-01"},
                },
            ],
        },
        {
            "date": "2025-06-03",
            "narration": "Transfer in",
            "postings": [
                {"account": "Assets:Broker", "amount": "1 HOOL {90 USD, 2020-01-01}"},
                {"account": "Equity:Opening", "amount": "-90 USD"},
            ],
        },
        {
            "date": "2025-06-04",
            "narration": "Sell",
            "postings": [
                {"account": "Assets:Broker", "amount": "-1 HOOL {90 USD, 2020-01-01} @ 95 USD"},
                {"account": "Assets:Cash", "amount": "95 USD"},
                {"account": "Income:Gains"},
            ],
        },
    ]


def test_bulk_row_dating_its_lot_after_itself_is_refused_at_its_cost_date(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    source = tmp_path / "rows.json"
    source.write_text(json.dumps(_rows()))
    argv = ["--no-input", "--file", str(ledger), "add", "transactions", "--from", str(source)]
    expected = (
        "Row 2, postings.1.cost.date: the posting opens a lot dated 2027-01-01, after its transaction's date "
        "2025-06-02. A lot's date is the day its units were acquired, so a sale before 2027-01-01 would report "
        "a negative holding period. Drop the lot's date so booking dates it 2025-06-02, or date the "
        "transaction 2027-01-01."
    )

    whole = bea(argv, tmp_path)
    assert whole.returncode == 1, whole.stderr
    message = " ".join(whole.stderr.split())
    assert "1 of 4 row(s) failed validation; nothing was written." in message
    assert expected in message
    assert ledger.read_text() == LEDGER

    partial = bea(["--json", *argv, "--partial"], tmp_path)
    assert partial.returncode == 1, partial.stderr
    error = json.loads(partial.stderr)["error"]
    assert error["details"] == [expected]
    assert error["result"]["written_rows"] == [0, 2, 3]
    assert error["result"]["rejected_rows"] == [1]
    written = ledger.read_text()[len(LEDGER) :]
    assert '"Buy"' in written and '"Transfer in"' in written and '"Sell"' in written
    assert "2027-01-01" not in written


def test_ask_text_dating_its_lot_after_itself_is_refused(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    text = '2025-06-01 * "Buy"\n  Assets:Broker  2 HOOL {100.00 USD, 2026-06-01}\n  Assets:Cash  -200.00 USD\n'
    with pytest.raises(protocol.UsageError) as refused:
        appending.answer(ledger, text, dry_run=True)
    assert str(refused.value) == f"Write rejected: Assets:Broker {TAIL} {HINT}"
    assert ledger.read_text() == LEDGER


# The sale at line 15 reduces the hand-edited lot; the one at line 24 a lot bought before it.
SOLD_BEFORE_ACQUIRED = f"""{HAND_LATE_LOT}
2025-07-01 * "Sell"
  Assets:Broker  -1 HOOL {{2026-06-01}} @ 120.00 USD
  Assets:Cash  120.00 USD
  Income:Gains

2025-08-01 * "Buy more"
  Assets:Broker  1 OTHR {{10.00 USD}}
  Assets:Cash  -10.00 USD

2025-09-01 * "Sell more"
  Assets:Broker  -1 OTHR {{}} @ 12.00 USD
  Assets:Cash  12.00 USD
  Income:Gains
"""


def _report(ledger: Path, *flags: str, csv_output: bool = False) -> Any:
    tail = ["--format", "csv"] if csv_output else []
    return bea(["--no-input", "--file", str(ledger), *flags, "report", "capital-gains", *tail], ledger.parent)


def test_a_sale_of_a_lot_dated_after_it_is_held_for_an_unknown_time(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, SOLD_BEFORE_ACQUIRED)

    result = _report(ledger, "--json")
    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    late, control = data["rows"]
    assert (late["acquired"], late["sold"], late["held_days"], late["long_held"]) == (
        "2026-06-01",
        "2025-07-01",
        None,
        None,
    )
    assert (control["held_days"], control["long_held"]) == (31, False)
    assert data["totals"] == {
        "one_year_or_less": {"USD": "2.00"},
        "more_than_one_year": {},
        "holding_unknown": {"USD": "20.00"},
    }
    assert data["lots_dated_after_sale"] == [
        {
            "date": "2025-07-01",
            "file": str(ledger),
            "line": 15,
            "account": "Assets:Broker",
            "commodity": "HOOL",
            "acquired": "2026-06-01",
            "label": None,
        }
    ]

    text = _report(ledger)
    assert text.returncode == 0, text.stderr
    assert "-335" not in text.stdout
    assert "2026-06-01  unknown" in text.stdout
    assert "Holding unknown:     20.00 USD" in text.stdout
    assert (
        f"1 sale reduces a lot dated after it, so its holding period is unknown: {ledger}:15 "
        "(correct the lot's date where the lot was acquired)."
    ) in " ".join(text.stdout.split())

    table = _report(ledger, csv_output=True)
    assert table.returncode == 0, table.stderr
    rows = list(csv.DictReader(io.StringIO(table.stdout)))
    assert [(row["held_days"], row["term"]) for row in rows] == [("", "unknown"), ("31", "short")]


def test_a_ledger_with_no_late_lot_has_no_note(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, SOLD_BEFORE_ACQUIRED.replace("2026-06-01", "2025-06-01"))
    result = _report(ledger, "--json")
    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    assert data["lots_dated_after_sale"] == []
    assert [row["held_days"] for row in data["rows"]] == [30, 31]
    text = _report(ledger)
    assert "dated after" not in text.stdout
