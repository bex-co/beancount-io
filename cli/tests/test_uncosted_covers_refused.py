"""A short option bought back at a price with no cost is refused with the form that closes it (w1/792).

The ticket of a cover shows the contract and its price. `1 PUT150 @ 40.00 USD` in an account with
`-1 PUT150 {150.00 USD}` was refused as "zero-net", and the amount that refusal asked for booked a contract with no
cost beside the short: the short stayed open, no gain was booked, and `bea check` passed. One more contract sold at a
price alone was written with no word, and no cover at cost could reduce it. Long lots are told since w1/437 and w1/440.
"""

from __future__ import annotations

import json
import re
import shlex
from decimal import Decimal
from pathlib import Path
from typing import Any, NamedTuple

import pytest
from beancount import loader
from beancount.core.data import Transaction
from beancount.core.inventory import Inventory
from typer.testing import CliRunner

from bea_engine import protocol
from bea_engine.ledger import adding, appending, commit, uncosted_legs
from cli.main import app
from tests.test_cover_with_no_short_held import IMPORTER, OPENS, _add, _batch, _bought, _entry, _ledger, _row, _sold
from tests.test_uncosted_sale_refused import _bea

METHODS = ["STRICT", "FIFO", "LIFO", "HIFO"]
OPENED, DAY = "2026-05-01", "2026-06-15"
GAINS, PAID, COVER = "Income:Gains", "Assets:Cash -40.00 USD", "Assets:RH 1 PUT150 @ 40.00 USD"
CLOSE = "To close the short, reduce the lot and price it, with a gains leg to balance: "

STO = _sold()
TWO = STO + _sold(cost="180.00", date="2026-05-08")
THREE = TWO + _sold(cost="90.00", date="2026-05-10")
FEE = _entry(OPENED, "STO", "Assets:Cash 149.35 USD", "Assets:RH -1 PUT150 {150.00 USD}", "Expenses:Fees 0.65 USD")
NET = _entry(OPENED, "STO", "Assets:Cash 149.35 USD", "Assets:RH -1 PUT150 {149.35 USD}")
AT_A_PRICE = _entry("2026-04-30", "STO", "Assets:Cash", "Assets:RH -1 PUT150 @ 90.00 USD")
BOTH = _entry(
    OPENED, "Box", "Assets:RH 1 PUT150 {100.00 USD}", "Assets:RH -1 PUT150 {150.00 USD}", "Assets:Cash 50.00 USD"
)  # fmt: skip
WRONG_COVER = STO + _entry("2026-06-01", "BTC", PAID, COVER)
WRONG_SALE = STO + _entry("2026-06-01", "STO again", "Assets:Cash 180.00 USD", "Assets:RH -1 PUT150 @ 180.00 USD")


class Case(NamedTuple):
    content: str
    postings: tuple[str, ...]
    paid: str  # for the units that close the short
    new: int = 0  # units that stay as a long lot


#: Covers typed with no lot.
COVERS: dict[str, Case] = {
    "income with no amount": Case(STO, (PAID, COVER, GAINS), "40.00"),
    "income of 0, as the zero-net refusal said": Case(STO, (PAID, COVER, f"{GAINS} 0 USD"), "40.00"),
    "no income posting": Case(STO, (PAID, COVER), "40.00"),
    "the gain typed": Case(STO, (PAID, COVER, f"{GAINS} -110.00 USD"), "40.00"),
    "the cash with no amount": Case(STO, ("Assets:Cash", COVER), "40.00"),
    "the cash with no amount, one decimal place": Case(
        _sold(cost="139.98"), ("Assets:Cash", COVER.replace("40.00", "117.4")), "117.4"
    ),
    "a fee": Case(FEE, ("Assets:Cash -40.65 USD", COVER, "Expenses:Fees 0.65 USD", GAINS), "40.00"),
    "a fee, the cash with no amount": Case(FEE, ("Assets:Cash", COVER, "Expenses:Fees 0.65 USD"), "40.00"),
    "the fee with no amount": Case(FEE, ("Assets:Cash -40.65 USD", COVER, "Expenses:Fees"), "40.00"),
    "a fee in the cost and the price": Case(NET, ("Assets:Cash -40.65 USD", COVER.replace("40.00", "40.65")), "40.65"),
    "a total price": Case(STO, (PAID, COVER.replace("@", "@@"), GAINS), "40.00"),
    "a total price, no income posting": Case(STO, (PAID, COVER.replace("@", "@@")), "40.00"),
    "an expiry": Case(STO, ("Assets:RH 1 PUT150 @ 0 USD", GAINS), "0"),
    "an expiry alone": Case(STO, ("Assets:RH 1 PUT150 @ 0 USD",), "0"),
    "an expiry, the premium typed": Case(STO, ("Assets:RH 1 PUT150 @ 0.00 USD", f"{GAINS} -150.00 USD"), "0"),
    "an expiry with a minus sign": Case(STO, ("Assets:RH -1 PUT150 @ 0 USD", GAINS), "0"),
    "an expiry of more than is short": Case(STO, ("Assets:RH 3 PUT150 @ 0 USD", GAINS), "0"),
    "money paid with a minus sign": Case(STO, (PAID, "Assets:RH -1 PUT150 @ 40.00 USD", GAINS), "40.00"),
    "an assignment, the premium as income": Case(
        STO, ("Assets:Cash -15000.00 USD", "Assets:RH 1 PUT150 @ 0 USD", "Assets:RH 100 AAPL {150.00 USD}"), "0"
    ),
    "neither cost nor price": Case(STO, (PAID, "Assets:RH 1 PUT150", GAINS), "40.00"),
    "neither cost nor price, a fee": Case(
        FEE, ("Assets:Cash -40.65 USD", "Assets:RH 1 PUT150", "Expenses:Fees 0.65 USD", GAINS), "40.00"
    ),
    "neither cost nor price, one taken so before": Case(
        TWO + _entry("2026-06-01", "BTC", PAID, "Assets:RH 1 PUT150", GAINS), (PAID, "Assets:RH 1 PUT150", GAINS),
        "40.00",
    ),
    "neither cost nor price, expired": Case(STO, ("Assets:RH 1 PUT150", GAINS), "0"),
    "neither cost nor price, assigned": Case(
        STO, ("Assets:Cash -15000.00 USD", "Assets:RH 1 PUT150", "Assets:RH 100 AAPL {150.00 USD}", GAINS), "0"
    ),
    "one of two lots": Case(TWO, (PAID, COVER, GAINS), "40.00"),
    "one of two lots at one cost": Case(STO + _sold(date="2026-05-08"), (PAID, COVER, GAINS), "40.00"),
    "one of two lots, one labeled": Case(
        STO + _sold().replace("USD}", 'USD, "b"}').replace("STO", "STO b"), (PAID, COVER, GAINS), "40.00"
    ),
    "both lots": Case(TWO, ("Assets:Cash -80.00 USD", "Assets:RH 2 PUT150 @ 40.00 USD", GAINS), "80.00"),
    "two of three lots": Case(THREE, ("Assets:Cash -80.00 USD", "Assets:RH 2 PUT150 @ 40.00 USD", GAINS), "80.00"),
    "two of three lots, a total price that does not divide": Case(
        _sold(units=1) + _sold(cost="180.00", date="2026-05-08") + _sold(cost="90.00", date="2026-05-10", units=2),
        ("Assets:Cash -100.00 USD", "Assets:RH 3 PUT150 @@ 100.00 USD", GAINS),
        "100.00",
    ),
    "more than is short": Case(
        STO, ("Assets:Cash -120.00 USD", "Assets:RH 3 PUT150 @ 40.00 USD", GAINS), "40.00", new=2
    ),
    "more than is short, the cash with no amount": Case(
        STO, ("Assets:Cash", "Assets:RH 3 PUT150 @@ 120.00 USD"), "40.00", new=2
    ),
    "more than is short of two lots": Case(
        TWO, ("Assets:Cash -120.00 USD", "Assets:RH 3 PUT150 @ 40.00 USD", GAINS), "80.00", new=1
    ),
    "one that is short with no cost as well": Case(
        AT_A_PRICE + STO, ("Assets:Cash -80.00 USD", "Assets:RH 2 PUT150 @ 40.00 USD", GAINS), "40.00"
    ),
    "beside a contract covered the wrong way before": Case(
        TWO + _entry("2026-06-01", "BTC", PAID, COVER), (PAID, COVER, GAINS), "40.00"
    ),
    "shares": Case(
        _sold("HOOL", cost="100.00", units=10), ("Assets:Cash -900.00 USD", "Assets:RH 10 HOOL @ 90.00 USD"), "900.00"
    ),
    "a coin": Case(
        _entry(OPENED, "Short", "Assets:Cash", "Assets:RH -0.1 BTC {60000.00 USD}"),
        ("Assets:Cash -5000.00 USD", "Assets:RH 0.1 BTC @ 50000.00 USD", GAINS), "5000.00",
    ),
    "a currency short at a cost alone": Case(
        _entry(OPENED, "Short", "Assets:Cash", "Assets:RH -1000.00 EUR {1.10 USD}"),
        ("Assets:Cash -1080.00 USD", "Assets:RH 1000.00 EUR @ 1.08 USD", GAINS), "1080.00",
    ),
    "a roll": Case(
        STO, ("Assets:Cash 140.00 USD", COVER, "Assets:RH -1 PUT145 {180.00 USD}", GAINS), "40.00"
    ),
}  # fmt: skip

#: More of a short sold with no cost, and the cost that the form gives it.
MORE: dict[str, tuple[tuple[str, ...], str]] = {
    "at a price": (("Assets:Cash 180.00 USD", "Assets:RH -1 PUT150 @ 180.00 USD"), "-1 PUT150 {180.00 USD}"),
    "a fee": (
        ("Assets:Cash 179.35 USD", "Assets:RH -1 PUT150 @ 180.00 USD", "Expenses:Fees 0.65 USD"),
        "-1 PUT150 {180.00 USD}",
    ),
    "a total price": (
        ("Assets:Cash 360.00 USD", "Assets:RH -2 PUT150 @@ 360.00 USD"), "-2 PUT150 {180.00 USD}",
    ),
    "a total price that does not divide": (
        ("Assets:Cash 100.00 USD", "Assets:RH -3 PUT150 @@ 100.00 USD"), "-3 PUT150 {{100.00 USD}}",
    ),
    "the cash with no amount": (("Assets:Cash", "Assets:RH -1 PUT150 @ 180.00 USD"), "-1 PUT150 {180.00 USD}"),
    "a price of cents": (("Assets:Cash 10.00 USD", "Assets:RH -100 PUT150 @ 0.10 USD"), "-100 PUT150 {0.10 USD}"),
    "income with no amount": (
        ("Assets:Cash 180.00 USD", "Assets:RH -1 PUT150 @ 180.00 USD", GAINS), "-1 PUT150 {180.00 USD}",
    ),
    "neither cost nor price": (("Assets:Cash 180.00 USD", "Assets:RH -1 PUT150", GAINS), "-1 PUT150 {180.00 USD}"),
    "money received with no minus sign": (
        ("Assets:Cash 180.00 USD", "Assets:RH 1 PUT150 @ 180.00 USD", GAINS), "-1 PUT150 {180.00 USD}",
    ),
}  # fmt: skip

EUROS = _entry("2026-05-02", "Exchange", "Assets:Cash", "Assets:RH 5000.00 EUR @ 1.05 USD")
SMALL_SHORT = _entry(OPENED, "Dust", "Assets:Cash", "Assets:RH -20.00 EUR {1.05 USD}") + EUROS
LOAN = _entry(OPENED, "Loan", "Assets:IB 1 BTC @ 60000.00 USD", "Liabilities:Margin -1 BTC @ 60000.00 USD")

#: Entries of the same shape that are right, or that nothing says are wrong.
WRITTEN: dict[str, tuple[str, tuple[str, ...]]] = {
    "the cover": (STO, (PAID, "Assets:RH 1 PUT150 {} @ 40.00 USD", GAINS)),
    "the cover, its cost typed": (STO, (PAID, "Assets:RH 1 PUT150 {150.00 USD} @ 40.00 USD", GAINS)),
    "more of the short at its cost": (STO, ("Assets:Cash 180.00 USD", "Assets:RH -1 PUT150 {180.00 USD}")),
    "a deliberate short": ("", ("Assets:Cash 180.00 USD", "Assets:RH -1 PUT150 @ 180.00 USD")),
    "more of a short with no cost": (AT_A_PRICE, ("Assets:Cash", "Assets:RH -1 PUT150 @ 180.00 USD")),
    "a short with no cost bought back": (AT_A_PRICE, (PAID, COVER)),
    "of two shorts, the one with no cost": (AT_A_PRICE + STO, (PAID, COVER)),
    "a first purchase at a price": ("", (PAID, COVER)),
    "a contract that another account is short of": (_sold(at="IB"), (PAID, COVER)),
    "another contract bought": (STO, (PAID, COVER.replace("150", "155"))),
    "another contract sold": (STO, ("Assets:Cash 40.00 USD", "Assets:RH -1 PUT155 @ 40.00 USD")),
    "bought again, its short covered": (
        STO + _entry("2026-06-01", "BTC", PAID, "Assets:RH 1 PUT150 {} @ 40.00 USD", GAINS), (PAID, COVER),
    ),
    "a wrong cover taken out again": (WRONG_COVER, ("Assets:Cash 40.00 USD", "Assets:RH -1 PUT150 @ 40.00 USD")),
    "a wrong cover taken out and the short covered": (
        WRONG_COVER, ("Assets:RH -1 PUT150 @ 40.00 USD", "Assets:RH 1 PUT150 {} @ 40.00 USD", GAINS),
    ),
    "a wrong sale taken out again": (WRONG_SALE, ("Assets:Cash -180.00 USD", "Assets:RH 1 PUT150 @ 180.00 USD")),
    "another at a price beside a wrong cover": (WRONG_COVER, (PAID, COVER)),
    "something else beside a wrong cover": (WRONG_COVER, ("Assets:Cash -5.00 USD", "Expenses:Fees")),
    "a transfer of the short with no cost": (STO, ("Assets:RH 1 PUT150", "Assets:IB -1 PUT150")),
    "a transfer of the short, its lot named": (
        STO, ("Assets:RH 1 PUT150 {150.00 USD, 2026-05-01}", "Assets:IB -1 PUT150 {150.00 USD, 2026-05-01}"),
    ),
    "a transfer to an account that is short of it too": (STO + _sold(at="IB"), ("Assets:IB", "Assets:RH 1 PUT150")),
    "a transfer to an account that has one with no cost": (
        AT_A_PRICE.replace("RH", "IB") + STO, ("Assets:IB", "Assets:RH 1 PUT150"),
    ),
    "a transfer to an account opened for the contract": (
        "2020-01-01 open Assets:Puts PUT150\n" + STO, ("Assets:Puts", "Assets:RH 1 PUT150"),
    ),
    "a coin that the cash is quoted in": (
        _entry(OPENED, "Short", "Assets:Cash", "Assets:RH -0.5 BTC {30000.00 USD}"),
        ("Assets:RH 0.099 BTC", "Expenses:Fees", "Assets:Cash -6000.00 USD @@ 0.1 BTC"),
    ),
    "a currency exchange": (STO, ("Assets:Cash -1080.00 USD", "Assets:RH 1000.00 EUR @ 1.08 USD")),
    "an exchange beside a few euros short at a cost": (
        SMALL_SHORT, ("Assets:Cash -1080.00 USD", "Assets:RH 1000.00 EUR @ 1.08 USD"),
    ),
    "euros spent beside a few short at a cost": (
        SMALL_SHORT, ("Assets:Cash 1080.00 USD", "Assets:RH -1000.00 EUR @ 1.08 USD"),
    ),
    "an exchange beside a few euros short at a cost, the others spent": (
        SMALL_SHORT + _entry("2026-05-03", "Exchange", "Assets:Cash", "Assets:RH -5000.00 EUR @ 1.05 USD"),
        ("Assets:Cash -1080.00 USD", "Assets:RH 1000.00 EUR @ 1.08 USD"),
    ),
    "a currency sold short and bought back": (
        _entry(OPENED, "FX", "Assets:Cash 1100.00 USD", "Assets:RH -1000.00 EUR @ 1.10 USD"),
        ("Assets:Cash -1080.00 USD", "Assets:RH 1000.00 EUR @ 1.08 USD"),
    ),
    "a margin loan in coin repaid": (LOAN, ("Assets:Cash -50000.00 USD", "Liabilities:Margin 1 BTC @ 50000.00 USD")),
    "a margin loan in coin repaid in coin": (LOAN, ("Assets:IB -1 BTC", "Liabilities:Margin 1 BTC")),
    "a loan of coin at a cost repaid": (
        _entry(OPENED, "Loan", "Assets:Cash", "Liabilities:Margin -1 BTC {30000.00 USD}"),
        ("Assets:Cash -40000.00 USD", "Liabilities:Margin 1 BTC @ 40000.00 USD"),
    ),
}  # fmt: skip


def _told(ledger: Path, postings: tuple[str, ...], date: str = DAY) -> str:
    """How a single add is refused, checking that it is a wrong call and that nothing is written."""
    before = ledger.read_text()
    with pytest.raises(protocol.UsageError) as refused:
        _add(ledger, postings, date)
    assert refused.value.exit_code == 2
    assert "Nothing was written." in str(refused.value)
    assert ledger.read_text() == before
    return " ".join([str(refused.value), *(refused.value.details or [])])


def _pasted(said: str, postings: tuple[str, ...], form: str = r"To (?:close|add to) the short") -> tuple[str, ...]:
    """The entry with the postings that a refusal prints in place of those it names."""
    printed = re.split(form, said)[1].split(". Nothing was written")[0]
    dropped = re.findall(r"leave out '([^']+)'", printed)
    blank = re.findall(r"'([^' ]+)' with no amount", printed)
    legs = [leg for leg in re.findall(r"'([^']+)'", printed) if " " in leg]
    named = {(leg.split()[0], leg.split()[2]) for leg in legs}
    kept = [
        posting
        for posting in postings
        if (words := posting.split())[0] not in (*dropped, *blank)
        and (words[0], words[2] if len(words) > 2 else "") not in named
        and not (len(words) == 1 and words[0] in {account for account, _ in named})
    ]
    return (*legs, *kept, *blank)


class Books(NamedTuple):
    short: Decimal
    cost: Decimal  # of what is short
    long: Decimal
    loose: Decimal  # with no cost
    income: Decimal


def _books(ledger: Path, commodity: str = "PUT150") -> Books:
    """What the ledger's assets hold of a commodity, checking that it loads."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert not errors, errors
    held, income = Inventory(), Decimal(0)
    for entry in entries:
        for leg in entry.postings if isinstance(entry, Transaction) else ():
            if leg.units.currency == commodity and leg.account.startswith("Assets"):
                held.add_position(leg)
            if leg.account.startswith("Income"):
                income -= leg.units.number
    lots = [lot for lot in held if lot.cost is not None]
    return Books(
        short=-sum((lot.units.number for lot in lots if lot.units.number < 0), Decimal(0)),
        cost=-sum((lot.units.number * lot.cost.number for lot in lots if lot.units.number < 0), Decimal(0)),
        long=sum((lot.units.number for lot in lots if lot.units.number > 0), Decimal(0)),
        loose=sum((lot.units.number for lot in held if lot.cost is None), Decimal(0)),
        income=income,
    )


def _commodity(postings: tuple[str, ...]) -> str:
    return next(posting.split()[2] for posting in postings if posting.startswith("Assets:RH") and " " in posting)


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize("case", COVERS.values(), ids=COVERS)
def test_the_cover_it_prints_closes_the_short_and_books_the_gain(tmp_path: Path, case: Case, method: str) -> None:
    ledger = _ledger(tmp_path, case.content, method)
    commodity = _commodity(case.postings)
    before = _books(ledger, commodity)

    pasted = _pasted(_told(ledger, case.postings), case.postings)

    assert _add(ledger, pasted) == []
    after = _books(ledger, commodity)
    typed = next(posting for posting in case.postings if f" {commodity}" in posting)
    units = abs(Decimal(typed.split()[1]))
    if units > before.short and case.paid == "0":
        units = before.short  # The form corrects them.
    free = max(-before.loose, Decimal(0)) if units > before.short else Decimal(0)
    assert before.short - after.short == units - case.new - free > 0
    assert after.long - before.long == case.new
    assert after.loose - before.loose == free
    assert after.income - before.income == before.cost - after.cost - Decimal(case.paid)


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize(("postings", "leg"), MORE.values(), ids=MORE)
def test_the_sale_it_prints_adds_to_the_short(tmp_path: Path, postings: tuple[str, ...], leg: str, method: str) -> None:
    ledger = _ledger(tmp_path, STO, method)

    said = _told(ledger, postings)

    assert (
        f"To add to the short, record {'what it was sold for' if '@' not in ''.join(postings) else 'the price'} "
        in (said)
    )
    assert f"as the cost: 'Assets:RH {leg}'" in said
    assert _add(ledger, _pasted(said, postings)) == []
    after = _books(ledger)
    assert (after.short, after.loose, after.income) == (1 - Decimal(leg.split()[0]), 0, 0)
    both = (f"Assets:RH {after.short} PUT150 {{}} @ 0 USD", GAINS)
    assert _add(ledger, both, "2026-06-20") == []
    assert _books(ledger).short == 0


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize(("content", "postings"), WRITTEN.values(), ids=WRITTEN)
def test_what_may_be_right_is_written_with_no_word(
    tmp_path: Path, content: str, postings: tuple[str, ...], method: str
) -> None:
    ledger = _ledger(tmp_path, content, method)

    assert _add(ledger, postings) == []


@pytest.mark.parametrize("method", ["NONE", "AVERAGE"])
@pytest.mark.parametrize(
    "postings",
    [
        (PAID, COVER),
        (PAID, "Assets:RH 1 PUT150", GAINS),
        ("Assets:Cash 180.00 USD", "Assets:RH -1 PUT150 @ 180.00 USD"),
    ],
    ids=["a cover", "neither cost nor price", "more"],
)
def test_no_lot_is_asked_for_where_none_is_reduced(tmp_path: Path, postings: tuple[str, ...], method: str) -> None:
    """`NONE` opens a lot for every posting, and Beancount cannot reduce one under `AVERAGE`."""
    ledger = tmp_path / "main.bean"
    ledger.write_text(OPENS.replace("open Assets:RH\n", f'open Assets:RH PUT150,USD "{method}"\n') + STO)
    ledger.write_text(ledger.read_text().replace(" PUT150,USD", ""))

    assert _add(ledger, postings) == []


def test_the_words(tmp_path: Path) -> None:
    assert _told(_ledger(tmp_path, STO), (PAID, COVER, GAINS)) == (
        "--posting 2 'Assets:RH 1 PUT150 @ 40.00 USD' buys back PUT150 that Assets:RH is short of for a price alone, "
        "which Beancount books with no cost basis beside the short: 1 PUT150 {150.00 USD, 2026-05-01} stays open and "
        "no gain is booked. To close the short, reduce the lot and price it, with a gains leg to balance: "
        "'Assets:RH 1 PUT150 {} @ 40.00 USD' and 'Income:Gains' with no amount. Nothing was written."
    )
    assert _told(_ledger(tmp_path, STO), ("Assets:Cash 180.00 USD", "Assets:RH -1 PUT150 @ 180.00 USD")) == (
        "--posting 2 'Assets:RH -1 PUT150 @ 180.00 USD' sells more of the PUT150 that Assets:RH is short of for a "
        "price alone, which Beancount books with no cost basis beside 1 PUT150 {150.00 USD, 2026-05-01}: a cover at "
        "cost cannot reduce those units and no gain is booked on them. To add to the short, record the price as the "
        "cost: 'Assets:RH -1 PUT150 {180.00 USD}'. Nothing was written."
    )
    assert _told(_ledger(tmp_path, STO), (PAID, "Assets:RH 1 PUT150", GAINS)) == (
        "--posting 2 'Assets:RH 1 PUT150' takes in PUT150 that Assets:RH is short of with neither a lot nor a price, "
        "and Beancount balanced it by filling Income:Gains, which was given no amount, with -1 PUT150: "
        "1 PUT150 {150.00 USD, 2026-05-01} stays open and no gain is booked. "
        f"{CLOSE}'Assets:RH 1 PUT150 {{}} @ 40.00 USD' and 'Income:Gains' with no amount. Nothing was written."
    )
    assert (
        "and Beancount balanced it by filling Income:Gains, which was given no amount, with 1 PUT150: a cover at cost "
        "cannot reduce units with no cost basis beside 1 PUT150 {150.00 USD, 2026-05-01}. To add to the short, record "
        "what it was sold for as the cost: 'Assets:RH -1 PUT150 {180.00 USD}', and leave out 'Income:Gains', since "
        "opening a short books no gain."
    ) in _told(_ledger(tmp_path, STO), ("Assets:Cash 180.00 USD", "Assets:RH -1 PUT150", GAINS))


def test_the_words_of_several_lots(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, TWO)
    one = _told(ledger, (PAID, COVER, GAINS))
    assert "1 PUT150 {150.00 USD, 2026-05-01} and 1 PUT150 {180.00 USD, 2026-05-08} stay open and no gain" in one
    assert f"{CLOSE}'Assets:RH 1 PUT150 {{150.00 USD, 2026-05-01}} @ 40.00 USD'" in one
    assert "If another of the lots was bought back, name that one." in one

    assert "'Assets:RH 2 PUT150 {} @ 40.00 USD'" in _told(ledger, ("Assets:Cash", "Assets:RH 2 PUT150 @ 40.00 USD"))

    split = _told(_ledger(tmp_path, THREE), ("Assets:Cash", "Assets:RH 2 PUT150 @ 40.00 USD"))
    assert (
        "To close the short, reduce the lots oldest first, one priced leg each, since no single lot holds the units "
        "bought back, with a gains leg to balance: 'Assets:RH 1 PUT150 {150.00 USD, 2026-05-01} @ 40.00 USD', "
        "'Assets:RH 1 PUT150 {180.00 USD, 2026-05-08} @ 40.00 USD', 'Assets:Cash -80.00 USD' and 'Income:Gains'"
    ) in split

    many = _told(_ledger(tmp_path, THREE + _sold(cost="70.00", date="2026-05-11")), (PAID, COVER))
    assert "1 PUT150 {90.00 USD, 2026-05-10} and 1 more stay open" in many

    for method in ("FIFO", "LIFO", "HIFO"):
        assert f"{CLOSE}'Assets:RH 1 PUT150 {{}} @ 40.00 USD'" in _told(_ledger(tmp_path, TWO, method), (PAID, COVER))


def test_the_words_of_more_than_is_short(tmp_path: Path) -> None:
    three = ("Assets:Cash -120.00 USD", "Assets:RH 3 PUT150 @ 40.00 USD", GAINS)
    assert (
        "To close the short and buy 2 more, reduce the lot and price it, with a gains leg to balance: "
        "'Assets:RH 1 PUT150 {} @ 40.00 USD', 'Assets:RH 2 PUT150 {40.00 USD}' and 'Income:Gains' with no amount."
    ) in _told(_ledger(tmp_path, STO), three)

    ledger = _ledger(tmp_path, AT_A_PRICE + STO)
    said = _told(ledger, ("Assets:Cash", *three[1:2]))
    assert "Assets:RH is short of 1 PUT150 with no cost too, which a price alone closes." in said
    assert (
        f"{CLOSE}'Assets:RH 1 PUT150 {{}} @ 40.00 USD', 'Assets:RH 1 PUT150 @ 40.00 USD', 'Assets:Cash -80.00 USD' and "
        "'Income:Gains' with no amount. Record the other 1 after it in a transaction of its own, with its share of "
        "the money: 'Assets:RH 1 PUT150 {40.00 USD}'."
    ) in said
    first = ("Assets:RH 1 PUT150 {} @ 40.00 USD", COVER, "Assets:Cash -80.00 USD", GAINS)
    assert _add(ledger, first) == _add(ledger, ("Assets:RH 1 PUT150 {40.00 USD}", "Assets:Cash")) == []
    assert _books(ledger) == (0, 0, 1, 0, 110)

    assert "Assets:RH is short of 1 PUT150: correct the units." in _told(
        _ledger(tmp_path, STO), ("Assets:RH 3 PUT150 @ 0 USD", GAINS)
    )


def test_the_sign_that_the_money_says(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, STO)
    assert "Units that close a short are taken in, with no minus sign. To close the short, " in _told(
        ledger, (PAID, "Assets:RH -1 PUT150 @ 40.00 USD", GAINS)
    )
    assert "The money comes in here, so these units are sold, with a minus sign. To add to the short, " in _told(
        ledger, ("Assets:Cash 180.00 USD", "Assets:RH 1 PUT150 @ 180.00 USD", GAINS)
    )


def test_money_that_income_takes_of_more_of_the_short(tmp_path: Path) -> None:
    """A fee left to the income posting."""
    said = _told(_ledger(tmp_path, STO), ("Assets:Cash 179.35 USD", "Assets:RH -1 PUT150 @ 180.00 USD", GAINS))
    assert (
        "'Assets:RH -1 PUT150 {180.00 USD}'. Opening a short books no gain, so what 'Income:Gains' takes here is none: "
        "for a fee, name an expense account such as 'Expenses:Fees' instead."
    ) in said


@pytest.mark.parametrize(
    ("postings", "fill", "left"),
    [
        (("Assets:Cash", "Assets:RH 1 PUT150"), {"PRICE": "40.00", "PAID": "40.00"}, (0, 110)),
        (("Assets:Cash -40.65 USD", "Assets:RH 1 PUT150", "Expenses:Fees"), {"PRICE": "40", "FEE": "0.65"}, (0, 110)),
        (
            ("Assets:IB -37.00 EUR", "Assets:RH 1 PUT150 @ 37.00 EUR", GAINS),
            {"PRICE": "40.70", "RATE": "1.10"},
            (0, 109.3),
        ),
        (("Assets:Cash", "Assets:RH -1 PUT150"), {"COST": "180.00"}, (2, 0)),
        (("Assets:Cash 179.35 USD", "Assets:RH -1 PUT150", "Expenses:Fees"), {"COST": "180.00"}, (2, 0)),
    ],
    ids=["the cash", "a fee", "a price in euros", "the cash of a sale", "a fee of a sale"],
)
def test_what_the_entry_does_not_say_is_left_to_fill_in(
    tmp_path: Path, postings: tuple[str, ...], fill: dict[str, str], left: tuple[int, float]
) -> None:
    ledger = _ledger(tmp_path, STO)
    said = _told(ledger, postings)
    assert ("EUR" in postings[0]) == (
        (
            "Assets:RH is short of PUT150 only at a cost in USD, and Beancount closes a short only at a price in its "
            "cost currency, not at one in EUR."
        )
        in said
    )

    pasted = _pasted(said.split(" For a transfer")[0], postings)
    filled = tuple(re.sub(r"\b[A-Z]+\b(?= \w)", lambda word: fill.get(word[0], word[0]), leg) for leg in pasted)

    assert not {word for word in fill if word in " ".join(filled).split()}
    assert _add(ledger, filled) == []
    after = _books(ledger)
    assert (after.short, after.loose, after.income) == (left[0], 0, Decimal(str(left[1])))


def test_a_transfer_is_offered_where_the_entry_may_be_one(tmp_path: Path) -> None:
    postings = ("Assets:IB", "Assets:RH 1 PUT150")
    ledger = _ledger(tmp_path, STO)
    said = _told(ledger, postings)
    assert "For a transfer to Assets:IB instead, name the lot in both postings: " in said

    assert _add(ledger, _pasted(said, postings, form="For a transfer")) == []
    assert _books(ledger) == (1, 150, 0, 0, 0)

    for other in ((PAID, "Assets:RH 1 PUT150", GAINS), ("Assets:Cash", COVER)):
        assert "For a transfer" not in _told(_ledger(tmp_path, STO), other)


@pytest.mark.parametrize("bare", [False, True], ids=["priced at 0", "neither cost nor price"])
def test_an_assignment_whose_premium_is_in_the_shares(tmp_path: Path, bare: bool) -> None:
    """A price would leave the entry off by the premium."""
    leg = "Assets:RH 1 PUT150" if bare else "Assets:RH 1 PUT150 @ 0 USD"
    postings = ("Assets:Cash -15000.00 USD", leg, "Assets:RH 100 AAPL {148.50 USD}", *([GAINS] if bare else []))
    ledger = _ledger(tmp_path, STO)

    said = _told(ledger, postings)

    assert (
        f"To close the short, name the lot with no price{", and leave out 'Income:Gains'" if bare else ''}, since the "
        "premium is in the cost of the shares: 'Assets:RH 1 PUT150 {150.00 USD, 2026-05-01}'."
    ) in said
    assert _add(ledger, ("Assets:RH 1 PUT150 {150.00 USD, 2026-05-01}", postings[0], postings[2])) == []
    assert _books(ledger) == (0, 0, 0, 0, 0)

    open_cash = _told(_ledger(tmp_path, STO), ("Assets:Cash", "Assets:RH 1 PUT150 @ 0 USD", postings[2]))
    assert "If the premium is in the cost of the shares, name the lot with no price instead: " in open_cash


def test_an_entry_through_equity(tmp_path: Path) -> None:
    """It leaves a contract with no cost beside the short, as it does beside a long lot (w1/440)."""
    ledger = _ledger(tmp_path, STO)
    assert f"{CLOSE}'Assets:RH 1 PUT150 {{}} @ 40.00 USD', 'Equity:Opening -40.00 USD' and" in _told(
        ledger, ("Equity:Opening", COVER)
    )
    bare = _told(ledger, ("Equity:Opening", "Assets:RH 1 PUT150"))
    assert (
        "To close the short at its cost, name the lot: 'Assets:RH 1 PUT150 {150.00 USD, 2026-05-01}' and "
        "'Equity:Opening' with no amount."
    ) in bare


@pytest.mark.parametrize(
    ("content", "account"),
    [
        (STO, "'Income:Gains' with no amount"),
        ("2020-01-01 open Income:Trading:OptionPremium\n" + STO, "'Income:Trading:OptionPremium' with no amount"),
        (
            "2020-01-01 open Income:Trading:OptionPremium\n" + STO + _sold("CALL9", at="RH")
            + _entry("2026-05-02", "BTC", PAID, "Assets:RH 1 CALL9 {} @ 40.00 USD", "Income:Plan"),
            "'Income:Plan' with no amount",
        ),
        (
            _sold("CALL9", at="IB") + _sold("CALL9") + STO
            + _entry("2026-05-02", "BTC", PAID, "Assets:RH 1 CALL9 {} @ 40.00 USD", "Income:Plan")
            + _entry("2026-05-03", "BTC", PAID, "Assets:IB 1 CALL9 {} @ 40.00 USD", GAINS),
            "'Income:Plan' with no amount",
        ),
        (
            STO + _sold("CALL9") + "2026-05-10 close Income:Plan\n"
            + _entry("2026-05-02", "BTC", PAID, "Assets:RH 1 CALL9 {} @ 40.00 USD", "Income:Plan"),
            "'Income:Gains' with no amount",
        ),
        (STO + "2026-05-10 close Income:Gains\n", "an income account such as 'Income:Gains' with no amount"),
    ],
    ids=["by its name", "one for options", "of the last cover", "of the account's last", "a closed one", "none"],
)  # fmt: skip
def test_the_account_of_the_gain(tmp_path: Path, content: str, account: str) -> None:
    assert f"@ 40.00 USD' and {account}. Nothing" in _told(_ledger(tmp_path, content), (PAID, COVER))


def test_the_account_typed_takes_the_gain(tmp_path: Path) -> None:
    said = _told(_ledger(tmp_path, STO), (PAID, COVER, "Income:Plan"))
    assert "@ 40.00 USD' and 'Income:Plan' with no amount." in said


def test_a_lot_beside_a_long_one_is_named(tmp_path: Path) -> None:
    """`{}` would take the long one too. The form is the cover of a short that is there, so nothing else is said."""
    ledger = _ledger(tmp_path, BOTH)
    postings = (PAID, COVER, GAINS)
    said = _told(ledger, postings)
    assert "'Assets:RH 1 PUT150 {150.00 USD, 2026-05-01} @ 40.00 USD'" in said
    assert said.count("--posting") == 1

    assert _add(ledger, _pasted(said, postings)) == []

    assert _books(ledger) == (0, 0, 1, 0, 110)


def test_a_sale_beside_both_is_told_as_one_of_the_long(tmp_path: Path) -> None:
    said = _told(_ledger(tmp_path, BOTH), ("Assets:Cash 40.00 USD", "Assets:RH -1 PUT150 @ 40.00 USD", GAINS))
    assert "sells PUT150 that Assets:RH holds at cost for a price alone" in said


def test_every_leg_of_a_spread_is_told(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, STO + _bought("PUT140", cost="60.00") + _sold("CALL160", cost="90.00"))
    legs = (COVER, "Assets:RH -1 PUT140 @ 10.00 USD", "Assets:RH 1 CALL160 @ 20.00 USD")
    said = _told(ledger, ("Assets:Cash -50.00 USD", *legs, GAINS))
    forms = [leg.replace(" @", " {} @") for leg in legs]
    assert [said.count(f"'{form}'") for form in forms] == [1, 1, 1]
    assert re.findall(r"--posting (\d)", said) == ["2", "3", "4"]

    assert _add(ledger, ("Assets:Cash -50.00 USD", *forms, GAINS)) == []
    assert _books(ledger).income == 150 + 90 - 60 - 50


def test_long_contracts_are_told_one_at_a_time_as_before(tmp_path: Path) -> None:
    held = _bought("PUT140", cost="60.00") + _bought("CALL160", cost="90.00")
    sold = ("Assets:RH -1 PUT140 @ 10.00 USD", "Assets:RH -1 CALL160 @ 20.00 USD")
    said = _told(_ledger(tmp_path, held), ("Assets:Cash 30.00 USD", *sold, GAINS))
    assert re.findall(r"--posting (\d)", said) == ["2"]


def test_a_roll_with_both_contracts_at_a_price(tmp_path: Path) -> None:
    postings = ("Assets:Cash 140.00 USD", COVER, "Assets:RH -1 PUT145 @ 180.00 USD", GAINS)
    ledger = _ledger(tmp_path, STO)
    said = _told(ledger, postings)
    new = "'Assets:RH -1 PUT145 {180.00 USD}'"
    assert f"Record the cost of what is new as well: {new}." in said

    assert _add(ledger, (postings[0], COVER.replace("@", "{} @"), new.strip("'"), GAINS)) == []
    assert _books(ledger).income == 110


OPENING = _row("STO", ("Assets:Cash 150.00 USD", "Assets:RH -1 PUT150 {150.00 USD}"), OPENED)
SEND = {
    "at a price": (PAID, COVER, GAINS),
    "at a price, no income posting": (PAID, COVER),
    "neither cost nor price": (PAID, "Assets:RH 1 PUT150", GAINS),
}


def _refused(ledger: Path, *rows: dict[str, Any], partial: bool = False) -> protocol.EngineError:
    with pytest.raises(protocol.EngineError) as refused:
        _batch(ledger, *rows, partial=partial)
    return refused.value


@pytest.mark.parametrize("newest_first", [False, True], ids=["oldest first", "newest first"])
@pytest.mark.parametrize("date", [OPENED, DAY], ids=["same day", "later"])
@pytest.mark.parametrize("postings", SEND.values(), ids=SEND)
def test_a_cover_in_the_batch_that_opens_its_short(
    tmp_path: Path, postings: tuple[str, ...], date: str, newest_first: bool
) -> None:
    ledger = _ledger(tmp_path, "")
    before = ledger.read_text()
    rows = [OPENING, _row("BTC", postings, date)]
    number = 1 if newest_first else 2

    whole = _refused(ledger, *(rows[::-1] if newest_first else rows))
    assert ledger.read_text() == before
    partial = _refused(ledger, *(rows[::-1] if newest_first else rows), partial=True)

    for refused in (whole, partial):
        [told] = refused.details
        assert told.startswith(f"Row {number}, postings.1: ")
        assert told.endswith(f"{CLOSE}'Assets:RH 1 PUT150 {{}} @ 40.00 USD' and 'Income:Gains' with no amount.")
        assert refused.result["rejected_rows"] == [number - 1]
    assert _books(ledger) == (1, 150, 0, 0, 0)

    assert _batch(ledger, _row("BTC", _pasted(whole.details[0], postings), date))["warnings"] == []
    assert _books(ledger) == (0, 0, 0, 0, 110)


def test_a_cover_whose_opening_is_refused_is_not_written(tmp_path: Path) -> None:
    """Alone it would say what a first purchase says."""
    ledger = _ledger(tmp_path, "")
    before = ledger.read_text()
    typo = {**OPENING, "postings": [{"account": "Assets:Csh", "amount": "150.00 USD"}, OPENING["postings"][1]]}

    refused = _refused(ledger, typo, _row("BTC", (PAID, COVER)), partial=True)

    assert refused.result["written_rows"] == []
    assert "Row 2, postings.1: 'Assets:RH 1 PUT150 @ 40.00 USD' buys back" in " ".join(refused.details)
    assert ledger.read_text() == before


SECOND = _row("BTC 2", ("Assets:Cash -30.00 USD", "Assets:RH 1 PUT150 @ 30.00 USD", GAINS), "2026-06-16")


@pytest.mark.parametrize("newest_first", [False, True], ids=["oldest first", "newest first"])
def test_two_covers_of_two_lots_name_one_each(tmp_path: Path, newest_first: bool) -> None:
    ledger = _ledger(tmp_path, TWO)
    rows = [_row("BTC", (PAID, COVER, GAINS)), SECOND]

    details = _refused(ledger, *(rows[::-1] if newest_first else rows)).details

    first, second = details[::-1] if newest_first else details
    assert "{150.00 USD, 2026-05-01} @ 40.00 USD'" in first
    assert "{180.00 USD, 2026-05-08} @ 30.00 USD'" in second
    assert second.endswith(f"This allows for the 1 PUT150 that row {2 if newest_first else 1} closes first.")


@pytest.mark.parametrize(
    ("postings", "says"),
    [
        (
            tuple(" ".join(leg.values()) for leg in SECOND["postings"]),
            "Row 1 closes that short. If these units are new, record their cost: 'Assets:RH 1 PUT150 {30.00 USD}', "
            "and leave out 'Income:Gains'.",
        ),
        (
            ("Assets:Cash -30.00 USD", "Assets:RH 1 PUT150 @@ 30.00 USD"),
            "Row 1 closes that short. If these units are new, record their cost: 'Assets:RH 1 PUT150 {{30.00 USD}}'.",
        ),
        (
            ("Assets:Cash -30.00 USD", "Assets:RH 1 PUT150", GAINS),
            "Row 1 closes that short. If these units are new, record their cost: 'Assets:RH 1 PUT150 {30.00 USD}', "
            "and leave out 'Income:Gains'.",
        ),
        (
            ("Assets:RH 1 PUT150 @ 0 USD", GAINS),
            "Row 1 closes that short. Leave this posting out if it says the same.",
        ),
    ],
    ids=["at a price", "at a total price", "neither cost nor price", "expired"],
)
def test_a_second_cover_of_one_short(tmp_path: Path, postings: tuple[str, ...], says: str) -> None:
    refused = _refused(_ledger(tmp_path, STO), _row("BTC", (PAID, COVER, GAINS)), _row("X", postings, "2026-06-16"))
    assert "To close the short, " in refused.details[0]
    assert refused.details[1].endswith(says)


def test_two_covers_that_one_account_balances(tmp_path: Path) -> None:
    """What the first leaves in the other account is no holding there to move the second to."""
    rows = [_row(title, ("Assets:IB", "Assets:RH 1 PUT150")) for title in ("One", "Two")]
    assert len(_refused(_ledger(tmp_path, TWO), *rows).details) == 2


def test_what_the_same_day_does_before_and_after(tmp_path: Path) -> None:
    """Bought again once its short is covered, or bought and then bought at a cost: a purchase either way."""
    right = ("Assets:Cash -30.00 USD", "Assets:RH 1 PUT150 {} @ 30.00 USD", GAINS)
    again = _row("Again", (PAID, COVER), OPENED)
    done = _batch(_ledger(tmp_path, ""), OPENING, _row("BTC", right, OPENED), again)
    assert (done["written"], done["warnings"]) == (3, [])

    bought = _row("BTO", (PAID, "Assets:RH 1 PUT150 {40.00 USD}"), OPENED)
    done = _batch(_ledger(tmp_path, ""), again, bought)
    assert (done["written"], done["warnings"]) == (2, [])


def test_a_posting_with_no_amount_is_not_named(tmp_path: Path) -> None:
    """The one typed is, or none: here the account that takes the contract is short of it only further down."""
    move = _row("Move", ("Assets:RH", "Assets:IB -1 PUT150"), OPENED)
    refused = _refused(_ledger(tmp_path, ""), move, OPENING)
    assert "is short of" not in " ".join(refused.details)


def test_a_copy_that_a_plugin_makes_is_told_once(tmp_path: Path) -> None:
    (tmp_path / "copies_shorts.py").write_text(
        "from beancount.core.data import Transaction\n__plugins__ = ('copies',)\n"
        "def copies(entries, options):\n"
        "    copied = [(e, e._replace(narration='Copy')) if isinstance(e, Transaction) else (e,) for e in entries]\n"
        "    return [entry for both in copied for entry in both], []\n"
    )
    ledger = tmp_path / "main.bean"
    ledger.write_text('option "insert_pythonpath" "TRUE"\nplugin "copies_shorts"\n' + OPENS + STO)
    assert _told(ledger, (PAID, COVER, GAINS)).count("buys back PUT150") == 1


def test_a_sale_at_a_price_and_its_cover_in_one_batch(tmp_path: Path) -> None:
    sale = _row("STO 2", ("Assets:Cash 180.00 USD", "Assets:RH -1 PUT150 @ 180.00 USD"), "2026-05-08")
    refused = _refused(_ledger(tmp_path, STO), sale, _row("BTC", (PAID, COVER, GAINS)), SECOND)
    assert "'Assets:RH -1 PUT150 {180.00 USD}'" in refused.details[0]
    assert "'Assets:RH 1 PUT150 {150.00 USD, 2026-05-01} @ 40.00 USD'" in refused.details[1]
    assert refused.details[1].endswith("This allows for the 1 PUT150 that row 1 opens first.")
    assert "'Assets:RH 1 PUT150 {180.00 USD, 2026-05-08} @ 30.00 USD'" in refused.details[2]
    assert refused.details[2].endswith("the 1 PUT150 that row 2 closes and the 1 PUT150 that row 1 opens first.")


@pytest.mark.parametrize("row", [False, True], ids=["alone", "a batch"])
def test_a_purchase_with_no_short_keeps_the_zero_net_refusal(tmp_path: Path, row: bool) -> None:
    for content, postings in (
        ("", (PAID, COVER, GAINS)),
        ("", ("Assets:RH 1 PUT150 @ 0 USD", GAINS)),
        (_bought("PUT150", cost="150.00"), ("Assets:RH 1 PUT150 @ 0 USD", GAINS)),
    ):
        ledger = _ledger(tmp_path, content)
        said = " ".join(_refused(ledger, _row("X", postings)).details) if row else _told(ledger, postings)
        assert "Refusing a zero-net transaction with an inferred balancing posting" in said
        assert "short" not in said


def test_the_headlines(tmp_path: Path) -> None:
    """What a caller is told that has no posting number or row to name."""
    said = {}
    more = ("Assets:Cash 180.00 USD", "Assets:RH -1 PUT150 @ 180.00 USD")
    bare = ("Assets:Cash 180.00 USD", "Assets:RH -1 PUT150", GAINS)
    for name, entries in {
        "cover": [(PAID, COVER)], "bare cover": [SEND["neither cost nor price"]], "more": [more], "bare more": [bare],
        "both": [more, (PAID, COVER)],
    }.items():  # fmt: skip
        ledger = _ledger(tmp_path, STO)
        with pytest.raises(uncosted_legs.UncostedLegRejected) as refused:
            commit.validate_append(ledger, [_entry(DAY, "X", *postings) for postings in entries])
        said[name] = str(refused.value)
        assert "Proposed append (not written): 'Assets:RH " in " ".join(refused.value.details)
    assert [text.split(";")[0].rstrip(".") for text in said.values()] == [
        "A purchase names a price but not the short it closes",
        "A purchase does not name the short it closes",
        "A sale adds to a short and names a price but not its cost",
        "A sale adds to a short and does not name its cost",
        "A sale or purchase does not name its lot or cost",
    ]


def test_raw_text_with_the_opening_further_down(tmp_path: Path) -> None:
    """Beancount orders a day by its lines, so the cover has to stand after the sale."""
    text = _entry(OPENED, "BTC", PAID, COVER) + STO
    with pytest.raises(protocol.UsageError) as refused:
        appending.answer(_ledger(tmp_path, ""), text, dry_run=True)
    assert str(refused.value).startswith("Write rejected: Assets:RH 1 PUT150 @ 40.00 USD buys back PUT150 that")
    assert str(refused.value).endswith("with no amount. The sale that opens the short goes before it.")

    named = _entry(OPENED, "BTC 2", "Assets:Cash -30.00 USD", "Assets:RH 1 PUT150 {150.00 USD} @ 30.00 USD", GAINS)
    with pytest.raises(protocol.UsageError) as refused:
        appending.answer(_ledger(tmp_path, ""), text.replace("-1 PUT", "-2 PUT") + named, dry_run=True)
    assert "the short: 2 PUT150 {150.00 USD, 2026-05-01} stays open" in str(refused.value)


def test_the_short_in_another_file_and_a_write_into_one(tmp_path: Path) -> None:
    (tmp_path / "trades.bean").write_text(STO)
    ledger = tmp_path / "main.bean"
    ledger.write_text(OPENS + 'include "trades.bean"\n')
    request = {"date": DAY, "narration": "BTC", "postings": [PAID, COVER]}

    for into in (None, tmp_path / "trades.bean"):
        with pytest.raises(protocol.UsageError) as refused:
            adding.answer(ledger, "transaction", request, into=into, allow_errors=True)
        assert "'Assets:RH 1 PUT150 {} @ 40.00 USD'" in str(refused.value)
    assert (tmp_path / "trades.bean").read_text() == STO


def test_other_roots(tmp_path: Path) -> None:
    def german(text: str) -> str:
        return text.replace("Assets:", "Vermoegen:").replace("Income:", "Einnahmen:")

    ledger = tmp_path / "main.bean"
    names = 'option "name_assets" "Vermoegen"\noption "name_income" "Einnahmen"\n'
    ledger.write_text(names + german(OPENS + STO))
    for postings in ((PAID, COVER, GAINS), (PAID, COVER)):
        said = _told(ledger, tuple(map(german, postings)))
        assert "'Vermoegen:RH 1 PUT150 {} @ 40.00 USD' and 'Einnahmen:Gains' with no amount." in said


def test_what_is_short_when_the_entry_is_dated(tmp_path: Path) -> None:
    """A lot opened later, or closed before, or by another posting of the entry, is not there to close."""
    ledger = _ledger(tmp_path, TWO)
    assert "{}" in _told(ledger, (PAID, COVER), "2026-05-04")
    named = "Assets:RH 1 PUT150 {150.00 USD} @ 40.00 USD"
    said = _told(ledger, ("Assets:Cash -80.00 USD", named, COVER, GAINS))
    assert "the short: 1 PUT150 {180.00 USD, 2026-05-08} stays open" in said

    sold_too = ("Assets:Cash 140.00 USD", "Assets:RH -1 PUT150 {180.00 USD}", COVER, GAINS)
    said = _told(_ledger(tmp_path, STO), sold_too)
    assert "the short: 1 PUT150 {150.00 USD, 2026-05-01} stays open" in said


@pytest.mark.parametrize(
    ("content", "postings", "says"),
    [
        (
            WRONG_COVER, ("Assets:Cash 180.00 USD", "Assets:RH -1 PUT150 {180.00 USD}"),
            "'Assets:RH 1 PUT150 @ 40.00 USD': it was booked beside the short, where nothing at cost can reduce it. "
            f"Rewrite that transaction there, then retry. {CLOSE}'Assets:RH 1 PUT150 {{}} @ 40.00 USD' and",
        ),
        (
            WRONG_SALE, ("Assets:Cash -80.00 USD", "Assets:RH 2 PUT150 {} @ 40.00 USD", GAINS),
            "'Assets:RH -1 PUT150 @ 180.00 USD': it was booked beside the short, where nothing at cost can reduce it. "
            "Rewrite that transaction there, then retry. To add to the short, record the price as the cost: "
            "'Assets:RH -1 PUT150 {180.00 USD}'.",
        ),
    ],
    ids=["a wrong cover", "a wrong sale"],
)  # fmt: skip
def test_a_ledger_that_has_one_already_is_told_where(
    tmp_path: Path, content: str, postings: tuple[str, ...], says: str
) -> None:
    ledger = _ledger(tmp_path, content)
    line = next(n for n, text in enumerate(ledger.read_text().splitlines(), 1) if " PUT150 @ " in text)

    with pytest.raises(protocol.LedgerError) as refused:
        _add(ledger, postings)

    said = " ".join(refused.value.details)
    assert f"The PUT150 with no cost basis in Assets:RH comes from main.bean:{line}, {says}" in said.replace(
        f"{tmp_path}/", ""
    )


def test_only_the_contract_in_the_way_is_pointed_at(tmp_path: Path) -> None:
    both = _entry("2026-06-01", "BTC", "Assets:Cash -70.00 USD", COVER, "Assets:RH 1 CALL160 @ 30.00 USD")
    ledger = _ledger(tmp_path, STO + _sold("CALL160") + both)
    with pytest.raises(protocol.LedgerError) as refused:
        _add(ledger, ("Assets:Cash 180.00 USD", "Assets:RH -1 PUT150 {180.00 USD}"))
    said = " ".join(refused.value.details)
    assert said.count(" with no cost basis in Assets:RH comes from") == 1
    assert "'Assets:RH 1 CALL160 @ 30.00 USD'" not in said


@pytest.mark.parametrize("none", [False, True], ids=["one taken out again", "NONE booking"])
def test_an_entry_out_of_balance_that_no_cost_would_right(tmp_path: Path, none: bool) -> None:
    ledger = _ledger(tmp_path, STO if none else WRONG_COVER, "NONE" if none else "STRICT")
    with pytest.raises(protocol.LedgerError) as refused:
        _add(ledger, ("Assets:Cash 40.00 USD", "Assets:RH -1 PUT150"))
    said = " ".join(refused.value.details)
    assert "does not balance" in said
    assert "the short" not in said


def test_a_coin_that_the_cash_is_quoted_in_and_does_not_balance(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _entry(OPENED, "Short", "Assets:Cash", "Assets:RH -0.5 BTC {30000.00 USD}"))
    with pytest.raises(protocol.LedgerError) as refused:
        _add(ledger, ("Assets:RH 0.099 BTC", "Assets:Cash -6000.00 USD @@ 0.1 BTC"))
    said = " ".join(refused.value.details)
    assert "does not balance" in said
    assert "the short" not in said


def test_a_sale_with_no_posting_to_fill_is_told_its_cost(tmp_path: Path) -> None:
    with pytest.raises(protocol.LedgerError) as refused:
        _add(_ledger(tmp_path, STO), ("Assets:Cash 180.00 USD", "Assets:RH -1 PUT150"))
    said = " ".join(refused.value.details)
    assert "does not balance" in said
    assert "To add to the short, record what it was sold for as the cost: 'Assets:RH -1 PUT150 {180.00 USD}'." in said


def test_an_update_is_answered_as_before(tmp_path: Path) -> None:
    """It adds no posting, and a cover that names its lot takes a new narration."""
    from bea_engine.ledger import updating

    right = _entry("2026-06-01", "BTC", PAID, "Assets:RH 1 PUT150 {} @ 40.00 USD", GAINS)
    moved = _entry("2026-06-02", "BTO", PAID, "Assets:IB 1 PUT150 @ 40.00 USD")
    ledger = _ledger(tmp_path, TWO.replace("STO", "S") + right.replace("{}", "{150.00 USD}") + moved)
    lines = ledger.read_text().splitlines()
    for title, change in (("BTC", {"narration": "Bought back"}), ("BTO", {"account": "Assets:IB=Assets:RH"})):
        number = next(n for n, text in enumerate(lines, 1) if f'"{title}"' in text)
        done = updating.answer(ledger, "transaction", {"id": f"{ledger}:{number}", **change}, apply=True)
        assert not done.get("warnings")


@pytest.mark.parametrize("apply", [False, True], ids=["a preview", "--apply"])
def test_an_import_warns_and_does_not_refuse(tmp_path: Path, apply: bool) -> None:
    ledger = _ledger(tmp_path, STO)
    before = ledger.read_text()
    (tmp_path / "importer.py").write_text(IMPORTER)
    (tmp_path / "day.trade").write_text(_entry(DAY, "BTC", PAID, COVER))
    args = ["--file", str(ledger), "--json", "--no-input", "import", str(tmp_path / "day.trade")]

    result = CliRunner().invoke(
        app, [*args, "--config", str(tmp_path / "importer.py"), *(["--apply"] if apply else [])]
    )

    assert result.exit_code == 0, result.output
    data = json.loads(result.stdout)["data"]
    assert [row["status"] for row in data["rows"]] == ["new"]
    [warning] = [text for text in data["validation_warnings"] if "buys back" in text]
    assert warning.startswith(
        "In the new transaction \"BTC\", 'Assets:RH 1 PUT150 @ 40.00 USD' buys back PUT150 that Assets:RH is short of"
    )
    assert f"{CLOSE}'Assets:RH 1 PUT150 {{}} @ 40.00 USD' and 'Income:Gains' with no amount." in warning
    assert (ledger.read_text() != before) == apply


def test_the_command(tmp_path: Path) -> None:
    """The steps of the report: a long name, a fee, and the cover as printed."""
    ledger = _ledger(tmp_path, FEE.replace("PUT150", "AAPL_PUT_20260620_00150000"))
    before = ledger.read_text()
    typed = (
        "Assets:Cash -40.65 USD", "Assets:RH 1 AAPL_PUT_20260620_00150000 @ 40.00 USD", "Expenses:Fees 0.65 USD", GAINS,
    )  # fmt: skip

    def add(*postings: str) -> Any:
        legs = [part for posting in postings for part in ("-p", posting)]
        return _bea(tmp_path, "--json", "add", "transaction", "BTC", "--date", DAY, *legs)

    for postings in (typed, (*typed[:3], f"{GAINS} 0 USD")):
        refused = add(*postings)
        assert refused.returncode == 2
        error = json.loads(refused.stderr)["error"]
        assert (error["category"], ledger.read_text()) == ("usage", before)
        cover = "'Assets:RH 1 AAPL_PUT_20260620_00150000 {} @ 40.00 USD'"
        assert f"{CLOSE}{cover} and 'Income:Gains' with no amount." in error["message"]

    written = add(typed[0], shlex.split(cover)[0], *typed[2:])
    assert written.returncode == 0, written.stderr
    assert json.loads(written.stdout)["data"]["warnings"] == []
    assert _books(ledger, "AAPL_PUT_20260620_00150000") == (0, 0, 0, 0, 110)
    gains = _bea(tmp_path, "--json", "report", "capital-gains", "--time", "2026")
    assert "110.00" in gains.stdout
