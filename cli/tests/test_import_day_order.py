"""A broker's file that lists the newest row first is imported when units came in and went out on one day (w1/800).

Beancount books the rows of one date as they stand. The file of a vest and the
sale for its tax was refused, with the advice to record an opening lot that the
next row brings, and a day trade was booked as a short, its gain in no report.
Such rows are written in the one order in which all of them book. Everything
else is appended as the file lists it.

`bea ingest extract` and Beangulp's golden files sort the rows of a date by line
number, whatever order the importer returns. The `sort` that the guide and the
importer skill print for this is taken from their text and run (w1/804).
"""

from __future__ import annotations

import datetime
import json
import re
import subprocess
import textwrap
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from beancount import loader
from beancount.core.data import Event, Transaction, new_metadata
from typer.testing import CliRunner

from bea_engine import importing, managed_load, protocol, report
from bea_engine.ledger import commit
from cli.main import app
from tests.test_import_source_facts import _bea

IMPORTER = """from beancount.parser import parser
class Broker:
    name = "broker"
    def identify(self, file): return str(file).endswith(".statement")
    def account(self, file): return "Assets"
    def extract(self, file, existing_entries=None):
        entries, errors, _ = parser.parse_file(str(file))
        assert not errors, errors
        return sorted(entries, key=lambda entry: entry.meta["lineno"])
CONFIG = [Broker()]
"""
HEAD = """option "operating_currency" "USD"
option "booking_method" "{method}"
2026-01-01 open Assets:Cash
2026-01-01 open Assets:Broker
2026-01-01 open Assets:Other
2026-01-01 open Income:Vests
2026-01-01 open Income:Gains
2026-01-01 open Expenses:Food
2026-01-01 open Equity:Opening-Balances
"""
DAY = "2026-05-15"
OLD_LOT = '2026-05-01 * "Old"\n  Assets:Broker  50 ACME {110.00 USD}\n  Assets:Cash\n'


def _row(name: str, *legs: str, date: str = DAY) -> str:
    return f'{date} * "{name}"\n' + "".join(f"  {leg}\n" for leg in legs)


def _in(name: str, units: str, cost: str, *, date: str = DAY, account: str = "Assets:Broker", of: str = "ACME") -> str:
    return _row(name, f"{account}  {units} {of} {{{cost} USD}}", "Income:Vests", date=date)


def _sale(
    name: str,
    units: str,
    cost: str = "",
    *,
    price: str = "131.50",
    date: str = DAY,
    account: str = "Assets:Broker",
    of: str = "ACME",
) -> str:
    cash = Decimal(units) * Decimal(price)
    return _row(
        name,
        f"{account}  -{units} {of} {{{f'{cost} USD' if cost else ''}}} @ {price} USD",
        f"Assets:Cash  {cash} USD",
        "Income:Gains",
        date=date,
    )


def _bank(name: str, *, date: str = DAY) -> str:
    return _row(name, "Assets:Cash  -5.00 USD", "Expenses:Food  5.00 USD", date=date)


VEST, TAX = _in("Vest", "91", "130.00"), _sale("Tax", "34", "130.00")
WITHHELD = _row("Withheld", "Assets:Broker  -34 ACME {130.00 USD} @ 130.00 USD", "Expenses:Food  4420.00 USD")
BUY, SELL = _in("Buy", "20", "130.00"), _sale("Sell", "20", "130.00")


def _ledger(folder: Path, method: str = "STRICT", more: str = "") -> Path:
    folder.mkdir(exist_ok=True)
    (folder / "day_order_importer.py").write_text(IMPORTER)
    ledger = folder / "main.bean"
    ledger.write_text(HEAD.format(method=method) + more)
    return ledger


def _import(ledger: Path, rows: list[str], *, file: str = "a", **options: Any) -> dict[str, Any]:
    source = ledger.with_name(f"{file}.statement")
    source.write_text("\n".join(rows))
    config = ledger.with_name("day_order_importer.py")
    return importing.answer(ledger, source, config=config, **{"apply": True, "duplicates": "include", **options})


def _refused(ledger: Path, rows: list[str], **options: Any) -> list[str]:
    before = ledger.read_bytes()
    with pytest.raises(protocol.LedgerError) as refused:
        _import(ledger, rows, **options)
    assert ledger.read_bytes() == before
    return refused.value.details


def _written(ledger: Path) -> list[str]:
    """The names of the transactions, as the file has them, and the keywords of its other directives."""
    text = ledger.read_text().split("open Equity:Opening-Balances\n", 1)[-1]
    return [name or word for word, name in re.findall(r'^\d{4}-\d\d-\d\d (\S+)(?: "([^"]*)")?', text, re.M)]


def _held(ledger: Path) -> dict[str, list[str]]:
    """The lots of each account but cash and equity."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert not errors, errors
    held: dict[tuple[str, str], Decimal] = {}
    for entry in entries:
        for leg in entry.postings if isinstance(entry, Transaction) else ():
            if leg.cost is not None:
                key = leg.account, f"{leg.units.currency} {leg.cost.number:.2f} {leg.cost.date}"
                held[key] = held.get(key, Decimal(0)) + leg.units.number
    lots: dict[str, list[str]] = {}
    for (account, lot), units in sorted(held.items()):
        if units:
            lots.setdefault(account, []).append(f"{units} {lot}")
    return lots


def _gains(ledger: Path) -> list[tuple[str, str]]:
    """The units and the gain of each sale that the report of the gains knows."""
    sold = report.answer(ledger, "capital-gains")["rows"]
    return [(str(row["quantity"]["number"]), f"{row['gain']['number']:.2f}") for row in sold]


def _ids(ledger: Path) -> dict[str, str]:
    entries, _, _ = loader.load_file(str(ledger))
    return {entry.narration: entry.meta["import-id"] for entry in entries if "import-id" in entry.meta}


@pytest.fixture
def loads(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    seen: list[str] = []
    real = managed_load.load_file

    def counting(path: Any, *args: Any, **kwargs: Any) -> Any:
        seen.append(str(path))
        return real(path, *args, **kwargs)

    monkeypatch.setattr(managed_load, "load_file", counting)
    return seen


@pytest.mark.parametrize("method", ["STRICT", "FIFO", "LIFO", "HIFO"])
@pytest.mark.parametrize("cost", ["130.00", ""], ids=["cost", "open"])
def test_a_vest_listed_below_the_sale_for_its_tax_is_written_above_it(tmp_path: Path, method: str, cost: str) -> None:
    rows = [_sale("Tax", "34", cost), VEST]
    preview = _import(_ledger(tmp_path / "preview", method), rows, apply=False)
    ledger = _ledger(tmp_path / "books", method)
    answer = _import(ledger, rows)

    assert _written(ledger) == ["Vest", "Tax"]
    assert _held(ledger) == {"Assets:Broker": ["57 ACME 130.00 2026-05-15"]}
    assert _gains(ledger) == [("34", "51.00")]
    # The preview keeps the rows and the numbers of the file, and the diff has what is written.
    for shown in (preview, answer):
        assert [(row["row"], row["narration"], row["status"]) for row in shown["rows"]] == [
            (1, "Tax", "new"),
            (2, "Vest", "new"),
        ]
        assert shown["ready"] == 2 and not shown["validation_errors"]
        assert shown["diff"].index('"Vest"') < shown["diff"].index('"Tax"')
        assert [note for note in shown["notes"] if "another order" in note] == [
            "Some rows are written in another order than the file lists them, since a row that gives units up has to "
            "stand below the one that brings them in: rows 2, 1 of 2026-05-15."
        ]
    assert preview["written"] == 0 and answer["written"] == 2


@pytest.mark.parametrize("cost", ["130.00", ""], ids=["cost", "open"])
def test_a_day_trade_is_a_sale_of_what_was_bought_and_not_a_short(tmp_path: Path, cost: str) -> None:
    ledger = _ledger(tmp_path)

    _import(ledger, [_sale("Sell", "20", cost), BUY])

    assert _written(ledger) == ["Buy", "Sell"]
    assert _gains(ledger) == [("20", "30.00")]
    assert _held(ledger) == {}


def test_a_day_of_many_trades_is_turned_around_whole(tmp_path: Path, loads: list[str]) -> None:
    """Too many orders to try them all: no sale has two lots to choose from, so any order that books is right."""
    trades = [(_in(f"B{n}", "5", f"1{n}.00"), _sale(f"S{n}", "5", f"1{n}.00")) for n in range(10, 22)]
    ledger = _ledger(tmp_path / "newest")

    _import(ledger, [row for trade in trades for row in trade][::-1])

    assert _written(ledger) == [name for n in range(10, 22) for name in (f"B{n}", f"S{n}")]
    assert len(loads) == 3, loads  # One more, for the order that is written.

    # A file in no order at all books neither way: its purchases go first.
    ledger = _ledger(tmp_path / "mixed")
    _import(ledger, [row for n, trade in enumerate(trades) for row in trade[:: -1 if n % 2 else 1]])
    assert _written(ledger) == [f"{side}{n}" for side in "BS" for n in range(10, 22)]

    # An open sale may have a choice that was not tried, so the file has to say it.
    newest = [row for trade in trades for row in trade[::-1]]
    choice = [MANY_WAYS[2], MANY_WAYS[0], MANY_WAYS[1]]
    said = _refused(_ledger(tmp_path / "open"), [*newest[:12], *choice, *newest[12:]])
    assert said[-1].startswith("Rows 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12 and 15 more of 2026-05-15 trade the same")


def test_the_ids_are_those_of_the_file_so_neither_order_is_imported_twice(tmp_path: Path) -> None:
    newest, oldest = _ledger(tmp_path / "newest"), _ledger(tmp_path / "oldest")
    # Equal rows are told apart by their place among each other.
    rows = [_sale("Sell", "10", "130.00"), _in("Buy", "5", "130.00"), _in("Buy", "5", "130.00")]
    _import(newest, rows)
    _import(oldest, rows[::-1])

    assert _written(newest) == _written(oldest) == ["Buy", "Buy", "Sell"]
    assert sorted(re.findall("import-id: .*", newest.read_text())) == sorted(
        re.findall("import-id: .*", oldest.read_text())
    )
    later = [_sale("Later", "1", "130.00", date="2026-05-20"), _in("Again", "9", "130.00", date="2026-05-20")]
    for ledger in (newest, oldest):
        written = ledger.read_bytes()
        for order, file in ((rows, "b"), (rows[::-1], "c")):
            again = _import(ledger, order, file=file, duplicates="review")
            assert (again["written"], again["duplicates"], again["possible_duplicates"]) == (0, 3, 0)
        assert ledger.read_bytes() == written
        overlapping = _import(ledger, [*later, *rows], file="d", duplicates="review")
        assert (overlapping["written"], overlapping["duplicates"]) == (2, 3)
        assert _written(ledger)[-2:] == ["Again", "Later"]


@pytest.mark.parametrize("method", ["STRICT", "FIFO", "LIFO", "HIFO"])
@pytest.mark.parametrize("cost", ["130.00", ""], ids=["cost", "open"])
def test_beside_an_older_lot_the_sale_takes_the_lot_that_the_order_of_trading_gives(
    tmp_path: Path, method: str, cost: str
) -> None:
    # More than the older lot has, so that the sale does not book above the vest; at `{}` it is of all that is held.
    units = "34" if cost else "141"
    rows = [_sale("Tax", units, cost), VEST]
    newest, oldest = _ledger(tmp_path / "newest", method, OLD_LOT), _ledger(tmp_path / "oldest", method, OLD_LOT)
    _import(newest, rows)
    _import(oldest, rows[::-1])

    assert _held(newest) == _held(oldest)
    assert _gains(newest) == _gains(oldest)
    assert _written(newest) == ["Old", "Vest", "Tax"]


@pytest.mark.parametrize("method", ["STRICT", "FIFO", "LIFO", "HIFO"])
def test_shares_withheld_at_the_price_of_the_vest_are_taken_from_it(tmp_path: Path, method: str) -> None:
    """With no gain they read as a short that the vest covers, which no order opens beside an older lot."""
    # The dates of the file go forward, so it does not say that a day goes back.
    earlier = _in("Earlier", "5", "100.00", date="2026-05-04")
    ledger = _ledger(tmp_path / "vest", method, OLD_LOT)
    _import(ledger, [earlier, WITHHELD, VEST, _sale("Sell", "10", "130.00")])

    assert _written(ledger) == ["Old", "Earlier", "Vest", "Withheld", "Sell"]
    assert _held(ledger)["Assets:Broker"][-1] == "47 ACME 130.00 2026-05-15"

    # What was sold short cannot be: a cover that books a gain is no purchase.
    short = _row("Short", "Assets:Broker  -20 ACME {130.00 USD} @ 130.00 USD", "Assets:Cash  2600.00 USD")
    cover = _row(
        "Cover", "Assets:Broker  20 ACME {130.00 USD} @ 120.00 USD", "Assets:Cash  -2400.00 USD", "Income:Gains"
    )
    said = _refused(_ledger(tmp_path / "short", method, OLD_LOT), [short, cover])
    assert "stand above" not in " ".join(said)


def test_a_transfer_a_split_and_a_reinvested_dividend_stand_above_what_needs_them(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, more=OLD_LOT)
    rows = [
        _sale("Sell the rest", "80.5", date="2026-05-20", account="Assets:Other"),
        _in("Dividend", "0.5", "120.00", date="2026-05-20", account="Assets:Other"),
        _sale("Sell some", "20", "55.00", account="Assets:Other"),
        _row(
            "Transfer",
            "Assets:Broker  -100 ACME {55.00 USD, 2026-05-01}",
            "Assets:Other  100 ACME {55.00 USD, 2026-05-01}",
        ),
        _row(
            "Split",
            "Assets:Broker  -50 ACME {110.00 USD, 2026-05-01}",
            "Assets:Broker  100 ACME {55.00 USD, 2026-05-01}",
        ),
    ]

    _import(ledger, rows)

    assert _written(ledger) == ["Old", "Dividend", "Sell the rest", "Split", "Transfer", "Sell some"]
    assert _held(ledger) == {}
    assert _gains(ledger) == [("20", "1530.00"), ("80", "6120.00"), ("0.5", "5.75")]


def test_the_other_rows_stay_where_the_file_has_them(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    rows = [
        "2026-05-16 balance Assets:Broker  57 ACME\n",
        _bank("Lunch"),
        TAX,
        "2026-05-15 price ACME  131.00 USD\n",
        '2026-05-15 note Assets:Broker "Vested"\n',
        _in("Another stock", "3", "10.00", of="VTI"),
        _in("More of it", "4", "11.00", of="VTI"),
        _sale("A part of it", "2", "11.00", of="VTI"),
        "2026-05-01 open Assets:Broker:New\n",
        VEST,
        _bank("Dinner"),
    ]

    answer = _import(ledger, rows)

    assert answer["written"] == 11
    assert _written(ledger) == [
        *("balance", "Lunch", "Vest", "price", "note", "Another stock", "More of it", "A part of it", "open", "Tax"),
        "Dinner",
    ]


def test_an_include_that_the_import_makes_and_a_purchase_the_ledger_has(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    with ledger.open("a") as file:
        file.write('include "20*.bean"\n')
    _import(ledger, [TAX, VEST], into=Path("2026.bean"))
    assert _written(ledger.with_name("2026.bean")) == ["Vest", "Tax"]
    assert _held(ledger) == {"Assets:Broker": ["57 ACME 130.00 2026-05-15"]}

    # The purchase is a duplicate that is skipped, and what is left of the file has one order.
    answer = _import(ledger, [SELL, TAX, VEST], file="b", into=Path("2026.bean"), duplicates="skip")
    assert (answer["written"], answer["duplicates"]) == (1, 2)
    assert _written(ledger.with_name("2026.bean")) == ["Vest", "Tax", "Sell"]


DAYS = [(datetime.date(2026, 2, 2) + datetime.timedelta(days=n)).isoformat() for n in range(30)]
ONE_A_DAY = [
    _in(f"Buy {n}", "20", "130.00", date=day) if n % 2 == 0 else _sale(f"Sell {n}", "5", "130.00", date=day)
    for n, day in enumerate(DAYS)
]


@pytest.mark.parametrize(
    ("method", "more", "rows"),
    [
        ("FIFO", "", ONE_A_DAY),
        ("FIFO", "", ONE_A_DAY[::-1]),
        ("STRICT", "", [_bank("Lunch"), _bank("Lunch"), _bank("Dinner")]),
        ("STRICT", OLD_LOT, [_in("A", "20", "130.00"), _in("B", "20", "131.00"), _bank("Lunch")]),
        ("LIFO", "", [_in("A", "20", "130.00"), _sale("S", "20"), _in("B", "20", "131.00")]),
        # Which lot a sale is of that finds an older one, only the file says.
        ("LIFO", OLD_LOT, [_sale("S", "20"), _in("B", "20", "131.00")]),
        # At the price that they cost there is no gain to lose.
        ("STRICT", "", [_sale("S", "20", "130.00", price="130.00"), BUY]),
    ],
    ids=["one-a-day", "newest-first", "bank", "purchases", "in-order", "of-an-older-lot", "no-gain"],
)
def test_a_file_that_books_is_written_as_it_is_and_loaded_once(
    tmp_path: Path, loads: list[str], method: str, more: str, rows: list[str]
) -> None:
    ledger = _ledger(tmp_path, method, more)

    answer = _import(ledger, rows)

    assert _written(ledger)[-len(rows) :] == re.findall(r'\* "([^"]*)"', "".join(rows))
    assert not answer["notes"] and not answer["validation_warnings"]
    assert len(loads) == 2, loads  # The ledger as it is, then with the rows appended.


def test_a_short_that_is_opened_and_covered_on_a_day_is_one(tmp_path: Path) -> None:
    opened = _row("Open", "Assets:Broker  -1 PUT {150.00 USD} @ 150.00 USD", "Assets:Cash  150.00 USD")
    covered = _row("Cover", "Assets:Broker  1 PUT {150.00 USD} @ 90.00 USD", "Assets:Cash  -90.00 USD", "Income:Gains")
    for order in ([opened, covered], [covered, opened]):
        ledger = _ledger(tmp_path / order[0][14:18])
        _import(ledger, order)
        # The row with a gain closes, so the other one opens: newest first, the cover was taken for a purchase.
        assert _written(ledger) == ["Open", "Cover"]
        assert _gains(ledger) == [("1", "60.00")]


def test_a_short_that_is_split_and_covered_beside_an_older_one_is_put_in_order(tmp_path: Path) -> None:
    older = _row("Older", "Assets:Broker  -1 PUT {3.00 USD} @ 3.00 USD", "Assets:Cash  3.00 USD", date="2026-05-01")
    opened = _row("Open", "Assets:Broker  -2 PUT {10.00 USD} @ 10.00 USD", "Assets:Cash  20.00 USD")
    split = _row("Split", "Assets:Broker  2 PUT {10.00 USD}", "Assets:Broker  -4 PUT {5.00 USD}")
    covered = _row("Cover", "Assets:Broker  4 PUT {5.00 USD} @ 1.00 USD", "Assets:Cash  -4.00 USD", "Income:Gains")
    ledger = _ledger(tmp_path, more=older)

    _import(ledger, [covered, split, opened])

    assert _written(ledger) == ["Older", "Open", "Split", "Cover"]
    assert _held(ledger) == {"Assets:Broker": ["-1 PUT 3.00 2026-05-01"]}

    # Without the older one the file books, the cover as a purchase and its gain in no report.
    ledger = _ledger(tmp_path / "alone")
    _import(ledger, [covered, split, opened])
    assert _written(ledger) == ["Open", "Split", "Cover"]
    assert _gains(ledger) == [("4", "16.00")]

    # So are one that is covered in part, which the cover alone would not have the units for, and one that is rolled.
    part = _row("Part", "Assets:Broker  1 PUT {10.00 USD} @ 4.00 USD", "Assets:Cash  -4.00 USD", "Income:Gains")
    rolled = _row(
        "Roll",
        "Assets:Broker  2 PUT {10.00 USD} @ 4.00 USD",
        "Assets:Broker  -2 CALL {7.00 USD} @ 7.00 USD",
        "Assets:Cash  6.00 USD",
        "Income:Gains",
    )
    for row, held in ((part, "-1 PUT 10.00 2026-05-15"), (rolled, "-2 CALL 7.00 2026-05-15")):
        ledger = _ledger(tmp_path / held[3:7], more=older)
        _import(ledger, [row, opened])
        assert _held(ledger) == {"Assets:Broker": sorted([held, "-1 PUT 3.00 2026-05-01"], key=lambda lot: lot[3:])}


@pytest.mark.parametrize("method", ["STRICT", "FIFO", "LIFO", "HIFO"])
def test_no_order_makes_a_short_of_a_sale_that_finds_no_lot(tmp_path: Path, method: str) -> None:
    """Shares withheld from a vest that the file does not have would book once the account is empty."""
    said = _refused(_ledger(tmp_path, method), [_in("Buy", "20", "120.00"), WITHHELD, _sale("Sell", "20", "120.00")])

    assert [line[:7] for line in said] == ["Row 2: "]
    assert "stand above" not in said[0]

    # Nor does a row that the file has too often, where its dates go back and a vest could read as a cover.
    later = _in("Later", "1", "9.00", date="2026-05-20", of="VTI")
    said = _refused(_ledger(tmp_path / "twice", method), [later, VEST, WITHHELD, WITHHELD, WITHHELD])
    assert [line[:7] for line in said] == ["Row 5: "]

    # One that the file opens itself stays one.
    short = _row("Short", "Assets:Other  -5 ACME {140.00 USD} @ 140.00 USD", "Assets:Cash  700.00 USD")
    ledger = _ledger(tmp_path / "short", method)
    _import(ledger, [short, TAX, VEST])
    assert _written(ledger) == ["Vest", "Tax", "Short"]
    assert _held(ledger)["Assets:Other"] == ["-5 ACME 140.00 2026-05-15"]


MANY_WAYS = [_sale("Sell", "20"), _in("Second", "20", "131.00"), _in("First", "20", "130.00")]


def test_a_day_that_books_in_two_orders_is_left_to_the_file(tmp_path: Path) -> None:
    assert _refused(_ledger(tmp_path / "newest"), MANY_WAYS) == [
        'Row 1: Assets:Broker holds no ACME on 2026-05-15, so "-20 ACME {}" has no lot to sell. Row 2 of this import '
        '"Second" and row 3 of this import "First" bring 40 ACME into Assets:Broker on the same day: they have to '
        "stand above the sale.",
        "Rows 1, 2 and 3 of 2026-05-15 trade the same units, and which lot a sale takes depends on their order: list "
        "them in the order of trading, or name the lot of each sale by its cost and date.",
    ]
    # In the order of trading the file says it itself.
    ledger = _ledger(tmp_path / "oldest")
    _import(ledger, [MANY_WAYS[2], MANY_WAYS[0], MANY_WAYS[1]])
    assert _held(ledger) == {"Assets:Broker": ["20 ACME 131.00 2026-05-15"]}


def test_a_day_whose_order_decides_what_a_later_sale_takes_is_left_to_the_file(tmp_path: Path) -> None:
    """Under FIFO an open sale takes the first of the lots of one date, and the file does not tell which that is."""
    later, drip = _sale("Later", "1", date="2026-05-20"), _in("Drip", "1", "120.00")
    said = _refused(_ledger(tmp_path / "sold", "FIFO"), [later, TAX, VEST, drip])
    assert said[-1].startswith("Rows 2, 3 and 4 of 2026-05-15 trade the same units, and which lot a sale takes")

    # So it is where the day has purchases alone, once another day shows that the file is not in the order of trading.
    other = [
        _sale("Out", "5", "9.00", date="2026-05-11", of="VTI"),
        _in("In", "5", "9.00", date="2026-05-11", of="VTI"),
    ]
    bought = [later, _in("B", "20", "131.00"), _in("A", "20", "130.00")]
    said = _refused(_ledger(tmp_path / "bought", "FIFO", OLD_LOT.replace("ACME", "VTI")), [*bought, *other])
    assert said[-1].startswith("Rows 2 and 3 of 2026-05-15 trade the same units, and which lot a sale takes")

    # With no such sale the day is turned around whole, so that the lots stand as they came in.
    ledger = _ledger(tmp_path / "kept", "FIFO")
    _import(ledger, [TAX, VEST, drip])
    assert _written(ledger) == ["Drip", "Vest", "Tax"]


def test_other_days_do_not_tell_the_order_of_one_that_books_in_two(tmp_path: Path) -> None:
    """A broker can list the sales of each day above its purchases: turned around, that is not the order of trading."""
    rows = [
        row
        for n in range(1, 6)
        for row in (_sale(f"S{n}", "9", date=f"2026-04-{30 - n}"), _in("B", "9", f"12{n}.00", date=f"2026-04-{30 - n}"))
    ]
    said = _refused(_ledger(tmp_path, "LIFO"), [*MANY_WAYS, *rows])

    assert said[-1].startswith("Rows 1, 2 and 3 of 2026-05-15 trade the same units")
    assert not any("of 2026-04" in line for line in said[1:])


def test_beside_a_day_trade_that_is_put_right_a_day_that_books_in_two_orders_stays_and_is_told(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, "LIFO", OLD_LOT)
    either = [_sale("Of which", "20", date="2026-05-20"), _in("New", "20", "131.00", date="2026-05-20")]
    trade = [_sale("Sell", "20", "130.00", account="Assets:Other"), _in("Buy", "20", "130.00", account="Assets:Other")]

    answer = _import(ledger, [*either, *trade])

    assert _written(ledger) == ["Old", "Of which", "New", "Buy", "Sell"]
    assert [note for note in answer["notes"] if note.endswith(": rows 4, 3 of 2026-05-15.")]
    assert answer["validation_warnings"] == [
        "Rows 1 and 2 of 2026-05-20 trade the same units, and which lot a sale takes depends on their order: list "
        "them in the order of trading, or name the lot of each sale by its cost and date."
    ]


def test_a_day_is_judged_by_what_the_ledger_holds_once_the_rows_above_it_book(tmp_path: Path) -> None:
    """In the file's order the sale of all that is dear is refused: with it, the last two sales have less to share."""
    lots = [("15", "100.00", "Assets:Broker"), ("5", "90.00", "Assets:Broker"), ("1", "80.00", "Assets:Other")]
    old = "\n".join(_in("Old", units, cost, account=account, date="2026-05-01") for units, cost, account in lots)
    lot = f"140.00 USD, {DAY}"
    rows = [
        _sale("Five", "5", date="2026-05-22"),
        _sale("Fifteen", "15", date="2026-05-22"),
        _sale("All", "50", "140.00", date="2026-05-20"),
        _row("Move", f"Assets:Other  -50 ACME {{{lot}}}", f"Assets:Broker  50 ACME {{{lot}}}"),
        _in("Dear", "50", "140.00", account="Assets:Other"),
    ]
    said = _refused(_ledger(tmp_path / "newest", "HIFO", old), rows)
    assert said[-1].startswith("Rows 1 and 2 of 2026-05-22 trade the same units, and which lot a sale takes")

    # In the order of trading the first of them takes all of the dearer lot.
    ledger = _ledger(tmp_path / "oldest", "HIFO", old)
    _import(ledger, rows[::-1])
    assert _gains(ledger) == [("50", "-425.00"), ("15", "472.50"), ("5", "207.50")]


def test_a_row_that_no_order_books_is_the_only_one_to_correct(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    wrong = _sale("Wrong", "5", "99.00", of="VTI")

    said = _refused(ledger, [TAX, wrong, VEST])
    assert [line[:7] for line in said] == ["Row 2: "]
    assert "No account holds VTI" in said[0] and "'Assets:Broker 5 VTI {99.00 USD, 2026-05-15}'" in said[0]

    # A file in the order of trading is refused for its typo alone, though another of its days books in two orders.
    said = _refused(ledger, [MANY_WAYS[2], MANY_WAYS[0], MANY_WAYS[1], wrong.replace(DAY, "2026-05-16")])
    assert [line[:7] for line in said] == ["Row 4: "]


@pytest.mark.parametrize(
    ("rows", "said"),
    [
        (
            # In the order in which only the sale is wrong.
            [TAX, _in("Vest", "91", "131.00")],
            "Row 1: No position matches -34 ACME {130.00 USD} in Assets:Broker; it holds (91 ACME {131.00 USD, "
            "2026-05-15})",
        ),
        (
            [_sale("Tax", "34"), _in("Vest", "20", "130.00")],
            'Row 2 of this import "Vest" brings 20 ACME into Assets:Broker on the same day: it has to stand above the '
            "sale. Even so 14 ACME are missing: correct the units.",
        ),
    ],
    ids=["at-another-cost", "too-few"],
)
def test_what_comes_in_below_the_sale_is_named_and_no_opening_lot(tmp_path: Path, rows: list[str], said: str) -> None:
    refused = _refused(_ledger(tmp_path), rows)

    assert said in refused[0]
    assert not any("Opening-Balances" in line or "To open a short" in line for line in refused)


@pytest.mark.parametrize(
    ("more", "texts", "said"),
    [
        (
            "",
            [TAX, VEST],
            '"-34 ACME {130.00 USD}" has no lot to sell\n  The proposed transaction "Vest" brings 91 ACME into '
            "Assets:Broker on the same day: it has to stand above the sale.",
        ),
        (
            "",
            [_sale("Tax", "34"), VEST],
            '"-34 ACME {}" has no lot to sell. The proposed transaction "Vest" brings 91 ACME into Assets:Broker on '
            "the same day: it has to stand above the sale.",
        ),
        (
            OLD_LOT,
            [SELL, BUY],
            'it holds (50 ACME {110.00 USD, 2026-05-01})\n  The proposed transaction "Buy" brings 20 ACME into '
            "Assets:Broker on the same day: it has to stand above the sale.",
        ),
        (
            OLD_LOT,
            [_sale("All", "70"), BUY],
            '50 ACME {110.00 USD, 2026-05-01}\n  The proposed transaction "Buy" brings 20 ACME into Assets:Broker '
            "on the same day: it has to stand above the sale.",
        ),
        (
            "",
            [_in("Above", "20", "130.00"), _sale("Sell", "34", "130.00"), _in("Below", "14", "130.00")],
            'The proposed transaction "Below" brings 14 ACME into Assets:Broker on the same day: it has to stand above '
            "the sale.",
        ),
        (
            OLD_LOT.replace("Assets:Broker", "Assets:Other"),
            [
                _sale("Sell", "34", "110.00"),
                _row(
                    "Transfer",
                    "Assets:Other  -34 ACME {110.00 USD, 2026-05-01}",
                    "Assets:Broker  34 ACME {110.00 USD, 2026-05-01}",
                ),
            ],
            'The proposed transaction "Transfer" brings 34 ACME into Assets:Broker on the same day: it has to stand '
            "above the sale.",
        ),
        (
            "",
            [TAX, _in("Vest", "91", "131.00")],
            'The proposed transaction "Vest" brings 91 ACME {131.00 USD} into Assets:Broker on the same day: it has '
            "to stand above the sale, which has to name that lot.",
        ),
        (
            "",
            [TAX, _in("A", "20", "130.00"), _in("B", "20", "130.00")],
            'The proposed transaction "Tax" opened a short of what it sells. The proposed transaction "A" and the '
            'proposed transaction "B" bring 40 ACME into Assets:Broker on the same day: they have to stand above the '
            "sale.",
        ),
        (
            "",
            [_row("Out", "Assets:Broker  -9 ACME {130.00 USD}", "Assets:Other  9 ACME {130.00 USD}"), VEST],
            "it has to stand above the transfer.",
        ),
    ],
    ids=[
        "cost",
        "open",
        "beside-a-lot",
        "of-all",
        "a-part-above",
        "transfer",
        "another-cost",
        "two-lots",
        "a-transfer-out",
    ],
)
def test_text_that_is_appended_as_it_is_is_told_what_has_to_stand_above(
    tmp_path: Path, more: str, texts: list[str], said: str
) -> None:
    with pytest.raises(protocol.LedgerError) as refused:
        commit.validate_append(_ledger(tmp_path, more=more), ["\n".join(texts)], one_entry_each=False)

    told = "\n  ".join(line.strip() for line in refused.value.details)
    assert said in told
    assert "Too many missing" not in told
    assert "Opening-Balances" not in told and "To open a short" not in told


@pytest.mark.parametrize(
    "texts",
    [
        [TAX],
        [TAX, VEST.replace(DAY, "2026-05-16")],
        [
            TAX,
            _row("Cover", "Assets:Broker  34 ACME {131.50 USD} @ 90.00 USD", "Assets:Cash  -3060 USD", "Income:Gains"),
        ],
    ],
    ids=["nothing", "a-day-later", "a-cover"],
)
def test_a_lot_that_nothing_brings_in_on_the_day_keeps_its_advice(tmp_path: Path, texts: list[str]) -> None:
    with pytest.raises(protocol.LedgerError) as refused:
        commit.validate_append(_ledger(tmp_path), ["\n".join(texts)], one_entry_each=False)

    said = "\n".join(refused.value.details)
    assert "record first what brought it there, on 2026-05-15 or before" in said
    assert "stand above" not in said
    if len(texts) == 1:
        assert "record first what brought it there, on 2026-05-15 or before" in _refused(_ledger(tmp_path), texts)[0]


def test_under_none_booking_the_sale_is_told_to_name_the_lot_too(tmp_path: Path) -> None:
    """There an open cost is never that of a lot, so no order books the sale."""
    said = _refused(_ledger(tmp_path, "NONE"), [_sale("Tax", "34"), VEST])

    assert said[0] == (
        'Row 1: Assets:Broker holds no ACME on 2026-05-15, so "-34 ACME {}" has no lot to sell. Row 2 of this import '
        '"Vest" brings 91 ACME {130.00 USD, 2026-05-15} into Assets:Broker on the same day: it has to stand above the '
        "sale, which has to name that lot."
    )


def test_the_command_tells_of_the_order_in_text_and_json(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    source = tmp_path / "a.statement"
    source.write_text(f"{TAX}\n{VEST}")
    config = ["--config", str(tmp_path / "day_order_importer.py")]

    preview = CliRunner().invoke(app, ["-f", str(ledger), "import", str(source), *config])
    applied = _bea(tmp_path, "import", "a.statement", *config, "--apply")

    assert preview.exit_code == applied.returncode == 0, preview.output + applied.stderr
    assert "rows 2, 1 of 2026-05-15." in " ".join(preview.output.split())
    data = json.loads(applied.stdout)["data"]
    assert data["written"] == 2 and [row["row"] for row in data["rows"]] == [1, 2]
    assert any(note.endswith("rows 2, 1 of 2026-05-15.") for note in data["notes"])
    assert _written(ledger) == ["Vest", "Tax"]

    _ledger(tmp_path)
    source.write_text("\n".join(MANY_WAYS))
    refused = _bea(tmp_path, "import", "a.statement", *config, "--apply")
    assert refused.returncode == 1
    assert json.loads(refused.stderr)["error"]["details"][-1].startswith("Rows 1, 2 and 3 of 2026-05-15 trade")


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "cli" / "docs" / "IMPORTING.md"
SKILL = ROOT / "skills" / "beancount-importer-author" / "references" / "beangulp-api.md"


def _printed(page: Path, of: str) -> str:
    """The one Python example of a page that has `of`."""
    examples = re.findall(r"^```python[^\n]*\n(.*?)^```", page.read_text(encoding="utf-8"), re.M | re.S)
    [example] = [text for text in examples if of in text]
    return example


def _pasted(page: Path) -> tuple[str, str]:
    """The `sort` that a page prints: its import for the top of the file, and the method for the class."""
    top, method = _printed(page, "entry_sortkey").split("\n\n", 1)
    return top, textwrap.indent(method, "    ")


# What somebody writes for a broker whose file states Date, Action, Quantity, Price and Cost.
BEANGULP = """import csv, datetime, sys
import beangulp
from beancount.core.amount import Amount
from beancount.core.number import D
from beancount.core.position import CostSpec
from beangulp.importers import csvbase
from beangulp.testing import main
{top}

beangulp.Importer.deduplicate = lambda self, entries, existing: None  # all files of a run state the same trades

def legs(action, units, price, cost):
    cost = CostSpec(D(cost), None, "USD", None, None, None)
    cash = data.Posting("Assets:Cash", Amount((units if action == "Sell" else -units) * D(price), "USD"), *[None] * 4)
    if action == "Buy":
        return [data.Posting("Assets:Broker", Amount(units, "ACME"), cost, None, None, None), cash]
    sold = data.Posting("Assets:Broker", Amount(-units, "ACME"), cost, Amount(D(price), "USD"), None, None)
    return [sold, cash, data.Posting("Income:Gains", *[None] * 5)]


class Named(beangulp.Importer):
    def __init__(self, file, **options):
        self.file, self.options = file, options
    def identify(self, filepath):
        return filepath.endswith("/" + self.file)
    def account(self, filepath):
        return "Assets"


class Raw(Named):
    def extract(self, filepath, existing):
        entries = []
        for line, row in enumerate(csv.DictReader(open(filepath)), 2):
            meta, units = data.new_metadata(filepath, line), D(row["Quantity"])
            date = datetime.date.fromisoformat(row["Date"])
            if row["Action"] == "Held":
                entries.append(data.Balance(meta, date, "Assets:Broker", Amount(units, "ACME"), None, None))
                continue
            entries.append(data.Transaction(meta, date, "*", None, row["Action"] + " " + row["Quantity"], frozenset(),
                                            frozenset(), legs(row["Action"], units, row["Price"], row["Cost"])))
        if self.options.get("reverse"):
            entries.reverse()
        return entries


class RawSorted(Raw):
{method}

class Outer(Named):
    def extract(self, filepath, existing):
        return Raw(self.file, reverse=True).extract(filepath, existing)


class OuterSorted(Outer):
{method}

class Table(csvbase.Importer):
    date = csvbase.Date("Date")
    narration = csvbase.Column("Action")
    amount = csvbase.Amount("Quantity")
    price = csvbase.Column("Price")
    cost = csvbase.Column("Cost")
    def __init__(self, file, order=None):
        csvbase.Importer.__init__(self, "Assets", "USD")
        self.file, self.order = file, order
    def identify(self, filepath):
        return filepath.endswith("/" + self.file)
    def finalize(self, txn, row):
        return txn._replace(narration=f"{{row.narration}} {{row.amount}}",
                            postings=legs(row.narration, row.amount, row.price, row.cost))


class TableSorted(csvbase.Importer):
    date, narration, amount, price, cost = [Table.columns[n] for n in ("date", "narration", "amount", "price", "cost")]
    __init__, identify, finalize = Table.__init__, Table.identify, Table.finalize
{method}

class NewestFirst(Raw):
{newest}

Order = csvbase.Order
CONFIG = [
    RawSorted("raw.csv", reverse=True), Raw("raw-plain.csv", reverse=True),
    OuterSorted("outer.csv"), Outer("outer-plain.csv"),
    TableSorted("table.csv", Order.DESCENDING), Table("table-plain.csv", Order.DESCENDING),
    TableSorted("table-guess.csv"), TableSorted("table-one-day.csv", Order.DESCENDING),
    TableSorted("table-one-day-guess.csv"),
    RawSorted("days.csv"), TableSorted("table-days.csv", Order.ASCENDING), TableSorted("table-days-guess.csv"),
    RawSorted("oldest.csv"), NewestFirst("newest.csv"),
]
if __name__ == "__main__":
    if sys.argv[-1] in ("with", "without"):  # `sort`, as the test command of one importer
        main(CONFIG[sys.argv.pop() == "without"])
    else:
        beangulp.Ingest(CONFIG)()
"""
MONDAY = ["2026-05-11,Buy,20,130.00,130.00", "2026-05-11,Sell,20,131.50,130.00"]
TUESDAY = ["2026-05-12,Buy,10,140.00,140.00", "2026-05-12,Sell,4,142.00,140.00"]
HELD = "2026-05-12,Held,0,,"
OLDEST, NEWEST = [*MONDAY, *TUESDAY], [*MONDAY, *TUESDAY][::-1]
TRADED, TURNED = ["Buy 20", "Sell 20", "Buy 10", "Sell 4"], ["Sell 20", "Buy 20", "Sell 4", "Buy 10"]


@pytest.fixture
def broker(beangulp_engine: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, bea_config_dir: Path) -> Path:
    """The folder of a ledger with that importer, `sort` pasted in as the guide prints it."""
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    monkeypatch.delenv("BEA_ENGINE_DIR", raising=False)
    top, method = _pasted(GUIDE)
    newest = textwrap.indent(_printed(GUIDE, "reverse=True)"), "    ")
    _ledger(tmp_path)
    (tmp_path / "day_order_broker.py").write_text(BEANGULP.format(top=top, method=method, newest=newest))
    return tmp_path


def _exported(folder: Path, name: str, rows: list[str]) -> Path:
    folder.mkdir(exist_ok=True)
    (folder / name).write_text("\n".join(["Date,Action,Quantity,Price,Cost", *rows, ""]))
    return folder / name


def _run(folder: Path, *args: str) -> str:
    ran = CliRunner().invoke(app, ["-f", str(folder / "main.bean"), *args])
    assert ran.exit_code == 0, ran.output
    return ran.stdout


def test_the_printed_sort_keeps_the_purchase_above_its_sale_in_ingest_extract(broker: Path) -> None:
    one_day = MONDAY[::-1]
    by_day = [*TUESDAY, *MONDAY]
    files = {
        # The newest row first throughout. Without `sort`, Beangulp turns the reversed rows back: if this changes,
        # the guide has to change too.
        "raw.csv": ([HELD, *NEWEST], ["balance", *TRADED]),
        "raw-plain.csv": ([HELD, *NEWEST], ["balance", *TURNED]),
        "outer.csv": (NEWEST, TRADED),
        "outer-plain.csv": (NEWEST, TURNED),
        "table.csv": (NEWEST, TRADED),
        "table-plain.csv": (NEWEST, TURNED),
        "table-guess.csv": (NEWEST, TRADED),
        # Of one day: its dates do not tell csvbase which way it runs, so `order` has to.
        "table-one-day.csv": (one_day, TRADED[:2]),
        "table-one-day-guess.csv": (one_day, TURNED[:2]),
        # The newest day first, each day's rows in order, which csvbase's guess turns round.
        "days.csv": (by_day, TRADED),
        "table-days.csv": (by_day, TRADED),
        "table-days-guess.csv": (by_day, TURNED),
        "oldest.csv": (OLDEST, TRADED),
        # The override for newest-first output turns the days round, and not the rows of a day.
        "newest.csv": (OLDEST, [*TRADED[2:], *TRADED[:2]]),
    }
    for name, (rows, _) in files.items():
        _exported(broker / "exports", name, rows)

    config = str(broker / "day_order_broker.py")
    sections = re.split(
        r"^\*\*\*\* .*/(.*)\n",
        _run(broker, "ingest", "extract", "--config", config, str(broker / "exports")),
        flags=re.M,
    )
    printed = dict(zip(sections[1::2], sections[2::2], strict=True))

    assert sorted(printed) == sorted(files)
    books = {}
    for name, (_, order) in files.items():
        # A day's balance stays at its top in any order. Nothing is held that morning.
        listed = re.findall(r'^\d{4}-\d\d-\d\d (?:\* "([^"]*)"|(\S+))', printed[name], re.M)
        found = [narration or word for narration, word in listed]
        if "balance" in found:
            assert found.index("balance") == 2, name
            found = ["balance", *(word for word in found if word != "balance")]
        assert found == order, name
        ledger = _ledger(broker / name.replace(".", "-"))
        ledger.write_text(ledger.read_text() + printed[name])
        books[name] = _gains(ledger) if order[-4:] == TRADED else None
    gains = [("20", "30.00"), ("4", "8.00")]
    assert {name for name, sold in books.items() if sold == gains} == {
        *("raw.csv", "outer.csv", "table.csv", "table-guess.csv", "days.csv", "table-days.csv", "oldest.csv")
    }


@pytest.mark.parametrize("file", ["raw.csv", "table.csv"])
def test_an_importer_with_the_printed_sort_gives_the_same_books_through_an_import(broker: Path, file: str) -> None:
    config = ["--config", str(broker / "day_order_broker.py")]
    extracted = _ledger(broker / "extracted")
    source = str(_exported(broker / "exports", file, NEWEST))
    extracted.write_text(extracted.read_text() + _run(broker, "ingest", "extract", *config, source))

    _run(broker, "import", source, *config, "--apply")

    for ledger in (extracted, broker / "main.bean"):
        assert _written(ledger) == TRADED
        assert _gains(ledger) == [("20", "30.00"), ("4", "8.00")]
        assert _held(ledger) == {"Assets:Broker": ["6 ACME 140.00 2026-05-12"]}


def test_a_golden_file_from_before_the_printed_sort_has_to_be_written_again(broker: Path, beangulp_engine: str) -> None:
    source = _exported(broker / "tests", "raw.csv", NEWEST)
    golden = source.with_name("raw.csv.beancount")
    _exported(broker / "tests-plain", "raw-plain.csv", NEWEST)

    def author(command: str, folder: str, importer: str, *options: str) -> subprocess.CompletedProcess[str]:
        """The file run as the test command of its first importer or its second, by the Python of its author."""
        args = [beangulp_engine, str(broker / "day_order_broker.py"), command, *options, str(broker / folder), importer]
        return subprocess.run(args, capture_output=True, text=True, timeout=120, check=False)

    assert author("generate", "tests-plain", "without").returncode == 0
    golden.write_text((broker / "tests-plain" / "raw-plain.csv.beancount").read_text().replace("raw-plain", "raw"))
    assert _written(golden) == TURNED

    assert author("test", "tests", "with").returncode == 1
    assert author("generate", "tests", "with").returncode == 1
    assert author("generate", "tests", "with", "--force").returncode == 0
    assert _written(golden) == TRADED
    assert author("test", "tests", "with").returncode == 0


def test_the_printed_sort_changes_nothing_in_an_import(tmp_path: Path) -> None:
    """No row number, id or byte, and a file that was imported without it stays a set of duplicates."""
    rows = [
        _sale("Later", "1", "130.00", date="2026-05-20"),
        "2026-05-20 balance Assets:Broker  57 ACME\n",
        *(TAX, VEST, _bank("Lunch"), _bank("Lunch"), _bank("Before", date="2026-05-04")),
    ]
    plain, pasted = _ledger(tmp_path / "plain"), _ledger(tmp_path / "pasted")
    top, method = _pasted(GUIDE)
    with_sort = f"{top}\n{IMPORTER.replace('CONFIG = ', method + 'CONFIG = ')}"
    pasted.with_name("day_order_importer.py").write_text(with_sort)

    before, after = _import(plain, rows), _import(pasted, rows)

    assert repr(before).replace("/plain/", "/pasted/") == repr(after)
    assert [row["row"] for row in after["rows"]] == list(range(1, 8)) and after["written"] == 7
    assert plain.read_bytes() == pasted.read_bytes()
    plain.with_name("day_order_importer.py").write_text(with_sort)
    again = _import(plain, rows, file="b", duplicates="review")
    assert (again["written"], again["duplicates"], again["possible_duplicates"]) == (0, 7, 0)


def test_the_importer_skill_prints_the_same_sort() -> None:
    assert _printed(SKILL, "entry_sortkey") == _printed(GUIDE, "entry_sortkey")


def test_asked_for_the_reverse_the_printed_sort_turns_the_days_and_not_their_rows() -> None:
    """Beangulp 0.2.0 never passes `reverse`; a class built on this one may, and its output has to book too."""
    pasted: dict[str, Any] = {}
    exec(_printed(GUIDE, "entry_sortkey"), pasted)
    meta = [new_metadata("trades.csv", line) for line in range(4)]
    days = [datetime.date(2026, 5, day) for day in (11, 11, 12, 12)]
    entries = [Event(at, day, "", str(n)) for n, (at, day) in enumerate(zip(meta[::-1], days, strict=True))]

    pasted["sort"](None, entries)
    assert [entry.description for entry in entries] == ["0", "1", "2", "3"]
    pasted["sort"](None, entries, reverse=True)
    assert [entry.description for entry in entries] == ["2", "3", "0", "1"]
