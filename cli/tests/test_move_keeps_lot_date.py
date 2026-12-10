"""A move between accounts, or a split in place, that leaves its lot's date out is refused (w1/555).

A lot's date is the day its units were acquired, and an in-kind transfer or a
split keeps it. Booking dates an augmentation whose cost names no date on its
transaction's day, so `-10 VTI {}` beside `10 VTI {}` wrote at exit 0 and a
sale a month later read "28 days (short)" for shares held two years. Into an
account holding no VTI yet, the same move failed with upstream's bare
"Failed to categorize posting 2". A move that writes a date, a sale with a
price that buys back, a purchase and a swap still write.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from bea_engine import protocol
from bea_engine.ledger import appending
from tests.report_helpers import bea, write_ledger

OPENED = """\
option "operating_currency" "USD"
2023-01-01 open Assets:Cash USD
2023-01-01 open Assets:OldBroker:VTI VTI
2023-01-01 open Assets:NewBroker:VTI VTI
2023-01-01 open Assets:NewBroker:VXUS VXUS
2023-01-01 open Income:Gains USD
2023-01-01 open Equity:Opening USD

2023-01-01 * "Opening"
  Assets:Cash  10000.00 USD
  Equity:Opening

2023-01-10 * "Buy VTI at the old broker"
  Assets:OldBroker:VTI  10 VTI {100.00 USD}
  Assets:Cash
"""

# The destination already holds VTI, so booking can cost `{}` there.
LEDGER = f"""{OPENED}
2024-06-03 * "Buy VTI at the new broker"
  Assets:NewBroker:VTI  2 VTI {{200.00 USD}}
  Assets:Cash
"""

TAIL = (
    "adds VTI at a cost with no date while the same transaction moves VTI out of its lots without a price, "
    "so booking would date the new lot 2025-01-06, the transaction's own day, and a sale would count its "
    "holding period from that day. The moved units were acquired on 2023-01-10: 10 VTI {100.00 USD, 2023-01-10} "
    "from Assets:OldBroker:VTI."
)
TRANSFER_HINT = (
    "Write the posting with the lot's date to keep it: 'Assets:NewBroker:VTI 10 VTI {100.00 USD, 2023-01-10}'. "
    "To date the lot 2025-01-06 on purpose, write that date in its cost."
)


def _add(ledger: Path, *postings: str, json_output: bool = False, date: str = "2025-01-06") -> Any:
    flags = [part for posting in postings for part in ("-p", posting)]
    head = ["--json"] if json_output else []
    argv = [*head, "--no-input", "--file", str(ledger), "add", "transaction", "Move", "--date", date, *flags]
    return bea(argv, ledger.parent)


def _message(result: Any, json_output: bool) -> str:
    if json_output:
        error = json.loads(result.stderr)["error"]
        assert error["category"] == "usage"
        return str(error["message"])
    return " ".join(result.stderr.split()).removeprefix("Error: ")


@pytest.mark.parametrize("json_output", [False, True])
@pytest.mark.parametrize(
    ("ledger_text", "typed"),
    [
        # `{}` on both legs, into an account already holding VTI.
        (LEDGER, "Assets:NewBroker:VTI 10 VTI {}"),
        # The destination's cost, but not its date.
        (LEDGER, "Assets:NewBroker:VTI 10 VTI {100.00 USD}"),
        # Into an account holding no VTI: upstream said "Failed to categorize posting 2".
        (OPENED, "Assets:NewBroker:VTI 10 VTI {}"),
    ],
    ids=["empty-cost", "cost-without-date", "into-an-empty-account"],
)
def test_a_transfer_that_leaves_the_lot_date_out_is_refused(
    tmp_path: Path, json_output: bool, ledger_text: str, typed: str
) -> None:
    ledger = write_ledger(tmp_path, ledger_text)
    result = _add(ledger, "Assets:OldBroker:VTI -10 VTI {}", typed, json_output=json_output)
    assert result.returncode == 2, result.stderr
    message = _message(result, json_output)
    assert message == f"--posting 2 {typed!r} {TAIL} {TRANSFER_HINT} Nothing was written."
    assert "Failed to categorize" not in message
    assert ledger.read_text() == ledger_text


def test_a_split_in_place_is_told_the_total_cost_form_with_the_date(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    result = _add(ledger, "Assets:OldBroker:VTI -10 VTI {}", "Assets:OldBroker:VTI 20 VTI {{1000.00 USD}}")
    assert result.returncode == 2, result.stderr
    message = _message(result, False)
    assert message.startswith("--posting 2 'Assets:OldBroker:VTI 20 VTI {{1000.00 USD}}' adds VTI at a cost")
    assert "'Assets:OldBroker:VTI 20 VTI {{1000.00 USD, 2023-01-10}}'" in message
    assert ledger.read_text() == LEDGER

    # The form the refusal gives writes, and keeps the acquisition date.
    fixed = _add(ledger, "Assets:OldBroker:VTI -10 VTI {}", "Assets:OldBroker:VTI 20 VTI {{1000.00 USD, 2023-01-10}}")
    assert fixed.returncode == 0, fixed.stderr
    query = bea(
        ["--json", "--file", str(ledger), "query", "SELECT cost_date WHERE date = 2025-01-06 AND number > 0"],
        tmp_path,
    )
    assert query.returncode == 0, query.stderr
    assert "2023-01-10" in query.stdout and "2025-01-06" not in query.stdout


def test_a_move_of_several_lots_gets_one_leg_per_lot(tmp_path: Path) -> None:
    text = f"""{LEDGER}
2024-02-01 * "Buy more VTI at the old broker"
  Assets:OldBroker:VTI  5 VTI {{150.00 USD}}
  Assets:Cash
"""
    ledger = write_ledger(
        tmp_path,
        text.replace("2023-01-01 open Assets:OldBroker:VTI VTI", '2023-01-01 open Assets:OldBroker:VTI VTI "FIFO"'),
    )
    before = ledger.read_text()
    result = _add(ledger, "Assets:OldBroker:VTI -15 VTI {}", "Assets:NewBroker:VTI 15 VTI {}")
    assert result.returncode == 2, result.stderr
    message = _message(result, False)
    assert "The moved units were acquired on 2023-01-10 and 2024-02-01:" in message
    assert (
        "Write it as 2 postings, one per lot, to keep their dates: "
        "'Assets:NewBroker:VTI 10 VTI {100.00 USD, 2023-01-10}', "
        "'Assets:NewBroker:VTI 5 VTI {150.00 USD, 2024-02-01}'."
    ) in message
    assert ledger.read_text() == before


@pytest.mark.parametrize(
    "postings",
    [
        # The control: the destination names the lot's date.
        ("Assets:OldBroker:VTI -10 VTI {}", "Assets:NewBroker:VTI 10 VTI {100.00 USD, 2023-01-10}"),
        # A new acquisition date on purpose, even the transaction's own.
        ("Assets:OldBroker:VTI -10 VTI {}", "Assets:NewBroker:VTI 10 VTI {100.00 USD, 2025-01-06}"),
        # A sale with a price that buys the same commodity back.
        (
            "Assets:OldBroker:VTI -10 VTI {} @ 250.00 USD",
            "Assets:NewBroker:VTI 10 VTI {250.00 USD}",
            "Income:Gains -1500.00 USD",
        ),
        # A buy-back at another cost, the gain booked from the difference.
        (
            "Assets:OldBroker:VTI -10 VTI {}",
            "Assets:NewBroker:VTI 10 VTI {120.00 USD}",
            "Income:Gains -200.00 USD",
        ),
        # A purchase.
        ("Assets:NewBroker:VTI 2 VTI {250.00 USD}", "Assets:Cash -500.00 USD"),
        # A swap between commodities.
        ("Assets:OldBroker:VTI -10 VTI {}", "Assets:NewBroker:VXUS 20 VXUS {50.00 USD}"),
    ],
    ids=["lot-date", "own-date", "sale-and-buy-back", "recosted-buy-back", "purchase", "swap"],
)
def test_other_transactions_at_cost_still_write(tmp_path: Path, postings: tuple[str, ...]) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    result = _add(ledger, *postings)
    assert result.returncode == 0, result.stderr
    assert '"Move"' in ledger.read_text()[len(LEDGER) :]


def test_the_dated_move_keeps_the_long_term_holding_period(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    moved = _add(ledger, "Assets:OldBroker:VTI -10 VTI {}", "Assets:NewBroker:VTI 10 VTI {100.00 USD, 2023-01-10}")
    assert moved.returncode == 0, moved.stderr
    sold = _add(
        ledger,
        "Assets:NewBroker:VTI -10 VTI {100.00 USD} @ 250.00 USD",
        "Assets:Cash 2500.00 USD",
        "Income:Gains",
        date="2025-02-03",
    )
    assert sold.returncode == 0, sold.stderr
    report = bea(["--json", "--file", str(ledger), "report", "capital-gains"], tmp_path)
    assert report.returncode == 0, report.stderr
    data = json.loads(report.stdout)["data"]
    assert [(row["acquired"], row["held_days"], row["long_held"]) for row in data["rows"]] == [
        ("2023-01-10", 755, True)
    ]
    assert data["totals"]["more_than_one_year"] == {"USD": "1500.00"}


def _rows() -> list[dict[str, Any]]:
    return [
        {
            "date": "2025-01-06",
            "narration": "Transfer in kind",
            "postings": [
                {"account": "Assets:OldBroker:VTI", "amount": "-10 VTI {}"},
                {"account": "Assets:NewBroker:VTI", "amount": "10 VTI {}"},
            ],
        },
        {
            "date": "2025-01-07",
            "narration": "Deposit",
            "postings": [
                {"account": "Assets:Cash", "amount": "5.00 USD"},
                {"account": "Equity:Opening", "amount": "-5.00 USD"},
            ],
        },
    ]


def test_a_bulk_row_moving_without_the_lot_date_is_refused_at_its_cost(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    source = tmp_path / "rows.json"
    source.write_text(json.dumps(_rows()))
    argv = ["--no-input", "--file", str(ledger), "add", "transactions", "--from", str(source)]
    expected = f"Row 1, postings.1.cost: the posting {TAIL} {TRANSFER_HINT}"

    whole = bea(argv, tmp_path)
    assert whole.returncode == 1, whole.stderr
    message = " ".join(whole.stderr.split())
    assert "1 of 2 row(s) failed validation; nothing was written." in message
    assert expected in message
    assert ledger.read_text() == LEDGER

    partial = bea(["--json", *argv, "--partial"], tmp_path)
    assert partial.returncode == 1, partial.stderr
    error = json.loads(partial.stderr)["error"]
    assert error["details"] == [expected]
    assert error["result"]["written_rows"] == [1]
    assert error["result"]["rejected_rows"] == [0]
    written = ledger.read_text()[len(LEDGER) :]
    assert '"Deposit"' in written and "Transfer in kind" not in written


def test_ask_text_moving_without_the_lot_date_is_refused(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, OPENED)
    text = '2025-01-06 * "Transfer in kind"\n  Assets:OldBroker:VTI  -10 VTI {}\n  Assets:NewBroker:VTI  10 VTI {}\n'
    with pytest.raises(protocol.UsageError) as refused:
        appending.answer(ledger, text, dry_run=True)
    assert str(refused.value) == f"Write rejected: Assets:NewBroker:VTI {TAIL} {TRANSFER_HINT}"
    assert ledger.read_text() == OPENED
