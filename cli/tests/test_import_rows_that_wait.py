"""Rows of an import that wait for one another are written from one file as from several (w1/812).

A broker shows a transfer as two rows, and the importer books each against a
transit account. A share of a lot of 30 for 3050.00 USD costs 101.6666..., so a
part of it is a lot only once the row ahead is written with its cost left to
booking. `bea import` asked the ledger for that row by row: the second transfer
was judged before the shares were there, and the file was refused with "the
cost of no lot". Now the rows are booked one after another before any load, so
a file of any length is one load, and each row that is written costs what its
broker says.
"""

from __future__ import annotations

import itertools
import random
import re
from decimal import ROUND_HALF_UP, Decimal
from fractions import Fraction
from pathlib import Path
from typing import Any

import pytest
from beancount import loader
from beancount.core.data import Transaction

from bea_engine import protocol
from bea_engine.ledger import adding, commit
from tests.test_import_day_order import _held
from tests.test_import_total_cost import IMPORTER, _import

BOOK = """option "operating_currency" "USD"
option "booking_method" "{method}"
2026-01-01 open Assets:Broker:Cash
2026-01-01 open Assets:Broker:Main
2026-01-01 open Assets:Broker:Ira
2026-01-01 open Assets:Broker:Kid
2026-01-01 open Assets:Broker:InTransit
2026-01-01 open Income:Gains
2026-01-09 * "Buy"
  Assets:Broker:Main  30 ACME {{0 # 3050.00 USD}}
  Assets:Broker:Cash
"""
SOLD = """{day} * "Sell"
  Assets:Broker:Main  -{units} ACME {{}} @ 120.00 USD
  Assets:Broker:Cash  {cash}.00 USD
  Income:Gains
"""
DAY = "2026-01-09"
METHODS = ("FIFO", "LIFO", "HIFO", "STRICT")


def _row(day: str, name: str, *legs: tuple[str, str, str | None, str | None]) -> str:
    """A transaction of these postings: the account, its shares, what they cost in all, and the day of their lot."""
    told = [
        f'("Assets:Broker:{account}", "{units}", "ACME", CostSpec(None, D("{total}"), "USD", '
        f"{f'datetime.date.fromisoformat({bought!r})' if bought else None}, None, None))"
        for account, units, total, bought in legs
    ]
    return f'("{day}", "{name}", {", ".join(told)})'


def _move(
    day: str, units: str, total: str, *, bought: str | None = DAY, source: str = "Main", to: str = "Ira", name: str = ""
) -> list[str]:
    """A transfer as the broker shows it: the row of the account that gives the shares, and of the one that takes them.

    The shares arrive with the day of their lot, as bea asks for. `bought` is what the rows say where they give some up.
    """
    return [
        _row(day, f"Out {name}", (source, f"-{units}", total, bought), ("InTransit", units, total, bought or DAY)),
        _row(day, f"In {name}", ("InTransit", f"-{units}", total, bought), (to, units, total, bought or DAY)),
    ]


def _sale(day: str, units: str, total: str, *, account: str = "Ira", price: str = "120.00") -> str:
    sold = _row(day, "Sell", (account, f"-{units}", total, DAY))
    cash = Decimal(units) * Decimal(price)
    return f'{sold[:-2]}, "{price}"), ("Assets:Broker:Cash", "{cash}", "USD"), ("Income:Gains",))'


def _buy(day: str, units: str, total: str, *, account: str = "Main") -> str:
    return f'{_row(day, "Buy", (account, units, total, None))[:-1]}, ("Assets:Broker:Cash", "-{total}", "USD"))'


def _ledger(folder: Path, method: str = "FIFO", more: str = "") -> Path:
    folder.mkdir(exist_ok=True)
    (folder / "total_cost_importer.py").write_text(IMPORTER)
    ledger = folder / "main.bean"
    ledger.write_text(BOOK.format(method=method) + more)
    return ledger


def _costs(ledger: Path) -> dict[str, tuple[str, str]]:
    """The shares that each account holds, and what they cost, to the cent."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert errors == []
    held: dict[str, list[Decimal]] = {}
    for entry in entries:
        for leg in entry.postings if isinstance(entry, Transaction) else ():
            if leg.cost is not None:
                of = held.setdefault(leg.account.rpartition(":")[2], [Decimal(0), Decimal(0)])
                of[0] += leg.units.number
                of[1] += leg.units.number * leg.cost.number
    return {account: (f"{units}", f"{cost:.2f}") for account, (units, cost) in held.items() if units}


def _told(ledger: Path, *rows: str) -> list[str]:
    before = ledger.read_bytes()
    with pytest.raises(protocol.LedgerError) as refused:
        _import(ledger, *rows)
    assert ledger.read_bytes() == before
    return refused.value.details


@pytest.fixture
def loads(monkeypatch: pytest.MonkeyPatch) -> list[int]:
    """How many rows each load of the ledger had."""
    counted: list[int] = []
    load = commit.validate_append

    def validate_append(file: Path, texts: list[str], **more: Any) -> list[str]:
        counted.append(len(texts))
        return load(file, texts, **more)

    monkeypatch.setattr(commit, "validate_append", validate_append)
    return counted


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize(
    ("transfers", "left"),
    [
        pytest.param(
            [_move("2026-06-09", "7", "711.67"), _move("2026-07-09", "4", "406.67")],
            # 30 shares cost 3050.00, so 7 cost 711.67, 4 cost 406.67 and the 19 that stay 1931.67.
            {"Main": ("19", "1931.67"), "Ira": ("11", "1118.33")},
            id="two",
        ),
        pytest.param(
            [
                _move("2026-06-09", "7", "711.67"),
                _move("2026-06-10", "7", "711.67", source="Ira", to="Kid"),
                _move("2026-06-11", "7", "711.67", source="Kid", to="Main"),
            ],
            {"Main": ("30", "3050.00")},
            id="around-and-back",
        ),
        pytest.param(
            [
                _move("2026-06-09", "7", "711.67"),
                _move("2026-06-09", "4", "406.67", to="Kid"),
                _move("2026-06-09", "2", "203.33", source="Kid"),
                [_sale("2026-06-09", "8", "813.33")],
            ],
            {"Main": ("19", "1931.67"), "Ira": ("1", "101.67"), "Kid": ("2", "203.33")},
            id="all-on-one-day",
        ),
    ],
)
def test_transfers_of_parts_of_a_lot_are_written_from_one_file_as_from_several(
    tmp_path: Path, loads: list[int], transfers: list[list[str]], left: dict[str, tuple[str, str]], method: str
) -> None:
    rows = [row for transfer in transfers for row in transfer]
    whole, apart = _ledger(tmp_path / "whole", method), _ledger(tmp_path / "apart", method)
    preview = _import(whole, *rows, apply=False)
    assert [row["status"] for row in preview["rows"]] == ["new"] * len(rows)
    assert loads == [len(rows)]
    assert _import(whole, *rows)["written"] == len(rows)
    for transfer in transfers:
        _import(apart, *transfer)

    assert _costs(whole) == left
    assert _held(whole) == _held(apart)


@pytest.mark.parametrize(
    ("method", "first", "rest", "left"),
    [
        # 8 shares cost 1000.01 and 16 cost 2000.03: those 8 and 2 of the 16 cost 1250.01, and 3 more of them 375.01.
        ("FIFO", "1250.01", "375.01", {"Kid": ("11", "1375.02"), "Ira": ("13", "1625.02")}),
        # 10 of the 16 cost 1250.02, and 3 more 375.01.
        ("LIFO", "1250.02", "375.01", {"Kid": ("11", "1375.02"), "Ira": ("13", "1625.02")}),
    ],
)
def test_rows_that_name_no_day_wait_as_well(
    tmp_path: Path, method: str, first: str, rest: str, left: dict[str, tuple[str, str]]
) -> None:
    """The account's method takes the lots: one and a part of the next, and then the rest of that one."""
    lots = "".join(
        f'{day} * "Buy"\n  Assets:Broker:Kid  {units} ACME {{0 # {cost} USD}}\n  Assets:Broker:Cash\n'
        for day, units, cost in (("2026-02-10", "8", "1000.01"), ("2026-02-11", "16", "2000.03"))
    )
    ledger = _ledger(tmp_path, method, lots)
    _import(
        ledger,
        *_move("2026-06-09", "10", first, bought=None, source="Kid"),
        *_move("2026-07-09", "3", rest, bought=None, source="Kid"),
    )
    assert _costs(ledger) == {"Main": ("30", "3050.00"), **left}


def test_however_many_rows_wait_for_one_another_it_is_one_load(tmp_path: Path, loads: list[int]) -> None:
    """Each transfer takes what the one before it brought: twelve rows deep, where six rounds were tried."""
    accounts = ["Main", "Ira", "Kid"]
    hops = [
        row
        for n in range(12)
        for row in _move(f"2026-06-{n + 1:02}", "7", "711.67", source=accounts[n % 3], to=accounts[(n + 1) % 3])
    ]
    ledger = _ledger(tmp_path, "STRICT")
    _import(ledger, *hops, _sale("2026-07-01", "3", "305.00", account="Main"))
    assert loads == [25]
    assert _costs(ledger) == {"Main": ("27", "2745.00")}


@pytest.mark.parametrize("newest_first", [False, True])
def test_a_day_with_its_purchase_transfers_and_sale_is_put_in_order(tmp_path: Path, newest_first: bool) -> None:
    """The order of the rows of a day and the form of each are found together (w1/800)."""
    day = [
        _buy("2026-06-09", "30", "4000.00"),
        *(
            row.replace(DAY, "2026-06-09")
            for row in [
                *_move("2026-06-09", "7", "933.33"),
                *_move("2026-06-09", "4", "533.33", to="Kid"),
                _sale("2026-06-09", "5", "666.67", price="140.00"),
            ]
        ),
    ]
    ledger = _ledger(tmp_path)
    done = _import(ledger, *(day[::-1] if newest_first else day))
    assert _costs(ledger) == {"Main": ("49", "5583.33"), "Ira": ("2", "266.67"), "Kid": ("4", "533.33")}
    assert any("rows 6, 5, 4, 3, 2, 1 of 2026-06-09" in note for note in done["notes"]) is newest_first


def test_the_account_that_takes_the_shares_may_stand_first(tmp_path: Path) -> None:
    june, july = _move("2026-06-09", "7", "711.67"), _move("2026-07-09", "4", "406.67")
    ledger = _ledger(tmp_path)
    done = _import(ledger, *june[::-1], *july[::-1])
    assert _costs(ledger) == {"Main": ("19", "1931.67"), "Ira": ("11", "1118.33")}
    assert any("rows 2, 1 of 2026-06-09; rows 4, 3 of 2026-07-09" in note for note in done["notes"])


def test_shares_that_leave_and_come_back_on_one_day_may_go_out_first(tmp_path: Path) -> None:
    """The row that brings the very lot in stands below the one that gives it up, where a part of it was there."""
    rows = [
        *_move("2026-06-09", "7", "711.67"),
        *_move("2026-06-10", "2", "203.33", source="Ira", to="Kid"),
        *_move("2026-06-10", "2", "203.33", source="Kid", to="Ira"),
    ]
    ledger = _ledger(tmp_path)
    done = _import(ledger, *rows)
    assert done["notes"] == []
    assert _costs(ledger) == {"Main": ("23", "2338.33"), "Ira": ("7", "711.67")}


def test_a_part_waits_for_its_own_arrival_and_not_for_another_part_of_the_lot(tmp_path: Path) -> None:
    """Parts of 37 shares for 3031.45 USD differ in the last of 28 digits, so Beancount keeps them as two lots: one of
    2 that leaves after both arrived could be either."""
    bought = "2026-06-09"
    rows = [
        *_move("2026-06-10", "13", "1065.10", bought=bought)[:1],
        *_move("2026-06-10", "2", "163.86", bought=bought),
    ]
    ledger = _ledger(tmp_path, "STRICT")
    done = _import(ledger, *rows[::-1], _buy(bought, "37", "3031.45"))
    assert _costs(ledger) == {"Main": ("52", "4852.48"), "InTransit": ("13", "1065.10"), "Ira": ("2", "163.86")}
    assert any("rows 2, 1, 3 of 2026-06-10" in note for note in done["notes"])


def test_shares_that_pass_an_account_twice_on_one_day_are_put_in_order(tmp_path: Path) -> None:
    """Each row waits for another: the same shares come to the transit account twice, and leave it twice."""
    there, back = (
        _move("2026-06-10", "7", "711.67", source="Ira", to="Kid"),
        _move("2026-06-10", "7", "711.67", source="Kid"),
    )
    rows = [*_move("2026-06-09", "7", "711.67"), *there, *back]
    ledger = _ledger(tmp_path)
    done = _import(ledger, *rows[::-1])
    assert _costs(ledger) == {"Main": ("23", "2338.33"), "Ira": ("7", "711.67")}
    assert any("rows 4, 3, 2, 1 of 2026-06-10" in note for note in done["notes"])


@pytest.mark.parametrize("newest_first", [False, True])
def test_a_transfer_at_the_basis_of_another_lot_is_named_alone(tmp_path: Path, newest_first: bool) -> None:
    """With the lots that are there once the others are written, and the row that waits for it told so."""
    rows = [
        *_move("2026-06-09", "7", "711.67"),
        *_move("2026-07-09", "4", "500.00"),
        *_move("2026-08-09", "5", "508.33", to="Kid"),
    ]
    wrong, waiting, later = (4, 3, 1) if newest_first else (3, 4, 6)
    said = _told(_ledger(tmp_path), *(rows[::-1] if newest_first else rows))

    assert said[0] == (
        f"Row {wrong}: No position matches -4 ACME {{0 # 500.00 USD, 2026-01-09}} in Assets:Broker:Main; it holds (23 "
        "ACME {101.6666666666666666666666667 USD, 2026-01-09}). The importer gives 500.00 USD as the cost of 4 ACME in "
        "Assets:Broker:Main, and 4 ACME of the lot of 2026-01-09 cost 406.67 USD."
    )
    # Short of the 4 shares, the transit account takes the later ones for them.
    first, last = sorted((waiting, later))
    assert said[1:] == [
        f"Rows {first} and {last} fail only because of row {wrong}. Correct row {wrong}, and change them only if they "
        "still fail then."
    ]


def test_a_row_at_the_right_cost_waits_for_the_transfer_at_a_wrong_one(tmp_path: Path) -> None:
    """It was told that its account holds no shares, and how to sell them from another."""
    rows = [*_move("2026-06-09", "7", "750.00"), _sale("2026-07-09", "3", "305.00"), _buy("2026-07-10", "3", "400.00")]
    said = _told(_ledger(tmp_path), *rows)
    assert [line.partition(":")[0] for line in said[:1]] == ["Row 1"]
    assert said[1:] == [
        "Row 2 fails only because of row 1. Correct row 1, and change row 2 only if it still fails then.",
        "Row 3 may fail only because of row 1. Correct row 1, and change row 3 only if it still fails then.",
    ]


def test_a_wrong_row_above_the_others_of_its_day_does_not_make_them_fail(tmp_path: Path) -> None:
    """Row 1 takes shares that are not there. What row 2 then brings in filled the gap that it left, and failed."""
    arrival = _move("2026-06-09", "7", "750.00")[1]
    said = _told(_ledger(tmp_path), arrival, _move("2026-06-09", "7", "711.67")[0])
    assert said == [
        "Row 1: No position matches -7 ACME {0 # 750.00 USD, 2026-01-09} in Assets:Broker:InTransit; it holds (7 ACME "
        "{101.6666666666666666666666667 USD, 2026-01-09}). The importer gives 750.00 USD as the cost of 7 ACME in "
        "Assets:Broker:InTransit, and 7 ACME of the lot of 2026-01-09 cost 711.67 USD."
    ]


def test_a_transfer_out_of_an_empty_account_is_named_and_not_the_row_above_it(tmp_path: Path) -> None:
    """Neither row books in any order. Newest first, the arrival was told to stand below the other one."""
    said = _told(_ledger(tmp_path), *_move("2026-06-09", "7", "711.67", bought=None, source="Kid")[::-1])
    assert said[0].startswith("Row 2: Assets:Broker:Kid holds no ACME on 2026-06-09")
    assert said[1:] == [
        "Row 1 fails only because of row 2. Correct row 2, and change row 1 only if it still fails then."
    ]


def test_a_sale_above_its_purchase_is_not_named_beside_a_wrong_one(tmp_path: Path) -> None:
    """The day is told of in the order in which the most of its rows book."""
    bought = "2026-06-09"
    rows = [_sale(bought, "7", "933.33", account="Main").replace(DAY, bought), _buy(bought, "30", "4000.00")]
    said = _told(_ledger(tmp_path), *rows, _sale(bought, "4", "500.00", account="Main"))
    assert [line.partition(":")[0] for line in said] == ["Row 3"]


def test_a_row_that_does_not_add_up_with_its_lot_left_open_does_not_book(tmp_path: Path) -> None:
    """2 shares bought for 95.22 USD and paid with 95.21 are booked at 95.21, which 3 for 1 leaves with a remainder."""
    splits = [
        _row(f"2026-06-{day}", "Split", ("Kid", f"-{old}", "95.22", "2026-06-09"), ("Kid", new, "95.22", "2026-06-09"))
        for day, old, new in ((10, "2", "6"), (11, "6", "18"))
    ]
    paid = _buy("2026-06-09", "2", "95.22", account="Kid").replace('"-95.22"', '"-95.21"')
    said = _told(_ledger(tmp_path), paid, *splits)
    assert said[0].startswith("Row 2: No position matches -2 ACME {0 # 95.22 USD, 2026-06-09} in Assets:Broker:Kid")
    assert said[1:] == [
        "Row 3 fails only because of row 2. Correct row 2, and change row 3 only if it still fails then."
    ]


def test_a_sale_at_the_basis_of_another_lot_is_not_tried_with_its_lot_left_open(
    tmp_path: Path, loads: list[int]
) -> None:
    """That would book, with another gain than the broker's. One load of the rows tells of it."""
    right, wrong = (
        _sale(f"2026-06-{day}", "4", total, account="Main") for day, total in ((10, "406.67"), (11, "500.00"))
    )
    said = _told(_ledger(tmp_path), right, wrong)
    assert [line.partition(":")[0] for line in said] == ["Row 2"]
    assert loads.count(2) == 1


def test_an_entry_of_the_ledger_among_the_rows_takes_another_lot_beside_them(tmp_path: Path, loads: list[int]) -> None:
    """The sale that the ledger has takes the January lot, until the file brings an older one in."""
    ledger = _ledger(tmp_path, more=SOLD.format(day="2026-03-09", units=30, cash=3600))
    rows = [
        _buy("2026-01-05", "30", "2000.00"),
        *_move("2026-06-09", "7", "711.67"),
        *_move("2026-07-09", "4", "406.67"),
    ]
    _import(ledger, *rows)
    assert _costs(ledger) == {"Main": ("19", "1931.67"), "Ira": ("11", "1118.33")}
    assert loads == [5]


def test_sales_that_the_ledger_has_among_the_rows_are_booked_in_turn_too(tmp_path: Path, loads: list[int]) -> None:
    """Each `{}` of the ledger takes what the transfer before it left, and decides what the next one takes."""
    lots = "".join(
        f'2026-01-{n + 10} * "Buy"\n  Assets:Broker:Main  10 ACME {{{{{1000 + 7 * n}.07 USD}}}}\n  Assets:Broker:Cash\n'
        for n in range(12)
    )
    sales = "".join(SOLD.format(day=f"2026-03-{day:02}", units=7, cash=840) for day in range(2, 21, 2))
    ledger = _ledger(tmp_path, more=lots + sales)
    # A transfer of 3 shares before each sale of 7 takes the first of January's 30 shares, and then those of each lot.
    costs = [Fraction(3050, 30)] * 30 + [Fraction(100007 + 700 * n, 1000) for n in range(12) for _ in range(10)]
    days = [DAY] * 30 + [f"2026-01-{n + 10}" for n in range(12) for _ in range(10)]
    rows = []
    for n in range(10):
        total, bought = str(_cents(sum(costs[:3], Fraction(0)))), days[0]
        rows += [
            row.replace(f"fromisoformat({DAY!r})", f"fromisoformat({bought!r})")
            for row in _move(f"2026-03-{2 * n + 1:02}", "3", total, bought=None)
        ]
        costs, days = costs[10:], days[10:]
    _import(ledger, *rows)
    assert loads == [20]
    assert _costs(ledger)["Main"] == ("50", f"{sum(costs, Fraction(0)):.2f}")


def test_a_row_that_takes_another_lot_in_the_load_is_not_written(
    tmp_path: Path, loads: list[int], monkeypatch: pytest.MonkeyPatch
) -> None:
    """The load of what would be written decides, also where booking the rows in turn says that each is right.

    Left open, row 2 sells the January shares for the 500.00 USD that it states, and no error tells of it.
    """
    monkeypatch.setattr(adding._RowsInTurn, "opened", lambda self, order, loaded: frozenset(self.left_open))
    right, wrong = (
        _sale("2026-06-09", "7", "711.67", account="Main"),
        _sale("2026-07-09", "4", "500.00", account="Main"),
    )
    said = _told(_ledger(tmp_path), right, wrong)
    assert [line.partition(":")[0] for line in said] == ["Row 2"]
    assert "4 ACME of the lot of 2026-01-09 cost 406.67 USD" in said[0]
    assert loads[:2] == [2, 2]


def test_rows_that_push_each_other_out_in_turn_come_to_an_end(
    tmp_path: Path, loads: list[int], monkeypatch: pytest.MonkeyPatch
) -> None:
    """Each load could show other rows to leave open. Once they are those of an earlier round, no more is asked."""
    turns = itertools.cycle([frozenset({0}), frozenset({1}), frozenset({0, 1})])
    monkeypatch.setattr(adding._RowsInTurn, "opened", lambda self, order, loaded: next(turns))
    rows = [_sale("2026-06-09", "7", "711.67", account="Main"), _sale("2026-07-09", "4", "406.67", account="Main")]
    ledger = _ledger(tmp_path)
    _import(ledger, *rows)
    assert loads == [2, 2, 2]
    assert _costs(ledger) == {"Main": ("19", "1931.67")}


def _cents(amount: Fraction) -> Decimal:
    return (Decimal(amount.numerator) / Decimal(amount.denominator)).quantize(Decimal("0.01"), ROUND_HALF_UP)


def _off(ledger: Path) -> list[str]:
    """The postings written at a total whose lots cost something else, as Beancount books the ledger."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert errors == []
    lots: dict[int, list[Any]] = {}
    for entry in entries:
        for leg in entry.postings if isinstance(entry, Transaction) else ():
            if leg.cost is not None:
                lots.setdefault(leg.meta["lineno"], []).append(leg)
    off = []
    for line, text in enumerate(ledger.read_text().splitlines(), 1):
        if stated := re.search(r"\{(?:0 )?# ([\d.]+) USD", text):
            took = sum(abs(leg.units.number) * leg.cost.number for leg in lots[line])
            if abs(took - Decimal(stated[1])) > Decimal("0.010001") * len(lots[line]):
                off.append(f"{text.strip()} takes {took:.4f}")
    return off


@pytest.mark.parametrize("seed", range(12))
def test_what_is_written_costs_what_each_row_states(tmp_path: Path, seed: int) -> None:
    """Lots at nearly one price, and rows that do not say which they mean: one that takes another lot than its own can
    make a later one wrong, and each of two can be right only without the other.

    Beancount itself books what is written at the totals that the rows state, by the cent for each lot. Without the
    rows that are refused, the others are written.
    """
    rng = random.Random(f"w1/812 {seed}")
    rows: list[str] = []
    lots = {"Main": [(DAY, 30, Fraction(3050, 30))], "Ira": [], "Kid": []}
    for day in (f"2026-03-{day:02}" for day in range(1, 29)):
        full = [name for name, held in lots.items() if held]
        if not full or rng.random() < 0.3:
            units = rng.randint(3, 40)
            paid = _cents(units * Fraction(rng.randint(10160, 10170), 100))
            rows.append(_buy(day, str(units), str(paid)))
            lots["Main"].append((day, units, Fraction(paid) / units))
            continue
        account = rng.choice(full)
        bought, held, cost = lot = rng.choice(lots[account])
        units = rng.randint(1, held)
        total = str(_cents(units * cost))
        lots[account].remove(lot)
        if units < held:
            lots[account].append((bought, held - units, cost))
        if rng.random() < 0.6:
            to = rng.choice([name for name in lots if name != account])
            moved = _move(day, str(units), total, bought=None, source=account, to=to)
            rows += [row.replace(f"fromisoformat({DAY!r})", f"fromisoformat({bought!r})") for row in moved]
            lots[to].append((bought, units, cost))
        else:
            sold = _sale(day, str(units), total, account=account)
            rows.append(sold.replace(f"datetime.date.fromisoformat({DAY!r})", "None"))
    if seed % 2:
        rows.reverse()

    ledger = _ledger(tmp_path, METHODS[seed % 3])
    while True:
        try:
            _import(ledger, *rows, duplicates="include")
            break
        except protocol.LedgerError as refused:
            named = {int(number) - 1 for line in refused.details for number in re.findall(r"^Row (\d+):", line)}
            assert named, refused.details
            rows = [row for at, row in enumerate(rows) if at not in named]
    assert len(rows) > 5
    assert _off(ledger) == []
