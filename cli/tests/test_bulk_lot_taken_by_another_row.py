"""A day's rows that book in one order are written, whatever order the file lists them in (w1/788).

"The account holds no such lot" was taken to be true of a row in every order.
A `{}` sale listed above a split takes the lot that the split names, though,
and shares that an exercise brings in are missing where the exercise did not
book. Broker files list the newest row first, so a right batch was refused, and
the refusal said to record a lot that the ledger had: whoever did had it twice.
"""

from __future__ import annotations

import itertools
import random
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from beancount import loader
from beancount.core.data import Transaction
from beancount.core.inventory import Inventory

from bea_engine import managed_load, protocol
from bea_engine.ledger import adding

HEAD = """option "operating_currency" "USD"
option "booking_method" "{method}"
2024-01-01 open Assets:Broker
2024-01-01 open Assets:Other
2024-01-01 open Assets:Cash
2024-01-01 open Income:Gains
2024-01-01 open Equity:Opening-Balances
"""
VTI = """
2024-02-01 * "Buy VTI"
  Assets:Broker  20 VTI {54.00 USD}
  Assets:Cash  -1080.00 USD
"""
CALLS = """
2024-04-01 * "BTO first call"
  Assets:Broker  1 CALL {600.00 USD}
  Assets:Cash  -600.00 USD

2024-04-08 * "BTO second call"
  Assets:Broker  1 CALL {500.00 USD}
  Assets:Cash  -500.00 USD
"""
PUT = """
2024-02-01 * "STO put"
  Assets:Broker  -2 PUT {150.00 USD}
  Assets:Cash  300.00 USD
"""
EUROS = (
    VTI
    + """
2024-02-02 * "Buy VTI again"
  Assets:Broker  10 VTI {60.00 USD}
  Assets:Cash  -600.00 USD

2024-03-01 * "Buy the euro fund"
  Assets:Broker  10 VWCE {90.00 EUR}
  Assets:Cash  -900.00 EUR
"""
)
DAY = "2024-06-03"
METHODS = ["STRICT", "FIFO", "LIFO", "HIFO"]


def _row(narration: str, *legs: str, date: str = DAY) -> dict[str, Any]:
    postings = [dict(zip(("account", "amount"), leg.split(" ", 1), strict=False)) for leg in legs]
    return {"date": date, "narration": narration, "postings": postings}


def _sale(units: int, lot: str, price: int, *, commodity: str = "VTI", account: str = "Assets:Broker") -> Any:
    return _row(
        f"Sell {units} {commodity}",
        f"{account} -{units} {commodity} {lot} @ {price}.00 USD",
        f"Assets:Cash {units * price}.00 USD",
        "Income:Gains",
    )


def _buy(units: int, cost: int, *, commodity: str = "VTI", account: str = "Assets:Broker") -> Any:
    return _row(
        f"Buy {units} {commodity}",
        f"{account} {units} {commodity} {{{cost}.00 USD}}",
        f"Assets:Cash -{units * cost}.00 USD",
    )


def _move(units: int, lot: str, *, back: bool = False) -> Any:
    giver, taker, way = ("Assets:Other", "Assets:Broker", "back") if back else ("Assets:Broker", "Assets:Other", "out")
    return _row(f"Move {units} {way}", f"{giver} -{units} VTI {lot}", f"{taker} {units} VTI {lot}")


SPLIT = _row(
    "VTI 2-for-1 split",
    "Assets:Broker -20 VTI {54.00 USD, 2024-02-01}",
    "Assets:Broker 40 VTI {27.00 USD, 2024-02-01}",
)
SPLIT_AGAIN = _row(
    "Second split",
    "Assets:Broker -40 VTI {27.00 USD, 2024-02-01}",
    "Assets:Broker 80 VTI {13.50 USD, 2024-02-01}",
)
RENAME = _row(
    "VTI is VTX now",
    "Assets:Broker -20 VTI {54.00 USD, 2024-02-01}",
    "Assets:Broker 20 VTX {54.00 USD, 2024-02-01}",
)
RENAME_AGAIN = _row(
    "VTX is VTY now",
    "Assets:Broker -20 VTX {54.00 USD, 2024-02-01}",
    "Assets:Broker 20 VTY {54.00 USD, 2024-02-01}",
)
FIRST_CALL = _row(
    "EXER first call", "Assets:Broker -1 CALL {600.00 USD}", "Assets:Broker 100 AAPL {146.00 USD}",
    "Assets:Cash -14000.00 USD",
)  # fmt: skip
SECOND_CALL = _row(
    "EXER second call", "Assets:Broker -1 CALL {}", "Assets:Broker 100 AAPL {145.00 USD}", "Assets:Cash -14000.00 USD"
)
PUT_SPLIT = _row(
    "Put 2-for-1", "Assets:Broker 2 PUT {150.00 USD, 2024-02-01}", "Assets:Broker -4 PUT {75.00 USD, 2024-02-01}"
)
COVER = _row("BTC put", "Assets:Broker 2 PUT {} @ 40.00 USD", "Assets:Cash -80.00 USD", "Income:Gains")
PUT_OUT = _row(
    "Put out", "Assets:Broker 2 PUT {150.00 USD, 2024-02-01}", "Assets:Other -2 PUT {150.00 USD, 2024-02-01}"
)
SPLIT_THERE = _row(
    "Put 2-for-1", "Assets:Other 2 PUT {150.00 USD, 2024-02-01}", "Assets:Other -4 PUT {75.00 USD, 2024-02-01}"
)
PUT_BACK = _row(
    "Put back", "Assets:Other 4 PUT {75.00 USD, 2024-02-01}", "Assets:Broker -4 PUT {75.00 USD, 2024-02-01}"
)
COVER_ALL = _row("BTC puts", "Assets:Broker 4 PUT {} @ 40.00 USD", "Assets:Cash -160.00 USD", "Income:Gains")
OLD_LOT = "{54.00 USD, 2024-02-01}"
NEW_LOT = "{27.00 USD, 2024-02-01}"

#: Days in the one order in which they book: what the ledger holds before, and the rows.
DAYS = {
    "part of the split shares sold": (VTI, [SPLIT, _sale(10, "{}", 32)]),
    "as many sold as there were before the split": (VTI, [SPLIT, _sale(20, "{}", 32)]),
    "more sold than there were": (VTI, [SPLIT, _sale(30, "{}", 32)]),
    "all sold": (VTI, [SPLIT, _sale(40, "{}", 32)]),
    "sold by name": (VTI, [SPLIT, _sale(20, NEW_LOT, 32)]),
    "sold before the split": (VTI, [_sale(20, "{}", 60), _buy(20, 40), _sale(20, "{40.00 USD}", 41)]),
    "split between two transfers": (VTI, [_move(20, OLD_LOT), _move(20, OLD_LOT, back=True), SPLIT]),
    "two splits and a sale": (VTI, [SPLIT, SPLIT_AGAIN, _sale(20, "{}", 16)]),
    "split, then moved and sold there": (VTI, [SPLIT, _move(40, NEW_LOT), _sale(20, "{}", 32, account="Assets:Other")]),
    "ticker change and a sale": (VTI, [RENAME, _sale(20, "{}", 60, commodity="VTX")]),
    "two calls exercised, shares sold": (
        CALLS,
        [FIRST_CALL, SECOND_CALL, _sale(100, "{145.00 USD}", 150, commodity="AAPL")],
    ),
    "two ticker changes and a sale": (VTI, [RENAME, RENAME_AGAIN, _sale(20, "{}", 60, commodity="VTY")]),
    "bought the day before, split and all sold": (
        "",
        [
            {**_buy(20, 101), "date": "2024-05-31"},
            _row(
                "Split",
                "Assets:Broker -20 VTI {101.00 USD, 2024-05-31}",
                "Assets:Broker 40 VTI {50.50 USD, 2024-05-31}",
            ),
            _sale(40, "{50.50 USD}", 51),
        ],
    ),
    "short split and covered": (PUT, [PUT_SPLIT, COVER]),
    "short of the day split and covered": (
        "",
        [
            _row("STO put", "Assets:Broker -2 PUT {150.00 USD} @ 150.00 USD", "Assets:Cash 300.00 USD"),
            _row("Split", f"Assets:Broker 2 PUT {{150.00 USD, {DAY}}}", f"Assets:Broker -4 PUT {{75.00 USD, {DAY}}}"),
            _row("BTC put", "Assets:Broker 4 PUT {} @ 40.00 USD", "Assets:Cash -160.00 USD", "Income:Gains"),
        ],
    ),
    "short moved, split there, moved back and covered": (PUT, [PUT_OUT, SPLIT_THERE, PUT_BACK, COVER_ALL]),
    "all sold, then sold short": (
        VTI,
        [
            SPLIT,
            _sale(40, "{}", 32),
            _row("Short", "Assets:Broker -5 VTI {33.00 USD} @ 33.00 USD", "Assets:Cash 165.00 USD"),
        ],
    ),
    "all sold, then an older short carried in": (
        VTI,
        [
            SPLIT,
            _sale(40, "{}", 32),
            _row("Short", "Assets:Broker -5 VTI {33.00 USD, 2024-01-10}", "Equity:Opening-Balances 165.00 USD"),
        ],
    ),
    # With lots in euros beside it, a cost that names no currency finds none (w1/698).
    "euro fund gone before the split": (
        EUROS,
        [
            _row("Sell VWCE", "Assets:Broker -10 VWCE {90.00 EUR} @ 90.00 EUR", "Assets:Cash 900.00 EUR"),
            _row(
                "Split by date",
                "Assets:Broker -20 VTI {2024-02-01}",
                "Assets:Broker 40 VTI {27.00 USD, 2024-02-01}",
                "Assets:Broker -10 VTI {2024-02-02}",
                "Assets:Broker 20 VTI {30.00 USD, 2024-02-02}",
            ),
            _sale(40, NEW_LOT, 32),
        ],
    ),
}


@pytest.fixture
def loads(monkeypatch: pytest.MonkeyPatch) -> list[Path]:
    seen: list[Path] = []
    real = managed_load.load_file

    def counting(path: Any, *args: Any, **kwargs: Any) -> Any:
        seen.append(Path(path))
        return real(path, *args, **kwargs)

    monkeypatch.setattr(managed_load, "load_file", counting)
    return seen


def _add(
    tmp_path: Path, before: str, rows: list[Any], *, method: str = "STRICT", partial: bool = False
) -> tuple[str, dict[str, Any]]:
    """The ledger's text after the batch, and the answer or what the refusal says."""
    book = tmp_path / "main.bean"
    book.write_text(HEAD.format(method=method) + before)
    return book.read_text(), _sent(book, rows, partial=partial)


def _sent(book: Path, rows: list[Any], *, partial: bool = False) -> dict[str, Any]:
    try:
        return adding.answer(book, "transactions", {"rows": rows, "partial": partial})
    except protocol.LedgerError as refused:
        return {"message": str(refused), "details": list(refused.details), **(refused.result or {})}


def _balances(text: str) -> dict[str, list[str]]:
    """What each account holds in the end, in a ledger that has to load without an error."""
    entries, errors, _ = loader.load_string(text)
    assert not errors, errors
    held: dict[str, Inventory] = {}
    for entry in entries:
        for leg in entry.postings if isinstance(entry, Transaction) else ():
            held.setdefault(leg.account, Inventory()).add_position(leg)
    return {account: sorted(map(str, lots)) for account, lots in held.items() if not lots.is_empty()}


def _by_hand(before: str, rows: list[Any], method: str = "STRICT") -> str:
    entries = [
        "\n".join(
            [f'{row["date"]} * "{row["narration"]}"']
            + [f"  {leg['account']}  {leg.get('amount', '')}" for leg in row["postings"]]
        )
        for row in rows
    ]
    return HEAD.format(method=method) + before + "\n" + "\n\n".join(entries) + "\n"


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize("day", DAYS)
def test_a_right_day_is_written_in_every_order_of_its_rows(tmp_path: Path, day: str, method: str) -> None:
    before, rows = DAYS[day]
    right = _balances(_by_hand(before, rows, method))
    for order in itertools.permutations(rows):
        _, answer = _add(tmp_path, before, list(order), method=method)

        assert answer["written"] == len(rows), ([row["narration"] for row in order], answer)
        assert _balances((tmp_path / "main.bean").read_text()) == right


def test_half_of_what_a_split_made_is_sold(tmp_path: Path) -> None:
    """20 VTI at 54.00 are 40 at 27.00 after the split, and 20 of them go at 32.00: 640.00 for 540.00."""
    _, answer = _add(tmp_path, VTI, [_sale(20, "{}", 32), SPLIT])

    assert answer["written"] == 2
    held = _balances((tmp_path / "main.bean").read_text())
    assert held["Assets:Broker"] == ["20 VTI {27.00 USD, 2024-02-01}"]
    assert held["Income:Gains"] == ["-100.00 USD"]


ABSENT = "{99.00 USD, 2024-01-15}"


def _busy_day(count: int) -> list[Any]:
    """A day trader's rows of one fund, the newest first: each purchase and the sale of its lot."""
    pairs = [(_buy(10, 200 + n), _sale(10, f"{{{200 + n}.00 USD}}", 201 + n)) for n in range(count)]
    return [row for pair in pairs for row in pair][::-1]


@pytest.mark.parametrize(
    ("wrong", "said"),
    [
        ([_sale(5, ABSENT, 60, commodity="QQQ")], "holds no QQQ on 2024-06-03"),
        ([_sale(5, ABSENT, 60)], "No position matches"),
        ([_sale(20, OLD_LOT, 60), _sale(20, OLD_LOT, 61)], "No position matches"),
        ([_sale(20, OLD_LOT, 60, account="Assets:Other")], "Assets:Other holds no VTI on 2024-06-03"),
    ],
    ids=[
        "nothing trades it",
        "others trade the fund",
        "one lot sold twice",
        "in the other account",
    ],
)
@pytest.mark.parametrize("partial", [False, True], ids=["atomic", "partial"])
def test_a_wrong_row_costs_the_same_loads_however_many_rows_trade_that_day(
    tmp_path: Path, loads: list[Path], wrong: list[Any], said: str, partial: bool
) -> None:
    """Counting the units of a lot tells that no order has enough of them, and no search of the day is needed."""
    spent = []
    for count in (3, 12):
        rows = _busy_day(count)
        rows[count:count] = wrong
        loads.clear()
        _, answer = _add(tmp_path, VTI, rows, partial=partial)
        spent.append(len(loads))

        # The last of the rows that name the lot, which leaves the others whole.
        assert [count <= row < count + len(wrong) for row in answer["rejected_rows"]] == [True]
        assert said in " ".join(answer["details"])
        assert answer["written"] == (len(rows) - 1 if partial else 0)
    assert spent[0] == spent[1] <= 8


@pytest.mark.parametrize(
    "legs",
    [
        ["Assets:Other 5 VTI {99.00 USD}", "Income:Gains 1.00 USD", "Assets:Cash -1.00 USD"],
        ["Assets:Broker 5 VTX {99.00 USD}"],
    ],
    ids=["moved with a fee", "changed for another"],
)
def test_units_that_no_money_comes_in_for_are_no_short(tmp_path: Path, loads: list[Path], legs: list[str]) -> None:
    rows = _busy_day(12)
    rows[12:12] = [_row("Gives up a lot that never was", "Assets:Broker -5 VTI {99.00 USD}", *legs)]

    _, answer = _add(tmp_path, VTI, rows)

    assert answer["rejected_rows"] == [12]
    assert len(loads) <= 8


@pytest.mark.parametrize("in_ledger", [False, True], ids=["in the batch", "in the ledger"])
def test_a_purchase_of_the_next_day_brings_in_nothing(tmp_path: Path, loads: list[Path], in_ledger: bool) -> None:
    tomorrow = {**_buy(10, 300), "date": "2024-06-04"}
    before = VTI + _by_hand("", [tomorrow]).split("\n", 7)[-1] if in_ledger else VTI

    _, answer = _add(
        tmp_path, before, [*([] if in_ledger else [tomorrow]), _sale(10, "{300.00 USD}", 301), *_busy_day(12)]
    )

    assert answer["rejected_rows"] == [0 if in_ledger else 1]
    assert len(loads) <= 8


def _exercise(call: str) -> Any:
    legs = [f"Assets:Broker -1 CALL {call}", "Assets:Broker 100 AAPL {145.00 USD}", "Assets:Cash -14000.00 USD"]
    return _row("EXER", *legs)


SHARES = _sale(100, "{145.00 USD}", 150, commodity="AAPL")
SPLIT_OF_NO_LOT = _row(
    "Split",
    "Assets:Broker -20 VTI {53.00 USD, 2024-02-01}",
    "Assets:Broker 40 VTI {26.50 USD, 2024-02-01}",
)
GONE_ON = [_sale(20, "{26.50 USD}", 32, account="Assets:Other"), _move(40, "{26.50 USD, 2024-02-01}")]


@pytest.mark.parametrize(
    ("rows_after", "wrong", "said"),
    [
        ([SHARES], _exercise("{610.00 USD}"), "No position matches"),
        ([SHARES], _exercise("{}"), "Ambiguous matches"),
        (GONE_ON, SPLIT_OF_NO_LOT, "No position matches"),
    ],
    ids=["a call that never was", "neither of two calls", "a split of no lot, moved on"],
)
def test_what_a_row_that_never_books_would_bring_in_is_in_no_order(
    tmp_path: Path, loads: list[Path], rows_after: list[Any], wrong: Any, said: str
) -> None:
    spent = []
    for count in (3, 12):
        rows = _busy_day(count)
        rows[count:count] = [*rows_after, wrong]
        loads.clear()
        _, answer = _add(tmp_path, VTI + CALLS, rows)
        spent.append(len(loads))

        assert said in " ".join(answer["details"])
        assert count + len(rows_after) in answer["rejected_rows"]
    assert spent[0] == spent[1] <= 8


@pytest.mark.parametrize("lot", ["{}", OLD_LOT])
@pytest.mark.parametrize("method", METHODS)
def test_a_whole_holding_sold_twice_is_not_searched_for(
    tmp_path: Path, loads: list[Path], method: str, lot: str
) -> None:
    _, answer = _add(tmp_path, VTI, [_sale(20, "{}", 60), _sale(20, lot, 61)], method=method)

    assert answer["rejected_rows"] == [1]
    assert len(loads) <= 4


def test_the_rows_of_other_funds_cost_no_load_in_the_search_for_an_order(tmp_path: Path, loads: list[Path]) -> None:
    """Only the rows linked to the one that does not book are tried one by one."""
    calls = DAYS["two calls exercised, shares sold"][1][::-1]
    spent = []
    for count in (2, 15):
        loads.clear()
        _, answer = _add(tmp_path, VTI + CALLS, [*calls[:1], *_busy_day(count)[::-1], *calls[1:]])
        spent.append(len(loads))
        assert answer["written"] == 3 + 2 * count
    assert spent[0] == spent[1] <= 16


def test_the_search_follows_a_chain_of_funds(tmp_path: Path) -> None:
    """The sale of VTX waits for the change to it, which waits for the split of VTI."""
    changed = _row(
        "VTI is VTX now",
        "Assets:Broker -40 VTI {27.00 USD, 2024-02-01}",
        "Assets:Broker 40 VTX {27.00 USD, 2024-02-01}",
    )
    day = [_sale(40, "{}", 60, commodity="VTX"), _buy(10, 70), SPLIT, _sale(10, "{}", 71), changed]

    _, answer = _add(tmp_path, VTI, day)

    assert answer["written"] == len(day)


def test_no_order_is_searched_for_beside_a_wrong_row(tmp_path: Path, loads: list[Path]) -> None:
    """None books, so a search would decide only which of the right rows are named with the wrong one."""
    rows = [_sale(20, "{}", 60)]
    for price in (61, 63, 65):
        rows += [_buy(10, price), _buy(20, price + 1), _sale(30, "{}", price + 2)]
    rows = random.Random(0).sample(rows, len(rows))

    _, answer = _add(tmp_path, VTI, rows)

    assert answer["written"] == len(rows)
    assert len(loads) > 20

    loads.clear()
    _, answer = _add(tmp_path, VTI, [*rows, _sale(5, ABSENT, 60, commodity="QQQ")])

    assert len(rows) in answer["rejected_rows"]
    assert len(loads) <= 10


def test_a_day_that_a_fixed_order_books_is_not_searched(tmp_path: Path, loads: list[Path]) -> None:
    """The orders that put the named lots first are tried before any search, and write the order they always did."""
    rows = [_buy(20, 101), _sale(40, NEW_LOT, 100, account="Assets:Other"), _move(40, NEW_LOT), SPLIT]

    _, answer = _add(tmp_path, VTI, rows, method="FIFO")

    assert answer["written"] == 4
    assert len(loads) <= 5


def test_a_long_day_listed_newest_first_is_tried_the_other_way_round(tmp_path: Path) -> None:
    """Two purchases and a sale of the whole, three times over: too many orders to search."""
    rows = [_sale(20, "{}", 60)]
    for price in (61, 63, 65):
        rows += [_buy(10, price), _buy(20, price + 1), _sale(30, "{}", price + 2)]

    _, answer = _add(tmp_path, VTI, rows[::-1])

    assert answer["written"] == len(rows)
    assert _balances((tmp_path / "main.bean").read_text()) == _balances(_by_hand(VTI, rows))


def test_more_units_than_there_are_are_not_sold_ahead_of_the_purchase(tmp_path: Path) -> None:
    """Listed first, the sale opens a short that the purchase covers in part, and 20 units short stay."""
    _, answer = _add(tmp_path, VTI, [_sale(20, "{54.00 USD}", 60), _buy(10, 70), _sale(30, "{70.00 USD}", 71)])

    assert answer["rejected_rows"] == [2]
    assert 'Not enough lots to reduce "-30 VTI {70.00 USD}"' in answer["details"][0]


@pytest.mark.parametrize("partial", [False, True], ids=["atomic", "partial"])
def test_one_of_two_rows_that_need_the_same_lot_is_refused(tmp_path: Path, partial: bool) -> None:
    """Neither books in the file's order, which lists them above the split that makes the lot."""
    move = _move(40, NEW_LOT)

    _, answer = _add(tmp_path, VTI, [move, move, SPLIT], partial=partial)

    assert answer["rejected_rows"] == [1]
    assert answer["written_rows"] == ([0, 2] if partial else [])


@pytest.mark.parametrize("partial", [False, True], ids=["atomic", "partial"])
def test_a_right_day_beside_a_wrong_row_is_not_blamed(tmp_path: Path, partial: bool) -> None:
    """Listed newest first, the split and its sale have an order that books, and only the row with no lot is told."""
    rows = [_sale(20, "{}", 32), _sale(5, ABSENT, 60, commodity="QQQ"), SPLIT]

    _, answer = _add(tmp_path, VTI, rows, partial=partial)

    assert answer["rejected_rows"] == [1]
    assert answer["written_rows"] == ([0, 2] if partial else [])
    if partial:
        right = _balances(_by_hand(VTI, [SPLIT, _sale(20, "{}", 32)]))
        assert _balances((tmp_path / "main.bean").read_text()) == right


TAKEN = "Assets:Broker had 20 VTI {54.00 USD, 2024-02-01}, which"
REPEATS = "takes. Leave this transaction out if it repeats that, or correct the lot it names."


def test_a_lot_that_another_row_took_is_not_to_be_recorded(tmp_path: Path) -> None:
    """The refusal said how to record the lot, which the ledger holds: the shares would then be there twice."""
    first, second = _sale(20, OLD_LOT, 60), {**_sale(20, "{54.00 USD}", 61), "narration": "Sold"}

    _, answer = _add(tmp_path, VTI, [first, second])

    [line] = answer["details"]
    assert f'{TAKEN} row 1 of this batch "Sell 20 VTI" {REPEATS}' in line
    assert "record" not in line

    _, answer = _add(tmp_path, VTI, [first, second], partial=True)

    [line] = answer["details"]
    assert f'{TAKEN} row 1 of this batch "Sell 20 VTI" {REPEATS}' in line

    # Sent again, it repeats an entry of the ledger.
    [line] = _sent(tmp_path / "main.bean", [second])["details"]
    assert f"{TAKEN} the transaction at {tmp_path / 'main.bean'}:" in line
    assert f'"Sell 20 VTI" dated {DAY} {REPEATS}' in line


def test_a_lot_that_was_moved_away_is_told_by_its_transfer(tmp_path: Path) -> None:
    _, answer = _add(tmp_path, VTI, [_move(20, OLD_LOT), _sale(20, OLD_LOT, 60)])

    [line] = answer["details"]
    assert "To sell from Assets:Other, name it in the leg: 'Assets:Other -20 VTI {54.00 USD, 2024-02-01}" in line
    assert f'{TAKEN} row 1 of this batch "Move 20 out" takes.' in line
    assert "record" not in line


def test_who_takes_a_lot_after_the_row_did_not_take_it_from_it(tmp_path: Path) -> None:
    """The ledger buys at the row's cost a month after it, and sells: the row asks for what the account had by then."""
    later = [("2024-07-01", _buy(5, 54)), ("2024-07-02", _buy(20, 54)), ("2024-08-01", _sale(20, "{2024-07-02}", 60))]
    before = _by_hand("", [{**row, "date": date} for date, row in later]).split("\n", 7)[-1]

    _, answer = _add(tmp_path, before, [_sale(5, "{54.00 USD}", 60)])

    [line] = answer["details"]
    assert "Assets:Broker holds no VTI on 2024-06-03" in line
    assert "Assets:Broker had" not in line


def test_a_short_that_was_covered_was_no_lot_to_sell(tmp_path: Path) -> None:
    short = _row("Short", "Assets:Broker -5 VTI {33.00 USD} @ 33.00 USD", "Assets:Cash 165.00 USD", date="2024-05-01")
    cover = _row("Cover", "Assets:Broker 5 VTI {33.00 USD, 2024-05-01}", "Assets:Cash -165.00 USD", date="2024-05-10")
    before = _by_hand("", [short, cover]).split("\n", 7)[-1]

    _, answer = _add(tmp_path, before, [_sale(5, "{33.00 USD}", 60)])

    [line] = answer["details"]
    assert "Assets:Broker holds no VTI on 2024-06-03" in line
    assert "Assets:Broker had" not in line


def test_only_a_lot_that_was_never_there_is_to_be_recorded(tmp_path: Path) -> None:
    both = _row(
        "Two lots",
        f"Assets:Broker -20 VTI {OLD_LOT} @ 60.00 USD",
        f"Assets:Broker -5 VTI {ABSENT} @ 60.00 USD",
        "Assets:Cash 1500.00 USD",
        "Income:Gains",
    )

    _, answer = _add(tmp_path, VTI, [_sale(20, "{}", 60), both])

    [line] = answer["details"]
    assert f'{TAKEN} row 1 of this batch "Sell 20 VTI" takes. If Assets:Broker did hold the other, record first' in line
    assert f"on {DAY} or before: 'Assets:Broker 5 VTI {ABSENT}' and an equity account" in line


def test_the_lot_that_a_row_of_an_earlier_day_brings_in_counts(tmp_path: Path) -> None:
    """The transfer of the day before is refused in the order that lists its day's sale first."""
    day_before = [{**_move(20, OLD_LOT), "date": "2024-05-31"}, {**_buy(20, 54), "date": "2024-05-31"}]
    day_before[1]["postings"][0]["amount"] = f"20 VTI {OLD_LOT}"

    _, answer = _add(tmp_path, "", [_sale(20, "{}", 60, account="Assets:Other"), *day_before])

    assert answer["written"] == 3


@pytest.mark.parametrize("ahead", [True, False], ids=["before the rows", "after the rows"])
def test_an_entry_the_ledger_has_on_that_day_counts(tmp_path: Path, ahead: bool) -> None:
    """The lot that the split names comes from the ledger's own entry of the day, or goes out in it."""
    transfer = _by_hand("", [_move(20, OLD_LOT, back=True)]).split("\n", 7)[-1]
    before = VTI.replace("Assets:Broker", "Assets:Other")
    book = tmp_path / "main.bean"
    if ahead:
        book.write_text(HEAD.format(method="STRICT") + before + transfer)
    else:
        (tmp_path / "later.bean").write_text("\n" * 200 + transfer)
        book.write_text(HEAD.format(method="STRICT") + before + 'include "later.bean"\n')

    answer = _sent(book, [_sale(20, "{}", 32), SPLIT])

    # What stands past the rows' own lines books after them, so there no order of the two finds the lot.
    assert answer["written"] == (2 if ahead else 0), answer


def test_an_entry_that_books_after_the_rows_takes_nothing_from_them(tmp_path: Path) -> None:
    """The ledger sells the lot that day, past the lines the rows go to: they move it out and back before."""
    book, year = tmp_path / "main.bean", tmp_path / "2024.bean"
    sold = _by_hand("", [_sale(20, OLD_LOT, 60)]).split("\n", 7)[-1]
    book.write_text(HEAD.format(method="STRICT") + VTI + 'include "2024.bean"\n' + sold)
    year.write_text("")

    answer = adding.answer(
        book, "transactions", {"rows": [_move(20, OLD_LOT, back=True), _move(20, OLD_LOT)]}, into=year
    )

    assert answer["written"] == 2
    assert year.read_text().index("Move 20 out") < year.read_text().index("Move 20 back")


def test_the_rows_book_in_another_file_of_the_ledger(tmp_path: Path) -> None:
    book, year = tmp_path / "main.bean", tmp_path / "2024.bean"
    book.write_text(HEAD.format(method="STRICT") + VTI + 'include "2024.bean"\n')
    year.write_text("")

    answer = adding.answer(book, "transactions", {"rows": [_sale(20, "{}", 32), SPLIT]}, into=year)

    assert answer["written"] == 2
    assert year.read_text().index("split") < year.read_text().index("Sell")


def _generated(seed: int) -> tuple[str, list[Any]]:
    """A one-day batch in an order that books: purchases, sales, transfers and splits of two funds."""
    chosen = random.Random(seed)
    held = {("Assets:Broker", "VTI"): [[20, Decimal("54.00"), "2024-02-01"]]}
    costs = iter(range(100, 200))
    rows: list[Any] = []
    for _ in range(4):
        account, fund = chosen.choice([key for key, lots in held.items() if lots] or [("Assets:Broker", "BND")])
        lots = held.setdefault((account, fund), [])
        kind = chosen.choice(["buy", "sell", "move", "split"]) if lots else "buy"
        if kind == "buy":
            fund, cost = chosen.choice(["VTI", "BND"]), next(costs)
            held.setdefault((account, fund), []).append([10, Decimal(f"{cost}.00"), DAY])
            rows.append(_buy(10, cost, commodity=fund, account=account))
            continue
        lot = chosen.choice(lots)
        units, cost, date = lot
        spec = f"{{{cost} USD, {date}}}"
        if kind == "sell":
            lots.remove(lot)
            rows.append(_sale(units, spec if lots else "{}", next(costs), commodity=fund, account=account))
        elif kind == "move":
            taker = "Assets:Other" if account == "Assets:Broker" else "Assets:Broker"
            lots.remove(lot)
            held.setdefault((taker, fund), []).append(lot)
            rows.append(_row("Move", f"{account} -{units} {fund} {spec}", f"{taker} {units} {fund} {spec}"))
        else:
            lot[:2] = [2 * units, cost / 2]
            new = f"{account} {2 * units} {fund} {{{cost / 2} USD, {date}}}"
            rows.append(_row("Split", f"{account} -{units} {fund} {spec}", new))
    return VTI, rows


def _outcomes(before: str, rows: list[Any]) -> list[dict[str, list[str]]]:
    """What the accounts hold in the end, for each order in which Beancount books the rows and none opens a short."""
    found: list[dict[str, list[str]]] = []
    for order in itertools.permutations(rows):
        entries, errors, _ = loader.load_string(_by_hand(before, list(order)))
        held = Inventory()
        for leg in (leg for entry in entries if isinstance(entry, Transaction) for leg in entry.postings if leg.cost):
            held.add_position(leg._replace(cost=leg.cost._replace(label=leg.account)))
            errors += [leg for lot in held if lot.units.number < 0]
        if not errors and (outcome := _balances(_by_hand(before, list(order)))) not in found:
            found.append(outcome)
    return found


@pytest.mark.parametrize("seed", range(40))
def test_a_generated_day_is_written_in_any_order(tmp_path: Path, seed: int) -> None:
    before, rows = _generated(seed)
    outcomes = _outcomes(before, rows)
    for order in (rows, rows[::-1], random.Random(seed).sample(rows, len(rows))):
        _, answer = _add(tmp_path, before, order)

        assert answer.get("written") == len(rows), ([row["narration"] for row in order], answer)
        # Two sales with `{}` can take each other's lot, and then either order books.
        if len(outcomes) == 1:
            assert _balances((tmp_path / "main.bean").read_text()) == outcomes[0]
