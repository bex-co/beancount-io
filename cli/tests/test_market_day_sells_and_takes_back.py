"""One entry that sells goods and takes others back is told the lots that those left (w1/781).

A shop types its market day as one entry: `-5 MUG {}` sold, `2 MUG {}` of last month's back. It was read as a lot that
moves, or a reverse split, and told `2 MUG {{19.00 GBP, 2023-10-10}}`, the cost of all five for mugs that cost 3.80.
Followed, that was written, with 11.40 too much in stock and too little in the cost of goods. A split, a reverse split
and a move look alike and keep their words.
"""

from __future__ import annotations

import json
import re
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest

from bea_engine import protocol
from bea_engine.ledger import adding, appending, commit, refusals
from tests.test_customer_return_lot_hint import BLANK, BLANKED, IMPORTER, UNITS, _books, _posted, _row, _sold
from tests.test_customer_return_lot_hint import _told_rows as _rows_refused
from tests.test_uncosted_sale_refused import _bea

OPENS = """option "operating_currency" "GBP"
2023-01-01 open Assets:Stock{booking}
2023-01-01 open Assets:Shop
2023-01-01 open Assets:Bank
2023-01-01 open Liabilities:Payable
2023-01-01 open Income:Sales
2023-01-01 open Income:Gains
2023-01-01 open Expenses:COGS
2023-01-01 open Expenses:Fees
2023-01-01 open Expenses:Lost
"""
OLD, NEW, PLATE = "{3.80 GBP, 2023-10-10}", "{4.50 GBP, 2023-10-20}", "{4.00 GBP, 2023-10-10}"
BOUGHT = _posted(
    "2023-10-10",
    '"Potter"',
    "Assets:Stock  20 MUG {3.80 GBP}",
    "Assets:Stock  9 PLATE {4.00 GBP}",
    "Liabilities:Payable",
)
LATE = _posted("2023-10-20", '"Potter"', "Assets:Stock  10 MUG {4.50 GBP}", "Liabilities:Payable")
MARKET = _sold("2023-11-10", '"Market" "4 mugs"', f"4 MUG {OLD}", "40.00")
ALL_BACK = _posted(
    "2023-11-15", '"back"', f"Assets:Stock  4 MUG {OLD}", BLANK, "Assets:Bank -40.00 GBP", "Income:Sales 40.00 GBP"
)
FAIR = _sold("2023-11-20", '"Fair"', f"3 MUG {NEW}", "36.00")
PLATES = _sold("2023-11-12", '"plates"', f"4 PLATE {PLATE}", "36.00")
NET = _posted("2023-11-10", '"net"', f"Assets:Stock  -4 MUG {OLD}", "Assets:Bank  40.00 GBP", "Income:Sales")
UNPRICED = NET.replace("Income:Sales", "Income:Gains")
GIVEN = _posted("2023-11-20", '"gifts"', f"Assets:Stock  -3 MUG {NEW}", BLANK)
FEES = _posted("2023-11-10", '"fee"', f"Assets:Stock  -9 MUG {OLD}", "Expenses:Fees")
SHARES = _posted("2023-11-10", '"shares"', f"Assets:Stock  -4 MUG {OLD} @ 5 GBP", "Assets:Bank  20 GBP", "Income:Gains")
QUOTED = "\n2023-11-30 price MUG 10.00 GBP\n"

SELL, TAKE = "Assets:Stock -5 MUG {}", "Assets:Stock 2 MUG {}"
OPENED = (
    "takes MUG in at a cost with no date while the same transaction sells goods. Beancount takes a cost and its date "
    "from a lot only for units that leave it, so booking would open a new lot, dated 2023-12-01. "
)
ON_PURPOSE = " To date the lot 2023-12-01 on purpose, write that date in its cost."
EITHER = "Where it sells units and others come back, those take the cost and date of the lot they left: "
ALL_THEY_COST = "Write the posting with the lot's date to keep it: 'Assets:Stock 2 MUG {{19.00 GBP, 2023-10-10}}'. "
NET_SALES = ", and 'Income:Sales' with no amount."


def _money(amount: str) -> list[str]:
    return [f"Assets:Bank {amount} GBP", f"Income:Sales {-Decimal(amount)} GBP"]


def _back(units: int, lot: str, by: str) -> str:
    return f"'Assets:Stock {units} {lot}' for those that {by}"


FOUR, NETTED = '"Market" "4 mugs"', '"net"'
MINE = _back(2, f"MUG {OLD}", '"Market" "4 mugs" took on 2023-11-10')
FROM_FAIR = '"Fair" took on 2023-11-20'
OWN = _back(2, f"MUG {OLD}", "this transaction sells")
ONE_PLATE = _back(1, f"PLATE {PLATE}", '"plates" took on 2023-11-12')


def _ledger(folder: Path, *history: str, booking: str = "") -> Path:
    (folder / ".git").mkdir(exist_ok=True)
    ledger = folder / "main.bean"
    ledger.write_text(OPENS.format(booking=f' "{booking}"' if booking else "") + BOUGHT + "".join(history))
    return ledger


def _write(ledger: Path, *legs: str, allow_errors: bool = False) -> list[str]:
    """What an entry that is written is warned of."""
    answer = appending.answer(ledger, _posted("2023-12-01", '"day"', *legs), allow_errors=allow_errors)
    return [str(warning) for warning in answer.get("warnings") or []]


def _refused(ledger: Path, *legs: str, allow_errors: bool = False) -> str:
    before = ledger.read_text()
    with pytest.raises(protocol.EngineError) as refused:
        _write(ledger, *legs, allow_errors=allow_errors)
    assert ledger.read_text() == before
    return " ".join([str(refused.value), *(getattr(refused.value, "details", None) or [])])


def _posts_to(leg: str) -> tuple[str, str, bool]:
    account, *rest = leg.split()
    return (account, rest[1], rest[0].startswith("-")) if account == "Assets:Stock" else (account, "", False)


def _as_told(refusal: str, typed: list[str]) -> list[str]:
    """The entry with the printed postings in place of those of the same account, commodity and direction."""
    advice = re.split("|".join(map(re.escape, (UNITS, EITHER))), refusal)[1].partition(" To date the lot")[0]
    printed = re.findall(r"'((?:Assets|Expenses|Income):[^']+)'", advice)
    assert printed
    return [*printed, *(leg for leg in typed if _posts_to(leg) not in set(map(_posts_to, printed)))]


def _at_cost(lots: dict[Any, Decimal], commodity: str = "") -> Decimal:
    return sum((units * Decimal(lot[2].split()[0]) for lot, units in lots.items() if commodity in lot[1]), Decimal(0))


#: What was sold before, what is typed, what it is told, and what the units cost that stay sold.
DAYS: dict[str, tuple[list[str], list[str], str, str]] = {
    "with-no-cost-of-goods": ([MARKET], [SELL, TAKE, *_money("30.00")], f"{MINE}{BLANKED}", "11.40"),
    "the-cost-left-blank": ([MARKET], [SELL, TAKE, BLANK, *_money("30.00")], f"{MINE}.", "11.40"),
    "the-cost-right": ([MARKET], [SELL, TAKE, "Expenses:COGS 11.40 GBP", *_money("30.00")], f"{MINE}.", "11.40"),
    "the-cost-of-all-that-is-sold": (
        [MARKET],
        [SELL, TAKE, "Expenses:COGS 19.00 GBP", *_money("30.00")],
        f"{MINE}{BLANKED}",
        "11.40",
    ),
    "the-return-first": ([MARKET], [TAKE, *_money("30.00"), SELL], f"{MINE}{BLANKED}", "11.40"),
    "the-sold-lot-typed": (
        [MARKET],
        ["Assets:Stock -5 MUG {3.80 GBP}", TAKE, *_money("30.00")],
        f"{MINE}{BLANKED}",
        "11.40",
    ),
    "with-a-price": (
        [MARKET],
        [SELL, "Assets:Stock 2 MUG {} @ 10.00 GBP", BLANK, *_money("30.00")],
        f"{MINE}.",
        "11.40",
    ),
    "more-back-than-sold": (
        [MARKET],
        ["Assets:Stock -1 MUG {}", "Assets:Stock 3 MUG {}", BLANK, *_money("-20.00")],
        f"{MINE.replace('2 MUG', '3 MUG')}.",
        "-7.60",
    ),
    "as-many-back-as-sold": (
        [MARKET],
        ["Assets:Stock -2 MUG {}", TAKE, "Assets:Bank -1.00 GBP", "Income:Sales 1.00 GBP"],
        f"{MINE}.",
        "0",
    ),
    "a-card-fee": (
        [MARKET],
        [SELL, TAKE, "Assets:Bank 29.00 GBP", "Expenses:Fees 1.00 GBP", "Income:Sales -30.00 GBP"],
        f"{MINE}{BLANKED}",
        "11.40",
    ),
    "the-bank-left-blank": (
        [MARKET],
        [SELL, TAKE, "Assets:Bank", "Income:Sales -30.00 GBP"],
        f"{MINE}, and 'Expenses:COGS 11.40 GBP'.",
        "11.40",
    ),
    "the-income-left-blank": (
        [MARKET],
        [SELL, TAKE, "Assets:Bank 30.00 GBP", "Income:Sales"],
        f"{MINE}, and 'Expenses:COGS 11.40 GBP'.",
        "11.40",
    ),
    "the-cost-typed-in-mugs": (
        [MARKET],
        [SELL, TAKE, "Expenses:COGS 3 MUG", *_money("30.00")],
        f"{MINE}{BLANKED}",
        "11.40",
    ),
    "the-same-for-those-back-alone": (
        [MARKET],
        [SELL, TAKE, "Expenses:COGS -2 MUG", *_money("30.00")],
        f"{MINE}{BLANKED}",
        "11.40",
    ),
    # The last sale of it says which lot, or an amount or a cost that is typed.
    "of-another-lot-than-sold": (
        [LATE, MARKET, FAIR],
        ["Assets:Stock -5 MUG {3.80 GBP}", TAKE, *_money("26.00")],
        f"{_back(2, f'MUG {NEW}', FROM_FAIR)}{BLANKED}",
        "10.00",
    ),
    "of-two-lots": (
        [LATE, MARKET, FAIR],
        ["Assets:Stock -9 MUG {3.80 GBP}", "Assets:Stock 5 MUG {}", BLANK, *_money("40.00")],
        f"'Assets:Stock 4 MUG {OLD}' and 'Assets:Stock 1 MUG {NEW}' for those that {FOUR} took on 2023-11-10 and "
        f"{FROM_FAIR}.",
        "14.50",
    ),
    "of-the-lot-that-the-cost-says": (
        [LATE, MARKET, FAIR],
        ["Assets:Stock -5 MUG {3.80 GBP}", TAKE, "Expenses:COGS 10.00 GBP", *_money("30.00")],
        f"{_back(2, f'MUG {NEW}', FROM_FAIR)}.",
        "10.00",
    ),
    "the-same-and-the-bank-left-blank": (
        [LATE, MARKET, FAIR],
        ["Assets:Stock -5 MUG {3.80 GBP}", TAKE, "Expenses:COGS 10.00 GBP", "Assets:Bank", "Income:Sales -30.00 GBP"],
        f"{_back(2, f'MUG {NEW}', FROM_FAIR)}.",
        "10.00",
    ),
    "of-the-lot-that-its-cost-says": (
        [LATE, MARKET, FAIR],
        ["Assets:Stock -5 MUG {4.50 GBP}", "Assets:Stock 2 MUG {3.80 GBP}", BLANK, *_money("30.00")],
        f"{MINE}.",
        "14.90",
    ),
    "a-typed-cost-and-the-bank-left-blank": (
        [MARKET],
        [SELL, "Assets:Stock 2 MUG {3.80 GBP}", "Assets:Bank", "Income:Sales -30.00 GBP"],
        f"{MINE}, and 'Expenses:COGS 11.40 GBP'.",
        "11.40",
    ),
    "not-of-those-given-away-since": (
        [LATE, MARKET, GIVEN],
        ["Assets:Stock -5 MUG {3.80 GBP}", TAKE, BLANK, *_money("30.00")],
        f"{MINE}.",
        "11.40",
    ),
    # Several articles, and several returns.
    "money-for-two-articles-is-the-price-of-neither": (
        [LATE, MARKET, PLATES, FAIR],
        ["Assets:Stock -5 MUG {3.80 GBP}", TAKE, "Assets:Stock 1 PLATE {}", BLANK, *_money("20.00")],
        f"{_back(2, f'MUG {NEW}', FROM_FAIR)} and {ONE_PLATE}.",
        "6.00",
    ),
    "two-articles-both-ways": (
        [MARKET, PLATES],
        [SELL, TAKE, "Assets:Stock -3 PLATE {}", "Assets:Stock 1 PLATE {}", *_money("48.00")],
        f"{MINE} and {ONE_PLATE}{BLANKED}",
        "19.40",
    ),
    "and-another-article-back": (
        [MARKET, PLATES],
        [SELL, TAKE, "Assets:Stock 1 PLATE {}", BLANK, *_money("21.00")],
        f"{MINE} and {ONE_PLATE}.",
        "7.40",
    ),
    "two-returns": (
        [MARKET],
        [SELL, "Assets:Stock 1 MUG {}", "Assets:Stock 1 MUG {}", *_money("30.00")],
        f"{MINE.replace('2 MUG', '1 MUG')} and {MINE.replace('2 MUG', '1 MUG')}{BLANKED}",
        "11.40",
    ),
    "two-returns-at-a-typed-cost": (
        [MARKET],
        ["Assets:Stock -1 MUG {}", *(f"Assets:Stock {n} MUG {{3.80 GBP}}" for n in "21"), BLANK, *_money("-20.00")],
        f"{MINE} and {MINE.replace('2 MUG', '1 MUG')}.",
        "-7.60",
    ),
    # Nobody bought any before today.
    "sold-today-for-the-first-time": ([], [SELL, TAKE, BLANK, *_money("30.00")], f"{OWN}.", "11.40"),
    "the-same-with-another-cost-typed": (
        [],
        [SELL, TAKE, "Expenses:COGS 13.00 GBP", *_money("30.00")],
        f"{OWN}{BLANKED}",
        "11.40",
    ),
    "after-all-that-were-sold-came-back": (
        [MARKET, ALL_BACK],
        [SELL, TAKE, *_money("30.00")],
        f"{OWN}{BLANKED}",
        "11.40",
    ),
    "one-more-than-was-sold-before": (
        [MARKET],
        [SELL, "Assets:Stock 5 MUG {}", "Assets:Bank -1.00 GBP", "Income:Sales 1.00 GBP"],
        f'\'Assets:Stock 5 MUG {OLD}\' for those that "Market" "4 mugs" took on 2023-11-10 and this transaction sells.',
        "0",
    ),
}


@pytest.mark.parametrize(("history", "typed", "told", "cost"), DAYS.values(), ids=DAYS)
def test_a_market_day_is_told_the_lots_that_came_back_and_following_it_books_what_was_sold(
    tmp_path: Path, history: list[str], typed: list[str], told: str, cost: str
) -> None:
    refusal = _refused(ledger := _ledger(tmp_path, *history), *typed)
    if "PLATE" not in refusal:
        assert refusal == f"Write rejected: Assets:Stock {OPENED}{UNITS}{told}{ON_PURPOSE}"
    assert refusal.endswith(f"{UNITS}{told}{ON_PURPOSE}")

    assert _write(ledger, *_as_told(refusal, typed)) == []

    after, spent = _books(ledger)
    lots, before = _books(_ledger(tmp_path, *history))
    bought, _ = _books(_ledger(tmp_path, *(entry for entry in history if entry == LATE)))
    assert after.keys() <= bought.keys()
    changed = sum((Decimal(leg.split()[1]) for leg in typed if leg.startswith("Assets:Stock")), Decimal(0))
    assert sum(after.values()) - sum(lots.values()) == changed
    assert _at_cost(lots) - _at_cost(after) == Decimal(cost)
    assert spent["Expenses:COGS"] - before.get("Expenses:COGS", Decimal(0)) == Decimal(cost)


@pytest.mark.parametrize("booking", ["STRICT", "STRICT_WITH_SIZE", "FIFO", "LIFO", "HIFO"])
@pytest.mark.parametrize("flip", [False, True], ids=["sale-first", "return-first"])
def test_the_note_s_day_ends_at_the_right_stock_under_each_booking(tmp_path: Path, booking: str, flip: bool) -> None:
    typed = [SELL, TAKE, *_money("30.00")][:: -1 if flip else 1]
    ledger = _ledger(tmp_path, MARKET, booking=booking)
    _write(ledger, *_as_told(_refused(ledger, *typed), typed))
    lots, money = _books(ledger)
    assert _at_cost(lots, "MUG") == Decimal("49.40")
    assert (money["Expenses:COGS"], money["Income:Sales"]) == (Decimal("26.60"), Decimal("-70.00"))


def test_an_entry_that_was_written_at_the_wrong_cost_is_told_the_lot_as_well(tmp_path: Path) -> None:
    """Goods that go out for a price, and other articles than those that come back, are no lot that moves."""
    ledger = _ledger(tmp_path, MARKET, PLATES)
    for typed, told in (
        (["Assets:Stock -5 MUG {} @ 10.00 GBP", TAKE, *_money("30.00")], MINE),
        ([SELL, "Assets:Stock 1 PLATE {}", *_money("41.00")], ONE_PLATE),
        ([SELL, "Assets:Stock 2 MUG {2023-10-10}", *_money("30.00")], MINE),
    ):
        refusal = _refused(ledger, *typed)
        assert "names no cost, so Beancount opens a new lot at what the other postings leave for it" in refusal
        assert refusal.endswith(f"{UNITS}{told}{BLANKED}")
        assert _write(ledger, *_as_told(refusal, typed)) == []
        assert _at_cost(_books(ledger)[0]) == _at_cost(_books(_ledger(tmp_path, MARKET, PLATES))[0]) - (
            Decimal("15.00") if "PLATE" in told else Decimal("11.40")
        )


@pytest.mark.parametrize("back", [TAKE, "Assets:Stock 2 MUG {3.80 GBP}"])
@pytest.mark.parametrize("fee", [[], ["Expenses:Fees 1.00 GBP"]], ids=["no-fee", "a-card-fee"])
def test_a_margin_that_is_less_what_the_goods_cost_says_that_they_were_sold(
    tmp_path: Path, fee: list[str], back: str
) -> None:
    typed = [SELL, back, f"Assets:Bank {30 - len(fee)}.00 GBP", *fee, "Income:Sales -18.60 GBP"]
    refusal = _refused(ledger := _ledger(tmp_path, NET), *typed)
    assert refusal.endswith(f"{OPENED}{UNITS}{MINE.replace(FOUR, NETTED)}.{ON_PURPOSE}")
    _write(ledger, *_as_told(refusal, typed))
    assert _at_cost(_books(ledger)[0], "MUG") == Decimal("49.40")


def test_a_first_day_that_books_its_margin_is_told_the_lot_that_it_sells(tmp_path: Path) -> None:
    refusal = _refused(_ledger(tmp_path), SELL, TAKE, "Assets:Bank 30.00 GBP", "Income:Sales -18.60 GBP")
    assert refusal.endswith(f"{OPENED}{UNITS}{OWN}.{ON_PURPOSE}")


def test_a_margin_that_is_less_what_two_articles_cost_says_so_too(tmp_path: Path) -> None:
    """More is paid back than comes in, which is the price of nothing new."""
    typed = ["Assets:Stock -1 MUG {}", TAKE, "Assets:Stock 1 PLATE {}", "Assets:Bank -19.00 GBP"]
    ledger = _ledger(tmp_path, NET, NET.replace(f"4 MUG {OLD}", f"4 PLATE {PLATE}"))
    plate = _back(1, f"PLATE {PLATE}", '"net" took on 2023-11-10')
    refusal = _refused(ledger, *typed, "Income:Sales 11.20 GBP")
    assert refusal.endswith(f"{MINE.replace(FOUR, NETTED)} and {plate}.{ON_PURPOSE}")


@pytest.mark.parametrize(
    ("typed", "also"),
    [
        ([SELL, TAKE, BLANK, "Assets:Bank 22.40 GBP", "Income:Sales -30.00 GBP"], ""),
        (
            [SELL, TAKE, "Expenses:COGS 19.00 GBP", "Assets:Bank", "Income:Sales -50.00 GBP"],
            ", and 'Expenses:COGS 11.40 GBP'",
        ),
    ],
    ids=["paid-for", "at-the-cost-of-all-that-are-sold"],
)
def test_where_they_may_be_new_the_purchase_form_goes_with_it(tmp_path: Path, typed: list[str], also: str) -> None:
    refusal = _refused(_ledger(tmp_path, MARKET), *typed)
    new = " For a purchase, record the cost per unit: 'Assets:Stock 2 MUG {COST GBP}'."
    assert refusal.endswith(f"{OPENED}{UNITS}{MINE}{also}.{new}{ON_PURPOSE}")


def test_an_article_that_was_never_sold_is_said_to_be_so_beside_one_that_was(tmp_path: Path) -> None:
    typed = [SELL, TAKE, "Assets:Stock 1 PLATE {}", "Assets:Bank", "Income:Sales -21.00 GBP"]
    assert (
        f"{OPENED}{UNITS}{MINE}, and a posting to Expenses:COGS for what the goods that go out cost, less what these "
        "do. By 2023-12-01, none of the PLATE sold from Assets:Stock are still out"
    ) in _refused(_ledger(tmp_path, MARKET), *typed)


@pytest.mark.parametrize("cost", ["4.20", "3.80"])
@pytest.mark.parametrize(("back", "new"), [("{}", 5), ("{3.80 GBP}", 20)])
def test_new_ones_bought_on_the_same_day_are_no_part_of_it(tmp_path: Path, cost: str, back: str, new: int) -> None:
    paid = new * Decimal(cost)
    typed = [SELL, f"Assets:Stock 2 MUG {back}", f"Assets:Stock {new} MUG {{{cost} GBP}}", BLANK]
    typed += [f"Assets:Bank {30 - paid} GBP", "Income:Sales -30.00 GBP"]
    ledger = _ledger(tmp_path, MARKET)
    refusal = _refused(ledger, *typed)
    assert refusal == f"Write rejected: Assets:Stock {OPENED}{UNITS}{MINE}.{ON_PURPOSE}"
    _write(ledger, *(leg.replace(back, OLD) if " 2 MUG" in leg else leg for leg in typed))
    lots, money = _books(ledger)
    assert (_at_cost(lots, "MUG"), money["Expenses:COGS"]) == (Decimal("49.40") + paid, Decimal("26.60"))
    assert lots["Assets:Stock", "MUG", f"{cost} 2023-12-01", None] == new


@pytest.mark.parametrize(
    ("back", "cost", "bank"),
    [("{}", "4.20", "-14.00"), ("{}", "3.80", "-6.00"), ("{3.80 GBP}", "3.80", "-6.00")],
)
def test_new_ones_are_no_part_of_it_where_the_bank_is_left_blank(
    tmp_path: Path, back: str, cost: str, bank: str
) -> None:
    """There are more of them than were sold, or none was sold at such a cost."""
    take, new = f"Assets:Stock 2 MUG {back}", f"Assets:Stock 20 MUG {{{cost} GBP}}"
    typed = [SELL, take, new, "Expenses:COGS 11.40 GBP", "Assets:Bank"]
    refusal = _refused(ledger := _ledger(tmp_path, MARKET), *typed, "Income:Sales -30.00 GBP")
    assert refusal.endswith(f"{OPENED}{UNITS}{MINE}.{ON_PURPOSE}")
    (row,) = _rows_refused(ledger, _row("2023-12-01", *typed[2:], SELL, take, "Income:Sales -30.00 GBP"))
    assert row.startswith("Row 1, postings.4.cost: ") and "postings.0" not in row
    _write(ledger, SELL, f"Assets:Stock 2 MUG {OLD}", *typed[2:], "Income:Sales -30.00 GBP")
    assert _books(ledger)[1]["Assets:Bank"] == Decimal(bank)


def test_other_goods_bought_on_the_same_day_are_paid_for(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, MARKET)
    typed = [SELL, TAKE, "Assets:Stock 3 PLATE {5.00 GBP}", "Expenses:COGS 11.40 GBP"]
    for spent, also in (("11.40", "."), ("19.00", BLANKED)):
        typed[3] = f"Expenses:COGS {spent} GBP"
        refusal = _refused(ledger, *typed, "Assets:Bank 15.00 GBP", "Income:Sales -30.00 GBP")
        assert refusal.endswith(f"{OPENED}{UNITS}{MINE}{also}{ON_PURPOSE}")
    typed[2:] = ["Assets:Stock 3 PLATE {4.00 GBP}", "Expenses:COGS 11.40 GBP", "Assets:Bank", "Income:Sales -30.00 GBP"]
    assert _refused(_ledger(tmp_path, MARKET, PLATES), *typed).endswith(f"{UNITS}{MINE}.{ON_PURPOSE}")


#: Mugs sold and a plate taken back, which moves no lot: what it is told besides that plate's.
OTHERS: dict[str, tuple[list[str], str]] = {
    "all-typed": (["Assets:Stock 1 PLATE", *_money("41.00")], BLANKED),
    "the-bank-left-blank": (
        ["Assets:Stock 1 PLATE {}", "Assets:Bank", "Income:Sales -41.00 GBP"],
        ", and a posting to Expenses:COGS for what the goods that go out cost, less what these do. For a purchase, "
        "record the cost per unit: 'Assets:Stock 1 PLATE {COST GBP}'.",
    ),
    "the-same-with-the-cost-right": (
        ["Assets:Stock 1 PLATE {}", "Expenses:COGS 15.00 GBP", "Assets:Bank", "Income:Sales -41.00 GBP"],
        ".",
    ),
}


@pytest.mark.parametrize(("typed", "also"), OTHERS.values(), ids=OTHERS)
def test_another_article_back_is_told_its_lot_beside_those_sold(tmp_path: Path, typed: list[str], also: str) -> None:
    refusal = _refused(_ledger(tmp_path, MARKET, PLATES), SELL, *typed)
    assert refusal.endswith(f"{UNITS}{ONE_PLATE}{also}")


def test_a_return_alone_keeps_its_purchase_form_at_another_cost_of_goods(tmp_path: Path) -> None:
    refusal = _refused(_ledger(tmp_path, MARKET), "Assets:Stock 2 MUG", "Expenses:COGS -8.88 GBP", *_money("-20.00"))
    assert refusal.endswith(
        f"{MINE}{BLANKED} For a purchase, record the cost per unit: 'Assets:Stock 2 MUG {{4.44 GBP}}'."
    )


def test_another_article_beside_money_that_is_no_sale_s_is_told_of_no_return(tmp_path: Path) -> None:
    typed = [SELL, "Assets:Stock 1 PLATE {}", "Assets:Bank 2.50 GBP", "Income:Gains"]
    assert "come back" not in _refused(_ledger(tmp_path, MARKET, PLATES), *typed)


def test_beside_another_article_sold_its_own_sale_counts_as_well(tmp_path: Path) -> None:
    """Six back, of which an earlier market sold four."""
    ledger = _ledger(tmp_path, MARKET)
    legs = [SELL, "Assets:Stock -1 PLATE {}", "Assets:Stock 6 MUG {}", *_money("8.00")]
    six = f"'Assets:Stock 6 MUG {OLD}' for those that {FOUR} took on 2023-11-10 and this transaction sells"
    assert f"{UNITS}{six}{BLANKED}" in _refused(ledger, *legs)
    first = tmp_path / "first"
    first.mkdir()
    # With no sale before it nothing says that this shop has a cost of goods.
    assert _write(_ledger(first), SELL, "Assets:Stock -1 PLATE {}", TAKE, *_money("48.00")) == []
    (warning,) = _write(ledger, *legs, "Expenses:COGS 0.20 GBP")
    assert f"{UNITS}{six}." in warning


def test_the_price_that_is_given_back_says_which_sale_it_was(tmp_path: Path) -> None:
    """Where it is typed apart from what the others fetched."""
    typed = ["Assets:Stock -5 MUG {3.80 GBP}", TAKE, "Assets:Bank 40.00 GBP", "Income:Sales -60.00 GBP"]
    refusal = _refused(_ledger(tmp_path, LATE, MARKET, FAIR), *typed, "Income:Gains 20.00 GBP")
    assert f"{UNITS}{MINE}{BLANKED}" in refusal


def test_the_sale_beside_it_is_the_last_that_they_are_looked_for_in(tmp_path: Path) -> None:
    typed = [f"Assets:Stock -5 MUG {NEW} @ 10.00 GBP", TAKE, "Expenses:COGS 22.50 GBP", *_money("30.00")]
    assert _refused(_ledger(tmp_path, LATE, MARKET), *typed).endswith(f"{UNITS}{MINE}{BLANKED}")


def test_an_article_nobody_bought_keeps_its_purchase_form_beside_one_that_is_back(tmp_path: Path) -> None:
    typed = ["Assets:Stock -1 PLATE {}", "Assets:Stock 2 MUG", "Assets:Stock 2 CUP", *_money("-20.00")]
    refusal = _refused(_ledger(tmp_path, MARKET, LATE.replace("10 MUG", "10 CUP")), *typed)
    assert f"{UNITS}{MINE}." in refusal and "none of the CUP sold from Assets:Stock are still out" in refusal
    assert "For a purchase, record the cost per unit: " in refusal and "'Assets:Stock 2 CUP {COST GBP}'" in refusal


def test_goods_that_go_out_at_no_known_cost_leave_the_amount_to_say(tmp_path: Path) -> None:
    typed = [SELL, TAKE, "Assets:Stock -1 PLATE", "Assets:Bank", "Income:Sales -38.00 GBP"]
    for booking, legs in (("STRICT", typed), ("NONE", [*typed[:2], *typed[3:]])):
        refusal = _refused(_ledger(tmp_path, *[LATE] * (booking == "NONE"), MARKET, booking=booking), *legs)
        assert f"{MINE}, and a posting to Expenses:COGS for what the goods that go out cost, less what" in refusal


def test_a_first_market_day_under_none_booking_is_told_the_lots_held(tmp_path: Path) -> None:
    """Which of them it sells is not known yet, so nothing is said of how many are out."""
    refusal = _refused(_ledger(tmp_path, LATE, booking="NONE"), SELL, TAKE, BLANK, *_money("30.00"))
    assert "Assets:Stock holds 2 MUG lots: 20 MUG" in refusal and "still out" not in refusal


def test_costs_in_two_currencies_leave_the_amount_to_say(tmp_path: Path) -> None:
    dollars = LATE.replace("GBP}", "USD}"), FAIR.replace(NEW, NEW.replace("GBP", "USD"))
    typed = ["Assets:Stock -5 MUG {3.80 GBP}", TAKE, "Assets:Bank", "Income:Sales -26.00 GBP"]
    refusal = _refused(_ledger(tmp_path, MARKET, *dollars), *typed)
    assert "'Assets:Stock 2 MUG {4.50 USD, 2023-10-20}' for those that" in refusal
    assert "and a posting to Expenses:COGS for what the goods that go out cost" in refusal


def test_shares_that_name_no_lot_under_none_booking_are_told_of_no_sale(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, LATE, UNPRICED, booking="NONE")
    refusal = _refused(ledger, OUT, "Assets:Stock 4 MUG {}", "Assets:Bank 40.00 GBP", "Income:Gains")
    assert "come back" not in refusal and "so a move names the lot it reduces" in refusal


#: Either a market day or something else: both are named.
MAYBE: dict[str, tuple[list[str], list[str], str]] = {
    "a-shop-that-books-its-margin": ([NET], [SELL, TAKE, "Assets:Bank 30.00 GBP", "Income:Sales"], "."),
    "its-margin-left-out": ([NET], [SELL, TAKE, *_money("30.00")], NET_SALES),
    "another-margin": ([NET], [SELL, TAKE, "Assets:Bank 30.00 GBP", "Income:Sales -25.00 GBP"], NET_SALES),
    "shares-in-an-account-that-sells-goods": (
        [MARKET, UNPRICED.replace("-4 MUG", "-2 MUG")],
        [SELL, TAKE, "Assets:Bank 30.00 GBP", "Income:Gains"],
        ", and 'Expenses:COGS 11.40 GBP'.",
    ),
    "a-month-s-cost-of-goods": ([MARKET], [SELL, TAKE, BLANK], "."),
}


@pytest.mark.parametrize(("history", "typed", "also"), MAYBE.values(), ids=MAYBE)
def test_an_entry_that_may_be_either_is_told_both(
    tmp_path: Path, history: list[str], typed: list[str], also: str
) -> None:
    refusal = _refused(ledger := _ledger(tmp_path, *history), *typed)
    assert "while the same transaction moves MUG out of its lots without a price" in refusal
    by = f"{FOUR} took on 2023-11-10" if history == [MARKET] else '"net" took on 2023-11-10'
    assert refusal.endswith(f"{ALL_THEY_COST}{EITHER}{_back(2, f'MUG {OLD}', by)}{also}{ON_PURPOSE}")
    held = _at_cost(_books(ledger)[0])
    _write(ledger, *_as_told(refusal, typed))
    assert held - _at_cost(_books(ledger)[0]) == Decimal("11.40")


def test_what_the_entry_sells_itself_is_counted_once(tmp_path: Path) -> None:
    typed = ["Assets:Stock -5 MUG {3.80 GBP}", "Assets:Stock 6 MUG {}", "Expenses:COGS 19.00 GBP", *_money("-10.00")]
    refusal = _refused(_ledger(tmp_path), *typed)
    assert "By 2023-12-01, 5 of the MUG sold from Assets:Stock are still out, and this entry returns 6" in refusal


def test_more_than_was_sold_is_said_with_what_to_write_for_new_ones(tmp_path: Path) -> None:
    refusal = _refused(_ledger(tmp_path, MARKET), SELL, "Assets:Stock 12 MUG {}", BLANK, *_money("-70.00"))
    assert refusal == (
        f"Write rejected: Assets:Stock {OPENED}By 2023-12-01, 9 of the MUG sold from Assets:Stock are still out, and "
        "this entry returns 12: correct the units or the date, or record the sale that is missing first. For a "
        f"purchase, record the cost per unit: 'Assets:Stock 12 MUG {{COST GBP}}'.{ON_PURPOSE}"
    )


@pytest.mark.parametrize("later", [False, True], ids=["one-lot", "two-lots"])
def test_an_account_under_none_booking_is_told_the_lot_that_it_sells_as_well(tmp_path: Path, later: bool) -> None:
    ledger = _ledger(tmp_path, *[LATE] * later, MARKET, booking="NONE")
    refusal = _refused(ledger, *(typed := [SELL, TAKE, *_money("30.00")]))
    assert "NONE booking never fills {} from a held lot, so a sale names the lot it reduces" in refusal
    assert " moves " not in refusal and "a move" not in refusal
    if later:
        assert f"16 MUG {OLD}, 10 MUG {NEW}. Write the cost and date of the lot it takes in '{SELL}'" in refusal
        assert f"{UNITS}{MINE}{BLANKED}" in refusal
        return
    assert f"{UNITS}{MINE}{BLANKED}" in refusal and f"'Assets:Stock -5 MUG {OLD}'" in refusal
    _write(ledger, f"Assets:Stock -5 MUG {OLD}", *_as_told(refusal, typed)[:2], *_money("30.00"))
    assert _at_cost(_books(ledger)[0], "MUG") == Decimal("49.40")


# What is no market day.

ACME = _posted("2023-10-10", '"broker"', "Assets:Stock  30 ACME {3.80 GBP}", "Assets:Bank")
SOLD_ACME = _posted(
    "2023-11-10", '"sold"', "Assets:Stock  -9 ACME {3.80 GBP, 2023-10-10}", "Assets:Bank  50.00 GBP", "Income:Gains"
)
OUT, SPLIT = "Assets:Stock -10 MUG {}", "Assets:Stock 20 MUG {}"
KEPT = "Write the posting with the lot's date to keep it: "

#: Its history, the entry, and the posting that keeps the lot's date.
MOVES: dict[str, tuple[list[str], list[str], str]] = {
    "a-split": ([MARKET], [OUT, SPLIT], "20 MUG {{38.00 GBP, 2023-10-10}}"),
    "a-reverse-split": ([MARKET], [OUT, "Assets:Stock 5 MUG {}"], "5 MUG {{38.00 GBP, 2023-10-10}}"),
    "a-split-and-a-dividend": (
        [SHARES],
        [OUT, "Assets:Stock 20 MUG {}", "Assets:Bank 4.00 GBP", "Income:Gains -4.00 GBP"],
        "20 MUG {{38.00 GBP, 2023-10-10}}",
    ),
    "a-move-of-which-a-part-is-sold": (
        [MARKET],
        [OUT, "Assets:Shop 8 MUG {}", BLANK, *_money("20.00")],
        "8 MUG {3.80 GBP, 2023-10-10}",
    ),
    "the-same-into-a-shop-that-sells": (
        [
            MARKET,
            _posted("2023-11-12", '"in"', f"Assets:Stock  -4 MUG {OLD}", f"Assets:Shop  4 MUG {OLD}"),
            _sold("2023-11-13", '"out"', f"4 MUG {OLD}", "40.00").replace("Assets:Stock", "Assets:Shop"),
        ],
        [OUT, "Assets:Shop 3 MUG {}", BLANK, *_money("70.00")],
        "3 MUG {3.80 GBP, 2023-10-10}",
    ),
    "a-move-of-which-a-part-is-written-off": (
        [MARKET],
        [OUT, "Assets:Shop 5 MUG {}", BLANK],
        "5 MUG {3.80 GBP, 2023-10-10}",
    ),
    "a-part-kept-and-the-rest-moved-at-no-cost": (
        [MARKET],
        [SELL, TAKE, "Assets:Shop 3 MUG", BLANK, *_money("30.00")],
        "2 MUG {{19.00 GBP, 2023-10-10}}",
    ),
    "a-move": ([MARKET], [OUT, "Assets:Shop 10 MUG {}"], "10 MUG {3.80 GBP, 2023-10-10}"),
    "a-move-and-its-fee": (
        [MARKET],
        [OUT, "Assets:Shop 10 MUG {}", "Expenses:Fees 2.00 GBP", "Assets:Bank -2.00 GBP"],
        "10 MUG {3.80 GBP, 2023-10-10}",
    ),
    "a-fee-in-units": (
        [FEES],
        [OUT, "Assets:Stock 8 MUG {}", "Expenses:Fees"],
        "8 MUG {{38.00 GBP, 2023-10-10}}",
    ),
    "a-reverse-split-that-divides-evenly-and-cash": (
        [ACME, SOLD_ACME],
        ["Assets:Stock -21 ACME {}", "Assets:Stock 7 ACME {}", "Assets:Bank 4.00 GBP", "Income:Gains"],
        "7 ACME {{79.80 GBP, 2023-10-10}}",
    ),
    "shares-with-a-price-in-the-ledger": (
        [SHARES, QUOTED],
        ["Assets:Stock -4 MUG {}", TAKE, "Assets:Bank 30.00 GBP", "Income:Gains"],
        "2 MUG {{15.20 GBP, 2023-10-10}}",
    ),
    "a-split-and-a-dividend-left-blank": (
        [UNPRICED],
        ["Assets:Stock -2 MUG {}", "Assets:Stock 4 MUG {}", "Assets:Bank 4.00 GBP", "Income:Gains"],
        "4 MUG {{7.60 GBP, 2023-10-10}}",
    ),
    "more-than-were-sold-before": (
        [UNPRICED],
        [OUT, "Assets:Stock 5 MUG {}", "Assets:Bank 40.00 GBP", "Income:Gains"],
        "5 MUG {{38.00 GBP, 2023-10-10}}",
    ),
    "as-many-in-as-out-with-no-money": (
        [MARKET],
        ["Assets:Stock -2 MUG {}", TAKE, BLANK],
        "2 MUG {3.80 GBP, 2023-10-10}",
    ),
    "booked-to-another-income": (
        [MARKET],
        [OUT, "Assets:Stock 4 MUG {}", "Assets:Bank 60.00 GBP", "Income:Gains"],
        "4 MUG {{38.00 GBP, 2023-10-10}}",
    ),
    "a-month-s-cost-with-more-back-than-were-sold": (
        [MARKET],
        ["Assets:Stock -2 MUG {}", "Assets:Stock 8 MUG {}", BLANK],
        "8 MUG {{7.60 GBP, 2023-10-10}}",
    ),
    "more-at-a-typed-cost-than-were-sold": (
        [entry.replace("4.50", "3.00") for entry in (LATE, _sold("2023-11-20", '"one"', f"1 MUG {NEW}", "12.00"))],
        ["Assets:Stock -5 MUG {3.80 GBP}", "Assets:Stock 2 MUG {3.00 GBP}", BLANK, *_money("30.00")],
        "2 MUG {3.00 GBP, 2023-10-10}",
    ),
    "bought-for-less-beside-a-sale": (
        [MARKET],
        [SELL, "Assets:Stock 2 MUG {3.00 GBP}", BLANK, "Assets:Bank 44.00 GBP", "Income:Sales -50.00 GBP"],
        "2 MUG {3.00 GBP, 2023-10-10}",
    ),
    "bought-for-the-same-beside-a-sale": (
        [MARKET],
        [SELL, "Assets:Stock 2 MUG {3.80 GBP}", BLANK, "Assets:Bank 42.40 GBP", "Income:Sales -50.00 GBP"],
        "2 MUG {3.80 GBP, 2023-10-10}",
    ),
    "the-same-and-the-bank-left-blank": (
        [MARKET],
        [SELL, "Assets:Stock 2 MUG {3.80 GBP}", "Expenses:COGS 13.00 GBP", "Assets:Bank", "Income:Sales -50.00 GBP"],
        "2 MUG {3.80 GBP, 2023-10-10}",
    ),
    "a-spin-off-that-puts-a-lot-at-the-cost-of-another": (
        [LATE],
        [
            f"Assets:Stock -20 MUG {OLD}",
            "Assets:Stock 10 MUG {3.80 GBP}",
            f"Assets:Stock -10 MUG {NEW}",
            "Assets:Stock 20 MUG {3.04 GBP, 2023-10-10}",
            "Assets:Stock 1 PLATE {22.20 GBP}",
            *_money("1.20"),
        ],
        "10 MUG {3.80 GBP, 2023-10-20}",
    ),
    "money-lent-against-them": (
        [SHARES],
        [OUT, "Assets:Shop 10 MUG {}", "Assets:Bank 4.00 GBP", "Income:Gains -4.00 GBP"],
        "10 MUG {3.80 GBP, 2023-10-10}",
    ),
}


@pytest.mark.parametrize(("history", "typed", "keeps"), MOVES.values(), ids=MOVES)
def test_a_lot_that_moves_or_splits_keeps_its_answer(
    tmp_path: Path, history: list[str], typed: list[str], keeps: str
) -> None:
    refusal = _refused(_ledger(tmp_path, *history), *typed)
    account = typed[1].split()[0]
    assert "A move would date its lot" not in refusal and " moves " in refusal
    assert refusal.endswith(f"{KEPT}'{account} {keeps}'.{ON_PURPOSE}")


def test_a_reverse_split_whose_gain_is_off_is_no_market_day(tmp_path: Path) -> None:
    """It moves a lot, and is told no cost that would leave it unbalanced (w1/782)."""
    typed = ["Assets:Stock -21 ACME {}", "Assets:Stock 7 ACME {}", "Assets:Bank 4.00 GBP", "Income:Gains -0.20 GBP"]
    refusal = _refused(_ledger(tmp_path, ACME, SOLD_ACME), *typed)
    assert " moves " in refusal and "the transaction would be 3.80 GBP off" in refusal
    assert refusal.endswith(f"with the lot's date: 'Assets:Stock 7 ACME {{{{TOTAL GBP, 2023-10-10}}}}'.{ON_PURPOSE}")


@pytest.mark.parametrize(
    "bought",
    [
        "Assets:Stock 20 MUG {4.20 GBP}",
        "Assets:Stock 2 MUG {4.20 GBP}",
        "Assets:Stock 2 MUG {{8.40 GBP}}",
        "Assets:Stock 2 MUG {4.20 GBP, 2023-12-01}",
    ],
)
def test_goods_bought_on_the_day_that_others_are_sold_are_written(tmp_path: Path, bought: str) -> None:
    ledger = _ledger(tmp_path, MARKET)
    paid = Decimal("84.00") if " 20 " in bought else Decimal("8.40")
    legs = [SELL, bought, BLANK, f"Assets:Bank {50 - paid} GBP", "Income:Sales -50.00 GBP"]
    _write(ledger, *legs)
    assert _books(ledger)[1]["Expenses:COGS"] == Decimal("34.20")


def test_an_entry_that_the_ledger_already_has_may_still_be_corrected(tmp_path: Path) -> None:
    """One written by hand, or by a release that did not know a return."""
    day = _posted("2023-12-01", '"day"', SELL, TAKE, *_money("30.00")).replace('"day"', '"day"\n  import-id: "D-1"')
    ledger = _ledger(tmp_path, MARKET, day)
    done = _bea(
        tmp_path, "--file", str(ledger), "update", "transaction", "--id", "D-1", "--narration", "Fair", "--apply"
    )
    assert (done.returncode, '"Fair"' in ledger.read_text()) == (0, True), done.stderr
    other = _row("2023-12-05", "Assets:Stock -1 PLATE {}", BLANK, "Assets:Bank 9.00 GBP", "Income:Sales -9.00 GBP")
    adding.answer(ledger, "transactions", {"rows": [other], "partial": False})


# Files of several rows.

SOLD = _row("2023-12-01", "Assets:Stock -6 MUG {}", BLANK, "Assets:Bank 60.00 GBP", "Income:Sales -60.00 GBP")


def _day(day: str, sold: int, back: int, *cost: str) -> dict[str, Any]:
    legs = [f"Assets:Stock -{sold} MUG {{}}", f"Assets:Stock {back} MUG {{}}", *cost]
    return _row(day, *legs, *_money(f"{sold - back}0.00"))


def test_rows_do_not_take_the_same_goods_back_twice(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, LATE, MARKET, FAIR, booking="FIFO")
    days = [_day("2023-12-01", 5, 2), _day("2023-12-02", 2, 6), _day("2023-12-03", 1, 8, BLANK)]
    for partial in (False, True):
        first, second, third = _rows_refused(ledger, *days, partial=partial)
        assert f"{UNITS}{MINE}{BLANKED}" in first
        assert f"{UNITS}'Assets:Stock 6 MUG {OLD}' for those that row 1 takes and {FOUR} took" in second
        assert "By 2023-12-03, 7 of the MUG sold from Assets:Stock are still out, and this entry returns 8" in third


def test_a_row_that_may_be_either_counts_as_the_return_it_may_be(tmp_path: Path) -> None:
    """That of a shop which books its margin."""
    sold = "Assets:Stock -{} MUG {{4.50 GBP}}"
    days = [
        _row("2023-12-01", sold.format(5), TAKE, *_money("30.00")),
        _row("2023-12-02", sold.format(1), "Assets:Stock 3 MUG {}", *_money("-20.00")),
        _row("2023-12-03", "Assets:Stock 5 MUG", *_money("-50.00")),
    ]
    first, second, third = _rows_refused(_ledger(tmp_path, LATE, NET), *days, partial=True)
    assert f"{EITHER}{MINE.replace(FOUR, NETTED)}{NET_SALES}" in first
    assert f"{EITHER}'Assets:Stock 3 MUG {NEW}' for those that row 1 takes{NET_SALES}" in second
    lots = f"'Assets:Stock 3 MUG {NEW}' and 'Assets:Stock 2 MUG {OLD}'"
    assert f"{UNITS}{lots} for those that row 1 takes and {NETTED} took on 2023-11-10{NET_SALES}" in third


@pytest.mark.parametrize("cost", [[], [BLANK], ["Expenses:COGS 11.40 GBP"], ["Expenses:COGS 19.00 GBP"]])
def test_a_market_day_brings_back_what_a_row_before_it_sells(tmp_path: Path, cost: list[str]) -> None:
    ledger = _ledger(tmp_path)
    (told,) = _rows_refused(ledger, SOLD, _day("2023-12-02", 5, 2, *cost))
    assert f"{UNITS}{_back(2, f'MUG {OLD}', chr(34) + 'x' + chr(34) + ' took on 2023-12-01')}" in told
    right = _row("2023-12-02", SELL, f"Assets:Stock 2 MUG {OLD}", BLANK, *_money("30.00"))
    adding.answer(ledger, "transactions", {"rows": [SOLD, right], "partial": False})
    assert _books(ledger)[1]["Expenses:COGS"] == Decimal("34.20")


@pytest.mark.parametrize("lot", ["{}", "{3.80 GBP}"])
def test_a_later_row_counts_a_market_day_before_it_as_it_is_told(tmp_path: Path, lot: str) -> None:
    """What the load booked for a refused row, a lot of its own day and at 15.00 where that is left out, is in no
    ledger."""
    legs = [f"Assets:Stock -5 MUG {lot}", f"Assets:Stock 2 MUG {lot}", BLANK, *_money("30.00")]
    ledger, day = _ledger(tmp_path, MARKET), _row("2023-12-01", *legs)
    for units, told in ((7, f"'Assets:Stock 7 MUG {OLD}' for those that row 1 takes and {FOUR} took"), (8, "7 of the")):
        back = _row("2023-12-02", f"Assets:Stock {units} MUG {{}}", BLANK, *_money(f"-{units}0.00"))
        first, second = _rows_refused(ledger, day, back, partial=True)
        assert f"{UNITS}{MINE}." in first and told in second
    sale = _row("2023-12-02", "Assets:Stock -14 MUG {}", BLANK, *_money("140.00"))
    told = " ".join(_rows_refused(ledger, day, sale, partial=True))
    assert "Row 2 may take another lot without row 1" in told and "{15.00 GBP" not in told


def test_a_first_market_day_says_how_the_next_row_is_read(tmp_path: Path) -> None:
    first = _day("2023-12-01", 5, 2, "Expenses:COGS 11.40 GBP")
    _, told = _rows_refused(_ledger(tmp_path), first, _day("2023-12-02", 6, 1), partial=True)
    assert f"{UNITS}'Assets:Stock 1 MUG {OLD}' for those that row 1 takes{BLANKED}" in told and EITHER not in told


A_RETURN = _row("2023-12-01", TAKE, "Expenses:COGS -20.00 GBP", *_money("-20.00"))


@pytest.mark.parametrize("sold", [[], [BLANK]], ids=["booked", "the-cost-blank"])
@pytest.mark.parametrize(
    ("booking", "first", "lots"),
    [
        ("FIFO", _day("2023-12-01", 5, 2), {OLD: 8}),
        ("LIFO", _day("2023-12-01", 5, 2), {OLD: 2, NEW: 6}),
        ("HIFO", _day("2023-12-01", 5, 2), {OLD: 2, NEW: 6}),
        ("FIFO", A_RETURN, {OLD: 8}),
        ("LIFO", A_RETURN, {OLD: 1, NEW: 7}),
        ("HIFO", A_RETURN, {OLD: 1, NEW: 7}),
    ],
)
def test_a_later_day_is_told_no_lot_that_goes_once_an_earlier_row_is_corrected(
    tmp_path: Path, booking: str, first: dict[str, Any], lots: dict[str, int], sold: list[str]
) -> None:
    """The load opens one at 11.25 or 10.00 for what the first row brings back, and a booking that takes the last or
    the dearest sells it in the second."""
    plate = f"Assets:Stock 1 PLATE {PLATE}"
    second = _row("2023-12-02", "Assets:Stock -7 MUG {}", plate, BLANK, *_money("60.00"))
    rows = [first, second, _day("2023-12-03", 1, 8, *sold)]
    told = _rows_refused(_ledger(tmp_path, LATE, MARKET, booking=booking), *rows, partial=True)[-1]
    assert dict(re.findall(r"'Assets:Stock (\d+) MUG (\{[^}]+\})'", told)) == {str(n): lot for lot, n in lots.items()}
    assert told.partition(" To date the lot")[0].endswith("." if sold else BLANKED)


@pytest.mark.parametrize("cost", [[], [BLANK]], ids=["no-cost-of-goods", "the-cost-blank"])
@pytest.mark.parametrize("booking", ["FIFO", "LIFO", "HIFO"])
def test_three_market_days_in_one_file_end_right_once_they_are_followed(
    tmp_path: Path, booking: str, cost: list[str]
) -> None:
    ledger = _ledger(tmp_path, MARKET, booking=booking)
    days = {"2023-12-01": (3, 2), "2023-12-02": (5, 3), "2023-12-03": (1, 7)}
    told = _rows_refused(ledger, *(_day(day, *units, *cost) for day, units in days.items()))
    named = [re.findall(r"'Assets:Stock (\d+ MUG \{[^}]+\})'", said) for said in told]
    assert named == [[f"{back} MUG {OLD}"] for _, back in days.values()]
    rows = [
        _row(day, f"Assets:Stock -{sold} MUG {{}}", f"Assets:Stock {back} MUG {OLD}", BLANK, *_money("1.00"))
        for day, (sold, back) in days.items()
    ]
    adding.answer(ledger, "transactions", {"rows": rows, "partial": False})
    assert _at_cost(_books(ledger)[0], "MUG") == 19 * Decimal("3.80")


@pytest.mark.parametrize("booking", ["LIFO", "HIFO"])
@pytest.mark.parametrize(("first", "units"), [(_day("2023-12-01", 5, 2), 12), (A_RETURN, 7)], ids=["day", "return"])
def test_a_day_sells_no_lot_itself_that_goes_once_the_row_before_it_is_corrected(
    tmp_path: Path, booking: str, first: dict[str, Any], units: int
) -> None:
    rows = [first, _day("2023-12-02", 5, units)]
    told = _rows_refused(_ledger(tmp_path, MARKET, booking=booking), *rows, partial=True)[-1]
    assert f"'Assets:Stock {units} MUG {OLD}' for those that" in told and f"this transaction sells{BLANKED}" in told


def test_a_later_row_is_told_no_lot_of_a_day_that_sells_another_article_too(tmp_path: Path) -> None:
    """Of the nine mugs sold by then six are back, and the load gave the first row those at 3.83 each."""
    day = _row("2023-12-01", SELL, "Assets:Stock -1 PLATE {}", "Assets:Stock 6 MUG {}", *_money("8.00"))
    for units, told in ((3, f"{UNITS}'Assets:Stock 3 MUG {OLD}'"), (4, "By 2023-12-02, 3 of the MUG sold from")):
        back = _row("2023-12-02", f"Assets:Stock {units} MUG {{}}", *_money(f"-{units}0.00"))
        first, second = _rows_refused(_ledger(tmp_path, MARKET), day, back, partial=True)
        assert f"'Assets:Stock 6 MUG {OLD}'" in first and told in second


def test_a_lot_that_was_bought_beside_a_market_day_keeps_its_name(tmp_path: Path) -> None:
    legs = ["Assets:Stock 20 MUG {4.20 GBP}", SELL, TAKE, "Expenses:COGS 11.40 GBP"]
    day = _row("2023-12-01", *legs, "Assets:Bank -54.00 GBP", "Income:Sales -30.00 GBP")
    sale = _row("2023-12-02", "Assets:Stock -9 MUG {4.20 GBP}", BLANK, *_money("90.00"))
    back = _row("2023-12-03", "Assets:Stock -1 MUG {4.20 GBP}", "Assets:Stock 9 MUG {}", BLANK, *_money("-80.00"))
    told = _rows_refused(_ledger(tmp_path, MARKET), day, sale, back, partial=True)[-1]
    assert "'Assets:Stock 9 MUG {4.20 GBP, 2023-12-01}' for those that" in told


@pytest.mark.parametrize("lot", ["{}", "{3.80 GBP}"])
def test_a_later_row_counts_what_was_bought_beside_a_market_day(tmp_path: Path, lot: str) -> None:
    ledger = _ledger(tmp_path, MARKET)
    legs = ["Assets:Stock 20 MUG {4.20 GBP}", SELL, f"Assets:Stock 2 MUG {lot}", "Expenses:COGS 11.40 GBP"]
    sale = _row("2023-12-02", "Assets:Stock -3 MUG", BLANK, *_money("30.00"))
    day = _row("2023-12-01", *legs, "Assets:Bank -54.00 GBP", "Income:Sales -30.00 GBP")
    _, told = _rows_refused(ledger, day, sale, partial=True)
    assert f"'Assets:Stock -3 MUG {OLD}'" in told
    assert told.endswith("This allows for the 3 MUG that row 1 takes and the 20 MUG that row 1 brings in first.")


# Every way in.


def test_the_command_refuses_it_and_writes_it_once_it_is_followed(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, MARKET)
    add = ["add", "transaction", "Market", "--date", "2023-12-01"]
    legs = [part for leg in (SELL, TAKE, *_money("30.00")) for part in ("-p", leg)]
    for flags in ([], ["--allow-errors"]):
        said = _bea(tmp_path, "--file", str(ledger), *add, *legs, *flags)
        assert said.returncode == 2
        assert f"{OPENED}{UNITS}{MINE}{BLANKED}{ON_PURPOSE}" in " ".join(said.stderr.split())
    told = _bea(tmp_path, "--file", str(ledger), "--json", *add, *legs)
    assert (told.returncode, MINE in json.loads(told.stdout or told.stderr)["error"]["message"]) == (2, True)
    rows = tmp_path / "rows.json"
    rows.write_text(json.dumps([_day("2023-12-01", 5, 2)]))
    bulk = _bea(tmp_path, "--file", str(ledger), "add", "transactions", "--from", str(rows))
    assert bulk.returncode and f"{UNITS}{MINE}{BLANKED}" in " ".join((bulk.stdout + bulk.stderr).split())

    legs[3] = f"Assets:Stock 2 MUG {OLD}"
    assert _bea(tmp_path, "--file", str(ledger), *add, *legs, "-p", BLANK).returncode == 0
    assert _bea(tmp_path, "--file", str(ledger), "check").returncode == 0
    assert _at_cost(_books(ledger)[0], "MUG") == Decimal("49.40")


def test_a_caller_that_words_no_refusal_itself_is_told_what_kind_it_is(tmp_path: Path) -> None:
    """A day alone is about goods that come back; with a lot that moves beside it, the words for that lead."""
    ledger = _ledger(tmp_path, MARKET, booking="FIFO")
    day, split = (_posted("2023-12-01", '"x"', *legs) for legs in ([SELL, TAKE, *_money("30.00")], [OUT, SPLIT]))
    for texts, starts, kinds in (
        ([day], "Goods that come back would open a new lot", ["goods back in a new lot"]),
        ([day, split], "A move would date its lot", ["goods back in a new lot", "lot re-dated by a move"]),
    ):
        with pytest.raises(refusals.CandidateRejected, match=f"^{starts}") as refused:
            commit.append(ledger, texts)
        assert refused.value.kinds_at(range(len(texts))) == kinds


def test_an_import_is_refused_the_same(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, MARKET)
    (tmp_path / "till.txt").write_text("day\n")
    legs = """        blank = data.Cost if False else data.CostSpec
        spec = blank(MISSING, None, MISSING, None, None, False)
        legs = [leg("Assets:Stock", -5, "MUG")._replace(cost=spec), leg("Assets:Stock", 2, "MUG")._replace(cost=spec)]
        legs += [leg("Assets:Bank", "30.00", "GBP"), leg("Income:Sales", "-30.00", "GBP")]
"""
    till = re.sub(r"        legs = .*?\n        meta", lambda _: f"{legs}        meta", IMPORTER, flags=re.S)
    till = till.replace("import datetime\n", "import datetime\n\nfrom beancount.core.number import MISSING\n")
    (tmp_path / "till_importer_781.py").write_text(till)
    (tmp_path / "import_config.py").write_text("from till_importer_781 import Till\n\nCONFIG = [Till()]\n")
    answer = _bea(tmp_path, "--file", str(ledger), "import", "till.txt", "--config", "import_config.py")
    said = " ".join((answer.stdout + answer.stderr).split())
    assert f"{UNITS}{MINE}{BLANKED}" in said
