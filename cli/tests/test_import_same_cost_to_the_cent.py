"""A row is the trade that the ledger has when both cost the same to the cent for each lot (w1/811).

A broker shows 711.67 USD as the basis of 7 shares, and the lot they are of has
101.666… USD for each. So a sale whose importer gave the lot's day too, as a
refusal had asked for, was written a second time with exit 0. A file that
0.6.0 knew as duplicates was held back, since it had read no float cost.
"""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest

from bea_engine.ledger import reader
from bea_engine.ledger.rounding import half_digit, same_to_the_cent
from tests.test_import_day_order import _held
from tests.test_import_total_cost import _gains, _import, _refused, _total

#: `Sell 7 ACME#T3` is a row with the narration `Sell 7 ACME` and the broker's reference T3.
IMPORTER = """import datetime
from pathlib import Path
from beancount.core.amount import Amount
from beancount.core.data import Posting, Transaction, new_metadata
from beancount.core.number import D
from beancount.core.position import CostSpec


def leg(account, units=None, commodity=None, cost=None, price=None, quote="USD"):
    units = None if units is None else Amount(D(units), commodity)
    return Posting(account, units, cost, None if price is None else Amount(D(price), quote), None, None)


class Broker:
    name = "broker"

    def identify(self, file): return str(file).endswith(".statement")

    def account(self, file): return "ACCOUNT"

    def extract(self, file, existing_entries=None):
        entries = []
        for line, (day, name, *legs) in enumerate(eval(Path(file).read_text()), 2):
            name, _, ref = name.partition("#")
            meta = new_metadata(str(file), line, {"bank_id": ref} if ref else None)
            day, legs = datetime.date.fromisoformat(day), [leg(*one) for one in legs]
            entries.append(Transaction(meta, day, "*", None, name, frozenset(), frozenset(), legs))
        return entries


CONFIG = [Broker()]
"""
HEAD = """option "operating_currency" "USD"
option "booking_method" "FIFO"
2024-01-01 open Assets:Broker:Cash
2024-01-01 open Assets:Broker:ACME
2024-01-01 open Assets:Other:ACME
2024-01-01 open Income:Gains
2024-01-01 open Equity:Rounding
"""
SHARES = "Assets:Broker:ACME"
POSSIBLE, UNSETTLED = "possible_duplicate", "Stable ID matches an entry with different transaction data."


def _with(folder: Path, entries: str = "", account: str = "Assets:Broker") -> Path:
    folder.mkdir(exist_ok=True)
    (folder / "total_cost_importer.py").write_text(IMPORTER.replace("ACCOUNT", account))
    ledger = folder / "main.bean"
    ledger.write_text(HEAD + entries)
    reader.forget_source_lines()
    return ledger


def _leg(units: str, cost: str | None = None, price: str | None = None, account: str = SHARES) -> str:
    return repr((account, units, "ACME"))[:-1] + f", {cost}" + (f', "{price}")' if price else ")")


def _row(name: str, *legs: str, day: str = "2026-02-09", cash: str = "", money: str = "USD") -> str:
    """A trade in a file; what a purchase costs is all that it pays."""
    paid = [repr(("Assets:Broker:Cash", cash, money))] if cash else []
    gains = [] if cash.startswith("-") else ['("Income:Gains",)']
    return f"({', '.join([repr(day), repr(name), *legs, *paid, *gains])})"


def _entry(name: str, *legs: str, day: str = "2026-02-09", cash: str = "", money: str = "USD") -> str:
    """An entry of an older import, under its reference if it has one; otherwise typed."""
    name, _, ref = name.partition("#")
    ids = f'  bank_id: "{ref}"\n  import-id: "bank:{ref}"\n' if ref else ""
    paid = [f"Assets:Broker:Cash  {cash} {money}"] if cash else []
    gains = [] if cash.startswith("-") else ["Income:Gains"]
    lines = "".join(f"  {leg}\n" for leg in (*legs, *paid, *gains))
    return f'\n{day} * "{name}"\n{ids}{lines}'


def _each(number: str) -> str:
    return f'CostSpec({number}, None, "USD", None, None, None)'


def _on(day: str) -> str:
    return f"datetime.date.fromisoformat('{day}')"


def _told(ledger: Path, *rows: str, apply: bool = False, **options: Any) -> list[str]:
    reader.forget_source_lines()
    return [row["status"] for row in _import(ledger, *rows, apply=apply, **options)["rows"]]


def _why(ledger: Path, *rows: str) -> list[str]:
    reader.forget_source_lines()
    return [row["reason"] or "" for row in _import(ledger, *rows, apply=False)["rows"]]


def _held_back(ledger: Path, *rows: str, **options: Any) -> None:
    """Exit 4 and nothing written."""
    before = ledger.read_bytes()
    reader.forget_source_lines()
    with pytest.raises(Exception) as held:
        _import(ledger, *rows, **options)
    assert getattr(held.value, "exit_code", None) == 4, held.value
    assert ledger.read_bytes() == before


JANUARY = _row("Buy 30 ACME", _leg("30", _total("3050.00")), day="2026-01-09", cash="-3050.00")
TWENTIETH = _row("Buy 600 ACME", _leg("600", _total("67000.00")), day="2026-01-20", cash="-67000.00")


def _february(cost: str, name: str = "Sell 7 ACME") -> str:
    return _row(name, _leg("-7", cost, "120.00"), cash="840.00")


def _march(cost: str, name: str = "Sell 7 ACME") -> str:
    return _row(name, _leg("-7", cost, "125.00"), day="2026-03-09", cash="875.00")


def test_a_sale_is_known_after_its_importer_was_given_the_lot_s_day(tmp_path: Path) -> None:
    ledger = _with(tmp_path)
    _import(ledger, JANUARY, TWENTIETH, _february(_total("711.67")))
    reader.forget_source_lines()
    _refused(ledger, _march(_total("781.67")))

    march = _march(_total("781.67", date=_on("2026-01-20")))
    _import(ledger, march)
    year = (JANUARY, TWENTIETH, _february(_total("711.67", date=_on("2026-01-09"))), march)
    assert _told(ledger, *year) == ["duplicate", "duplicate", POSSIBLE, "duplicate"]
    assert _why(ledger, *year)[2] == (
        "Date, narration and units match, but the cost is 711.67 USD in this row and 711.667 USD in the entry; "
        "neither has a bank ID."
    )
    _held_back(ledger, *year)
    before = ledger.read_bytes()
    _told(ledger, *year, apply=True, duplicates="skip")
    assert ledger.read_bytes() == before
    assert _gains(ledger) == [("7", "711.67", "128.33"), ("7", "781.67", "93.33")]


def test_such_a_sale_is_known_by_its_id_after_its_entry_was_reworded_and_dated_anew(tmp_path: Path) -> None:
    ledger = _with(tmp_path, account=SHARES)
    _import(ledger, JANUARY, _february(_total("711.67")))
    text = ledger.read_text().replace('2026-02-09 * "Sell 7 ACME"', '2026-02-10 * "Took a profit"')
    ledger.write_text(text)
    # The id of a row with the lot's day is another one, but bea looks for the one without it too.
    row = _february(_total("711.67", date=_on("2026-01-09")))
    assert _told(ledger, row) == [POSSIBLE]
    (why,) = _why(ledger, row)
    assert why.endswith("The cost is 711.67 USD in this row and 711.667 USD in the entry."), why
    assert _told(ledger, _february(_total("716.67", date=_on("2026-01-09")))) == ["invalid"]


def test_a_purchase_is_known_after_its_importer_was_changed_from_the_price_to_the_total(tmp_path: Path) -> None:
    ledger = _with(tmp_path)
    _import(ledger, _row("Buy 30 ACME", _leg("30", _each('D("101.6667")')), day="2026-01-09", cash="-3050.00"))
    assert "{101.6667 USD}" in ledger.read_text()
    assert _told(ledger, JANUARY, TWENTIETH) == [POSSIBLE, "new"]
    _held_back(ledger, JANUARY, TWENTIETH)
    _told(ledger, JANUARY, TWENTIETH, apply=True, duplicates="skip")
    assert _held(ledger)[SHARES] == ["30 ACME 101.67 2026-01-09", "600 ACME 111.67 2026-01-20"]


#: How an importer gives a cost that 0.6.0 did not read, and so wrote as `{USD}`.
UNREAD = {
    "a float total": lambda total, units: f'CostSpec(None, {total}, "USD", None, None, None)',
    "a total as text": lambda total, units: f'CostSpec(None, "{total}", "USD", None, None, None)',
    "a float for each share": lambda total, units: _each(f"{total} / {units}"),
}


@pytest.mark.parametrize("given", UNREAD)
def test_a_file_that_0_6_0_knew_by_the_broker_s_reference_goes_through(tmp_path: Path, given: str) -> None:
    at = UNREAD[given]
    ledger = _with(
        tmp_path,
        _entry("Buy 30 ACME#T1", f"{SHARES}  30 ACME {{USD}}", day="2026-01-09", cash="-3050.00")
        + _entry("Buy 600 ACME#T2", f"{SHARES}  600 ACME {{USD}}", day="2026-01-20", cash="-67000.00")
        + _entry("Sell 7 ACME#T3", f"{SHARES}  -7 ACME {{USD}} @ 120.00 USD", cash="840.00")
        # The 23 shares that January has left, and 10 more at 111.666….
        + _entry("Sell 33 ACME#T4", f"{SHARES}  -33 ACME {{USD}} @ 125.00 USD", day="2026-03-09", cash="4125.00"),
    )
    old = (
        _row("Buy 30 ACME#T1", _leg("30", at("3050.00", 30)), day="2026-01-09", cash="-3050.00"),
        _row("Buy 600 ACME#T2", _leg("600", at("67000.00", 600)), day="2026-01-20", cash="-67000.00"),
        _february(at("711.67", 7), "Sell 7 ACME#T3"),
        _row("Sell 33 ACME#T4", _leg("-33", at("3455.00", 33), "125.00"), day="2026-03-09", cash="4125.00"),
    )
    new = _row("Buy 1 ACME#T5", _leg("1", at("130.00", 1)), day="2026-04-09", cash="-130.00")
    assert _told(ledger, *old, new, apply=True) == ["duplicate"] * 4 + ["new"]
    assert len(_gains(ledger)) == 3


@pytest.mark.parametrize("given", UNREAD)
def test_a_sale_that_0_6_0_took_from_another_lot_is_still_the_row_of_its_reference(tmp_path: Path, given: str) -> None:
    """It had not read the cost, so the sale of January's shares could take December's."""
    ledger = _with(
        tmp_path,
        _entry("Lot", f"{SHARES}  10 ACME {{80.00 USD}}", day="2025-12-09")
        + _entry("Lot", f"{SHARES}  10 ACME {{100.00 USD}}", day="2026-01-09")
        + _entry("Sell 7 ACME#T3", f"{SHARES}  -7 ACME {{USD}} @ 120.00 USD", cash="840.00"),
    )
    assert _told(ledger, _february(UNREAD[given]("700.00", 7), "Sell 7 ACME#T3")) == ["duplicate"]
    # A Decimal was read and written then too, so this row has another cost now.
    row = _february(_total("700.00"), "Sell 7 ACME#T3")
    assert _why(ledger, row) == [f"{UNSETTLED} The cost is 700.00 USD in this row and 560.00 USD in the entry."]


def test_an_old_sale_is_asked_about_after_the_fee_went_into_the_cost(tmp_path: Path) -> None:
    """The step in UPGRADING.md for a broker who counts the fee, with a sale of a part of the lot."""
    ledger = _with(
        tmp_path,
        _entry("Buy 30 ACME", f"{SHARES}  30 ACME {{# 3050.00 USD}}", day="2026-01-09", cash="-3055.00")
        + _entry("Sell 7 ACME", f"{SHARES}  -7 ACME {{# 711.67 USD}} @ 120.00 USD", cash="840.00"),
    )
    old = (
        _row("Buy 30 ACME", _leg("30", _total("3055.00")), day="2026-01-09", cash="-3055.00"),
        _february(_total("712.83")),
    )
    assert _told(ledger, *old) == [POSSIBLE, POSSIBLE]
    _told(ledger, *old, apply=True, duplicates="skip")
    assert _gains(ledger) == [("7", "712.83", "127.17")]


def test_an_old_sale_with_the_broker_s_reference_passes_once_its_entry_has_the_cost_with_the_fee(
    tmp_path: Path,
) -> None:
    """The same step where the importer gives an ID: the edit that UPGRADING.md asks for."""
    ledger = _with(
        tmp_path,
        _entry("Buy 30 ACME#T1", f"{SHARES}  30 ACME {{# 3050.00 USD}}", day="2026-01-09", cash="-3055.00")
        + _entry("Sell 7 ACME#T2", f"{SHARES}  -7 ACME {{# 711.67 USD}} @ 120.00 USD", cash="840.00"),
    )
    rows = (
        _row("Buy 30 ACME#T1", _leg("30", _total("3055.00")), day="2026-01-09", cash="-3055.00"),
        _february(_total("712.83"), "Sell 7 ACME#T2"),
        _row("Buy 10 ACME#T5", _leg("10", _total("1305.00")), day="2026-04-09", cash="-1305.00"),
    )
    assert _told(ledger, *rows) == ["duplicate", "conflict", "new"]
    assert _why(ledger, *rows)[1] == (f"{UNSETTLED} The cost is 712.83 USD in this row and 711.67 USD in the entry.")
    _held_back(ledger, *rows, duplicates="skip")

    ledger.write_text(ledger.read_text().replace("{# 711.67 USD}", "{# 712.83 USD}"))
    assert _told(ledger, *rows, apply=True) == ["duplicate", "duplicate", "new"]
    assert _gains(ledger) == [("7", "712.83", "127.17")]


@pytest.mark.parametrize(
    ("units", "booked", "given", "money", "same"),
    [
        ("30", "{101.6667 USD}", "3050.00", "USD", True),
        ("30", "{101.66666666666666666666666667 USD}", "3050.00", "USD", True),
        ("30", "{0 # 3050.00 USD}", "3050.01", "USD", True),
        ("30", "{0 # 3050.00 USD}", "3050.02", "USD", False),
        ("30", "{0 # 3050.00 USD}", "3055.00", "USD", False),
        # Nor does the cent grow with the units or with the total.
        ("600000", "{0 # 740740.00 USD}", "740740.01", "USD", True),
        ("600000", "{0 # 740740.00 USD}", "740740.02", "USD", False),
        ("7", "{0 # 9123456.78 USD}", "9123456.79", "USD", True),
        ("7", "{0 # 9123456.78 USD}", "9123456.80", "USD", False),
        ("0.12345678", "{65432.10 USD}", "8078.04", "USD", True),
        ("0.12345678", "{65432.10 USD}", "8078.05", "USD", False),
        ("3", "{0 # 1000 JPY}", "1001", "JPY", True),
        ("3", "{0 # 1000 JPY}", "1002", "JPY", False),
        ("3", "{0 # 100.000 KWD}", "100.001", "KWD", True),
        ("3", "{0 # 100.000 KWD}", "100.002", "KWD", False),
        ("3", "{0 # 0.01000000 BTC}", "0.01000001", "BTC", True),
        ("3", "{0 # 0.01000000 BTC}", "0.01000002", "BTC", False),
        ("10", "{0.00 USD}", "0.01", "USD", True),
        ("10", "{0.00 USD}", "0.02", "USD", False),
        ("-7", "{101.66667 USD} @ 101.66667 USD", "711.67", "USD", True),
        ("-7", "{101.66667 USD} @ 101.66667 USD", "711.70", "USD", False),
    ],
)
def test_a_cost_is_the_same_to_the_last_digit_that_its_currency_is_written_to(
    tmp_path: Path, units: str, booked: str, given: str, money: str, same: bool
) -> None:
    cost = _total(given).replace("USD", money)
    price = "101.66667" if units.startswith("-") else None
    for ref, statuses in (("", (POSSIBLE, "new")), ("#T1", ("duplicate", "conflict"))):
        ledger = _with(tmp_path, _entry(f"Trade{ref}", f"{SHARES}  {units} ACME {booked}"), SHARES)
        # For the short, which is opened at a cost.
        ledger.write_text(ledger.read_text().replace('"FIFO"', '"NONE"'))
        assert _told(ledger, _row(f"Trade{ref}", _leg(units, cost, price))) == [statuses[not same]]


def _fills(ref: str) -> tuple[str, str]:
    """Two fills of 100 shares on one day, which cost a cent more the second time."""
    return f"Buy 100 ACME{ref and '#' + ref + '1'}", f"Buy 100 ACME{ref and '#' + ref + '2'}"


@pytest.mark.parametrize("ref", ["", "T"])
def test_each_of_two_trades_a_cent_apart_finds_its_own_entry(tmp_path: Path, ref: str) -> None:
    first, second = _fills(ref)
    entries = [
        _entry(name, f"{SHARES}  100 ACME {{{price} USD}}") for name, price in ((first, "10.00"), (second, "10.0001"))
    ]
    known = "duplicate" if ref else POSSIBLE
    for costs in (('CostSpec(D("10.00")', 'CostSpec(D("10.0001")'), ("CostSpec(None", "CostSpec(None")):
        rows = [
            _row(name, _leg("100", f'{cost}, {total}, "USD", None, None, None)'))
            for name, cost, total in zip(
                (first, second),
                costs,
                ('D("1000.00")', 'D("1000.01")') if "None" in costs[0] else ("None", "None"),
                strict=True,
            )
        ]
        for order in (rows, rows[::-1]):
            assert _told(_with(tmp_path, "".join(entries), SHARES), *order) == [known, known]
        for at in (0, 1):
            ledger = _with(tmp_path, entries[at], SHARES)
            # The fill that is not in the ledger is no near match of the other's entry.
            assert _told(ledger, *rows)[1 - at] == "new"
            assert _told(ledger, *rows)[at] == known


def test_a_third_trade_at_one_cost_is_new_beside_the_two_in_the_ledger(tmp_path: Path) -> None:
    ledger = _with(tmp_path, _entry("Buy 30 ACME", f"{SHARES}  30 ACME {{101.6667 USD}}") * 2, SHARES)
    row = _row("Buy 30 ACME", _leg("30", _total("3050.00")))
    assert _told(ledger, row, row, row) == [POSSIBLE, POSSIBLE, "new"]


def test_a_row_leaves_its_nearest_entry_to_one_that_has_no_other(tmp_path: Path) -> None:
    for totals in (("3050.00", "3050.02"), ("3050.02", "3050.00")):
        entries = [_entry("Buy 30 ACME", f"{SHARES}  30 ACME {{0 # {total} USD}}") for total in totals]
        ledger = _with(tmp_path, "".join(entries), SHARES)
        rows = [_row("Buy 30 ACME", _leg("30", _total(total))) for total in ("3050.01", "3049.99")]
        assert _told(ledger, *rows) == [POSSIBLE, POSSIBLE]


def test_a_row_that_agrees_as_written_keeps_its_entry(tmp_path: Path) -> None:
    prices = ("10.00", "10.0001")
    ledger = _with(tmp_path, "".join(_entry("Buy", f"{SHARES}  100 ACME {{{price} USD}}") for price in prices), SHARES)
    # The second row is a cent from the first entry and two from the other one.
    rows = [_row("Buy", _leg("100", cost)) for cost in (_each('D("10.00")'), _total("999.99"))]
    assert _told(ledger, *rows) == [POSSIBLE, "new"]


def test_an_entry_that_another_row_is_by_its_id_is_no_near_match(tmp_path: Path) -> None:
    ledger = _with(tmp_path, account=SHARES)
    first, second = (_row("Buy", _leg("100", _total(total))) for total in ("1000.00", "1000.01"))
    _import(ledger, first)
    assert _told(ledger, first, second) == ["duplicate", "new"]
    assert _told(ledger, second, first) == ["new", "duplicate"]
    assert _told(ledger, second) == [POSSIBLE]


def test_a_row_that_states_no_cost_keeps_its_entry(tmp_path: Path) -> None:
    lot = _entry("Lot", f"{SHARES}  30 ACME {{101.6667 USD}}", day="2026-01-09")
    ledger = _with(tmp_path, lot + _entry("Sell 7 ACME", f"{SHARES}  -7 ACME {{}}", cash="840.00"), SHARES)
    plain, near = _row("Sell 7 ACME", _leg("-7")), _row("Sell 7 ACME", _leg("-7", _total("711.67")))
    for rows in ((plain, near), (near, plain)):
        statuses = _told(ledger, *rows)
        assert statuses[rows.index(plain)] == POSSIBLE
        assert statuses[rows.index(near)] != POSSIBLE


def test_sales_that_0_6_0_took_from_each_other_s_lots_are_all_known(tmp_path: Path) -> None:
    """It left the lot of `{# 119.00 USD}` to FIFO, so the line states another cost than the lot had."""
    lots = "".join(
        _entry(f"Lot {cost}", f"{SHARES}  1 ACME {{{cost}.00 USD}}", day="2026-01-09") for cost in (122, 125, 119)
    )
    sales = "".join(
        _entry("Sell 1 ACME", f"{SHARES}  -1 ACME {{# {cost}.00 USD}} @ 130.00 USD", cash="130.00")
        for cost in (119, 122)
    )
    ledger = _with(tmp_path, lots + sales)
    rows = [
        _row("Sell 1 ACME", _leg("-1", _total(f"{cost}.00", date=_on("2026-01-09")), "130.00"), cash="130.00")
        for cost in (119, 122)
    ]
    # The sale at 122 agrees with the lot of the first entry, and leaves it to the sale whose cost is stated there.
    assert _told(ledger, *rows) == _told(ledger, *rows[::-1]) == [POSSIBLE, POSSIBLE]


def test_two_fills_under_the_id_of_one_order_are_told_apart(tmp_path: Path) -> None:
    fills = [_row("Buy 100 ACME#O1", _leg("100", _total(total))) for total in ("1000.00", "1000.01")]
    both = [_entry("Buy 100 ACME#O1", f"{SHARES}  100 ACME {{{price} USD}}") for price in ("10.00", "10.0001")]
    assert _told(_with(tmp_path, "".join(both), SHARES), *fills) == ["duplicate", "duplicate"]
    for at, fill in enumerate(fills):
        reader.forget_source_lines()
        (row,) = _import(_with(tmp_path, "".join(both), SHARES), fill, apply=False)["rows"]
        assert ("{10.00 USD", "{10.0001 USD")[at] in row["match"]["entry"]
    # As before, the one that the ledger does not have is a conflict and is not skipped.
    assert _told(_with(tmp_path, both[0], SHARES), *fills) == ["duplicate", "conflict"]
    assert _told(_with(tmp_path, both[1], SHARES), *fills) == ["conflict", "duplicate"]


def test_what_the_entry_s_line_states_counts_although_its_lot_cost_something_else(tmp_path: Path) -> None:
    """0.6.0 put a fee that the cost leaves out into the lot."""
    bought = _entry("Buy 30 ACME", f"{SHARES}  30 ACME {{# 3050.00 USD}}", day="2026-01-09", cash="-3055.00")
    # As it was imported, and with the fee left to a row of its own.
    paid, apart = (JANUARY.replace("-3050.00", cash) for cash in ("-3055.00", "-3050.00"))
    ledger = _with(tmp_path, bought, SHARES)
    assert _told(ledger, paid) == _told(ledger, apart) == [POSSIBLE]
    named = _with(tmp_path, bought.replace('ACME"\n', 'ACME"\n  bank_id: "T1"\n  import-id: "bank:T1"\n'), SHARES)
    assert _told(named, paid.replace("Buy 30 ACME", "Buy 30 ACME#T1")) == ["duplicate"]
    # An ID is not enough where the lot cost something else and other money was paid.
    assert _told(named, apart.replace("Buy 30 ACME", "Buy 30 ACME#T1")) == ["conflict"]


def test_of_two_entries_at_one_booked_cost_the_line_says_which_one_a_row_is(tmp_path: Path) -> None:
    for other in ("{101.8333333333333333333333333 USD}", "{# 3055.00 USD}"):
        bought = [
            _entry("Buy 30 ACME", f"{SHARES}  30 ACME {cost}", day="2026-01-09", cash="-3055.00")
            for cost in ("{# 3050.00 USD}", other)
        ]
        row = JANUARY.replace("-3050.00", "-3055.00")
        for entries in (bought, bought[::-1]):
            first, second = _told(_with(tmp_path, "".join(entries), SHARES), row, row)
            assert first == POSSIBLE != second


def test_two_sales_of_one_day_that_differ_in_the_lot_s_day_and_the_money_are_two(tmp_path: Path) -> None:
    lots = "".join(
        _entry("Lot", f"{SHARES}  30 ACME {{0 # 3050.00 USD}}", day=day) for day in ("2026-01-09", "2026-01-10")
    )
    sold = _entry("Sell 7 ACME", f"{SHARES}  -7 ACME {{# 711.67 USD}} @ 120.00 USD", cash="840.00")
    row = _february(_total("711.67", date=_on("2026-01-10")))
    assert _told(_with(tmp_path, lots + sold, SHARES), row) == [POSSIBLE]
    assert _told(_with(tmp_path, lots + sold, SHARES), row.replace("840.00", "839.00")) == ["new"]


LOTS = _entry("Lot", f"{SHARES}  10 ACME {{100.00 USD}}", day="2026-01-09") + _entry(
    "Lot", f"{SHARES}  10 ACME {{101.666 USD}}", day="2026-01-10"
)
ONE_LINE = f"{SHARES}  -15 ACME {{# 1508.33 USD}} @ 120.00 USD"
TWO_LINES = (
    f"{SHARES}  -10 ACME {{100.00 USD, 2026-01-09}} @ 120.00 USD",
    f"{SHARES}  -5 ACME {{101.666 USD, 2026-01-10}} @ 120.00 USD",
)


@pytest.mark.parametrize("lines", [(ONE_LINE,), TWO_LINES], ids=["one line", "a line for each lot"])
@pytest.mark.parametrize("ref", ["", "#T1"])
def test_a_sale_over_two_lots_may_be_a_cent_off_for_each(tmp_path: Path, ref: str, lines: tuple[str, ...]) -> None:
    ledger = _with(tmp_path, LOTS + _entry(f"Sell{ref}", *lines, cash="1800.00"))
    known, other = ("duplicate", "conflict") if ref else (POSSIBLE, "invalid")

    def at(total: str) -> list[str]:
        return [_row(f"Sell{ref}", _leg("-15", _total(total), "120.00"), cash="1800.00")]

    assert _told(ledger, *at("1508.34")) == [known]
    # Under an ID the line that gives the total itself has the last word.
    assert _told(ledger, *at("1508.35")) == ["conflict" if ref and len(lines) == 1 else known]
    assert _told(ledger, *at("1513.33")) == [other]
    days = ("2026-01-09", "2026-01-10")
    for first, second, status in ((*days, known), (*days[::-1], other if len(lines) == 2 else known)):
        legs = (
            _leg("-10", _total("1000.00", date=_on(first)), "120.00"),
            _leg("-5", _total("508.33", date=_on(second)), "120.00"),
        )
        assert _told(ledger, _row(f"Sell{ref}", *legs, cash="1800.00")) == [status]


def test_two_fills_of_a_sale_at_two_prices_over_three_lots_are_known(tmp_path: Path) -> None:
    lots = LOTS + _entry("Lot", f"{SHARES}  10 ACME {{103.333 USD}}", day="2026-01-11")
    lines = (f"{SHARES}  -15 ACME {{}} @ 120.00 USD", f"{SHARES}  -12 ACME {{}} @ 121.00 USD")
    ledger = _with(tmp_path, lots + _entry("Sell#T1", *lines, cash="3252.00"))

    def at(second: str) -> str:
        legs = (_leg("-15", _total("1508.33"), "120.00"), _leg("-12", _total(second), "121.00"))
        return _row("Sell#T1", *legs, cash="3252.00")

    # 5 at 101.666 and 7 at 103.333.
    assert _told(ledger, at("1231.66")) == ["duplicate"]
    assert _told(ledger, at("1236.66")) == ["conflict"]


def test_two_legs_that_share_out_one_total_in_another_way_are_another_sale(tmp_path: Path) -> None:
    ledger = _with(tmp_path, LOTS + _entry("Sell#T1", *TWO_LINES, cash="1800.00"))

    def at(first: str, second: str) -> str:
        return _row("Sell#T1", *(_leg(*leg, "120.00") for leg in (("-10", first), ("-5", second))), cash="1800.00")

    assert _told(ledger, at(_total("1000.00"), _total("508.33"))) == ["duplicate"]
    assert _told(ledger, at(_total("1016.66"), _total("491.67"))) == ["conflict"]


@pytest.mark.parametrize("entry_day", [False, True])
@pytest.mark.parametrize("row_day", ["", "2026-01-09", "2026-01-10"])
def test_the_lot_s_day_counts_where_both_sides_state_it(tmp_path: Path, entry_day: bool, row_day: str) -> None:
    lot = _entry("Lot", f"{SHARES}  30 ACME {{0 # 3050.00 USD}}", day="2026-01-09")
    stated = "{101.6666666666666666666666667 USD" + (", 2026-01-09}" if entry_day else "}")
    ledger = _with(tmp_path, lot + _entry("Sell#T1", f"{SHARES}  -7 ACME {stated} @ 120.00 USD", cash="840.00"))
    cost = _total("711.67", date=_on(row_day)) if row_day else _total("711.67")
    row = _row("Sell#T1", _leg("-7", cost, "120.00"), cash="840.00")
    assert _told(ledger, row) == ["conflict" if entry_day and row_day == "2026-01-10" else "duplicate"]


def _abroad(rate: str, cash: str = "-6525.67") -> str:
    """60 shares for 6000.00 EUR, paid in dollars at a rate for each."""
    shares = f'("{SHARES}", "60", "ACME", CostSpec(D("100.00"), None, "EUR", None, None, None))'
    return _row("Buy abroad", shares, f'("Assets:Broker:Cash", "{cash}", "USD", None, {rate}, "EUR")').replace(
        "Income:Gains", "Equity:Rounding"
    )


@pytest.mark.parametrize(
    ("row", "status"),
    [
        (_abroad('D("6000.00") / D("6525.67")'), POSSIBLE),
        (_abroad('"0.9194"'), POSSIBLE),
        (_abroad('"0.9200"'), "new"),
        (_abroad('"0.9194"', "-6525.00"), "new"),
    ],
)
def test_a_purchase_abroad_is_known_by_a_rate_that_is_printed_to_four_digits(
    tmp_path: Path, row: str, status: str
) -> None:
    entry = (
        f'\n2026-02-09 * "Buy abroad"\n  {SHARES}  60 ACME {{100.00 EUR}}\n'
        "  Assets:Broker:Cash  -6525.67 USD @ 0.9194 EUR\n  Equity:Rounding\n"
    )
    for account in ("Assets:Broker", SHARES, "Assets:Broker:Cash"):
        ledger = _with(tmp_path, entry, account)
        # The shares' own account does not see the rate, so any row with these shares is the entry.
        assert _told(ledger, row) == [POSSIBLE if account == SHARES else status]


def test_what_is_printed_of_a_price_explains_only_what_it_leaves_out(tmp_path: Path) -> None:
    """600,000 shares at 1.2346, printed to four digits, can have cost 30 USD more or less."""
    entry = f'\n2026-02-09 * "Buy"\n  {SHARES}  600000 ACME {{1.2346 USD}}\n  Assets:Broker:Cash  -740760.00 USD\n'
    ledger = _with(tmp_path, entry, SHARES)

    def at(total: str, cash: str) -> str:
        return _row("Buy", _leg("600000", _total(total)), cash=cash)

    assert _told(ledger, at("740740.00", "-740760.00")) == [POSSIBLE]
    # Two fills of one day: what was paid tells them apart.
    assert _told(ledger, at("740740.00", "-740740.00")) == ["new"]
    other = entry.replace("-740760.00 USD\n", "-740740.00 USD\n  Equity:Rounding  -20.00 USD\n")
    for entries in (entry + other, other + entry):
        again = _import(_with(tmp_path, entries, SHARES), at("740740.00", "-740760.00"), apply=False)
        assert "-740760.00 USD" in again["rows"][0]["match"]["entry"]
    # More than the digits leave out, so this is a purchase that does not balance.
    assert _told(ledger, at("740700.00", "-740760.00")) == ["invalid"]


def test_shares_moved_from_another_account_are_the_other_side_of_the_move(tmp_path: Path) -> None:
    move = (
        '\n2026-02-09 * "Move"\n  Assets:Other:ACME  -7 ACME {# 711.67 USD}\n'
        f"  {SHARES}  7 ACME {{# 711.67 USD, 2026-01-09}}\n"
    )
    lot = _entry("Lot", "Assets:Other:ACME  30 ACME {0 # 3050.00 USD}", day="2026-01-09")
    ledger = _with(tmp_path, lot + move)

    def received(total: str) -> str:
        return _row("Received 7 ACME", _leg("7", _total(total, date=_on("2026-01-09"))))

    (why,) = _why(ledger, received("711.67"))
    assert why.startswith("A transfer from Assets:Other:ACME dated the same day already posts 7 ACME"), why
    assert _told(ledger, received("711.66")) == [POSSIBLE]
    assert _told(ledger, received("716.67")) == ["new"]

    # A row that is nearly an entry of its own leaves the move to the other one.
    typed = _entry("Received 7 ACME", f"{SHARES}  7 ACME {{101.66667 USD, 2026-01-09}}")
    both = _with(tmp_path, lot + move + typed)
    journal = received("711.67").replace("Received 7 ACME", "Journal")
    assert _told(both, received("711.67"), journal) == [POSSIBLE, POSSIBLE]


def test_figures_are_one_to_a_cent_for_each_lot() -> None:
    assert same_to_the_cent(Decimal("711.67"), Decimal("711.66"), "USD")
    assert not same_to_the_cent(Decimal("711.67"), Decimal("711.65"), "USD")
    assert same_to_the_cent(Decimal("711.67"), Decimal("711.65"), "USD", 2)
    assert same_to_the_cent(Decimal("6000.00"), Decimal("5999.70"), "EUR", printed=Decimal("0.33"))
    assert half_digit(Decimal("0.9194"), "EUR") == Decimal("0.00005")
    # A price that is typed without cents is not rounded to them.
    assert half_digit(Decimal("120"), "USD") == half_digit(Decimal("120.00"), "USD") == Decimal("0.005")
