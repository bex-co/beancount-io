"""Goods that come back are told their lot whether or not the account still holds any (w1/780).

With one mug left on the shelf, a return at the price paid back was refused and told the lot that the sale took
(w1/777). Once the last ones were sold it was written, exit 0, with mugs at no cost and their price as the cost of
goods; `2 MUG {}` with every amount typed was booked at 0.00 in either case, and the next sale of the two mugs failed.
"""

from __future__ import annotations

import json
import re
from decimal import Decimal
from pathlib import Path

import pytest

from bea_engine import protocol
from bea_engine.ledger import adding, appending
from tests.test_customer_return_lot_hint import (
    BLANK,
    BLANKED,
    IMPORTER,
    MUGS,
    UNITS,
    _books,
    _posted,
    _refund,
    _row,
    _sold,
    _told_rows,
)
from tests.test_uncosted_sale_refused import _bea

OPENS = """option "operating_currency" "GBP"
2023-01-01 open Assets:Stock{booking}
2023-01-01 open Assets:Shed
2023-01-01 open Assets:Bank
2023-01-01 open Liabilities:Payable
2023-01-01 open Income:Sales
2023-01-01 open Income:Fees
2023-01-01 open Expenses:COGS
2023-01-01 open Expenses:Any
"""
OLD, NEW, PLATE = "{3.50 GBP, 2023-10-10}", "{3.80 GBP, 2023-11-10}", "{4.00 GBP, 2023-10-10}"
BOUGHT = _posted(
    "2023-10-10", '"Potter"', "Assets:Stock  10 MUG {3.50 GBP}", "Assets:Stock  4 PLATE {4.00 GBP}", "Assets:Bank"
)
MORE = _posted("2023-11-10", '"Potter"', "Assets:Stock  5 MUG {3.80 GBP}", "Assets:Bank")
ALL = _sold("2023-12-20", '"Market" "the last"', f"10 MUG {OLD}", "100.00")
FOUR = _sold("2023-12-20", '"some"', f"4 MUG {OLD}", "40.00")
FIVE = _sold("2023-12-22", '"Ann"', f"5 MUG {NEW}", "60.00")
PLATES = _sold("2023-12-21", '"plates"', f"4 PLATE {PLATE}", "36.00")
BROKEN = _posted("2023-12-20", '"broken"', f"Assets:Stock  -10 MUG {OLD}", "Expenses:Any")
SHARES = _posted("2023-12-20", '"shares"', f"Assets:Stock  -10 MUG {OLD} @ 5 GBP", "Assets:Bank  50 GBP", "Income:Fees")
SAMPLES = _posted("2023-10-11", '"free"', "Assets:Stock  3 TIN {0.00 GBP}", "Income:Fees  0.00 GBP")
TINS = _sold("2023-12-20", '"tins"', "3 TIN {0.00 GBP, 2023-10-11}", "9.00", "Expenses:COGS  0.00 GBP")
NAILS = _posted("2023-10-12", '"nails"', "Assets:Stock  3 NAIL {1.00 GBP}", "Assets:Bank")
NAILED = _sold("2023-12-20", '"some"', "3 NAIL {1.00 GBP, 2023-10-12}", "6.00")
LOST = _posted("2023-12-20", '"lost"', "Assets:Stock  -3 TIN {0.00 GBP, 2023-10-11}", "Expenses:Any  0.00 GBP")
WITH_NO_COST = _posted(
    "2023-11-10", '"at a price"', "Assets:Stock  5 MUG @ 3.60 GBP", "Assets:Bank  -18.00 GBP"
) + _posted("2023-12-20", '"those"', "Assets:Stock  -5 MUG @ 3.60 GBP", "Assets:Bank  18.00 GBP")
LATER = _posted("2024-02-20", '"in and out"', "Assets:Stock  5 MUG @ 3 GBP", "Assets:Stock  -5 MUG @ 3 GBP")
IN_DOLLARS = _posted("2023-10-11", '"abroad"', "Assets:Stock  4 CUP {3.50 USD}", "Liabilities:Payable")
CUPS = _sold("2023-12-20", '"cups"', "4 CUP {3.50 USD, 2023-10-11}", "40.00")
#: An account that sells what it does not have.
BORROWED = '\n2023-01-01 open Assets:Short "NONE"\n' + _posted(
    "2023-12-20", '"short"', "Assets:Short  -10 MUG {5 GBP}", "Assets:Bank  60 GBP", "Income:Fees"
)


def _margin(units: int) -> str:
    """A sale that books only what it made."""
    legs = [f"Assets:Stock  -{units} MUG {OLD}", f"Assets:Bank  {units}0.00 GBP", "Income:Sales"]
    return _posted("2023-12-20", '"net"', *legs)


NO_BASIS = "which Beancount books as MUG with no cost basis: a sale at cost cannot reduce those units. "
PRICED = f"takes back MUG for a price alone, {NO_BASIS}"
BARE = f"takes back MUG with neither a cost nor a price, {NO_BASIS}"
FILLED = (
    "takes back MUG and names no cost, so Beancount opens a new lot at what the other postings leave for it, {%s}. "
)
IF_NEW = ", which is right only for units that are new. "
COST = f"For a purchase, record the cost per unit: '{MUGS} {{COST GBP}}'."
MARGINED = ", and 'Income:Sales' with no amount."


def _lot(by: str, day: str = "2023-12-20") -> str:
    return f"{UNITS}'{MUGS} {OLD}' for those that {by} took on {day}"


FREE = f"{UNITS}'Assets:Stock 2 TIN {{0.00 GBP, 2023-10-11}}' for those that"
ONE_PLATE = f"{UNITS}'Assets:Stock 1 PLATE {PLATE}' for those that \"plates\" took on 2023-12-21"
LAST, SOME, NET, FOUND = _lot('"Market" "the last"'), _lot('"some"'), _lot('"net"'), _lot('"broken"')


def _ledger(folder: Path, *history: str, booking: str = "") -> Path:
    (folder / ".git").mkdir(exist_ok=True)
    ledger = folder / "main.bean"
    ledger.write_text(OPENS.format(booking=f' "{booking}"' if booking else "") + BOUGHT + "".join(history))
    return ledger


def _write(ledger: Path, *legs: str, day: str = "2024-01-05") -> list[str]:
    """What an entry that is written is warned of."""
    answer = appending.answer(ledger, _posted(day, '"returned"', *legs))
    return [str(warning) for warning in answer.get("warnings") or []]


def _refused(ledger: Path, *legs: str, allow_errors: bool = False) -> str:
    before = ledger.read_text()
    with pytest.raises(protocol.EngineError) as refused:
        appending.answer(ledger, _posted("2024-01-05", '"returned"', *legs), allow_errors=allow_errors)
    assert ledger.read_text() == before
    return " ".join([str(refused.value), *(getattr(refused.value, "details", None) or [])])


def _as_told(refusal: str, typed: list[str]) -> list[str]:
    """The entry with the postings that its refusal prints in place of those of the same account and commodity."""
    advice = "".join(part.partition("For a purchase")[0] for part in refusal.split(UNITS)[1:])
    printed = re.findall(r"'((?:Assets|Expenses|Income):[^']+)'", advice)

    def posts_to(leg: str) -> tuple[str, str]:
        account, *rest = leg.split()
        return account, rest[1] if account == "Assets:Stock" else ""

    told = {posts_to(leg) for leg in printed}
    return [*printed, *(leg for leg in typed if posts_to(leg) not in told)]


#: What was sold, what is typed, and what it is told. Each works as printed.
REFUSED: dict[str, tuple[list[str], list[str], str]] = {
    "a-price": ([ALL], [f"{MUGS} @ 10.00 GBP", BLANK, *_refund("20.00")], f"{PRICED}{LAST}."),
    "a-total-price": ([ALL], [f"{MUGS} @@ 20.00 GBP", BLANK, *_refund("20.00")], f"{PRICED}{LAST}."),
    "the-price-as-the-expense": (
        [ALL],
        [f"{MUGS} @ 10.00 GBP", "Expenses:COGS -20.00 GBP", *_refund("20.00")],
        f"{PRICED}{LAST}{BLANKED}",
    ),
    "no-cost-and-no-price": ([ALL], [MUGS, BLANK, *_refund("20.00")], f"{BARE}{LAST}."),
    "an-expense-in-mugs": (
        [ALL],
        [MUGS, "Expenses:COGS -2 MUG", *_refund("20.00")],
        f"{BARE}{LAST}{BLANKED}",
    ),
    **{
        f"the-bank-left-blank-beside-{name}": (
            [ALL],
            [MUGS, *spent, "Assets:Bank", "Income:Sales 20.00 GBP"],
            f"{BARE}{LAST}, and 'Expenses:COGS -7.00 GBP'.",
        )
        for name, spent in {
            "nothing": [],
            "another-cost": ["Expenses:COGS -8.00 GBP"],
            "an-expense-in-mugs": ["Expenses:COGS -2 MUG"],
        }.items()
    },
    "filled-with-nothing": (
        [ALL],
        [f"{MUGS} {{}}", *_refund("20.00")],
        f"{FILLED % '0 GBP, 2024-01-05'}{LAST}{BLANKED}",
    ),
    "filled-beside-its-date": (
        [ALL],
        [f"{MUGS} {{2023-10-10}}", *_refund("20.00")],
        f"{FILLED % '0 GBP, 2023-10-10'}{LAST}{BLANKED}",
    ),
    "filled-beside-a-price": (
        [ALL],
        [f"{MUGS} {{}} @ 10.00 GBP", *_refund("20.00")],
        f"{FILLED % '0 GBP, 2024-01-05'}{LAST}{BLANKED}",
    ),
    "filled-at-another-cost": (
        [ALL],
        [f"{MUGS} {{}}", "Expenses:COGS -8.00 GBP", *_refund("20.00")],
        f"{FILLED % '4.00 GBP, 2024-01-05'}{LAST}{BLANKED}",
    ),
    "filled-at-another-cost-by-the-third-place": (
        [ALL],
        [f"{MUGS} {{}}", "Expenses:COGS -7.004 GBP", *_refund("20.00")],
        f"{FILLED % '3.502 GBP, 2024-01-05'}{LAST}{BLANKED}",
    ),
    "beside-another-expense-that-is-given-back": (
        [ALL],
        [f"{MUGS} @ 10.00 GBP", "Expenses:COGS -20.00 GBP", "Expenses:Any -5.00 GBP", *_refund("15.00")[:1]]
        + ["Income:Sales 20.00 GBP"],
        f"{PRICED}{LAST}{BLANKED}",
    ),
    # While the account still holds some.
    "held-filled-with-nothing": (
        [FOUR],
        [f"{MUGS} {{}}", *_refund("20.00")],
        f"{FILLED % '0 GBP, 2024-01-05'}{SOME}{BLANKED}",
    ),
    "held-an-expense-in-mugs": (
        [FOUR],
        [MUGS, "Expenses:COGS -2 MUG", *_refund("20.00")],
        f"{BARE}{SOME}{BLANKED}",
    ),
    # A sale that books only its margin leaves the difference to its income.
    "a-margin": (
        [_margin(10)],
        [f"{MUGS} {{}}", *_refund("20.00")],
        f"{FILLED % '0 GBP, 2024-01-05'}{NET}{MARGINED}",
    ),
    "a-margin-and-no-cost": ([_margin(10)], [MUGS, *_refund("20.00")], f"does not balance: (2 MUG) {NET}{MARGINED}"),
    "a-margin-and-the-price-as-an-expense": (
        [_margin(4)],
        [f"{MUGS} @ 10.00 GBP", "Expenses:Any -20.00 GBP", *_refund("20.00")],
        f"no gain is booked on them. {NET}, and 'Expenses:Any' with no amount.",
    ),
    "a-margin-and-the-bank-left-blank": (
        [_margin(10)],
        [MUGS, "Assets:Bank", "Income:Sales 20.00 GBP"],
        f"{BARE}{NET}, and 'Income:Sales 13.00 GBP'.",
    ),
    # Beancount finds no currency for two costs at once.
    "one-of-two-articles": (
        [ALL, PLATES],
        [f"{MUGS} {{}}", f"Assets:Stock 1 PLATE {PLATE}", "Expenses:COGS -2 MUG", *_refund("29.00")],
        f"the other postings state more than one (GBP, MUG). {LAST}{BLANKED}",
    ),
    # Which lot.
    "two-lots": (
        [MORE, ALL, FIVE],
        ["Assets:Stock 7 MUG @ 11.00 GBP", BLANK, *_refund("77.00")],
        f"{PRICED}{UNITS}'Assets:Stock 5 MUG {NEW}' and 'Assets:Stock 2 MUG {OLD}' for those that \"Ann\" took on "
        '2023-12-22 and "Market" "the last" took on 2023-12-20.',
    ),
    "the-lot-that-cost-what-is-typed": (
        [MORE, ALL, FIVE],
        [MUGS, "Expenses:COGS -7.00 GBP", "Assets:Bank", "Income:Sales 24.00 GBP"],
        f"{BARE}{LAST}.",
    ),
    "a-lot-that-cost-nothing": (
        [SAMPLES, TINS],
        ["Assets:Stock 2 TIN @ 3.00 GBP", BLANK, *_refund("6.00")],
        f'{PRICED.replace("MUG", "TIN")}{FREE} "tins" took on 2023-12-20.',
    ),
    "sold-and-returned-in-a-day": (
        [ALL.replace("2023-12-20", "2024-01-05")],
        [f"{MUGS} @ 10.00 GBP", BLANK, *_refund("20.00")],
        f"{PRICED}{LAST.replace('2023-12-20', '2024-01-05')}.",
    ),
    "in-mugs-from-another-expense": (
        [ALL],
        [MUGS, "Expenses:Any -2 MUG", *_refund("20.00")],
        f"{BARE}{LAST}, and 'Expenses:Any' with no amount.",
    ),
    "in-units-that-cost-one-each": (
        [NAILS, NAILED],
        ["Assets:Stock 2 NAIL", "Expenses:COGS -2 NAIL", *_refund("4.00")],
        f"{BARE}{SOME}{BLANKED}".replace(f"{MUGS} {OLD}", "Assets:Stock 2 NAIL {1.00 GBP, 2023-10-12}").replace(
            "MUG", "NAIL"
        ),
    ),
    # New ones may be among goods that are found again, so the purchase form goes with it.
    "found-again": ([BROKEN], [MUGS, "Expenses:Any"], f"{BARE}{FOUND}. {COST}"),
    "found-again-in-mugs": (
        [BROKEN],
        [MUGS, "Expenses:Any -2 MUG"],
        f"{BARE}{FOUND}, and 'Expenses:Any' with no amount. {COST}",
    ),
    "found-again-and-cost-nothing": (
        [SAMPLES, LOST],
        ["Assets:Stock 2 TIN", "Expenses:Any -2 TIN"],
        f"{BARE.replace('MUG', 'TIN')}{FREE} \"lost\" took on 2023-12-20, and 'Expenses:Any' with no amount. "
        f"{COST.replace('MUG', 'TIN')}",
    ),
    # Other goods go out for them, and leave nothing to buy them with.
    "a-swap": (
        [PLATES],
        ["Assets:Stock 1 PLATE", f"Assets:Stock -2 MUG {OLD}", BLANK, "Assets:Bank 8.00 GBP", "Income:Sales -8.00 GBP"],
        f"{BARE.replace('MUG', 'PLATE')}{ONE_PLATE}.",
    ),
    "a-swap-filled-at-another-cost": (
        [PLATES],
        [
            "Assets:Stock 1 PLATE {}",
            f"Assets:Stock -2 MUG {OLD}",
            "Expenses:COGS 5.00 GBP",
            "Assets:Bank 8.00 GBP",
            "Income:Sales -8.00 GBP",
        ],
        f"{(FILLED % '2.00 GBP, 2024-01-05').replace('MUG', 'PLATE')}{ONE_PLATE}{BLANKED}",
    ),
}


@pytest.mark.parametrize(("history", "typed", "told"), REFUSED.values(), ids=REFUSED)
def test_goods_that_come_back_are_told_their_lot_and_following_it_puts_them_back(
    tmp_path: Path, history: list[str], typed: list[str], told: str
) -> None:
    refusal = _refused(ledger := _ledger(tmp_path, *history), *typed)
    assert refusal.endswith(told)
    lots, _ = _books(ledger)
    bought, _ = _books(_ledger(tmp_path, *(entry for entry in history if entry in (MORE, SAMPLES, NAILS))))
    ledger = _ledger(tmp_path, *history)

    assert _write(ledger, *_as_told(refusal, typed)) == []

    after, _ = _books(ledger)
    came = {lot: units - lots.get(lot, Decimal(0)) for lot, units in after.items() if units != lots.get(lot)}
    given = [leg.split() for leg in typed if leg.startswith("Assets:Stock") and " -" not in leg]
    assert sum(units for units in came.values() if units > 0) == sum(Decimal(leg[1]) for leg in given)
    assert after.keys() <= bought.keys()


def test_units_that_went_at_no_cost_afterwards_are_not_those_that_come_back(tmp_path: Path) -> None:
    refusal = _refused(_ledger(tmp_path, ALL, LATER), f"{MUGS} @ 10.00 GBP", BLANK, *_refund("20.00"))
    assert refusal.endswith(f"{PRICED}{LAST}.")


def test_what_came_back_since_is_not_out_and_what_was_bought_since_is_not_back(tmp_path: Path) -> None:
    typed = ["Assets:Stock 10 MUG {}", *_refund("100.00")]
    again = _posted("2023-12-28", '"two"', "Assets:Stock  2 MUG {3.50 GBP}", "Assets:Bank  -7.00 GBP")
    assert UNITS in _refused(_ledger(tmp_path, ALL, again), *typed)
    back = again.replace("Assets:Bank", "Expenses:COGS")
    assert "By 2024-01-05, 8 of the MUG sold" in _refused(_ledger(tmp_path, ALL, back), *typed)


def test_costs_in_two_currencies_leave_no_amount_to_say(tmp_path: Path) -> None:
    typed = [MUGS, "Assets:Stock 2 CUP", "Assets:Bank", "Income:Sales 40.00 GBP"]
    said = _write(_ledger(tmp_path, ALL, IN_DOLLARS, CUPS), *typed)
    assert LAST in said[0] and "2 CUP {3.50 USD, 2023-10-11}" in said[1] and "Expenses" not in " ".join(said)


def test_units_that_beancount_fills_in_are_no_goods_that_come_back(tmp_path: Path) -> None:
    kind = ["Assets:Stock 1 PLATE", "Expenses:Any -1 PLATE", "Expenses:COGS -7.00 GBP", *_refund("29.00")]
    refusal = _refused(_ledger(tmp_path, ALL, PLATES), f"Assets:Stock MUG {OLD}", *kind)
    assert ONE_PLATE in refusal and "MUG" not in refusal


def test_a_cost_in_another_currency_is_not_that_of_the_lot(tmp_path: Path) -> None:
    typed = ["Assets:Stock 2 CUP {}", "Expenses:COGS -7.00 GBP", *_refund("20.00")]
    assert _refused(_ledger(tmp_path, IN_DOLLARS, CUPS), *typed).endswith(
        f"{(FILLED % '3.50 GBP, 2024-01-05').replace('MUG', 'CUP')}{UNITS}'Assets:Stock 2 CUP {{3.50 USD, "
        f'2023-10-11}}\' for those that "cups" took on 2023-12-20{BLANKED}'
    )


@pytest.mark.parametrize("booking", ["", "STRICT_WITH_SIZE", "FIFO", "LIFO", "HIFO", "NONE"])
@pytest.mark.parametrize(
    "form",
    ["10 MUG @ 10.00 GBP", "10 MUG {} @ 10.00 GBP", "10 MUG {}", "10 MUG"],
    ids=["price", "both", "empty", "bare"],
)
def test_the_last_ones_sold_and_all_returned_leave_the_books_as_they_were(
    tmp_path: Path, booking: str, form: str
) -> None:
    ledger = _ledger(tmp_path, booking=booking)
    lots, _ = _books(ledger)
    ledger = _ledger(tmp_path, ALL, booking=booking)
    typed = [f"Assets:Stock {form}", *([] if "{}" in form else [BLANK]), *_refund("100.00")]

    _write(ledger, *_as_told(_refused(ledger, *typed), typed))

    after, money = _books(ledger)
    assert after == lots
    assert money["Expenses:COGS"] == money["Income:Sales"] == 0
    _write(ledger, f"Assets:Stock -10 MUG {OLD}", BLANK, "Assets:Bank 90 GBP", "Income:Sales -90 GBP", day="2024-02-05")


@pytest.mark.parametrize(
    ("legs", "beside"),
    [
        ([f"{MUGS} @ 10.00 GBP", BLANK], PRICED),
        ([f"{MUGS} {{}}"], FILLED % "0 GBP, 2024-01-05"),
    ],
    ids=["a-price", "filled"],
)
def test_more_than_are_out_are_told_how_many_are_and_no_price_as_their_cost(
    tmp_path: Path, legs: list[str], beside: str
) -> None:
    moved = _posted("2023-12-20", '"to the shed"', f"Assets:Stock  -10 MUG {OLD}", f"Assets:Shed  10 MUG {OLD}")
    assert _refused(_ledger(tmp_path, moved), *legs, *_refund("20.00")).endswith(
        f"{beside}By 2024-01-05, none of the MUG sold from Assets:Stock are still out, and this entry returns 2: "
        f"correct the units or the date, or record the sale that is missing first. {COST}"
    )


#: Entries that may be something else, or miss only the date: written, with the lot in a warning.
WARNED: dict[str, tuple[list[str], str, list[str], str]] = {
    "only-the-date-is-another": (
        [ALL],
        "",
        [f"{MUGS} {{}}", "Expenses:COGS -7.00 GBP", *_refund("20.00")],
        f"'{MUGS} {{}}' opens a new lot, {{3.50 GBP, 2024-01-05}}{IF_NEW}{LAST}.",
    ),
    "more-than-are-out-at-a-cost-it-had": (
        [FOUR],
        "",
        ["Assets:Stock 6 MUG {}", "Expenses:COGS -21.00 GBP", *_refund("60.00")],
        "'Assets:Stock 6 MUG {}' opens a new lot, {3.50 GBP, 2024-01-05}. By 2024-01-05, 4 of the MUG sold from "
        "Assets:Stock are still out, and this entry returns 6: correct the units or the date, or record the sale that "
        "is missing first.",
    ),
    "more-than-are-out-and-the-bank-left-blank": (
        [ALL],
        "",
        ["Assets:Stock 12 MUG @ 10.00 GBP", "Expenses:COGS -42.00 GBP", "Assets:Bank", "Income:Sales 120.00 GBP"],
        "'Assets:Stock 12 MUG @ 10.00 GBP' is written with no cost. By 2024-01-05, 10 of the MUG sold from "
        "Assets:Stock are still out, and this entry returns 12: correct the units or the date, or record the sale that "
        "is missing first.",
    ),
    "a-sale-of-shares-corrected": (
        [SHARES],
        "",
        [f"{MUGS} {{}} @ 5.00 GBP", "Assets:Bank -10.00 GBP", "Income:Fees 3.00 GBP"],
        f"'{MUGS} {{}} @ 5.00 GBP' opens a new lot, {{3.50 GBP, 2024-01-05}}{IF_NEW}{_lot('"shares"')}.",
    ),
    "bought-beside-a-refund": (
        [ALL],
        "",
        [f"{MUGS} @ 4.00 GBP", "Assets:Bank -13.00 GBP", "Income:Sales 5.00 GBP"],
        f"'{MUGS} @ 4.00 GBP' is written with no cost{IF_NEW}{LAST}.",
    ),
    "found-again-at-a-value": (
        [BROKEN],
        "",
        [f"{MUGS} @@ 6.00 GBP", "Expenses:Any -6.00 GBP"],
        f"'{MUGS} @@ 6.00 GBP' is written with no cost{IF_NEW}{FOUND}, and 'Expenses:Any' with no amount.",
    ),
    "found-again-at-another-cost": (
        [BROKEN],
        "",
        [f"{MUGS} {{}}", "Expenses:Any -6.00 GBP"],
        f"'{MUGS} {{}}' opens a new lot, {{3.00 GBP, 2024-01-05}}{IF_NEW}{FOUND}, and 'Expenses:Any' with no amount.",
    ),
    "found-again-with-no-booking": (
        [BROKEN],
        "NONE",
        [MUGS, "Expenses:Any"],
        f"'{MUGS}' is written with no cost{IF_NEW}{FOUND}.",
    ),
    "found-again-and-a-currency": (
        [BOUGHT.replace("MUG", "USD"), BROKEN.replace("MUG", "USD")],
        "",
        ["Assets:Stock 2 USD", "Expenses:Any"],
        f"'{MUGS}' is written with no cost{IF_NEW}{FOUND}.".replace("MUG", "USD"),
    ),
    "found-again-and-quoted": (
        [BROKEN, "\n2023-12-21 price MUG 4.00 GBP\n"],
        "",
        [MUGS, "Expenses:Any"],
        f"'{MUGS}' is written with no cost{IF_NEW}{FOUND}.",
    ),
    "found-again-and-something-paid": (
        [BROKEN],
        "",
        [MUGS, "Expenses:Any", "Assets:Bank -1.00 GBP"],
        f"'{MUGS}' is written with no cost{IF_NEW}{FOUND}.",
    ),
    "beside-goods-that-name-their-lot": (
        [ALL, PLATES],
        "",
        [f"{MUGS} {{}}", f"Assets:Stock 1 PLATE {PLATE}", "Expenses:COGS -11.00 GBP", *_refund("29.00")],
        f"'{MUGS} {{}}' opens a new lot, {{3.50 GBP, 2024-01-05}}{IF_NEW}{LAST}.",
    ),
    "the-lot-that-a-margin-leaves-the-cost-of": (
        [MORE, _margin(10), FIVE.replace("  Expenses:COGS\n", "").replace("Sales  -60.00 GBP", "Sales")],
        "",
        [f"{MUGS} {{}}", "Assets:Bank -21.00 GBP", "Income:Sales 14.00 GBP"],
        f"'{MUGS} {{}}' opens a new lot, {{3.50 GBP, 2024-01-05}}{IF_NEW}{NET}.",
    ),
    "a-margin-in-two-accounts": (
        [_margin(10).replace("Sales", "Fees  -10.00 GBP\n  Income:Sales")],
        "",
        [f"{MUGS} {{}}", "Income:Fees 2.00 GBP", "Assets:Bank -20.00 GBP", "Income:Sales 18.00 GBP"],
        f"'{MUGS} {{}}' opens a new lot, {{0 GBP, 2024-01-05}}{IF_NEW}{NET}.",
    ),
    "a-swap-with-a-pound-too-much": (
        [PLATES],
        "",
        ["Assets:Stock 1 PLATE", f"Assets:Stock -2 MUG {OLD}", BLANK, "Assets:Bank 8.00 GBP", "Income:Sales -9.00 GBP"],
        f"'Assets:Stock 1 PLATE' is written with no cost{IF_NEW}{ONE_PLATE}.",
    ),
    "a-swap-with-money-back": (
        [PLATES],
        "",
        [
            "Assets:Stock 1 PLATE @ 9.00 GBP",
            f"Assets:Stock -1 MUG {OLD}",
            "Expenses:COGS -0.50 GBP",
            "Assets:Bank",
            "Income:Sales 1.00 GBP",
        ],
        f"'Assets:Stock 1 PLATE @ 9.00 GBP' is written with no cost{IF_NEW}{ONE_PLATE}.",
    ),
    "some-were-sold-at-no-cost": (
        [WITH_NO_COST, ALL],
        "",
        [f"{MUGS} @ 10.00 GBP", BLANK, *_refund("20.00")],
        f"'{MUGS} @ 10.00 GBP' is written with no cost{IF_NEW}{LAST}.",
    ),
}


@pytest.mark.parametrize(("history", "booking", "typed", "said"), WARNED.values(), ids=WARNED)
def test_what_may_be_new_is_written_and_the_lot_is_said(
    tmp_path: Path, history: list[str], booking: str, typed: list[str], said: str
) -> None:
    assert _write(_ledger(tmp_path, *history, booking=booking), *typed) == [said]


@pytest.mark.parametrize(
    ("history", "typed"),
    [
        pytest.param([ALL], [f"{MUGS} @ 4.00 GBP", "Assets:Bank -8.00 GBP"], id="a-purchase-at-a-price"),
        pytest.param([ALL], [f"{MUGS} {{}}", "Assets:Bank -8.00 GBP"], id="a-purchase-at-what-was-paid"),
        pytest.param([ALL], [f"{MUGS} @ 4.00 GBP", "Expenses:COGS -1.00 GBP", "Assets:Bank -7.00 GBP"], id="a-rebate"),
        pytest.param([ALL], [f"{MUGS} {{}}", "Expenses:Any 2.00 GBP", "Assets:Bank -9.00 GBP"], id="with-its-freight"),
        pytest.param([ALL], [MUGS, "Liabilities:Payable"], id="borrowed"),
        pytest.param(
            [ALL],
            [f"{MUGS} @ 4.00 GBP", "Income:Fees 5.00 GBP", "Assets:Bank -13.00 GBP"],
            id="beside-another-income-given-back",
        ),
        pytest.param([SHARES], [f"{MUGS} @ 5.00 GBP", "Assets:Bank -10.00 GBP"], id="shares-bought-back"),
        pytest.param([SHARES], [f"{MUGS} @ 5.00 GBP", "Income:Fees -10.00 GBP"], id="a-dividend-reinvested"),
        pytest.param([SHARES], [f"{MUGS} {{}}", "Income:Fees -10.00 GBP"], id="a-dividend-at-what-it-was"),
        pytest.param([BROKEN], [f"{MUGS} @ 4.00 GBP", "Assets:Bank -8.00 GBP", BLANK], id="nobody-lost-these"),
        pytest.param([BROKEN], ["Assets:Stock 12 MUG", "Expenses:Any"], id="more-than-were-lost"),
        pytest.param(
            [WITH_NO_COST, ALL],
            ["Assets:Stock 12 MUG @ 10.00 GBP", BLANK, *_refund("120.00")],
            id="more-than-went-at-a-cost",
        ),
        pytest.param([ALL], [f"{MUGS} {OLD}", BLANK, *_refund("20.00")], id="the-right-form"),
        pytest.param(
            [ALL],
            [f"{MUGS} {{2023-10-10}}", "Expenses:COGS -7.00 GBP", *_refund("20.00")],
            id="its-date-and-its-cost",
        ),
        pytest.param(
            [SAMPLES, TINS], ["Assets:Stock 2 TIN {2023-10-11}", *_refund("6.00")], id="samples-that-cost-nothing"
        ),
        pytest.param([ALL], ["Assets:Shed 2 MUG @ 10.00 GBP", BLANK, *_refund("20.00")], id="where-none-ever-were"),
        pytest.param([], ["Assets:Stock 2 CUP {}", "Expenses:COGS -7.00 GBP", *_refund("20.00")], id="the-first-ones"),
        pytest.param(
            [IN_DOLLARS.replace("2023-10-11", "2024-02-11")],
            ["Assets:Stock 2 CUP {}", "Expenses:COGS -7.00 GBP", *_refund("20.00")],
            id="before-the-first-lot",
        ),
        pytest.param(
            [BORROWED],
            ["Assets:Short 2 MUG {} @ 6 GBP", "Assets:Bank -12.00 GBP", "Income:Fees 2.00 GBP"],
            id="what-was-sold-short",
        ),
        pytest.param([ALL], [f"{MUGS} {{3.50}}", "Expenses:COGS -7.00 GBP", *_refund("20.00")], id="at-a-typed-cost"),
        pytest.param(
            [PLATES],
            [
                "Assets:Stock 1 PLATE @ 3.00 GBP",
                f"Assets:Stock -2 MUG {OLD}",
                "Expenses:COGS 7.00 GBP",
                "Assets:Bank 17.00 GBP",
                "Income:Sales -20.00 GBP",
            ],
            id="taken-in-part-payment",
        ),
    ],
)
def test_what_is_no_return_is_written_with_no_word(tmp_path: Path, history: list[str], typed: list[str]) -> None:
    assert _write(_ledger(tmp_path, *history), *typed) == []


def test_an_older_entry_with_no_cost_is_left_alone(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, ALL)
    at = ledger.read_text().count("\n") + 2
    old = _posted("2024-01-05", '"back"', f"{MUGS} @ 10.00 GBP", BLANK, *_refund("20.00"))
    ledger.write_text(ledger.read_text() + old)
    assert _write(ledger, "Expenses:Any 3.00 GBP", "Assets:Bank -3.00 GBP") == []
    changed = _bea(
        tmp_path, "--file", str(ledger), "update", "transaction", "--id", f"{ledger}:{at}", "--flag", "!", "--apply"
    )
    assert (changed.returncode, changed.stderr) == (0, "")


# What other goods go out for.


@pytest.mark.parametrize("plate", ["Assets:Stock 1 PLATE", "Assets:Stock 1 PLATE @ 2 MUG"])
def test_no_purchase_costs_goods_that_have_a_cost_themselves(tmp_path: Path, plate: str) -> None:
    mugs = f"Assets:Stock -2 MUG {OLD}" if "@" in plate else "Assets:Stock -2 MUG"
    refusal = _refused(_ledger(tmp_path), plate, mugs, BLANK, "Assets:Bank 8.00 GBP", "Income:Sales -8.00 GBP")
    assert "For a purchase, record the cost per unit: 'Assets:Stock 1 PLATE {COST GBP}'." in refusal
    assert "{2 MUG}" not in refusal


@pytest.mark.parametrize(
    ("history", "paid"),
    [([ALL], "Assets:Stock -2 MUG"), ([], "Assets:Bank -8.00 GBP")],
    ids=["by-an-account-that-sold-them-all", "by-nobody"],
)
def test_nor_where_the_goods_are_not_there_to_pay_with(tmp_path: Path, history: list[str], paid: str) -> None:
    refusal = _refused(_ledger(tmp_path, *history), "Assets:Stock 1 PLATE @ 2 MUG", paid)
    assert "'Assets:Stock 1 PLATE {COST GBP}'" in refusal and "{2 MUG}" not in refusal


@pytest.mark.parametrize("paid", ["Liabilities:Payable", "Assets:Bank -8.00 GBP"])
def test_what_has_no_cost_itself_is_still_the_cost_of_a_purchase(tmp_path: Path, paid: str) -> None:
    refusal = _refused(_ledger(tmp_path), f"{MUGS} @ 5 POINT", paid)
    assert "'Assets:Stock 2 MUG {5 POINT}'" in refusal and "COST" not in refusal


def test_a_short_costs_what_it_sells_for_in_a_currency_that_has_lots_too(tmp_path: Path) -> None:
    dollars = _posted("2023-10-14", '"dollars"', "Assets:Shed  50 USD {0.80 GBP}", "Assets:Bank")
    sale = ["Assets:Shed -2 MUG {}", BLANK, "Assets:Bank 20 USD", "Income:Sales -20 USD"]
    assert "state its cost: 'Assets:Shed -2 MUG {10 USD}'." in _refused(_ledger(tmp_path, dollars), *sale)


def test_coins_that_an_account_has_with_no_cost_are_the_cost_of_a_purchase(tmp_path: Path) -> None:
    coins = _posted("2023-10-13", '"earned"', "Assets:Shed  1 BTC", "Income:Fees") + _posted(
        "2023-10-14", '"bought"', "Assets:Shed  2 BTC {100 GBP}", "Assets:Bank"
    )
    refusal = _refused(_ledger(tmp_path, coins), "Assets:Stock 1 PLATE @ 0.05 BTC", "Assets:Shed -0.05 BTC")
    assert refusal.endswith("For a purchase, record the cost per unit: 'Assets:Stock 1 PLATE {0.05 BTC}'.")


def test_no_short_costs_the_goods_that_come_in(tmp_path: Path) -> None:
    refusal = _refused(_ledger(tmp_path), "Assets:Shed -2 MUG {}", "Assets:Stock 1 PLATE", BLANK)
    assert f"MUG is held at a cost in GBP in Assets:Stock: 10 MUG {OLD}." in refusal
    assert "state its cost: 'Assets:Shed -2 MUG {COST GBP}'." in refusal


# Files of several rows.

SALE = _row("2024-01-02", "Assets:Stock -10 MUG {}", BLANK, "Assets:Bank 100.00 GBP", "Income:Sales -100.00 GBP")
AT_A_PRICE = _row("2024-01-02", "Assets:Stock -10 MUG @ 10.00 GBP", "Assets:Bank 100.00 GBP", "Income:Sales")
BACK = _row("2024-01-05", f"{MUGS} {{}}", *_refund("20.00"))
AGAIN = _row("2024-01-08", "Assets:Stock -2 MUG {}", BLANK, "Assets:Bank 20.00 GBP", "Income:Sales -20.00 GBP")
ZERO = FILLED % "0 GBP, 2024-01-05"


def test_a_row_brings_back_the_last_ones_that_a_row_before_it_sells(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    assert _told_rows(ledger, SALE, BACK, AGAIN) == [
        f"Row 2, postings.0: '{MUGS} {{}}' {ZERO}{_lot('"x"', '2024-01-02')}{BLANKED}"
    ]
    right = _row("2024-01-05", f"{MUGS} {OLD}", BLANK, *_refund("20.00"))
    adding.answer(ledger, "transactions", {"rows": [SALE, right, AGAIN], "partial": False})
    assert ("Assets:Stock", "MUG") not in {lot[:2] for lot in _books(ledger)[0]}


@pytest.mark.parametrize("back", [BACK, _row("2024-01-05", f"{MUGS} {{}}", BLANK, *_refund("20.00"))])
def test_a_row_brings_back_what_a_row_that_was_left_out_sells(tmp_path: Path, back: dict[str, object]) -> None:
    _, told = _told_rows(_ledger(tmp_path), AT_A_PRICE, back, partial=True)
    assert f"{UNITS}'{MUGS} {OLD}' for those that row 1 takes" in told


@pytest.mark.parametrize("price", ["", " @ 10.00 GBP"])
def test_a_sale_that_names_no_lot_and_what_comes_back_of_it_are_told_at_once(tmp_path: Path, price: str) -> None:
    sale = _row("2024-01-02", f"Assets:Stock -10 MUG{price}", BLANK, "Assets:Bank 100 GBP", "Income:Sales -100 GBP")
    back = _row("2024-01-05", MUGS, "Expenses:COGS -2 MUG", *_refund("20.00"))
    first, second = _told_rows(_ledger(tmp_path), sale, back)
    assert first.startswith("Row 1, postings.0: 'Assets:Stock -10 MUG")
    assert f"{UNITS}'{MUGS} {OLD}' for those that row 1 takes" in second


def test_a_row_brings_back_what_a_sale_with_an_error_takes(tmp_path: Path) -> None:
    sale = _row("2024-01-02", "Assets:Stock -10 MUG", "Assets:Bank 100.00 GBP", "Income:Sales -100.00 GBP")
    told = " ".join(_told_rows(_ledger(tmp_path, booking="NONE"), sale, BACK))
    assert f"Row 2, postings.0: '{MUGS} {{}}' {ZERO}{UNITS}'{MUGS} {OLD}' for those that row 1 takes" in told


def test_no_later_row_is_told_a_lot_that_a_refused_return_opened(tmp_path: Path) -> None:
    both = [f"{MUGS} {{2023-10-10}}", "Expenses:COGS -2 MUG", *_refund("20.00")]
    sale = _row("2024-01-08", "Assets:Stock -8 MUG", BLANK, "Assets:Bank 80.00 GBP", "Income:Sales -80.00 GBP")
    for legs in (both, [f"{MUGS} {{2023-10-10}}", *_refund("20.00")]):
        told = " ".join(_told_rows(_ledger(tmp_path, FOUR), _row("2024-01-05", *legs), sale, partial=True))
        assert f"'{MUGS} {OLD}'" in told and re.search(rf"'Assets:Stock -8 MUG ({re.escape(OLD)}|{{}})'", told)
        assert "MUG {0 GBP" not in told and "This allows for the 2 MUG that row 1 brings in first." in told


def test_a_row_is_not_told_what_a_later_row_of_its_day_sells(tmp_path: Path) -> None:
    back = _row("2024-01-05", "Assets:Stock 5 MUG {}", *_refund("50.00"))
    sale = _row("2024-01-05", f"Assets:Stock -6 MUG {OLD}", BLANK, "Assets:Bank 60 GBP", "Income:Sales -60 GBP")
    told = " ".join(_told_rows(_ledger(tmp_path, FOUR), back, sale))
    assert "By 2024-01-05, 4 of the MUG sold" in told


def test_a_row_that_sells_what_a_refused_return_brings_is_not_told_to_open_a_short(tmp_path: Path) -> None:
    priced = _row("2024-01-05", f"{MUGS} @ 10.00 GBP", BLANK, *_refund("20.00"))
    _, sale, next_one = _told_rows(_ledger(tmp_path, ALL), priced, AGAIN, AGAIN, partial=True)
    assert sale.endswith('so "-2 MUG {}" has no lot to sell. It waits for the 2 MUG that row 1 brings in.')
    assert "has no lot to sell" in next_one and "waits for" not in next_one


def test_a_row_that_sells_what_a_refused_transfer_brings_may_sell_it_where_it_was(tmp_path: Path) -> None:
    moved = _row("2024-01-05", "Assets:Stock -2 MUG", "Assets:Shed 2 MUG")
    sale = _row("2024-01-08", "Assets:Shed -2 MUG {}", BLANK, "Assets:Bank 20.00 GBP", "Income:Sales -20.00 GBP")
    _, told = _told_rows(_ledger(tmp_path), moved, sale, partial=True)
    assert "To sell from Assets:Stock, name it in the leg." in told and "waits for" not in told


def test_a_later_row_counts_what_a_return_with_the_bank_left_blank_brings_in(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, ALL)
    ledger.write_text(ledger.read_text().replace("open Expenses:COGS", "open Expenses:COGS GBP"))
    back = _row("2024-01-05", MUGS, "Assets:Bank", "Income:Sales 20.00 GBP")
    sale = _row("2024-01-08", "Assets:Stock -2 MUG", BLANK, "Assets:Bank 20.00 GBP", "Income:Sales -20.00 GBP")
    _, told = _told_rows(ledger, back, sale, partial=True)
    assert told.endswith("This allows for the 2 MUG that row 1 brings in first.")


def test_a_later_row_counts_a_written_return_as_it_is_booked(tmp_path: Path) -> None:
    dated = _row("2024-01-05", f"{MUGS} {{}}", "Expenses:COGS -7.00 GBP", *_refund("20.00"))
    sale = _row("2024-01-08", "Assets:Stock -7 MUG {}", BLANK, "Assets:Bank 70.00 GBP", "Income:Sales -70.00 GBP")
    told = " ".join(_told_rows(_ledger(tmp_path, FOUR), dated, sale))
    assert f"'Assets:Stock -6 MUG {OLD}', 'Assets:Stock -1 MUG {{3.50 GBP, 2024-01-05}}' and" in told
    assert "This allows for" not in told


def test_a_written_row_is_warned_by_its_number(tmp_path: Path) -> None:
    dated = _row("2024-01-05", f"{MUGS} {{}}", "Expenses:COGS -7.00 GBP", *_refund("20.00"))
    answer = adding.answer(_ledger(tmp_path), "transactions", {"rows": [SALE, dated, AGAIN], "partial": False})
    said = f"'{MUGS} {{}}' opens a new lot, {{3.50 GBP, 2024-01-05}}{IF_NEW}{_lot('"x"', '2024-01-02')}."
    assert f"Row 2: {said}" in json.dumps(answer, ensure_ascii=False).replace('\\"', '"')


def test_an_entry_that_sells_more_than_it_takes_back_is_told_its_own_lot(tmp_path: Path) -> None:
    sale = [f"Assets:Stock -10 MUG {OLD}", BLANK, "Assets:Bank 80 GBP", "Income:Sales -100 GBP", "Income:Fees 20 GBP"]
    told = _refused(_ledger(tmp_path), f"{MUGS} @ 10 GBP", *sale)
    assert f"{UNITS}'{MUGS} {OLD}' for those that" in told and "still out" not in told


# Every way in.


def test_the_command_refuses_it_and_the_next_sale_writes_once_it_is_followed(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, ALL)
    add = ["add", "transaction", "back", "--date", "2024-01-05"]
    legs = [part for leg in (BLANK, *_refund("20.00")) for part in ("-p", leg)]
    sale = ["-p", "Assets:Stock -2 MUG {}", "-p", BLANK, "-p", "Assets:Bank 20 GBP", "-p", "Income:Sales -20 GBP"]

    for flags in ([], ["--allow-errors"]):
        priced = _bea(tmp_path, "--file", str(ledger), *add, "-p", f"{MUGS} @ 10.00 GBP", *legs, *flags)
        assert priced.returncode == 2
        assert " ".join(priced.stderr.split()).endswith(f"{PRICED}{LAST}. Nothing was written.")
    told = _bea(tmp_path, "--file", str(ledger), "--json", *add, "-p", f"{MUGS} @ 10.00 GBP", *legs)
    assert (told.returncode, LAST in json.loads(told.stdout or told.stderr)["error"]["message"]) == (2, True)

    assert _bea(tmp_path, "--file", str(ledger), *add, "-p", f"{MUGS} {OLD}", *legs).returncode == 0
    sold = _bea(tmp_path, "--file", str(ledger), "add", "transaction", "2 mugs", "--date", "2024-02-05", *sale)
    assert (sold.returncode, sold.stderr) == (0, "")
    assert _bea(tmp_path, "--file", str(ledger), "check").returncode == 0


def test_an_import_is_refused_or_warned_the_same(tmp_path: Path) -> None:
    (tmp_path / "till.txt").write_text("refund\n")
    for name, till, said in (
        ("till_importer_780a", IMPORTER.replace('"-7.00"', '"-20.00"'), f"{PRICED}{LAST}{BLANKED}"),
        ("till_importer_780b", IMPORTER.replace('"-20.00", "GBP"', '"-33.00", "GBP"'), LAST),
    ):
        ledger = _ledger(tmp_path, ALL)
        (tmp_path / f"{name}.py").write_text(till)
        (tmp_path / "import_config.py").write_text(f"from {name} import Till\n\nCONFIG = [Till()]\n")
        answer = _bea(tmp_path, "--file", str(ledger), "import", "till.txt", "--config", "import_config.py")
        assert said in " ".join((answer.stdout + answer.stderr).split())
