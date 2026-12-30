"""The form that a refused sale is told has the price that the units went for, not all the money of the day (w1/797).

A note repaid at 1,000.00 with its last coupon of 200.00 was told `-10 NOTE {} @ 1020.00 USD`, and two bonds repaid in
one payment `-5 CD {} @ 3000.00 USD`. Pasted, the entry was written, `bea check` passed, and `bea report capital-gains`
had a gain that never was. What the entry does not say is `PRICE` now. Every form here is pasted until the entry is
written, and the cash, the other income, the gains account and the report are compared with what the day was.
"""

from __future__ import annotations

import json
import re
from collections import defaultdict
from decimal import Decimal
from pathlib import Path
from typing import Any, NamedTuple

import pytest
from beancount import loader
from beancount.core.data import Transaction
from typer.testing import CliRunner

from bea_engine import protocol, report
from bea_engine.ledger import adding, appending
from cli.main import app
from tests.test_cover_with_no_short_held import IMPORTER, _entry
from tests.test_uncosted_sale_refused import _bea

DAY = "2026-11-16"
GAINS, INTEREST, DIVIDEND = "Income:Gains", "Income:Interest -200.00 USD", "Income:Dividends -50.00 USD"
FEE = "Expenses:Fees 5.00 USD"
OPENS = "".join(
    f"2025-01-01 open {account}\n"
    for account in (
        "Assets:Bonds", "Assets:Stocks", "Assets:Other", "Assets:Cash", "Assets:Bank", "Assets:Euro", "Assets:Tax",
        "Liabilities:Loan", "Income:Interest", "Income:Dividends", "Income:Rebates", "Income:Misc", "Income:Trips",
        "Income:Gains", "Income:Gains:Long", "Equity:Gains", "Expenses:Fees", "Expenses:Tax", "Expenses:Losses",
        "Expenses:Tax:Gains",
    )
)  # fmt: skip


def _bought(*what: str, date: str = "2025-02-04", at: str = "Assets:Bonds") -> str:
    return _entry(date, "Buy", *(f"{at} {units}" for units in what), "Assets:Cash")


HELD = (
    _bought("10 NOTE {985.00 USD}", "5 CD {1000.00 USD}")
    + _bought("10 VTI {100.00 USD}", date="2025-02-05", at="Assets:Stocks")
    + _bought("-2 PUTA {3.00 USD}", "-1 PUTB {5.00 USD}", date="2025-02-06", at="Assets:Stocks")
)
MORE = _bought("5 NOTE {1012.00 USD}", date="2025-03-01") + _bought(
    "10 VTI {110.00 USD}", date="2025-03-01", at="Assets:Stocks"
)
NOTE, CD, VTI = "Assets:Bonds -10 NOTE", "Assets:Bonds -5 CD", "Assets:Stocks -10 VTI"
FIRST = "Assets:Bonds -10 NOTE {985.00 USD, 2025-02-04} @ 1000.00 USD"
REPAID = (f"{NOTE} {{}} @ 1000.00 USD",)
AT_125 = (f"{VTI} {{}} @ 125.00 USD",)
COVERED = ("Assets:Stocks 2 PUTA {} @ 1.00 USD",)


class Case(NamedTuple):
    postings: tuple[str, ...]
    form: tuple[str, ...]  # what the refusal writes, without the posting that takes the gain
    gain: str  # what the units went for, less what they cost
    prices: dict[str, str] = {}  # what a unit went for, where the entry does not say it
    held: str = ""


#: Refused entries where the price is known: the other money is taken off, or put back.
PRICED: dict[str, Case] = {
    "a note with its last coupon": Case(("Assets:Cash 10200.00 USD", NOTE, INTEREST, GAINS), REPAID, "150"),
    "a dividend of the day": Case(("Assets:Cash 1300.00 USD", VTI, DIVIDEND, GAINS), AT_125, "250"),
    "a dividend and no gains posting": Case(("Assets:Cash 1300.00 USD", VTI, DIVIDEND), AT_125, "250"),
    "a dividend and a gain of 0": Case(("Assets:Cash 1300.00 USD", VTI, DIVIDEND, f"{GAINS} 0 USD"), AT_125, "250"),
    "a dividend and the gain typed": Case(
        ("Assets:Cash 1300.00 USD", VTI, DIVIDEND, f"{GAINS} -250.00 USD"), AT_125, "250"
    ),
    "shares that income gives at a cost": Case(
        (
            "Assets:Cash 1250.00 USD",
            VTI,
            "Assets:Other 5 HOOL {125.00 USD}",
            "Income:Misc -5 HOOL {125.00 USD}",
        ),
        AT_125,
        "250",
    ),
    "a gain typed in euros at their rate": Case(
        ("Assets:Euro 1000.00 EUR @ 1.25 USD", VTI, "Income:Gains -200.00 EUR @ 1.25 USD"), AT_125, "250"
    ),
    "a dividend and the tax on the gain": Case(
        ("Assets:Cash 1270.00 USD", VTI, "Expenses:Tax:Gains 30.00 USD", DIVIDEND, GAINS), AT_125, "250"
    ),
    "{} among two lots and gains under Equity": Case(
        ("Assets:Cash 1300.00 USD", f"{VTI} {{}}", DIVIDEND, "Equity:Gains"),
        (f"{VTI} {{100.00 USD, 2025-02-05}} @ 125.00 USD",),
        "250",
        held=MORE,
    ),
    "a dividend and gains under Equity": Case(
        ("Assets:Cash 1300.00 USD", VTI, DIVIDEND, "Equity:Gains"), AT_125, "250"
    ),
    "a dividend and a loss": Case(
        ("Assets:Cash 950.00 USD", VTI, DIVIDEND, GAINS), (f"{VTI} {{}} @ 90.00 USD",), "-100"
    ),
    "accrued interest and a fee": Case(
        ("Assets:Cash 10071.00 USD", NOTE, "Income:Interest -66.00 USD", FEE, GAINS),
        (f"{NOTE} {{}} @ 1001.00 USD",),
        "160",
    ),
    "a coupon with tax withheld": Case(
        ("Assets:Cash 10150.00 USD", NOTE, INTEREST, "Expenses:Tax 50.00 USD", GAINS), REPAID, "150"
    ),
    "a coupon paid into another account": Case(
        ("Assets:Cash 10000.00 USD", "Assets:Bank 200.00 USD", NOTE, INTEREST, GAINS), REPAID, "150"
    ),
    "a rebate": Case(("Assets:Cash 1252.00 USD", VTI, "Income:Rebates -2.00 USD", GAINS), AT_125, "250"),
    "a rebate of a fee": Case(("Assets:Cash 1252.00 USD", VTI, "Expenses:Fees -2.00 USD", GAINS), AT_125, "250"),
    "income that says nothing of itself, beside the gain": Case(
        ("Assets:Cash 1300.00 USD", VTI, "Income:Misc -50.00 USD", GAINS), AT_125, "250"
    ),
    "a loan paid with a part of the money": Case(
        ("Assets:Cash 1000.00 USD", "Liabilities:Loan 250.00 USD", VTI, GAINS), AT_125, "250"
    ),
    "money in two accounts": Case(("Assets:Cash 1000.00 USD", "Assets:Bank 250.00 USD", VTI, GAINS), AT_125, "250"),
    "euros bought with a part of the money": Case(
        ("Assets:Cash 150.00 USD", "Assets:Euro 1000.00 EUR @ 1.10 USD", VTI, GAINS), AT_125, "250"
    ),
    "a purchase with a part of the money": Case(
        ("Assets:Cash 250.00 USD", VTI, "Assets:Stocks 5 HOOL {200.00 USD}", GAINS), AT_125, "250"
    ),
    "a purchase for a total": Case(
        ("Assets:Cash 250.00 USD", VTI, "Assets:Stocks 3 HOOL {{1000.00 USD}}", GAINS), AT_125, "250"
    ),
    "a bond moved to another account": Case(
        ("Assets:Cash 1250.00 USD", VTI, f"{CD} {{}}", "Assets:Other 5 CD {1000.00 USD, 2025-02-04}", GAINS),
        AT_125,
        "250",
    ),
    "the gain typed alone": Case(
        ("Assets:Cash 1300.00 USD", VTI, f"{GAINS} -300.00 USD"), (f"{VTI} {{}} @ 130.00 USD",), "300"
    ),
    "a second bond that has its price": Case(
        ("Assets:Cash 15000.00 USD", f"{CD} {{}} @ 1000.00 USD", NOTE, GAINS), REPAID, "150"
    ),
    "a second bond that has its total price": Case(
        ("Assets:Cash 15000.00 USD", f"{CD} {{}} @@ 5000.00 USD", NOTE, GAINS), REPAID, "150"
    ),
    "a cover beside the sale": Case(
        ("Assets:Cash 1248.00 USD", *COVERED, VTI, GAINS), AT_125, "254"
    ),
    "a short opened beside the sale": Case(
        ("Assets:Cash 1253.00 USD", "Assets:Stocks -1 CALL {3.00 USD}", VTI, GAINS), AT_125, "250"
    ),
    "a cover on the day of a dividend": Case(
        ("Assets:Cash 48.00 USD", "Assets:Stocks 2 PUTA", DIVIDEND, GAINS), COVERED, "4"
    ),
    "a cover, a dividend and the gain typed": Case(
        ("Assets:Cash 48.00 USD", "Assets:Stocks 2 PUTA", DIVIDEND, f"{GAINS} -4.00 USD"), COVERED, "4"
    ),
    "a cover beside a sale at a price": Case(
        ("Assets:Cash 1248.00 USD", "Assets:Stocks 2 PUTA", *AT_125, GAINS), COVERED, "254"
    ),
    "a cover beside a cover at a price": Case(
        ("Assets:Cash -6.00 USD", "Assets:Stocks 2 PUTA", "Assets:Stocks 1 PUTB {} @ 4.00 USD", GAINS), COVERED, "5"
    ),
    "an assignment with a fee": Case(
        ("Assets:Cash -1000.65 USD", "Assets:Stocks 2 PUTA", "Assets:Stocks 10 HOOL {100.00 USD}",
         "Expenses:Fees 0.65 USD", GAINS),
        ("Assets:Stocks 2 PUTA {} @ 0 USD",),
        "6",
    ),
    "the other lot of the note, which is all that is left": Case(
        ("Assets:Cash 15000.00 USD", FIRST, "Assets:Bonds -5 NOTE", GAINS),
        ("Assets:Bonds -5 NOTE {1012.00 USD, 2025-03-01} @ 1000.00 USD",),
        "90",
        held=MORE,
    ),
    "the lot named further down": Case(
        ("Assets:Cash 15000.00 USD", "Assets:Bonds -5 NOTE", FIRST, GAINS),
        ("Assets:Bonds -5 NOTE {1012.00 USD, 2025-03-01} @ 1000.00 USD",),
        "90",
        held=MORE,
    ),
    "a part of a lot that is named beside": Case(
        ("Assets:Cash 9000.00 USD", FIRST.replace("-10", "-6"), "Assets:Bonds -3 NOTE", GAINS),
        ("Assets:Bonds -3 NOTE {985.00 USD, 2025-02-04} @ 1000.00 USD",),
        "135",
        held=MORE,
    ),
    "a price alone beside the lot that is named": Case(
        ("Assets:Cash 15000.00 USD", FIRST, "Assets:Bonds -5 NOTE @ 1000.00 USD", GAINS),
        ("Assets:Bonds -5 NOTE {1012.00 USD, 2025-03-01} @ 1000.00 USD",),
        "90",
        held=MORE,
    ),
    "{} among two lots": Case(
        ("Assets:Cash 1300.00 USD", f"{VTI} {{}}", DIVIDEND, GAINS),
        (f"{VTI} {{100.00 USD, 2025-02-05}} @ 125.00 USD",),
        "250",
        held=MORE,
    ),
}  # fmt: skip

#: Refused entries that do not say what the units went for.
UNKNOWN: dict[str, Case] = {
    "two bonds repaid in one payment": Case(
        ("Assets:Cash 15000.00 USD", CD, NOTE, GAINS),
        (f"{CD} {{}} @ PRICE USD", f"{NOTE} {{}} @ PRICE USD"),
        "150",
        {"CD": "1000.00", "NOTE": "1000.00"},
    ),
    "two bonds and the gain typed": Case(
        ("Assets:Cash 15000.00 USD", CD, NOTE, f"{GAINS} -150.00 USD"),
        (f"{CD} {{}} @ PRICE USD", f"{NOTE} {{}} @ PRICE USD"),
        "150",
        {"CD": "1000.00", "NOTE": "1000.00"},
    ),
    "three commodities, one with its price": Case(
        ("Assets:Cash 16250.00 USD", f"{CD} {{}} @ 1000.00 USD", NOTE, VTI, GAINS),
        (f"{NOTE} {{}} @ PRICE USD", f"{VTI} {{}} @ PRICE USD"),
        "400",
        {"NOTE": "1000.00", "VTI": "125.00"},
    ),
    # The bank gets the money of the sale, and the cash that of the rent.
    "a rent, and the bank with no amount": Case(
        ("Assets:Cash 50.00 USD", VTI, "Income:Misc -50.00 USD", "Assets:Bank"),
        (f"{VTI} {{}} @ PRICE USD", "Assets:Bank PROCEEDS USD"),
        "",
    ),
    # The CD is sold, and what for is not said.
    "a CD sold for the one bought": Case(
        (
            "Assets:Cash 1300.00 USD",
            VTI,
            "Assets:Bonds -5 CD {1000.00 USD, 2025-02-04}",
            f"Assets:Bonds 5 CD {{990.00 USD, {DAY}}} @ 990.00 USD",
            GAINS,
        ),
        (f"{VTI} {{}} @ PRICE USD",),
        "",
    ),
    "less money than the dividend": Case(
        ("Assets:Cash 40.00 USD", VTI, DIVIDEND, GAINS), (f"{VTI} {{}} @ PRICE USD",), ""
    ),
    "a gain that may be that of the sale beside": Case(
        ("Assets:Cash 6250.00 USD", CD, f"{VTI} {{}} @ 125.00 USD", "Income:Misc -250.00 USD"),
        (f"{CD} {{}} @ PRICE USD",),
        "250",
        {"CD": "1000.00"},
    ),
    "both lots of one commodity, as many units of each": Case(
        ("Assets:Cash 2500.00 USD", VTI, VTI, GAINS),
        (f"{VTI} {{100.00 USD, 2025-02-05}} @ PRICE USD", f"{VTI} {{110.00 USD, 2025-03-01}} @ PRICE USD"),
        "400",
        {"VTI": "125.00"},
        MORE,
    ),
    "the cash with no amount beside two sales": Case(
        ("Assets:Cash", f"{VTI} @ 125.00 USD", CD),
        (f"{VTI} {{}} @ 125.00 USD", "Assets:Cash PROCEEDS USD"),
        "250",
        {"CD": "1000.00", "PROCEEDS": "6250.00"},
    ),
    "a second bond with its lot and no price": Case(
        ("Assets:Cash 15000.00 USD", f"{CD} {{}}", NOTE, GAINS),
        (f"{NOTE} {{}} @ PRICE USD",),
        "150",
        {"NOTE": "1000.00"},
    ),
    "both lots of one commodity": Case(
        ("Assets:Cash 15000.00 USD", NOTE, "Assets:Bonds -5 NOTE", GAINS),
        (
            f"{NOTE} {{985.00 USD, 2025-02-04}} @ PRICE USD",
            "Assets:Bonds -5 NOTE {1012.00 USD, 2025-03-01} @ PRICE USD",
        ),
        "90",
        {"NOTE": "1000.00"},
        MORE,
    ),
    "one amount of income that is not the gain on the lot": Case(
        ("Assets:Cash 1300.00 USD", VTI, "Income:Misc -50.00 USD"),
        (f"{VTI} {{}} @ PRICE USD",),
        "250",
        {"VTI": "125.00"},
    ),
    "a cover beside a bare sale": Case(
        ("Assets:Cash 1253.00 USD", "Assets:Stocks 2 PUTA", VTI, "Income:Rebates -5.00 USD"),
        ("Assets:Stocks 2 PUTA {} @ PRICE USD",),
        "254",
        {"PUTA": "1.00", "VTI": "125.00"},
    ),
    "interest with no amount": Case(
        ("Assets:Cash 10200.00 USD", NOTE, "Income:Interest"), (f"{NOTE} {{}} @ PRICE USD",), "150", {"NOTE": "1000.00"}
    ),
    "two currencies": Case(
        ("Assets:Cash 150.00 USD", "Assets:Euro 1000.00 EUR", VTI, GAINS),
        (f"{VTI} {{}} @ PRICE USD",),
        "",
        {"VTI": "125.00"},
    ),
    "the cash with no amount": Case(
        ("Assets:Cash", VTI, DIVIDEND),
        (f"{VTI} {{}} @ PRICE USD", "Assets:Cash PROCEEDS USD"),
        "250",
        {"VTI": "125.00", "PROCEEDS": "1300.00"},
    ),
}


def _ledger(folder: Path, content: str = "", method: str = "") -> Path:
    (folder / ".git").mkdir(exist_ok=True)
    ledger = folder / "main.bean"
    opens = re.sub(r"(open Assets:(?:Bonds|Stocks))$", rf"\1 {method}", OPENS, flags=re.MULTILINE) if method else OPENS
    ledger.write_text(f'option "operating_currency" "USD"\n{opens}{HELD}{content}')
    return ledger


def _add(ledger: Path, postings: tuple[str, ...]) -> list[str]:
    request = {"date": DAY, "narration": "Sold", "postings": list(postings)}
    return list(adding.answer(ledger, "transaction", request)["warnings"])


def _told(ledger: Path, postings: tuple[str, ...]) -> str:
    """How a single add is refused, checking that nothing is written."""
    before = ledger.read_text()
    with pytest.raises((protocol.EngineError, protocol.UsageError)) as refused:
        _add(ledger, postings)
    assert ledger.read_text() == before
    return " ".join([str(refused.value), *(getattr(refused.value, "details", None) or [])])


#: The list of postings that a refusal ends a form with.
FORM = re.compile(r"(?:gains leg to balance|leave the rest as it is|nothing is left for it): (.+?)\.(?= |$)")


def _form(said: str) -> tuple[tuple[str, ...], str]:
    """The postings of the first form of a refusal, and the account that takes the gain, or `""`."""
    found = re.findall(r"(an income account such as )?'([^']+)'( with no amount)?", FORM.findall(said + " ")[0])
    gains = [leg for _, leg, is_blank in found if is_blank]
    return tuple(leg for _, leg, is_blank in found if not is_blank), "".join(gains)


def _place(posting: str) -> tuple[str, ...]:
    account, *units = posting.split()
    return (account, units[1], units[0][:1]) if units and units[1] != "USD" else (account,)


def _pasted(postings: tuple[str, ...], written: tuple[str, ...], gains: str) -> tuple[str, ...]:
    """The entry with the postings of a form in place of its own."""
    kept = list(postings)
    for leg in written:
        size = leg.split()[1]
        own = next(
            (
                own
                for own in kept
                if _place(own) == _place(leg) and (own.split() + [size])[1] == size and "@ " not in own
            ),
            None,
        )
        own = own or next(own for own in kept if _place(own) == _place(leg) and own.split()[1] == size)
        kept.remove(own)
    return (*written, *(own for own in kept if own.split()[0] != gains), *([gains] if gains else []))


def _filled(written: tuple[str, ...], prices: dict[str, str]) -> tuple[str, ...]:
    """The form with what only the user knows."""
    return tuple(
        leg.replace("PRICE", prices.get(leg.split()[2], "PRICE")).replace("PROCEEDS", prices.get("PROCEEDS", ""))
        for leg in written
    )


def _booked(ledger: Path) -> dict[str, Decimal]:
    """What the ledger has of money, by account and currency."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert not errors, errors
    balances: dict[str, Decimal] = defaultdict(Decimal)
    for entry in entries:
        for leg in entry.postings if isinstance(entry, Transaction) else ():
            if leg.cost is None:
                balances[f"{leg.account} {leg.units.currency}"] += leg.units.number
    return balances


def _sales(ledger: Path) -> tuple[Decimal, Decimal]:
    """The proceeds and the gain of the day in `bea report capital-gains`."""
    rows = report.answer(ledger, "capital-gains", from_date=DAY)["rows"]
    return tuple(sum((row[key]["number"] for row in rows), Decimal(0)) for key in ("proceeds", "gain"))  # type: ignore[return-value]


def _written(ledger: Path, postings: tuple[str, ...], case: Case, said: str = "") -> tuple[str, ...]:
    """Pastes each form that the entry is told until it is written, and returns it as written."""
    for _ in range(3):
        written, gains = _form(said or _told(ledger, postings))
        postings = _pasted(postings, _filled(written, case.prices), gains)
        said = ""
        try:
            assert _add(ledger, postings) == []
        except (protocol.EngineError, protocol.UsageError):
            continue
        return postings
    raise AssertionError(postings)


def _is_the_day(ledger: Path, before: dict[str, Decimal], case: Case, written: tuple[str, ...]) -> None:
    """Checks the money, the income, the gains account and the report against what is typed and what the day was."""
    now = _booked(ledger)
    moved = {place: now[place] - before.get(place, Decimal(0)) for place in now}
    taker = next((own for own in written if " " not in own), None)
    for typed in case.postings:
        account, *units = typed.split()
        if units and units[1] in ("USD", "EUR") and account not in (taker, "Income:Trips"):
            assert moved[f"{account} {units[1]}"] == Decimal(units[0]), account
    proceeds, gain = _sales(ledger)
    assert gain == Decimal(case.gain)
    if taker and taker.split(":")[1] != "Interest":
        assert moved.get(f"{taker} USD", Decimal(0)) in (-Decimal(case.gain), 0)
    assert not [place for place in now if place.split()[1] not in ("USD", "EUR") and now[place]]


@pytest.mark.parametrize("name", PRICED)
def test_the_price_is_what_the_units_went_for(tmp_path: Path, name: str) -> None:
    case = PRICED[name]
    ledger = _ledger(tmp_path, case.held)
    before = _booked(ledger)

    said = _told(ledger, case.postings)

    assert _form(said)[0] == case.form
    written = _written(ledger, case.postings, case)
    _is_the_day(ledger, before, case, written)


@pytest.mark.parametrize("name", UNKNOWN)
def test_a_price_that_the_entry_does_not_say_is_left_to_the_user(tmp_path: Path, name: str) -> None:
    case = UNKNOWN[name]
    ledger = _ledger(tmp_path, case.held)
    before = _booked(ledger)

    said = _told(ledger, case.postings)

    assert _form(said)[0] == case.form
    if case.gain:
        written = _written(ledger, case.postings, case)
        _is_the_day(
            ledger, before, case._replace(postings=tuple(own for own in case.postings if "Misc" not in own)), written
        )


PUTA = "Assets:Stocks 2 PUTA"
PUT = f"{PUTA} {{}} @ 3.00 USD"
OTHER_CD = _bought("5 CD {990.00 USD}", date="2025-03-01")
OTHER_PUT = _bought("-1 PUTA {4.00 USD}", date="2025-03-01", at="Assets:Stocks")
#: What balances once the lot is named needs nothing but its lot, whatever the income in it is for.
EVEN: dict[str, tuple[Case, str]] = {
    "a CD at a price for all of it": (
        Case(("Assets:Cash 5000.00 USD", f"{CD} @@ 5000.00 USD"), (f"{CD} {{}} @@ 5000.00 USD",), "0"),
        "leave the rest as it is",
    ),
    # Beancount has a cost per unit of 28 digits, of which three are not quite 100.00 USD.
    "sold for a cost that was one for all of it": (
        Case(
            ("Assets:Cash 100.00 USD", "Assets:Other -3 VTI"),
            ("Assets:Other -3 VTI {} @ PRICE USD",),
            "-0.01",
            {"VTI": "33.33"},
            _bought("3 VTI {{100.00 USD}}", at="Assets:Other"),
        ),
        "leave the rest as it is",
    ),
    "a CD at par with its interest": (
        Case(("Assets:Cash 5225.00 USD", CD, "Income:Interest -225.00 USD"), (f"{CD} {{}} @ 1000.00 USD",), "0"),
        "leave the rest as it is",
    ),
    "shares at their cost": (
        Case(("Assets:Cash 1000.00 USD", VTI), (f"{VTI} {{}} @ 100.00 USD",), "0"), "leave the rest as it is",
    ),
    "swapped at cost beside a dividend": (
        Case(
            ("Assets:Cash 50.00 USD", VTI, "Assets:Stocks 5 HOOL {200.00 USD}", DIVIDEND),
            (f"{VTI} {{}} @ 100.00 USD",),
            "0",
        ),
        "leave the rest as it is",
    ),
    "a CD at par and a gains posting": (
        Case(
            ("Assets:Cash 5225.00 USD", CD, "Income:Interest -225.00 USD", GAINS), (f"{CD} {{}} @ 1000.00 USD",), "0"
        ),
        "leave out the Income:Gains with no amount, since nothing is left for it",
    ),
    # bea refuses a posting with no amount that gets nothing, once the others all state their amounts.
    "one of two CDs at par and a gains posting": (
        Case(
            ("Assets:Cash 5225.00 USD", CD, "Income:Interest -225.00 USD", GAINS),
            (f"{CD} {{1000.00 USD, 2025-02-04}} @ 1000.00 USD",),
            "0",
            held=OTHER_CD,
        ),
        "leave out the Income:Gains with no amount, since nothing is left for it",
    ),
    "one of two CDs at a price alone and a gains posting": (
        Case(
            ("Assets:Cash 5000.00 USD", f"{CD} @ 1000.00 USD", GAINS),
            (f"{CD} {{1000.00 USD, 2025-02-04}} @ 1000.00 USD",),
            "0",
            held=OTHER_CD,
        ),
        "leave out the Income:Gains with no amount, since nothing is left for it",
    ),
    "bought back for what it was sold for": (
        Case(("Assets:Cash 44.00 USD", "Assets:Stocks 2 PUTA", DIVIDEND), (PUT,), "0"), "leave the rest as it is",
    ),
    "the other short bought back for what it was sold for": (
        Case(
            ("Assets:Cash -10.00 USD", f"{PUTA} {{3.00 USD, 2025-02-06}} @ 3.00 USD", "Assets:Stocks 1 PUTA"),
            ("Assets:Stocks 1 PUTA {4.00 USD, 2025-03-01} @ 4.00 USD",),
            "0",
            held=OTHER_PUT,
        ),
        "leave the rest as it is",
    ),
    "bought back for what it was sold for, and a gains posting": (
        Case(("Assets:Cash 44.00 USD", "Assets:Stocks 2 PUTA", DIVIDEND, GAINS), (PUT,), "0"),
        "leave out the Income:Gains with no amount, since nothing is left for it",
    ),
    # The bank's interest, or the gain on the lot: the entry is the same.
    "a CD and income of a name that does not say what it is": (
        Case(
            ("Assets:Cash 5225.00 USD", CD, "Income:Misc -225.00 USD"), (f"{CD} {{}} @ PRICE USD",), "0",
            {"CD": "1000.00"},
        ),
        "leave the rest as it is",
    ),
    "two amounts of such income": (
        Case(
            ("Assets:Cash 1300.00 USD", VTI, "Income:Misc -50.00 USD", "Income:Trips -250.00 USD"),
            (f"{VTI} {{}} @ PRICE USD",),
            "250",
            {"VTI": "125.00"},
        ),
        "leave the rest as it is",
    ),
}  # fmt: skip


@pytest.mark.parametrize("name", EVEN)
def test_an_entry_that_balances_at_cost_needs_only_the_lot(tmp_path: Path, name: str) -> None:
    case, rest = EVEN[name]
    ledger = _ledger(tmp_path, case.held)
    before = _booked(ledger)

    said = _told(ledger, case.postings)

    assert f"reduce the lot and price it, and {rest}: '{case.form[0]}'." in said
    assert "gains leg" not in said
    kept = tuple(own for own in case.postings if own != GAINS)
    pasted = _pasted(kept, _filled(_form(said)[0], case.prices), "")
    assert _add(ledger, pasted) == []
    _is_the_day(ledger, before, case, pasted)


def test_a_gain_of_nothing_by_accident_still_has_its_posting(tmp_path: Path) -> None:
    """Two lots whose costs even out, and a sale beside it at its own price: a gains posting is there to take a part."""
    ledger = _ledger(tmp_path)

    said = _told(ledger, ("Assets:Cash 6000.00 USD", CD, f"{VTI} {{}} @ 125.00 USD"))
    assert _form(said) == ((f"{CD} {{}} @ 950.00 USD",), GAINS)

    said = _told(ledger, ("Assets:Cash 14850.00 USD", CD, NOTE))
    assert _form(said) == ((f"{CD} {{}} @ PRICE USD", f"{NOTE} {{}} @ PRICE USD"), GAINS)

    # The option that ends worth nothing has the gain, and Beancount has not found its lot.
    said = _told(
        _ledger(tmp_path, MORE), ("Assets:Cash 9850.00 USD", f"{NOTE} {{}}", "Assets:Stocks 2 PUTA {} @ 0.00 USD")
    )
    assert _form(said) == ((f"{NOTE} {{985.00 USD, 2025-02-04}} @ 985.00 USD",), GAINS)

    # The units come in again, with no cost, so that the entry is about more than their money.
    said = _told(_ledger(tmp_path, MORE), ("Assets:Cash 1000.00 USD", f"{VTI} {{}}", "Assets:Bank 10 VTI", GAINS))
    assert _form(said) == ((f"{VTI} {{100.00 USD, 2025-02-05}} @ 100.00 USD",), GAINS)

    # The lot that is named has 4 of the 15 units, which cost all of the money.
    same = _bought("10 VTI {100.00 USD}", '4 VTI {100.00 USD, "a"}', date="2025-02-07", at="Assets:Other")
    said = _told(_ledger(tmp_path, same), ("Assets:Cash 400.00 USD", "Assets:Other -15 VTI"))
    assert _form(said)[1] == GAINS
    ledger = _ledger(tmp_path)

    said = _told(ledger, ("Assets:Cash 6250.00 USD", CD, f"{VTI} {{}} @ 125.00 USD", f"{GAINS} -250.00 USD"))
    assert _form(said) == ((f"{CD} {{}} @ 1000.00 USD",), GAINS)

    said = _told(ledger, ("Assets:Cash 6250.00 USD", CD, f"{VTI} {{}} @ 125.00 USD"))
    assert _form(said) == ((f"{CD} {{}} @ 1000.00 USD",), GAINS)


@pytest.mark.parametrize(
    "postings",
    [
        ("Assets:Cash 1175.00 USD", "Income:Trips -50.00 USD", "Income:Misc -225.00 USD"),
        ("Assets:Cash 1125.00 USD", "Income:Gains -100.00 USD", "Income:Misc"),
    ],
    ids=["with its amount", "with none, for the rest of the gain"],
)
def test_an_account_that_took_gains_before_takes_this_one(tmp_path: Path, postings: tuple[str, ...]) -> None:
    one = ("Assets:Stocks -1 VTI {} @ 125.00 USD", "Income:Misc")
    sold = _entry("2025-04-01", "Sold", *one, "Assets:Cash 125.00 USD")
    with_a_trip = _entry("2025-04-01", "Sold", *one, "Assets:Cash 130.00 USD", "Income:Trips -5.00 USD")
    nine = "Assets:Stocks -9 VTI"

    for before, price in ((sold, "125.00"), (with_a_trip, "PRICE"), ("", "PRICE")):
        said = _told(_ledger(tmp_path, before), (*postings, nine))
        assert _form(said)[0] == (f"{nine} {{}} @ {price} USD",), before


@pytest.mark.parametrize(("method", "spec"), [("FIFO", ""), ("LIFO", ""), ("HIFO", ""), ("NONE", " {}")])
@pytest.mark.parametrize("named", ["100.00 USD, 2025-02-05", "110.00 USD, 2025-03-01"], ids=["the older", "the newer"])
def test_the_lot_is_one_that_the_other_postings_leave(tmp_path: Path, method: str, spec: str, named: str) -> None:
    """The lot that is named beside it is left alone, whichever the booking method takes first."""
    left = "110.00 USD, 2025-03-01" if named.startswith("100") else "100.00 USD, 2025-02-05"
    other = f"Assets:Stocks -10 VTI {{{named}}} @ 110.00 USD"
    postings = ("Assets:Cash 1725.00 USD", f"Assets:Stocks -5 VTI{spec}", other, FEE, GAINS)
    gain = {"110": "180", "100": "130"}[left[:3]]
    case = Case(postings, (f"Assets:Stocks -5 VTI {{{left}}} @ 126.00 USD",), gain)
    ledger = _ledger(tmp_path, MORE, f'"{method}"')
    before = _booked(ledger)

    assert _form(_told(ledger, postings))[0] == case.form
    _is_the_day(ledger, before, case, _written(ledger, postings, case))


OLDER = "Assets:Stocks -10 VTI {100.00 USD, 2025-02-05} @ 125.00 USD"
THIRD = _bought("10 VTI {115.00 USD}", date="2025-04-01", at="Assets:Stocks")
DEAR = _bought("5 NOTE {990.00 USD}", date="2025-04-01")


@pytest.mark.parametrize(
    ("postings", "written", "held", "method"),
    [
        pytest.param(
            ("Assets:Cash 1829.00 USD", "Assets:Stocks -6 VTI {100.00 USD, 2025-02-05} @ 120.00 USD",
             "Assets:Stocks -4 VTI {100.00 USD, 2025-02-05} @ 121.00 USD", "Assets:Stocks -5 VTI", GAINS),
            ("Assets:Stocks -5 VTI {110.00 USD, 2025-03-01} @ 125.00 USD",),
            MORE, "", id="a lot that two postings share",
        ),
        pytest.param(
            ("Assets:Cash 15000.00 USD", "Assets:Bonds -10 NOTE {985.00 USD} @ 1000.00 USD", "Assets:Bonds -5 NOTE {}",
             GAINS),
            ("Assets:Bonds -5 NOTE {1012.00 USD, 2025-03-01} @ 1000.00 USD",),
            MORE + DEAR, "", id="a lot named by its cost alone",
        ),
        pytest.param(
            ("Assets:Cash 3125.00 USD", "Assets:Stocks -10 VTI {115.00 USD, 2025-04-01} @ 125.00 USD",
             "Assets:Stocks -15 VTI", GAINS),
            ("Assets:Stocks -5 VTI {100.00 USD, 2025-02-05} @ 125.00 USD",
             "Assets:Stocks -10 VTI {110.00 USD, 2025-03-01} @ 125.00 USD"),
            MORE + THIRD, '"LIFO"', id="oldest first where the newest go",
        ),
        # Under NONE a lot named with no date is a new one of the day.
        pytest.param(
            ("Assets:Cash 1750.00 USD", "Assets:Stocks -10 VTI {100.00 USD} @ 115.00 USD", "Assets:Stocks -5 VTI {}",
             GAINS),
            ("Assets:Stocks -5 VTI {100.00 USD, 2025-02-05} @ 120.00 USD",),
            "", '"NONE"', id="a lot of the day under NONE",
        ),
        pytest.param(
            ("Assets:Cash 6250.00 USD", VTI, f"{CD} {{}} @ 999.9999 USD", GAINS), AT_125, "", "",
            id="a price with more digits than the money",
        ),
        pytest.param(
            ("Assets:Cash 1250.005 USD", VTI, GAINS), (f"{VTI} {{}} @ 125.0005 USD",), "", "",
            id="money with more digits than cents",
        ),
    ],
)  # fmt: skip
def test_the_lot_and_the_price_of_the_postings_that_are_left(
    tmp_path: Path, postings: tuple[str, ...], written: tuple[str, ...], held: str, method: str
) -> None:
    assert _form(_told(_ledger(tmp_path, held, method), postings)) == (written, GAINS)


def test_accounts_that_take_only_dollars_are_told_the_same(tmp_path: Path) -> None:
    """Beancount cannot fill `Income:Gains`, opened for USD, with the note: another error, and the same form."""
    ledger = _ledger(tmp_path)
    ledger.write_text(re.sub(r"(open (?:Assets:Cash|Income:\S+))$", r"\1 USD", ledger.read_text(), flags=re.MULTILINE))

    said = _told(ledger, ("Assets:Cash 10200.00 USD", NOTE, INTEREST, GAINS))
    assert "Invalid currency NOTE for account 'Income:Gains'" in said
    assert _form(said) == (REPAID, GAINS)

    said = _told(ledger, ("Assets:Cash 5225.00 USD", CD, "Income:Interest -225.00 USD", GAINS))
    assert (
        f"and leave out the Income:Gains with no amount, since nothing is left for it: '{CD} {{}} @ 1000.00 USD'."
        in said
    )


def test_what_else_the_units_may_be_has_the_lot_that_is_left(tmp_path: Path) -> None:
    """Units given away beside a sale, and a price in the currency of the lot that the sale beside takes."""
    postings = ("Assets:Cash 1250.00 USD", f"{GAINS} -250.00 USD", OLDER, "Assets:Stocks -5 VTI", "Expenses:Losses")
    said = _told(_ledger(tmp_path, MORE), postings)
    assert "'Assets:Stocks -5 VTI {110.00 USD, 2025-03-01}' and 'Expenses:Losses' with no amount" in said

    euros = _entry("2025-03-01", "Buy", "Assets:Stocks 10 VTI {90.00 EUR}", "Assets:Euro")
    in_euros = "Assets:Stocks -10 VTI {90.00 EUR, 2025-03-01} @ 95.00 EUR"
    said = _told(
        _ledger(tmp_path, euros), ("Assets:Euro 1430.00 EUR", in_euros, "Assets:Stocks -5 VTI {} @ 96.00 EUR", GAINS)
    )
    assert "Assets:Stocks holds VTI only at a cost in USD" in said


def test_a_transfer_beside_a_sale_has_the_lot_that_is_left(tmp_path: Path) -> None:
    postings = ("Assets:Cash 1250.00 USD", OLDER, VTI, f"{GAINS} -250.00 USD", "Assets:Other")

    said = _told(_ledger(tmp_path, MORE), postings)

    lot = "{110.00 USD, 2025-03-01}"
    assert f"name the lot in both postings: '{VTI} {lot}' and 'Assets:Other 10 VTI {lot}'." in said


def test_a_price_that_is_not_what_was_paid_needs_the_gains_posting(tmp_path: Path) -> None:
    """The money is what the CD cost, and its price is not (w1/711)."""
    said = _told(_ledger(tmp_path), ("Assets:Cash 5000.00 USD", f"{CD} @ 1010.00 USD"))

    assert "with a gains leg to balance" in said
    assert _form(said) == ((f"{CD} {{}} @ 1010.00 USD",), GAINS)


def test_goods_for_a_short_are_no_money(tmp_path: Path) -> None:
    said = _told(_ledger(tmp_path), ("Assets:Stocks 5 VTI", "Assets:Other -10 HOOL {}", GAINS))

    assert "'Assets:Other -10 HOOL {COST USD}'" in said


@pytest.mark.parametrize(
    ("postings", "form", "gains"),
    [
        (("Assets:Cash 48.00 USD", DIVIDEND, "Income:Trips 0.00 USD"), COVERED, "Income:Trips"),
        (
            ("Assets:Cash -2.00 USD", "Expenses:Fees", "Equity:Gains -4.00 USD"),
            ("Assets:Stocks 2 PUTA {} @ PRICE USD", "Expenses:Fees FEE USD"),
            "Equity:Gains",
        ),
    ],
    ids=["typed as 0", "typed beside a fee with no amount"],
)
def test_a_cover_names_the_posting_that_is_there_for_the_gain(
    tmp_path: Path, postings: tuple[str, ...], form: tuple[str, ...], gains: str
) -> None:
    assert _form(_told(_ledger(tmp_path), (*postings, "Assets:Stocks 2 PUTA"))) == (form, gains)


@pytest.mark.parametrize(
    ("postings", "price"),
    [
        ((GAINS, "Assets:Cash USD", "Assets:Bank 500.00 USD", VTI), "PRICE"),
        ((GAINS, "Income:Trips USD", "Assets:Cash 1000.00 USD", VTI), "100.00"),
        ((GAINS, "Assets:Cash 1300.00", DIVIDEND, VTI), "125.00"),
    ],
    ids=["money and a gain with no number", "two gains with no number", "money with no currency"],
)
def test_raw_text_may_leave_out_a_number_or_a_currency(tmp_path: Path, postings: tuple[str, ...], price: str) -> None:
    text = f'\n{DAY} * "Sold"\n' + "".join(f"  {posting}\n" for posting in postings)
    with pytest.raises(protocol.EngineError) as refused:
        appending.answer(_ledger(tmp_path), text)

    said = " ".join([str(refused.value), *(refused.value.details or [])])
    assert _form(said)[0] == (f"{VTI} {{}} @ {price} USD",)
    assert "nothing is left" not in said


ELSEWHERE = "VTI {100.00 USD, 2025-02-05}"  # which `Assets:Other` does not have
NAMED_PUT = "Assets:Stocks 2 PUTA {3.00 USD, 2025-02-06} @ 1.00 USD"


@pytest.mark.parametrize(
    ("postings", "written", "gains", "method"),
    [
        pytest.param(
            ("Assets:Cash -3.50 USD", NAMED_PUT, "Assets:Stocks 1 PUTA", GAINS),
            ("Assets:Stocks 1 PUTA {4.00 USD, 2025-03-01} @ 1.50 USD",), GAINS, "",
            id="the newer, which the other postings leave",
        ),
        pytest.param(
            ("Assets:Cash -3.50 USD", NAMED_PUT, "Assets:Stocks 1 PUTA @ 1.50 USD", GAINS),
            ("Assets:Stocks 1 PUTA {4.00 USD, 2025-03-01} @ 1.50 USD",), GAINS, "",
            id="the newer at a price alone",
        ),
        pytest.param(
            ("Assets:Cash -3.50 USD", "Assets:Stocks 1 PUTA {4.00 USD, 2025-03-01} @ 1.50 USD", PUTA, GAINS),
            (f"{PUTA} {{3.00 USD, 2025-02-06}} @ 1.00 USD",), GAINS, '"FIFO"',
            id="the older under FIFO",
        ),
        pytest.param(
            ("Assets:Cash -13.00 USD", "Assets:Stocks 4 PUTA", GAINS),
            ("Assets:Stocks 3 PUTA {} @ 3.25 USD", "Assets:Stocks 1 PUTA {3.25 USD}"), GAINS, "",
            id="more than the account is short of",
        ),
        pytest.param(
            ("Assets:Euro -6.00 EUR", PUTA), (f"{PUTA} {{3.00 USD, 2025-02-06}} @ PRICE USD",), GAINS, "",
            id="paid in euros, as many as it was sold for in dollars",
        ),
        pytest.param(
            ("Assets:Cash -6.00 USD", f"{PUTA} @ 2.00 USD"), (f"{PUTA} {{3.00 USD, 2025-02-06}} @ 2.00 USD",), GAINS,
            "", id="a price that is not what was paid",
        ),
        pytest.param(
            ("Assets:Cash", "Expenses:Fees 1.00 USD", f"{PUTA} @ 1.00 USD"),
            (f"{PUTA} {{3.00 USD, 2025-02-06}} @ 1.00 USD", "Assets:Cash -3.00 USD"), GAINS, "",
            id="the money with no amount",
        ),
        pytest.param(
            ("Assets:Cash -2.00 USD", f"{GAINS} -4.00 USD", PUTA, GAINS),
            (f"{PUTA} {{3.00 USD, 2025-02-06}} @ 1.00 USD",), GAINS, "",
            id="a part of the gain typed",
        ),
        pytest.param(
            ("Assets:Cash -1.00 USD", PUTA, "Income:Dividends"),
            (f"{PUTA} {{3.00 USD, 2025-02-06}} @ PRICE USD",), "Income:Dividends", "",
            id="a dividend with no amount",
        ),
    ],
)  # fmt: skip
def test_a_cover_beside_other_postings(
    tmp_path: Path, postings: tuple[str, ...], written: tuple[str, ...], gains: str, method: str
) -> None:
    assert _form(_told(_ledger(tmp_path, OTHER_PUT, method), postings)) == (written, gains)


@pytest.mark.parametrize("operating", ['option "operating_currency" "EUR"\n', ""], ids=["euros", "none stated"])
@pytest.mark.parametrize("held", ["", MORE], ids=["one lot", "two lots"])
def test_the_money_is_in_the_currency_that_the_entry_leaves_for_the_units(
    tmp_path: Path, operating: str, held: str
) -> None:
    """A dividend in euros on the day of a sale in dollars, in a ledger of euros."""
    ledger = _ledger(tmp_path, held)
    ledger.write_text(ledger.read_text().replace('option "operating_currency" "USD"\n', operating))
    euros = ("Assets:Euro 90.00 EUR", "Income:Dividends -90.00 EUR", "Income:Interest -50.00 USD")
    sold = VTI if not held else f"{VTI} {{}}"
    lot = "{}" if not held else "{100.00 USD, 2025-02-05}"

    said = _told(ledger, ("Assets:Cash 1300.00 USD", *euros, sold, GAINS))
    assert _form(said) == ((f"{VTI} {lot} @ 125.00 USD",), GAINS)

    said = _told(ledger, ("Assets:Cash 1300.00 USD", *euros, f"Assets:Other -10 {ELSEWHERE}", GAINS))
    assert "'Assets:Other -10 VTI {125.00 USD}'" in said


def test_a_lot_in_euros_sold_for_dollars_is_priced_in_dollars(tmp_path: Path) -> None:
    """Beside a dividend in euros. The lot is one that another account holds."""
    held = _entry("2025-03-01", "Buy", "Assets:Stocks 10 VTI {90.00 EUR}", "Assets:Euro")
    euros = ("Assets:Euro 90.00 EUR", "Income:Dividends -90.00 EUR")
    lot = "{90.00 EUR, 2025-03-01}"

    said = _told(_ledger(tmp_path, held), ("Assets:Cash 1250.00 USD", *euros, f"Assets:Other -10 VTI {lot}", GAINS))

    assert f"name it in the leg: '{VTI} {lot} @ 125.00 USD'." in said


def test_two_covers_are_told_one_by_one(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    before = _booked(ledger)
    postings = ("Assets:Cash -6.00 USD", "Assets:Stocks 2 PUTA", "Assets:Stocks 1 PUTB", GAINS)

    said = _told(ledger, postings)

    first, second = "Assets:Stocks 2 PUTA {} @ PRICE USD", "Assets:Stocks 1 PUTB {} @ PRICE USD"
    assert [leg in said for leg in (first, second)] == [True, True]
    pasted = (postings[0], first.replace("PRICE", "1.00"), second.replace("PRICE", "4.00"), GAINS)
    assert _add(ledger, pasted) == []
    _is_the_day(ledger, before, Case(postings, (), "5"), pasted)


def test_two_lots_of_one_day_and_cost_are_named_as_beancount_can_tell_them(tmp_path: Path) -> None:
    same = _bought('4 VTI {100.00 USD, "a"}', '6 VTI {100.00 USD, "b"}', date="2025-02-07", at="Assets:Other")
    ledger = _ledger(tmp_path, same)
    postings = (
        "Assets:Cash 1250.00 USD", 'Assets:Other -4 VTI {"a"} @ 125.00 USD', "Assets:Other -6 VTI", GAINS,
    )  # fmt: skip
    case = Case(postings, ('Assets:Other -6 VTI {100.00 USD, 2025-02-07, "b"} @ 125.00 USD',), "250")
    before = _booked(ledger)

    assert _form(_told(ledger, postings))[0] == case.form
    _is_the_day(ledger, before, case, _written(ledger, postings, case))


def test_more_than_the_other_postings_leave_is_said(tmp_path: Path) -> None:
    said = _told(_ledger(tmp_path, MORE), ("Assets:Cash 16000.00 USD", FIRST, "Assets:Bonds -6 NOTE", GAINS))

    assert (
        "Assets:Bonds holds 5 NOTE at cost on 2026-11-16 after the 10 NOTE that this transaction's other postings"
        " give up, not the 6 given up: correct the units" in said
    )
    assert "reduce the lot" not in said


def test_none_books_the_gain_away_from_the_dividend(tmp_path: Path) -> None:
    """Under NONE `{}` with no price is refused, and the dividend was the posting that its form gave the gain."""
    ledger = _ledger(tmp_path, method='"NONE"')
    postings = ("Assets:Cash 1300.00 USD", f"{VTI} {{}}", DIVIDEND)

    written, gains = _form(_told(ledger, postings))

    assert written == (f"{VTI} {{100.00 USD, 2025-02-05}} @ 125.00 USD",)
    assert gains == GAINS
    assert _form(_told(ledger, (*postings, "Equity:Gains -250.00 USD"))) == (written, "Equity:Gains")


def test_a_short_opened_on_the_day_of_a_dividend_costs_what_it_sold_for(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    before = _booked(ledger)
    postings = ("Assets:Cash 1300.00 USD", "Assets:Other -10 HOOL {}", DIVIDEND, GAINS)

    said = _told(ledger, postings)

    form = "'Assets:Other -10 HOOL {125.00 USD}'"
    assert f"state its cost and leave out Income:Gains, since opening a short books no gain: {form}." in said
    assert _add(ledger, (postings[0], "Assets:Other -10 HOOL {125.00 USD}", DIVIDEND)) == []
    assert _booked(ledger)["Income:Dividends USD"] - before["Income:Dividends USD"] == -50


def test_a_short_opened_beside_a_sale_keeps_the_gains_posting(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    before = _booked(ledger)
    postings = ("Assets:Cash 2500.00 USD", "Assets:Other -10 HOOL {}", *AT_125, GAINS)

    said = _told(ledger, postings)

    assert "on purpose, state its cost: 'Assets:Other -10 HOOL {125.00 USD}'" in said
    assert _add(ledger, (postings[0], "Assets:Other -10 HOOL {125.00 USD}", *postings[2:])) == []
    assert _booked(ledger)["Income:Gains USD"] - before["Income:Gains USD"] == -250


def test_a_lot_of_another_account_is_told_the_price_of_the_units(tmp_path: Path) -> None:
    lot = "-10 VTI {100.00 USD, 2025-02-05}"
    postings = ("Assets:Cash 1300.00 USD", f"Assets:Other {lot}", DIVIDEND, GAINS)

    said = _told(_ledger(tmp_path), postings)

    assert f"To sell from Assets:Stocks, name it in the leg: 'Assets:Stocks {lot} @ 125.00 USD'." in said


@pytest.mark.parametrize(
    ("postings", "written"),
    [
        pytest.param(
            ("Assets:Cash 1300.00 USD", f"Assets:Other -10 {ELSEWHERE}", DIVIDEND, f"{GAINS} -250.00 USD"),
            f"name it in the leg: 'Assets:Stocks -10 {ELSEWHERE} @ 125.00 USD'. If",
            id="the gain typed after a dividend",
        ),
        pytest.param(
            ("Assets:Cash 1050.00 USD", f"Assets:Other -10 {ELSEWHERE}", "Income:Dividends"),
            f"name it in the leg: 'Assets:Stocks -10 {ELSEWHERE} @ PRICE USD'. If",
            id="a dividend with no amount",
        ),
        pytest.param(
            ("Assets:Cash 40.00 USD", f"Assets:Other -10 {ELSEWHERE}", DIVIDEND, GAINS),
            f"name it in the leg: 'Assets:Stocks -10 {ELSEWHERE} @ PRICE USD'. If",
            id="less money than the dividend",
        ),
        pytest.param(
            ("Assets:Cash 1300.00 USD", f"Assets:Other -4 {ELSEWHERE} @ 125.00 USD", f"Assets:Other -6 {ELSEWHERE}",
             GAINS),
            f"'Assets:Stocks -4 {ELSEWHERE} @ 125.00 USD' and 'Assets:Stocks -6 {ELSEWHERE} @ PRICE USD'",
            id="one of two with its price",
        ),
        pytest.param(
            ("Assets:Cash", 'Assets:Other -10 VTI {"b"}', DIVIDEND, "Equity:Gains -250.00 USD"),
            "'Assets:Stocks -10 VTI {} @ PRICE USD', 'Assets:Cash PROCEEDS USD' and 'Equity:Gains' with no amount",
            id="a lot that no account has, and the gain typed under Equity",
        ),
    ],
)  # fmt: skip
def test_the_form_of_a_lot_of_another_account(tmp_path: Path, postings: tuple[str, ...], written: str) -> None:
    assert written in _told(_ledger(tmp_path), postings)


def test_units_sold_again_beside_a_sale_keep_its_gains_posting(tmp_path: Path) -> None:
    said = _told(_ledger(tmp_path), ("Assets:Cash 1254.00 USD", "Assets:Stocks -2 PUTA", *AT_125, GAINS))

    assert "record what it was sold for as the cost: 'Assets:Stocks -2 PUTA {2.00 USD}'. Nothing was written." in said


def test_a_lot_sold_in_two_fills_was_there_once(tmp_path: Path) -> None:
    fills = tuple(
        f"Assets:Stocks -{units} VTI {{100.00 USD, 2025-02-05}} @ {price} USD" for units, price in ((6, 120), (4, 121))
    )
    postings = (*fills, "Assets:Cash 1204.00 USD", GAINS)
    ledger = _ledger(tmp_path)
    assert _add(ledger, postings) == []

    said = _told(ledger, postings)

    assert "had 10 VTI {100.00 USD, 2025-02-05}" in said
    assert "20 VTI" not in said


#: The five steps of w1/797, each with the postings that its first form writes.
STEPS = {
    "a note with its last coupon": PRICED["a note with its last coupon"],
    "a CD at par with its interest": EVEN["a CD at par with its interest"][0],
    "a dividend of the day": PRICED["a dividend of the day"],
    "two bonds repaid in one payment": UNKNOWN["two bonds repaid in one payment"],
    "the other lot of the note": PRICED["the other lot of the note, which is all that is left"],
}


def _row(postings: tuple[str, ...], narration: str = "Sold", date: str = DAY) -> dict[str, Any]:
    legs = [dict(zip(("account", "amount"), posting.split(" ", 1), strict=False)) for posting in postings]
    return {"date": date, "narration": narration, "postings": legs}


@pytest.mark.parametrize("name", STEPS)
def test_the_command_line_text_and_json(tmp_path: Path, name: str) -> None:
    case = STEPS[name]
    ledger = _ledger(tmp_path, case.held)
    args = ["add", "transaction", "Sold", "--date", DAY]
    args += [part for posting in case.postings for part in ("--posting", posting)]

    text = _bea(tmp_path, "--file", str(ledger), "--no-input", *args)
    assert text.returncode != 0
    assert _form(" ".join(text.stderr.split()))[0] == case.form

    machine = _bea(tmp_path, "--file", str(ledger), "--json", "--no-input", *args)
    assert machine.returncode == text.returncode
    assert _form(" ".join(_strings(json.loads(machine.stderr))))[0] == case.form


def _strings(value: Any) -> list[str]:
    if isinstance(value, str):
        return [value]
    items = value.values() if isinstance(value, dict) else value if isinstance(value, list) else ()
    return [text for item in items for text in _strings(item)]


@pytest.mark.parametrize("name", STEPS)
def test_a_row_of_a_batch_is_told_the_same(tmp_path: Path, name: str) -> None:
    case = STEPS[name]
    ledger = _ledger(tmp_path, case.held)
    rows = [_row(("Assets:Cash 1.00 USD", "Income:Misc"), "Found", "2026-11-15"), _row(case.postings)]

    with pytest.raises(protocol.EngineError) as refused:
        adding.answer(ledger, "transactions", {"rows": rows, "partial": False})

    said = " ".join([str(refused.value), *(refused.value.details or [])])
    assert _form(said)[0] == case.form


@pytest.mark.parametrize("method", ["STRICT", "FIFO"])
def test_a_batch_leaves_out_what_the_rows_before_it_and_its_own_postings_take(tmp_path: Path, method: str) -> None:
    """Row 1 takes 4 of the older lot, and row 2 names 3 of it: 3 are left there for the 4 that row 2 sells beside."""
    ledger = _ledger(tmp_path, MORE, f'"{method}"')
    named = "Assets:Stocks -3 VTI {100.00 USD, 2025-02-05} @ 125.00 USD"
    rows = [
        _row(("Assets:Cash 500.00 USD", "Assets:Stocks -4 VTI", GAINS)),
        _row(("Assets:Cash 875.00 USD", named, "Assets:Stocks -4 VTI", GAINS)),
    ]

    with pytest.raises(protocol.EngineError) as refused:
        adding.answer(ledger, "transactions", {"rows": rows, "partial": False})

    second = " ".join(detail for detail in refused.value.details or [] if detail.startswith("Row 2"))
    older, newer = "VTI {100.00 USD, 2025-02-05} @ 125.00 USD", "VTI {110.00 USD, 2025-03-01} @ 125.00 USD"
    assert _form(second)[0] == (
        (f"Assets:Stocks -4 {newer}",)
        if method == "STRICT"
        else (f"Assets:Stocks -3 {older}", f"Assets:Stocks -1 {newer}")
    )
    assert "This allows for the 4 VTI that row 1 takes first." in second


def _refused_rows(ledger: Path, *rows: tuple[str, ...]) -> str:
    with pytest.raises(protocol.EngineError) as refused:
        adding.answer(ledger, "transactions", {"rows": [_row(row) for row in rows], "partial": False})
    return " ".join(detail for detail in refused.value.details or [] if detail.startswith(f"Row {len(rows)}"))


def test_each_posting_of_a_row_is_told_its_own_form(tmp_path: Path) -> None:
    said = _refused_rows(_ledger(tmp_path), ("Assets:Cash 6000.00 USD", f"{CD} @ 1000.00 USD", f"{VTI} @ 100.00 USD"))

    for form in (f"{CD} {{}} @ 1000.00 USD", f"{VTI} {{}} @ 100.00 USD"):
        assert f"reduce the lot and price it, and leave the rest as it is: '{form}'." in said


def test_a_batch_counts_what_each_of_two_postings_takes(tmp_path: Path) -> None:
    eight = "Assets:Stocks -8 VTI"

    said = _refused_rows(
        _ledger(tmp_path, MORE, '"FIFO"'),
        ("Assets:Cash 2000.00 USD", eight, eight, GAINS),
        ("Assets:Cash 750.00 USD", "Assets:Stocks -6 VTI", GAINS),
    )

    assert "Assets:Stocks holds 4 VTI at cost on 2026-11-16 after the 16 VTI that row 1 takes, not the 6" in said


def test_a_batch_prices_the_lot_that_is_left_in_its_own_currency(tmp_path: Path) -> None:
    """The first lot goes to row 1 and the second to the sale beside, so there is none to choose."""
    second = "Assets:Stocks -10 VTI {110.00 USD, 2025-03-01} @ 125.00 USD"

    said = _refused_rows(
        _ledger(tmp_path, MORE + THIRD),
        ("Assets:Cash 1250.00 USD", f"{VTI} {{}} @ 125.00 USD", GAINS),
        ("Assets:Cash 1250.00 USD", "Assets:Euro 480.00 EUR", second, "Assets:Stocks -5 VTI {} @ 96.00 EUR", GAINS),
    )

    assert said.endswith("with a gains leg to balance. This allows for the 10 VTI that row 1 takes first.")


def test_a_batch_counts_every_lot_that_a_row_is_told(tmp_path: Path) -> None:
    """Row 1 takes all of the older lot and 5 of the newer, told `{}` for each under FIFO."""
    ledger = _ledger(tmp_path, MORE, '"FIFO"')
    first = ("Assets:Cash 1900.00 USD", VTI, "Assets:Stocks -5 VTI", GAINS)

    said = _refused_rows(ledger, first, ("Assets:Cash 750.00 USD", "Assets:Stocks -6 VTI", GAINS))

    assert "Assets:Stocks holds 5 VTI at cost on 2026-11-16 after the 15 VTI that row 1 takes" in said


@pytest.mark.parametrize(
    ("units", "lot", "allows"),
    [
        pytest.param(2, "{100.00 USD, 2025-02-05}", "", id="which has enough for both"),
        pytest.param(
            10, "{115.00 USD, 2025-04-01}", "This allows for the 10 VTI that row 1 takes first.", id="all of it"
        ),
    ],
)
def test_a_batch_names_the_row_before_only_where_it_changes_the_lot(
    tmp_path: Path, units: int, lot: str, allows: str
) -> None:
    """Row 1 is told the oldest lot, and row 2 sells the one after it by its name and five units by none."""
    ledger = _ledger(tmp_path, MORE + THIRD, '"FIFO"')
    named = "Assets:Stocks -10 VTI {110.00 USD, 2025-03-01} @ 125.00 USD"
    first = (f"Assets:Cash {units * 125}.00 USD", f"Assets:Stocks -{units} VTI", GAINS)

    said = _refused_rows(ledger, first, ("Assets:Cash 1875.00 USD", "Assets:Stocks -5 VTI", named, GAINS))

    assert _form(said)[0] == (f"Assets:Stocks -5 VTI {lot} @ 125.00 USD",)
    assert "".join(re.findall(r"This allows for [^.]*\.", said)) == allows


def test_a_cover_after_a_row_that_covers(tmp_path: Path) -> None:
    first = ("Assets:Cash -2.00 USD", "Assets:Stocks 2 PUTA", GAINS)

    # Row 1 takes the lot of 3.00 USD, which this row would balance with.
    said = _refused_rows(_ledger(tmp_path, OTHER_PUT), first, ("Assets:Cash -3.00 USD", "Assets:Stocks 1 PUTA", GAINS))
    assert _form(said) == (("Assets:Stocks 1 PUTA {4.00 USD, 2025-03-01} @ 3.00 USD",), GAINS)

    said = _refused_rows(_ledger(tmp_path), first, ("Assets:Cash 1246.00 USD", "Assets:Stocks 2 PUTA", *AT_125, GAINS))
    assert said.endswith("If these units are new, record their cost: 'Assets:Stocks 2 PUTA {2.00 USD}'.")


@pytest.mark.parametrize("name", STEPS)
def test_raw_text_is_told_the_same(tmp_path: Path, name: str) -> None:
    case = STEPS[name]
    ledger = _ledger(tmp_path, case.held)
    before = ledger.read_text()

    with pytest.raises((protocol.EngineError, protocol.UsageError)) as refused:
        appending.answer(ledger, _entry(DAY, "Sold", *case.postings))

    assert _form(" ".join([str(refused.value), *(getattr(refused.value, "details", None) or [])]))[0] == case.form
    assert ledger.read_text() == before


@pytest.mark.parametrize("apply", [False, True], ids=["a preview", "--apply"])
@pytest.mark.parametrize("name", STEPS)
def test_a_row_of_an_import_is_told_the_same(tmp_path: Path, name: str, apply: bool) -> None:
    case = STEPS[name]
    ledger = _ledger(tmp_path, case.held)
    before = ledger.read_text()

    result = _import(tmp_path, ledger, case.postings, "Assets:Cash", apply)

    assert result.exit_code == int(apply), result.output
    assert _form(" ".join(_strings(json.loads(result.stderr if apply else result.stdout))))[0] == case.form
    assert ledger.read_text() == before


def _import(folder: Path, ledger: Path, postings: tuple[str, ...], account: str, apply: bool) -> Any:
    (folder / "importer.py").write_text(IMPORTER.replace("Assets:RH", account))
    (folder / "day.trade").write_text(_entry(DAY, "Traded", *postings))
    args = ["--file", str(ledger), "--json", "--no-input", "import", str(folder / "day.trade")]
    options = ["--config", str(folder / "importer.py"), *(["--apply"] if apply else [])]
    return CliRunner().invoke(app, [*args, *options])


@pytest.mark.parametrize("apply", [False, True], ids=["a preview", "--apply"])
def test_an_import_is_warned_with_the_same_price(tmp_path: Path, apply: bool) -> None:
    case = PRICED["a cover on the day of a dividend"]
    ledger = _ledger(tmp_path)

    result = _import(tmp_path, ledger, case.postings, "Assets:Stocks", apply)

    assert result.exit_code == 0, result.output
    said = " ".join(_strings(json.loads(result.stdout)))
    assert _form(said)[0] == case.form
