"""A split with cash for a fraction of a share is told the two transactions to write (w1/782).

A reverse split 1 for 2 of 21 shares leaves ten, and the broker pays 40.00 for the half. Typed as one entry it was told
`10 ACME {{798.00 USD, 2023-10-10}}`, the cost of all 21 for the ten: followed, 40.00 was booked as gain in place of
2.00, or with the gain typed the entry was 38.00 off, and `report capital-gains` had no sale. Every answer that prints
numbers is followed here as printed, and judged by a load of its own and by the report.
"""

from __future__ import annotations

import json
import re
from decimal import Decimal
from pathlib import Path
from typing import NamedTuple

import pytest

from bea_engine import protocol, report
from bea_engine.ledger import adding, appending, updating
from tests.test_customer_return_lot_hint import IMPORTER, _posted, _row, _told_rows
from tests.test_uncosted_sale_refused import _bea

OPENS = """option "operating_currency" "USD"
2023-01-01 open Assets:Broker{booking}
2023-01-01 open Assets:Other
2023-01-01 open Assets:Cash
2023-01-01 open Income:Gains
2023-01-01 open Income:Dividends
2023-01-01 open Expenses:Fees
2023-01-01 open Expenses:Losses
2023-01-01 open Equity:Opening
"""
OUT, TEN, CASH = "Assets:Broker -21 ACME {}", "Assets:Broker 10 ACME {}", "Assets:Cash 40.00 USD"
GAIN, TWO = "Income:Gains", "Income:Gains -2.00 USD"
NOTE = [OUT, TEN, CASH]
ON_PURPOSE = " To date the lot 2024-12-02 on purpose, write that date in its cost."
ALL_THEY_COST = "Write the posting with the lot's date to keep it: 'Assets:Broker 10 ACME {{798.00 USD, 2023-10-10}}'."
HALF = (
    "The split whole: 'Assets:Broker -21 ACME {}' and 'Assets:Broker 10.5 ACME {76.00 USD, 2023-10-10}'. Then the "
    "fraction sold: 'Assets:Broker -0.5 ACME {76.00 USD, 2023-10-10} @ 80.00 USD', 'Assets:Cash 40.00 USD' and "
    "'Income:Gains' with no amount."
)
SURE = (
    "The money is for a fraction of a share: by these amounts, 38.00 USD of the 798.00 USD that the 21 ACME cost, "
    "which is 0.5 of a new share at 1 for 2. Write two transactions instead. "
)
LOOKS_LIKE = "The money looks like cash for a fraction of a share"
NOT_SAID = ", and the transaction does not say how large it is. "
IF_HALF = (
    "If the split was 1 for 2, so that the 21 ACME became 10.5 and 0.5 was paid out, write two transactions instead. "
)
ANOTHER = " At another ratio, the units and the costs are others."
MORE_THAN_ONE = ", and these amounts fit more than one size of it."
NO_USUAL = ", but no usual split leaves one of the size that these amounts say. "


def _bought(units: str, cost: str = "38.00 USD", day: str = "2023-10-10") -> str:
    return _posted(day, '"Buy"', f"Assets:Broker  {units} ACME {{{cost}}}", "Assets:Cash")


def _bought_monthly(lots: list[tuple[str, str]]) -> list[str]:
    return [_bought(units, cost, f"2023-{10 + at}-10") for at, (units, cost) in enumerate(lots)]


OLD, NEW = _bought("11", "30.00 USD"), _bought("10", "40.00 USD", "2023-11-10")


def _ledger(folder: Path, *history: str, booking: str = "") -> Path:
    (folder / ".git").mkdir(exist_ok=True)
    ledger = folder / "main.bean"
    opens = OPENS.format(booking=f' "{booking}"' if booking else "")
    ledger.write_text(opens + "".join(history or [_bought("21")]))
    return ledger


def _write(ledger: Path, *legs: str) -> None:
    appending.answer(ledger, _posted("2024-12-02", '"split"', *legs))


def _refused(ledger: Path, *legs: str) -> str:
    """What the entry is told after the lots that it gives up."""
    before = ledger.read_text()
    with pytest.raises(protocol.EngineError) as refused:
        _write(ledger, *legs)
    assert ledger.read_text() == before
    said = " ".join([str(refused.value), *(getattr(refused.value, "details", None) or [])])
    assert said.endswith(ON_PURPOSE)
    return said.partition(" from Assets:Broker. ")[2].removesuffix(ON_PURPOSE)


def _printed(said: str, **filled: str) -> list[list[str]]:
    """The postings of the two transactions, with the names in them `filled` in."""
    found = []
    parts = re.search(
        r"The split whole: (.*?)(?:, where .*?)?\. Then the fraction sold(?:, .*?)?: (.*?)\.(?: |$)", said
    )
    assert parts
    for text in parts.groups():
        for name, number in filled.items():
            text = text.replace(name, number)
        printed = re.findall(r"'([^']+)'|(an income account) with no amount for the gain", text)
        found.append([leg or GAIN for leg, _ in printed])
    return found


class Books(NamedTuple):
    """What the ledger holds after both, by a load of its own, and what the report has of the sale."""

    lots: dict[str, Decimal]
    gain: Decimal
    cash: Decimal
    rows: list[tuple[str, str, str, str]]  # acquired, quantity, basis, gain


def _books(ledger: Path) -> Books:
    from beancount import loader
    from beancount.core import data

    entries, errors, _ = loader.load_file(str(ledger))
    assert not errors
    lots: dict[str, Decimal] = {}
    totals = {"Income": Decimal(0), "Expenses": Decimal(0), "Assets:Cash": Decimal(0)}
    for entry in entries:
        for leg in entry.postings if isinstance(entry, data.Transaction) else []:
            if leg.cost:
                spec = f"{leg.cost.number} {leg.cost.date}"
                lots[spec] = lots.get(spec, Decimal(0)) + leg.units.number
            elif entry.date.year == 2024:
                root = leg.account if leg.account == "Assets:Cash" else leg.account.split(":")[0]
                totals[root] += leg.units.number
    sales = report.answer(ledger, "capital-gains", from_date="2024-01-01")["rows"]
    rows = [
        (str(row["acquired"]), *(format(row[key]["number"].normalize(), "f") for key in ("quantity", "basis", "gain")))
        for row in sales
    ]
    held = {spec: units for spec, units in lots.items() if units}
    return Books(held, -totals["Income"] - totals["Expenses"], totals["Assets:Cash"], rows)  # type: ignore[arg-type]


def _follow(ledger: Path, said: str, **filled: str) -> Books:
    for legs in _printed(said, **filled):
        _write(ledger, *legs)
    return _books(ledger)


# The entry of the note, and how it may be typed.


class Case(NamedTuple):
    legs: list[str]
    told: str
    held: dict[str, str]  # units by cost and date
    gain: str
    row: tuple[str, str, str, str]  # acquired, quantity, basis, gain
    history: tuple[str, ...] = ()
    booking: str = ""


TEN_LEFT = {"76.00 2023-10-10": "10"}
HALF_SOLD = ("2023-10-10", "0.5", "38", "2")
ASSUMED = f"{LOOKS_LIKE}{NOT_SAID}{IF_HALF}{HALF}{ANOTHER}"


def _half(price: str, *beside: str) -> str:
    """The two transactions for the half share, sold at another price or with other postings."""
    *most, last = beside
    listed = f"{', '.join(most)} and {last}" if most else last
    joined = ", " if most else " and "
    return (
        "The split whole: 'Assets:Broker -21 ACME {}' and 'Assets:Broker 10.5 ACME {76.00 USD, 2023-10-10}'. Then the "
        f"fraction sold: 'Assets:Broker -0.5 ACME {{76.00 USD, 2023-10-10}} @ {price}'{joined}{listed}."
    )


OPEN_GAIN = "'Income:Gains' with no amount"
CASES = {
    "gain-typed": Case([*NOTE, TWO], SURE + HALF, TEN_LEFT, "2.00", HALF_SOLD),
    "gain-open": Case([*NOTE, GAIN], ASSUMED, TEN_LEFT, "2.00", HALF_SOLD),
    "postings-in-another-order": Case([GAIN, CASH, TEN, OUT], ASSUMED, TEN_LEFT, "2.00", HALF_SOLD),
    "rounded-to-the-cent": Case(
        [OUT, TEN, "Assets:Cash 40.01 USD", "Income:Gains -2.01 USD"],
        SURE + _half("80.02 USD", "'Assets:Cash 40.01 USD'", OPEN_GAIN),
        TEN_LEFT,
        "2.01",
        ("2023-10-10", "0.5", "38", "2.01"),
    ),
    "one-cent-off": Case(
        [OUT, TEN, CASH, "Income:Gains -2.01 USD"],
        SURE.replace("38.00 USD of", "37.99 USD of") + HALF,
        TEN_LEFT,
        "2.00",
        HALF_SOLD,
    ),
    "a-loss-in-income": Case(
        [OUT, TEN, "Assets:Cash 35.00 USD", "Income:Gains 3.00 USD"],
        SURE + _half("70.00 USD", "'Assets:Cash 35.00 USD'", OPEN_GAIN),
        TEN_LEFT,
        "-3.00",
        ("2023-10-10", "0.5", "38", "-3"),
    ),
    "a-loss-in-an-expense": Case(
        [OUT, TEN, "Assets:Cash 35.00 USD", "Expenses:Losses 3.00 USD"],
        SURE + _half("70.00 USD", "'Assets:Cash 35.00 USD'", "'Expenses:Losses' with no amount"),
        TEN_LEFT,
        "-3.00",
        ("2023-10-10", "0.5", "38", "-3"),
    ),
    "a-loss-left-open": Case(
        [OUT, TEN, "Assets:Cash 35.00 USD", "Expenses:Losses"],
        LOOKS_LIKE
        + NOT_SAID
        + IF_HALF
        + _half("70.00 USD", "'Assets:Cash 35.00 USD'", "'Expenses:Losses' with no amount")
        + ANOTHER,
        TEN_LEFT,
        "-3.00",
        ("2023-10-10", "0.5", "38", "-3"),
    ),
    "a-gain-of-nothing": Case(
        [OUT, TEN, "Assets:Cash 38.00 USD", "Income:Gains 0.00 USD"],
        SURE + _half("76.00 USD", "'Assets:Cash 38.00 USD'"),
        TEN_LEFT,
        "0.00",
        ("2023-10-10", "0.5", "38", "0"),
    ),
    "no-gain-posting": Case(
        NOTE,
        LOOKS_LIKE
        + NOT_SAID
        + IF_HALF
        + _half("80.00 USD", "'Assets:Cash 40.00 USD'", "an income account with no amount for the gain")
        + ANOTHER,
        TEN_LEFT,
        "2.00",
        HALF_SOLD,
    ),
    "a-fee-beside-the-gain": Case(
        [OUT, TEN, "Assets:Cash 39.00 USD", "Expenses:Fees 1.00 USD", TWO],
        SURE + _half("80.00 USD", "'Assets:Cash 39.00 USD'", "'Expenses:Fees 1.00 USD'", OPEN_GAIN),
        TEN_LEFT,
        "1.00",
        HALF_SOLD,
    ),
    "a-fee-left-open": Case(
        [OUT, TEN, "Assets:Cash 39.00 USD", "Expenses:Fees", TWO],
        LOOKS_LIKE
        + NOT_SAID
        + IF_HALF
        + _half("80.00 USD", "'Assets:Cash 39.00 USD'", "'Expenses:Fees' with no amount", f"'{TWO}'")
        + ANOTHER,
        TEN_LEFT,
        "1.00",
        HALF_SOLD,
    ),
    "a-fee-and-no-gain": Case(
        [OUT, TEN, "Assets:Cash 39.00 USD", "Expenses:Fees 1.00 USD"],
        LOOKS_LIKE
        + NOT_SAID
        + IF_HALF
        + _half(
            "80.00 USD",
            "'Assets:Cash 39.00 USD'",
            "'Expenses:Fees 1.00 USD'",
            "an income account with no amount for the gain",
        )
        + ANOTHER,
        TEN_LEFT,
        "1.00",
        HALF_SOLD,
    ),
    "a-gain-is-no-expense": Case(
        [OUT, TEN, CASH, "Expenses:Fees"],
        LOOKS_LIKE
        + NOT_SAID
        + IF_HALF
        + _half("80.00 USD", "'Assets:Cash 40.00 USD'", "an income account with no amount for the gain")
        + ANOTHER,
        TEN_LEFT,
        "2.00",
        HALF_SOLD,
    ),
    "the-cash-left-open": Case(
        [OUT, TEN, "Assets:Cash", TWO],
        LOOKS_LIKE + NOT_SAID + IF_HALF + _half("80.00 USD", "'Assets:Cash' with no amount", f"'{TWO}'") + ANOTHER,
        TEN_LEFT,
        "2.00",
        HALF_SOLD,
    ),
    "the-cost-of-the-new-shares-typed": Case(
        [OUT, "Assets:Broker 10 ACME {76.00 USD}", CASH, GAIN], SURE + HALF, TEN_LEFT, "2.00", HALF_SOLD
    ),
    "their-total-cost-typed": Case(
        [OUT, "Assets:Broker 10 ACME {{760.00 USD}}", CASH, TWO], SURE + HALF, TEN_LEFT, "2.00", HALF_SOLD
    ),
    "cash-in-another-currency": Case(
        [OUT, TEN, "Assets:Cash 55.00 CAD @@ 40.00 USD", TWO],
        SURE + _half("80.00 USD", "'Assets:Cash 55.00 CAD @@ 40.00 USD'", OPEN_GAIN),
        TEN_LEFT,
        "2.00",
        HALF_SOLD,
    ),
    "a-quarter-at-1-for-20": Case(
        ["Assets:Broker -45 ACME {}", "Assets:Broker 2 ACME {}", "Assets:Cash 200.00 USD", "Income:Gains -10.00 USD"],
        "The money is for a fraction of a share: by these amounts, 190.00 USD of the 1710.00 USD that the 45 ACME "
        "cost, which is 0.25 of a new share at 1 for 20. Write two transactions instead. The split whole: "
        "'Assets:Broker -45 ACME {}' and 'Assets:Broker 2.25 ACME {760.00 USD, 2023-10-10}'. Then the fraction sold: "
        "'Assets:Broker -0.25 ACME {760.00 USD, 2023-10-10} @ 800.00 USD', 'Assets:Cash 200.00 USD' and "
        "'Income:Gains' with no amount.",
        {"760.00 2023-10-10": "2"},
        "10.00",
        ("2023-10-10", "0.25", "190", "10"),
        (_bought("45"),),
    ),
    "a-loss-at-103-for-100": Case(
        ["Assets:Broker -51 ACME {}", "Assets:Broker 52 ACME {}", "Assets:Cash 4.39 USD", "Expenses:Losses 3.95 USD"],
        "The money is for a fraction of a share: by these amounts, 8.34 USD of the 826.71 USD that the 51 ACME cost, "
        "which is 0.53 of a new share at 103 for 100. Write two transactions instead. The split whole: "
        "'Assets:Broker -51 ACME {}', 'Assets:Broker 51.53 ACME {15.7378 USD, 2023-10-10}' and 'Assets:Broker 1 ACME "
        "{15.741166 USD, 2023-10-10}'. Then the fraction sold: 'Assets:Broker -0.53 ACME {15.7378 USD, 2023-10-10} "
        "@@ 4.39 USD', 'Assets:Cash 4.39 USD' and 'Expenses:Losses' with no amount. 826.71 USD over 52.53 ACME "
        "does not divide evenly, so those are lots whose costs sum to the total exactly; in the total-cost form, "
        "Beancount's 28-digit cost per unit would miss it and the transaction would not balance.",
        {"15.7378 2023-10-10": "51", "15.741166 2023-10-10": "1"},
        "-3.95",
        ("2023-10-10", "0.53", "8.341034", "-3.951034"),
        (_bought("51", "16.21 USD"),),
    ),
    "cash-with-one-decimal": Case(
        ["Assets:Broker -27 ACME {}", "Assets:Broker 67 ACME {}", "Assets:Cash 4.8 USD", "Income:Gains -1.02 USD"],
        "The money is for a fraction of a share: by these amounts, 3.78 USD of the 510.30 USD that the 27 ACME cost, "
        "which is 0.5 of a new share at 5 for 2. Write two transactions instead. The split whole: 'Assets:Broker -27 "
        "ACME {}' and 'Assets:Broker 67.5 ACME {7.56 USD, 2023-10-10}'. Then the fraction sold: 'Assets:Broker -0.5 "
        "ACME {7.56 USD, 2023-10-10} @ 9.60 USD', 'Assets:Cash 4.80 USD' and 'Income:Gains' with no amount.",
        {"7.56 2023-10-10": "67"},
        "1.02",
        ("2023-10-10", "0.5", "3.78", "1.02"),
        (_bought("27", "18.9 USD"),),
    ),
    "whole-yen": Case(
        ["Assets:Broker -2103 ACME {}", "Assets:Broker 420 ACME {}", "Assets:Cash 1200 JPY", "Income:Gains -60 JPY"],
        "The money is for a fraction of a share: by these amounts, 1140 JPY of the 799140 JPY that the 2103 ACME cost, "
        "which is 0.6 of a new share at 1 for 5. Write two transactions instead. The split whole: 'Assets:Broker "
        "-2103 ACME {}' and 'Assets:Broker 420.6 ACME {1900 JPY, 2023-10-10}'. Then the fraction sold: 'Assets:Broker "
        "-0.6 ACME {1900 JPY, 2023-10-10} @ 2000 JPY', 'Assets:Cash 1200 JPY' and 'Income:Gains' with no amount.",
        {"1900 2023-10-10": "420"},
        "60",
        ("2023-10-10", "0.6", "1140", "60"),
        (_bought("2103", "380 JPY"),),
    ),
    "bought-at-a-total-cost": Case(
        [OUT, TEN, CASH, "Income:Gains -1.90 USD"],
        "The money is for a fraction of a share: by these amounts, 38.10 USD of the 800.00 USD that the 21 ACME cost, "
        "which is 0.5 of a new share at 1 for 2. Write two transactions instead. The split whole: 'Assets:Broker -21 "
        "ACME {}' and 'Assets:Broker 10.5 ACME {76.1904761904761904761904762 USD, 2023-10-10}'. Then the fraction "
        "sold: 'Assets:Broker -0.5 ACME {76.1904761904761904761904762 USD, 2023-10-10} @ 80.00 USD', 'Assets:Cash "
        "40.00 USD' and 'Income:Gains' with no amount.",
        {"76.1904761904761904761904762 2023-10-10": "10"},
        "1.90",
        ("2023-10-10", "0.5", "38.0952380952380952380952381", "1.9047619047619047619047619"),
        (_bought("21", "{800.00 USD}"),),
    ),
    "a-forward-split-that-does-not-divide": Case(
        [OUT, "Assets:Broker 31 ACME {}", "Assets:Cash 13.00 USD", GAIN],
        LOOKS_LIKE + NOT_SAID + "If the split was 3 for 2, so that the 21 ACME became 31.5 and 0.5 was paid out, write "
        "two transactions instead. The split whole: 'Assets:Broker -21 ACME {}', 'Assets:Broker 30.5 ACME {25.3333 "
        "USD, 2023-10-10}' and 'Assets:Broker 1 ACME {25.33435 USD, 2023-10-10}'. Then the fraction sold: "
        "'Assets:Broker -0.5 ACME {25.3333 USD, 2023-10-10} @ 26.00 USD', 'Assets:Cash 13.00 USD' and 'Income:Gains' "
        "with no amount. 798.00 USD over 31.5 ACME does not divide evenly, so those are lots whose costs sum to the "
        "total exactly; in the total-cost form, Beancount's 28-digit cost per unit would miss it and the transaction "
        "would not balance." + ANOTHER,
        {"25.3333 2023-10-10": "30", "25.33435 2023-10-10": "1"},
        "0.33",
        ("2023-10-10", "0.5", "12.66665", "0.33335"),
    ),
    "the-newer-lot-gave-it": Case(
        [OUT, TEN, "Assets:Cash 42.00 USD", TWO],
        "The money is for a fraction of a share: by these amounts, 40.00 USD of the 730.00 USD that the 21 ACME cost, "
        "which is 0.5 of a new share of the lot {40.00 USD, 2023-11-10} at 1 for 2. Write two transactions instead. "
        "The split whole: 'Assets:Broker -21 ACME {}', 'Assets:Broker 5.5 ACME {60.00 USD, 2023-10-10}' and "
        "'Assets:Broker 5 ACME {80.00 USD, 2023-11-10}'. Then the fraction sold: 'Assets:Broker -0.5 ACME {80.00 USD, "
        "2023-11-10} @ 84.00 USD', 'Assets:Cash 42.00 USD' and 'Income:Gains' with no amount.",
        {"60.00 2023-10-10": "5.5", "80.00 2023-11-10": "4.5"},
        "2.00",
        ("2023-11-10", "0.5", "40", "2"),
        (OLD, NEW),
    ),
    "which-lot-gave-it-is-open": Case(
        [
            "Assets:Broker -11 ACME {30.00 USD}",
            "Assets:Broker -10 ACME {40.00 USD}",
            "Assets:Broker 5 ACME {}",
            "Assets:Broker 5 ACME {}",
            CASH,
            GAIN,
        ],
        LOOKS_LIKE + NOT_SAID + IF_HALF + "The split whole: 'Assets:Broker -11 ACME {30.00 USD}', 'Assets:Broker -10 "
        "ACME {40.00 USD}', 'Assets:Broker 5.5 ACME {60.00 USD, 2023-10-10}' and 'Assets:Broker 5 ACME {80.00 USD, "
        "2023-11-10}'. Then the fraction sold: 'Assets:Broker -0.5 ACME {60.00 USD, 2023-10-10} @ 80.00 USD', "
        "'Assets:Cash 40.00 USD' and 'Income:Gains' with no amount. Assets:Broker holds 2 ACME lots, taken here oldest "
        "first; name the lots that gave the fraction if they are others." + ANOTHER,
        {"60.00 2023-10-10": "5", "80.00 2023-11-10": "5"},
        "10.00",
        ("2023-10-10", "0.5", "30", "10"),
        (OLD, NEW),
    ),
    "the-booking-takes-the-newest": Case(
        [*NOTE, GAIN],
        LOOKS_LIKE + NOT_SAID + IF_HALF + "The split whole: 'Assets:Broker -21 ACME {}', 'Assets:Broker 5.5 ACME "
        "{60.00 USD, 2023-10-10}' and 'Assets:Broker 5 ACME {80.00 USD, 2023-11-10}'. Then the fraction sold: "
        "'Assets:Broker -0.5 ACME {80.00 USD, 2023-11-10} @ 80.00 USD' and 'Assets:Cash 40.00 USD'. Assets:Broker "
        "holds 2 ACME lots, taken here newest first; name the lots that gave the fraction if they are others."
        + ANOTHER,
        {"60.00 2023-10-10": "5.5", "80.00 2023-11-10": "4.5"},
        "0.00",
        ("2023-11-10", "0.5", "40", "0"),
        (OLD, NEW),
        "LIFO",
    ),
    "none-booking-names-the-lot": Case(
        ["Assets:Broker -21 ACME {38.00 USD}", TEN, CASH, TWO],
        SURE
        + HALF.replace("-21 ACME {}", "-21 ACME {38.00 USD, 2023-10-10}")
        + " Assets:Broker is booked NONE, which matches no lot, so a move names the lot it reduces by its cost and "
        "date, and 'Assets:Broker -21 ACME {38.00 USD}' opens a ACME short dated 2024-12-02 beside the lot instead: "
        "'Assets:Broker -21 ACME {38.00 USD, 2023-10-10}'.",
        TEN_LEFT,
        "2.00",
        HALF_SOLD,
        (),
        "NONE",
    ),
}


@pytest.mark.parametrize("name", CASES)
def test_the_two_transactions_book_the_shares_and_the_gain_right(tmp_path: Path, name: str) -> None:
    case = CASES[name]
    ledger = _ledger(tmp_path, *case.history, booking=case.booking)
    said = _refused(ledger, *case.legs)
    assert said == case.told
    books = _follow(ledger, said)
    assert books.lots == {spec: Decimal(units) for spec, units in case.held.items()}
    assert (books.gain, books.rows) == (Decimal(case.gain), [case.row])


@pytest.mark.parametrize("booking", ["", "FIFO", "LIFO", "HIFO", "NONE"])
def test_a_later_purchase_in_the_account_is_not_what_is_sold(tmp_path: Path, booking: str) -> None:
    """Shares bought on the day after the split, before the cash is booked, make `{}` name two lots."""
    out = "Assets:Broker -21 ACME {38.00 USD, 2023-10-10}"
    ledger = _ledger(tmp_path, _bought("21"), booking=booking)
    whole, sold = _printed(_refused(ledger, out, *NOTE[1:], TWO))
    _write(ledger, *whole)
    ledger.write_text(
        ledger.read_text() + _posted("2024-12-03", '"Buy"', "Assets:Broker 5 ACME {90 USD}", "Assets:Cash")
    )
    appending.answer(ledger, _posted("2024-12-05", '"fraction"', *sold))
    books = _books(ledger)
    assert books.lots == {"76.00 2023-10-10": 10, "90 2024-12-03": 5}
    assert books.rows == [HALF_SOLD]


# Where the transaction does not say how large the fraction is.

FILL_IN = (
    "Write two transactions instead. The split whole: 'Assets:Broker -45 ACME {}' and 'Assets:Broker UNITS ACME "
    "{{1710.00 USD, 2023-10-10}}', where UNITS is 45 times the split's ratio, with the fraction. Then the fraction "
    "sold, where FRACTION is what UNITS has over 2: 'Assets:Broker -FRACTION ACME {2023-10-10} @@ 200.00 USD', "
    "'Assets:Cash 200.00 USD' and 'Income:Gains' with no amount."
)
OF_45 = ["Assets:Broker -45 ACME {}", "Assets:Broker 2 ACME {}", "Assets:Cash 200.00 USD"]
QUARTER = {"UNITS": "2.25", "FRACTION": "0.25"}


def test_several_usual_ratios_leave_the_units_to_fill_in(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _bought("45"))
    said = _refused(ledger, *OF_45, GAIN)
    assert said == f"{LOOKS_LIKE}{NOT_SAID}{FILL_IN}"
    books = _follow(ledger, said, **QUARTER)
    assert (books.lots, books.gain) == ({"760 2023-10-10": 2}, Decimal("10.00"))
    assert books.rows == [("2023-10-10", "0.25", "190", "10")]


def test_the_units_to_fill_in_come_with_the_price_or_the_money_left_open(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _bought("45"))
    said = _refused(ledger, *OF_45[:2], "Assets:Cash", "Income:Gains -10.00 USD")
    sale = (
        "'Assets:Broker -FRACTION ACME {2023-10-10} @ PRICE USD', 'Assets:Cash AMOUNT USD' and 'Income:Gains' with no "
        "amount. PRICE is for one whole new share."
    )
    assert said.endswith(f"where FRACTION is what UNITS has over 2: {sale}")
    books = _follow(ledger, said, **QUARTER, PRICE="800.00", AMOUNT="200.00")
    assert (books.gain, books.rows) == (Decimal("10.00"), [("2023-10-10", "0.25", "190", "10")])


def test_none_booking_leaves_the_cost_of_the_fraction_to_fill_in_too(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _bought("45"), booking="NONE")
    said = _refused(ledger, "Assets:Broker -45 ACME {38.00 USD, 2023-10-10}", *OF_45[1:], GAIN)
    assert "'Assets:Broker -FRACTION ACME {COST USD, 2023-10-10} @@ 200.00 USD'" in said
    assert said.endswith(" COST is for one whole new share.")
    books = _follow(ledger, said, **QUARTER, COST="760")
    assert (books.lots, books.gain) == ({"760 2023-10-10": 2}, Decimal("10.00"))


def test_several_lots_to_fill_in_say_which_one_is_taken(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _bought("25", "38.00 USD"), _bought("20", "50.00 USD", "2023-11-10"), booking="HIFO")
    said = _refused(ledger, *OF_45, GAIN)
    assert "'Assets:Broker UNITS ACME {{950.00 USD, 2023-10-10}}'" in said
    assert "'Assets:Broker UNITS ACME {{1000.00 USD, 2023-11-10}}', where UNITS is 25 and 20 times the split's" in said
    assert (
        "FRACTION is what UNITS have in all over 2: 'Assets:Broker -FRACTION ACME {2023-11-10} @@ 200.00 USD'" in said
    )
    taken = "Assets:Broker holds 2 ACME lots, taken here highest cost first; name the lots that gave the fraction"
    assert said.endswith(f"{taken} if they are others.")


@pytest.mark.parametrize("day", ["2023-10-10", "2023-11-10"])
def test_the_money_is_not_worked_out_where_the_lot_is_open(tmp_path: Path, day: str) -> None:
    """A gain says what the money was only with the cost of the lot that gave the fraction."""
    ledger = _ledger(tmp_path, OLD, NEW)
    said = _refused(ledger, OUT, TEN, "Assets:Cash", "Income:Gains -10.00 USD")
    assert "'Assets:Broker -0.5 ACME {60.00 USD, 2023-10-10} @ PRICE USD', 'Assets:Cash AMOUNT USD' and " in said
    assert f"{OPEN_GAIN}. PRICE is for one whole new share. Assets:Broker holds 2 ACME lots, taken here oldest" in said


def test_a_gain_that_no_usual_fraction_has_is_not_stated_as_one(tmp_path: Path) -> None:
    said = _refused(_ledger(tmp_path), *NOTE, "Income:Gains -3.00 USD")
    assert said == f"{LOOKS_LIKE}{NO_USUAL}{IF_HALF}{HALF}{ANOTHER}"


def test_an_unusual_ratio_that_the_amounts_give_is_to_be_checked(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _bought("100"))
    legs = ["Assets:Broker -100 ACME {}", "Assets:Broker 37 ACME {}", "Assets:Cash 31.00 USD", "Income:Gains -0.44 USD"]
    said = _refused(ledger, *legs)
    assert said.startswith(
        "The money is for a fraction of a share: by these amounts, 30.56 USD of the 3800.00 USD that the 100 ACME "
        "cost, which is 0.3 of a new share. So 100 ACME became 37.3, which is no usual ratio: check the amounts first. "
        "Write two transactions instead. The split whole: "
    )
    books = _follow(ledger, said)
    assert (sum(books.lots.values()), books.gain) == (37, Decimal("0.44"))
    assert [row[:2] for row in books.rows] == [("2023-10-10", "0.3")]


@pytest.mark.parametrize("gain", ["Income:Gains -0.02 USD", "Income:Gains -0.03 USD"])
def test_amounts_too_small_to_say_the_ratio_do_not(tmp_path: Path, gain: str) -> None:
    """Of shares at 0.0012, a cent more or less is 1 for 95 or 1 for 105."""
    ledger = _ledger(tmp_path, _bought("1050", "0.0012 USD"))
    said = _refused(ledger, "Assets:Broker -1050 ACME {}", TEN, "Assets:Cash 0.08 USD", gain)
    assert said.startswith(f"{LOOKS_LIKE}{MORE_THAN_ONE} Write two transactions")
    assert "UNITS is 1050 times the split's ratio" in said


class Edge(NamedTuple):
    lots: list[tuple[str, str]]  # units and cost, a month apart
    legs: list[str]
    told: str  # a part of it, with `^` where it starts or `$` where it ends
    booking: str = ""


FEE, ALONE = "Expenses:Fees 1.00 USD", "an income account with no amount for the gain"
EDGES = {
    "nothing-but-money-with-no-amount": Edge(
        [("21", "38.00 USD")],
        [OUT, TEN, "Assets:Cash"],
        f"'Assets:Broker -0.5 ACME {{76.00 USD, 2023-10-10}} @ PRICE USD', 'Assets:Cash AMOUNT USD' and {ALONE}. PRICE",
    ),
    "money-that-is-what-the-fraction-cost-and-no-gain": Edge(
        [("21", "38.00 USD")],
        [OUT, TEN, "Assets:Cash 38.00 USD"],
        f"{LOOKS_LIKE}{NOT_SAID}{IF_HALF}{_half('76.00 USD', "'Assets:Cash 38.00 USD'")}{ANOTHER}",
    ),
    "an-expense-that-may-be-more-than-a-fee": Edge(
        [("45", "38.00 USD")], [*OF_45, FEE], f"@ PRICE USD', 'Assets:Cash 200.00 USD', '{FEE}' and {ALONE}. PRICE"
    ),
    "a-gain-under-half-a-cent": Edge(
        [("14", "52.24 USD")],
        ["Assets:Broker -14 ACME {}", "Assets:Broker 18 ACME {}", "Assets:Cash 26.12 USD", GAIN],
        "@@ 26.12 USD' and 'Assets:Cash 26.12 USD'. 731.36 USD over",
    ),
    "a-gain-under-a-cent": Edge(
        [("14", "52.24 USD")],
        ["Assets:Broker -14 ACME {}", "Assets:Broker 18 ACME {}", "Assets:Cash 26.13 USD", GAIN],
        f"@@ 26.13 USD', 'Assets:Cash 26.13 USD' and {OPEN_GAIN}. 731.36 USD over",
    ),
    "a-gain-under-half-of-a-tenth": Edge(
        [("14", "52.24 USD")],
        ["Assets:Broker -14 ACME {}", "Assets:Broker 18 ACME {}", "Assets:Cash 26.1 USD", GAIN],
        f"@@ 26.10 USD', 'Assets:Cash 26.10 USD' and {OPEN_GAIN}. 731.36 USD over",
    ),
    "a-loss-over-what-the-fraction-cost": Edge(
        [("21", "38.00 USD")],
        [OUT, TEN, "Assets:Cash", "Income:Gains 50.00 USD"],
        f"@ PRICE USD', 'Assets:Cash AMOUNT USD' and {OPEN_GAIN}. PRICE",
    ),
    "one-of-two-gains-left-open": Edge(
        [("21", "38.00 USD")],
        [*NOTE, "Income:Gains -0.50 USD", "Income:Dividends"],
        "@ PRICE USD', 'Assets:Cash 40.00 USD', 'Income:Gains -0.50 USD' and 'Income:Dividends' with no amount. PRICE",
    ),
    "money-at-a-rate": Edge(
        [("21", "38.00 USD")],
        [OUT, TEN, "Assets:Cash 50 CAD @ 0.8 USD", TWO],
        SURE + _half("80.00 USD", "'Assets:Cash 50 CAD @ 0.8 USD'", OPEN_GAIN),
    ),
    "costs-in-whole-units-and-money-with-one-decimal": Edge(
        [("27", "18 USD")],
        ["Assets:Broker -27 ACME {}", "Assets:Broker 67 ACME {}", "Assets:Cash 4.8 USD", "Income:Gains -1.2 USD"],
        "by these amounts, 3.60 USD of the 486.00 USD that the 27 ACME cost, which is 0.5 of a new share at 5 for 2.",
    ),
    "a-total-cost-in-whole-units": Edge(
        [("1211", "6.24 USD")],
        [
            "Assets:Broker -1211 ACME {}",
            "Assets:Broker 24 ACME {{7488 USD}}",
            "Assets:Cash 83.0 USD",
            "Income:Gains -14.4 USD",
        ],
        "68.64 USD of the 7556.64 USD that the 1211 ACME cost, which is 0.22 of a new share at 1 for 50.",
    ),
    "a-ratio-that-another-is-near": Edge(
        [("27", "0.0199 USD")],
        ["Assets:Broker -27 ACME {}", "Assets:Broker 2 ACME {}", "Assets:Cash 0.06 USD", "Income:Gains 0.00 USD"],
        f"{LOOKS_LIKE}{MORE_THAN_ONE} Write two transactions",
    ),
    "a-stock-dividend-of-a-tenth": Edge(
        [("22", "73.05 USD")],
        ["Assets:Broker -22 ACME {}", "Assets:Broker 24 ACME {}", "Assets:Cash 14.00 USD", GAIN],
        "If the split was 11 for 10, so that the 22 ACME became 24.2 and 0.2 was paid out",
    ),
    "a-ratio-of-thirds-over-two": Edge(
        [("11", "38.00 USD")],
        ["Assets:Broker -11 ACME {}", "Assets:Broker 25 ACME {}", "Assets:Cash 100.00 USD", GAIN],
        "'Assets:Broker UNITS ACME {{418.00 USD, 2023-10-10}}', where UNITS is 11 times the split's ratio, with the "
        "fraction. Then the fraction sold, where FRACTION is what UNITS has over 25: 'Assets:Broker -FRACTION ACME "
        f"{{2023-10-10}} @@ 100.00 USD', 'Assets:Cash 100.00 USD' and {OPEN_GAIN}.$",
    ),
    "an-expensive-share-is-split-to-more-digits": Edge(
        [("4", "260.29 USD")],
        ["Assets:Broker -4 ACME {}", "Assets:Broker 1 ACME {}", "Assets:Cash 260.00 USD", GAIN],
        "If the split was 1 for 3, so that the 4 ACME became 1.3333333 and 0.3333333 was paid out",
    ),
    "a-lot-given-up-in-two-postings": Edge(
        [("21", "38.00 USD")],
        ["Assets:Broker -11 ACME {}", "Assets:Broker -10 ACME {}", TEN, "Assets:Cash 440.00 USD", GAIN],
        "The split whole: 'Assets:Broker -11 ACME {}', 'Assets:Broker -10 ACME {}' and 'Assets:Broker 10.5 ACME "
        "{76.00 USD, 2023-10-10}'. Then the fraction sold: 'Assets:Broker -0.5 ACME {76.00 USD, 2023-10-10} @ 880.00 "
        f"USD', 'Assets:Cash 440.00 USD' and {OPEN_GAIN}.{ANOTHER}$",
    ),
    "a-lot-given-up-by-its-total-cost": Edge(
        [("21", "38.00 USD")],
        ["Assets:Broker -21 ACME {{798.00 USD}}", TEN, "Assets:Cash 440.00 USD", GAIN],
        f"'Assets:Cash 440.00 USD' and {OPEN_GAIN}.{ANOTHER}$",
    ),
    "costs-that-do-not-divide-under-a-booking-that-takes-the-highest": Edge(
        [("21", "38.00 USD")],
        [OUT, "Assets:Broker 31 ACME {}", "Assets:Cash 13.00 USD", GAIN],
        "'Assets:Broker -0.5 ACME {25.3333 USD, 2023-10-10} @ 26.00 USD'",
        "HIFO",
    ),
    "two-lots-at-one-cost": Edge(
        [("11", "38.00 USD"), ("10", "38.00 USD")],
        [*NOTE, TWO],
        f"{SURE}The split whole: 'Assets:Broker -21 ACME {{}}', 'Assets:Broker 5.5 ACME {{76.00 USD, 2023-10-10}}' and "
        "'Assets:Broker 5 ACME {76.00 USD, 2023-11-10}'. Then the fraction sold: 'Assets:Broker -0.5 ACME {76.00 USD, "
        f"2023-10-10}} @ 80.00 USD', 'Assets:Cash 40.00 USD' and {OPEN_GAIN}. Assets:Broker holds 2 ACME lots, taken",
    ),
    "a-lot-with-less-than-the-fraction-did-not-give-it": Edge(
        [("44", "38.00 USD"), ("1", "80.00 USD")],
        [*OF_45[:2], "Assets:Cash 410.00 USD", "Income:Gains -10.00 USD"],
        f"{LOOKS_LIKE}{NO_USUAL}Write two transactions instead. The split whole: 'Assets:Broker -45 ACME {{}}', "
        "'Assets:Broker UNITS ACME",
    ),
    "amounts-that-fit-no-lot": Edge(
        [("21", "30.00 USD"), ("20", "38.00 USD")],
        ["Assets:Broker -41 ACME {}", TEN, "Assets:Cash 900.00 USD", TWO],
        "cost, 1390.00 USD, the transaction would be 898.00 USD off, and no fraction of a share that a usual split "
        "leaves costs that. Write what the 10 ACME cost, in a posting for each lot's date.",
    ),
    "more-gain-than-money": Edge(
        [("21", "38.00 USD")],
        [*NOTE, "Income:Gains -50.00 USD"],
        "the transaction would be 10.00 USD off, and no fraction",
        "NONE",
    ),
    "a-ratio-between-usual-ones": Edge(
        [("25", "54.37 USD")],
        ["Assets:Broker -25 ACME {}", "Assets:Broker 37 ACME {}", "Assets:Cash 18.12 USD", GAIN],
        f"^{LOOKS_LIKE}{NOT_SAID}If the split was 3 for 2, so that the 25 ACME became 37.5 and 0.5 was paid out",
    ),
    "a-plainer-ratio-beside-an-even-one": Edge(
        [("3", "38.00 USD")],
        ["Assets:Broker -3 ACME {}", "Assets:Broker 4 ACME {}", "Assets:Cash 13.00 USD", GAIN],
        "If the split was 3 for 2, so that the 3 ACME became 4.5 and 0.5 was paid out",
    ),
    "all-the-money-as-gain-but-a-cent": Edge(
        [("21", "38.00 USD")],
        [*NOTE, "Income:Gains -39.99 USD"],
        f"Or the money is cash for a fraction of a share{NOT_SAID}{IF_HALF}",
    ),
    "a-usual-ratio-in-amounts-that-allow-others": Edge(
        [("13", "0.0144 USD")],
        ["Assets:Broker -13 ACME {}", "Assets:Broker 3 ACME {}", "Assets:Cash 0.01 USD", "Income:Gains 0.01 USD"],
        f"^{LOOKS_LIKE}{MORE_THAN_ONE} If the split was 1 for 4, so that the 13 ACME became 3.25",
    ),
    "small-amounts-that-allow-no-usual-ratio": Edge(
        [("21", "0.05 USD")],
        [OUT, TEN, "Assets:Cash 0.04 USD", "Income:Gains -0.01 USD"],
        f"^{LOOKS_LIKE}{NO_USUAL}{IF_HALF}",
    ),
    "the-average-of-the-lots": Edge(
        [("11", "30.00 USD"), ("10", "40.00 USD")],
        [*NOTE, "Income:Gains -5.24 USD"],
        "34.76 USD of the 730.00 USD that the 21 ACME cost, which is 0.5 of a new share at 1 for 2.",
    ),
    "two-of-three-lots-at-about-the-same-cost": Edge(
        [("1800", "0.0132 USD"), ("27", "0.0141 USD"), ("1900", "0.0034 USD")],
        ["Assets:Broker -3727 ACME {}", "Assets:Broker 745 ACME {}", "Assets:Cash 0.02 USD", "Income:Gains 0.01 USD"],
        "which is 0.4 of a new share at 1 for 5.",
    ),
    "a-lot-bought-at-a-total-cost-is-one": Edge(
        [("44", "{1654.93 USD}")],
        ["Assets:Broker -44 ACME {}", "Assets:Broker 2 ACME {{1128.36 USD}}", "Assets:Cash"],
        "PRICE is for one whole new share. 1654.93 USD over 2.933333 ACME does not divide evenly",
    ),
    "a-total-cost-beside-a-cost-in-tenths-of-a-cent": Edge(
        [("30", "166.0405 USD"), ("14", "{2408.78 USD}")],
        ["Assets:Broker -44 ACME {}", "Assets:Broker 4 ACME {{6701.77 USD}}", "Assets:Cash 685.25 USD", GAIN],
        "by these amounts, 688.225 USD of the 7389.995 USD that the 44 ACME cost, which is 0.4 of a new share",
    ),
    "a-total-cost-beside-a-cost-that-adds-up": Edge(
        [("2", "261.33 USD"), ("39", "{851.05 USD}")],
        ["Assets:Broker -41 ACME {}", "Assets:Broker 51 ACME {}", "Assets:Cash 4.82 USD", GAIN],
        "'Assets:Broker 47.75 ACME {17.4574 USD, 2023-11-10}' and 'Assets:Broker 1 ACME {17.459150 USD, 2023-11-10}'",
    ),
    "a-stock-dividend-of-a-twentieth": Edge(
        [("30", "38.00 USD")],
        ["Assets:Broker -30 ACME {}", "Assets:Broker 31 ACME {}", "Assets:Cash 20.00 USD", "Income:Gains -1.90 USD"],
        "which is 0.5 of a new share at 105 for 100.",
    ),
    "a-cost-of-a-share-that-comes-out-to-the-cent": Edge(
        [("41", "28.70 USD")],
        ["Assets:Broker -41 ACME {}", "Assets:Broker 6 ACME {}", "Assets:Cash 144.00 USD", GAIN],
        "'Assets:Broker 5.833333 ACME {172.20 USD, 2023-10-10}'",
    ),
    "small-amounts-that-say-the-size-to-a-quarter": Edge(
        [("4600", "0.0116 USD")],
        ["Assets:Broker -4600 ACME {}", "Assets:Broker 154 ACME {}", "Assets:Cash 0.12 USD", "Income:Gains 0.00 USD"],
        f"^{LOOKS_LIKE}{MORE_THAN_ONE} Write two transactions",
    ),
    "amounts-that-say-it-to-a-hundredth": Edge(
        [("100", "3.80 USD")],
        ["Assets:Broker -100 ACME {}", "Assets:Broker 37 ACME {}", "Assets:Cash 3.10 USD", "Income:Gains -0.04 USD"],
        "which is 0.3 of a new share. So 100 ACME became 37.3, which is no usual ratio",
    ),
    "the-parts-of-three-lots-add-up": Edge(
        [("4", "30.00 USD"), ("4", "35.00 USD"), ("6", "40.00 USD")],
        ["Assets:Broker -14 ACME {}", "Assets:Broker 4 ACME {}", "Assets:Cash 80.00 USD", GAIN],
        "'Assets:Broker 1.000001 ACME {119.9999 USD, 2023-12-10}' and 'Assets:Broker 1 ACME ",
    ),
    "one-cost-typed-of-two-postings": Edge(
        [("21", "38.00 USD")],
        [OUT, "Assets:Broker 5 ACME {76.00 USD}", "Assets:Broker 5 ACME {}", CASH, TWO],
        f"^{SURE}{HALF}$",
    ),
    "yen-that-are-off-by-less-than-half": Edge(
        [("21", "101 JPY")],
        [OUT, "Assets:Broker 31 ACME {}", "Assets:Cash 34 JPY", GAIN],
        f"@ 68 JPY', 'Assets:Cash 34 JPY' and {OPEN_GAIN}. 2121 JPY over",
    ),
    "costs-in-tenths-to-fill-in": Edge(
        [("17", "113.8 USD")],
        ["Assets:Broker -17 ACME {}", "Assets:Broker 1 ACME {}", CASH, GAIN],
        "'Assets:Broker UNITS ACME {{1934.60 USD, 2023-10-10}}', where",
    ),
}


@pytest.mark.parametrize("name", EDGES)
def test_the_edges_of_what_the_amounts_say(tmp_path: Path, name: str) -> None:
    edge = EDGES[name]
    ledger = _ledger(tmp_path, *_bought_monthly(edge.lots), booking=edge.booking)
    assert edge.told in f"^{_refused(ledger, *edge.legs)}$"


def test_two_splits_in_one_write_are_both_read(tmp_path: Path) -> None:
    """The refusal is about the first of them, and the other is no split with money for a fraction."""
    other = _posted("2024-12-02", '"another"', "Assets:Broker -8 ACME {50.00 USD}", "Assets:Broker 4 ACME {}")
    ledger = _ledger(tmp_path, _bought("21"), _bought("8", "50.00 USD", "2023-11-10"))
    legs = ["Assets:Broker -21 ACME {38.00 USD}", *NOTE[1:], TWO]
    with pytest.raises(protocol.EngineError) as refused:
        appending.answer(ledger, _posted("2024-12-02", '"split"', *legs) + other)
    assert SURE + HALF.replace("{}", "{38.00 USD}") in str(refused.value)


# Where the money may be something else.


def _either(lot: str, rest: str) -> str:
    return f"{lot} Or the money is cash for a fraction of a share{NOT_SAID}{rest}"


def test_all_the_money_typed_as_gain_is_a_dividend_or_the_fraction(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    said = _refused(ledger, *NOTE, "Income:Gains -40.00 USD")
    assert said == _either(ALL_THEY_COST, IF_HALF + HALF + ANOTHER)
    assert _follow(ledger, said).rows == [HALF_SOLD]


def test_all_the_money_typed_as_gain_beside_an_even_split_is_a_dividend(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _bought("3"))
    said = _refused(ledger, "Assets:Broker -3 ACME {}", "Assets:Broker 1 ACME {}", CASH, "Income:Gains -40.00 USD")
    assert (
        said == "Write the posting with the lot's date to keep it: 'Assets:Broker 1 ACME {{114.00 USD, 2023-10-10}}'."
    )


def test_a_split_of_more_shares_than_five_is_even_too(tmp_path: Path) -> None:
    said = _refused(
        _ledger(tmp_path, _bought("12")), "Assets:Broker -12 ACME {}", "Assets:Broker 1 ACME {}", CASH, GAIN
    )
    lot = "Write the posting with the lot's date to keep it: 'Assets:Broker 1 ACME {{456.00 USD, 2023-10-10}}'."
    assert said.startswith(_either(lot, "Write two transactions instead."))


@pytest.mark.parametrize("units, kept, made", [("3", "1", "1.5"), ("5", "2", "2.5")])
def test_shares_that_divide_evenly_may_have_left_a_fraction(tmp_path: Path, units: str, kept: str, made: str) -> None:
    """Three became one at 1 for 3 with a dividend beside it, or at 1 for 2 with cash for the half."""
    ledger = _ledger(tmp_path, _bought(units))
    said = _refused(ledger, f"Assets:Broker -{units} ACME {{}}", f"Assets:Broker {kept} ACME {{}}", CASH, GAIN)
    cost = Decimal(units) * 38
    lot = f"'Assets:Broker {kept} ACME {{{{{cost}.00 USD, 2023-10-10}}}}'."
    half = f"If the split was 1 for 2, so that the {units} ACME became {made} and 0.5 was paid out, write two"
    assert said.startswith(_either(f"Write the posting with the lot's date to keep it: {lot}", half))
    books = _follow(ledger, said)
    assert (books.lots, books.rows) == ({"76.00 2023-10-10": Decimal(kept)}, [HALF_SOLD])


def test_money_worth_a_share_may_be_for_shares_that_were_sold(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    said = _refused(ledger, OUT, TEN, "Assets:Cash 440.00 USD", GAIN)
    sale = "'Assets:Broker -11 ACME {} @ 40.00 USD', 'Assets:Cash 440.00 USD' and 'Income:Gains' with no amount."
    assert said.endswith(f"{ANOTHER} If nothing was split and 11 ACME were sold, write only the sale: {sale}")
    _write(ledger, *["Assets:Broker -11 ACME {} @ 40.00 USD", "Assets:Cash 440.00 USD", GAIN])
    assert _books(ledger).rows == [("2023-10-10", "11", "418", "22")]


def test_money_worth_less_than_a_share_is_for_none_that_was_sold(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    assert "write only the sale" not in _refused(ledger, OUT, TEN, "Assets:Cash 79.79 USD", GAIN)
    assert "write only the sale" in _refused(ledger, OUT, TEN, "Assets:Cash 79.80 USD", GAIN)


def test_shares_that_no_usual_ratio_leaves_may_have_been_sold(tmp_path: Path) -> None:
    said = _refused(
        _ledger(tmp_path, _bought("10")), "Assets:Broker -10 ACME {}", "Assets:Broker 9 ACME {}", CASH, GAIN
    )
    assert "UNITS is 10 times the split's ratio" in said
    assert (
        "If nothing was split and 1 ACME were sold, write only the sale: 'Assets:Broker -1 ACME {} @ 40.00 USD'" in said
    )


@pytest.mark.parametrize(
    "legs, off",
    [
        ([OUT, TEN, "Assets:Cash 100.00 USD", TWO], ("98.00", "10")),
        ([OUT, "Assets:Broker 7 ACME {}", "Assets:Cash 4.00 USD", "Income:Gains -0.20 USD"], ("3.80", "7")),
    ],
)
def test_amounts_that_fit_no_fraction_are_told_no_cost(tmp_path: Path, legs: list[str], off: tuple[str, str]) -> None:
    said = _refused(_ledger(tmp_path), *legs)
    assert said == (
        f"With all that the 21 ACME cost, 798.00 USD, the transaction would be {off[0]} USD off, and no fraction of a "
        f"share that a usual split leaves costs that. Write what the {off[1]} ACME cost, with the lot's date: "
        f"'Assets:Broker {off[1]} ACME {{{{TOTAL USD, 2023-10-10}}}}'."
    )


# What looks alike and keeps its words.

KEPT = {
    "the-fraction-is-its-own-posting": (
        ["Assets:Broker -20 ACME {}", "Assets:Broker -1 ACME {} @ 40.00 USD", TEN, CASH, GAIN],
        "'Assets:Broker 10 ACME {{760.00 USD, 2023-10-10}}'",
    ),
    "a-dividend-on-the-day-of-a-split": (
        [OUT, "Assets:Broker 42 ACME {}", CASH, "Income:Dividends"],
        "'Assets:Broker 42 ACME {{798.00 USD, 2023-10-10}}'",
    ),
    "the-dividend-typed": (
        [OUT, "Assets:Broker 7 ACME {}", CASH, "Income:Dividends -40.00 USD"],
        "'Assets:Broker 7 ACME {{798.00 USD, 2023-10-10}}'",
    ),
    "a-return-of-capital": (
        [OUT, "Assets:Broker 21 ACME {}", CASH, "Income:Gains -5.00 USD"],
        "'Assets:Broker 21 ACME {38.00 USD, 2023-10-10}'",
    ),
    "a-move-with-a-part-sold": (
        [OUT, "Assets:Other 10 ACME {}", "Assets:Cash 440.00 USD", GAIN],
        "'Assets:Other 10 ACME {38.00 USD, 2023-10-10}'",
    ),
    "a-split-with-a-fee": (
        [OUT, TEN, "Assets:Cash -5.00 USD", "Expenses:Fees 5.00 USD"],
        "'Assets:Broker 10 ACME {{798.00 USD, 2023-10-10}}'",
    ),
    "a-split-with-a-fee-out-of-open-cash": (
        [OUT, TEN, "Assets:Cash", "Expenses:Fees 5.00 USD"],
        "'Assets:Broker 10 ACME {{798.00 USD, 2023-10-10}}'",
    ),
    "a-split-alone": ([OUT, TEN], "'Assets:Broker 10 ACME {{798.00 USD, 2023-10-10}}'"),
    "a-part-given-to-equity": (
        [OUT, TEN, CASH, "Equity:Opening"],
        "'Assets:Broker 10 ACME {{798.00 USD, 2023-10-10}}'",
    ),
    "money-that-is-paid": (
        [OUT, TEN, "Assets:Cash -40.00 USD", GAIN],
        "'Assets:Broker 10 ACME {{798.00 USD, 2023-10-10}}'",
    ),
    "money-in-a-currency-of-its-own": (
        [OUT, TEN, "Assets:Cash 40.00 CAD", GAIN],
        "'Assets:Broker 10 ACME {{798.00 USD, 2023-10-10}}'",
    ),
    "a-posting-with-no-number": (
        [OUT, TEN, "Assets:Broker ACME {}", CASH, TWO],
        "'Assets:Broker 10 ACME {{798.00 USD, 2023-10-10}}'",
    ),
    "equity-and-money-with-no-amount": (
        [OUT, TEN, "Assets:Cash", "Equity:Opening -5.00 USD", TWO],
        "'Assets:Broker 10 ACME {{798.00 USD, 2023-10-10}}'",
    ),
    "money-in-two-currencies": (
        [*NOTE, "Assets:Other 3 CAD", "Assets:Other -3 CAD"],
        "'Assets:Broker 10 ACME {{798.00 USD, 2023-10-10}}'",
    ),
    "a-cost-typed-that-is-no-fractions": (
        [OUT, "Assets:Broker 10 ACME {50.00 USD}", CASH, GAIN],
        "'Assets:Broker 10 ACME {50.00 USD, 2023-10-10}'",
    ),
    "a-fraction-that-is-kept": (
        [OUT, "Assets:Broker 10.5 ACME {}", CASH, GAIN],
        "'Assets:Broker 10.5 ACME {{798.00 USD, 2023-10-10}}'",
    ),
}


@pytest.mark.parametrize("name", KEPT)
def test_other_money_beside_units_keeps_its_words(tmp_path: Path, name: str) -> None:
    legs, kept = KEPT[name]
    assert _refused(_ledger(tmp_path), *legs) == f"Write the posting with the lot's date to keep it: {kept}."


@pytest.mark.parametrize(
    "lots, booking, legs",
    [
        # Part of the fraction stays, and the money is for something else.
        ([("21", "38.00 USD")], "", [OUT, "Assets:Broker 10.25 ACME {}", CASH, GAIN]),
        # So few old shares that the ratios beside theirs are without number.
        ([("0.00000001", "38.00 USD")], "", ["Assets:Broker -0.00000001 ACME {}", TEN, CASH, GAIN]),
        (
            [("11", "30.00 USD"), ("10", "40.00 EUR")],
            "",
            ["Assets:Broker -11 ACME {30.00 USD}", "Assets:Broker -10 ACME {40.00 EUR}", TEN, CASH, GAIN],
        ),
        # The second posting names no lot.
        (
            [("11", "30.00 USD"), ("10", "40.00 USD")],
            "NONE",
            ["Assets:Broker -11 ACME {30.00 USD, 2023-10-10}", "Assets:Broker -10 ACME {41.00 USD}", TEN, CASH, GAIN],
        ),
    ],
)
def test_what_is_no_split_of_known_lots_keeps_its_words(
    tmp_path: Path, lots: list[tuple[str, str]], booking: str, legs: list[str]
) -> None:
    assert "fraction" not in _refused(_ledger(tmp_path, *_bought_monthly(lots), booking=booking), *legs)


def test_a_short_keeps_its_words(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _bought("-21"))
    legs = ["Assets:Broker 21 ACME {}", "Assets:Broker -10 ACME {}", "Assets:Cash -40.00 USD", GAIN]
    assert LOOKS_LIKE not in _refused(ledger, *legs)


def test_what_is_right_is_written(tmp_path: Path) -> None:
    """The lot's date on the new shares, or a cost of theirs that is no fraction's, is taken as before."""
    ledger = _ledger(tmp_path)
    _write(ledger, OUT, "Assets:Broker 10 ACME {2023-10-10}", CASH, TWO)
    assert _books(ledger).lots == {"76.00 2023-10-10": 10}


# Every way to write.


def test_a_row_of_a_file_is_replaced_with_two(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    coffee = _row("2024-12-05", "Assets:Cash -4.00 USD", GAIN)
    [told] = _told_rows(ledger, _row("2024-12-02", *NOTE, TWO), coffee)
    said = SURE.replace("Write two transactions instead", "Replace the row with two") + HALF
    assert told.startswith("Row 1, postings.1.cost: ")
    assert told.endswith(f"{said}{ON_PURPOSE}")
    rows = [*(_row("2024-12-02", *legs) for legs in _printed(said)), coffee]
    adding.answer(ledger, "transactions", {"rows": rows, "partial": False}, into=None, allow_errors=False)
    books = _books(ledger)
    assert (books.lots, books.rows) == ({"76.00 2023-10-10": 10}, [HALF_SOLD])


def test_the_other_rows_are_written_with_partial(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    coffee = _row("2024-12-05", "Assets:Cash -4.00 USD", GAIN)
    [told] = _told_rows(ledger, _row("2024-12-02", *NOTE, GAIN), coffee, partial=True)
    assert "0.5 was paid out, replace the row with two. " in told
    assert _books(ledger).cash == Decimal("-4.00")


def test_later_rows_are_told_what_they_were(tmp_path: Path) -> None:
    """The lot that the split takes is gone for them, and the new shares are no lot that they are told."""
    ledger = _ledger(tmp_path, _bought("21"), _bought("5", "90.00 USD", "2024-06-01"))
    split = _row("2024-12-02", "Assets:Broker -21 ACME {38.00 USD}", TEN, CASH, TWO)
    move = _row("2024-12-03", "Assets:Broker -3 ACME {}", "Assets:Other 3 ACME {}")
    _, later = _told_rows(ledger, split, move, partial=True)
    assert "'Assets:Broker -3 ACME {90.00 USD, 2024-06-01}'" in later
    assert "This allows for the 21 ACME that row 1 takes first." in later


def test_the_commands_say_it_and_write_nothing(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    before = ledger.read_text()
    typed = [part for leg in (*NOTE, TWO) for part in ("--posting", leg)]
    command = ("--file", str(ledger), "add", "transaction", "split", "--date", "2024-12-02", *typed)
    plain, errors = _bea(tmp_path, *command), _bea(tmp_path, *command, "--allow-errors")
    assert plain.returncode == errors.returncode == 2
    for answer in (plain, errors):
        assert f"{SURE}{HALF}{ON_PURPOSE} Nothing was written." in " ".join((answer.stdout + answer.stderr).split())
    answer = _bea(tmp_path, "--json", *command)
    assert f"{SURE}{HALF}" in json.loads(answer.stdout or answer.stderr)["error"]["message"]
    assert ledger.read_text() == before


def test_an_import_is_told_the_same(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    (tmp_path / "till.txt").write_text("split\n")
    legs = """        spec = data.CostSpec(MISSING, None, MISSING, None, None, False)
        legs = [leg("Assets:Broker", units, "ACME")._replace(cost=spec) for units in (-21, 10)]
        legs += [leg("Assets:Cash", "40.00", "USD"), leg("Income:Gains", "-2.00", "USD")]
"""
    till = re.sub(r"        legs = .*?\n        meta", lambda _: f"{legs}        meta", IMPORTER, flags=re.S)
    till = till.replace("import datetime\n", "import datetime\n\nfrom beancount.core.number import MISSING\n")
    till = till.replace("Assets:Bank", "Assets:Cash").replace("datetime.date(2024, 1, 5)", "datetime.date(2024, 12, 2)")
    (tmp_path / "till_importer_782.py").write_text(till)
    (tmp_path / "import_config.py").write_text("from till_importer_782 import Till\n\nCONFIG = [Till()]\n")
    answer = _bea(tmp_path, "--file", str(ledger), "import", "till.txt", "--config", "import_config.py")
    assert f"{SURE}{HALF}" in " ".join((answer.stdout + answer.stderr).split())


def test_an_entry_that_is_there_is_left_alone(tmp_path: Path) -> None:
    """A split booked in one entry by hand stays as it is, beside another write and when it is changed."""
    ledger = _ledger(tmp_path, _bought("21"), _posted("2024-12-02", '"split"', *NOTE, TWO))
    _write(ledger, "Assets:Cash -4.00 USD", GAIN)
    line = ledger.read_text().splitlines().index('2024-12-02 * "split"') + 1
    updating.answer(ledger, "transaction", {"id": f"{ledger}:{line}", "narration": "reverse split"}, apply=True)
    assert '2024-12-02 * "reverse split"' in ledger.read_text()
    assert _books(ledger).lots == {"76.00 2024-12-02": 10}
