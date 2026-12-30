"""A lot that comes back at another cost, by its date, is the one given up, whatever takes the difference (w1/798).

A bond's premium for the year, a discount that accretes and the interest that a savings bond keeps give a lot another
cost, and `Income:Interest` or an expense takes the difference. The refusal told the sale of another lot, `-5 NOTE
{985.00 USD, 2025-02-04} @ 1009.00 USD`, and pasted it booked a gain that never was. Under FIFO `{}` took that lot
without a word. Every form here is pasted, and the lots, the income and `report capital-gains` are compared with what
the year was.
"""

from __future__ import annotations

import json
import re
from collections import defaultdict
from collections.abc import Callable
from decimal import Decimal
from functools import partial
from pathlib import Path
from typing import NamedTuple

import pytest
from beancount import loader
from beancount.core.data import Transaction
from typer.testing import CliRunner

from bea_engine import protocol, report
from bea_engine.ledger import adding, appending, updating
from cli.main import app
from tests.test_cover_with_no_short_held import IMPORTER, _entry
from tests.test_uncosted_sale_refused import _bea

DAY = "2025-12-31"
METHODS = ["STRICT", "STRICT_WITH_SIZE", "FIFO", "LIFO", "HIFO", "NONE"]
BONDS = "Assets:Bonds"
OPENS = 'option "operating_currency" "USD"\n' + "".join(
    f"2025-01-01 open {account}\n"
    for account in (
        "Assets:Cash", "Assets:Other", "Income:Interest", "Income:Dividends", "Income:Gains", "Income:Unrealized",
        "Expenses:Amortization", "Expenses:Losses", "Expenses:Fees", "Equity:OID", "Equity:Opening",
    )
)  # fmt: skip

A, B, C = "985.00 USD, 2025-02-04", "1012.00 USD, 2025-02-05", "990.00 USD, 2025-02-07"
ONE, TWO = (("5", B),), (("10", A), ("5", B))
THREE = (*TWO, ("4", C))
SAME_DAY = (("10", A), ("5", "1012.00 USD, 2025-02-04"))
SAME_COST = (("10", "1012.00 USD, 2025-02-04"), ("5", B))
LABELS = (("10", A), ("5", '1012.00 USD, 2025-02-04, "b"'))
STOCK = (("10", "100.00 USD, 2025-01-10"), ("10", "120.00 USD, 2025-02-10"))


def _of(units: str, cost: str, *, unit: str = "NOTE") -> str:
    """A posting of units, at a cost or, with `""`, with none: `_of("-5", B)`."""
    return f"{BONDS} {units} {unit}" + (cost and f" {{{cost}}}")


OUT, DOWN, UP = _of("-5", ""), _of("5", "1009.00 USD, 2025-02-05"), _of("5", "1015.00 USD, 2025-02-05")
COUPON, INTEREST, EXPENSE = "Assets:Cash 100.00 USD", "Income:Interest", "Expenses:Amortization"
OLD = (_of("-5", B),)

SAYS = "that Assets:Bonds takes back at another cost under the date of a lot it holds, as an amortization does,"
NAME = "For an amortization, an accretion or another new cost, name"
NEVER = "with a {}, which NONE booking never fills from a held lot."


def _ledger(tmp_path: Path, lots: tuple[tuple[str, str], ...] = TWO, method: str = "STRICT") -> Path:
    bought = "".join(
        _entry(cost.split(", ")[1], "Buy", _of(units, cost), "Equity:Opening") for units, cost in lots
    )  # fmt: skip
    ledger = tmp_path / "main.bean"
    ledger.write_text(f'{OPENS}2025-01-01 open {BONDS} "{method}"\n{bought}')
    return ledger


def _add(ledger: Path, postings: tuple[str, ...], day: str = DAY) -> list[str]:
    request = {"date": day, "narration": "Restated", "postings": list(postings)}
    return list(adding.answer(ledger, "transaction", request)["warnings"])


def _told(ledger: Path, add: Callable[[], object]) -> str:
    """How a write is refused, checking that nothing is written."""
    before = ledger.read_text()
    with pytest.raises((protocol.EngineError, protocol.UsageError)) as refused:
        add()
    assert ledger.read_text() == before
    return " ".join([str(refused.value), *(getattr(refused.value, "details", None) or [])])


def _form(said: str) -> tuple[str, ...]:
    """The postings that the refusal writes for a lot at another cost."""
    return tuple(re.findall(r"'([^']+)'", re.findall(f"{re.escape(NAME)} [^:]+: (.+?)\\.(?= |$)", said)[0]))


#: Old units, with their lot, with `{}` or with neither.
OLD_UNITS = re.compile(r"\S+ -[\d.]+ (?!USD)[A-Z]+( \{.*\})?")


def _braced(postings: tuple[str, ...]) -> tuple[str, ...]:
    """The old units with `{}`, where they name no lot."""
    return tuple(own + " {}" if (old := OLD_UNITS.fullmatch(own)) and not old[1] else own for own in postings)


def _pasted(postings: tuple[str, ...], form: tuple[str, ...]) -> tuple[str, ...]:
    """The entry with the postings of the form in place of the old units, and of the new ones that it dates."""
    dated = [own for own in form if not own.split()[1].startswith("-")]
    kept = [own for own in postings if not OLD_UNITS.fullmatch(own)]
    return (*form, *(own for own in kept if not dated or not own.startswith(BONDS)))


Lots = dict[tuple[str, str], Decimal]


def _lots(ledger: Path) -> Lots:
    """The units held at each cost and date."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert not errors, errors
    held: Lots = defaultdict(Decimal)
    for entry in entries:
        for leg in entry.postings if isinstance(entry, Transaction) else ():
            if leg.account == BONDS:
                assert leg.cost is not None, leg
                held[f"{leg.cost.number.normalize():f}", str(leg.cost.date)] += leg.units.number
    return {lot: units for lot, units in held.items() if units}


def _moved(held: Lots, postings: tuple[str, ...]) -> tuple[Lots, Decimal]:
    """The lots once the postings, each with its cost and date, are booked, and what they put in or take out."""
    after, cost = defaultdict(Decimal, held), Decimal(0)
    for own in postings:
        if own.startswith(BONDS):
            units = Decimal(own.split()[1])
            total, number, date = re.findall(r"\{(\{?)([\d.]+) USD, ([\d-]+)", own)[0]
            each = Decimal(number) / (units if total else 1)
            after[f"{each.normalize():f}", date] += units
            cost += units * each
    return {lot: units for lot, units in after.items() if units}, cost


def _is_the_year(ledger: Path, held: Lots, written: tuple[str, ...]) -> None:
    """Checks the lots, what each account got and the report against the entry with the right lots."""
    lots, cost = _moved(held, written)
    assert _lots(ledger) == lots
    entry = [entry for entry in loader.load_file(str(ledger))[0] if isinstance(entry, Transaction)][-1]
    money = [own for own in written if not own.startswith(BONDS)]
    typed = {own.split()[0]: Decimal(own.split()[1]) for own in money if " " in own}
    got = {leg.account: leg.units.number for leg in entry.postings if leg.cost is None}
    assert {account: got[account] for account in typed} == typed
    for account in (own for own in money if " " not in own):
        assert got[account] == -cost - sum(typed.values())
    assert report.answer(ledger, "capital-gains", from_date="2025-01-01")["rows"] == []


class Case(NamedTuple):
    postings: tuple[str, ...]
    form: tuple[str, ...] = OLD  # the postings that the refusal writes
    lots: tuple[tuple[str, str], ...] = TWO


RESTATED: dict[str, Case] = {
    "amortization": Case((OUT, DOWN, f"{INTEREST} 15.00 USD")),
    "amortization, income to fill": Case((OUT, DOWN, INTEREST)),
    "amortization, expense to fill": Case((OUT, DOWN, EXPENSE)),
    "the income first": Case((INTEREST, DOWN, OUT)),
    "a coupon, income to fill": Case((COUPON, OUT, DOWN, INTEREST)),
    "a coupon, income typed": Case((COUPON, OUT, DOWN, f"{INTEREST} -85.00 USD")),
    "a coupon to income, an expense to fill": Case((COUPON, OUT, DOWN, f"{INTEREST} -100.00 USD", EXPENSE)),
    "a coupon less a fee": Case(("Assets:Cash 99.00 USD", "Expenses:Fees 1.00 USD", OUT, DOWN, INTEREST)),
    "a coupon, cash to fill": Case(("Assets:Cash", OUT, DOWN, f"{INTEREST} -85.00 USD")),
    "income of 0 and an expense to fill": Case((OUT, DOWN, f"{INTEREST} 0.00 USD", EXPENSE)),
    "interest kept in the only lot": Case((OUT, UP, INTEREST), lots=ONE),
    "interest kept in the only lot, typed": Case((OUT, UP, f"{INTEREST} -15.00 USD"), lots=ONE),
    "accretion": Case((OUT, UP, INTEREST)),
    "accretion, typed": Case((OUT, UP, f"{INTEREST} -15.00 USD")),
    "marked to market": Case((OUT, UP, "Income:Unrealized")),
    "a dividend beside a return of capital": Case(
        (_of("-10", ""), _of("10", "115.00 USD, 2025-02-10"), "Assets:Cash 62.00 USD", "Income:Dividends"),
        (_of("-10", STOCK[1][1]),),
        STOCK,
    ),
    "a dividend with no money": Case(
        (_of("-10", ""), _of("10", "125.00 USD, 2025-02-10"), "Income:Dividends"), (_of("-10", STOCK[1][1]),), STOCK
    ),
    # Which lot, and how much of it.
    "the first of three": Case(
        (_of("-10", ""), _of("10", "986.00 USD, 2025-02-04"), INTEREST), (_of("-10", A),), THREE
    ),
    "the second of three": Case((OUT, DOWN, INTEREST), lots=THREE),
    "the last of three": Case((_of("-4", ""), _of("4", "991.00 USD, 2025-02-07"), INTEREST), (_of("-4", C),), THREE),
    "a part of the first": Case((OUT, _of("5", "986.00 USD, 2025-02-04"), INTEREST), (_of("-5", A),), THREE),
    "a part of the last": Case(
        (_of("-1.5", ""), _of("1.5", "991.00 USD, 2025-02-07"), EXPENSE), (_of("-1.5", C),), THREE
    ),
    "two lots of one day, told apart by the amount": Case(
        (OUT, _of("5", "1009.00 USD, 2025-02-04"), f"{INTEREST} 15.00 USD"), (_of("-5", SAME_DAY[1][1]),), SAME_DAY
    ),
    "two lots of one day, told apart by the label": Case(
        (OUT, _of("5", '1009.00 USD, 2025-02-04, "b"'), INTEREST), (_of("-5", LABELS[1][1]),), LABELS
    ),
    "the label alone": Case(
        (OUT, _of("5", '1009.00 USD, "b"'), INTEREST),
        (_of("-5", LABELS[1][1]), _of("5", '1009.00 USD, 2025-02-04, "b"')),
        LABELS,
    ),
    "two lots of one cost": Case((OUT, DOWN, f"{EXPENSE} 15.00 USD"), lots=SAME_COST),
    "both lots, one posting for all": Case(
        (_of("-15", ""), _of("10", "986.00 USD, 2025-02-04"), DOWN, INTEREST), (_of("-10", A), *OLD)
    ),
    "both lots, a posting for each": Case(
        (_of("-10", ""), OUT, _of("10", "986.00 USD, 2025-02-04"), DOWN, f"{INTEREST} 5.00 USD"), (_of("-10", A), *OLD)
    ),
    "a part of both lots": Case(
        (_of("-6", ""), _of("3", "986.00 USD, 2025-02-04"), _of("3", "1009.00 USD, 2025-02-05"), INTEREST),
        (_of("-3", A), _of("-3", B)),
    ),
    "one of two lots named": Case(
        (_of("-2", A), _of("-3", ""), _of("2", "986.00 USD, 2025-02-04"), _of("3", "1009.00 USD, 2025-02-05"),
         INTEREST),
        (_of("-2", A), _of("-3", B)),
    ),
    "one lot into two": Case(
        (OUT, _of("2", "1009.00 USD, 2025-02-05"), _of("3", "1010.00 USD, 2025-02-05"), INTEREST)
    ),
    # How much the cost changes.
    "written down to 20 %": Case((OUT, _of("5", "202.40 USD, 2025-02-05"), "Expenses:Losses")),
    "written down to 20 %, typed": Case((OUT, _of("5", "202.40 USD, 2025-02-05"), "Income:Interest 4048.00 USD")),
    "written off": Case((OUT, _of("5", "0.00 USD, 2025-02-05"), "Expenses:Losses")),
    "a total cost": Case((OUT, f"{BONDS} 5 NOTE {{{{5045.00 USD, 2025-02-05}}}}", INTEREST)),
}  # fmt: skip


@pytest.mark.parametrize("spec", ["", "{}"], ids=["bare", "braces"])
@pytest.mark.parametrize("name", RESTATED)
def test_the_lot_of_the_date_is_named_with_no_price(tmp_path: Path, name: str, spec: str) -> None:
    case = RESTATED[name]
    ledger = _ledger(tmp_path, case.lots)
    held, postings = _lots(ledger), _braced(case.postings) if spec else case.postings
    if spec and case.lots == ONE or name.startswith("both lots") and "one posting" in name and spec:
        assert _add(ledger, postings) == []  # STRICT booking matches the only lot, and the whole holding.
        _is_the_year(ledger, held, _pasted(case.postings, case.form))
        return

    said = _told(ledger, lambda: _add(ledger, postings))

    assert _form(said) == case.form
    assert f"under the {'label' if name == 'the label alone' else 'date'} of a lot it holds" in said
    assert " PRICE" not in said and " @ " not in said and "Income:Gains" not in said and "For a sale" not in said
    blank = next((own for own in postings if " " not in own), "")
    assert said.count("Keep the other postings" + (blank and f", {blank} with no amount among them") + ".") == 1
    written = _pasted(postings, _form(said))
    assert _add(ledger, written) == []
    _is_the_year(ledger, held, written)


#: What each booking method takes for a `{}` of 2 units, of the lots at 985.00, 1012.00 and 990.00.
TAKES = {"FIFO": A, "LIFO": C, "HIFO": B}


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize("lot", [A, B, C], ids=["first", "middle", "last"])
@pytest.mark.parametrize("spec", ["", "{}"], ids=["bare", "braces"])
@pytest.mark.parametrize("taker", [INTEREST, EXPENSE])
def test_braces_are_written_only_where_the_booking_takes_that_lot(
    tmp_path: Path, method: str, lot: str, spec: str, taker: str
) -> None:
    ledger = _ledger(tmp_path, THREE, method)
    held, date = _lots(ledger), lot.split(", ")[1]
    new = _of("2", f"1000.00 USD, {date}")
    postings = (_of("-2", "") + (spec and " {}"), new, taker)
    right = (_of("-2", lot), new, taker)

    if spec and TAKES.get(method) == lot:
        assert _add(ledger, postings) == []
        _is_the_year(ledger, held, right)
        return
    said = _told(ledger, lambda: _add(ledger, postings))

    assert f"gives up NOTE {SAYS}" in said
    assert _form(said) == right[:1]
    if spec and method in TAKES:
        taken = f"2 NOTE {{{TAKES[method]}}}"
        assert (
            f"with a {{}}, which {method} booking fills from {taken}, not from the lot the other postings fit." in said
        )
    elif spec:
        assert (NEVER if method == "NONE" else f"which {method} booking matches ") in said
    assert _add(ledger, right) == []
    _is_the_year(ledger, held, right)


@pytest.mark.parametrize("method", METHODS)
def test_a_ticker_of_one_letter_that_ends_the_entry_is_read_too(tmp_path: Path, method: str) -> None:
    """Beancount reads no `-5 T` at the very end of a text, which the entry was asked about as."""
    ledger = _ledger(tmp_path, method=method)
    ledger.write_text(ledger.read_text().replace(" NOTE ", " T "))

    said = _told(ledger, lambda: _add(ledger, (INTEREST, DOWN.replace("NOTE", "T"), "Assets:Bonds -5 T")))

    assert _form(said) == ("Assets:Bonds -5 T {1012.00 USD, 2025-02-05}",)


#: Entries whose words were right, or of which the date does not say enough. They are told a sale, or written.
KEPT: dict[str, tuple[Case, str, str]] = {
    "bought again on the day": (
        Case((OUT, _of("5", f"1009.00 USD, {DAY}"), "Income:Gains")), "For a sale", "written"
    ),
    "bought again on the day of the lot": (
        Case((OUT, _of("5", f"1009.00 USD, {DAY}"), "Income:Gains"), lots=(("5", f"1012.00 USD, {DAY}"),)),
        "For a sale", "written",
    ),
    "bought again with no date": (Case((OUT, _of("5", "1009.00 USD"), "Income:Gains")), "For a sale", "written"),
    "the interest with no date": (Case((OUT, _of("5", "1009.00 USD"), INTEREST)), "For a sale", "written"),
    "dated when it settled": (
        Case((_of("-4", ""), _of("4", "991.00 USD, 2025-12-29"), "Income:Gains"),
             lots=(*TWO, ("4", "990.00 USD, 2025-12-29"))),
        "For a sale", "written",
    ),
    "the interest of a lot of the day": (
        Case((OUT, _of("5", f"1009.00 USD, {DAY}"), INTEREST), lots=(("5", f"1012.00 USD, {DAY}"),)),
        "For a sale", "written",
    ),
    "the interest of the only lot with no date": (
        Case((OUT, _of("5", "1009.00 USD"), INTEREST), lots=ONE), "For a sale", "written"
    ),
    "taken by another account": (
        Case((OUT, "Assets:Other 5 NOTE {1009.00 USD, 2025-02-05}", INTEREST)), "For a sale", "written"
    ),
    "the lot's own cost, all typed": (
        Case((COUPON, OUT, _of("5", B), f"{INTEREST} -100.00 USD")), "", "refused"
    ),
    "a date of no lot": (Case((OUT, _of("5", "1009.00 USD, 2025-03-05"), INTEREST)), "For a sale", "written"),
    "bought again for less, cash and a gain": (
        Case((_of("-10", ""), _of("10", "95.00 USD, 2025-01-10"), "Assets:Cash 850.00 USD", "Income:Gains"),
             lots=STOCK),
        "For a sale", "written",
    ),
    "two lots of one day, nothing typed": (
        Case((OUT, _of("5", "1009.00 USD, 2025-02-04"), INTEREST), lots=SAME_DAY), "For a sale", "written"
    ),
    "the amount fits the other lot": (
        Case((OUT, DOWN, f"{INTEREST} -120.00 USD")), "For a sale", "written"
    ),
    "fewer units back": (
        Case((OUT, _of("4", "1009.00 USD, 2025-02-05"), "Assets:Cash 1000.00 USD", INTEREST)), "For a sale", "written"
    ),
    "more units back": (Case((OUT, _of("6", "843.33 USD, 2025-02-05"), INTEREST)), "For a sale", "written"),
    "the lot's own cost": (Case((OUT, _of("5", B), INTEREST)), "For a sale", "written"),
    "goods put back in the lot they came from": (
        Case((OUT, _of("5", B), "Assets:Cash 40.00 USD", INTEREST)), "For a sale", "written"
    ),
    "another currency": (Case((OUT, _of("5", "900.00 EUR, 2025-02-05"), INTEREST)), "For a sale", "refused"),
    "a posting of no units": (Case((OUT, DOWN, _of("0", B), INTEREST)), "For a sale", "refused"),
    "a return of capital": (
        Case((OUT, DOWN, "Assets:Cash")), "For a return of capital or a spin-off, name the lot", "refused"
    ),
    "a cost corrected against equity": (
        Case((OUT, DOWN, "Equity:Opening")), "For a return of capital or a spin-off, name the lot", "refused"
    ),
    "an expense typed": (
        Case((OUT, DOWN, f"{EXPENSE} 15.00 USD")), "15.00 USD is what 5 NOTE cost, less the cost of what comes in,",
        "refused",
    ),
    "a swap between two owners": (
        Case((OUT, f"Assets:Other 5 NOTE {{{A}}}", "Assets:Other -5 NOTE {}", _of("5", "1000.00 USD, 2025-02-05"),
              "Equity:OID")),
        "", "refused",
    ),
}  # fmt: skip


@pytest.mark.parametrize("name", KEPT)
def test_what_else_it_may_be_is_told_as_before(tmp_path: Path, name: str) -> None:
    """Bare, it keeps its words. With `{}` under FIFO, what was written still is, and the rest is no amortization."""
    case, words, under_fifo = KEPT[name]
    ledger = _ledger(tmp_path, case.lots)

    said = _told(ledger, lambda: _add(ledger, case.postings))
    assert words in said and SAYS not in said, said

    ledger = _ledger(tmp_path, case.lots, "FIFO")
    if under_fifo == "written":
        before = ledger.read_text()
        assert not [warning for warning in _add(ledger, _braced(case.postings)) if SAYS in warning]
        assert ledger.read_text() != before
    elif "typed" not in name:
        assert NAME not in _told(ledger, lambda: _add(ledger, _braced(case.postings)))


def test_an_expense_typed_under_fifo_is_told_the_lot_and_not_only_that_it_does_not_balance(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, method="FIFO")
    postings = (f"{OUT} {{}}", DOWN, f"{EXPENSE} 15.00 USD")

    assert _form(_told(ledger, lambda: _add(ledger, postings))) == OLD


def test_braces_that_balance_with_a_lot_of_another_day_are_refused(tmp_path: Path) -> None:
    """Two lots of one cost: every amount is typed and right, and FIFO booking takes the older one."""
    ledger = _ledger(tmp_path, SAME_COST, "FIFO")
    held, rest = _lots(ledger), (DOWN, f"{INTEREST} 15.00 USD")

    said = _told(ledger, lambda: _add(ledger, (f"{OUT} {{}}", *rest)))

    assert _form(said) == OLD
    assert "which FIFO booking fills from 5 NOTE {1012.00 USD, 2025-02-04}, not from the lot" in said
    older = (f"{OUT} {{}}", _of("5", "1009.00 USD, 2025-02-04"), rest[1])
    assert _add(ledger, (*OLD, *rest)) == [] and _add(ledger, older, "2026-01-02") == []
    assert _lots(ledger) == _moved(held, (*OLD, DOWN, _of("-5", SAME_COST[0][1]), older[1]))[0]


def test_an_amount_that_fits_no_lot_is_told_how_far_it_is_off(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    said = _told(ledger, lambda: _add(ledger, (OUT, DOWN, f"{INTEREST} 14.00 USD")))

    assert _form(said) == OLD
    assert "The postings are then 1.00 USD apart: correct an amount. Keep the other postings." in said
    # Money that comes in may be what the units were sold for.
    said = _told(ledger, lambda: _add(ledger, (OUT, DOWN, f"{INTEREST} 14.00 USD", "Assets:Cash 100.00 USD")))
    assert "For a sale" in said and "apart" not in said


def test_a_gains_account_is_given_the_price_of_a_sale_as_well(tmp_path: Path) -> None:
    """A wash sale's new lot has the old date, and a write-down may be booked to gains: the account does not say."""
    ledger = _ledger(tmp_path)
    held = _lots(ledger)

    said = _told(ledger, lambda: _add(ledger, (OUT, UP, "Income:Gains")))

    assert _form(said) == OLD
    sale = f"{OLD[0]} @ 1015.00 USD"
    assert (
        f"If the units were sold and bought back, price them: '{sale}'. Keep the other postings, Income:Gains" in said
    )
    other = ledger.with_name("sold.bean")
    other.write_text(ledger.read_text())
    assert _add(ledger, (*OLD, UP, "Income:Gains")) == []
    _is_the_year(ledger, held, (*OLD, UP, "Income:Gains"))
    assert _add(other, (sale, UP, "Income:Gains")) == []
    assert _lots(other) == _lots(ledger)
    assert [row["gain"]["number"] for row in report.answer(other, "capital-gains", from_date=DAY)["rows"]] == [15]


def test_a_cost_that_the_lot_had_before_is_no_new_one(tmp_path: Path) -> None:
    """Sold at a loss and put back: the lot is there again at its first cost, and the entry is as it was."""
    ledger = _ledger(tmp_path, method="FIFO")
    assert _add(ledger, (*OLD, DOWN, INTEREST), "2025-06-30") == []
    assert _add(ledger, (f"{OUT} {{}}", _of("5", B), INTEREST)) == []

    ledger = _ledger(tmp_path)
    assert _add(ledger, (*OLD, DOWN, INTEREST), "2025-06-30") == []
    assert SAYS not in _told(ledger, lambda: _add(ledger, (OUT, _of("5", B), INTEREST)))
    # A typed amount that only this lot fits says it all the same.
    said = _told(ledger, lambda: _add(ledger, (OUT, _of("5", B), f"{INTEREST} -15.00 USD")))
    assert _form(said) == (_of("-5", "1009.00 USD, 2025-02-05"),)


def test_the_oldest_lot_with_only_its_date_changed_is_still_written(tmp_path: Path) -> None:
    """The date of the units that FIFO booking takes is corrected, and the date is that of another lot."""
    ledger = _ledger(tmp_path, method="FIFO")

    assert _add(ledger, (f"{OUT} {{}}", _of("5", "985.00 USD, 2025-02-05"), "Equity:Opening")) == []


def test_a_return_of_capital_names_the_lots_of_the_dates_typed(tmp_path: Path) -> None:
    """20 units dated as the second lot are no 3 of the first and 17 of the second, which balance as well."""
    lots = (("3", "100.00 USD, 2025-01-10"), ("20", "120.00 USD, 2025-02-10"))
    postings = (_of("-20", ""), _of("20", "115.00 USD, 2025-02-10"), "Assets:Cash")
    for method in ("STRICT", "FIFO"):
        ledger = _ledger(tmp_path, lots, method)
        held = _lots(ledger)
        for told in (postings, _braced(postings)):
            said = _told(ledger, partial(_add, ledger, told))
            assert f"name the lot on the old units: '{_of('-20', lots[1][1])}'." in said
        written = (_of("-20", lots[1][1]), *postings[1:])
        assert _add(ledger, written) == []
        _is_the_year(ledger, held, written)


def _row(day: str, *postings: str) -> dict[str, object]:
    legs = [own.split(" ", 1) for own in postings]
    return {
        "date": day, "narration": "Restated",
        "postings": [dict(zip(("account", "amount"), leg, strict=False)) for leg in legs],
    }  # fmt: skip


@pytest.mark.parametrize("method", ["STRICT", "FIFO", "LIFO"])
def test_the_rows_of_a_batch_are_each_given_their_lot(tmp_path: Path, method: str) -> None:
    """The second year is told the cost that the first one leaves, though both rows are refused."""
    ledger = _ledger(tmp_path, THREE, method)
    held = _lots(ledger)
    later = _of("5", "1006.00 USD, 2025-02-05")
    rows = [
        _row("2025-12-30", f"{OUT} {{}}", DOWN, INTEREST),
        _row("2025-12-30", COUPON, "Income:Interest -100.00 USD"),
        _row("2025-12-31", COUPON, f"{OUT} {{}}", later, INTEREST),
    ]

    def add(*, partial: bool = False) -> dict[str, object]:
        return adding.answer(ledger, "transactions", {"rows": rows, "partial": partial})

    said = _told(ledger, add)

    first, second = re.split(r"(?=Row 3)", said)
    assert "Row 1, postings.0" in first and "Row 3, postings.1" in second
    assert _form(first) == OLD
    assert _form(second) == (_of("-5", "1009.00 USD, 2025-02-05"),)
    before = ledger.read_text()
    with pytest.raises(protocol.EngineError):
        add(partial=True)
    assert COUPON.split()[1] in ledger.read_text()[len(before) :] and "NOTE" not in ledger.read_text()[len(before) :]
    ledger.write_text(before)
    rows[0] = _row("2025-12-30", *_form(first), DOWN, INTEREST)
    rows[2] = _row("2025-12-31", COUPON, *_form(second), later, INTEREST)
    add()
    assert _lots(ledger) == _moved(held, (*OLD, later))[0]
    assert report.answer(ledger, "capital-gains", from_date="2025-01-01")["rows"] == []


def test_an_entry_put_in_an_included_file_or_appended_is_told_the_same(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, method="FIFO")
    more = tmp_path / "more.bean"
    more.write_text("; more\n")
    ledger.write_text(f'include "more.bean"\n{ledger.read_text()}')
    postings = (COUPON, f"{OUT} {{}}", DOWN, INTEREST)
    request = {"date": DAY, "narration": "Restated", "postings": list(postings)}

    assert _form(_told(ledger, lambda: adding.answer(ledger, "transaction", request, into=more))) == OLD
    assert more.read_text() == "; more\n"
    assert _form(_told(ledger, lambda: appending.answer(ledger, _entry(DAY, "Restated", *postings)))) == OLD


def test_an_entry_that_the_ledger_has_can_be_corrected(tmp_path: Path) -> None:
    """What 0.5.0 wrote with the other lot gone does not keep its accounts, or a later entry, from being written."""
    ledger = _ledger(tmp_path, method="FIFO")
    text = ledger.read_text()
    ledger.write_text(text + _entry(DAY, "Restated", COUPON, f"{OUT} {{}}", DOWN, INTEREST))
    line = text.count("\n") + 2

    request = {"id": f"{ledger}:{line}", "account": f"{INTEREST}={EXPENSE}"}
    updating.answer(ledger, "transaction", request, apply=True)

    assert EXPENSE in ledger.read_text().splitlines()[-1]
    assert _add(ledger, ("Assets:Cash 1.00 USD", INTEREST), "2026-01-02") == []


@pytest.mark.parametrize(
    ("method", "postings", "said"),
    [
        ("FIFO", (f"{OUT} {{}}", DOWN, INTEREST), "with a {}, which FIFO booking fills from 5 NOTE"),
        ("FIFO", (COUPON, f"{OUT} {{}}", DOWN, INTEREST), "with a {}, which FIFO booking fills from 5 NOTE"),
        ("NONE", (OUT, DOWN, INTEREST), "with no cost, so Beancount reduces no lot for it."),
        ("STRICT", (f"{OUT} {{}}", DOWN, INTEREST), ""),
        ("STRICT", (OUT, DOWN, INTEREST), ""),
        ("FIFO", (f"{OUT} {{}}", DOWN, "Assets:Cash"), ""),
    ],
    ids=["FIFO", "FIFO with a coupon", "NONE", "STRICT", "STRICT, bare", "FIFO, a return of capital"],
)
def test_an_import_writes_what_it_wrote_with_a_warning(
    tmp_path: Path, method: str, postings: tuple[str, ...], said: str
) -> None:
    ledger = _ledger(tmp_path, method=method)
    (tmp_path / "importer.py").write_text(IMPORTER.replace("Assets:RH", BONDS))
    (tmp_path / "year.trade").write_text(_entry(DAY, "Restated", *postings))
    args = ["--file", str(ledger), "--json", "--no-input", "import", str(tmp_path / "year.trade")]

    result = CliRunner().invoke(app, [*args, "--config", str(tmp_path / "importer.py"), *(["--apply"] if said else [])])

    data = json.loads(result.stdout)["data"]
    if said:
        warned = " ".join(data["validation_warnings"])
        assert f"In the new transaction \"Restated\", '{next(own for own in postings if ' -5' in own)}'" in warned
        assert said in warned and _form(warned) == OLD
        assert data["rows"][0]["status"] == "new"
        assert "Restated" in ledger.read_text()
    else:
        assert data["rows"][0]["status"] == "invalid"
        assert f"the lot on the old units: '{OLD[0]}'. Keep the other postings" in data["rows"][0]["reason"]


def test_a_later_row_of_an_import_is_told_the_lots_that_the_first_one_leaves(tmp_path: Path) -> None:
    """The first row is written with the oldest lot reduced, so the lot at 1012.00 is there to be named."""
    ledger = _ledger(tmp_path, method="FIFO")
    (tmp_path / "importer.py").write_text(IMPORTER.replace("Assets:RH", BONDS))
    second = (OUT, _of("5", "1010.00 USD, 2025-02-05"), f"{INTEREST} 10.00 USD")
    (tmp_path / "year.trade").write_text(
        _entry("2025-12-30", "First", f"{OUT} {{}}", DOWN, INTEREST) + _entry(DAY, "Second", *second)
    )
    args = ["--file", str(ledger), "--json", "--no-input", "import", str(tmp_path / "year.trade")]

    result = CliRunner().invoke(app, [*args, "--config", str(tmp_path / "importer.py")])

    rows = json.loads(result.stdout)["data"]["rows"]
    assert [row["status"] for row in rows] == ["new", "invalid"]
    assert _form(rows[1]["reason"]) == OLD and "apart" not in rows[1]["reason"]


def test_an_import_whose_lot_only_the_date_tells_is_warned_of(tmp_path: Path) -> None:
    """A return of capital that FIFO booking fills from both lots, dated as one of them, was written."""
    lots = (("3", "100.00 USD, 2025-01-10"), ("20", "120.00 USD, 2025-02-10"))
    ledger = _ledger(tmp_path, lots, "FIFO")
    (tmp_path / "importer.py").write_text(IMPORTER.replace("Assets:RH", BONDS))
    postings = (_of("-20", "") + " {}", _of("20", "115.00 USD, 2025-02-10"), "Assets:Cash")
    (tmp_path / "year.trade").write_text(_entry(DAY, "Restated", *postings))
    args = ["--file", str(ledger), "--json", "--no-input", "import", str(tmp_path / "year.trade")]

    result = CliRunner().invoke(app, [*args, "--config", str(tmp_path / "importer.py"), "--apply"])

    data = json.loads(result.stdout)["data"]
    assert data["rows"][0]["status"] == "new"
    assert f"name the lot on the old units: '{_of('-20', lots[1][1])}'." in " ".join(data["validation_warnings"])
    assert "Restated" in ledger.read_text()


def test_the_steps_of_the_report_in_text_and_json(tmp_path: Path) -> None:
    """A year's amortization and the interest of a savings bond, by the commands that the user types."""
    ledger = _ledger(tmp_path)
    ibond, ibonds = "Assets:Bonds 1 IBOND {1013.00 USD, 2025-02-06}", "1000.00 USD, 2025-02-06"
    ledger.write_text(
        ledger.read_text() + _entry("2025-02-06", "Buy", "Assets:Bonds 1 IBOND {1000.00 USD}", "Assets:Cash")
    )
    add = ["--file", str(ledger), "add", "transaction", "Year", "--date", DAY]

    def typed(*postings: str) -> list[str]:
        return [*add, *(word for own in postings for word in ("-p", own))]

    refused = _bea(tmp_path, *typed(OUT, DOWN, f"{INTEREST} 15.00 USD"))
    assert refused.returncode == 2 and refused.stdout == ""
    said = " ".join(refused.stderr.split())
    assert f"--posting 1 '{OUT}' gives up NOTE {SAYS} with no cost, so Beancount reduces no lot for it." in said
    assert f"{NAME} the lot on the old units: '{OLD[0]}'. Keep the other postings. Nothing was written." in said

    refused = _bea(tmp_path, "--json", *typed("Assets:Bonds -1 IBOND", ibond, INTEREST))
    assert refused.returncode == 2 and refused.stdout == ""
    error = json.loads(refused.stderr)["error"]
    assert _form(" ".join([error["message"], *(error.get("details") or [])])) == (
        f"Assets:Bonds -1 IBOND {{{ibonds}}}",
    )

    for postings in (
        (*OLD, DOWN, f"{INTEREST} 15.00 USD"), (f"Assets:Bonds -1 IBOND {{{ibonds}}}", ibond, INTEREST)
    ):  # fmt: skip
        written = _bea(tmp_path, *typed(*postings))
        assert written.returncode == 0, written.stderr
    assert _lots(ledger) == {("985", "2025-02-04"): 10, ("1009", "2025-02-05"): 5, ("1013", "2025-02-06"): 1}
    gains = _bea(tmp_path, "--json", "--file", str(ledger), "report", "capital-gains")
    assert json.loads(gains.stdout)["data"]["rows"] == []
