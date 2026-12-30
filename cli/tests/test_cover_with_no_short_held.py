"""A cover, an expiry or an assignment that names a short its account does not have is refused or told of (w1/791).

The put was sold at Robinhood with the strike 150, and its expiry was typed with 155. Beancount closes a short only in
an account that is short of the very commodity, so it booked one long 155 put: `bea check` passed, 150.00 USD of gain
was booked, the 150 stayed open and `report capital-gains` said "No sales." The other broker's account, and the same
entry sent twice, ended the same way. Shares of an employee plan, a vest, a put bought with its shares and what
replaces a contract after a wash sale are written with postings of the same form, so only what can be nothing else is
refused.
"""

from __future__ import annotations

import json
import re
import shlex
from collections import defaultdict
from pathlib import Path
from typing import Any

import pytest
from beancount import loader
from beancount.core.data import Transaction
from beancount.core.inventory import Inventory
from typer.testing import CliRunner

from bea_engine import protocol
from bea_engine.ledger import adding, appending, commit, unopened_shorts
from cli.main import app
from tests.test_uncosted_sale_refused import _bea

METHODS = ["STRICT", "FIFO", "LIFO", "HIFO"]
OPENS = """option "operating_currency" "USD"
2020-01-01 open Assets:Cash
2020-01-01 open Assets:RH
2020-01-01 open Assets:IB
2020-01-01 open Liabilities:Margin
2020-01-01 open Income:Gains
2020-01-01 open Income:Plan
2020-01-01 open Expenses:Fees
2020-01-01 open Equity:Opening
"""
OPENED, DAY = "2026-05-01", "2026-06-15"
GAINS, PAID = "Income:Gains", "Assets:Cash -40.00 USD"
TITLE = "A posting closes a short its account does not have; nothing was written."


def _entry(date: str, title: str, *postings: str) -> str:
    return f'\n{date} * "{title}"\n' + "".join(f"  {posting}\n" for posting in postings)


def _sold(contract: str = "PUT150", *, cost: str = "150.00", at: str = "RH", date: str = OPENED, units: int = 1) -> str:
    return _entry(date, "STO", "Assets:Cash", f"Assets:{at} -{units} {contract} {{{cost} USD}}")


def _bought(what: str, *, cost: str, at: str = "RH", date: str = OPENED, units: int = 1) -> str:
    return _entry(date, "BUY", "Assets:Cash", f"Assets:{at} {units} {what} {{{cost} USD}}")


STO = _sold()
COVER = (PAID, "Assets:RH 1 PUT150 {150.00 USD} @ 40.00 USD", GAINS)
EXPIRY = ("Assets:RH 1 PUT150 {150.00 USD} @ 0.00 USD", GAINS)
NO_PRICE = ("Assets:RH 1 PUT150 {150.00 USD}", GAINS)
ASSIGNED = ("Assets:Cash -15000.00 USD", "Assets:RH 1 PUT150 {150.00 USD}", "Assets:RH 100 AAPL {148.50 USD}")
SHARES = ("Assets:Cash -850.00 USD", "Assets:RH 10 HOOL {100.00 USD} @ 85.00 USD", GAINS)
CONDOR = _entry(
    OPENED, "IC", "Assets:RH -1 PUT150 {150.00 USD}", "Assets:RH 1 PUT145 {90.00 USD}",
    "Assets:RH -1 CALL160 {140.00 USD}", "Assets:RH 1 CALL165 {80.00 USD}", "Assets:Cash 120.00 USD",
)  # fmt: skip
VERTICAL = _entry(OPENED, "BPS", "Assets:RH -1 PUT150 {150.00 USD}", "Assets:RH 1 PUT145 {90.00 USD}", "Assets:Cash")
LONG = _bought("CALL160", cost="100.00")
TRADED = _bought("CALL160", cost="100.00", date="2026-04-01") + _entry(
    "2026-04-04", "STC", "Assets:RH -1 CALL160 {100.00 USD} @ 180.00 USD", "Assets:Cash 180.00 USD", GAINS
)


def _as(postings: tuple[str, ...], *changes: tuple[str, str]) -> tuple[str, ...]:
    for old, new in changes:
        assert any(old in posting for posting in postings), old
        postings = tuple(posting.replace(old, new) for posting in postings)
    return postings


STRIKE, BROKER, DATED = ("PUT150", "PUT155"), ("Assets:RH 1", "Assets:IB 1"), ("150.00 USD}", f"150.00 USD, {OPENED}}}")
Case = tuple[str, tuple[str, ...]]

#: Entries that are refused, with what is told of each.
REFUSED: dict[str, tuple[str, tuple[str, ...], str]] = {
    "an expiry, another strike": (STO, _as(EXPIRY, STRIKE), "To close that, write"),
    "an expiry with no price, another strike": (STO, _as(NO_PRICE, STRIKE), "To close that, write"),
    "a cover, another strike": (STO, _as(COVER, STRIKE), "To close that, write"),
    "a cover, a call for a put": (STO, _as(COVER, ("PUT150", "CALL150")), "To close that, write"),
    "a cover, the gain typed": (STO, _as(COVER, STRIKE, (GAINS, f"{GAINS} -110.00 USD")), "To close that, write"),
    "a cover, the fee in the gain": (STO, _as(COVER, STRIKE, ("-40.00", "-40.65")), "To close that, write"),
    "a cover, its commissions in the gain": (
        STO, _as(COVER, STRIKE, ("-40.00", "-60.00")), "To close that, write",
    ),
    "a cover at a loss, another strike": (
        STO, _as(COVER, STRIKE, ("@ 40.00", "@ 240.00"), ("-40.00", "-240.00")), "To close that, write",
    ),
    "a cover at the other broker": (STO, _as(COVER, BROKER, DATED), "Assets:RH is short 1 PUT150"),
    "a cover at the other broker, {}": (
        STO, _as(COVER, BROKER, ("{150.00 USD}", "{}"), (GAINS, f"{GAINS} -110.00 USD")), "Assets:RH is short 1 PUT150",
    ),
    "an expiry at the other broker, no price": (STO, _as(NO_PRICE, BROKER), "Assets:RH is short 1 PUT150"),
    "an assignment, another strike, dated": (STO, _as(ASSIGNED, STRIKE, DATED), "To close that, write"),
    "an assignment that books the premium, another strike, dated": (
        STO, (*_as(ASSIGNED, STRIKE, DATED, ("{148.50", "{150.00")), f"{GAINS} -150.00 USD"), "To close that, write",
    ),
    "a covered call's assignment, another strike, dated": (
        _bought("AAPL", cost="150.00", units=100, date="2026-01-10") + _sold("CALL160"),
        ("Assets:Cash 16000.00 USD", "Assets:RH 1 CALL165 {150.00 USD, 2026-05-01}",
         "Assets:RH -100 AAPL {150.00 USD, 2026-01-10}", GAINS),
        "To close that, write",
    ),
    "a roll of another strike": (
        STO,
        ("Assets:Cash 140.00 USD", _as(COVER, STRIKE)[1], "Assets:RH -1 PUT145 {180.00 USD}", GAINS),
        "To close that, write",
    ),
    "a cover, another strike that was traded at another cost": (
        TRADED + STO, _as(COVER, ("PUT150", "CALL160")), "To close that, write",
    ),
    "a cover, another strike that was traded at that cost, dated": (
        TRADED.replace("{100.00", "{150.00") + STO, _as(COVER, ("PUT150", "CALL160"), DATED), "To close that, write",
    ),
    "two expiries in two currencies, one wrong": (
        STO + _sold("PUT145").replace("USD", "EUR"),
        ("Assets:RH 1 PUT155 {150.00 USD}", "Assets:RH 1 PUT145 {150.00 EUR}", GAINS), "To close that, write",
    ),
    "a cover of a contract on something else": (
        _sold("AAPL_PUT_20260620_00150000"), _as(COVER, ("PUT150", "MSFT_PUT_20260620_00150000")),
        "To close that, write",
    ),
    "a cover twice": (STO + _entry("2026-06-01", "BTC", *COVER), COVER, "Leave this transaction out if it repeats"),
    "a cover twice, another closed after it": (
        _sold(units=2)
        + _entry("2026-06-01", "BTC", *COVER)
        + _entry("2026-06-02", "BTC", *_as(COVER, ("40.00", "45.00"))),
        COVER,
        "Leave this transaction out if it repeats",
    ),
    "shares covered twice": (
        _sold("HOOL", cost="100.00", units=10) + _entry("2026-06-01", "Cover", *SHARES), SHARES,
        "Leave this transaction out if it repeats",
    ),
    "an expiry twice": (STO + _entry("2026-06-01", "EXP", *EXPIRY), EXPIRY, "Leave this transaction out if it repeats"),
    "an expiry twice, no price": (
        STO + _entry("2026-06-01", "EXP", *NO_PRICE), NO_PRICE, "Leave this transaction out if it repeats",
    ),
    "an assignment twice": (
        STO + _entry("2026-06-01", "ASSN", *ASSIGNED), ASSIGNED, "Leave this transaction out if it repeats",
    ),
    "a naked call's assignment twice": (
        _sold("CALL140", cost="126.00", units=4)
        + _entry("2026-06-05", "ASSN", "Assets:Cash 56000.00 USD", "Assets:RH 4 CALL140 {126.00 USD}",
                 "Assets:IB -400 AAPL {141.26 USD}"),
        ("Assets:Cash 56000.00 USD", "Assets:RH 4 CALL140 {126.00 USD}", "Assets:IB -400 AAPL {141.26 USD}"),
        "Leave this transaction out if it repeats",
    ),
    "a vertical, one wrong leg": (
        VERTICAL,
        ("Assets:Cash -20.00 USD", "Assets:RH 1 PUT155 {150.00 USD} @ 40.00 USD",
         "Assets:RH -1 PUT145 {90.00 USD} @ 20.00 USD", GAINS),
        "Assets:RH is short 1 PUT150",
    ),
    "a condor, one wrong leg": (
        CONDOR,
        ("Assets:Cash -60.00 USD", "Assets:RH 1 PUT155 {150.00 USD} @ 40.00 USD",
         "Assets:RH -1 PUT145 {90.00 USD} @ 20.00 USD", "Assets:RH 1 CALL160 {140.00 USD} @ 50.00 USD",
         "Assets:RH -1 CALL165 {80.00 USD} @ 10.00 USD", GAINS),
        "Assets:RH is short 1 PUT150",
    ),
    "a condor expired, one wrong leg": (
        CONDOR,
        ("Assets:RH 1 PUT150 {150.00 USD}", "Assets:RH -1 PUT145 {90.00 USD}", "Assets:RH 1 CALL155 {140.00 USD}",
         "Assets:RH -1 CALL165 {80.00 USD}", GAINS),
        "Assets:RH is short 1 CALL160",
    ),
    "a long one sold, no sign": (
        _bought("CALL160", cost="200.00"),
        ("Assets:Cash 250.00 USD", "Assets:RH 1 CALL160 {200.00 USD} @ 250.00 USD", GAINS),
        "To sell it, give the units up: 'Assets:RH -1 CALL160 {200.00 USD, 2026-05-01} @ 250.00 USD'",
    ),
    "a long one sold near its cost, no sign": (
        _bought("CALL160", cost="200.00"),
        ("Assets:Cash 200.35 USD", "Assets:RH 1 CALL160 {200.00 USD} @ 201.00 USD", GAINS),
        "To sell it, give the units up: 'Assets:RH -1 CALL160 {200.00 USD, 2026-05-01} @ 201.00 USD'",
    ),
    "a long one expired, no sign": (
        _bought("CALL160", cost="200.00"),
        ("Assets:RH 1 CALL160 {200.00 USD} @ 0.00 USD", GAINS),
        "To record that it expired, give the units up: 'Assets:RH -1 CALL160 {200.00 USD, 2026-05-01} @ 0.00 USD'",
    ),
    "a long one expired, no sign or price": (
        _bought("CALL160", cost="200.00"),
        ("Assets:RH 1 CALL160 {200.00 USD}", GAINS),
        "To record that it expired, give the units up: 'Assets:RH -1 CALL160 {200.00 USD, 2026-05-01}'",
    ),
}  # fmt: skip

PLAN = ("Assets:Cash -850.00 USD", "Assets:RH 10 HOOL {100.00 USD} @ 85.00 USD", "Income:Plan")
HEDGED = _sold("HOOL", cost="100.00", at="IB", units=10)
MARRIED = ("Assets:Cash", "Assets:RH 1 PUT155 {150.00 USD}", "Assets:RH 100 AAPL {148.50 USD}")

#: Entries that are written with a warning, with what it says. The first ones are slips, the others may well be right.
WARNED: dict[str, tuple[str, tuple[str, ...], str]] = {
    "a cover before its opening": ("", COVER, "record the sale that opened it too, on an earlier day or"),
    "an expiry before its opening": ("", EXPIRY, "record the sale that opened it too, on an earlier day"),
    "an expiry with no price before its opening": ("", NO_PRICE, "record the sale that opened it too, on an earlier"),
    "a cover dated before its opening": (
        _sold(date="2026-07-01"), COVER,
        "dated 2026-07-01 gives PUT150 up at that cost later: if that opened the short, correct this date.",
    ),
    "a cover, another strike and cost": (STO, _as(COVER, STRIKE, ("{150.00", "{145.00")), "that is not recorded"),
    "a cover with no price, another strike": (
        STO, _as(COVER, STRIKE, (" @ 40.00 USD", "")), "If this is to close that, change it to 'Assets:RH 1 PUT150",
    ),
    "a cover at exactly its cost, another strike": (
        STO, _as(COVER, STRIKE, ("@ 40.00", "@ 150.00"), ("-40.00", "-150.00"), (GAINS, f"{GAINS} 0.00 USD")),
        "If this is to close that, change it to 'Assets:RH 1 PUT150",
    ),
    "a cover with no price beside a priced leg, another strike": (
        VERTICAL,
        ("Assets:Cash -20.00 USD", "Assets:RH 1 PUT155 {150.00 USD}",
         "Assets:RH -1 PUT145 {90.00 USD} @ 20.00 USD", GAINS),
        "If this is to close that, change it to 'Assets:RH 1 PUT150",
    ),
    "a cover of more than the short, another strike": (
        STO, ("Assets:Cash -80.00 USD", "Assets:RH 2 PUT155 {150.00 USD} @ 40.00 USD", GAINS), "that is not recorded",
    ),
    "a cover, another strike at the other broker": (STO, _as(COVER, STRIKE, BROKER), "that is not recorded"),
    "a cover that names another lot than the one closed": (
        STO + _entry("2026-06-01", "BTC", *COVER), _as(COVER, ("150.00 USD}", "150.00 USD, 2026-04-01}")),
        "record the sale that opened it too, on 2026-04-01:",
    ),
    "a roll at the premium of the old one, never opened": (
        "", ("Assets:Cash 110.00 USD", _as(COVER, STRIKE)[1], "Assets:RH -1 PUT145 {150.00 USD}", GAINS),
        "that is not recorded",
    ),
    "an assignment, another strike": (STO, _as(ASSIGNED, STRIKE), "If this is to close that, change it to"),
    "an assignment dated on another day than the short": (
        STO, _as(ASSIGNED, STRIKE, ("150.00 USD}", "150.00 USD, 2026-04-01}")),
        "If this is to close that, change it to",
    ),
    "a married put, another sold that day at its cost": (
        _sold(date=DAY), MARRIED, "If these units are new, nothing is missing.",
    ),
    "a cover with only shares short at its cost": (_sold("AAPL"), COVER, "If it closes a short that is not recorded"),
    "shares covered as others that are short at their cost": (
        _sold("GOOX", cost="100.00", units=10), SHARES,
        "Assets:RH is short 10 GOOX {100.00 USD, 2026-05-01}. If this is to close that, change it to",
    ),
    "an assignment at the other broker": (STO, _as(ASSIGNED, BROKER), "Assets:RH is short 1 PUT150 {150.00 USD"),
    "an assignment with a date and no opening": (
        "", _as(ASSIGNED, DATED), "record the sale that opened it too, on 2026-05-01:",
    ),
    "an expiry of what was bought back": (
        STO + _entry("2026-06-01", "BTC", *COVER), EXPIRY, "Take this transaction out if it repeats that one.",
    ),
    "a cover of what is held": (
        _bought("PUT155", cost="90.00"), _as(COVER, STRIKE),
        "Assets:RH has held 1 PUT155 since 2026-05-01, so a short of it is in another account, or the sale that",
    ),
    "a sale with no sign, none held": (
        "", ("Assets:Cash 250.00 USD", "Assets:RH 1 CALL160 {200.00 USD} @ 250.00 USD", GAINS),
        "Units that are sold are given up, with a minus sign.",
    ),
    "shares sold with no sign, held at another cost": (
        _bought("HOOL", cost="90.00", units=10),
        ("Assets:Cash 1200.00 USD", "Assets:RH 10 HOOL {91.00 USD} @ 120.00 USD", GAINS),
        "Units that are sold are given up, with a minus sign.",
    ),
    "a sale with no sign, held at another cost": (
        _bought("CALL160", cost="90.00"),
        ("Assets:Cash 250.00 USD", "Assets:RH 1 CALL160 {200.00 USD} @ 250.00 USD", GAINS),
        "Units that are sold are given up, with a minus sign.",
    ),
    "shares covered at the other broker": (
        HEDGED, PLAN, "change it to 'Assets:IB 10 HOOL {100.00 USD, 2026-05-01} @ 85.00 USD'",
    ),
    "a bonus at its value, given for 0, again": (
        _entry("2026-01-15", "Bonus", "Assets:RH 10 HOOL {5.00 USD}", "Income:Plan"),
        ("Assets:RH 10 HOOL {5.00 USD} @ 0.00 USD", "Income:Plan"),
        "If these units are new, nothing is missing.",
    ),
    "a vest while the shares are short at that cost": (
        HEDGED, ("Assets:RH 10 HOOL {100.00 USD}", "Income:Plan"), "If these units are new, nothing is missing.",
    ),
    "a married put, another short at its premium": (STO, MARRIED, "If these units are new, nothing is missing."),
    "what replaces a contract, its price behind @": (
        "", ("Assets:Cash -180.00 USD", "Assets:RH 1 PUT150 {230.00 USD} @ 180.00 USD", f"{GAINS} -50.00 USD"),
        "If these units are new, nothing is missing.",
    ),
}  # fmt: skip

HELD = _bought("HOOL", cost="90.00", units=10)
COINS = _bought("ETH", cost="2000.00", units=2)
#: Right entries that look like a cover, and are written with no message.
SILENT: dict[str, Case] = {
    "a cover": (STO, COVER),
    "an expiry": (STO, EXPIRY),
    "an expiry with no price": (STO, NO_PRICE),
    "an assignment": (STO, ASSIGNED),
    "a cover beside a wrong lot of an older entry": (STO + _entry("2026-06-01", "OLD", *_as(COVER, STRIKE)), COVER),
    "a purchase beside a wrong lot of an older entry": (
        STO + _entry("2026-06-01", "OLD", *_as(COVER, STRIKE)),
        ("Assets:Cash -90.00 USD", "Assets:RH 1 PUT145 {90.00 USD}"),
    ),
    "the condor closed": (
        CONDOR,
        ("Assets:RH 1 PUT150 {150.00 USD} @ 40.00 USD", "Assets:RH -1 PUT145 {90.00 USD} @ 20.00 USD",
         "Assets:RH 1 CALL160 {140.00 USD} @ 50.00 USD", "Assets:RH -1 CALL165 {80.00 USD} @ 10.00 USD",
         "Assets:Cash -60.00 USD", GAINS),
    ),
    "a contract bought at the premium of another": (
        STO, ("Assets:Cash -150.00 USD", "Assets:RH 1 PUT155 {150.00 USD}"),
    ),
    "the same contract bought at the other broker": (
        STO, ("Assets:Cash -150.00 USD", "Assets:IB 1 PUT150 {150.00 USD}"),
    ),
    "a contract bought, its units left to fill in": ("", ("Assets:Cash -150.00 USD", "Assets:RH PUT150 {150.00 USD}")),
    "a married put": ("", MARRIED),
    "a contract that replaces one after a wash sale": (
        "",
        ("Assets:Cash -180.65 USD", "Assets:RH 1 PUT150 {230.00 USD}", "Expenses:Fees 0.65 USD", f"{GAINS} -50.00 USD"),
    ),
    "an employee plan at market value, the price paid behind @": ("", PLAN),
    "an employee plan again": (_entry("2026-01-15", "ESPP", *PLAN), PLAN),
    "an employee plan at the premium of a contract": (_sold("PUT150", cost="100.00", units=10), PLAN),
    "shares covered, never sold, as an employee plan says it": ("", SHARES),
    "a bonus at its value, given for 0": ("", ("Assets:RH 10 HOOL {5.00 USD} @ 0.00 USD", "Income:Plan")),
    "an employee plan at market value": ("", _as(PLAN, (" @ 85.00 USD", ""))),
    "an employee plan at the price paid": (
        "", ("Assets:Cash -850.00 USD", "Assets:RH 10 HOOL {85.00 USD} @ 100.00 USD"),
    ),
    "a vest": ("", ("Assets:RH 10 HOOL {150.00 USD}", "Income:Plan")),
    "a vest at the premium of a contract": (STO, ("Assets:RH 1 HOOL {150.00 USD}", "Income:Plan")),
    "a vest of a stock whose name is a number": (
        _sold("T9984", cost="150.00", units=10), ("Assets:RH 10 T7203 {150.00 USD}", "Income:Plan"),
    ),
    "two grants of a day": (
        _entry(DAY, "Vest", "Assets:RH 10 HOOL {150.00 USD}", "Income:Plan"),
        ("Assets:RH 10 HOOL {150.00 USD}", "Income:Plan"),
    ),
    "a bonus at 0": ("", ("Assets:RH 10 HOOL {0.00 USD} @ 0.00 USD", "Income:Plan 0.00 USD")),
    "a rebate": ("", ("Assets:Cash -995.00 USD", "Assets:RH 10 HOOL {100.00 USD}", "Income:Plan")),
    "a rebate, the net price behind @": (
        "", ("Assets:Cash -995.00 USD", "Assets:RH 10 HOOL {100.00 USD} @ 99.50 USD", "Income:Plan"),
    ),
    "a bond with accrued interest in its price": (
        "", ("Assets:Cash -9912.50 USD", "Assets:RH 10 BOND30 {990.00 USD} @ 991.25 USD", "Income:Plan 12.50 USD"),
    ),
    "a bond with accrued interest": (
        "", ("Assets:Cash -9912.50 USD", "Assets:RH 10 BOND30 {990.00 USD}", "Income:Plan 12.50 USD"),
    ),
    "a dividend reinvested at a discount": ("", ("Assets:RH 1 HOOL {100.00 USD} @ 95.00 USD", "Income:Plan")),
    "a dividend half in cash": (
        HELD, ("Assets:Cash 900.00 USD", "Assets:RH 10 HOOL {90.00 USD} @ 90.40 USD", "Income:Plan"),
    ),
    "a spin-off with an earlier date": ("", ("Assets:RH 2 SPIN {20.00 USD, 2024-03-01}", "Income:Plan")),
    "a gift with its old date": ("", ("Assets:RH 10 HOOL {12.00 USD, 2015-03-01} @ 100.00 USD", "Income:Plan")),
    "an opening balance": ("", ("Assets:RH 1 PUT150 {150.00 USD, 2025-12-01} @ 40.00 USD", "Equity:Opening")),
    "coins swapped, the new lot dated": (
        COINS,
        ("Assets:RH -1 ETH {2000.00 USD, 2026-05-01} @ 3000.00 USD",
         f"Assets:RH 0.05 BTC {{60000.00 USD, {DAY}}} @ 59000.00 USD", GAINS),
    ),
    "a merger with cash": (
        HELD,
        ("Assets:RH -10 HOOL {90.00 USD, 2026-05-01}", "Assets:RH 10 NEWC {80.00 USD, 2026-05-01}",
         "Assets:Cash 100.00 USD"),
    ),
    "a basis raised after a wash sale": (
        HELD,
        ("Assets:RH -10 HOOL {90.00 USD, 2026-05-01}", "Assets:RH 10 HOOL {95.00 USD, 2026-05-01}",
         f"{GAINS} -50.00 USD"),
    ),
    "a contract's basis raised after a wash sale": (
        _bought("PUT150", cost="150.00"),
        ("Assets:RH -1 PUT150 {150.00 USD, 2026-05-01}", "Assets:RH 1 PUT150 {200.00 USD}", f"{GAINS} -50.00 USD"),
    ),
    "a contract granted for nothing": ("", ("Assets:RH 1 CALL160 {0.00 USD}", "Income:Plan 0.00 USD")),
    "opening balances in one entry": (
        "", ("Assets:RH 1 PUT150 {150.00 USD, 2025-12-01}", "Assets:RH 100 AAPL {90.00 USD}", "Assets:Cash 500.00 USD",
             "Equity:Opening"),
    ),
    "old lots moved in from an account with no lots": (
        "",
        ("Assets:RH 1 PUT150 {150.00 USD, 2025-12-01}", "Assets:RH 100 AAPL {90.00 USD, 2025-01-02}", "Assets:Cash"),
    ),
    "a spin-off dated the day it was announced": (
        HELD,
        ("Assets:RH -10 HOOL {90.00 USD, 2026-05-01}", "Assets:RH 10 HOOL {80.00 USD, 2026-05-01}",
         "Assets:RH 2 SPIN {50.00 USD, 2026-06-01}"),
    ),
    "a spread at the premium of another": (
        STO, ("Assets:Cash 30.00 USD", "Assets:RH 1 PUT155 {150.00 USD}", "Assets:RH -1 PUT145 {180.00 USD}"),
    ),
    "a long contract rolled into one at the premium of another": (
        STO + _bought("CALL160", cost="100.00"),
        ("Assets:Cash 28.70 USD", "Assets:RH -1 CALL160 {100.00 USD} @ 180.00 USD",
         "Assets:RH 1 CALL170 {150.00 USD}", GAINS),
    ),
    "a long contract rolled, the new one at its cost behind @": (
        STO + LONG,
        ("Assets:Cash 30.00 USD", "Assets:RH -1 CALL160 {100.00 USD} @ 180.00 USD",
         "Assets:RH 1 CALL170 {150.00 USD} @ 150.00 USD", GAINS),
    ),
    "shares sold and a put bought, at its cost behind @": (
        STO + HELD,
        ("Assets:Cash 850.00 USD", "Assets:RH -10 HOOL {90.00 USD} @ 100.00 USD",
         "Assets:RH 1 PUT155 {150.00 USD} @ 150.00 USD", GAINS),
    ),
    "a short covered and a long bought, at its cost behind @": (
        STO + _sold("PUT140", cost="90.00"),
        ("Assets:Cash -190.00 USD", "Assets:RH 1 PUT140 {90.00 USD} @ 40.00 USD",
         "Assets:RH 1 PUT155 {150.00 USD} @ 150.00 USD", GAINS),
    ),
    "a long contract rolled, entered as it settled": (
        LONG,
        ("Assets:Cash 30.00 USD", "Assets:RH -1 CALL160 {100.00 USD} @ 180.00 USD",
         "Assets:RH 1 CALL170 {150.00 USD, 2026-06-12}", GAINS),
    ),
    "a married put, entered as it settled": ("", _as(MARRIED, ("{150.00 USD}", "{150.00 USD, 2026-06-12}"))),
    "a contract bought with a zero gain": (
        "", ("Assets:Cash -150.00 USD", "Assets:RH 1 PUT155 {150.00 USD} @ 150.00 USD", f"{GAINS} 0.00 USD"),
    ),
    "a dividend in units of a share of Singapore": ("", ("Assets:RH 100 C38U.SI {2.10 USD}", "Income:Plan")),
    "a coin staked again": (
        _entry("2026-05-15", "Stake", "Assets:RH 100 C98 {0.05 USD}", "Income:Plan"),
        ("Assets:RH 100 C98 {0.05 USD}", "Income:Plan"),
    ),
    "a contract and a share bought together, at the premium of another": (
        STO, ("Assets:Cash -350.00 USD", "Assets:RH 1 PUT155 {150.00 USD}", "Assets:RH 1 AAPL {200.00 USD}"),
    ),
    "a ratio spread at the premium of another": (
        STO, ("Assets:Cash -30.00 USD", "Assets:RH 1 PUT155 {150.00 USD}", "Assets:RH -2 PUT145 {60.00 USD}"),
    ),
    "a sale undone": (
        HELD
        + _entry("2026-06-01", "Sell", "Assets:RH -10 HOOL {90.00 USD} @ 95.00 USD", "Assets:Cash 950.00 USD", GAINS),
        ("Assets:RH 10 HOOL {90.00 USD, 2026-05-01} @ 95.00 USD", "Assets:Cash -950.00 USD", GAINS),
    ),
    "a contract's sale undone": (
        TRADED, ("Assets:RH 1 CALL160 {100.00 USD, 2026-04-01} @ 180.00 USD", "Assets:Cash -180.00 USD", GAINS),
    ),
    "a contract's sale undone, with no date": (
        TRADED, ("Assets:RH 1 CALL160 {100.00 USD} @ 180.00 USD", "Assets:Cash -180.00 USD", GAINS),
    ),
    "a contract renamed, for a fee": (
        LONG,
        ("Assets:RH -1 CALL160 {100.00 USD, 2026-05-01}", "Assets:RH 1 CALL161 {100.00 USD, 2026-05-01}",
         "Assets:Cash -5.00 USD", "Expenses:Fees"),
    ),
    "a contract at the premium of another, entered late": (
        STO, ("Assets:Cash -150.00 USD", "Assets:RH 1 PUT155 {150.00 USD, 2026-06-01}"),
    ),
    "a contract bought with a rebate, its last price behind @": (
        "", ("Assets:Cash -149.50 USD", "Assets:RH 1 PUT155 {150.00 USD} @ 148.00 USD", "Income:Plan -0.50 USD"),
    ),
    "three contracts bought for a round sum": (
        "", ("Assets:Cash -100.000 USD", "Assets:RH 3 PUT155 {33.333 USD} @@ 100.00 USD", GAINS),
    ),
    "a vest while the shares are short at that cost, the last price behind @": (
        HEDGED, ("Assets:RH 10 HOOL {100.00 USD} @ 101.00 USD", "Income:Plan"),
    ),
    "two shares bought, one that is short at its cost entered late": (
        HEDGED,
        ("Assets:Cash -11000.00 USD", "Assets:RH 10 HOOL {100.00 USD, 2026-06-12}", "Assets:RH 100 AAPL {100.00 USD}"),
    ),
    "a liability": (STO, _as(COVER, STRIKE, ("Assets:RH", "Liabilities:Margin"))),
}  # fmt: skip


def _ledger(tmp_path: Path, content: str, method: str = "STRICT") -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(f'option "booking_method" "{method}"\n{OPENS}{content}')
    return ledger


def _add(ledger: Path, postings: tuple[str, ...], date: str = DAY) -> list[str]:
    """What an entry is written with a warning of."""
    request = {"date": date, "narration": "New", "postings": list(postings)}
    return adding.answer(ledger, "transaction", request)["warnings"]  # type: ignore[no-any-return]


def _row(title: str, postings: tuple[str, ...], date: str = DAY) -> dict[str, Any]:
    legs = [dict(zip(("account", "amount"), posting.split(" ", 1), strict=False)) for posting in postings]
    return {"date": date, "narration": title, "postings": legs}


def _batch(ledger: Path, *rows: dict[str, Any], partial: bool = False) -> dict[str, Any]:
    return adding.answer(ledger, "transactions", {"rows": list(rows), "partial": partial})


def _refusal(ledger: Path, *rows: dict[str, Any], partial: bool = False) -> protocol.LedgerError:
    with pytest.raises(protocol.LedgerError) as refused:
        _batch(ledger, *rows, partial=partial)
    return refused.value


def _lots(ledger: Path) -> dict[str, str]:
    """What each account holds at cost, checking that the ledger loads."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert not errors, errors
    held: dict[str, Inventory] = defaultdict(Inventory)
    for entry in entries:
        for leg in entry.postings if isinstance(entry, Transaction) else ():
            if leg.cost is not None:
                held[leg.account.removeprefix("Assets:")].add_position(leg)
    return {
        name: ", ".join(sorted(f"{lot.units.number:f} {lot.units.currency}" for lot in lots))
        for name, lots in held.items()
        if not lots.is_empty()
    }


@pytest.mark.parametrize(("content", "postings", "advice"), REFUSED.values(), ids=REFUSED)
def test_what_can_only_be_a_slip_is_refused(
    tmp_path: Path, content: str, postings: tuple[str, ...], advice: str
) -> None:
    """The command, a batch and `--partial` refuse it alike, and the ledger stays as it was."""
    ledger = _ledger(tmp_path, content)
    before = ledger.read_text()

    with pytest.raises(protocol.LedgerError) as alone:
        _add(ledger, postings)
    batch = _refusal(ledger, _row("New", postings))
    partial = _refusal(ledger, _row("New", postings), partial=True)

    assert (str(alone.value), alone.value.exit_code) == (TITLE, 1)
    for refused in (alone.value, batch, partial):
        said = " ".join(refused.details)
        assert "has no short to close" in said
        assert advice in said
    assert ledger.read_text() == before


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize(("content", "postings", "advice"), WARNED.values(), ids=WARNED)
def test_what_may_be_right_is_written_with_a_warning(
    tmp_path: Path, content: str, postings: tuple[str, ...], advice: str, method: str
) -> None:
    ledger = _ledger(tmp_path, content, method)

    [warning] = _add(ledger, postings)

    assert " is not short in " in warning
    assert "closes no short with " in warning
    assert advice in warning
    assert '* "New"' in ledger.read_text()


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize(("content", "postings"), SILENT.values(), ids=SILENT)
def test_a_right_entry_of_the_same_form_is_written_with_no_word(
    tmp_path: Path, content: str, postings: tuple[str, ...], method: str
) -> None:
    ledger = _ledger(tmp_path, content, method)

    assert _add(ledger, postings) == []


def test_the_words(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, STO)
    with pytest.raises(protocol.LedgerError) as refused:
        _add(ledger, _as(COVER, STRIKE))
    assert refused.value.details == [
        "Proposed append (not written): Assets:RH is not short in PUT155 on 2026-06-15, "
        'so "1 PUT155 {150.00 USD}" has no short to close',
        "Assets:RH is short 1 PUT150 {150.00 USD, 2026-05-01}. To close that, write "
        "'Assets:RH 1 PUT150 {150.00 USD, 2026-05-01} @ 40.00 USD'. If it closes a short that is not recorded, record "
        "first the sale that opened it, on 2026-06-15 or before: 'Assets:RH -1 PUT155 {150.00 USD}' and Assets:Cash "
        "with no amount. If these units are new, leave out '@ 40.00 USD'.",
    ]
    assert _add(ledger, _as(COVER, STRIKE, ("{150.00", "{145.00"))) == [
        'Assets:RH is not short in PUT155 on 2026-06-15, so the new transaction "New" closes no short with '
        '"1 PUT155 {145.00 USD}": it adds a long lot. If it closes a short that is not recorded, record the sale that '
        "opened it too, on an earlier day or above this one in the file: 'Assets:RH -1 PUT155 {145.00 USD}' and "
        "Assets:Cash with no amount. If these units are new, nothing is missing."
    ]


def test_an_expiry_is_not_told_to_leave_out_its_price(tmp_path: Path) -> None:
    with pytest.raises(protocol.LedgerError) as refused:
        _add(_ledger(tmp_path, STO), _as(EXPIRY, STRIKE))
    assert "If these units are new" not in refused.value.details[1]


def test_a_short_at_the_other_broker_may_have_been_moved(tmp_path: Path) -> None:
    said = {}
    for name, slip in (("other broker", BROKER), ("other strike", STRIKE)):
        with pytest.raises(protocol.LedgerError) as refused:
            _add(_ledger(tmp_path, STO), _as(COVER, slip))
        said[name] = refused.value.details[1]
    assert "If the short was moved to Assets:IB, record that transfer first." in said["other broker"]
    assert "was moved" not in said["other strike"]


def test_a_sale_with_no_sign_is_not_told_to_record_an_opening(tmp_path: Path) -> None:
    [warning] = _add(_ledger(tmp_path, ""), WARNED["a sale with no sign, none held"][1])
    assert "opened it" not in warning


def test_what_keeps_an_entry_out_of_the_ledger_is_told_alone(tmp_path: Path) -> None:
    with pytest.raises(protocol.LedgerError) as refused:
        _add(_ledger(tmp_path, STO), _as(COVER, STRIKE, (GAINS, "Income:Nope")))
    assert "Income:Nope" in " ".join(refused.value.details)
    assert "is not short in" not in " ".join(refused.value.details)


def test_a_repeated_entry_is_told_which_one_it_repeats(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, STO + _entry("2026-06-01", "BTC", *COVER))
    with pytest.raises(protocol.LedgerError) as refused:
        _add(ledger, COVER)
    line = next(n for n, text in enumerate(ledger.read_text().splitlines(), 1) if '"BTC"' in text)
    assert (
        f'main.bean:{line} "BTC" dated 2026-06-01 closed a short of it at that cost already. Leave this transaction '
        "out if it repeats that one. If it closes another short, record first"
    ) in refused.value.details[1]


@pytest.mark.parametrize(
    "postings",
    [
        _as(COVER, ("{150.00", "{145.00")),
        ("Assets:Cash -80.00 USD", "Assets:RH 2 PUT150 {150.00 USD} @ 40.00 USD", GAINS),
    ],
    ids=["another cost", "more units"],
)
def test_a_cover_that_cannot_repeat_the_last_one_is_not_said_to(tmp_path: Path, postings: tuple[str, ...]) -> None:
    [warning] = _add(_ledger(tmp_path, STO + _entry("2026-06-01", "BTC", *COVER)), postings)
    assert "closed a short of it" not in warning


@pytest.mark.parametrize(
    ("others", "postings", "first"),
    [
        (_sold("CALL160", date="2026-04-01"), _as(COVER, STRIKE), "PUT150 {150.00 USD, 2026-05-01}"),
        (_sold("PUT150", date="2026-04-01"), _as(COVER, BROKER, DATED), "PUT150 {150.00 USD, 2026-05-01}"),
        (_sold("PUT150", date="2026-04-01"), _as(COVER, BROKER), "PUT150 {150.00 USD, 2026-04-01}"),
    ],
    ids=["the nearest name", "the date it names", "the oldest"],
)
def test_the_likeliest_short_is_named_first(tmp_path: Path, others: str, postings: tuple[str, ...], first: str) -> None:
    with pytest.raises(protocol.LedgerError) as refused:
        _add(_ledger(tmp_path, others + STO), postings)
    assert f"To close the first of them, write 'Assets:RH 1 {first}" in refused.value.details[1]


def test_only_a_few_of_many_shorts_are_named(tmp_path: Path) -> None:
    others = "".join(
        _sold(f"PUT{strike}", date=f"2026-05-0{n}") for n, strike in enumerate((150, 145, 140, 135, 130), 1)
    )
    with pytest.raises(protocol.LedgerError) as refused:
        _add(_ledger(tmp_path, others), _as(COVER, STRIKE))
    assert refused.value.details[1].startswith("Assets:RH is short 1 PUT150 {150.00 USD, 2026-05-01}, 1 PUT")
    assert " and 2 more. To close the first of them, write 'Assets:RH 1 PUT150 " in refused.value.details[1]


@pytest.mark.parametrize(
    "name", [name for name, case in REFUSED.items() if "write" in case[2] or "is short" in case[2]]
)
def test_the_leg_it_names_closes_the_short(tmp_path: Path, name: str) -> None:
    content, postings, _ = REFUSED[name]
    ledger = _ledger(tmp_path, content)
    said = " ".join(_refusal(ledger, _row("New", postings)).details)
    [leg] = shlex.split(re.findall(r"To close that, write ('[^']+')", said)[0])
    wrong = re.findall(r'(\S+) is not short in (\S+) on .*? so "(\S+) ', said)[0]
    start = f"{wrong[0]} {wrong[2]} {wrong[1]} "

    fixed = tuple(leg if posting.startswith(start) else posting for posting in postings)

    assert _add(ledger, fixed) == []
    assert not {"PUT150", "CALL160"}.intersection(re.findall(r"-1 (\S+?)(?:,|$)", _lots(ledger).get("RH", "")))


@pytest.mark.parametrize("name", REFUSED)
def test_the_opening_it_asks_for_makes_a_refused_entry_right(tmp_path: Path, name: str) -> None:
    """Where the short was never recorded, or the entry closes a second one."""
    content, postings, _ = REFUSED[name]
    ledger = _ledger(tmp_path, content)
    said = " ".join(_refusal(ledger, _row("New", postings)).details)
    opening = re.findall(r"record first the sale that opened it, on (\S+?)(?: or before)?: ('[^']+') and", said)
    if not opening:
        assert "give the units up" in said
        return
    day, leg = opening[0]

    assert _add(ledger, (shlex.split(leg)[0], "Assets:Cash"), day) == []
    assert _add(ledger, postings) == []


def test_the_opening_a_warning_asks_for_closes_the_long_lot(tmp_path: Path) -> None:
    """A file that lists the newest trade first, entered row by row."""
    ledger = _ledger(tmp_path, "")
    [warning] = _add(ledger, COVER)
    leg = re.findall(r"record the sale that opened it too, on an earlier day .*?: ('[^']+')", warning)[0]
    assert _lots(ledger) == {"RH": "1 PUT150"}

    assert _add(ledger, (shlex.split(leg)[0], "Assets:Cash"), OPENED) == []

    assert _lots(ledger) == {}


SEND = {"cover": COVER, "expiry": EXPIRY, "expiry with no price": NO_PRICE, "assignment": ASSIGNED}


@pytest.mark.parametrize("partial", [False, True], ids=["whole", "partial"])
@pytest.mark.parametrize("newest_first", [False, True], ids=["oldest first", "newest first"])
@pytest.mark.parametrize("date", [OPENED, DAY], ids=["same day", "later"])
@pytest.mark.parametrize("postings", SEND.values(), ids=SEND)
def test_a_row_closes_the_short_that_another_row_opens(
    tmp_path: Path, postings: tuple[str, ...], date: str, newest_first: bool, partial: bool
) -> None:
    ledger = _ledger(tmp_path, "")
    rows = [
        _row("STO", ("Assets:Cash 150.00 USD", "Assets:RH -1 PUT150 {150.00 USD}"), OPENED),
        _row("X", postings, date),
    ]

    done = _batch(ledger, *(rows[::-1] if newest_first else rows), partial=partial)

    assert (done["written"], done["warnings"]) == (2, [])
    assert "PUT150" not in _lots(ledger).get("RH", "")


OPENING = _row("STO", ("Assets:Cash 150.00 USD", "Assets:RH -1 PUT150 {150.00 USD}"), OPENED)
TYPO = {**OPENING, "postings": [{"account": "Assets:Csh", "amount": "150.00 USD"}, OPENING["postings"][1]]}


@pytest.mark.parametrize("newest_first", [False, True], ids=["oldest first", "newest first"])
def test_partial_leaves_out_the_wrong_row_alone(tmp_path: Path, newest_first: bool) -> None:
    ledger = _ledger(tmp_path, "")
    rows = [OPENING, _row("BTC", _as(COVER, STRIKE)), _row("Lunch", ("Assets:Cash -4.00 USD", "Expenses:Fees"))]
    order = [2, 1, 0] if newest_first else [0, 1, 2]
    sent = [rows[at] for at in order]

    whole = _refusal(ledger, *sent)
    refused = _refusal(ledger, *sent, partial=True)

    assert str(whole) == f"{TITLE} Pass --partial to append the 2 valid rows."
    assert whole.result["rejected_rows"] == refused.result["rejected_rows"] == [1]
    assert "Row 2: Proposed append (not written): Assets:RH is not short in PUT155" in refused.details[0]
    assert _lots(ledger) == {"RH": "-1 PUT150"}


@pytest.mark.parametrize(
    ("name", "date", "newest_first"),
    [
        (name, date, newest_first)
        for name in SEND
        for date in (OPENED, DAY)
        for newest_first in (False, True)
        # Listed before a sale of its day, an expiry with no price says what a purchase says, so the rows stay in place.
        if (name, date, newest_first) != ("expiry with no price", OPENED, True)
    ],
)
def test_a_cover_waits_for_the_opening_that_is_refused(
    tmp_path: Path, name: str, date: str, newest_first: bool
) -> None:
    """Written alone it would add a long lot, and book its gain."""
    ledger = _ledger(tmp_path, "")
    before = ledger.read_text()
    rows = [TYPO, _row("X", SEND[name], date)]
    typo, cover = (2, 1) if newest_first else (1, 2)

    refused = _refusal(ledger, *(rows[::-1] if newest_first else rows), partial=True)

    assert refused.details[-1] == (
        f"Row {cover} may take another lot without row {typo}, so it is left out too. "
        f"Correct row {typo}, and send both again."
    )
    assert ledger.read_text() == before


@pytest.mark.parametrize(
    "opening",
    [
        TYPO,
        _row("STO", ("Assets:Cash 150.00 USD", "Assets:RHH -1 PUT150 {150.00 USD}"), OPENED),
        _row("STO", ("Assets:Cash 150.00 USD", "Assets:RH -1 PUT150 {150.00 , USD}"), OPENED),
    ],
    ids=["another account", "its own account", "unreadable"],
)
def test_a_cover_refused_beside_its_opening_is_told_to_wait(tmp_path: Path, opening: dict[str, Any]) -> None:
    """Its cost is that of the 155 as well, which would be the wrong one to close."""
    ledger = _ledger(tmp_path, _sold("PUT155"))

    refused = _refusal(ledger, opening, _row("BTC", COVER), partial=True)

    assert refused.details[-1] == (
        "Row 2 may fail only because of row 1. Correct row 1, and change row 2 only if it still fails then."
    )
    assert "PUT155" not in " ".join(refused.details)


def test_a_cover_does_not_wait_for_an_opening_it_does_not_need(tmp_path: Path) -> None:
    """The next one of its day, or one at another premium."""
    refused = _refusal(_ledger(tmp_path, ""), OPENING, _row("BTC", COVER, OPENED), TYPO, partial=True)
    assert refused.result["written_rows"] == [0, 1]

    cheaper = {**TYPO, "postings": [TYPO["postings"][0], {"account": "Assets:RH", "amount": "-1 PUT150 {145.00 USD}"}]}
    refused = _refusal(_ledger(tmp_path, STO), cheaper, _row("BTC", COVER), partial=True)
    assert refused.result["written_rows"] == [1]


def test_shares_bought_again_do_not_wait_for_their_sale(tmp_path: Path) -> None:
    """They close no short: ten were held."""
    buy = _row("Buy", ("Assets:Cash -900.00 USD", "Assets:RH 10 HOOL {90.00 USD}"), OPENED)
    sell = _row("Sell", ("Assets:Csh 950.00 USD", "Assets:RH -10 HOOL {90.00 USD} @ 95.00 USD", GAINS), OPENED)

    refused = _refusal(_ledger(tmp_path, ""), buy, sell, {**buy, "narration": "Again"}, partial=True)

    assert refused.result["written_rows"] == [0, 2]


def test_a_contract_bought_again_the_day_its_short_was_covered(tmp_path: Path) -> None:
    bought = ("Assets:Cash -150.00 USD", "Assets:RH 1 PUT150 {150.00 USD}")

    assert _batch(_ledger(tmp_path, STO), _row("BTC", COVER), _row("BTO", bought))["warnings"] == []


def test_a_cover_tried_without_the_row_that_opens_its_short(tmp_path: Path) -> None:
    """The order of the two splits is built from a few rows of the day at a time."""
    ledger = _ledger(tmp_path, _sold("PUT155"))
    opened = _row("STO", ("Assets:Cash", "Assets:RH -1 PUT150 {150.00 USD}", "Assets:RH 10 HOOL {90.00 USD}"), DAY)
    split = _row("Split", ("Assets:RH -10 HOOL {}", "Assets:RH 20 HOOL {45.00 USD}"))
    again = _row("Split again", ("Assets:RH -20 HOOL {}", "Assets:RH 40 HOOL {22.50 USD}"))

    assert _batch(ledger, _row("BTC", COVER), again, opened, split)["warnings"] == []

    assert _lots(ledger) == {"RH": "-1 PUT155, 40 HOOL"}


def test_a_short_opened_further_down_that_day(tmp_path: Path) -> None:
    """Beancount orders a day by the lines of its files, so the sale would close the lot that the cover opens. The
    short is not missing, and what is said is where the cover belongs (w1/796)."""
    (tmp_path / "opened.bean").write_text("\n" * 200 + _sold(date=DAY))
    ledger = tmp_path / "main.bean"
    ledger.write_text(OPENS + 'include "opened.bean"\n')

    refused = _refusal(ledger, _row("BTC", COVER))
    assert str(refused).startswith("A posting would close a short before the sale that opens it")
    assert "is not short in" not in " ".join(refused.details)

    [warned] = _add(ledger, NO_PRICE)
    assert "books ahead of that day's sale" in warned
    assert "is not short in" not in warned
    assert _lots(ledger) == {}


@pytest.mark.parametrize(("date", "says"), [(OPENED, False), ("2026-07-01", True)], ids=["before", "after"])
def test_an_entry_that_does_not_book_may_have_opened_the_short(tmp_path: Path, date: str, says: bool) -> None:
    unread = _entry(date, "STO", "Assets:Cash", "Assets:RH -1 PUT150 {150.00 USD}", "Expenses:Fees")
    ledger = _ledger(tmp_path, unread)
    row = {"date": DAY, "narration": "BTC", "postings": list(COVER)}

    warnings = adding.answer(ledger, "transaction", row, allow_errors=True)["warnings"]

    assert any("is not short in PUT150" in warning for warning in warnings) == says


@pytest.mark.parametrize(
    "new", [("Assets:RH -1 PUT145 {180.00 USD}", "Assets:Cash 30.00 USD"), ("Assets:RH -1 PUT145 {150.00 USD}",)]
)
def test_a_roll_of_another_strike_for_its_net_credit(tmp_path: Path, new: tuple[str, ...]) -> None:
    """The leg it opens has no short to stand for, so both are refused."""
    refused = _refusal(_ledger(tmp_path, STO), _row("Roll", ("Assets:RH 1 PUT155 {150.00 USD, 2026-05-01}", *new)))

    assert str(refused) == unopened_shorts.BOTH
    assert "To close that, write 'Assets:RH 1 PUT150 " in " ".join(refused.details)


def test_a_wrong_cover_costs_one_load_more(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """No other order of the rows can make it right, so none is tried."""
    loads, load = [], commit.validate_append

    def counted(*args: Any, **options: Any) -> list[str]:
        loads.append(1)
        return load(*args, **options)

    monkeypatch.setattr(commit, "validate_append", counted)
    day = []
    for strike in range(100, 106):
        opened = _as(("Assets:Cash 150.00 USD", "Assets:RH -1 PUT150 {150.00 USD}"), ("PUT150", f"PUT{strike}"))
        day += [_row("BTC", _as(COVER, ("PUT150", f"PUT{strike}"))), _row("STO", opened)]
    _batch(_ledger(tmp_path, ""), *day)
    right = len(loads)
    loads.clear()

    _refusal(_ledger(tmp_path, STO), *day, _row("BTC", _as(COVER, STRIKE)))

    assert len(loads) <= right + 1


@pytest.mark.parametrize(
    ("opens", "content", "postings"),
    [
        (OPENS.replace("open Assets:RH", 'open Assets:RH PUT150,PUT155,USD "NONE"'), STO, _as(COVER, STRIKE)),
        (OPENS, STO, ("Assets:RH 1 PUT155 {150.00 USD} @ 40.00 USD", "Equity:Opening")),
    ],
    ids=["NONE booking", "from equity"],
)
def test_no_lot_is_asked_for_where_none_is_kept(
    tmp_path: Path, opens: str, content: str, postings: tuple[str, ...]
) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(opens + content)

    assert _add(ledger, postings) == []


def test_other_ledgers(tmp_path: Path) -> None:
    """Renamed roots, an account named after each contract, the short in an included file, and a plugin's copies."""

    def refused(content: str, *postings: str) -> str:
        ledger = tmp_path / "main.bean"
        ledger.write_text(content)
        with pytest.raises(protocol.LedgerError) as error:
            _add(ledger, postings)
        assert str(error.value) == TITLE
        return " ".join(error.value.details)

    def german(text: str) -> str:
        return text.replace("Assets:", "Vermoegen:").replace("Income:", "Einnahmen:")

    names = 'option "name_assets" "Vermoegen"\noption "name_income" "Einnahmen"\n'
    wrong = _as(COVER, STRIKE)
    assert "Vermoegen:RH is short 1 PUT150" in refused(names + german(OPENS + STO), *map(german, wrong))

    own = OPENS + "2020-01-01 open Assets:RH:PUT150\n2020-01-01 open Assets:RH:PUT155\n"
    said = refused(own + STO.replace("Assets:RH", "Assets:RH:PUT150"), *_as(wrong, ("Assets:RH", "Assets:RH:PUT155")))
    assert "To close that, write 'Assets:RH:PUT150 1 PUT150 " in said

    (tmp_path / "opened.bean").write_text(STO)
    assert "Assets:RH is short 1 PUT150" in refused(OPENS + 'include "opened.bean"\n', *wrong)

    (tmp_path / "doubled.py").write_text(
        "from beancount.core.data import Transaction\n__plugins__ = ('doubled',)\n"
        "def doubled(entries, options):\n"
        "    return [e for entry in entries for e in [entry] * (2 if isinstance(entry, Transaction) else 1)], []\n"
    )
    plugin = 'option "insert_pythonpath" "TRUE"\nplugin "doubled"\n'
    assert refused(plugin + OPENS + STO, *wrong).count("is not short in PUT155") == 1


@pytest.mark.parametrize("copy", ["entry", "entry._replace(narration='Copy')"])
def test_what_a_plugin_copies_is_told_of_once(tmp_path: Path, copy: str) -> None:
    (tmp_path / "copies_covers.py").write_text(
        "from beancount.core.data import Transaction\n__plugins__ = ('copies',)\n"
        "def copies(entries, options):\n"
        f"    copied = [(entry, {copy}) if isinstance(entry, Transaction) else (entry,) for entry in entries]\n"
        "    return [entry for both in copied for entry in both], []\n"
    )
    ledger = tmp_path / "main.bean"
    ledger.write_text('option "insert_pythonpath" "TRUE"\nplugin "copies_covers"\n' + OPENS)

    [warning] = _add(ledger, COVER)

    assert "If it closes a short that is not recorded" in warning


def test_lots_with_no_date(tmp_path: Path) -> None:
    """Beancount gives a lot no date where it fills in the units."""
    blank = "Assets:{} PUT150 {{150.00 USD}}"
    short = _entry(OPENED, "STO", "Assets:Cash 150.00 USD", blank.format("IB"))
    ledger = _ledger(tmp_path, short + _sold(at="Other") + "2020-01-01 open Assets:Other\n")
    with pytest.raises(protocol.LedgerError) as refused:
        _add(ledger, COVER)
    assert (
        "Assets:IB is short 1 PUT150 {150.00 USD}; Assets:Other is short 1 PUT150 {150.00 USD, 2026-05-01}. To close "
        "the first of them, write 'Assets:IB 1 PUT150 {150.00 USD} @ 40.00 USD'."
    ) in refused.value.details[1]
    assert _add(ledger, _as(COVER, ("Assets:RH", "Assets:IB"))) == []

    filled_in = (PAID, "Assets:RH PUT155 {150.00 USD} @ 40.00 USD", f"{GAINS} -110.00 USD")
    with pytest.raises(protocol.LedgerError) as refused:
        _add(_ledger(tmp_path, STO), filled_in)
    assert "To close that, write 'Assets:RH 1 PUT150 " in refused.value.details[1]

    again = _as(filled_in, ("PUT155", "PUT150"))
    with pytest.raises(protocol.LedgerError) as refused:
        _add(_ledger(tmp_path, STO + _entry("2026-06-01", "BTC", *COVER)), again)
    assert "Leave this transaction out if it repeats that one" in refused.value.details[1]

    ledger = _ledger(tmp_path, _entry(OPENED, "BTO", "Assets:Cash -150.00 USD", blank.format("RH")))
    [warning] = _add(ledger, _as(COVER, ("{150.00", "{90.00")))
    assert "If it closes a short that is not recorded, record the sale that opened it too" in warning


@pytest.mark.parametrize("price", [" @ 40.00 USD", ""], ids=["priced", "no price"])
def test_an_assignment_and_a_put_bought_with_its_shares_say_the_same(tmp_path: Path, price: str) -> None:
    """So the wrong one is told of only where the ledger has a short at its cost, or its lot is dated before it."""
    assigned = _as(ASSIGNED, ("148.50 USD}", f"148.50 USD}}{price and ' @ 148.50 USD'}"))
    ledger = _ledger(tmp_path, "")
    assert _add(ledger, assigned) == []


def test_raw_text_is_judged_alike(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, STO)
    with pytest.raises(protocol.LedgerError) as refused:
        appending.answer(ledger, _entry(DAY, "EXP", *_as(EXPIRY, STRIKE)), dry_run=True)
    assert str(refused.value) == TITLE


def test_the_command(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, STO)
    before = ledger.read_text()

    def add(*postings: str) -> Any:
        legs = [part for posting in postings for part in ("-p", posting)]
        return _bea(tmp_path, "--json", "add", "transaction", "New", "--date", DAY, "--allow-errors", *legs)

    refused = add(*_as(EXPIRY, STRIKE))
    assert refused.returncode == 1
    error = json.loads(refused.stderr)["error"]
    assert (error["category"], error["message"], len(error["details"])) == ("validation", TITLE, 2)
    assert ledger.read_text() == before

    written = add(*_as(EXPIRY, STRIKE, ("{150.00", "{145.00")))
    assert written.returncode == 0
    [warning] = json.loads(written.stdout)["data"]["warnings"]
    assert warning.startswith("Assets:RH is not short in PUT155 on 2026-06-15, so the new transaction")


IMPORTER = """from pathlib import Path
from beancount.parser import parser

class Reader:
    def identify(self, file):
        return str(file).endswith(".trade")
    def account(self, file):
        return "Assets:RH"
    def extract(self, file, existing=None):
        entries, errors, _ = parser.parse_string(Path(str(file)).read_text())
        assert not errors, errors
        return entries

CONFIG = [Reader()]
"""


@pytest.mark.parametrize("beside", [False, True], ids=["alone", "beside a row that does not balance"])
def test_an_import_warns_and_does_not_refuse(tmp_path: Path, beside: bool) -> None:
    ledger = _ledger(tmp_path, STO)
    (tmp_path / "importer.py").write_text(IMPORTER)
    other = _entry(DAY, "Off", "Assets:RH 5.00 USD", "Expenses:Fees -4.00 USD") if beside else ""
    (tmp_path / "day.trade").write_text(
        _entry(DAY, "EXP", *_as(EXPIRY, STRIKE, (GAINS, f"{GAINS} -150.00 USD"))) + other
    )
    args = ["--file", str(ledger), "--json", "--no-input", "import", str(tmp_path / "day.trade")]

    result = CliRunner().invoke(
        app, [*args, "--config", str(tmp_path / "importer.py"), *([] if beside else ["--apply"])]
    )

    assert result.exit_code == 0, result.output
    data = json.loads(result.stdout)["data"]
    assert [row["status"] for row in data["rows"]] == ["new", "invalid"][: 1 + beside]
    if beside:
        assert "not short" not in json.dumps(data["rows"])
    else:
        assert "Assets:RH is not short in PUT155" in json.dumps(data["validation_warnings"])
        assert '"EXP"' in ledger.read_text()


@pytest.mark.parametrize(
    ("names", "option"),
    [
        (
            "AAPL_PUT_20260620_00150000 AAPL260620P00150000 AAPL20JUN26C150 AAPL-20260620-P150 KO_0620_C60 "
            "SPY-20260620-C-150 AAPL_P150 AAPL_P150_0620 AAPL_150P_0620 AAPL_0620_150P BTC-26JUN26-60000-C C160",
            True,
        ),
        (
            "AAPL T7203 HK0700 BOND30 BRK.B US91324P1021 US912828P104 T912828P46 FUND-C2 COMPUTE1 VTSAX BTC C98 C52 "
            "C38U C38U.SI SGX.C52 PSA-P25 P31076105 TARGET2040C",
            False,
        ),
    ],
)
def test_the_names_of_options(names: str, option: bool) -> None:
    assert [name for name in names.split() if unopened_shorts._is_option(name) != option] == []


SKILL = Path(__file__).resolve().parents[2] / "skills" / "beancount-options"


def _printed(path: Path) -> list[str]:
    blocks = "\n".join(re.findall(r"^```[^\n]*\n(.*?)^```$", path.read_text(), re.S | re.M))
    return re.findall(r'^\d{4}-\d{2}-\d{2} \* "[^\n]*\n(?:  [^\n]+\n)+', blocks, re.M)


def _opening_of(entry: str) -> str:
    """What was open before a printed entry that closes options: each the other way round, and shares it gives up."""
    if not re.match(r"BTC|STC|EXP|ASSN|EXER|Close", title := entry.split('"')[1]):
        return ""
    legs = re.findall(r"  (\S+:(?:Options|Stock)) +(-?)(\d+) (\S+) (\{[^}]*\})", entry)
    opened = [
        f"{account} {'' if minus else '-'}{units} {commodity} {cost if cost != '{}' else '{120.00 USD}'}"
        for account, minus, units, commodity, cost in legs
        if account.endswith("Options") or (minus and "short" not in title)
    ]
    return _entry("2026-03-01", "Before", *opened, legs[0][0].replace("Options", "Cash"))


def test_every_printed_entry_of_the_options_skill_is_written_with_no_word(tmp_path: Path) -> None:
    judged = 0
    for path in [SKILL / "SKILL.md", *sorted((SKILL / "references").glob("*.md"))]:
        for entry in (entry for entry in _printed(path) if re.search(r"  \d\S* \S+ \{", entry)):
            before = _opening_of(entry)
            accounts = sorted(set(re.findall(r"(?:Assets|Income|Expenses):[\w:-]+", before + entry)))
            ledger = tmp_path / "main.bean"
            ledger.write_text("".join(f"2020-01-01 open {account}\n" for account in accounts) + before)

            said = commit.validate_append(ledger, [entry])

            assert not [line for line in said if "is not short in" in line], entry
            judged += 1
    assert judged > 25
