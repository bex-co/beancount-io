"""A batch that opens a short and closes it on one day writes the opening first, whatever order its rows have (w1/790).

`-1` opens a short where `+1` closes it, and closes a lot that `+1` opens.
The rule for one day's rows took each `-1` for a sale of a lot, so it wrote the
cover of a short above the sale that opens it. Beancount books that without an
error: the gain was missing from `report capital-gains`, and a LIFO account
closed another lot. Of the two, the row with `@ PRICE` or `{}` is the one that
closes. Lots held long stay as they were.
"""

from __future__ import annotations

import itertools
from pathlib import Path
from typing import Any

import pytest
from beancount import loader
from beancount.core.data import Transaction
from beancount.core.inventory import Inventory

from bea_engine import managed_load, protocol, report
from bea_engine.ledger import adding

HEAD = """option "operating_currency" "USD"
option "booking_method" "{method}"
2026-01-01 open Assets:Broker
2026-01-01 open Assets:Other
2026-01-01 open Assets:Cash
2026-01-01 open Income:Gains
2026-01-01 open Expenses:Fees
"""
DAY = "2026-05-08"
METHODS = ["STRICT", "FIFO", "LIFO", "HIFO"]


def _row(narration: str, *legs: str, date: str = DAY) -> dict[str, Any]:
    return {"date": date, "narration": narration, "postings": [_leg(leg) for leg in legs]}


def _leg(text: str) -> dict[str, str]:
    return dict(zip(("account", "amount"), text.split(" ", 1), strict=False))


def _open(
    cost: int, *, units: int = 1, of: str = "PUT", account: str = "Assets:Broker", price: str = "", date: str = DAY
) -> dict[str, Any]:
    """A sale to open, as `beancount-options` writes it."""
    return _row(
        f"Open {of} at {cost}",
        f"Assets:Cash {units * cost - 0.65:.2f} USD",
        f"{account} -{units} {of} {{{cost}.00 USD}}{price}",
        "Expenses:Fees 0.65 USD",
        date=date,
    )


def _cover(
    cost: str, price: int, *, units: int = 1, of: str = "PUT", account: str = "Assets:Broker", date: str = DAY
) -> dict[str, Any]:
    """The purchase to close; `cost` is what the cover names of the lot."""
    return _row(
        f"Cover {units} {of} {{{cost}}} for {price}",
        f"Assets:Cash -{units * price + 0.65:.2f} USD",
        f"{account} {units} {of} {{{cost}}} @ {price}.00 USD",
        "Expenses:Fees 0.65 USD",
        "Income:Gains",
        date=date,
    )


def _buy(units: int, cost: int, *, of: str = "HOOL", account: str = "Assets:Broker", date: str = DAY) -> dict[str, Any]:
    return _row(
        f"Buy {units} {of} at {cost}",
        f"{account} {units} {of} {{{cost}.00 USD}}",
        f"Assets:Cash -{units * cost}.00 USD",
        date=date,
    )


def _sell(units: int, cost: str, price: int, *, of: str = "HOOL", account: str = "Assets:Broker") -> dict[str, Any]:
    return _row(
        f"Sell {units} {of} {{{cost}}} for {price}",
        f"{account} -{units} {of} {{{cost}}} @ {price}.00 USD",
        f"Assets:Cash {units * price}.00 USD",
        "Income:Gains",
    )


def _at_cost(units: int, cost: int, *, account: str = "Assets:Broker") -> dict[str, Any]:
    """A sale for what the shares cost, with no price and no gain."""
    return _row(
        f"Sell {units} at cost", f"{account} -{units} HOOL {{{cost}.00 USD}}", f"Assets:Cash {units * cost}.00 USD"
    )


def _move(units: int, lot: str, source: str, target: str, *, of: str = "HOOL") -> dict[str, Any]:
    return _row(f"Move to {target}", f"{source} {-units} {of} {{{lot}}}", f"{target} {units} {of} {{{lot}}}")


EXPIRY = _row("Expired", "Assets:Broker 1 PUT {150.00 USD} @ 0.00 USD", "Income:Gains")
UNPRICED_EXPIRY = _row("Expired", "Assets:Broker 1 PUT {150.00 USD}", "Income:Gains")
ASSIGNED = _row(
    "Put assigned",
    "Assets:Cash -48000.00 USD",
    "Assets:Broker 1 PUT {150.00 USD}",
    "Assets:Broker 100 HOOL {478.50 USD}",
)
NAKED_CALL_ASSIGNED = _row(
    "Call assigned",
    "Assets:Cash 16000.00 USD",
    "Assets:Broker 1 CALL {200.00 USD}",
    "Assets:Broker -100 HOOL {162.00 USD}",
)
ROLL = _row(
    "Roll",
    "Assets:Broker 1 PUT {150.00 USD} @ 40.00 USD",
    "Assets:Broker -1 PUT_JULY {85.00 USD}",
    "Assets:Cash 43.70 USD",
    "Expenses:Fees 1.30 USD",
    "Income:Gains",
)
SPREAD = _row(
    "Credit spread",
    "Assets:Broker -1 PUT {150.00 USD}",
    "Assets:Broker 1 PUT_90 {60.00 USD}",
    "Assets:Cash 88.70 USD",
    "Expenses:Fees 1.30 USD",
)
SPREAD_CLOSED = _row(
    "Spread closed",
    "Assets:Broker 1 PUT {150.00 USD} @ 90.00 USD",
    "Assets:Broker -1 PUT_90 {60.00 USD} @ 20.00 USD",
    "Assets:Cash -71.30 USD",
    "Expenses:Fees 1.30 USD",
    "Income:Gains",
)
CALL = _buy(1, 200, of="CALL")
CALL_AT_ITS_PRICE = _row(
    "Call at its price", "Assets:Broker 1 CALL {200.00 USD} @ 200.00 USD", "Assets:Cash -200.00 USD"
)
EXERCISE = _row(
    "Exercise",
    "Assets:Cash -15000.00 USD",
    "Assets:Broker -1 CALL {200.00 USD}",
    "Assets:Broker 100 HOOL {152.00 USD}",
)
BACKSPREAD = _row(
    "One sold, two bought",
    "Assets:Broker -1 PUT {150.00 USD}",
    "Assets:Broker 2 PUT_90 {60.00 USD}",
    "Assets:Cash 28.70 USD",
    "Expenses:Fees 1.30 USD",
)
DEBIT_SPREAD = _row(
    "Debit spread",
    "Assets:Broker 1 PUT {150.00 USD}",
    "Assets:Broker -2 PUT_90 {60.00 USD}",
    "Assets:Cash -31.30 USD",
    "Expenses:Fees 1.30 USD",
)
DEBIT_SPREAD_EXPIRED = _row(
    "Debit spread expired",
    "Assets:Broker -1 PUT {150.00 USD}",
    "Assets:Broker 2 PUT_90 {60.00 USD}",
    "Income:Gains",
)
CALLED_AWAY = _row(
    "Covered call assigned",
    "Assets:Cash 16000.00 USD",
    "Assets:Broker 1 CALL {200.00 USD}",
    "Assets:Broker -100 HOOL {} @ 160.00 USD",
    "Income:Gains",
)
CALLED_AWAY_WITH_NO_PRICE = _row(
    "Covered call assigned",
    "Assets:Cash 16000.00 USD",
    "Assets:Broker 1 CALL {200.00 USD}",
    "Assets:Broker -100 HOOL {}",
    "Income:Gains",
)
DISCOUNTED = _row(
    "Bought below its price", "Assets:Broker 10 HOOL {50.00 USD} @ 60.00 USD", "Assets:Cash -400.00 USD", "Income:Gains"
)
VESTED = _row("Vest", "Assets:Broker 10 HOOL {50.00 USD}", "Income:Gains")
COVERED_AT_A_LOSS = _row(
    "Cover, its loss an expense",
    "Assets:Broker 1 PUT {150.00 USD} @ 200.00 USD",
    "Assets:Cash -200.00 USD",
    "Expenses:Fees 50.00 USD",
)
SHORT_SPLIT = _row("Split", "Assets:Broker 2 PUT {150.00 USD}", f"Assets:Broker -4 PUT {{75.00 USD, {DAY}}}")
OLD_PUT = """
2026-04-01 * "Older sale to open"
  Assets:Broker  -1 PUT {100.00 USD}
  Assets:Cash  100.00 USD
"""
OLD_HOOL = """
2026-04-01 * "Older purchase"
  Assets:Broker  20 HOOL {70.00 USD}
  Assets:Cash  -1400.00 USD
"""

#: Days whose rows say what each of them does: what the ledger holds before, and the rows in the order they happened.
DAYS = {
    "sold and bought back": ("", [_open(150), _cover("150.00 USD", 40)]),
    "sold at the price that it cost": ("", [_open(150, price=" @ 150.00 USD"), _cover("150.00 USD", 40)]),
    "sold at the premium of one share": ("", [_open(150, price=" @ 1.50 USD"), _cover("150.00 USD", 40)]),
    "bought back at a loss": ("", [_open(150), COVERED_AT_A_LOSS]),
    "bought back with the lot open": ("", [_open(150), _cover("", 40)]),
    "bought back by its date": ("", [_open(150), _cover(f"150.00 USD, {DAY}", 40)]),
    "two closed in two parts": ("", [_open(150, units=2), _cover("150.00 USD", 40), _cover("150.00 USD", 50)]),
    "expired at nothing": ("", [_open(150), EXPIRY]),
    "put assigned, the shares sold": ("", [_open(150), ASSIGNED, _sell(100, "478.50 USD", 481)]),
    "naked call assigned, the shares bought back": (
        "",
        [_open(200, of="CALL"), NAKED_CALL_ASSIGNED, _cover("162.00 USD", 159, units=100, of="HOOL")],
    ),
    "rolled, the new one bought back": ("", [_open(150), ROLL, _cover("85.00 USD", 50, of="PUT_JULY")]),
    "spread opened and closed": ("", [SPREAD, SPREAD_CLOSED]),
    "shares sold short": ("", [_open(80, units=10, of="HOOL"), _cover("80.00 USD", 75, units=10, of="HOOL")]),
    "spread opened, its short put assigned": ("", [SPREAD, ASSIGNED]),
    "call sold on shares, which are called away": ("", [_buy(100, 150), _open(200, of="CALL"), CALLED_AWAY]),
    "call sold on shares, which are called away with no price": (
        "",
        [_buy(100, 150), _open(200, of="CALL"), CALLED_AWAY_WITH_NO_PRICE],
    ),
    "older short moved, then bought back": (
        OLD_PUT,
        [
            _move(-1, "100.00 USD, 2026-04-01", "Assets:Broker", "Assets:Other", of="PUT"),
            _cover("100.00 USD", 40, account="Assets:Other"),
        ],
    ),
    "short moved, then bought back": (
        "",
        [
            _open(150),
            _move(-1, f"150.00 USD, {DAY}", "Assets:Broker", "Assets:Other", of="PUT"),
            _cover("150.00 USD", 40, account="Assets:Other"),
        ],
    ),
    "short moved": (
        "",
        [_open(150), _move(-1, f"150.00 USD, {DAY}", "Assets:Broker", "Assets:Other", of="PUT")],
    ),
    "short split, then bought back": ("", [_open(150, units=2), SHORT_SPLIT, _cover("75.00 USD", 30, units=4)]),
    "another one than the older short": (OLD_PUT, [_open(180), _cover("180.00 USD", 40)]),
    "bought back with the older short": (OLD_PUT, [_open(180), _cover("", 40, units=2)]),
    "short, then long in one contract": (
        "",
        [_open(150), _cover("150.00 USD", 40), _buy(1, 45, of="PUT"), _sell(1, "45.00 USD", 70, of="PUT")],
    ),
    "long in one account, short in the other": (
        "",
        [
            _buy(10, 50),
            _sell(10, "50.00 USD", 60),
            _open(80, units=10, of="HOOL", account="Assets:Other"),
            _cover("80.00 USD", 75, units=10, of="HOOL", account="Assets:Other"),
        ],
    ),
    "call bought, exercised, the shares sold": ("", [CALL, EXERCISE, _sell(100, "152.00 USD", 155)]),
    "call bought at its price, exercised": ("", [CALL_AT_ITS_PRICE, EXERCISE]),
    "call bought, expired with no price": (
        "",
        [CALL, _row("Expired", "Assets:Broker -1 CALL {200.00 USD}", "Income:Gains")],
    ),
    "bought below the price, sold": ("", [DISCOUNTED, _sell(10, "50.00 USD", 65)]),
    "bought below the price, sold at any cost": ("", [DISCOUNTED, _sell(10, "", 65)]),
    "bought below the price, moved, sold": (
        "",
        [
            DISCOUNTED,
            _move(10, f"50.00 USD, {DAY}", "Assets:Broker", "Assets:Other"),
            _sell(10, "50.00 USD", 65, account="Assets:Other"),
        ],
    ),
    "vested, some sold at cost": ("", [VESTED, _at_cost(4, 50)]),
    "vested, given away": ("", [VESTED, _row("Given away", "Assets:Broker -10 HOOL {50.00 USD}", "Income:Gains")]),
    "bought and sold at cost": ("", [_buy(10, 50), _at_cost(10, 50)]),
    "bought, moved, sold at cost": (
        "",
        [
            _buy(10, 50),
            _move(10, f"50.00 USD, {DAY}", "Assets:Broker", "Assets:Other"),
            _at_cost(10, 50, account="Assets:Other"),
        ],
    ),
    "older lot moved, sold at cost": (
        OLD_HOOL,
        [
            _move(20, "70.00 USD, 2026-04-01", "Assets:Broker", "Assets:Other"),
            _at_cost(20, 70, account="Assets:Other"),
        ],
    ),
    "older lot renamed, sold at cost": (
        OLD_HOOL,
        [
            _row(
                "Renamed",
                "Assets:Broker -20 HOOL {70.00 USD, 2026-04-01}",
                "Assets:Broker 20 HOOX {70.00 USD, 2026-04-01}",
            ),
            _row("Sold at cost", "Assets:Broker -20 HOOX {70.00 USD}", "Assets:Cash 1400.00 USD"),
        ],
    ),
    "bought, moved, sold": (
        "",
        [
            _buy(10, 50),
            _move(10, f"50.00 USD, {DAY}", "Assets:Broker", "Assets:Other"),
            _sell(10, "50.00 USD", 60, account="Assets:Other"),
        ],
    ),
}
#: Those of which an order of the rows needs a search: with two lots of one commodity, or a sale that says nothing.
SEARCHED = {
    "another one than the older short",
    "bought back with the older short",
    "short, then long in one contract",
    "vested, some sold at cost",
}


def _text(rows: list[Any]) -> str:
    return "".join(
        f'\n{row["date"]} * "{row["narration"]}"\n'
        + "".join(f"  {leg['account']}  {leg.get('amount', '')}\n" for leg in row["postings"])
        for row in rows
    )


def _booked(folder: Path, text: str) -> tuple[dict[str, list[str]], list[Any], list[str]]:
    """What a ledger says of a year: each account's balance, the priced sales, and the lots given up without a price."""
    entries, errors, _ = loader.load_string(text)
    assert not errors, errors
    held: dict[str, Inventory] = {}
    for entry in entries:
        if isinstance(entry, Transaction):
            for posting in entry.postings:
                held.setdefault(posting.account, Inventory()).add_position(posting)
    balances = {account: sorted(map(str, lots)) for account, lots in sorted(held.items()) if not lots.is_empty()}
    ledger = folder / "read.bean"
    ledger.write_text(text)
    gains = report.answer(ledger, "capital-gains")
    sales = [
        (row["account"], row["commodity"], str(row["acquired"]), str(row["sold"]), str(row["quantity"]))
        + (str(row["proceeds"]), str(row["basis"]))
        for row in gains["rows"]
    ]
    lines = text.splitlines()
    return balances, sorted(sales), sorted(lines[at["line"] - 1] for at in gains.get("unpriced_reductions", []))


def _add(
    folder: Path, before: str, rows: list[Any], *, method: str = "STRICT", partial: bool = False, **options: Any
) -> tuple[list[str], dict[str, Any]]:
    """The narrations in the order in which the batch wrote them, and the answer, a refusal's too."""
    book = folder / "main.bean"
    start = HEAD.format(method=method) + before
    book.write_text(start)
    try:
        answer = adding.answer(book, "transactions", {"rows": rows, "partial": partial}, **options)
    except protocol.LedgerError as error:
        answer = {"written": 0, "written_rows": [], "rejected_rows": [], **(error.result or {})}
        answer["details"] = error.details
    return _narrations(book.read_text()[len(start) :]), answer


def _narrations(text: str) -> list[str]:
    return [line.split('"')[1] for line in text.splitlines() if " * " in line]


def _said(rows: list[Any]) -> list[str]:
    return [row["narration"] for row in rows]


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
def test_a_day_books_in_every_order_of_its_rows_as_it_happened(
    tmp_path: Path, loads: list[Path], day: str, method: str
) -> None:
    before, rows = DAYS[day]
    start = HEAD.format(method=method) + before
    typed = _booked(tmp_path, start + _text(rows))
    for order in itertools.permutations(rows):
        loads.clear()
        _, answer = _add(tmp_path, before, list(order), method=method)

        assert answer["written"] == len(rows), (_said(list(order)), answer)
        assert len(loads) <= 6 or day in SEARCHED, _said(list(order))
        assert _booked(tmp_path, (tmp_path / "main.bean").read_text()) == typed, _said(list(order))


@pytest.mark.parametrize("method", METHODS)
def test_the_gain_of_a_day_trade_in_a_short_is_reported(tmp_path: Path, method: str) -> None:
    """150.00 for the put, 40.00 to buy it back: one sale with a gain of 110.00, and no lot without a price."""
    written, _ = _add(tmp_path, "", [_open(150), _cover("150.00 USD", 40)], method=method)

    assert written == ["Open PUT at 150", "Cover 1 PUT {150.00 USD} for 40"]
    balances, sales, unpriced = _booked(tmp_path, (tmp_path / "main.bean").read_text())
    assert balances["Income:Gains"] == ["-110.00 USD"]
    assert len(sales) == 1
    assert not unpriced


# A short that is there before the day.

OLDER, NEWER = _open(100, date="2026-05-01"), _open(180)
LEFT = {"FIFO": "180.00 USD, 2026-05-08", "LIFO": "100.00 USD, 2026-05-01", "HIFO": "100.00 USD, 2026-05-01"}


def _older(where: str, folder: Path, rows: list[Any]) -> tuple[str, list[Any]]:
    """The older short in a row of the batch, in the ledger, or in a file that the ledger includes."""
    if where == "an earlier row":
        return "", [OLDER, *rows]
    if where == "the ledger":
        return _text([OLDER]), rows
    (folder / "options.bean").write_text(_text([OLDER]))
    return '\ninclude "options.bean"\n', rows


@pytest.mark.parametrize("where", ["an earlier row", "the ledger", "an included file"])
@pytest.mark.parametrize("method", list(LEFT))
def test_an_open_cover_takes_the_short_that_the_method_takes(tmp_path: Path, method: str, where: str) -> None:
    before, rows = _older(where, tmp_path, [NEWER, _cover("", 40)])

    written, answer = _add(tmp_path, before, rows, method=method)

    assert answer["written"] == len(rows)
    assert written == _said(rows)
    entries, errors, _ = loader.load_file(str(tmp_path / "main.bean"))
    assert not errors
    held = Inventory()
    for entry in entries:
        for posting in entry.postings if isinstance(entry, Transaction) else ():
            if posting.account == "Assets:Broker":
                held.add_position(posting)
    assert [str(lot) for lot in held] == [f"-1 PUT {{{LEFT[method]}}}"]


@pytest.mark.parametrize("method", list(LEFT))
def test_a_cover_of_more_than_the_day_sold_stays_after_its_sale(tmp_path: Path, method: str) -> None:
    """It buys back a part of the older short too, so that sale opens one all the same."""
    before, rows = _text([_open(100, units=3, date="2026-05-01")]), [NEWER, _cover("", 40, units=2)]

    written, _ = _add(tmp_path, before, rows, method=method)

    assert written == _said(rows)


@pytest.mark.parametrize("where", ["an earlier row", "the ledger", "an included file"])
def test_an_open_cover_that_strict_booking_cannot_tell_apart_is_of_the_older_short(tmp_path: Path, where: str) -> None:
    """With the newer one there as well it is ambiguous, so it was written before that was sold."""
    before, rows = _older(where, tmp_path, [NEWER, _cover("", 40)])

    written, answer = _add(tmp_path, before, rows)

    assert answer["written"] == len(rows)
    assert written[-2:] == ["Cover 1 PUT {} for 40", "Open PUT at 180"]


@pytest.mark.parametrize("where", ["an earlier row", "the ledger", "an included file"])
@pytest.mark.parametrize("method", ["LIFO", "HIFO"])
def test_a_cover_of_the_older_short_stays_ahead_of_the_next_sale(tmp_path: Path, method: str, where: str) -> None:
    before, rows = _older(where, tmp_path, [_cover("", 40), NEWER])

    written, _ = _add(tmp_path, before, rows, method=method)

    assert written == _said(rows)


@pytest.mark.parametrize("method", ["LIFO", "HIFO"])
def test_a_file_that_goes_back_in_time_is_read_from_its_end(tmp_path: Path, method: str) -> None:
    """Its last row is the older sale, so the cover above the newer one came after it."""
    rows = [_cover("", 40), NEWER, OLDER]

    _add(tmp_path, "", rows, method=method)

    typed = _booked(tmp_path, HEAD.format(method=method) + _text(rows[::-1]))
    assert _booked(tmp_path, (tmp_path / "main.bean").read_text()) == typed


#: Days that a file lists from the last row to the first: the ledger before, and the rows as they happened.
NEWEST_FIRST = {
    "older short bought back, then long": (
        OLD_PUT,
        [_cover("100.00 USD", 40), _buy(2, 175, of="PUT"), _sell(2, "175.00 USD", 190, of="PUT")],
    ),
    "older short bought back at any cost, then long": (
        OLD_PUT,
        [_cover("", 40), _buy(2, 175, of="PUT"), _sell(2, "175.00 USD", 190, of="PUT")],
    ),
    "long moved out, then sold short": (
        "",
        [
            _buy(1, 317, of="PUT"),
            _move(1, f"317.00 USD, {DAY}", "Assets:Broker", "Assets:Other", of="PUT"),
            _open(62, units=3),
        ],
    ),
    "sold short twice, the first bought back": (
        "",
        [_open(162), _cover("162.00 USD", 40), _open(192), _cover("", 50)],
    ),
}


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize("day", NEWEST_FIRST)
def test_a_day_that_the_file_lists_newest_first_books_as_it_happened(
    tmp_path: Path, loads: list[Path], day: str, method: str
) -> None:
    before, rows = NEWEST_FIRST[day]

    _, answer = _add(tmp_path, before, rows[::-1], method=method)

    assert answer["written"] == len(rows)
    assert len(loads) <= 6
    typed = _booked(tmp_path, HEAD.format(method=method) + before + _text(rows))
    assert _booked(tmp_path, (tmp_path / "main.bean").read_text()) == typed


# Where neither of the two rows says which one closes, the file does.


@pytest.mark.parametrize("newest_first", [False, True], ids=["oldest first", "newest first"])
@pytest.mark.parametrize(
    "sale",
    [_open(150), _open(150, price=" @ 150.00 USD"), BACKSPREAD],
    ids=["no price", "priced at its cost", "in a spread"],
)
def test_an_expiry_with_no_price_leaves_it_to_the_order_of_the_file(
    tmp_path: Path, sale: dict[str, Any], newest_first: bool
) -> None:
    """The dates of its first and last row tell a file that lists the newest row first."""
    rows = [_open(120, of="CALL", date="2026-05-01"), sale, UNPRICED_EXPIRY]

    _add(tmp_path, "", rows[::-1] if newest_first else rows)

    typed = _booked(tmp_path, HEAD.format(method="STRICT") + _text(rows))
    assert _booked(tmp_path, (tmp_path / "main.bean").read_text()) == typed


def test_shares_that_vest_and_are_sold_at_that_cost_keep_the_order_of_the_file(tmp_path: Path) -> None:
    rows = [VESTED, _at_cost(10, 50)]

    written, _ = _add(tmp_path, "", rows)

    assert written == _said(rows)


def test_a_roll_that_expires_with_no_price_is_written_before_its_expiry(tmp_path: Path) -> None:
    """The gain that the roll posts is of the contract that it closes, so the one that it sells is an opening."""
    rows = [_open(150), ROLL, _row("July expired", "Assets:Broker 1 PUT_JULY {85.00 USD}", "Income:Gains")]

    written, _ = _add(tmp_path, "", rows)

    assert written == _said(rows)


@pytest.mark.parametrize("newest_first", [False, True], ids=["oldest first", "newest first"])
def test_a_spread_that_expires_with_no_price_is_written_before_its_expiry(tmp_path: Path, newest_first: bool) -> None:
    """None of its legs is a contract that the row trades for more units which are worth more, as for shares.

    The dates tell that the file lists the newest row first.
    """
    rows = [_buy(1, 200, of="CALL", date="2026-05-01"), DEBIT_SPREAD, DEBIT_SPREAD_EXPIRED]

    written, _ = _add(tmp_path, "", rows[::-1] if newest_first else rows)

    assert [row for row in written if row.startswith("Debit")] == ["Debit spread", "Debit spread expired"]


def test_an_option_sold_covered_sold_and_expired_in_one_day_keeps_its_order(tmp_path: Path) -> None:
    rows = [_open(150), _cover("150.00 USD", 40), {**_open(150), "narration": "Open again"}, EXPIRY]

    written, _ = _add(tmp_path, "", rows)

    assert written == _said(rows)
    _, sales, unpriced = _booked(tmp_path, (tmp_path / "main.bean").read_text())
    assert len(sales) == 2
    assert not unpriced


def test_shares_from_an_assignment_that_are_sold_at_their_cost_are_no_short(tmp_path: Path) -> None:
    rows = [_open(150), ASSIGNED, _row("Sold", "Assets:Broker -100 HOOL {478.50 USD}", "Assets:Cash 47850.00 USD")]

    written, _ = _add(tmp_path, "", rows)

    assert written == _said(rows)


@pytest.mark.parametrize("method", METHODS)
def test_a_cover_that_names_the_older_short_by_its_date_does_not_wait_for_the_new_one(
    tmp_path: Path, method: str
) -> None:
    rows = [_cover("100.00 USD, 2026-04-01", 40), _open(100)]

    written, _ = _add(tmp_path, OLD_PUT, rows, method=method)

    assert written == _said(rows)


# What is held long, and what is refused.


@pytest.mark.parametrize(
    ("before", "rows"),
    [
        (OLD_HOOL, [_at_cost(20, 70), _buy(5, 70)]),
        ("", [_buy(20, 70), _at_cost(10, 70), _buy(5, 70)]),
    ],
    ids=["held before", "bought that day"],
)
def test_units_sold_and_bought_at_one_cost_are_no_short(
    tmp_path: Path, loads: list[Path], before: str, rows: list[Any]
) -> None:
    """A cash fund at 1.00 has such days: nothing in the rows says which one closes a lot, and the lots do."""
    written, _ = _add(tmp_path, before, rows, method="FIFO")

    assert written == _said(rows)
    assert len(loads) <= 5


def test_a_sale_listed_above_its_purchase_moves_beside_a_short_that_stays(tmp_path: Path) -> None:
    sale, purchase = _sell(10, "50.00 USD", 60), _buy(10, 50)
    short = _open(80, units=10, of="HOOL", account="Assets:Other")
    cover = _cover("80.00 USD", 75, units=10, of="HOOL", account="Assets:Other")

    written, _ = _add(tmp_path, "", [sale, purchase, short, cover])

    assert written == _said([purchase, short, cover, sale])


def test_rows_of_long_lots_keep_their_order(tmp_path: Path, loads: list[Path]) -> None:
    rows = [_sell(10, "", 90), _buy(5, 88), _buy(5, 89, account="Assets:Other"), _sell(5, "88.00 USD", 91)]

    written, _ = _add(tmp_path, OLD_HOOL, rows, method="FIFO")

    assert written == _said(rows)
    assert len(loads) == 4


def test_a_short_that_stays_open_is_written_as_it_was(tmp_path: Path) -> None:
    """Alone, beside a purchase of the shares, and in one row with it."""
    both = _row(
        "Shares, and a call on them",
        "Assets:Broker 100 HOOL {150.00 USD}",
        "Assets:Broker -1 CALL {200.00 USD}",
        "Assets:Cash -14800.00 USD",
    )
    rows = [_open(150), _buy(10, 45), both, _open(80, units=10, of="HOOL", account="Assets:Other")]

    written, answer = _add(tmp_path, "", rows)

    assert answer["written"] == len(rows)
    assert written == _said(rows)


def test_a_short_bought_back_for_what_it_cost_does_not_turn_the_day_around(tmp_path: Path) -> None:
    """No price, no gain: nothing says which of the two closes, so the order that books stays."""
    even = _row("Even", "Assets:Broker 2 PUT {150.00 USD}", "Assets:Cash -300.00 USD")
    rows = [_open(110), _open(150, units=2), even, _buy(3, 80, of="CALL")]

    written, _ = _add(tmp_path, "", rows)

    assert written == _said(rows)


def test_a_cover_sent_twice_is_written_after_its_sale(tmp_path: Path) -> None:
    """The second one opens a lot in every order, so it is no reason to look for another."""
    rows = [_open(150), _cover("150.00 USD", 40), _cover("150.00 USD", 40)]

    for order in (rows, rows[::-1]):
        written, _ = _add(tmp_path, "", order)

        assert written == _said(rows)


@pytest.mark.parametrize("partial", [False, True], ids=["atomic", "partial"])
def test_a_wrong_row_beside_a_day_trade_is_the_only_one_refused(tmp_path: Path, partial: bool) -> None:
    wrong = _row("Wrong", "Assets:Broker 1 HOOL {10.00 USD}", "Assets:Cash -11.00 USD")
    rows = [_cover("150.00 USD", 40), wrong, _open(150)]

    written, answer = _add(tmp_path, "", rows, partial=partial)

    assert written == (["Open PUT at 150", "Cover 1 PUT {150.00 USD} for 40"] if partial else [])
    assert (answer["written_rows"], answer["rejected_rows"]) == ([0, 2] if partial else [], [1])


def test_rows_written_to_another_file_and_into_a_ledger_with_errors(tmp_path: Path) -> None:
    target = tmp_path / "options.bean"
    target.write_text("")
    before = '\ninclude "options.bean"\n2026-04-01 balance Assets:Cash 1.00 USD\n'

    _, answer = _add(tmp_path, before, [_cover("", 40), _open(150)], into=target, allow_errors=True)

    assert answer["written"] == 2
    assert _narrations(target.read_text()) == ["Open PUT at 150", "Cover 1 PUT {} for 40"]


# A lot held long that a row gives up before it is there.


OLD_LOT, SPLIT_LOT, NEW_LOT = "70.00 USD, 2026-04-01", "35.00 USD, 2026-04-01", f"50.00 USD, {DAY}"
CHAINS = {
    "sold, split, moved out and back": (
        OLD_HOOL,
        [
            _sell(10, "", 90),
            _row("Split", f"Assets:Broker -10 HOOL {{{OLD_LOT}}}", f"Assets:Broker 20 HOOL {{{SPLIT_LOT}}}"),
            _move(20, SPLIT_LOT, "Assets:Broker", "Assets:Other"),
            _move(20, SPLIT_LOT, "Assets:Other", "Assets:Broker"),
        ],
    ),
    "bought, its capital returned, another lot bought and sold the next day": (
        "",
        [
            _buy(10, 100),
            _row(
                "Return of capital",
                f"Assets:Broker -10 HOOL {{100.00 USD, {DAY}}}",
                f"Assets:Broker 10 HOOL {{95.00 USD, {DAY}}}",
                "Assets:Cash 50.00 USD",
            ),
            _buy(20, 104, date="2026-05-11"),
            {**_sell(20, "104.00 USD, 2026-05-11", 106), "date": "2026-05-11"},
        ],
    ),
    "bought, moved out, half of it back, both renamed": (
        "",
        [
            _buy(20, 50),
            _move(20, NEW_LOT, "Assets:Broker", "Assets:Other"),
            _move(10, NEW_LOT, "Assets:Other", "Assets:Broker"),
            _row("Renamed", f"Assets:Other -10 HOOL {{{NEW_LOT}}}", f"Assets:Other 10 HOOX {{{NEW_LOT}}}"),
            _row("Renamed too", f"Assets:Broker -10 HOOL {{{NEW_LOT}}}", f"Assets:Broker 10 HOOX {{{NEW_LOT}}}"),
        ],
    ),
}


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize("newest_first", [False, True], ids=["oldest first", "newest first"])
@pytest.mark.parametrize("chain", CHAINS)
def test_a_lot_that_changes_hands_is_never_short(tmp_path: Path, chain: str, newest_first: bool, method: str) -> None:
    """Beancount books a move ahead of what fills the account as a short, which that row then closes."""
    before, rows = CHAINS[chain]

    written, _ = _add(tmp_path, before, rows[::-1] if newest_first else rows, method=method)

    assert written == _said(rows)


def test_a_split_that_books_only_in_another_order_does_not_turn_a_day_trade_around(tmp_path: Path) -> None:
    """The split finds two lots where the file lists it, so the day is tried turned around (w1/789)."""
    split = _row("Split", "Assets:Broker -20 HOOL {}", f"Assets:Broker 40 HOOL {{{SPLIT_LOT}}}")
    rows = [_buy(10, 45), split, _open(150), _cover("150.00 USD", 40)]

    written, _ = _add(tmp_path, OLD_HOOL, rows)

    assert written.index("Split") < written.index("Buy 10 HOOL at 45")
    assert written.index("Open PUT at 150") < written.index("Cover 1 PUT {150.00 USD} for 40")


# How many loads of the ledger it takes.


def _day_trades(count: int) -> list[Any]:
    """Sales to open at a cost of their own, each bought back in the next row."""
    return [row for at in range(count) for row in (_open(110 + at), _cover(f"{110 + at}.00 USD", 50))]


@pytest.mark.parametrize("newest_first", [False, True], ids=["oldest first", "newest first"])
def test_a_long_day_of_shorts_takes_a_few_loads(tmp_path: Path, loads: list[Path], newest_first: bool) -> None:
    rows = _day_trades(20)

    written, _ = _add(tmp_path, OLD_HOOL, rows[::-1] if newest_first else rows)

    assert written == _said(rows)
    assert len(loads) <= 5


@pytest.mark.parametrize("count", [5, 20])
def test_a_wrong_row_in_a_long_day_of_shorts_takes_a_few_loads(tmp_path: Path, loads: list[Path], count: int) -> None:
    rows = _day_trades(count)
    rows[count] = _row("Wrong", "Assets:Broker 1 HOOL {10.00 USD}", "Assets:Cash -11.00 USD")

    _, answer = _add(tmp_path, "", rows)

    assert answer["rejected_rows"] == [count]
    assert len(loads) <= 8


def test_a_short_that_another_day_covers_is_no_reason_to_look_for_another_order(
    tmp_path: Path, loads: list[Path]
) -> None:
    """The call is assigned into short stock, which is bought back the next day."""
    rows = [
        _open(200, of="CALL"),
        NAKED_CALL_ASSIGNED,
        _cover("162.00 USD", 159, units=100, of="HOOL", date="2026-05-11"),
    ]

    written, _ = _add(tmp_path, "", rows)

    assert written == _said(rows)
    assert len(loads) <= 4


def test_a_lot_that_another_day_closes_is_no_reason_to_look_for_another_order(
    tmp_path: Path, loads: list[Path]
) -> None:
    """The second cover opens a lot in every order, and the sale of it is of the next day."""
    sold = _row(
        "Sold", f"Assets:Broker -1 PUT {{150.00 USD, {DAY}}} @ 60.00 USD", "Assets:Cash 60.00 USD", "Income:Gains"
    )
    rows = [_open(150), _cover("150.00 USD", 40), _cover("150.00 USD", 40), {**sold, "date": "2026-05-11"}]

    written, _ = _add(tmp_path, "", rows)

    assert written == _said(rows)
    assert len(loads) <= 5


@pytest.mark.parametrize("newest_first", [False, True], ids=["oldest first", "newest first"])
def test_a_day_with_no_right_order_is_searched_for_no_longer_than_it_is_worth(
    tmp_path: Path, loads: list[Path], newest_first: bool
) -> None:
    """Without one of its sales to open, a cover leaves a lot that the next sale to open cannot be sold beside."""
    rows = _day_trades(30)
    del rows[30]

    written, _ = _add(tmp_path, "", rows[::-1] if newest_first else rows)

    assert len(written) == len(rows)
    assert len(loads) <= 65
