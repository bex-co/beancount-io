"""A `{}` that finds two lots, or none, in the file's order is written where another order of its day books it (w1/789).

The rows were judged in the order of the file, before the day was put in
order. A split written with `{}` finds one lot when it takes place, but two in
a broker file that lists the newest row first, with a later purchase above it.
A `{}` that is wrong in every order keeps the refusal of the file's order.
"""

from __future__ import annotations

import itertools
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
"""
HOOL = """
2024-02-01 * "Buy HOOL"
  Assets:Broker  20 HOOL {86.00 USD}
  Assets:Cash  -1720.00 USD
"""
TWO_LOTS = (
    HOOL
    + """
2024-03-01 * "Buy HOOL again"
  Assets:Broker  20 HOOL {90.00 USD}
  Assets:Cash  -1800.00 USD
"""
)
DAY = "2024-06-03"
METHODS = ["STRICT", "FIFO", "LIFO", "HIFO"]


def _row(narration: str, *legs: str, date: str = DAY) -> dict[str, Any]:
    return {"date": date, "narration": narration, "postings": [_leg(leg) for leg in legs]}


def _leg(text: str) -> dict[str, str]:
    return dict(zip(("account", "amount"), text.split(" ", 1), strict=False))


def _buy(units: int, cost: int, *, commodity: str = "HOOL", account: str = "Assets:Broker") -> dict[str, Any]:
    return _row(
        f"Buy {units} {commodity} at {cost}",
        f"{account} {units} {commodity} {{{cost}.00 USD}}",
        f"Assets:Cash -{units * cost}.00 USD",
    )


SPLIT = _row("Split", "Assets:Broker -20 HOOL {}", "Assets:Broker 40 HOOL {43.00 USD, 2024-02-01}")
SPLIT_OF_THE_DAY = _row("Split", "Assets:Broker -20 HOOL {}", f"Assets:Broker 40 HOOL {{58.00 USD, {DAY}}}")
RENAME = _row("HOOL is HOOX", "Assets:Broker -20 HOOL {}", "Assets:Broker 20 HOOX {86.00 USD, 2024-02-01}")
RETURNED = _row(
    "Return of capital",
    "Assets:Broker -20 HOOL {}",
    "Assets:Broker 20 HOOL {81.00 USD, 2024-02-01}",
    "Assets:Cash 100.00 USD",
)
RETURNED_BLANK = {**RETURNED, "postings": [*RETURNED["postings"][:2], {"account": "Assets:Cash"}]}
MOVE = _row("Move", "Assets:Broker -20 HOOL {}", "Assets:Other 20 HOOL {86.00 USD, 2024-02-01}")
MOVE_HALF = _row("Move half", "Assets:Broker -10 HOOL {}", "Assets:Other 10 HOOL {86.00 USD, 2024-02-01}")
MOVE_ALL = _row(
    "Move all",
    "Assets:Broker -40 HOOL {}",
    "Assets:Other 20 HOOL {86.00 USD, 2024-02-01}",
    "Assets:Other 20 HOOL {90.00 USD, 2024-03-01}",
)
SPLIT_HOOX = _row("HOOX split", "Assets:Broker -20 HOOX {}", "Assets:Broker 40 HOOX {43.00 USD, 2024-02-01}")
SPLIT_AAPL = _row("AAPL split", "Assets:Broker -30 AAPL {}", f"Assets:Broker 60 AAPL {{58.00 USD, {DAY}}}")
SELL_HOOX = _row(
    "Sell HOOX",
    "Assets:Broker -40 HOOX {43.00 USD, 2024-02-01} @ 50.00 USD",
    "Assets:Cash 2000.00 USD",
    "Income:Gains",
)

#: Days in the one order in which they book: what the ledger holds before, and the rows.
DAYS = {
    "split, then a purchase": (HOOL, [SPLIT, _buy(10, 45)]),
    "purchase, then its split": ("", [_buy(20, 116), SPLIT_OF_THE_DAY]),
    "split between two purchases": ("", [_buy(20, 116), SPLIT_OF_THE_DAY, _buy(10, 60)]),
    "ticker change, then a purchase": (HOOL, [RENAME, _buy(10, 45)]),
    "ticker change, split and all sold by name": (HOOL, [RENAME, SPLIT_HOOX, SELL_HOOX]),
    "return of capital, then a purchase": (HOOL, [RETURNED, _buy(10, 88)]),
    "moved, then a purchase in both accounts": (HOOL, [MOVE, _buy(10, 45), _buy(5, 46, account="Assets:Other")]),
    "half a lot moved, then a purchase": (HOOL, [MOVE_HALF, _buy(10, 45)]),
    "two lots moved whole, then a purchase": (TWO_LOTS, [MOVE_ALL, _buy(10, 45)]),
    "split, then two purchases": (HOOL, [SPLIT, _buy(10, 45), _buy(5, 46)]),
}


def _entries(text: str) -> list[Any]:
    entries, errors, _ = loader.load_string(text)
    assert not errors, errors
    return entries


def _balances(text: str) -> dict[str, list[str]]:
    held: dict[str, Inventory] = {}
    for entry in _entries(text):
        if isinstance(entry, Transaction):
            for posting in entry.postings:
                held.setdefault(posting.account, Inventory()).add_position(posting)
    return {account: sorted(map(str, lots)) for account, lots in held.items() if not lots.is_empty()}


def _text(rows: list[Any]) -> str:
    return "".join(
        f'\n{row["date"]} * "{row["narration"]}"\n'
        + "".join(f"  {leg['account']}  {leg.get('amount', '')}\n" for leg in row["postings"])
        for row in rows
    )


def _add(
    folder: Path, before: str, rows: list[Any], *, method: str = "STRICT", partial: bool = False, **options: Any
) -> tuple[str, dict[str, Any]]:
    """What the batch wrote, and the answer, whose keys are the same for a refusal."""
    book = folder / "main.bean"
    start = HEAD.format(method=method) + before
    book.write_text(start)
    try:
        answer = adding.answer(book, "transactions", {"rows": rows, "partial": partial}, **options)
    except protocol.LedgerError as error:
        answer = {"written": 0, "written_rows": [], "rejected_rows": [], **(error.result or {})}
        answer["details"] = error.details
    return book.read_text()[len(start) :], answer


@pytest.fixture
def loads(monkeypatch: pytest.MonkeyPatch) -> list[Path]:
    """Every load of a ledger."""
    seen: list[Path] = []
    load = managed_load.load_file

    def counted(file: Any, *args: Any, **kwargs: Any) -> Any:
        seen.append(Path(file))
        return load(file, *args, **kwargs)

    monkeypatch.setattr(managed_load, "load_file", counted)
    return seen


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize("day", DAYS)
def test_a_right_day_is_written_in_every_order_of_its_rows(tmp_path: Path, day: str, method: str) -> None:
    before, rows = DAYS[day]
    right = _balances(HEAD.format(method=method) + before + _text(rows))
    for order in itertools.permutations(rows):
        _, answer = _add(tmp_path, before, list(order), method=method)

        assert answer["written"] == len(rows), ([row["narration"] for row in order], answer)
        assert _balances((tmp_path / "main.bean").read_text()) == right


@pytest.mark.parametrize("method", ["LIFO", "HIFO"])
def test_a_split_of_the_lot_that_the_method_takes_is_written_below_a_purchase(tmp_path: Path, method: str) -> None:
    """The account takes the later and dearer of its two lots, until it buys another one that is both."""
    split = _row("Split", "Assets:Broker -20 HOOL {}", "Assets:Broker 40 HOOL {45.00 USD, 2024-03-01}")

    _, answer = _add(tmp_path, TWO_LOTS, [_buy(10, 95), split], method=method)

    assert answer["written"] == 2
    held = _balances((tmp_path / "main.bean").read_text())
    assert "40 HOOL {45.00 USD, 2024-03-01}" in held["Assets:Broker"]
    assert "20 HOOL {86.00 USD, 2024-02-01}" in held["Assets:Broker"]


def test_a_put_sold_that_day_at_a_stated_cost_is_a_short_to_write(tmp_path: Path) -> None:
    put = _row("STO put", "Assets:Broker -1 PUT {150.00 USD} @ 150.00 USD", "Assets:Cash 150.00 USD")

    _, answer = _add(tmp_path, HOOL, [put, _buy(10, 45), SPLIT])

    assert answer["written"] == 3
    assert "-1 PUT {150.00 USD, 2024-06-03}" in _balances((tmp_path / "main.bean").read_text())["Assets:Broker"]


def test_the_split_shares_and_the_purchase_after_it_are_two_lots(tmp_path: Path) -> None:
    """20 HOOL at 86.00 are 40 at 43.00, and 10 bought at 45.00 are beside them."""
    _add(tmp_path, HOOL, [_buy(10, 45), SPLIT])

    held = _balances((tmp_path / "main.bean").read_text())
    assert held["Assets:Broker"] == ["10 HOOL {45.00 USD, 2024-06-03}", "40 HOOL {43.00 USD, 2024-02-01}"]


def test_rows_that_book_as_listed_keep_their_order(tmp_path: Path) -> None:
    rows = [SPLIT, _buy(10, 45), _buy(5, 46, account="Assets:Other")]

    written, _ = _add(tmp_path, HOOL, rows)

    assert [written.index(row["narration"]) for row in rows] == sorted(written.index(row["narration"]) for row in rows)


def test_a_file_that_lists_the_newest_first_is_written_turned_around(tmp_path: Path, loads: list[Path]) -> None:
    """Also the sale of the day that takes the lot it took then, and rows of other days stay in their places."""
    sale = _row("Sell", "Assets:Broker -40 HOOL {} @ 44.00 USD", "Assets:Cash 1760.00 USD", "Income:Gains")
    rows = [{**_buy(5, 50), "date": "2024-06-04"}, _buy(10, 45), sale, SPLIT, {**_buy(1, 80), "date": "2024-05-01"}]
    rows[-1]["postings"][0]["account"] = "Assets:Other"

    written, answer = _add(tmp_path, HOOL, rows)

    assert answer["written"] == len(rows)
    order = ["Buy 5 HOOL", "Split", "Sell", "Buy 10 HOOL", "Buy 1 HOOL"]
    assert sorted(order, key=written.index) == order
    assert _balances((tmp_path / "main.bean").read_text())["Income:Gains"] == ["-40.00 USD"]
    assert len(loads) <= 6


# What is wrong in every order.

BUSY = [_buy(10, 200 + n) for n in range(12)]
WHOLE = (
    "Row {row}, postings.0: 'Assets:Broker -20 HOOL {{}}' gives up HOOL that Assets:Broker takes back at cost, as a "
    "split does, with a {{}}, which STRICT booking matches only to an account's one lot or its whole holding, and "
    "Assets:Broker holds {lots} HOOL lots. For a split, name the lot on the old units and its date on the new ones: "
    "'Assets:Broker -20 HOOL {{86.00 USD, 2024-02-01}}' and 'Assets:Broker 40 HOOL {{43.00 USD, 2024-02-01}}'."
)


@pytest.mark.parametrize("partial", [False, True], ids=["atomic", "partial"])
@pytest.mark.parametrize("traded", [False, True], ids=["others trade another fund", "others trade the fund"])
@pytest.mark.parametrize("place", ["alone", "first", "last"])
def test_an_ambiguous_split_is_refused_in_the_words_and_the_load_of_the_file_order(
    tmp_path: Path, loads: list[Path], place: str, traded: bool, partial: bool
) -> None:
    others = [] if place == "alone" else BUSY if traded else [_buy(10, 200 + n, commodity="VTI") for n in range(12)]
    rows = [SPLIT, *others] if place != "last" else [*others, SPLIT]

    _, answer = _add(tmp_path, TWO_LOTS, rows, partial=partial)

    row = rows.index(SPLIT)
    assert answer["rejected_rows"] == [row]
    assert answer["written"] == (len(others) if partial else 0)
    lots = 2 + (len(others) if traded and place == "last" else 0)
    assert answer["details"][0] == WHOLE.format(row=row + 1, lots=lots)
    if not partial:
        assert len(loads) == 1


@pytest.mark.parametrize(
    ("method", "ledger", "there"),
    [
        ("FIFO", TWO_LOTS, "{45.00 USD, 2024-03-01}"),
        ("LIFO", TWO_LOTS, "{43.00 USD, 2024-02-01}"),
        ("HIFO", TWO_LOTS, "{43.00 USD, 2024-02-01}"),
        ("HIFO", TWO_LOTS.replace("90.00", "80.00"), "{40.00 USD, 2024-03-01}"),
    ],
)
def test_a_split_of_the_lot_that_the_method_never_takes_first_is_not_searched_for(
    tmp_path: Path, loads: list[Path], method: str, ledger: str, there: str
) -> None:
    split = _row("Split", "Assets:Broker -20 HOOL {}", f"Assets:Broker 40 HOOL {there}")
    trades = [_buy(10, 45 + n) for n in range(6)]

    _, answer = _add(tmp_path, ledger, [*trades, split, *trades], method=method)

    assert answer["rejected_rows"] == [6]
    assert f"which {method} booking fills from" in answer["details"][0]
    assert len(loads) == 1


def test_a_lot_that_the_batch_bought_the_day_before_is_there_in_every_order(tmp_path: Path, loads: list[Path]) -> None:
    before = {**_buy(10, 45), "date": "2024-05-31"}

    _, answer = _add(tmp_path, HOOL, [_buy(10, 46), SPLIT, before])

    assert answer["rejected_rows"] == [1]
    assert len(loads) == 1


def test_a_split_sent_twice_in_a_day_of_trades_is_searched_for_no_longer_than_it_is_worth(
    tmp_path: Path, loads: list[Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    """No order books both, and the units alone do not say so."""
    trades = [
        row
        for n in range(4)
        for row in (
            _buy(10, 200 + n),
            _row(
                f"Sell {n}",
                f"Assets:Broker -10 HOOL {{{200 + n}.00 USD}} @ 210.00 USD",
                "Assets:Cash 2100.00 USD",
                "Income:Gains",
            ),
        )
    ]
    rows = [SPLIT, SPLIT, *trades][::-1]
    _, unlimited = _add(tmp_path, HOOL, rows)
    spent = len(loads)
    loads.clear()
    monkeypatch.setattr(adding, "_ROWS_FOR_OPEN_COSTS", 100)

    _, answer = _add(tmp_path, HOOL, rows)

    assert len(loads) <= 26 < spent <= 210
    assert answer["written"] == unlimited["written"] == 0
    assert answer["details"] == unlimited["details"]


def test_a_right_split_beside_a_wrong_one_is_not_blamed(tmp_path: Path) -> None:
    """The order in which the right one books is kept, and the rows of the batch are named by their places in it."""
    other = _row("Other", "Assets:Other -20 VTI {}", "Assets:Other 40 VTI {43.00 USD, 2024-02-01}")
    lots = TWO_LOTS.replace("Assets:Broker", "Assets:Other").replace("HOOL", "VTI")

    written, answer = _add(tmp_path, HOOL + lots, [_buy(10, 45), other, SPLIT], partial=True)

    assert answer["rejected_rows"] == [1]
    assert ["'Assets:Other -20 VTI {}'" in line for line in answer["details"]] == [True]
    assert answer["written_rows"] == [0, 2]
    assert written.index("Split") < written.index("Buy 10 HOOL")


BARE = _row("Sell", "Assets:Broker -5 HOOL @ 90.00 USD", "Assets:Cash 450.00 USD")


@pytest.mark.parametrize(
    ("wrong", "said"),
    [
        ([SPLIT_AAPL, _buy(20, 116, commodity="AAPL")], "'Assets:Broker -30 AAPL {}' names no cost"),
        ([BARE], "Assets:Broker -5 HOOL @ 90.00 USD"),
    ],
    ids=["a split of more than was bought", "a sale for a price alone"],
)
def test_a_row_that_no_order_books_does_not_hold_up_another(tmp_path: Path, wrong: list[Any], said: str) -> None:
    rows = [_buy(10, 45), *wrong, SPLIT]

    _, refused = _add(tmp_path, HOOL, rows)
    _, partial = _add(tmp_path, HOOL, rows, partial=True)

    assert refused["written"] == 0
    assert refused["rejected_rows"] == partial["rejected_rows"] == [1]
    assert [said in line for line in refused["details"]] == [True]
    assert partial["written_rows"] == [0, *range(2, len(rows))]


def _refused_as_listed(folder: Path, before: str, rows: list[Any], said: str) -> dict[str, Any]:
    written, answer = _add(folder, before, rows)
    assert (written, answer["written"]) == ("", 0)
    assert said in " ".join(answer["details"])
    return answer


def test_a_row_sent_twice_is_not_written_as_a_short(tmp_path: Path) -> None:
    """Turned around, the second exercise finds no shares left, and booking opens a short at the cost of the others."""
    given = _row(
        "Exercise",
        "Assets:Broker -20 HOOL {}",
        "Assets:Broker 200 AAPL {10.10 USD}",
        "Assets:Cash -300.00 USD",
    )
    returned = _row(
        "Return",
        "Assets:Broker -200 AAPL {}",
        f"Assets:Broker 200 AAPL {{9.10 USD, {DAY}}}",
        "Assets:Cash 200.00 USD",
    )

    answer = _refused_as_listed(
        tmp_path, "", [returned, given, given, _buy(20, 86)], "'Assets:Broker -200 AAPL {}' names no cost"
    )

    assert answer["rejected_rows"] == [0]


def test_the_split_of_a_purchase_left_out_is_not_written_as_a_short(tmp_path: Path) -> None:
    """20 HOOX that nothing brings in, beside a split that has an order."""
    other = _row("HOOX split", "Assets:Broker -20 HOOX {}", f"Assets:Broker 40 HOOX {{25.00 USD, {DAY}}}")
    moved = _row("Moved", "Assets:Broker -40 HOOX {}", f"Assets:Other 40 HOOX {{25.00 USD, {DAY}}}")

    _refused_as_listed(
        tmp_path, "", [moved, other, SPLIT_OF_THE_DAY, _buy(20, 116)], "'Assets:Broker -20 HOOL {}' names no cost"
    )


def test_a_return_of_capital_with_its_cash_left_blank_is_written_below_a_purchase(tmp_path: Path) -> None:
    _, answer = _add(tmp_path, HOOL, [_buy(10, 88), RETURNED_BLANK])

    assert answer["written"] == 2
    held = _balances((tmp_path / "main.bean").read_text())
    assert held["Assets:Cash"] == ["-2500.00 USD"]  # 1,720.00 and 880.00 paid, 100.00 back.


def test_a_right_split_is_not_blamed_for_another_row_that_fails(tmp_path: Path) -> None:
    """A cost typed wrong, in the purchase that the split and the return of capital above it are about."""
    typo = _row("Buy 20 HOOL", "Assets:Broker 20 HOOL {916.00 USD}", "Assets:Cash -2320.00 USD")
    returned = _row(
        "Return of capital",
        "Assets:Broker -40 HOOL {}",
        f"Assets:Broker 40 HOOL {{53.00 USD, {DAY}}}",
        "Assets:Cash 200.00 USD",
    )

    _, answer = _add(tmp_path, "", [returned, SPLIT_OF_THE_DAY, typo])

    assert answer["written"] == 0
    assert answer["rejected_rows"] == [2]


def test_a_blank_amount_does_not_hide_that_another_lot_was_taken(tmp_path: Path) -> None:
    """A return of capital on a lot sold before balances with the lot that is left, its cash made up to fit."""
    gone = _row(
        "Sell", "Assets:Broker -20 HOOL {86.00 USD} @ 95.00 USD", "Assets:Cash 1900.00 USD", "Income:Gains"
    )  # fmt: skip

    _refused_as_listed(tmp_path, TWO_LOTS, [RETURNED_BLANK, gone], "2 HOOL lots")


def test_an_account_that_fills_no_open_cost_is_not_searched(tmp_path: Path, loads: list[Path]) -> None:
    _, answer = _add(tmp_path, HOOL, [_buy(10, 45), SPLIT], method="NONE")

    assert answer["written"] == 0
    assert "which NONE booking never fills from a held lot" in answer["details"][0]
    assert len(loads) == 1


def test_a_leg_with_a_price_and_no_cost_is_wrong_wherever_it_stands(tmp_path: Path, loads: list[Path]) -> None:
    _, answer = _add(tmp_path, HOOL, [_buy(10, 45), BARE])

    assert answer["rejected_rows"] == [1]
    assert len(loads) == 1


# What else the write is asked for.


def test_a_row_refused_for_its_shape_is_left_out_of_the_order(tmp_path: Path) -> None:
    bad = {"date": "2024-13-03", "narration": "No such month", "postings": []}

    _, refused = _add(tmp_path, HOOL, [_buy(10, 45), bad, SPLIT])
    written, partial = _add(tmp_path, HOOL, [_buy(10, 45), bad, SPLIT], partial=True)

    assert (refused["written"], refused["rejected_rows"]) == (0, [1])
    assert partial["written_rows"] == [0, 2]
    assert written.index("Split") < written.index("Buy 10 HOOL")


@pytest.mark.parametrize("ambiguous", [False, True], ids=["right", "ambiguous in every order"])
def test_a_ledger_with_errors_of_its_own(tmp_path: Path, ambiguous: bool) -> None:
    before = (TWO_LOTS if ambiguous else HOOL) + "\n2024-03-02 balance Assets:Cash  1.00 USD\n"

    _, answer = _add(tmp_path, before, [_buy(10, 45), SPLIT], allow_errors=True)

    assert (answer["written"], answer.get("rejected_rows", [])) == ((0, [1]) if ambiguous else (2, []))


@pytest.mark.parametrize("ambiguous", [False, True], ids=["right", "ambiguous in every order"])
def test_rows_written_to_another_file(tmp_path: Path, ambiguous: bool) -> None:
    (tmp_path / "2024.bean").write_text("; the year\n")
    before = 'include "2024.bean"\n' + (TWO_LOTS if ambiguous else HOOL)

    _, answer = _add(tmp_path, before, [_buy(10, 45), SPLIT], into=tmp_path / "2024.bean")

    assert answer["written"] == (0 if ambiguous else 2)
    if not ambiguous:
        text = (tmp_path / "2024.bean").read_text()
        assert text.index("Split") < text.index("Buy 10 HOOL")


def test_a_purchase_that_books_behind_the_rows_does_not_make_the_split_ambiguous(tmp_path: Path) -> None:
    """One further down another file of the ledger, on the day of the split, whose lot is not there yet."""
    (tmp_path / "2024.bean").write_text("\n" * 200 + _text([_buy(10, 45)]))

    _, answer = _add(tmp_path, 'include "2024.bean"\n' + HOOL, [_buy(5, 46), SPLIT])

    assert answer["written"] == 2


@pytest.mark.parametrize("lot", ["{90.00 USD}", "{2024-03-01}"])
def test_two_lots_less_the_one_that_a_sale_names_leave_the_lot_of_the_split(tmp_path: Path, lot: str) -> None:
    sale = _row(
        "Sell", f"Assets:Broker -20 HOOL {lot} @ 95.00 USD", "Assets:Cash 1900.00 USD", "Income:Gains"
    )  # fmt: skip

    _, answer = _add(tmp_path, TWO_LOTS, [_buy(10, 45), SPLIT, sale])

    assert answer["written"] == 3
    assert _balances((tmp_path / "main.bean").read_text())["Income:Gains"] == [f"{Decimal(-100):.2f} USD"]
