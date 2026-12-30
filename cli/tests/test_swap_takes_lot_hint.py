"""A customer's swap is told the lot of the goods that leave, and never to add income that nobody earned (w1/778).

A plate came back, two mugs went out and the customer paid 8.00 GBP. The plate was counted as money received, so the
advice was to add `Income:Sales -4.00 GBP`: 12.00 GBP of income where 8.00 was earned, and a cost of goods of 7.00 where
it is 3.00. With the cost typed right, only the form for a sale of shares was printed.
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

HISTORY = """option "operating_currency" "GBP"
2023-01-01 open Assets:Stock{booking}
2023-01-01 open Assets:Bank GBP
2023-01-01 open Income:Sales GBP
2023-01-01 open Income:Gains GBP
2023-01-01 open Expenses:COGS GBP
2023-01-01 open Expenses:Any GBP

2023-10-10 * "Potter"
  Assets:Stock  20 MUG {{3.50 GBP}}
  Assets:Stock  30 PLATE {{4.00 GBP}}
  Assets:Stock  30 TRAY {{2.00 GBP}}
  Assets:Bank

2023-11-20 * "plates"
  Assets:Stock  -10 PLATE {{4.00 GBP, 2023-10-10}}
  Expenses:COGS
  Assets:Bank  90.00 GBP
  Income:Sales  -90.00 GBP
"""
LATER = '\n2023-11-25 * "Potter"\n  Assets:Stock  5 MUG {3.80 GBP}\n  Assets:Bank\n'

PLATE, NEW_PLATE = "Assets:Stock 1 PLATE {4.00 GBP, 2023-10-10}", "Assets:Stock 1 PLATE {4.00 GBP}"
PLATES, TRAY = "Assets:Stock 2 PLATE {4.00 GBP, 2023-10-10}", "Assets:Stock 1 TRAY {2.00 GBP, 2023-10-10}"
STOCK = ["Assets:Stock 20 PLATE {5.00 GBP}", "Assets:Bank -100.00 GBP"]
MUGS, MUG, COGS = "Assets:Stock -2 MUG", "Assets:Stock -1 MUG", "Expenses:COGS"
PAID, SOLD = "Assets:Bank 8.00 GBP", "Income:Sales -8.00 GBP"
REFUND, UNSOLD = "Assets:Bank -2.00 GBP", "Income:Sales 2.00 GBP"
DELIVERED = ["Expenses:Any 2.50 GBP", "Assets:Bank -2.50 GBP"]
LESS = ", less the cost of what comes in"
INCOME, ASSET = "an income account such as", "an asset account such as"


def _goods(*others: str, out: str = MUGS, cost: str = "", less: str = LESS) -> str:
    """The form that leaves the cost to Beancount, with the postings that it adds."""
    told = [f"'{out} {{}}'", *others]
    return (
        f"For goods sold, written off or given away, the expense is what they cost{less}{cost and f', {cost} GBP'}: "
        f"{', '.join(told)} and 'Expenses:COGS' with no amount."
    )


def _keep(said: str, *others: str, out: str = MUGS, less: str = LESS) -> str:
    """The form that keeps what is typed."""
    units = out.partition("-")[2]
    told = " and ".join([f"'{out} {{}}'", *others])
    return f"{said} GBP is what {units} cost{less}, so name the lot and leave the rest as it is: {told}."


#: What is typed, what it is told, and the money, the income and the cost of goods that it is to book.
ANSWERS: dict[str, tuple[list[str], str, tuple[str, str, str]]] = {
    "the-cost-left-blank": ([PLATE, MUGS, COGS, PAID, SOLD], _goods(), ("8.00", "-8.00", "3.00")),
    "a-plate-with-no-date": ([NEW_PLATE, MUGS, COGS, PAID, SOLD], _goods(), ("8.00", "-8.00", "3.00")),
    "the-cost-typed": ([PLATE, MUGS, f"{COGS} 3.00 GBP", PAID, SOLD], _keep("3.00"), ("8.00", "-8.00", "3.00")),
    "another-cost": (
        [PLATE, MUGS, f"{COGS} 5.00 GBP", PAID, SOLD],
        _goods(cost="3.00"),
        ("8.00", "-8.00", "3.00"),
    ),
    "another-cost-and-a-plate-with-no-date": (
        [NEW_PLATE, MUGS, f"{COGS} 5.00 GBP", PAID, SOLD],
        _goods(cost="3.00"),
        ("8.00", "-8.00", "3.00"),
    ),
    "a-cost-below-zero": (
        [PLATE, MUGS, f"{COGS} -5.00 GBP", PAID, SOLD],
        _goods(cost="3.00"),
        ("8.00", "-8.00", "3.00"),
    ),
    "all-that-the-mugs-cost": (
        [PLATE, MUGS, f"{COGS} 7.00 GBP", PAID, SOLD],
        _goods(cost="3.00"),
        ("8.00", "-8.00", "3.00"),
    ),
    "the-cost-of-each-article": (
        [PLATE, MUGS, f"{COGS} 7.00 GBP", f"{COGS} -4.00 GBP", PAID, SOLD],
        _keep("7.00", less=""),
        ("8.00", "-8.00", "3.00"),
    ),
    "two-articles-back": ([PLATE, TRAY, MUGS, COGS, PAID, SOLD], _goods(), ("8.00", "-8.00", "1.00")),
    "no-charge": ([PLATE, MUGS, COGS], _goods(), ("0", "0", "3.00")),
    "no-charge-and-the-cost-typed": ([PLATE, MUGS, f"{COGS} 3.00 GBP"], _keep("3.00"), ("0", "0", "3.00")),
    "no-charge-and-another-cost": ([PLATE, MUGS, f"{COGS} 2.00 GBP"], _goods(cost="3.00"), ("0", "0", "3.00")),
    "a-supplier-pays-the-difference": ([NEW_PLATE, MUGS, "Assets:Bank 3.00 GBP", COGS], _goods(), ("3.00", "0", "0")),
    "a-supplier-pays-the-difference-less-a-fee": (
        [NEW_PLATE, MUGS, "Assets:Bank 2.50 GBP", "Expenses:Any 0.50 GBP"],
        _keep("7.00", less=" and the other postings add up to"),
        ("2.50", "0", "0"),
    ),
    # What comes back cost more than what leaves.
    "dearer-goods-back": ([PLATES, MUGS, COGS, PAID, SOLD], _goods(), ("8.00", "-8.00", "-1.00")),
    "dearer-goods-back-and-the-cost-typed": (
        [PLATES, MUGS, f"{COGS} -1.00 GBP", PAID, SOLD],
        _keep("-1.00"),
        ("8.00", "-8.00", "-1.00"),
    ),
    "dearer-goods-back-another-cost-and-a-delivery": (
        [PLATES, MUGS, f"{COGS} -2.00 GBP", PAID, SOLD, *DELIVERED],
        _goods(cost="-1.00"),
        ("5.50", "-8.00", "-1.00"),
    ),
    # A side that is missing is what was paid, not that less the plate.
    "no-income": (
        [PLATE, MUGS, COGS, PAID],
        _goods(f"{INCOME} 'Income:Sales -8.00 GBP'"),
        ("8.00", "-8.00", "3.00"),
    ),
    "no-income-and-the-cost-typed": (
        [PLATE, MUGS, f"{COGS} 3.00 GBP", PAID],
        _keep("3.00", f"{INCOME} 'Income:Sales -8.00 GBP'"),
        ("8.00", "-8.00", "3.00"),
    ),
    "no-income-and-all-that-the-mugs-cost": (
        [NEW_PLATE, MUGS, f"{COGS} 7.00 GBP", PAID],
        _goods(f"{INCOME} 'Income:Sales -8.00 GBP'", cost="3.00"),
        ("8.00", "-8.00", "3.00"),
    ),
    "a-part-of-the-income": (
        [PLATE, MUGS, COGS, "Assets:Bank 10.00 GBP", SOLD],
        _goods(f"{INCOME} 'Income:Sales -2.00 GBP'"),
        ("10.00", "-10.00", "3.00"),
    ),
    "no-money": (
        [PLATE, MUGS, COGS, SOLD],
        _goods(f"{ASSET} 'Assets:Bank 8.00 GBP'"),
        ("8.00", "-8.00", "3.00"),
    ),
    "income-left-blank": (
        [PLATE, MUGS, f"{COGS} 3.00 GBP", PAID, "Income:Sales"],
        _keep("3.00"),
        ("8.00", "-8.00", "3.00"),
    ),
    # The customer gets money back.
    "a-refund": ([NEW_PLATE, MUG, COGS, REFUND, UNSOLD], _goods(out=MUG), ("-2.00", "2.00", "-0.50")),
    "a-refund-and-the-cost-typed": (
        [PLATE, MUG, f"{COGS} -0.50 GBP", REFUND, UNSOLD],
        _keep("-0.50", out=MUG),
        ("-2.00", "2.00", "-0.50"),
    ),
    "a-refund-and-no-income": (
        [PLATE, MUG, COGS, REFUND],
        _goods(f"{INCOME} 'Income:Sales 2.00 GBP'", out=MUG),
        ("-2.00", "2.00", "-0.50"),
    ),
    "a-refund-no-income-and-all-that-the-mug-cost": (
        [PLATE, MUG, f"{COGS} 3.50 GBP", REFUND],
        _goods(f"{INCOME} 'Income:Sales 2.00 GBP'", out=MUG, cost="-0.50"),
        ("-2.00", "2.00", "-0.50"),
    ),
    "a-refund-and-no-money": (
        [PLATE, MUG, f"{COGS} 3.50 GBP", f"{COGS} -4.00 GBP", UNSOLD],
        _keep("3.50", f"{ASSET} 'Assets:Bank -2.00 GBP'", out=MUG, less=""),
        ("-2.00", "2.00", "-0.50"),
    ),
    "a-refund-no-income-and-the-cost-typed": (
        [NEW_PLATE, MUG, f"{COGS} -0.50 GBP", REFUND],
        _keep("-0.50", f"{INCOME} 'Income:Sales 2.00 GBP'", out=MUG),
        ("-2.00", "2.00", "-0.50"),
    ),
    "a-refund-of-more-than-the-plate-cost": (
        [NEW_PLATE, MUG, f"{COGS} -0.50 GBP", "Assets:Bank -5.00 GBP"],
        _keep("-0.50", f"{INCOME} 'Income:Sales 5.00 GBP'", out=MUG),
        ("-5.00", "5.00", "-0.50"),
    ),
    # Something else beside it.
    "a-delivery": ([NEW_PLATE, MUGS, COGS, PAID, SOLD, *DELIVERED], _goods(), ("5.50", "-8.00", "3.00")),
    "a-delivery-and-all-that-the-mugs-cost": (
        [NEW_PLATE, MUGS, f"{COGS} 7.00 GBP", PAID, SOLD, *DELIVERED],
        _goods(cost="3.00"),
        ("5.50", "-8.00", "3.00"),
    ),
    "a-delivery-and-no-income": (
        [PLATE, MUGS, COGS, PAID, *DELIVERED],
        _goods(f"{INCOME} 'Income:Sales -8.00 GBP'"),
        ("5.50", "-8.00", "3.00"),
    ),
    "goods-taken-in-payment": (
        ["Assets:Stock 1 PLATE {8.00 GBP}", MUGS, COGS, SOLD],
        _goods(less=""),
        ("0", "-8.00", "7.00"),
    ),
    "goods-taken-in-payment-and-another-cost": (
        ["Assets:Stock 1 PLATE {8.00 GBP}", MUGS, f"{COGS} 5.00 GBP", SOLD],
        _goods(less="", cost="7.00"),
        ("0", "-8.00", "7.00"),
    ),
    # A market day: the plates are new stock, bought for cash.
    "stock-bought": ([*STOCK, MUGS, COGS, PAID, SOLD], _goods(less=""), ("-92.00", "-8.00", "7.00")),
    "stock-bought-from-the-takings": (
        [STOCK[0], MUGS, COGS, "Assets:Bank -92.00 GBP", SOLD],
        _goods(less=""),
        ("-92.00", "-8.00", "7.00"),
    ),
    "stock-bought-from-the-takings-and-a-plate-back": (
        [STOCK[0], PLATE, MUGS, COGS, "Assets:Bank -92.00 GBP", SOLD],
        _goods(),
        ("-92.00", "-8.00", "3.00"),
    ),
    "stock-bought-and-the-cost-typed": (
        [*STOCK, MUGS, f"{COGS} 7.00 GBP", PAID, SOLD],
        _keep("7.00", less=""),
        ("-92.00", "-8.00", "7.00"),
    ),
    "stock-bought-and-no-income": (
        [*STOCK, MUGS, COGS, PAID],
        _goods(f"{INCOME} 'Income:Sales -8.00 GBP'", less=""),
        ("-92.00", "-8.00", "7.00"),
    ),
    "stock-bought-and-a-lot-named": (
        [*STOCK, MUGS, "Assets:Stock -1 TRAY {2.00 GBP}", f"{COGS} 9.00 GBP", PAID, SOLD],
        "9.00 GBP is what 2 MUG cost, less the cost of what comes in, so name the lot and leave the rest as it is: "
        "'Assets:Stock -2 MUG {}'.",
        ("-92.00", "-8.00", "9.00"),
    ),
}


def _ledger(folder: Path, *more: str, booking: str = "") -> Path:
    (folder / ".git").mkdir(exist_ok=True)
    ledger = folder / "main.bean"
    ledger.write_text(HISTORY.format(booking=f' "{booking}"' if booking else "") + "".join(more))
    return ledger


def _write(ledger: Path, *legs: str) -> None:
    appending.answer(ledger, '2023-12-01 * "swap"\n' + "".join(f"  {leg}\n" for leg in legs))


def _refused(ledger: Path, *legs: str) -> str:
    before = ledger.read_text()
    with pytest.raises(protocol.EngineError) as refused:
        _write(ledger, *legs)
    assert ledger.read_text() == before
    return " ".join([str(refused.value), *(getattr(refused.value, "details", None) or [])])


def _posts(leg: str) -> tuple[str, ...]:
    """What a posting that a form prints takes the place of: that of the same goods the same way, or of the expense."""
    account, *rest = leg.split()
    return (account, rest[1], str(rest[0].startswith("-"))) if account == "Assets:Stock" else (account,)


def _as_told(form: str, typed: list[str]) -> list[str]:
    """The entry with the postings that a `form` prints, in place of its own or beside them."""
    printed = re.findall(r"'((?:Assets|Expenses|Income):[^']+)'", form)
    replaced = {_posts(leg) for leg in printed if leg.startswith(("Assets:Stock", COGS))}
    return [*(leg for leg in typed if _posts(leg) not in replaced), *printed]


def _booked(ledger: Path) -> tuple[Decimal, Decimal, Decimal]:
    """The money, the income and the cost of goods of the last entry, read by Beancount alone and with no error. All of
    its goods have a cost and none a price, and no lot is short."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert errors == []
    transactions = [entry for entry in entries if isinstance(entry, Transaction)]
    held: dict[Any, Decimal] = {}
    for leg in (leg for entry in transactions for leg in entry.postings if leg.account == "Assets:Stock"):
        assert leg.cost is not None and leg.price is None
        held[leg.units.currency, leg.cost] = held.get((leg.units.currency, leg.cost), Decimal(0)) + leg.units.number
    assert min(held.values()) >= 0
    last = transactions[-1].postings
    assert not any(leg.account == "Income:Gains" for leg in last)
    money, income, cost = (
        sum((leg.units.number for leg in last if leg.account == account), Decimal(0))
        for account in ("Assets:Bank", "Income:Sales", COGS)
    )
    return money, income, cost


@pytest.mark.parametrize(("typed", "told", "books"), ANSWERS.values(), ids=ANSWERS)
def test_a_swap_is_told_only_what_is_missing_and_following_it_books_it(
    tmp_path: Path, typed: list[str], told: str, books: tuple[str, str, str]
) -> None:
    ledger = _ledger(tmp_path)

    refusal = _refused(ledger, *typed)

    assert told in refusal and "@ -" not in refusal
    assert re.findall(r"such as '((?!Income:Gains)[^']+)'", refusal) == re.findall(r"such as '([^']+)'", told)
    _write(ledger, *_as_told(told, typed))
    assert _booked(ledger) == tuple(map(Decimal, books))


@pytest.mark.parametrize("booking", ["STRICT_WITH_SIZE", "FIFO", "LIFO", "HIFO", "NONE"])
def test_under_each_booking_method_following_it_books_it(tmp_path: Path, booking: str) -> None:
    ledger = _ledger(tmp_path, LATER, booking=booking)
    typed = [PLATE, MUGS, "Assets:Stock -1 TRAY", COGS, PAID, SOLD]

    refusal = _refused(ledger, *typed)

    form = refusal[refusal.index("For goods sold") : refusal.index("For a fee or a purchase")]
    _write(ledger, *_as_told(form, typed))
    dearer = booking in ("LIFO", "HIFO")
    assert _booked(ledger) == (Decimal("8.00"), Decimal("-8.00"), Decimal("5.60" if dearer else "5.00"))


@pytest.mark.parametrize("other", ["Income:Sales", "Assets:Bank"])
def test_where_another_posting_is_blank_the_cost_is_given_as_an_amount(tmp_path: Path, other: str) -> None:
    """Two postings with no amount would be refused."""
    ledger = _ledger(tmp_path)
    stated = PAID if other == "Income:Sales" else SOLD
    refusal = _refused(ledger, PLATE, MUGS, f"{COGS} 7.00 GBP", stated, other)
    assert refusal.endswith(f"cost{LESS}, 3.00 GBP: '{MUGS} {{}}' and 'Expenses:COGS 3.00 GBP'.")
    _write(ledger, PLATE, f"{MUGS} {{}}", f"{COGS} 3.00 GBP", stated, other)
    assert _booked(ledger) == (Decimal("8.00"), Decimal("-8.00"), Decimal("3.00"))


@pytest.mark.parametrize(
    "typed",
    [[NEW_PLATE, MUG, COGS, REFUND], [STOCK[0], MUGS, COGS, "Assets:Bank -92.00 GBP"]],
    ids=["a-refund", "stock-bought-from-the-takings"],
)
def test_no_income_is_guessed_where_the_money_may_have_paid_for_what_comes_in(tmp_path: Path, typed: list[str]) -> None:
    refusal = _refused(_ledger(tmp_path), *typed)
    assert "the expense is what they cost" in refusal and "Income:Sales" not in refusal


def test_a_plate_with_no_cost_and_for_no_charge_is_no_income(tmp_path: Path) -> None:
    """Income of `-1 PLATE` was asked for. It may have been made from the mugs too (w1/776), so its cost stays open."""
    refusal = _refused(_ledger(tmp_path), "Assets:Stock 1 PLATE", MUGS, COGS)
    assert f"cost{LESS}: '{MUGS} {{3.50 GBP, 2023-10-10}}' and 'Expenses:COGS' with no amount." in refusal
    assert "Income:Sales" not in refusal


def test_an_entry_with_nothing_coming_in_keeps_its_answer(tmp_path: Path) -> None:
    refusal = _refused(_ledger(tmp_path, LATER), "Assets:Stock -1 MUG {3.80 GBP}", f"{MUGS} {{}}", COGS)
    assert refusal.endswith(
        "For a sale of shares held at cost, reduce the lot and price it, with a gains leg to balance: 'Assets:Stock "
        "-2 MUG {3.50 GBP, 2023-10-10} @ PRICE GBP', 'Expenses:COGS PROCEEDS GBP' and an income account such as "
        "'Income:Gains' with no amount."
    )


def test_goods_that_an_expense_takes_at_their_cost_do_not_come_in(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    ledger.write_text(ledger.read_text().replace("Expenses:Any GBP", "Expenses:Any"))
    refusal = _refused(ledger, "Expenses:Any 1 PLATE {4.00 GBP, 2023-10-10}", MUGS, f"{COGS} 3.00 GBP")
    assert _keep("7.00", less="") in refusal


def test_an_expense_that_takes_any_currency_is_told_the_same(tmp_path: Path) -> None:
    """Beancount fills it with the mugs, and the entry is read as typed."""
    ledger = _ledger(tmp_path)
    ledger.write_text(ledger.read_text().replace("Expenses:COGS GBP", COGS))
    assert _goods() in _refused(ledger, PLATE, MUGS, COGS, PAID, SOLD)


def test_a_lot_that_strict_booking_cannot_choose_is_named(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, LATER)
    typed = [PLATE, f"{MUGS} {{}}", f"{COGS} 3.00 GBP", PAID, SOLD]
    refusal = _refused(ledger, *typed)
    told = _keep("3.00").replace("{}", "{3.50 GBP, 2023-10-10}")
    assert told in refusal
    _write(ledger, *_as_told(told, typed))
    assert _booked(ledger) == (Decimal("8.00"), Decimal("-8.00"), Decimal("3.00"))


def test_an_exchange_for_units_that_money_makes_up_keeps_its_answer(tmp_path: Path) -> None:
    """Only an expense with no amount has the cost of a sale. What the bank pays goes with a merger (w1/705)."""
    refusal = _refused(_ledger(tmp_path), "Assets:Stock 1 PLATE {9.00 GBP, 2023-10-10}", MUGS, "Assets:Bank")
    assert refusal.endswith(
        "For a ticker change or a share-for-share merger, name the lot on the old units: 'Assets:Stock -2 MUG {3.50 "
        "GBP, 2023-10-10}'. Keep the other postings, Assets:Bank with no amount among them."
    )


def test_the_form_for_units_at_their_value_holds_beside_what_comes_in(tmp_path: Path) -> None:
    """The mugs pay for the plate as well, so the expense is a fee and not all that they fetched."""
    ledger = _ledger(tmp_path)
    typed = [PLATE, MUGS, COGS, PAID, SOLD]
    value = _refused(ledger, *typed).partition(" For a fee or a purchase paid in MUG, at its value, ")[2]
    assert value.endswith(
        "with a gains leg to balance: 'Assets:Stock -2 MUG {} @ PRICE GBP', 'Expenses:COGS FEE GBP' and an income "
        "account such as 'Income:Gains' with no amount."
    )
    _write(ledger, *_as_told(value.replace("PRICE", "5.00").replace("FEE", "0.75"), typed))
    assert loader.load_file(str(ledger))[1] == []


#: Shares given up for others that they paid for, and a fee: a sale, whose expense is no cost of goods.
@pytest.mark.parametrize(
    ("beside", "price"),
    [
        (["Expenses:Any 0.50 GBP", "Assets:Bank -0.50 GBP"], "2.00"),
        (["Expenses:Any 0.50 GBP"], "2.25"),
        (["Expenses:Any 0.50 GBP", "Assets:Bank 6.00 GBP"], "5.25"),
        (["Expenses:Any 0.50 GBP", "Assets:Bank -0.50 GBP", "Income:Gains -1.00 GBP"], "2.00"),
        (["Expenses:Any 0.50 GBP", "Assets:Stock -1 MUG {3.50 GBP, 2023-10-10}"], "PRICE"),
        (["Expenses:Any 0.50 GBP", "Assets:Stock -1 MUG {3.50 GBP, 2023-10-10} @ 2.50 GBP"], "1.00"),
        (["Expenses:Any 0.50 GBP", "Income:Gains -0.50 GBP"], "2.25"),
    ],
    ids=[
        "paid-in-money",
        "taken-from-the-units",
        "taken-from-the-proceeds",
        "beside-another-gain",
        "a-lot-named",
        "a-lot-named-and-priced",
        "taken-from-the-gain",
    ],
)
def test_units_sold_for_others_that_are_new_keep_the_form_of_a_sale(
    tmp_path: Path, beside: list[str], price: str
) -> None:
    refusal = _refused(_ledger(tmp_path), NEW_PLATE, MUGS, *beside)
    lot = "{3.50 GBP, 2023-10-10}" if any("MUG" in posting for posting in beside) else "{}"
    assert (
        "For a sale of shares held at cost, reduce the lot and price it, with a gains leg to balance: 'Assets:Stock "
        f"-2 MUG {lot} @ {price} GBP' and an income account such as 'Income:Gains' with no amount."
    ) in refusal
    assert "the cost of what comes in" not in refusal


def test_goods_made_from_others_keep_their_answer_first(tmp_path: Path) -> None:
    refusal = _refused(_ledger(tmp_path), "Assets:Stock 1 SET {4.00 GBP}", MUGS, "Expenses:Any 3.00 GBP")
    said = (
        "The 2 MUG given up cost 7.00 GBP, as much as the other postings add up to. If nothing was sold, name the lot, "
        "with no price, and leave the rest as it is: 'Assets:Stock -2 MUG {}'."
    )
    assert refusal.endswith(f"{said} {_keep('3.00')}")


BACK = (
    "Units that come back take the cost and date of the lot they left: 'Assets:Stock 1 PLATE {4.00 GBP, 2023-10-10}' "
    'for those that "plates" took on 2023-11-20.'
)


@pytest.mark.parametrize(
    ("plate", "cost", "told"),
    [
        ("", "", _goods()),
        (" {}", "", _goods()),
        (" {2023-10-10}", "", _goods()),
        ("", " 3.00 GBP", _keep("3.00")),
        ("", " 7.00 GBP", _goods(cost="3.00")),
    ],
    ids=["bare", "empty-cost", "its-date", "bare-and-the-cost-typed", "bare-and-all-that-the-mugs-cost"],
)
def test_goods_back_with_no_cost_are_told_their_lot_and_both_forms_fit_together(
    tmp_path: Path, plate: str, cost: str, told: str
) -> None:
    ledger = _ledger(tmp_path)
    typed = [f"Assets:Stock 1 PLATE{plate}", MUGS, COGS + cost, PAID, SOLD]

    refusal = _refused(ledger, *typed)

    assert BACK in refusal and told in refusal
    _write(ledger, *_as_told(told, _as_told(BACK.partition(" for ")[0], typed)))
    assert _booked(ledger) == (Decimal("8.00"), Decimal("-8.00"), Decimal("3.00"))


def test_goods_back_that_nobody_took_leave_the_cost_open(tmp_path: Path) -> None:
    """The plate has its lot. No tray was sold, so what the swap cost is not known and no figure is given."""
    typed = ["Assets:Stock 1 PLATE", "Assets:Stock 1 TRAY", MUG, f"{COGS} 1.00 GBP", REFUND, UNSOLD]
    refusal = _refused(_ledger(tmp_path), *typed)
    assert BACK in refusal and "none of the TRAY sold from Assets:Stock are still out" in refusal
    assert "the expense is what they cost" not in refusal


def _row(*legs: str) -> dict[str, Any]:
    postings = [dict(zip(("account", "amount"), leg.split(" ", 1), strict=False)) for leg in legs]
    return {"date": "2023-12-01", "narration": "x", "postings": postings}


@pytest.mark.parametrize("partial", [False, True])
def test_rows_count_the_lots_that_a_swap_before_them_is_told(tmp_path: Path, partial: bool) -> None:
    """The first takes the last of the older mugs, and brings all of the plates back that were sold."""
    first = _row("Assets:Stock 10 PLATE {}", "Assets:Stock -20 MUG", COGS, PAID, SOLD)
    second = _row(PLATE, MUGS, COGS, PAID, SOLD)
    third = _row("Assets:Stock 1 PLATE {}", COGS, REFUND, UNSOLD)

    with pytest.raises(protocol.EngineError) as refused:
        adding.answer(_ledger(tmp_path, LATER), "transactions", {"rows": [first, second, third], "partial": partial})

    said = " ".join(refused.value.details)
    assert "'Assets:Stock 10 PLATE {4.00 GBP, 2023-10-10}' for those that \"plates\" took on 2023-11-20." in said
    assert f"cost{LESS}: 'Assets:Stock -20 MUG {{3.50 GBP, 2023-10-10}}' and 'Expenses:COGS' with no amount." in said
    assert f"cost{LESS}: 'Assets:Stock -2 MUG {{3.80 GBP, 2023-11-25}}' and 'Expenses:COGS' with no amount." in said
    assert "By 2023-12-01, none of the PLATE sold from Assets:Stock are still out, and this entry returns 1:" in said


def test_the_command_line_says_it_before_anything_is_written(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    add = ["add", "transaction", "swap", "--date", "2023-12-01"]
    legs = [part for leg in (PLATE, COGS, PAID, SOLD) for part in ("-p", leg)]

    refused = _bea(tmp_path, "--file", str(ledger), "--json", *add, "-p", MUGS, *legs)
    written = _bea(tmp_path, "--file", str(ledger), *add, "-p", f"{MUGS} {{}}", *legs)

    assert refused.returncode == 1
    (_, told) = json.loads(refused.stdout or refused.stderr)["error"]["details"]
    assert _goods() in told and "Income:Sales" not in told
    assert written.returncode == 0
    assert _booked(ledger) == (Decimal("8.00"), Decimal("-8.00"), Decimal("3.00"))


IMPORTER = """\
import datetime
from decimal import Decimal
from beancount.core import amount, data, position


def leg(account, number, currency, cost=None):
    return data.Posting(account, amount.Amount(Decimal(number), currency), cost, None, None, None)


class Till:
    name = "till"

    def identify(self, filepath):
        return filepath.endswith("till.txt")

    def account(self, filepath):
        return "Assets:Bank"

    def extract(self, filepath, existing):
        lot = position.Cost(Decimal("4.00"), "GBP", datetime.date(2023, 10, 10), None)
        legs = [leg("Assets:Stock", "1", "PLATE", lot), leg("Assets:Stock", "-2", "MUG")]
        legs += [leg("Expenses:COGS", "3.00", "GBP"), leg("Assets:Bank", "8.00", "GBP")]
        legs += [leg("Income:Sales", "-8.00", "GBP")]
        meta = data.new_metadata(filepath, 1)
        return [data.Transaction(meta, datetime.date(2023, 12, 1), "*", None, "swap", frozenset(), frozenset(), legs)]
"""


def test_an_import_is_told_the_same(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    (tmp_path / "till_importer_778.py").write_text(IMPORTER)
    (tmp_path / "till.txt").write_text("swap\n")
    (tmp_path / "import_config.py").write_text("from till_importer_778 import Till\n\nCONFIG = [Till()]\n")
    answer = _bea(tmp_path, "--file", str(ledger), "import", "till.txt", "--config", "import_config.py")
    assert _keep("3.00") in " ".join((answer.stdout + answer.stderr).split())
