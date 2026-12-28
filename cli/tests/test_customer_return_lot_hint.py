"""Goods that a customer returns are told the lot they left, and never their selling price as a cost (w1/777).

A shop typed the sale the other way round, `2 MUG {}` with the expense left blank, as it types a sale. Beancount fills
`{}` only for units that leave, so the refusal said "Too many missing numbers" and nothing else; with the price given
back in its place, the advice was to record it as the cost. Following that carried the mugs at 10.00 GBP, not 3.50.
"""

from __future__ import annotations

import json
import re
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from beancount import loader
from beancount.core.data import Transaction

from bea_engine import protocol
from bea_engine.ledger import adding, appending
from tests.test_uncosted_sale_refused import _bea

OPENS = """option "operating_currency" "GBP"
2023-01-01 open Assets:Stock{booking}
2023-01-01 open Assets:Shed
2023-01-01 open Assets:Bank GBP
2023-01-01 open Liabilities:Payable GBP
2023-01-01 open Income:Sales GBP
2023-01-01 open Income:Fees GBP
2023-01-01 open Expenses:COGS GBP
2023-01-01 open Expenses:Any
"""


def _posted(day: str, title: str, *legs: str) -> str:
    return f"\n{day} * {title}\n" + "".join(f"  {leg}\n" for leg in legs)


def _sold(day: str, title: str, units: str, money: str, spent: str = "Expenses:COGS") -> str:
    lots = [f"Assets:Stock  -{lot}" for lot in units.split(" + ")]
    return _posted(day, title, *lots, spent, f"Assets:Bank  {money} GBP", f"Income:Sales  -{money} GBP")


OLD, NEW = "{3.50 GBP, 2023-10-10}", "{3.80 GBP, 2023-11-10}"
BOUGHT = _posted(
    "2023-10-10", '"Potter"', "Assets:Stock  40 MUG {3.50 GBP}", "Assets:Stock  9 PLATE {4.00 GBP}", "Assets:Bank"
) + _posted("2023-11-10", '"Potter"', "Assets:Stock  20 MUG {3.80 GBP}", "Assets:Bank")
TEN = _sold("2023-12-20", '"10 mugs"', f"10 MUG {OLD}", "100.00")
FIVE = _sold("2023-12-22", '"Ann" "5 mugs"', f"5 MUG {NEW}", "60.00")
BOTH = _sold("2023-12-27", '"Fair"', f"5 MUG {OLD} + 20 MUG {NEW}", "250.00")
PLATES = _sold("2023-12-21", '"plates"', "4 PLATE {4.00 GBP, 2023-10-10}", "36.00")
BACK = _posted(
    "2023-12-30",
    '"back"',
    f"Assets:Stock  8 MUG {OLD}",
    "Expenses:COGS",
    "Assets:Bank  -80 GBP",
    "Income:Sales  80 GBP",
)
THREE = _sold("2023-12-24", '"3 mugs"', f"3 MUG {OLD}", "27.00")
PLATE, PLATES_TOOK = "{4.00 GBP, 2023-10-10}", '"plates" took on 2023-12-21'
TWO_LINES = _posted(
    "2023-12-01",
    '"Fair"',
    f"Assets:Stock  -4 MUG {NEW}",
    f"Assets:Stock  -4 PLATE {PLATE}",
    "Expenses:COGS  15.20 GBP",
    "Expenses:COGS  16.00 GBP",
    "Assets:Bank  64.00 GBP",
    "Income:Sales  -32.00 GBP",
    "Income:Sales  -32.00 GBP",
)
CUP = "3.333333333333333333333333333"
BROKEN = _posted("2023-12-29", '"broken"', f"Assets:Stock  -3 MUG {NEW}", "Expenses:COGS")
USED = _posted("2023-12-28", '"samples"', f"Assets:Stock  -3 MUG {NEW}", "Expenses:Any")
MOVED = _posted("2023-12-28", '"to the shed"', f"Assets:Stock  -9 MUG {NEW}", f"Assets:Shed  9 MUG {NEW}")
BACK_FROM_SHED = _posted("2023-12-29", '"back"', f"Assets:Shed  -9 MUG {NEW}", f"Assets:Stock  9 MUG {NEW}")
SENT_BACK = _posted("2023-12-28", '"to the potter"', f"Assets:Stock  -9 MUG {NEW}", "Liabilities:Payable  34.20 GBP")
BOTH_PLACES = _sold("2023-12-29", '"Fair"', f"5 MUG {NEW}", "100.00", f"Assets:Shed  -5 MUG {NEW}\n  Expenses:COGS")
MADE = _posted("2023-12-28", '"sets"', f"Assets:Stock  -9 MUG {NEW}", "Assets:Stock  3 SET {11.40 GBP}")

BLANK, MUGS = "Expenses:COGS", "Assets:Stock 2 MUG"
UNITS = "Units that come back take the cost and date of the lot they left: "
FILLS = "Beancount takes a cost from a lot only for units that leave it. "
BLANKED = ", and 'Expenses:COGS' with no amount."
COST = f"For a purchase, record the cost per unit: '{MUGS} {{COST GBP}}'."


def _lots(by: str, *lots: str) -> str:
    return " and ".join(f"'Assets:Stock {lot}'" for lot in lots) + f" for those that {by}"


TEN_TOOK, FIVE_TOOK = '"10 mugs" took on 2023-12-20', '"Ann" "5 mugs" took on 2023-12-22'
FROM_TEN, FROM_FIVE = _lots(TEN_TOOK, f"2 MUG {OLD}"), _lots(FIVE_TOOK, f"2 MUG {NEW}")


def _refund(money: str) -> list[str]:
    return [f"Assets:Bank -{money} GBP", f"Income:Sales {money} GBP"]


def _ledger(folder: Path, *history: str, booking: str = "") -> Path:
    (folder / ".git").mkdir(exist_ok=True)
    ledger = folder / "main.bean"
    ledger.write_text(OPENS.format(booking=f' "{booking}"' if booking else "") + "".join(history))
    return ledger


def _write(ledger: Path, *legs: str, day: str = "2024-01-05") -> None:
    appending.answer(ledger, _posted(day, '"returned"', *legs))


def _refused(ledger: Path, *legs: str, day: str = "2024-01-05") -> str:
    """What an entry is refused with, each error's advice after it."""
    before = ledger.read_text()
    with pytest.raises(protocol.EngineError) as refused:
        _write(ledger, *legs, day=day)
    assert ledger.read_text() == before
    return " ".join([str(refused.value), *(getattr(refused.value, "details", None) or [])])


def _books(ledger: Path) -> tuple[dict[Any, Decimal], dict[str, Decimal]]:
    """The units in each lot and what each other account holds, read by Beancount alone and with no error."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert errors == []
    lots: dict[Any, Decimal] = {}
    money: dict[str, Decimal] = {}
    for leg in (leg for entry in entries if isinstance(entry, Transaction) for leg in entry.postings):
        if leg.cost:
            key = leg.account, leg.units.currency, f"{leg.cost.number} {leg.cost.date}", leg.cost.label
            lots[key] = lots.get(key, Decimal(0)) + leg.units.number
        else:
            assert leg.units.currency == "GBP"
            money[leg.account] = money.get(leg.account, Decimal(0)) + leg.units.number
    return {key: units for key, units in lots.items() if units}, money


def _as_told(refusal: str, typed: list[str]) -> list[str]:
    """The entry with the postings that its refusal prints in place of those it names, and the rest as typed."""
    advice = refusal[refusal.index(UNITS) :].partition("For a purchase")[0].partition(" was given no amount")[0]
    printed = re.findall(r"'((?:Assets|Expenses):[^']+)'", advice)
    taken = {tuple(leg.split()[:1] + leg.split()[2:3]) for leg in printed}
    blank = {leg for leg in printed if " " not in leg}
    kept = [leg for leg in typed if tuple(leg.split()[:1] + leg.split()[2:3]) not in taken]
    return [*printed, *(leg for leg in kept if leg.split()[0] not in blank)]


#: What the ledger holds, what is typed, what it is told and what the goods cost: each works as printed. A refund of
#: 22.00 is at the price of no sale.
ANSWERS: dict[str, tuple[list[str], list[str], str, str]] = {
    "empty-cost": ([TEN], [f"{MUGS} {{}}", BLANK, *_refund("20.00")], f"{FROM_TEN}.", "7.00"),
    "its-date": ([TEN], [f"{MUGS} {{2023-10-10}}", BLANK, *_refund("20.00")], f"{FROM_TEN}.", "7.00"),
    "a-price": ([TEN], [f"{MUGS} @ 10.00 GBP", BLANK, *_refund("20.00")], f"{FROM_TEN}.", "7.00"),
    "no-cost-and-no-price": ([TEN], [MUGS, BLANK, *_refund("20.00")], f"{FROM_TEN}.", "7.00"),
    # Where the expense is typed, or is not there.
    "the-cost-typed": (
        [TEN, FIVE],
        [MUGS, "Expenses:COGS -7.00 GBP", *_refund("22.00")],
        f"{FROM_TEN}.",
        "7.00",
    ),
    "the-cost-typed-and-the-bank-left-blank": (
        [TEN, FIVE],
        [f"{MUGS} {{}}", "Expenses:COGS -7.00 GBP", "Assets:Bank", "Income:Sales 22.00 GBP"],
        f"{FROM_TEN}.",
        "7.00",
    ),
    "another-cost-typed": (
        [TEN],
        [f"{MUGS} @ 10.00 GBP", "Expenses:COGS -8.00 GBP", *_refund("20.00")],
        FROM_TEN + BLANKED,
        "7.00",
    ),
    "no-expense": ([TEN], [f"{MUGS} @ 10.00 GBP", *_refund("20.00")], FROM_TEN + BLANKED, "7.00"),
    "no-expense-after-a-sale-with-a-fee": (
        [
            _posted(
                "2023-12-20",
                '"10 mugs"',
                f"Assets:Stock  -10 MUG {OLD}",
                "Expenses:Any  2.00 GBP",
                "Expenses:COGS",
                "Assets:Bank  98.00 GBP",
                "Income:Sales  -100.00 GBP",
            )
        ],
        [f"{MUGS} @ 10.00 GBP", *_refund("20.00")],
        FROM_TEN + BLANKED,
        "7.00",
    ),
    "no-expense-after-a-sale-that-states-its-cost": (
        [
            _posted("2023-11-11", '"Glazier"', "Assets:Stock  30 CUP {{100.00 GBP}}", "Assets:Bank"),
            _sold("2023-12-20", '"a cup"', "1 CUP {2023-11-11}", "9.00", "Expenses:COGS  3.33 GBP"),
        ],
        ["Assets:Stock 1 CUP @ 9.00 GBP", *_refund("9.00")],
        _lots('"a cup" took on 2023-12-20', f"1 CUP {{{CUP} GBP, 2023-11-11}}") + BLANKED,
        CUP,
    ),
    # Other money beside it.
    "a-fee-kept": (
        [TEN],
        [MUGS, BLANK, "Assets:Bank -17.00 GBP", "Income:Sales 20.00 GBP", "Income:Fees -3.00 GBP"],
        f"{FROM_TEN}.",
        "7.00",
    ),
    "a-tax-given-back": (
        [TEN, FIVE],
        [MUGS, BLANK, "Assets:Bank -24.00 GBP", "Income:Sales 20.00 GBP", "Liabilities:Payable 4.00 GBP"],
        f"{FROM_TEN}.",
        "7.00",
    ),
    # Which lot.
    "the-last-sale": ([TEN, FIVE], [f"{MUGS} {{}}", BLANK, *_refund("22.00")], f"{FROM_FIVE}.", "7.60"),
    "the-one-at-that-price": ([TEN, FIVE], [f"{MUGS} {{}}", BLANK, *_refund("20.00")], f"{FROM_TEN}.", "7.00"),
    "the-one-at-that-price-of-two-articles": (
        [TWO_LINES, TEN],
        [f"{MUGS} {{}}", BLANK, *_refund("16.00")],
        _lots('"Fair" took on 2023-12-01', f"2 MUG {NEW}") + ".",
        "7.60",
    ),
    "the-one-that-the-date-names": (
        [TEN, FIVE],
        [f"{MUGS} {{2023-11-10}}", BLANK, *_refund("20.00")],
        f"{FROM_FIVE}.",
        "7.60",
    ),
    "two-sales": (
        [TEN, FIVE],
        ["Assets:Stock 12 MUG {}", BLANK, *_refund("130.00")],
        _lots(f"{FIVE_TOOK} and {TEN_TOOK}", f"5 MUG {NEW}", f"7 MUG {OLD}") + ".",
        "43.50",
    ),
    "two-sales-of-one-lot": (
        [TEN, THREE],
        ["Assets:Stock 12 MUG {}", BLANK, *_refund("130.00")],
        _lots(f'"3 mugs" took on 2023-12-24 and {TEN_TOOK}', f"12 MUG {OLD}") + ".",
        "42.00",
    ),
    "all-of-a-sale-of-two-lots": (
        [TEN, BOTH],
        ["Assets:Stock 25 MUG {}", BLANK, *_refund("250.00")],
        _lots('"Fair" took on 2023-12-27', f"20 MUG {NEW}", f"5 MUG {OLD}") + ".",
        "93.50",
    ),
    "two-articles": (
        [TEN, PLATES],
        [f"{MUGS} {{}}", "Assets:Stock 1 PLATE {}", BLANK, *_refund("29.00")],
        f"{FROM_TEN} and {_lots(PLATES_TOOK, f'1 PLATE {PLATE}')}.",
        "11.00",
    ),
    "two-articles-and-one-lot-named": (
        [TEN, PLATES],
        [f"{MUGS} {PLATE.replace('4.00', '3.50')}", "Assets:Stock 1 PLATE {}", BLANK, *_refund("29.00")],
        f"{_lots(PLATES_TOOK, f'1 PLATE {PLATE}')}.",
        "11.00",
    ),
    "one-article-twice": (
        [TEN, FIVE],
        ["Assets:Stock 5 MUG {}", "Assets:Stock 1 MUG {}", BLANK, *_refund("73.00")],
        f"{_lots(FIVE_TOOK, f'5 MUG {NEW}')} and {_lots(TEN_TOOK, f'1 MUG {OLD}')}.",
        "22.50",
    ),
    # What came back before is not returned twice.
    "after-another-return": (
        [FIVE, TEN, BACK],
        ["Assets:Stock 4 MUG {}", BLANK, *_refund("40.00")],
        _lots(f"{TEN_TOOK} and {FIVE_TOOK}", f"2 MUG {OLD}", f"2 MUG {NEW}") + ".",
        "14.60",
    ),
    "the-last-sale-came-back": ([TEN, THREE, BACK], [f"{MUGS} {{}}", BLANK, *_refund("22.00")], f"{FROM_TEN}.", "7.00"),
    "a-sale-came-back-and-not-what-broke": (
        [FIVE, TEN, BROKEN, BACK.replace(f"8 MUG {OLD}", f"4 MUG {NEW}")],
        [f"{MUGS} {{2023-11-10}}", BLANK, *_refund("22.00")],
        _lots(f'{FIVE_TOOK} and "broken" took on 2023-12-29', f"2 MUG {NEW}") + ".",
        "7.60",
    ),
    "moved-and-back-is-no-return": (
        [TEN, FIVE, MOVED, BACK_FROM_SHED],
        [f"{MUGS} {{}}", BLANK, *_refund("22.00")],
        f"{FROM_FIVE}.",
        "7.60",
    ),
    # What is no sale.
    **{
        name: ([TEN, other], [f"{MUGS} {{}}", BLANK, *_refund("22.00")], f"{FROM_TEN}.", "7.00")
        for name, other in {
            "broken": BROKEN,
            "samples": USED,
            "moved": MOVED,
            "sent-back": SENT_BACK,
            "made-into-sets": MADE,
        }.items()
    },
    "goods-found-again": (
        [BROKEN, TEN],
        [f"{MUGS} {{}}", BLANK],
        _lots('"broken" took on 2023-12-29', f"2 MUG {NEW}") + ".",
        "7.60",
    ),
    "samples-brought-back": (
        [USED, TEN],
        [MUGS, "Expenses:Any"],
        _lots('"samples" took on 2023-12-28', f"2 MUG {NEW}") + f". {COST}",
        "7.60",
    ),
    "a-sale-with-no-title": (
        [_sold("2023-12-20", '""', f"10 MUG {OLD}", "100.00")],
        [f"{MUGS} {{}}", BLANK, *_refund("20.00")],
        _lots("the transaction of 2023-12-20 took", f"2 MUG {OLD}") + ".",
        "7.00",
    ),
}


@pytest.mark.parametrize(("history", "typed", "told", "cost"), ANSWERS.values(), ids=ANSWERS)
def test_a_return_is_told_the_lot_that_the_sale_took_and_following_it_puts_it_back(
    tmp_path: Path, history: list[str], typed: list[str], told: str, cost: str
) -> None:
    bought, _ = _books(_ledger(tmp_path, BOUGHT, *history[:1]))
    ledger = _ledger(tmp_path, BOUGHT, *history)
    lots, money = _books(ledger)

    refusal = _refused(ledger, *typed)

    assert UNITS + told in refusal
    assert "{10.00 GBP}" not in refusal
    _write(ledger, *_as_told(refusal, typed))
    after, spent = _books(ledger)
    returned = sum(Decimal(leg.split()[1]) for leg in typed if leg.startswith("Assets:Stock "))
    assert sum(after.values()) - sum(lots.values()) == returned
    assert after.keys() <= lots.keys() | bought.keys()
    expense = "Expenses:Any" if "Expenses:Any" in typed else "Expenses:COGS"
    assert abs(money[expense] - spent[expense] - Decimal(cost)) < Decimal("0.005")  # Beancount fills in cents.


@pytest.mark.parametrize(
    "beside", [[BLANK, *_refund("20.00")], ["Expenses:COGS -7.00 GBP", "Assets:Bank", "Income:Sales 20.00 GBP"]]
)
def test_only_units_that_leave_a_lot_get_its_cost(tmp_path: Path, beside: list[str]) -> None:
    refusal = _refused(_ledger(tmp_path, BOUGHT, TEN), f"{MUGS} {{}}", *beside)
    assert refusal.endswith(f"for currency group 'GBP' {FILLS}{UNITS}{FROM_TEN}.")


@pytest.mark.parametrize("booking", ["STRICT", "FIFO", "LIFO", "HIFO", "NONE"])
def test_a_sale_and_its_return_leave_the_books_as_they_were(tmp_path: Path, booking: str) -> None:
    ledger = _ledger(tmp_path, BOUGHT, booking=booking)
    lots, _ = _books(ledger)
    ledger.write_text(ledger.read_text() + BOTH)
    typed = ["Assets:Stock 25 MUG {}", BLANK, *_refund("250.00")]

    _write(ledger, *_as_told(_refused(ledger, *typed), typed))

    after, money = _books(ledger)
    assert after == lots
    assert money["Expenses:COGS"] == money["Income:Sales"] == 0


@pytest.mark.parametrize(
    ("history", "typed", "day", "told"),
    [
        pytest.param(
            [TEN, BACK],
            ["Assets:Stock 9 MUG {}", BLANK, *_refund("90.00")],
            "2024-01-05",
            f"{FILLS}By 2024-01-05, 2 of the MUG sold from Assets:Stock are still out, and this entry returns 9: "
            "correct the units or the date, or record the sale that is missing first. For a purchase, record the cost "
            "per unit: 'Assets:Stock 9 MUG {COST GBP}'.",
            id="more-than-are-out",
        ),
        pytest.param(
            [TEN],
            [f"{MUGS} {{}}", BLANK, *_refund("20.00")],
            "2023-12-19",
            f"By 2023-12-19, none of the MUG sold from Assets:Stock are still out, and this entry returns 2: correct "
            f"the units or the date, or record the sale that is missing first. {COST}",
            id="before-the-sale",
        ),
        pytest.param(
            [MOVED],
            [f"{MUGS} @ 10.00 GBP", BLANK, *_refund("20.00")],
            "2024-01-05",
            f"no gain is booked on them. By 2024-01-05, none of the MUG sold from Assets:Stock are still out, and this "
            f"entry returns 2: correct the units or the date, or record the sale that is missing first. {COST}",
            id="never-sold",
        ),
        pytest.param(
            [_sold("2023-12-20", '"one"', f"1 MUG {OLD}", "10.00")],
            [MUGS, BLANK, *_refund("20.00")],
            "2024-01-05",
            "By 2024-01-05, 1 of the MUG sold from Assets:Stock is still out, and this entry returns 2:",
            id="one-of-two",
        ),
        pytest.param(
            [MOVED, BOTH_PLACES],
            ["Assets:Stock 8 MUG {}", BLANK, *_refund("80.00")],
            "2024-01-05",
            "By 2024-01-05, 5 of the MUG sold from Assets:Stock are still out, and this entry returns 8:",
            id="sold-from-another-place-too",
        ),
    ],
)
def test_more_than_was_sold_is_said_and_gets_no_lot(
    tmp_path: Path, history: list[str], typed: list[str], day: str, told: str
) -> None:
    refusal = _refused(_ledger(tmp_path, BOUGHT, *history), *typed, day=day)
    assert told in refusal
    assert UNITS not in refusal and "{10.00 GBP}" not in refusal


@pytest.mark.parametrize("beside", [["Assets:Bank -20.00 GBP"], ["Assets:Bank -30.00 GBP", "Income:Sales 20.00 GBP"]])
def test_beside_other_money_the_goods_may_be_bought_and_get_both_forms(tmp_path: Path, beside: list[str]) -> None:
    refusal = _refused(_ledger(tmp_path, BOUGHT, TEN), f"{MUGS} {{}}", BLANK, *beside)
    assert refusal.endswith(f"{FILLS}{UNITS}{FROM_TEN}. {COST}")


def test_a_sale_of_the_same_day_comes_before_it(tmp_path: Path) -> None:
    refusal = _refused(_ledger(tmp_path, BOUGHT, TEN), MUGS, BLANK, *_refund("20.00"), day="2023-12-20")
    assert f"{UNITS}{FROM_TEN}." in refusal


def test_each_error_of_two_articles_has_its_own(tmp_path: Path) -> None:
    refusal = _refused(_ledger(tmp_path, BOUGHT, TEN), MUGS, "Assets:Stock 1 PLATE", BLANK, *_refund("29.00"))
    mugs, plates = refusal.split("Invalid currency PLATE")
    assert f"{UNITS}{FROM_TEN}. " in mugs and "none of the PLATE" not in mugs
    assert "none of the PLATE sold from Assets:Stock are still out" in plates and UNITS not in plates


SHARES = _posted("2023-12-20", '"sold"', f"Assets:Stock  -10 MUG {OLD} @ 5 GBP", "Assets:Bank  50 GBP", "Income:Fees")


@pytest.mark.parametrize(
    ("history", "typed", "told"),
    [
        pytest.param(
            [TEN],
            [f"{MUGS} @ 3.50 GBP", "Assets:Bank -7.00 GBP"],
            f"For a purchase, record the cost per unit: '{MUGS} {{3.50 GBP}}'.",
            id="a-purchase",
        ),
        pytest.param(
            [TEN],
            [f"{MUGS} @ 3.50 GBP", "Assets:Bank -7.00 GBP", BLANK],
            f"For a purchase, record the cost per unit: '{MUGS} {{3.50 GBP}}'.",
            id="a-purchase-with-a-blank-expense",
        ),
        pytest.param(
            [USED],
            [f"{MUGS} @ 3.50 GBP", "Expenses:Any 2.00 GBP", "Assets:Bank -2.00 GBP"],
            f"For a purchase, record the cost per unit: '{MUGS} {{3.50 GBP}}'.",
            id="goods-for-their-freight",
        ),
        pytest.param(
            [SHARES],
            [f"{MUGS} @ 5.00 GBP", "Assets:Bank -10.00 GBP"],
            f"For a purchase, record the cost per unit: '{MUGS} {{5.00 GBP}}'.",
            id="shares-bought-back",
        ),
        pytest.param(
            [SHARES],
            [f"{MUGS} @ 5.00 GBP", "Income:Fees -10.00 GBP"],
            f"For a purchase, record the cost per unit: '{MUGS} {{5.00 GBP}}'.",
            id="a-dividend-reinvested",
        ),
        pytest.param(
            [TEN, PLATES],
            [f"{MUGS} {{}}", "Assets:Stock -1 PLATE {}", BLANK],
            "Too many missing numbers for currency group 'GBP'",
            id="an-exchange",
        ),
        pytest.param(
            [TEN],
            [f"{MUGS} {{}}", "Assets:Bank", "Income:Sales 20.00 GBP"],
            "Too many missing numbers for currency group 'GBP'",
            id="a-refund-with-no-amount",
        ),
        pytest.param(
            [_posted("2023-12-20", '"net"', f"Assets:Stock  -10 MUG {OLD}", "Assets:Bank  100 GBP", "Income:Sales")],
            [MUGS, *_refund("20.00")],
            "Transaction does not balance: (2 MUG)",
            id="a-sale-that-books-the-margin",
        ),
        *(
            pytest.param([TEN, USED][at : at + 1], legs, "for currency group 'GBP'", id=name)
            for name, at, legs in (
                ("another-account", 0, ["Assets:Shed 2 MUG {}", BLANK, *_refund("20.00")]),
                ("goods-nobody-took", 0, [f"{MUGS} {{}}", "Expenses:Any"]),
                ("a-purchase-with-a-fee-left-blank", 0, [f"{MUGS} {{}}", "Expenses:Any", "Assets:Bank -7.00 GBP"]),
                ("a-purchase-with-a-fee", 1, [f"{MUGS} {{}}", "Expenses:Any 5.00 GBP", "Assets:Bank"]),
            )
        ),
        *(
            pytest.param(
                [TEN],
                [f"{MUGS} @ 10.00 GBP", *_refund("20.00"), other],
                f"For a purchase, record the cost per unit: '{MUGS} {{10.00 GBP}}'.",
                id=name,
            )
            for name, other in (
                ("a-posting-that-would-take-the-cost", "Liabilities:Payable"),
                ("another-expense-of-another-amount", "Expenses:Any -8.00 GBP"),
            )
        ),
    ],
)
def test_what_is_no_return_keeps_its_answer(tmp_path: Path, history: list[str], typed: list[str], told: str) -> None:
    refusal = _refused(_ledger(tmp_path, BOUGHT, *history), *typed)
    assert refusal.endswith(told)
    assert UNITS not in refusal and " still out" not in refusal


def _row(day: str, *legs: str) -> dict[str, Any]:
    postings = [dict(zip(("account", "amount"), leg.split(" ", 1), strict=False)) for leg in legs]
    return {"date": day, "narration": "x", "postings": postings}


def _told_rows(ledger: Path, *rows: dict[str, Any], partial: bool = False) -> list[str]:
    with pytest.raises(protocol.EngineError) as refused:
        adding.answer(ledger, "transactions", {"rows": list(rows), "partial": partial})
    return sorted(refused.value.details)


def _back(day: str, units: int, form: str) -> dict[str, Any]:
    return _row(day, f"Assets:Stock {units} MUG{form}", BLANK, *_refund(f"{units}0.00"))


@pytest.mark.parametrize("partial", [False, True])
def test_a_row_returns_what_a_refused_row_before_it_sells(tmp_path: Path, partial: bool) -> None:
    sale = _row("2024-01-02", "Assets:Stock -10 MUG {}", BLANK, "Assets:Bank 100.00 GBP", "Income:Sales -100.00 GBP")
    sold, back = _told_rows(_ledger(tmp_path, BOUGHT), sale, _back("2024-01-05", 2, " {}"), partial=partial)
    assert f"'Assets:Stock -10 MUG {OLD}'" in sold
    assert back.endswith(f"{UNITS}'{MUGS} {OLD}' for those that row 1 takes.")


@pytest.mark.parametrize("form", ["", " {}", " @ 10.00 GBP"], ids=["bare", "empty-cost", "a-price"])
def test_rows_do_not_return_the_same_goods_twice(tmp_path: Path, form: str) -> None:
    ledger = _ledger(tmp_path, BOUGHT, TEN, FIVE)
    days = [("2024-01-05", 7), ("2024-01-06", 6), ("2024-01-07", 3)]

    first, second, third = _told_rows(ledger, *(_back(day, units, form) for day, units in days))

    assert f"{UNITS}'Assets:Stock 7 MUG {OLD}' for those that \"10 mugs\" took on 2023-12-20." in first
    assert f"{UNITS}'Assets:Stock 3 MUG {OLD}' and 'Assets:Stock 3 MUG {NEW}' for those that" in second
    assert "By 2024-01-07, 2 of the MUG sold from Assets:Stock are still out, and this entry returns 3:" in third


def test_the_last_sale_of_a_file_is_the_last_by_its_date(tmp_path: Path) -> None:
    sales = [
        _row("2024-01-02", "Assets:Stock -10 MUG {}", BLANK, "Assets:Bank 100.00 GBP", "Income:Sales -100.00 GBP"),
        _row("2024-01-03", f"Assets:Stock -5 MUG {NEW}", BLANK, "Assets:Bank 60.00 GBP", "Income:Sales -60.00 GBP"),
    ]
    back = _row("2024-01-05", f"{MUGS} {{}}", BLANK, *_refund("22.00"))
    _, told = _told_rows(_ledger(tmp_path, BOUGHT), *sales, back)
    assert told.endswith(f"{UNITS}'{MUGS} {NEW}' for those that \"x\" took on 2024-01-03.")


def test_a_later_row_of_the_same_day_is_not_before_it(tmp_path: Path) -> None:
    back = _row("2024-01-05", "Assets:Stock 1 PLATE {}", BLANK, *_refund("9.00"))
    sale = _row("2024-01-05", "Assets:Stock -2 PLATE {}", BLANK, "Assets:Bank 18.00 GBP", "Income:Sales -18.00 GBP")
    (told,) = _told_rows(_ledger(tmp_path, BOUGHT), back, sale)
    assert "By 2024-01-05, none of the PLATE sold from Assets:Stock are still out" in told


def test_all_that_a_refused_row_brings_back_counts_for_the_next(tmp_path: Path) -> None:
    both = _row("2024-01-05", f"{MUGS} {{}}", f"Assets:Stock 3 PLATE {PLATE}", BLANK, *_refund("47.00"))
    more = _row("2024-01-06", "Assets:Stock 2 PLATE {}", BLANK, *_refund("18.00"))
    first, second = _told_rows(_ledger(tmp_path, BOUGHT, TEN, PLATES), both, more)
    assert first.endswith(f"{UNITS}{FROM_TEN}.")
    assert "1 of the PLATE sold from Assets:Stock is still out, and this entry returns 2:" in second


def test_two_articles_at_a_price_are_told_apart(tmp_path: Path) -> None:
    legs = [f"{MUGS} @ 10.00 GBP", "Assets:Stock 1 PLATE @ 9.00 GBP", BLANK, *_refund("29.00")]
    mugs, plate = _told_rows(_ledger(tmp_path, BOUGHT, TEN), _row("2024-01-05", *legs))
    assert mugs.endswith(f"{UNITS}{FROM_TEN}.")
    assert plate.endswith(
        "record the sale that is missing first. For a purchase, record the cost per unit: 'Assets:Stock 1 PLATE "
        "{COST GBP}'."
    )


def test_the_command_line_says_it_before_anything_is_written(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOUGHT, TEN)
    add = ["add", "transaction", "back", "--date", "2024-01-05"]
    legs = [part for leg in (BLANK, *_refund("20.00")) for part in ("-p", leg)]

    priced = _bea(tmp_path, "--file", str(ledger), *add, "-p", f"{MUGS} @ 10.00 GBP", *legs)
    empty = _bea(tmp_path, "--file", str(ledger), "--json", *add, "-p", f"{MUGS} {{}}", *legs)
    right = _bea(tmp_path, "--file", str(ledger), *add, "-p", f"{MUGS} {OLD}", *legs)

    assert priced.returncode == 2
    assert " ".join(priced.stderr.split()).endswith(f"{UNITS}{FROM_TEN}. Nothing was written.")
    assert empty.returncode == 1
    assert json.loads(empty.stdout or empty.stderr)["error"]["details"][1:] == [f"{FILLS}{UNITS}{FROM_TEN}."]
    assert right.returncode == 0
    assert _bea(tmp_path, "--file", str(ledger), "check").returncode == 0


IMPORTER = """\
import datetime
from decimal import Decimal
from beancount.core import amount, data


def leg(account, number, currency, price=None):
    at = amount.Amount(Decimal(price), "GBP") if price else None
    return data.Posting(account, amount.Amount(Decimal(number), currency), None, at, None, None)


class Till:
    name = "till"

    def identify(self, filepath):
        return filepath.endswith("till.txt")

    def account(self, filepath):
        return "Assets:Bank"

    def extract(self, filepath, existing):
        legs = [leg("Assets:Stock", 2, "MUG", "10.00"), leg("Expenses:COGS", "-7.00", "GBP")]
        legs += [leg("Assets:Bank", "-20.00", "GBP"), leg("Income:Sales", "20.00", "GBP")]
        meta = data.new_metadata(filepath, 1)
        day = datetime.date(2024, 1, 5)
        return [data.Transaction(meta, day, "*", None, "refund", frozenset(), frozenset(), legs)]
"""


def test_an_import_is_told_the_same(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOUGHT, TEN)
    (tmp_path / "till_importer_777.py").write_text(IMPORTER)
    (tmp_path / "till.txt").write_text("refund\n")
    (tmp_path / "import_config.py").write_text("from till_importer_777 import Till\n\nCONFIG = [Till()]\n")
    answer = _bea(tmp_path, "--file", str(ledger), "import", "till.txt", "--config", "import_config.py")
    assert f"{UNITS}{FROM_TEN}" in " ".join((answer.stdout + answer.stderr).split())
