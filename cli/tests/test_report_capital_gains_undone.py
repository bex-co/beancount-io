"""Capital Gains takes an undone sale back, and tells it from a purchase (w1/733).

`bea update` changes no price, amount or lot, so a sale recorded wrong is
undone and recorded again. The report read the undoing entry as a purchase:
the undone sale stayed beside the right one, and the year's gain no longer
tied to the booked postings.
"""

from __future__ import annotations

import csv
import io
import json
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from beancount import loader
from beancount.core import data

from bea_engine import report
from tests.report_helpers import bea, write_ledger

HEAD = """\
option "operating_currency" "USD"
2025-01-01 open Assets:Bank USD
2025-01-01 open Assets:Coins
2025-01-01 open Assets:Wallet
2025-01-01 open Assets:Pooled "NONE"
2025-01-01 open Income:Gains
2025-01-01 open Income:Rewards
2025-01-01 open Expenses:Fees
2025-01-01 open Expenses:Losses
2025-01-01 open Equity:Opening
"""
LOT = "{60000.00 USD, 2026-01-10}"
OLD = "{60000.00 USD, 2025-01-10}"
DAY = "{100.00 USD}"  # a lot of the entry's own day
SHORT = "{100.00 USD, 2026-01-10}"


def _txn(day: str, *legs: str) -> str:
    return f'{day} * "x"\n' + "".join(f"  {leg}\n" for leg in legs)


def _sell(day: str, units: str, price: str, lot: str = LOT) -> str:
    cash = Decimal(units) * Decimal(price)
    return _txn(day, f"Assets:Coins  -{units} BTC {lot} @ {price} USD", f"Assets:Bank  {cash:.2f} USD", "Income:Gains")


def _undo(day: str, units: str, price: str, lot: str = LOT) -> str:
    cash = Decimal(units) * Decimal(price)
    return _txn(day, f"Assets:Coins  {units} BTC {lot} @ {price} USD", f"Assets:Bank  -{cash:.2f} USD", "Income:Gains")


BUY = _txn("2026-01-10", "Assets:Coins  0.10 BTC {60000.00 USD}", "Assets:Bank")
BUY_OLD = _txn("2025-01-10", "Assets:Coins  1 BTC {60000.00 USD}", "Assets:Bank")
BUY_DEAR = _txn("2026-02-10", "Assets:Coins  0.10 BTC {70000.00 USD}", "Assets:Bank")
DEAR = "{70000.00 USD, 2026-02-10}"
SOLD = _sell("2026-08-01", "0.03", "80000.00")
UNPRICED_UNDO = _txn(
    "2026-08-02", f"Assets:Coins  0.03 BTC {LOT}", "Assets:Bank  -2400.00 USD", "Income:Gains  600.00 USD"
)
BUY_X = _txn("2026-03-02", f"Assets:Coins  5 X {DAY}", "Assets:Bank")
SELL_X = _txn("2026-03-02", f"Assets:Coins  -5 X {DAY} @ 110.00 USD", "Assets:Bank  550.00 USD", "Income:Gains")
SHORT_X = _txn("2026-01-10", "Assets:Coins  -2 X {100.00 USD}", "Assets:Bank")
COVER_X = _txn(
    "2026-02-01", f"Assets:Coins  1 X {SHORT} @ 80.00 USD", "Assets:Bank  -80.00 USD", "Income:Gains  -20.00 USD"
)

# Each ledger, with the sold date, quantity, gain and days held of its rows.
UNDONE: dict[str, tuple[str, list[tuple[str, str, str, int | None]]]] = {
    "and recorded again at the right price": (
        BUY + SOLD + _undo("2026-08-01", "0.03", "80000.00") + _sell("2026-08-01", "0.03", "70000.00"),
        [("2026-08-01", "0.03", "600", 203), ("2026-08-01", "-0.03", "-600", 203), ("2026-08-01", "0.03", "300", 203)],
    ),
    "and recorded again from the right lot": (
        BUY
        + BUY_DEAR
        + _sell("2026-08-01", "0.05", "80000.00", DEAR)
        + _undo("2026-08-02", "0.05", "80000.00", DEAR)
        + _sell("2026-08-02", "0.05", "80000.00"),
        [("2026-08-01", "0.05", "500", 172), ("2026-08-02", "-0.05", "-500", 172), ("2026-08-02", "0.05", "1000", 204)],
    ),
    "the next year": (
        BUY + _sell("2026-08-01", "0.10", "80000.00") + _undo("2027-01-05", "0.10", "80000.00"),
        [("2026-08-01", "0.10", "2000", 203), ("2027-01-05", "-0.10", "-2000", 203)],
    ),
    "after the lot's anniversary": (
        BUY + SOLD + _undo("2027-02-01", "0.03", "80000.00"),
        [("2026-08-01", "0.03", "600", 203), ("2027-02-01", "-0.03", "-600", 203)],
    ),
    "in part": (
        BUY + _sell("2026-08-01", "0.06", "80000.00") + _undo("2026-08-09", "0.02", "80000.00"),
        [("2026-08-01", "0.06", "1200", 203), ("2026-08-09", "-0.02", "-400", 203)],
    ),
    "by an entry above it that day": (
        BUY + _undo("2026-08-01", "0.03", "80000.00") + SOLD,
        [("2026-08-01", "-0.03", "-600", 203), ("2026-08-01", "0.03", "600", 203)],
    ),
    "the one of two at its price": (
        BUY
        + SOLD
        + _sell("2026-08-05", "0.03", "90000.00")
        + _sell("2026-08-06", "0.02", "85000.00")
        + _undo("2026-08-09", "0.03", "80000.00"),
        [
            ("2026-08-01", "0.03", "600", 203),
            ("2026-08-05", "0.03", "900", 207),
            ("2026-08-06", "0.02", "500", 208),
            ("2026-08-09", "-0.03", "-600", 203),
        ],
    ),
    "the one of two at one price of as many units": (
        BUY_OLD
        + _sell("2026-01-05", "0.05", "80000.00", OLD)
        + _sell("2026-01-15", "0.03", "80000.00", OLD)
        + _undo("2026-02-01", "0.05", "80000.00", OLD),
        [
            ("2026-01-05", "0.05", "1000", 360),
            ("2026-01-15", "0.03", "600", 370),
            ("2026-02-01", "-0.05", "-1000", 360),
        ],
    ),
    "the later of two alike": (
        BUY_OLD
        + _sell("2026-01-05", "0.05", "80000.00", OLD)
        + _sell("2026-01-15", "0.05", "80000.00", OLD)
        + _undo("2026-02-01", "0.05", "80000.00", OLD),
        [
            ("2026-01-05", "0.05", "1000", 360),
            ("2026-01-15", "0.05", "1000", 370),
            ("2026-02-01", "-0.05", "-1000", 370),
        ],
    ),
    "both of two, one of each term": (
        BUY_OLD
        + _sell("2026-01-05", "0.05", "80000.00", OLD)
        + _sell("2026-01-15", "0.03", "80000.00", OLD)
        + _undo("2026-02-01", "0.08", "80000.00", OLD),
        [
            ("2026-01-05", "0.05", "1000", 360),
            ("2026-01-15", "0.03", "600", 370),
            ("2026-02-01", "-0.03", "-600", 370),
            ("2026-02-01", "-0.05", "-1000", 360),
        ],
    ),
    "out of two lots": (
        BUY
        + BUY_DEAR
        + _txn(
            "2026-08-01",
            f"Assets:Coins  -0.10 BTC {LOT} @ 80000.00 USD",
            f"Assets:Coins  -0.05 BTC {DEAR} @ 80000.00 USD",
            "Assets:Bank  12000.00 USD",
            "Income:Gains",
        )
        + _txn(
            "2026-08-02",
            f"Assets:Coins  0.10 BTC {LOT} @ 80000.00 USD",
            f"Assets:Coins  0.05 BTC {DEAR} @ 80000.00 USD",
            "Assets:Bank  -12000.00 USD",
            "Income:Gains",
        ),
        [
            ("2026-08-01", "0.10", "2000", 203),
            ("2026-08-01", "0.05", "500", 172),
            ("2026-08-02", "-0.10", "-2000", 203),
            ("2026-08-02", "-0.05", "-500", 172),
        ],
    ),
    "with a `@@` total": (
        BUY
        + _txn(
            "2026-08-01", f"Assets:Coins  -0.03 BTC {LOT} @@ 2399.99 USD", "Assets:Bank  2399.99 USD", "Income:Gains"
        )
        + _txn(
            "2026-08-02", f"Assets:Coins  0.03 BTC {LOT} @@ 2399.99 USD", "Assets:Bank  -2399.99 USD", "Income:Gains"
        ),
        [("2026-08-01", "0.03", "599.99", 203), ("2026-08-02", "-0.03", "-599.99", 203)],
    ),
    "with its fee given back": (
        BUY
        + _txn(
            "2026-08-01",
            f"Assets:Coins  -0.03 BTC {LOT} @ 80000.00 USD",
            "Expenses:Fees  5.00 USD",
            "Assets:Bank  2395.00 USD",
            "Income:Gains",
        )
        + _txn(
            "2026-08-02",
            f"Assets:Coins  0.03 BTC {LOT} @ 80000.00 USD",
            "Expenses:Fees  -5.00 USD",
            "Assets:Bank  -2395.00 USD",
            "Income:Gains",
        ),
        [("2026-08-01", "0.03", "600", 203), ("2026-08-02", "-0.03", "-600", 203)],
    ),
    "at a loss booked to expenses": (
        BUY
        + _txn(
            "2026-08-01",
            f"Assets:Coins  -0.03 BTC {LOT} @ 50000.00 USD",
            "Assets:Bank  1500.00 USD",
            "Expenses:Losses",
        )
        + _txn(
            "2026-08-02",
            f"Assets:Coins  0.03 BTC {LOT} @ 50000.00 USD",
            "Assets:Bank  -1500.00 USD",
            "Expenses:Losses",
        ),
        [("2026-08-01", "0.03", "-300", 203), ("2026-08-02", "-0.03", "300", 203)],
    ),
    "at its cost": (
        BUY
        + _txn("2026-08-01", f"Assets:Coins  -0.03 BTC {LOT} @ 60000.00 USD", "Assets:Bank  1800.00 USD")
        + _txn("2026-08-02", f"Assets:Coins  0.03 BTC {LOT} @ 60000.00 USD", "Assets:Bank  -1800.00 USD"),
        [("2026-08-01", "0.03", "0", 203), ("2026-08-02", "-0.03", "0", 203)],
    ),
    "in the entry that corrects its price": (
        BUY
        + SOLD
        + _txn(
            "2026-08-02",
            f"Assets:Coins  0.03 BTC {LOT} @ 80000.00 USD",
            f"Assets:Coins  -0.03 BTC {LOT} @ 70000.00 USD",
            "Assets:Bank  -300.00 USD",
            "Income:Gains",
        ),
        [("2026-08-01", "0.03", "600", 203), ("2026-08-02", "-0.03", "-600", 203), ("2026-08-02", "0.03", "300", 204)],
    ),
    "on the day its lot was bought": (
        BUY_X
        + SELL_X
        + _txn("2026-03-02", f"Assets:Coins  5 X {DAY} @ 110.00 USD", "Assets:Bank  -550.00 USD", "Income:Gains"),
        [("2026-03-02", "5", "50", 0), ("2026-03-02", "-5", "-50", 0)],
    ),
    "a cover of a short": (
        SHORT_X
        + COVER_X
        + _txn("2026-02-02", f"Assets:Coins  -1 X {SHORT} @ 80.00 USD", "Assets:Bank  80.00 USD", "Income:Gains"),
        [("2026-02-01", "1", "20", 22), ("2026-02-02", "-1", "-20", 22)],
    ),
    "out of an account booked NONE, with no lot date": (
        _txn("2026-01-10", f"Assets:Pooled  2 X {DAY}", "Assets:Bank")
        + _txn("2026-02-01", f"Assets:Pooled  -2 X {DAY} @ 120.00 USD", "Assets:Bank  240.00 USD", "Income:Gains")
        + _txn("2026-02-01", f"Assets:Pooled  2 X {DAY} @ 120.00 USD", "Assets:Bank  -240.00 USD", "Income:Gains"),
        [("2026-02-01", "2", "40", 22), ("2026-02-01", "-2", "-40", 22)],
    ),
}


def _answer(ledger: Path, **options: Any) -> dict[str, Any]:
    return report.answer(ledger, "capital-gains", **options)


def _figures(answer: dict[str, Any]) -> list[tuple[str, str, Decimal, int | None]]:
    return [
        (str(row["sold"]), str(row["quantity"]["number"]), Decimal(str(row["gain"]["number"])), row["held_days"])
        for row in answer["rows"]
    ]


def _total(answer: dict[str, Any]) -> Decimal:
    return sum((Decimal(str(bucket.get("USD", 0))) for bucket in answer["totals"].values()), Decimal(0))


def _booked(ledger: Path, year: int | None) -> Decimal:
    """What the ledger's gain postings hold, a gain above zero."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert not errors
    return -sum(
        (
            posting.units.number
            for entry in entries
            if isinstance(entry, data.Transaction) and year in (None, entry.date.year)
            for posting in entry.postings
            if posting.account in ("Income:Gains", "Expenses:Losses")
        ),
        Decimal(0),
    )


@pytest.mark.parametrize(("text", "expected"), UNDONE.values(), ids=UNDONE)
def test_an_undone_sale_is_taken_back(
    tmp_path: Path, text: str, expected: list[tuple[str, str, str, int | None]]
) -> None:
    ledger = write_ledger(tmp_path, HEAD + text)

    answer = _answer(ledger)

    assert _figures(answer) == [(sold, units, Decimal(gain), held) for sold, units, gain, held in expected]
    assert answer["unpriced_reductions"] == answer["undone_purchases"] == []
    for year in (None, 2025, 2026, 2027):
        period = _answer(ledger, **({} if year is None else {"time": str(year)}))
        assert _total(period) == _booked(ledger, year), year


def test_a_row_that_takes_a_sale_back_is_that_sale_with_every_sign_turned(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, HEAD + BUY + SOLD + _undo("2027-02-01", "0.03", "80000.00"))

    sale, back = _answer(ledger)["rows"]

    for figure in ("quantity", "proceeds", "basis", "gain"):
        assert back[figure] == {**sale[figure], "number": -sale[figure]["number"]}
    changed = {"sold", "quantity", "proceeds", "basis", "gain"}
    assert {key: back[key] for key in back.keys() - changed} == {key: sale[key] for key in sale.keys() - changed}
    # Held over a year by the day it was undone, but counted with the sale.
    totals = _answer(ledger, time="2027")["totals"]
    assert totals["one_year_or_less"] == {"USD": Decimal("-600")}
    assert totals["more_than_one_year"] == {}


def test_a_sale_held_more_than_a_year_is_taken_back_from_that_total(tmp_path: Path) -> None:
    ledger = write_ledger(
        tmp_path,
        HEAD
        + BUY_OLD
        + _sell("2026-01-05", "0.05", "80000.00", OLD)
        + _sell("2026-01-15", "0.03", "80000.00", OLD)
        + _undo("2026-02-01", "0.03", "80000.00", OLD),
    )

    totals = _answer(ledger)["totals"]

    assert totals["one_year_or_less"] == {"USD": Decimal("1000")}
    assert totals["more_than_one_year"] == {"USD": Decimal("0")}


@pytest.mark.parametrize(
    "undone",
    [
        _undo("2026-08-09", "0.05", "80000.00"),
        _undo("2026-08-09", "0.03", "80000.00") + _undo("2026-08-10", "0.03", "80000.00"),
    ],
    ids=["more units than were sold", "undone twice"],
)
def test_no_more_is_taken_back_than_was_sold(tmp_path: Path, undone: str) -> None:
    answer = _answer(write_ledger(tmp_path, HEAD + BUY + SOLD + undone))

    assert _figures(answer) == [("2026-08-01", "0.03", Decimal(600), 203), ("2026-08-09", "-0.03", Decimal(-600), 203)]


def test_an_entry_of_an_earlier_day_takes_no_sale_back(tmp_path: Path) -> None:
    answer = _answer(write_ledger(tmp_path, HEAD + BUY + _undo("2026-07-01", "0.03", "80000.00") + SOLD))

    assert _figures(answer) == [("2026-08-01", "0.03", Decimal(600), 203)]


def test_a_total_cost_lot_keeps_its_cent_after_a_sale_is_undone(tmp_path: Path) -> None:
    """The units that come back are no lot of their own written cost, so a later sale's basis stays as booked."""
    third = "{333.3333333333333333333333333 USD, 2026-01-10}"
    sales = "".join(
        _txn(
            f"2026-02-0{day}", "Assets:Coins  -1 X {2026-01-10} @ 600.00 USD", "Assets:Bank  600.00 USD", "Income:Gains"
        )
        for day in (1, 2)
    )
    ledger = write_ledger(
        tmp_path,
        HEAD
        + _txn("2026-01-10", "Assets:Coins  3 X {{1000.00 USD}}", "Assets:Bank")
        + sales
        + _txn("2026-02-03", f"Assets:Coins  1 X {third} @ 600.00 USD", "Assets:Bank  -600.00 USD", "Income:Gains")
        + _txn("2026-02-04", "Assets:Coins  -1 X {2026-01-10} @ 700.00 USD", "Assets:Bank  700.00 USD", "Income:Gains"),
    )

    answer = _answer(ledger)

    assert [str(row["gain"]["number"]) for row in answer["rows"]] == ["266.67", "266.67", "-266.67", "366.67"]
    assert _total(answer) == _booked(ledger, None)


IN_WALLET = _txn("2026-01-10", "Assets:Wallet  0.10 BTC {60000.00 USD}", "Assets:Bank")
ROW = ("2026-08-01", "0.03", Decimal(600), 203)
ROW_X = ("2026-03-02", "5", Decimal(50), 0)

# Units that come into a lot the account sold units of, and are no undone sale.
NOT_UNDONE = {
    "bought back that day": (BUY_X + SELL_X + BUY_X, ROW_X),
    "bought back that day with a price and a fee": (
        BUY_X
        + SELL_X
        + _txn(
            "2026-03-02",
            f"Assets:Coins  5 X {DAY} @ 100.50 USD",
            "Expenses:Fees  1.00 USD",
            "Assets:Bank  -501.00 USD",
        ),
        ROW_X,
    ),
    "transferred in": (
        BUY + IN_WALLET + SOLD + _txn("2026-08-02", f"Assets:Wallet  -0.02 BTC {LOT}", f"Assets:Coins  0.02 BTC {LOT}"),
        ROW,
    ),
    "transferred out and back": (
        BUY
        + SOLD
        + _txn("2026-08-02", f"Assets:Coins  -0.02 BTC {LOT}", f"Assets:Wallet  0.02 BTC {LOT}")
        + _txn("2026-08-03", f"Assets:Wallet  -0.02 BTC {LOT}", f"Assets:Coins  0.02 BTC {LOT}"),
        ROW,
    ),
    "carried in from equity at a price": (
        BUY + SOLD + _txn("2026-08-02", f"Assets:Coins  0.02 BTC {LOT} @ 80000.00 USD", "Equity:Opening"),
        ROW,
    ),
    "given as a reward at a price": (
        BUY + SOLD + _txn("2026-08-02", f"Assets:Coins  0.02 BTC {LOT} @ 80000.00 USD", "Income:Rewards"),
        ROW,
    ),
    "split and split back": (
        BUY
        + SOLD
        + _txn("2026-08-02", f"Assets:Coins  -0.07 BTC {LOT}", "Assets:Coins  0.14 BTC {30000.00 USD, 2026-01-10}")
        + _txn("2026-08-03", "Assets:Coins  -0.14 BTC {30000.00 USD, 2026-01-10}", f"Assets:Coins  0.07 BTC {LOT}"),
        ROW,
    ),
    "a return of capital put right": (
        BUY
        + SOLD
        + _txn(
            "2026-08-02",
            f"Assets:Coins  -0.07 BTC {LOT}",
            "Assets:Coins  0.07 BTC {59000.00 USD, 2026-01-10}",
            "Assets:Bank  70.00 USD",
        )
        + _txn(
            "2026-08-03",
            "Assets:Coins  -0.07 BTC {59000.00 USD, 2026-01-10}",
            f"Assets:Coins  0.07 BTC {LOT}",
            "Assets:Bank  -70.00 USD",
        ),
        ROW,
    ),
    "carried through equity at the year's close": (
        BUY
        + SOLD
        + _txn("2026-12-31", f"Assets:Coins  -0.07 BTC {LOT}", "Equity:Opening")
        + _txn("2027-01-01", f"Assets:Coins  0.07 BTC {LOT}", "Equity:Opening"),
        ROW,
    ),
    "sold short again that day": (
        SHORT_X
        + _txn("2026-01-10", f"Assets:Coins  1 X {SHORT} @ 80.00 USD", "Assets:Bank  -80.00 USD", "Income:Gains")
        + _txn("2026-01-10", f"Assets:Coins  -1 X {DAY}", "Assets:Bank  100.00 USD"),
        ("2026-01-10", "1", Decimal(20), 0),
    ),
}


@pytest.mark.parametrize(("text", "row"), NOT_UNDONE.values(), ids=NOT_UNDONE)
def test_a_purchase_or_a_move_into_a_sold_lot_takes_nothing_back(
    tmp_path: Path, text: str, row: tuple[str, str, Decimal, int]
) -> None:
    answer = _answer(write_ledger(tmp_path, HEAD + text))

    assert _figures(answer) == [row]
    assert not answer.get("undone_purchases")
    assert [item for item in answer["unpriced_reductions"] if item["quantity"]["number"] < 0] == []


NOTE = BUY + SOLD + _undo("2026-08-01", "0.03", "80000.00") + _sell("2026-08-01", "0.03", "70000.00")
NEGATIVE = "A row with a negative QTY takes an undone sale back, and is held as long as that sale was.\n"


def _bea(tmp_path: Path, text: str, *args: str) -> tuple[Path, str]:
    ledger = write_ledger(tmp_path, HEAD + text)
    proc = bea(["--file", str(ledger), *args], tmp_path)
    assert (proc.returncode, proc.stderr) == (0, "")
    return ledger, proc.stdout


def test_the_text_says_what_a_negative_row_is(tmp_path: Path) -> None:
    _, out = _bea(tmp_path, NOTE, "report", "capital-gains", "--time", "2026")

    (back,) = (line.split() for line in out.splitlines() if "-0.03 BTC" in line)
    assert " ".join(back) == (
        "2026-08-01 Assets:Coins BTC 2026-01-10 203 days (short) -0.03 BTC -2,400.00 USD -1,800.00 USD -600.00 USD"
    )
    assert "  One year or less:    300.00 USD\n" in out
    assert out.endswith("\n\n" + NEGATIVE)

    _, plain = _bea(tmp_path, BUY + SOLD, "report", "capital-gains")
    assert NEGATIVE not in plain


def test_json_and_csv_carry_the_negative_row(tmp_path: Path) -> None:
    _, out = _bea(tmp_path, NOTE, "--json", "report", "capital-gains")
    answer = json.loads(out)["data"]
    assert [row["gain"]["number"] for row in answer["rows"]] == ["600.0000", "-600.0000", "300.0000"]
    assert answer["totals"]["one_year_or_less"] == {"USD": "300.0000"}
    assert "undone_purchases" not in answer

    _, out = _bea(tmp_path, NOTE, "report", "capital-gains", "--format", "csv")
    rows = list(csv.DictReader(io.StringIO(out)))
    assert [row["gain"] for row in rows] == ["600.0000", "-600.0000", "300.0000"]


def test_an_undone_sale_without_a_price_is_named(tmp_path: Path) -> None:
    ledger, out = _bea(tmp_path, BUY + SOLD + UNPRICED_UNDO, "report", "capital-gains")
    line = 1 + ledger.read_text().splitlines().index('2026-08-02 * "x"')
    named = (
        f"1 undone sale without a price is not taken back above: {ledger}:{line} "
        "(add @ PRICE, the price it was sold at).\n"
    )
    assert out.endswith("\n\n" + named)

    # Alone in its period, it is still named.
    _, out = _bea(tmp_path, BUY + SOLD + UNPRICED_UNDO, "report", "capital-gains", "--from-date", "2026-08-02")
    assert out.endswith("No priced sales.\n\n" + named)

    _, out = _bea(tmp_path, BUY + SOLD + UNPRICED_UNDO, "--json", "report", "capital-gains")
    (item,) = json.loads(out)["data"]["unpriced_reductions"]
    assert item["quantity"] == {"number": "-0.03", "currency": "BTC"}
    assert (item["date"], item["line"], item["acquired"]) == ("2026-08-02", line, "2026-01-10")

    # The price it asks for takes the sale back.
    priced = UNPRICED_UNDO.replace(LOT, f"{LOT} @ 80000.00 USD")
    _, out = _bea(tmp_path, BUY + SOLD + priced, "report", "capital-gains")
    assert "  One year or less:    0.00 USD\n" in out
    assert "without a price" not in out


def test_an_undone_purchase_is_not_asked_for_a_price(tmp_path: Path) -> None:
    """With one it would be reported as a sale that never happened."""
    undone = _txn("2026-02-11", f"Assets:Coins  -0.05 BTC {DEAR}", "Assets:Bank  3500.00 USD")
    text = BUY + BUY_DEAR.replace("0.10", "0.05") + undone
    ledger, out = _bea(tmp_path, text, "report", "capital-gains")
    line = 1 + ledger.read_text().splitlines().index('2026-02-11 * "x"')

    assert out.endswith(
        f"No priced sales.\n\n1 lot reduction without a price books no gain and is not counted: {ledger}:{line} "
        "(leave it as it is if it undoes a purchase; if it is a sale at cost, add its cost as @ PRICE).\n"
    )

    # An assigned option and a merger paid partly in cash take another lot in.
    for one in (
        _txn("2026-01-10", "Assets:Coins  -1 PUT {210.00 USD}", "Assets:Bank  210.00 USD")
        + _txn(
            "2026-02-11",
            "Assets:Coins  1 PUT {210.00 USD, 2026-01-10}",
            "Assets:Coins  100 X {477.90 USD}",
            "Assets:Bank  -48000.00 USD",
        ),
        BUY_X
        + _txn(
            "2026-04-01",
            "Assets:Coins  -5 X {100.00 USD, 2026-03-02}",
            "Assets:Coins  1 Y {400.00 USD, 2026-03-02}",
            "Assets:Bank  100.00 USD",
        ),
    ):
        _, out = _bea(tmp_path, one, "report", "capital-gains")
        assert out.splitlines()[-1].startswith("1 lot reduction without a price is not counted")

    # Its fee came back too: still no sale. Another fee paid is a sale's.
    fee = _txn(
        "2026-02-10", "Assets:Coins  0.05 BTC {70000.00 USD}", "Expenses:Fees  5.00 USD", "Assets:Bank  -3505.00 USD"
    )
    for posted, cash, said in (("-5.00", "3505.00", "books no gain and"), ("5.00", "3495.00", "is not counted:")):
        given_up = _txn(
            "2026-02-11",
            f"Assets:Coins  -0.05 BTC {DEAR}",
            f"Expenses:Fees  {posted} USD",
            f"Assets:Bank  {cash} USD",
        )
        _, out = _bea(tmp_path, BUY + fee + given_up, "report", "capital-gains")
        assert out.splitlines()[-1].startswith(f"1 lot reduction without a price {said}")
