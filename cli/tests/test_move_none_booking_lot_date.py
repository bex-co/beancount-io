"""A move out of an account under NONE booking that leaves the lot's date out is refused (w1/565).

w1/555 refused a move that re-dates its lot by booking the reduction with
Beancount's `book_reductions`, which matches no lot under NONE, so the move
went unjudged there. `-10 VTI {100.00 USD}` beside `10 VTI {100.00 USD}`
wrote at exit 0, the source kept its lot beside a short dated the move's
day, and a sale a month later read "28 days (short)" for shares held two
years. With `{}` on both legs the refusal was upstream's bare "Failed to
categorize posting 2". Under NONE only a source leg with the lot's date
cancels the lot, so the refusal dates both legs.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import pytest

from bea_engine import protocol
from bea_engine.ledger import appending
from tests.report_helpers import bea, write_ledger

LEDGER = """option "operating_currency" "USD"
{option}
2023-01-01 open Assets:Cash USD
2023-01-01 open Assets:OldBroker:VTI VTI{booking}
2023-01-01 open Assets:NewBroker:VTI VTI
2023-01-01 open Income:Gains USD
2023-01-01 open Equity:Opening USD

2023-01-01 * "Opening"
  Assets:Cash  10000.00 USD
  Equity:Opening

2023-01-10 * "Buy VTI at the old broker"
  Assets:OldBroker:VTI  10 VTI {{100.00 USD}}
  Assets:Cash
"""
ACCOUNT = LEDGER.format(option="", booking=' "NONE"')
OPTION = LEDGER.format(option='option "booking_method" "NONE"', booking="")

SAID = (
    "adds VTI at a cost with no date while the same transaction moves VTI out of its lots without a price, "
    "so booking would date the new lot 2025-01-06, the transaction's own day, and a sale would count its "
    "holding period from that day."
)
TAIL = (
    f"{SAID} The moved units were acquired on 2023-01-10: 10 VTI {{100.00 USD, 2023-01-10}} from Assets:OldBroker:VTI."
)
SOURCE = "'Assets:OldBroker:VTI -10 VTI {100.00 USD, 2023-01-10}'"
DEST = "'Assets:NewBroker:VTI 10 VTI {100.00 USD, 2023-01-10}'"
KEEP = f"Write the posting with the lot's date to keep it: {DEST}."
AGAIN = "To date the lot 2025-01-06 on purpose, write that date in its cost."
# The source leg as each form leaves it: a cost with no date, or `{}` (the w1/473 wording).
STATED = (
    "Assets:OldBroker:VTI is booked NONE, which matches no lot, so a move names the lot it reduces by its cost "
    "and date, and 'Assets:OldBroker:VTI -10 VTI {100.00 USD}' opens a VTI short dated 2025-01-06 beside the lot "
    f"instead: {SOURCE}."
)
EMPTY = (
    "NONE booking never fills {} from a held lot, so a move names the lot it reduces, and Assets:OldBroker:VTI "
    f"holds 1 VTI lot: {SOURCE}."
)


def _add(ledger: Path, *postings: str, json_output: bool = False, date: str = "2025-01-06") -> Any:
    flags = [part for posting in postings for part in ("-p", posting)]
    head = ["--json"] if json_output else []
    argv = [*head, "--no-input", "--file", str(ledger), "add", "transaction", "Move", "--date", date, *flags]
    return bea(argv, ledger.parent)


def _message(result: Any, json_output: bool = False) -> str:
    if json_output:
        error = json.loads(result.stderr)["error"]
        assert error["category"] == "usage"
        return str(error["message"])
    return " ".join(result.stderr.split()).removeprefix("Error: ")


@pytest.mark.parametrize("content", [ACCOUNT, OPTION], ids=["account-none", "option-none"])
@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
@pytest.mark.parametrize(
    ("moved", "typed", "source"),
    [
        # The issue's case 1: the cost on both legs, no date.
        ("Assets:OldBroker:VTI -10 VTI {100.00 USD}", "Assets:NewBroker:VTI 10 VTI {100.00 USD}", STATED),
        # Case 2: `{}` on both legs, which upstream refused as "Failed to categorize posting 2".
        ("Assets:OldBroker:VTI -10 VTI {}", "Assets:NewBroker:VTI 10 VTI {}", EMPTY),
        # `{}` whose cost the destination fills, which w1/473 told the sale form with a price to invent.
        ("Assets:OldBroker:VTI -10 VTI {}", "Assets:NewBroker:VTI 10 VTI {100.00 USD}", EMPTY),
        # The source names the lot; the destination still leaves the date out.
        ("Assets:OldBroker:VTI -10 VTI {100.00 USD, 2023-01-10}", "Assets:NewBroker:VTI 10 VTI {}", ""),
    ],
    ids=["cost-without-date", "empty-cost", "empty-cost-filled", "dated-source"],
)
def test_a_move_out_of_a_none_account_is_refused_with_both_legs_dated(
    tmp_path: Path, content: str, json_output: bool, moved: str, typed: str, source: str
) -> None:
    ledger = write_ledger(tmp_path, content)
    result = _add(ledger, moved, typed, json_output=json_output)
    assert result.returncode == 2, result.stderr
    message = _message(result, json_output)
    hint = " ".join(part for part in (KEEP, source, AGAIN) if part)
    assert message == f"--posting 2 {typed!r} {TAIL} {hint} Nothing was written."
    assert "Failed to categorize" not in message
    assert ledger.read_text() == content


def test_writing_the_refusal_legs_keeps_the_long_term_holding_period(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, ACCOUNT)
    refused = _add(ledger, "Assets:OldBroker:VTI -10 VTI {100.00 USD}", "Assets:NewBroker:VTI 10 VTI {100.00 USD}")
    assert refused.returncode == 2, refused.stderr
    # The legs the refusal gives, each with the lot's date.
    legs = re.findall(r"'(Assets:\w+:VTI -?10 VTI \{[^'}]+, \d{4}-\d\d-\d\d\})'", _message(refused))
    assert sorted(legs) == sorted([DEST.strip("'"), SOURCE.strip("'")])

    moved = _add(ledger, *legs)
    assert moved.returncode == 0, moved.stderr
    held = bea(
        [
            "--json",
            "--file",
            str(ledger),
            "query",
            "SELECT account, sum(number) AS held WHERE account ~ 'Broker' GROUP BY account ORDER BY account",
        ],
        tmp_path,
    )
    assert held.returncode == 0, held.stderr
    # The source's dated leg cancels its lot instead of opening a short beside it.
    rows = {row[0]: row[1] for row in json.loads(held.stdout)["data"]["rows"]}
    assert rows["Assets:NewBroker:VTI"] == "10" and rows["Assets:OldBroker:VTI"] == "0"
    lots = bea(
        ["--json", "--file", str(ledger), "query", "SELECT account, cost_date WHERE account ~ 'Broker'"], tmp_path
    )
    assert lots.returncode == 0, lots.stderr
    assert "2025-01-06" not in lots.stdout

    sold = _add(
        ledger,
        "Assets:NewBroker:VTI -10 VTI {100.00 USD, 2023-01-10} @ 250.00 USD",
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


SECOND = """
2023-03-01 * "Buy more VTI at the old broker"
  Assets:OldBroker:VTI  5 VTI {100.00 USD}
  Assets:Cash
"""
LOTS = "10 VTI {100.00 USD, 2023-01-10}, 5 VTI {100.00 USD, 2023-03-01}"


@pytest.mark.parametrize(
    ("moved", "said"),
    [
        (
            "Assets:OldBroker:VTI -10 VTI {100.00 USD}",
            "Assets:OldBroker:VTI is booked NONE, which matches no lot, so a move names the lot it reduces by its "
            "cost and date, and 'Assets:OldBroker:VTI -10 VTI {100.00 USD}' matches 2 of the VTI lots "
            f"Assets:OldBroker:VTI holds: {LOTS}. Write the cost and date of the lot it moves in that posting and "
            "in this one, one posting per lot.",
        ),
        (
            "Assets:OldBroker:VTI -10 VTI {125.00 USD}",
            "Assets:OldBroker:VTI is booked NONE, which matches no lot, so a move names the lot it reduces by its "
            "cost and date, and 'Assets:OldBroker:VTI -10 VTI {125.00 USD}' matches none of the VTI lots "
            f"Assets:OldBroker:VTI holds: {LOTS}. Write the cost and date of the lot it moves in that posting and "
            "in this one, one posting per lot.",
        ),
        (
            "Assets:OldBroker:VTI -10 VTI {}",
            "NONE booking never fills {} from a held lot, so a move names the lot it reduces, and "
            f"Assets:OldBroker:VTI holds 2 VTI lots: {LOTS}. Write the cost and date of the lot it moves in "
            "'Assets:OldBroker:VTI -10 VTI {}' and in this posting, one posting per lot.",
        ),
    ],
    ids=["several-at-the-cost", "none-at-the-cost", "empty-cost"],
)
def test_a_none_move_naming_no_single_lot_says_so_and_asks_for_the_date(tmp_path: Path, moved: str, said: str) -> None:
    ledger = write_ledger(tmp_path, ACCOUNT + SECOND)
    typed = "Assets:NewBroker:VTI 10 VTI {}"
    result = _add(ledger, moved, typed)
    assert result.returncode == 2, result.stderr
    assert _message(result) == f"--posting 2 {typed!r} {SAID} {said} {AGAIN} Nothing was written."
    assert ledger.read_text() == ACCOUNT + SECOND


@pytest.mark.parametrize(
    "postings",
    [
        # The issue's control 4: both legs name the lot's date.
        (SOURCE.strip("'"), DEST.strip("'")),
        # A sale with a price, whose lot the source names.
        (
            "Assets:OldBroker:VTI -10 VTI {100.00 USD, 2023-01-10} @ 250.00 USD",
            "Assets:Cash 2500.00 USD",
            "Income:Gains",
        ),
        # A sale with a price that names no date: no move, so nothing to keep.
        ("Assets:OldBroker:VTI -4 VTI {100.00 USD} @ 250.00 USD", "Assets:Cash 1000.00 USD", "Income:Gains"),
        # A new holding period on purpose, the move's own day in both costs.
        (
            "Assets:OldBroker:VTI -10 VTI {100.00 USD, 2023-01-10}",
            "Assets:NewBroker:VTI 10 VTI {100.00 USD, 2025-01-06}",
        ),
        # A purchase into the NONE account.
        ("Assets:OldBroker:VTI 2 VTI {250.00 USD}", "Assets:Cash -500.00 USD"),
    ],
    ids=["dated-move", "dated-sale", "priced-sale", "own-date", "purchase"],
)
def test_other_none_transactions_still_write(tmp_path: Path, postings: tuple[str, ...]) -> None:
    ledger = write_ledger(tmp_path, ACCOUNT)
    result = _add(ledger, *postings)
    assert result.returncode == 0, result.stderr
    assert '"Move"' in ledger.read_text()[len(ACCOUNT) :]


def test_a_bulk_row_moving_out_of_a_none_account_is_refused_at_its_cost(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, ACCOUNT)
    rows = [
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
    source = tmp_path / "rows.json"
    source.write_text(json.dumps(rows))
    argv = ["--json", "--no-input", "--file", str(ledger), "add", "transactions", "--from", str(source), "--partial"]
    partial = bea(argv, tmp_path)
    assert partial.returncode == 1, partial.stderr
    error = json.loads(partial.stderr)["error"]
    assert error["details"] == [f"Row 1, postings.1.cost: the posting {TAIL} {KEEP} {EMPTY} {AGAIN}"]
    assert error["result"]["written_rows"] == [1]
    assert error["result"]["rejected_rows"] == [0]
    written = ledger.read_text()[len(ACCOUNT) :]
    assert '"Deposit"' in written and "Transfer in kind" not in written


def test_ask_text_moving_out_of_a_none_account_is_refused(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, ACCOUNT)
    text = (
        '2025-01-06 * "Transfer in kind"\n'
        "  Assets:OldBroker:VTI  -10 VTI {100.00 USD}\n"
        "  Assets:NewBroker:VTI  10 VTI {100.00 USD}\n"
    )
    with pytest.raises(protocol.UsageError) as refused:
        appending.answer(ledger, text, dry_run=True)
    assert str(refused.value) == f"Write rejected: Assets:NewBroker:VTI {TAIL} {KEEP} {STATED} {AGAIN}"
    assert ledger.read_text() == ACCOUNT
