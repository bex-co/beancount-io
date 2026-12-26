"""A transaction that gives up units it brings in (w1/762, w1/769).

A statement prints a vest as one line: 100 shares released, 37 of them
withheld for tax. The first one books as one transaction where it names the
cost, the account having held none; typed at a price alone it left a short
with no cost beside the whole lot, and an ESPP's gain in no account. From the
second one on it was refused with no word on why, or with the form that sells
shares of the older vest, which books a gain nobody made. Each is told the two
transactions that book it, and every one printed here is followed: the lots
and the gain are what the statement says.
"""

from __future__ import annotations

import datetime
import itertools
import json
import os
import random
import re
import shlex
import subprocess
import sys
from collections import defaultdict
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from bea_engine import protocol
from bea_engine.ledger import adding, appending
from cli.main import app

ROOT = Path(__file__).resolve().parents[1]
DAY = "2024-05-15"
OLDER = ("63", "150.00", "2024-02-15", None)
OPENS = """option "operating_currency" "USD"
option "booking_method" "{method}"
2024-01-01 open Assets:Broker ACME, VTI
2024-01-01 open Assets:Cash USD
2024-01-01 open Assets:Purchases USD
2024-01-01 open Income:Vests USD
2024-01-01 open Income:Gains USD
2024-01-01 open Expenses:Taxes
2024-01-01 open Expenses:State
2024-01-01 open Expenses:Fees USD
"""
HELD = '\n2024-02-15 * "Vest"\n  Assets:Broker  63 ACME {150.00 USD}\n  Income:Vests\n'

VEST = ["Assets:Broker 100 ACME {160.00 USD}", "Income:Vests -16000.00 USD"]
TAX = "Expenses:Taxes 5920.00 USD"
#: What the second transaction gives up, named as the first one's.
OWN = "Assets:Broker -37 ACME {160.00 USD, 2024-05-15} @ 160.00 USD"
ESPP = ["Assets:Broker 100 ACME {158.20 USD}", "Assets:Purchases -13600.00 USD", "Income:Vests -2220.00 USD"]
ESPP_OWN = "Assets:Broker -37 ACME {158.20 USD, 2024-05-15} @ 160.00 USD"
CASH = "Assets:Cash 5920.00 USD"

BECAUSE = "Beancount takes what a transaction gives up only from lots held before it"
CERTAIN = f"The 37 ACME are from the 100 ACME this transaction brings in, and {BECAUSE}. So record two, in this order:"
EITHER = f"If the 37 ACME are from the 100 ACME this transaction brings in, record two, in this order, since {BECAUSE}:"
#: The form for an older lot, only ever named so beside the two transactions.
OLDER_SALE = "For a sale of ACME held before this transaction, "
HELD_SALE = "For a sale of shares held at cost, "
MATCHING = ["STRICT", "FIFO", "LIFO", "HIFO"]


def _ledger(tmp_path: Path, method: str = "STRICT", held: str = HELD) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(OPENS.format(method=method) + held)
    return ledger


def _answered(call: Any) -> tuple[list[str], list[str]]:
    """What a write is refused with, a line each, and what one that wrote warns of."""
    try:
        return [], list(call()["warnings"])
    except protocol.EngineError as refused:
        return [str(refused), *refused.details], []


def _add(ledger: Path, *postings: str, date: str = DAY, **header: Any) -> tuple[list[str], list[str]]:
    request = {"date": date, "narration": "Vest", "postings": list(postings), **header}
    return _answered(lambda: adding.answer(ledger, "transaction", request))


def _bulk(ledger: Path, rows: list[dict[str, Any]], *, partial: bool = False) -> tuple[list[str], list[str]]:
    return _answered(lambda: adding.answer(ledger, "transactions", {"rows": rows, "partial": partial}))


def _commands(lines: list[str]) -> list[list[str]]:
    """The words of each `bea add transaction` printed on a line of its own, after `transaction`."""
    commands = [shlex.split(line) for line in lines if line.startswith("bea ")]
    return [words[words.index("transaction") + 1 :] for words in commands]


def _postings(command: list[str]) -> list[str]:
    return [command[at + 1] for at, word in enumerate(command) if word == "-p"]


def _follow(ledger: Path, lines: list[str]) -> None:
    """Record what the commands in `lines` say, in their order."""
    for command in _commands(lines):
        date = command[command.index("--date") + 1]
        assert _add(ledger, *_postings(command), date=date) == ([], [])


def _lots(ledger: Path) -> list[tuple[str, str | None, str | None, str | None]]:
    """What Assets:Broker holds, oldest first: units, cost, date and label; and the ledger has no error."""
    from beancount import loader
    from beancount.core.data import Transaction
    from beancount.core.inventory import Inventory

    entries, errors, _ = loader.load_file(str(ledger))
    assert not errors, errors
    held = Inventory()
    for entry in entries:
        for posting in entry.postings if isinstance(entry, Transaction) else []:
            if posting.account == "Assets:Broker":
                held.add_position(posting)
    lots = sorted(held, key=lambda lot: (lot.cost is None, lot.cost and lot.cost.date, lot.cost and lot.cost.number))
    return [
        (str(lot.units.number), str(lot.cost.number), str(lot.cost.date), lot.cost.label)
        if lot.cost
        else (str(lot.units.number), None, None, None)
        for lot in lots
    ]


def _taken_in(ledger: Path, account: str) -> Decimal:
    """What an account has in USD."""
    from beancount import loader
    from beancount.core.data import Transaction

    return sum(
        (
            posting.units.number
            for entry in loader.load_file(str(ledger))[0]
            for posting in (entry.postings if isinstance(entry, Transaction) else [])
            if posting.account == account and posting.units.currency == "USD"
        ),
        Decimal(0),
    )


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=tmp_path,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _args(*postings: str) -> list[str]:
    return ["add", "transaction", "Vest", "--date", DAY, *(word for leg in postings for word in ("-p", leg))]


@pytest.mark.parametrize(
    "withheld", ["{160.00 USD} ", "{160.00 USD, 2024-05-15} ", ""], ids=["costed", "dated", "bare"]
)
def test_the_second_vest_is_told_the_two_transactions_that_book_it(tmp_path: Path, withheld: str) -> None:
    ledger = _ledger(tmp_path)
    typed = _args(*VEST, f"Assets:Broker -37 ACME {withheld}@ 160.00 USD", TAX)

    refused = _bea(tmp_path, *typed)
    assert refused.returncode == (1 if withheld else 2), refused.stderr
    lines = [line.strip() for line in refused.stderr.splitlines()]
    assert CERTAIN in refused.stderr
    assert "{}" not in refused.stderr and "Gains" not in refused.stderr
    commands = [line for line in lines if line.startswith("bea ")]
    assert commands == [
        f"bea {shlex.join(_args(*VEST))}",
        f"bea {shlex.join(_args(OWN, TAX))}",
    ]
    assert ledger.read_text() == OPENS.format(method="STRICT") + HELD

    # `--json` gives each command as one detail, with nothing else in it.
    told = json.loads(_bea(tmp_path, "--json", *typed).stderr)["error"]
    assert [detail for detail in told["details"] if detail.startswith("bea ")] == commands

    for command in commands:
        written = _bea(tmp_path, *shlex.split(command)[1:])
        assert written.returncode == 0, written.stderr
    assert _lots(ledger) == [OLDER, ("63", "160.00", DAY, None)]
    report = json.loads(_bea(tmp_path, "--json", "report", "capital-gains", "-t", "2024-05").stdout)["data"]
    assert [row["gain"] for row in report["rows"]] == [{"number": "0.00", "currency": "USD"}]
    assert [row["acquired"] for row in report["rows"]] == [DAY]


MINE = [OLDER, ("63", "160.00", DAY, None)]
MINE_ESPP = [OLDER, ("63", "158.20", DAY, None)]
#: One that comes in two lots.
TWO_LOTS = [
    "Assets:Broker 60 ACME {160.00 USD}",
    'Assets:Broker 40 ACME {161.00 USD, "B"}',
    "Income:Vests -16040.00 USD",
]
#: The other postings of each vest, purchase or exercise as a statement gives it; the two transactions; the lots left;
#: the gain; and whether the units can only be its own.
SHAPES: dict[str, tuple[list[str], list[str], list[str], list[Any], str, bool]] = {
    "no price": ([*VEST, "Assets:Broker -37 ACME", TAX], VEST, [OWN, TAX], MINE, "0", True),
    "tax left open": (
        [*VEST, "Assets:Broker -37 ACME @ 160.00 USD", "Expenses:Taxes"],
        VEST,
        [OWN, "Expenses:Taxes"],
        MINE,
        "0",
        True,
    ),
    "no price, tax left open": (
        [*VEST, "Assets:Broker -37 ACME", "Expenses:Taxes"],
        VEST,
        [OWN, "Expenses:Taxes"],
        MINE,
        "0",
        True,
    ),
    "cost and no price": (
        [*VEST, "Assets:Broker -37 ACME {160.00 USD}", "Expenses:Taxes"],
        VEST,
        [OWN.partition(" @")[0], "Expenses:Taxes"],
        MINE,
        "0",
        True,
    ),
    "income left open": (
        [VEST[0], "Income:Vests", "Assets:Broker -37 ACME @ 160.00 USD", TAX],
        [VEST[0], "Income:Vests"],
        [OWN, TAX],
        MINE,
        "0",
        True,
    ),
    "{}, unbalanced": ([*VEST, "Assets:Broker -37 ACME {} @ 160.00 USD", TAX], VEST, [OWN, TAX], MINE, "0", True),
    "date alone": ([*VEST, f"Assets:Broker -37 ACME {{{DAY}}} @ 160.00 USD", TAX], VEST, [OWN, TAX], MINE, "0", True),
    "total price": (
        [*VEST, "Assets:Broker -37 ACME @@ 5920.00 USD", TAX],
        VEST,
        [OWN.replace("@ 160.00", "@@ 5920.00"), TAX],
        MINE,
        "0",
        True,
    ),
    "total cost": (
        ["Assets:Broker 100 ACME {{16000.00 USD}}", VEST[1], "Assets:Broker -37 ACME {160.00 USD} @ 160.00 USD", TAX],
        ["Assets:Broker 100 ACME {{16000.00 USD}}", VEST[1]],
        [OWN, TAX],
        MINE,
        "0",
        True,
    ),
    "total cost that does not divide": (
        [
            "Assets:Broker 30 ACME {{1000.00 USD}}",
            "Income:Vests -1000.00 USD",
            "Assets:Broker -7 ACME @@ 233.33 USD",
            "Expenses:Taxes 233.33 USD",
        ],
        ["Assets:Broker 30 ACME {{1000.00 USD}}", "Income:Vests -1000.00 USD"],
        [f"Assets:Broker -7 ACME {{{DAY}}} @@ 233.33 USD", "Expenses:Taxes 233.33 USD"],
        [OLDER, ("23", "33.33333333333333333333333333", DAY, None)],
        "0",
        True,
    ),
    "all sold": (
        [*VEST, "Assets:Broker -100 ACME {} @ 160.00 USD", "Assets:Cash 16000.00 USD"],
        VEST,
        [OWN.replace("-37", "-100"), "Assets:Cash 16000.00 USD"],
        [OLDER],
        "0",
        True,
    ),
    "federal and state": (
        [
            *VEST,
            "Assets:Broker -30 ACME @ 160.00 USD",
            "Expenses:Taxes 4800.00 USD",
            "Assets:Broker -7 ACME @ 160.00 USD",
            "Expenses:State 1120.00 USD",
        ],
        VEST,
        [
            OWN.replace("-37", "-30"),
            "Expenses:Taxes 4800.00 USD",
            OWN.replace("-37", "-7"),
            "Expenses:State 1120.00 USD",
        ],
        MINE,
        "0",
        True,
    ),
    "labeled": (
        ['Assets:Broker 100 ACME {160.00 USD, "RSU 7"}', VEST[1], 'Assets:Broker -37 ACME {"RSU 7"} @ 160.00 USD', TAX],
        ['Assets:Broker 100 ACME {160.00 USD, "RSU 7"}', VEST[1]],
        [OWN.replace("}", ', "RSU 7"}'), TAX],
        [OLDER, ("63", "160.00", DAY, "RSU 7")],
        "0",
        True,
    ),
    "vested the day before": (
        ["Assets:Broker 100 ACME {160.00 USD, 2024-05-14}", VEST[1], "Assets:Broker -37 ACME @ 160.00 USD", TAX],
        ["Assets:Broker 100 ACME {160.00 USD, 2024-05-14}", VEST[1]],
        [OWN.replace(DAY, "2024-05-14"), TAX],
        [OLDER, ("63", "160.00", "2024-05-14", None)],
        "0",
        True,
    ),
    "refund of a cent's worth": (
        [*VEST, "Assets:Broker -37 ACME @ 160.00 USD", "Expenses:Taxes 5919.87 USD", "Assets:Cash 0.13 USD"],
        VEST,
        [OWN, "Expenses:Taxes 5919.87 USD", "Assets:Cash 0.13 USD"],
        MINE,
        "0",
        True,
    ),
    "tax out of the income": (
        [VEST[0], "Income:Vests -10080.00 USD", "Assets:Broker -37 ACME {160.00 USD} @ 160.00 USD"],
        VEST,
        ["Income:Vests 5920.00 USD", OWN],
        MINE,
        "0",
        True,
    ),
    "option exercised, cash netted": (
        [
            VEST[0],
            "Income:Vests -11000.00 USD",
            "Assets:Broker -37 ACME @ 160.00 USD",
            "Assets:Cash 920.00 USD",
        ],
        [VEST[0], "Income:Vests -11000.00 USD", "Assets:Cash -5000.00 USD"],
        [OWN, "Assets:Cash 5920.00 USD"],
        MINE,
        "0",
        True,
    ),
    "discount, cost typed": (
        [*ESPP, "Assets:Broker -37 ACME {158.20 USD} @ 160.00 USD", CASH, "Income:Gains"],
        ESPP,
        [ESPP_OWN, CASH, "Income:Gains"],
        MINE_ESPP,
        "66.60",
        True,
    ),
    "discount, cost typed, gain forgotten": (
        [*ESPP, "Assets:Broker -37 ACME {158.20 USD} @ 160.00 USD", CASH],
        ESPP,
        [ESPP_OWN, CASH, "Income:Gains"],
        MINE_ESPP,
        "66.60",
        True,
    ),
    "discount, its gain stated": (
        [*ESPP, "Assets:Broker -37 ACME @ 160.00 USD", CASH, "Income:Gains -66.60 USD"],
        ESPP,
        [ESPP_OWN, CASH, "Income:Gains -66.60 USD"],
        MINE_ESPP,
        "66.60",
        True,
    ),
    "discount": (
        [*ESPP, "Assets:Broker -37 ACME @ 160.00 USD", CASH],
        ESPP,
        [ESPP_OWN, CASH, "Income:Gains"],
        MINE_ESPP,
        "66.60",
        False,
    ),
    "discount, cash left open": (
        [*ESPP, "Assets:Broker -37 ACME @ 160.00 USD", "Assets:Cash"],
        ESPP,
        [ESPP_OWN, CASH, "Income:Gains"],
        MINE_ESPP,
        "66.60",
        False,
    ),
    "discount, fee": (
        [*ESPP, "Assets:Broker -37 ACME @ 160.00 USD", "Assets:Cash 5915.05 USD", "Expenses:Fees 4.95 USD"],
        ESPP,
        [ESPP_OWN, "Assets:Cash 5915.05 USD", "Expenses:Fees 4.95 USD", "Income:Gains"],
        MINE_ESPP,
        "66.60",
        False,
    ),
    "gains leg beside a vest": (
        [*VEST, "Assets:Broker -37 ACME @ 160.00 USD", TAX, "Income:Gains"],
        VEST,
        [OWN, TAX],
        MINE,
        "0",
        False,
    ),
    "bought and sold for cash, netted": (
        [VEST[0], "Assets:Cash -10080.00 USD", "Assets:Broker -37 ACME @ 160.00 USD"],
        [VEST[0], "Assets:Cash -16000.00 USD"],
        ["Assets:Cash 5920.00 USD", OWN],
        MINE,
        "0",
        False,
    ),
    "price in another currency": (
        [*VEST, "Assets:Broker -37 ACME @ 147.20 EUR", "Expenses:Taxes 5446.40 EUR"],
        VEST,
        [OWN, TAX],
        MINE,
        "0",
        False,
    ),
    "sold with an older lot named": (
        [
            *VEST,
            "Assets:Broker -37 ACME {160.00 USD} @ 160.00 USD",
            "Assets:Broker -10 ACME {150.00 USD} @ 160.00 USD",
            "Assets:Cash 7520.00 USD",
            "Income:Gains",
        ],
        VEST,
        [OWN, "Assets:Broker -10 ACME {150.00 USD} @ 160.00 USD", "Assets:Cash 7520.00 USD", "Income:Gains"],
        [("53", "150.00", "2024-02-15", None), ("63", "160.00", DAY, None)],
        "100.00",
        True,
    ),
    "no price, went for more": (
        [*VEST, "Assets:Broker -37 ACME", "Expenses:Taxes 5957.00 USD"],
        VEST,
        [OWN.replace("@ 160", "@ 161"), "Expenses:Taxes 5957.00 USD", "Income:Gains"],
        MINE,
        "37.00",
        False,
    ),
    "a fee paid beside it": (
        [*VEST, "Assets:Broker -37 ACME @ 160.00 USD", TAX, "Expenses:Fees 10.00 USD", "Assets:Cash -10.00 USD"],
        VEST,
        [OWN, TAX, "Expenses:Fees 10.00 USD", "Assets:Cash -10.00 USD"],
        MINE,
        "0",
        True,
    ),
    "bought and sold for cash, netted, with a fee": (
        [
            VEST[0],
            "Assets:Cash -10084.95 USD",
            "Assets:Broker -37 ACME @ 160.00 USD",
            "Expenses:Fees 4.95 USD",
        ],
        [VEST[0], "Assets:Cash -16000.00 USD"],
        ["Assets:Cash 5915.05 USD", OWN, "Expenses:Fees 4.95 USD"],
        MINE,
        "0",
        False,
    ),
    "discount, netted, its gain stated": (
        [ESPP[0], "Assets:Cash -9900.00 USD", "Assets:Broker -37 ACME @ 160.00 USD", "Income:Gains -66.60 USD"],
        [ESPP[0], "Assets:Cash -15820.00 USD"],
        [CASH, ESPP_OWN, "Income:Gains -66.60 USD"],
        MINE_ESPP,
        "66.60",
        True,
    ),
    "discount, netted, cash left open, its gain stated": (
        [ESPP[0], "Assets:Cash", "Assets:Broker -37 ACME @ 160.00 USD", "Income:Gains -66.60 USD"],
        [ESPP[0], "Assets:Cash"],
        ["Assets:Cash", ESPP_OWN, "Income:Gains -66.60 USD"],
        MINE_ESPP,
        "66.60",
        True,
    ),
    "sold at a loss, stated": (
        [*VEST, "Assets:Broker -37 ACME @ 158.00 USD", "Assets:Cash 5846.00 USD", "Income:Gains 74.00 USD"],
        VEST,
        [OWN.replace("@ 160", "@ 158"), "Assets:Cash 5846.00 USD", "Income:Gains 74.00 USD"],
        MINE,
        "-74.00",
        True,
    ),
    "for cash, no price": (
        [VEST[0], "Assets:Cash -16000.00 USD", "Assets:Broker -37 ACME", CASH],
        [VEST[0], "Assets:Cash -16000.00 USD"],
        [OWN, CASH],
        MINE,
        "0",
        False,
    ),
    "for cash, netted, no price": (
        [VEST[0], "Assets:Cash -10080.00 USD", "Assets:Broker -37 ACME"],
        [VEST[0], "Assets:Cash -16000.00 USD"],
        [CASH, OWN],
        MINE,
        "0",
        False,
    ),
    "no price, its gain stated": (
        [*VEST, "Assets:Broker -37 ACME", "Assets:Cash 5957.00 USD", "Income:Gains -37.00 USD"],
        VEST,
        [OWN.replace("@ 160", "@ 161"), "Assets:Cash 5957.00 USD", "Income:Gains -37.00 USD"],
        MINE,
        "37.00",
        True,
    ),
    "one posting bare, one costed": (
        [
            *VEST,
            "Assets:Broker -30 ACME @ 160.00 USD",
            "Expenses:Taxes 4800.00 USD",
            "Assets:Broker -7 ACME {160.00 USD} @ 160.00 USD",
            "Expenses:State 1120.00 USD",
        ],
        VEST,
        [
            OWN.replace("-37", "-30"),
            "Expenses:Taxes 4800.00 USD",
            OWN.replace("-37", "-7"),
            "Expenses:State 1120.00 USD",
        ],
        MINE,
        "0",
        True,
    ),
    "two lots brought in, sold at the cost of the second": (
        [
            *TWO_LOTS,
            "Assets:Broker -20 ACME @ 161.00 USD",
            "Expenses:Taxes 3220.00 USD",
        ],
        TWO_LOTS,
        [f'Assets:Broker -20 ACME {{161.00 USD, {DAY}, "B"}} @ 161.00 USD', "Expenses:Taxes 3220.00 USD"],
        [OLDER, ("60", "160.00", DAY, None), ("20", "161.00", DAY, "B")],
        "0",
        True,
    ),
    "a fee on the purchase, for cash": (
        [
            VEST[0],
            "Assets:Cash -16004.95 USD",
            "Expenses:Fees 4.95 USD",
            "Assets:Broker -37 ACME @ 160.00 USD",
            CASH,
        ],
        [VEST[0], "Assets:Cash -16004.95 USD", "Expenses:Fees 4.95 USD"],
        [OWN, CASH],
        MINE,
        "0",
        False,
    ),
    "beside a salary": (
        [VEST[0], "Income:Vests -20000.00 USD", "Assets:Broker -37 ACME @ 160.00 USD", "Assets:Cash 9920.00 USD"],
        [VEST[0], "Income:Vests -20000.00 USD", "Assets:Cash 4000.00 USD"],
        [OWN, CASH],
        MINE,
        "0",
        True,
    ),
    "tax out of the income, bare": (
        [VEST[0], "Income:Vests -10080.00 USD", "Assets:Broker -37 ACME @ 160.00 USD"],
        VEST,
        ["Income:Vests 5920.00 USD", OWN],
        MINE,
        "0",
        True,
    ),
    "no price, income left open": (
        [VEST[0], "Income:Vests", "Assets:Broker -37 ACME", TAX],
        [VEST[0], "Income:Vests"],
        [OWN, TAX],
        MINE,
        "0",
        True,
    ),
    "no price, tax back to the income": (
        [*VEST, "Assets:Broker -37 ACME", "Income:Vests 5920.00 USD"],
        VEST,
        [OWN, "Income:Vests 5920.00 USD"],
        MINE,
        "0",
        True,
    ),
    "two lots brought in": (
        [
            "Assets:Broker 60 ACME {160.00 USD}",
            'Assets:Broker 40 ACME {161.00 USD, "B"}',
            "Income:Vests",
            "Assets:Broker -80 ACME @ 160.00 USD",
            "Expenses:Taxes 12800.00 USD",
        ],
        ["Assets:Broker 60 ACME {160.00 USD}", 'Assets:Broker 40 ACME {161.00 USD, "B"}', "Income:Vests"],
        [
            f"Assets:Broker -60 ACME {{160.00 USD, {DAY}}} @ 160.00 USD",
            f'Assets:Broker -20 ACME {{161.00 USD, {DAY}, "B"}} @ 160.00 USD',
            "Expenses:Taxes 12800.00 USD",
            "Income:Gains",
        ],
        [OLDER, ("20", "161.00", DAY, "B")],
        "-20.00",
        False,
    ),
}


@pytest.mark.parametrize("method", MATCHING)
@pytest.mark.parametrize("shape", SHAPES)
def test_each_shape_is_given_two_transactions_that_book_its_own_units(tmp_path: Path, shape: str, method: str) -> None:
    postings, first, second, lots, gain, certain = SHAPES[shape]
    ledger = _ledger(tmp_path, method)
    before = ledger.read_text()

    lines, _ = _add(ledger, *postings)

    if shape == "no price, tax left open" or lines:
        assert ledger.read_text() == before
    assert [_postings(command) for command in _commands(lines)] == [first, second], lines
    text = " ".join(lines)
    assert HELD_SALE not in text
    assert ("So record two, in this order:" in text) == certain
    # What may be an older lot's sale is said to be one, after the day's own units.
    assert (OLDER_SALE in text) == (not certain)
    if not certain:
        assert text.index("If the ") < text.index("bea ") < text.index(OLDER_SALE)
    _follow(ledger, lines)
    assert _lots(ledger) == lots
    assert -_taken_in(ledger, "Income:Gains") == Decimal(gain)


def test_a_bare_posting_has_what_a_later_one_that_names_its_lot_leaves(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    bare = ["Assets:Broker -40 ACME @ 160.00 USD", "Expenses:Taxes 6400.00 USD"]
    named = ["Assets:Broker -60 ACME {160.00 USD} @ 160.00 USD", "Assets:Cash 9600.00 USD"]

    lines, _ = _add(ledger, *TWO_LOTS, *bare, *named)

    own = [f'Assets:Broker -40 ACME {{161.00 USD, {DAY}, "B"}} @ 160.00 USD', bare[1]]
    own += [f"Assets:Broker -60 ACME {{160.00 USD, {DAY}}} @ 160.00 USD", named[1], "Income:Gains"]
    assert [_postings(command) for command in _commands(lines)] == [TWO_LOTS, own]
    _follow(ledger, lines)
    assert _lots(ledger) == [OLDER]


def test_two_postings_that_give_units_up_are_told_once(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    postings = SHAPES["federal and state"][0]

    told = _bulk(ledger, [_row(*postings)])[0]

    assert " ".join(told).count("replace the row with two") == 1
    assert "postings.4: 'Assets:Broker -7 ACME @ 160.00 USD'" in told[2]
    assert told[2].endswith("The two transactions above cover it too.")


NONE_WRITES = {
    "costed": [*VEST, "Assets:Broker -37 ACME {160.00 USD} @ 160.00 USD", TAX],
    "dated": [*VEST, OWN, TAX],
    "no price": [*VEST, "Assets:Broker -37 ACME {160.00 USD}", TAX],
    "no price, tax left open": [*VEST, "Assets:Broker -37 ACME {160.00 USD}", "Expenses:Taxes"],
}


@pytest.mark.parametrize("postings", NONE_WRITES.values(), ids=NONE_WRITES)
def test_none_booking_writes_one_transaction_that_names_the_cost(tmp_path: Path, postings: list[str]) -> None:
    ledger = _ledger(tmp_path, "NONE")

    assert _add(ledger, *postings) == ([], [])

    assert _lots(ledger) == MINE


def test_none_booking_is_told_two_for_units_it_would_book_beside_the_lots(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, "NONE")

    lines, _ = _add(ledger, *VEST, "Assets:Broker -37 ACME {} @ 160.00 USD", TAX)
    assert "and NONE booking takes only a lot named in full. So record two, in this order:" in " ".join(lines)
    assert [_postings(command) for command in _commands(lines)] == [VEST, [OWN, TAX]]
    _follow(ledger, lines)
    assert _lots(ledger) == MINE

    ledger = _ledger(tmp_path, "NONE")
    assert _add(ledger, *VEST, "Assets:Broker -37 ACME @ 160.00 USD", TAX) == (
        [],
        [
            "'Assets:Broker -37 ACME @ 160.00 USD' booked a short of ACME with no cost. If the 37 ACME are from the "
            "100 ACME this transaction brings in, replace it with two of that day, in this order, since NONE booking "
            f"takes only a lot named in full: '{VEST[0]}' and '{VEST[1]}'; then '{OWN}' and '{TAX}'."
        ],
    )


@pytest.mark.parametrize("method", MATCHING)
@pytest.mark.parametrize(
    ("withheld", "others", "older", "says"),
    [
        ("{} @ 160.00 USD", [TAX, "Income:Gains"], "150.00", f"then '{OWN}' and '{TAX}'."),
        ("{}", ["Expenses:Taxes"], "150.00", f"then '{OWN}' and 'Expenses:Taxes' with no amount."),
        # A price that did not move between two vests: the cost typed is both lots', and booking takes the older one.
        ("{160.00 USD} @ 160.00 USD", [TAX], "160.00", f"then '{OWN}' and '{TAX}'."),
    ],
    ids=["{}", "{}, tax left open", "same cost"],
)
def test_a_vest_that_takes_an_older_lot_says_so(
    tmp_path: Path, method: str, withheld: str, others: list[str], older: str, says: str
) -> None:
    ledger = _ledger(tmp_path, method, HELD.replace("150.00", older))
    given = f"Assets:Broker -37 ACME {withheld}"

    lines, warnings = _add(ledger, *VEST, given, *others)

    assert lines == []
    [warning] = warnings
    assert warning.startswith(
        f"'{given}' gave up 37 ACME {{{older} USD, 2024-02-15}}, held before. If the 37 ACME are from the 100 ACME "
        f"this transaction brings in, replace it with two of that day, in this order, since {BECAUSE}: "
        f"'{VEST[0]}' and '{VEST[1]}'; "
    )
    assert warning.endswith(says)
    assert ("26", older, "2024-02-15", None) in _lots(ledger)


#: Transactions that give up a lot held before, or no lot of theirs, with what each was told before w1/762 and is still.
OLDER_LOT = "'Assets:Broker -{} ACME {{}} @ 160.00 USD' and an income account such as 'Income:Gains' with no amount."
KEPT: dict[str, tuple[list[str], str | None]] = {
    # Rebalancing: more sold than bought, and one price for both, with a gain to take.
    "more sold than bought": (
        ["Assets:Broker 10 ACME {160.00 USD}", "Assets:Broker -40 ACME @ 160.00 USD", "Assets:Cash 4800.00 USD"],
        HELD_SALE + "reduce the lot and price it, with a gains leg to balance: " + OLDER_LOT.format(40),
    ),
    "bought and sold at one price, with a gain": (
        [
            "Assets:Broker -10 ACME @ 160.00 USD",
            "Assets:Broker 40 ACME {160.00 USD}",
            "Assets:Cash -4800.00 USD",
            "Income:Gains",
        ],
        HELD_SALE + "reduce the lot and price it, with a gains leg to balance: " + OLDER_LOT.format(10),
    ),
    "sold and bought back": (
        ["Assets:Broker -10 ACME @ 160.00 USD", "Assets:Broker 10 ACME {160.00 USD}", "Income:Gains"],
        HELD_SALE + "reduce the lot and price it, with a gains leg to balance: " + OLDER_LOT.format(10),
    ),
    "sold and bought back, {}": (
        ["Assets:Broker -10 ACME {} @ 160.00 USD", "Assets:Broker 10 ACME {160.00 USD}", "Income:Gains"],
        None,
    ),
    "sold and bought back for cash, {}": (
        [
            "Assets:Broker -10 ACME {} @ 160.00 USD",
            "Assets:Broker 10 ACME {165.00 USD}",
            "Assets:Cash -50.00 USD",
            "Income:Gains",
        ],
        None,
    ),
    "bought and sold at one price, {}": (
        [
            "Assets:Broker -10 ACME {} @ 160.00 USD",
            "Assets:Broker 40 ACME {160.00 USD}",
            "Assets:Cash -4800.00 USD",
        ],
        "Transaction does not balance: (100.00 USD)",
    ),
    "loss of an older lot stated, beside a vest": (
        [*VEST, "Assets:Broker -37 ACME @ 140.00 USD", "Assets:Cash 5180.00 USD", "Income:Gains 370.00 USD"],
        HELD_SALE
        + "reduce the lot and price it, with a gains leg to balance: 'Assets:Broker -37 ACME {} @ 140.00 USD'",
    ),
    "part of the cost returned": (
        ["Assets:Broker -63 ACME", "Assets:Broker 63 ACME {140.00 USD, 2024-02-15}", "Assets:Cash 700.00 USD"],
        "If nothing was sold, as in a return of capital or a spin-off, ",
    ),
    "part of the cost returned, with a dividend": (
        [
            "Assets:Broker -63 ACME {}",
            "Assets:Broker 63 ACME {140.00 USD, 2024-02-15}",
            "Assets:Cash 700.00 USD",
            "Income:Vests -70.00 USD",
        ],
        None,
    ),
    "gain of an older lot stated, cash netted": (
        [
            "Assets:Broker -10 ACME @ 160.00 USD",
            "Assets:Broker 40 ACME {160.00 USD}",
            "Assets:Cash -4804.95 USD",
            "Expenses:Fees 4.95 USD",
            "Income:Gains -100.00 USD",
        ],
        HELD_SALE + "reduce the lot and price it, with a gains leg to balance: " + OLDER_LOT.format(10),
    ),
    "gain of an older lot stated, cash netted, {}": (
        [
            "Assets:Broker -10 ACME {} @ 160.00 USD",
            "Assets:Broker 40 ACME {160.00 USD}",
            "Assets:Cash -4800.00 USD",
            "Income:Gains -100.00 USD",
        ],
        None,
    ),
    "loss of an older lot stated, cash left open": (
        [
            "Assets:Broker -10 ACME @ 140.00 USD",
            "Assets:Broker 40 ACME {140.00 USD}",
            "Assets:Cash",
            "Income:Gains 100.00 USD",
        ],
        HELD_SALE
        + "reduce the lot and price it, with a gains leg to balance: 'Assets:Broker -10 ACME {} @ 140.00 USD'",
    ),
    "gain of an older lot stated, cash left open": (
        [
            "Assets:Broker -10 ACME {} @ 160.00 USD",
            "Assets:Broker 40 ACME {165.00 USD}",
            "Assets:Cash",
            "Income:Gains -100.00 USD",
        ],
        None,
    ),
    "older lot named by its cost": (
        [*VEST, "Assets:Broker -37 ACME {150.00 USD} @ 160.00 USD", CASH, "Income:Gains"],
        None,
    ),
    "older lot named by its date": (
        [*VEST, "Assets:Broker -37 ACME {2024-02-15} @ 160.00 USD", CASH, "Income:Gains"],
        None,
    ),
    "older lot's gain stated": (
        [*VEST, "Assets:Broker -37 ACME @ 160.00 USD", CASH, "Income:Gains -370.00 USD"],
        HELD_SALE + "reduce the lot and price it, with a gains leg to balance: " + OLDER_LOT.format(37),
    ),
    "older lot's gain stated, {}": (
        [*VEST, "Assets:Broker -37 ACME {} @ 160.00 USD", CASH, "Income:Gains -370.00 USD"],
        None,
    ),
    "cost that is no lot's": (
        [*VEST, "Assets:Broker -37 ACME {155.00 USD} @ 160.00 USD", CASH, "Income:Gains"],
        "No position matches -37 ACME {155.00 USD} in Assets:Broker; it holds (63 ACME {150.00 USD, 2024-02-15})",
    ),
}


@pytest.mark.parametrize(("postings", "told"), KEPT.values(), ids=KEPT)
def test_a_sale_of_an_older_lot_keeps_its_answer(tmp_path: Path, postings: list[str], told: str | None) -> None:
    ledger = _ledger(tmp_path)

    lines, warnings = _add(ledger, *postings)

    assert warnings == []
    assert "this transaction brings in" not in " ".join(lines)
    if told is None:
        assert lines == []
    else:
        assert told in " ".join(lines)
        assert not _commands(lines)


def _told_nothing_of_its_own(lines: list[str]) -> bool:
    return bool(lines) and "this transaction brings in" not in " ".join(lines)


def test_a_cost_that_several_older_lots_have_too_keeps_its_answer(tmp_path: Path) -> None:
    held = "".join(HELD.replace("150.00", "160.00").replace("02-15", day) for day in ("02-15", "03-15"))
    ledger = _ledger(tmp_path, held=held)

    lines, _ = _add(
        ledger,
        "Assets:Broker 100 ACME {160.00 USD}",
        "Assets:Cash -9895.00 USD",
        "Assets:Broker -37 ACME {160.00 USD} @ 165.00 USD",
        "Income:Gains",
    )

    assert "Ambiguous matches" in " ".join(lines)
    assert _told_nothing_of_its_own(lines)


def test_none_booking_that_one_transaction_can_satisfy_is_told_what_is_wrong_with_it(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, "NONE")

    lines, _ = _add(ledger, *VEST, "Assets:Broker -37 ACME {160.00 USD} @ 160.00 USD", "Expenses:Taxes 5902.00 USD")

    assert "Transaction does not balance: (-18.00 USD)" in " ".join(lines)
    assert _told_nothing_of_its_own(lines)
    # A sale at a price alone, for cash, is written there without a word, as it was.
    sale = ["Assets:Broker -10 ACME @ 160.00 USD", "Assets:Broker 40 ACME {160.00 USD}", "Assets:Cash -4800.00 USD"]
    assert _add(ledger, *sale) == ([], [])


def test_an_account_two_transactions_cannot_help_is_told_its_own_trouble(tmp_path: Path) -> None:
    vest = [*VEST, "Assets:Broker -37 ACME {160.00 USD} @ 160.00 USD", TAX]
    average = _ledger(tmp_path, "AVERAGE")
    lines, _ = _add(average, *vest)
    assert _told_nothing_of_its_own(lines)

    short = _ledger(tmp_path, held=HELD.replace("63 ACME", "-63 ACME"))
    lines, _ = _add(short, *vest)
    assert _told_nothing_of_its_own(lines)


def test_a_posting_an_older_lot_could_take_does_not_hide_the_two_transactions(tmp_path: Path) -> None:
    """Only the bare one is refused: the lot held has the cost that the other one names."""
    ledger = _ledger(tmp_path, held=HELD.replace("150.00", "160.00"))

    lines, _ = _add(ledger, *VEST, OWN.replace("-37", "-30").replace(", 2024-05-15", ""), "Assets:Broker -7 ACME", TAX)

    commands = [_postings(command) for command in _commands(lines)]
    assert commands == [VEST, [OWN.replace("-37", "-30"), OWN.replace("-37", "-7"), TAX]], lines


def test_another_commodity_sold_beside_it_has_an_answer_of_its_own(tmp_path: Path) -> None:
    held = '\n2024-02-16 * "Buy"\n  Assets:Broker  9 VTI {90.00 USD}\n  Assets:Cash\n'
    ledger = _ledger(tmp_path, held=HELD + held)
    vti = ["Assets:Broker -5 VTI @ 100.00 USD", "Assets:Cash 500.00 USD"]

    lines, _ = _bulk(ledger, [_row(*ESPP, "Assets:Broker -37 ACME @ 160.00 USD", CASH, *vti)])

    [acme, fund] = [line for line in lines if line.startswith("Row 1, postings.")]
    assert f"in a second one of that day, as '{ESPP_OWN}'" in acme
    assert f"{OLDER_SALE}reduce the lot" in acme
    # The two would be refused for it, so they are not given.
    assert not _rows_told(acme)
    assert "ACME" not in fund and "The two transactions" not in fund
    assert f"{HELD_SALE}reduce the lot and price it, with a gains leg to balance: 'Assets:Broker -5 VTI {{}}" in fund


def test_an_account_that_holds_units_with_no_cost_is_told_too(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, held=HELD.replace("{150.00 USD}", "@ 150.00 USD"))

    lines, _ = _add(ledger, *VEST, "Assets:Broker -37 ACME {160.00 USD} @ 160.00 USD", TAX)

    assert [_postings(command) for command in _commands(lines)] == [VEST, [OWN, TAX]]
    _follow(ledger, lines)
    assert set(_lots(ledger)) == {("63", None, None, None), ("63", "160.00", DAY, None)}


def test_lots_that_come_in_at_costs_in_two_currencies_are_told_the_posting_alone(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    ledger.write_text(ledger.read_text().replace("open Income:Vests USD", "open Income:Vests"))
    vest = ["Assets:Broker 60 ACME {160.00 USD}", "Income:Vests -9600.00 USD"]
    vest += ["Assets:Broker 40 ACME {147.20 EUR}", "Income:Vests -5888.00 EUR"]

    lines, _ = _add(ledger, *vest, "Assets:Broker -37 ACME {160.00 USD} @ 160.00 USD", TAX)

    assert f"what gives them up in a second one of that day, as '{OWN}'" in " ".join(lines)
    assert not _commands(lines)


def test_two_transactions_that_would_not_book_are_not_printed(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    lines, _ = _add(
        ledger,
        *VEST,
        "Assets:Broker -37 ACME {160.00 USD} @ 160.00 USD",
        "Assets:Broker -70 ACME {150.00 USD} @ 160.00 USD",
        "Assets:Cash 17120.00 USD",
        "Income:Gains",
    )

    assert "The 37 ACME are from the 100 ACME this transaction brings in" in " ".join(lines)
    assert f"as '{OWN}'" in " ".join(lines)
    assert not _commands(lines)


def _is_bare(posting: str) -> bool:
    return posting.startswith("Assets:Broker -") and "{" not in posting


#: Held once and all sold, so that the account holds none again.
SOLD_OUT = """
2024-02-15 * "Buy"
  Assets:Broker  10 ACME {150.00 USD}
  Assets:Cash

2024-03-15 * "Sell"
  Assets:Broker  -10 ACME {150.00 USD, 2024-02-15} @ 150.00 USD
  Assets:Cash  1500.00 USD
"""


@pytest.mark.parametrize("method", [*MATCHING, "STRICT_WITH_SIZE"])
@pytest.mark.parametrize("shape", [shape for shape in SHAPES if shape != "sold with an older lot named"])
def test_an_account_that_holds_none_is_given_the_same_two(tmp_path: Path, shape: str, method: str) -> None:
    """At a price alone the units left a short with no cost, and what they made was in no account (w1/769)."""
    postings, first, second, lots, gain, _ = SHAPES[shape]
    ledger = _ledger(tmp_path, method, held=SOLD_OUT if method in ("FIFO", "HIFO") else "")
    before = ledger.read_text()

    lines, warnings = _add(ledger, *postings)

    assert warnings == []
    if any(map(_is_bare, postings)):
        assert [_postings(command) for command in _commands(lines)] == [first, second], lines
        assert ledger.read_text() == before
        text = " ".join(lines)
        # There is no older lot to sell, so nothing else is offered.
        assert "So record two, in this order:" in text
        assert "held before this transaction" not in text and "a sale of shares held at cost" not in text
        _follow(ledger, lines)
    elif shape == "discount, cost typed, gain forgotten":
        assert "Transaction does not balance: (66.60 USD)" in " ".join(lines)
        return
    else:
        assert lines == []  # One transaction that names the cost books there, as it did.
    assert _lots(ledger) == [lot for lot in lots if lot != OLDER]
    assert -_taken_in(ledger, "Income:Gains") == Decimal(gain)


@pytest.mark.parametrize(
    ("postings", "second", "report"),
    [
        (
            [
                "Assets:Broker 100 ACME {136.00 USD}",
                "Assets:Cash -13600.00 USD",
                "Assets:Broker -40 ACME @ 160.00 USD",
                "Assets:Cash 6400.00 USD",
            ],
            [
                "Assets:Broker -40 ACME {136.00 USD, 2024-05-15} @ 160.00 USD",
                "Assets:Cash 6400.00 USD",
                "Income:Gains",
            ],
            ("60", "136.00", "960.00"),
        ),
        ([*VEST, "Assets:Broker -37 ACME @ 160.00 USD", TAX], [OWN, TAX], ("63", "160.00", "0.00")),
    ],
    ids=["ESPP", "vest"],
)
def test_the_first_purchase_or_vest_is_told_the_two_transactions_that_book_it(
    tmp_path: Path, postings: list[str], second: list[str], report: tuple[str, str, str]
) -> None:
    ledger = _ledger(tmp_path, held="")
    text = ledger.read_text()

    refused = _bea(tmp_path, *_args(*postings))

    assert refused.returncode == 2
    given = postings[2].split()[1].lstrip("-")
    commands = [f"bea {shlex.join(_args(*legs))}" for legs in (postings[:2], second)]
    assert refused.stderr.splitlines() == [
        f"Error: --posting 3 '{postings[2]}' sells ACME that this transaction brings into Assets:Broker at cost for a "
        "price alone, which Beancount books as a new ACME short beside the lot: the lot stays whole and no gain is "
        f"booked. Nothing was written. The {given} ACME are from the 100 ACME this transaction brings in, and "
        f"{BECAUSE}. So record two, in this order:",
        *(f"  {command}" for command in commands),
    ]
    told = json.loads(_bea(tmp_path, "--json", *_args(*postings), "--allow-errors").stderr)["error"]
    assert told["details"] == [f"{command} --allow-errors" for command in commands]
    assert ledger.read_text() == text

    for command in commands:
        written = _bea(tmp_path, *shlex.split(command)[1:])
        assert (written.returncode, written.stderr) == (0, "")
    left, cost, gain = report
    assert _lots(ledger) == [(left, cost, DAY, None)]
    rows = json.loads(_bea(tmp_path, "--json", "report", "capital-gains", "-t", "2024").stdout)["data"]["rows"]
    assert [(row["quantity"]["number"], row["gain"]["number"]) for row in rows] == [(given, gain)]
    # A purchase of an earlier day, entered later, breaks neither.
    assert _add(ledger, "Assets:Broker 5 ACME {90.00 USD}", "Assets:Cash -450.00 USD", date="2024-01-10") == ([], [])


#: Transactions that give up units with no cost, or bring some in, and leave none that can only be their own.
WRITES: dict[str, tuple[str, list[str], list[Any]]] = {
    "a short": ("", ["Assets:Broker -40 ACME @ 160.00 USD", "Assets:Cash 6400.00 USD"], [("-40", None, None, None)]),
    "a short closed beside a new one": (
        '\n2024-02-15 * "Short"\n  Assets:Broker  -5 ACME {150.00 USD}\n  Assets:Cash\n',
        ["Assets:Broker 5 ACME {150.00 USD, 2024-02-15}", "Assets:Broker -3 ACME @ 150.00 USD", "Assets:Cash -300 USD"],
        [("-3", None, None, None)],
    ),
    "a short beside a purchase of another": (
        "",
        ["Assets:Broker 10 VTI {100.00 USD}", "Assets:Broker -4 ACME @ 160.00 USD", "Assets:Cash -360.00 USD"],
        [("-4", None, None, None), ("10", "100.00", DAY, None)],
    ),
    "a short of more than comes in": (
        "",
        [VEST[0], "Assets:Cash -16000.00 USD", "Assets:Broker -150 ACME @ 165.00 USD", "Assets:Cash 24750.00 USD"],
        [("-150", None, None, None), ("100", "160.00", DAY, None)],
    ),
    "a short of more than comes in, part of it named": (
        "",
        [
            *VEST,
            "Assets:Broker -80 ACME {160.00 USD} @ 160.00 USD",
            "Assets:Broker -30 ACME @ 160.00 USD",
            "Assets:Cash 17600.00 USD",
        ],
        [("-30", None, None, None), ("20", "160.00", DAY, None)],
    ),
    "given up in another account": (
        "",
        [*VEST, "Assets:Spare -37 ACME @ 160.00 USD", TAX],
        [("100", "160.00", DAY, None)],
    ),
    "in and out with no cost": (
        "",
        [
            "Assets:Broker 100 ACME @ 160.00 USD",
            "Assets:Cash -16000.00 USD",
            "Assets:Broker -37 ACME @ 160.00 USD",
            CASH,
        ],
        [("63", None, None, None)],
    ),
    "some come in with no cost": (
        "",
        [
            VEST[0],
            "Assets:Broker 50 ACME @ 160.00 USD",
            "Income:Vests -24000.00 USD",
            "Assets:Broker -37 ACME @ 160.00 USD",
            TAX,
        ],
        [("13", None, None, None), ("100", "160.00", DAY, None)],
    ),
    "enough held with no cost": (
        '\n2024-02-15 * "Gift"\n  Assets:Broker  50 ACME @ 150.00 USD\n  Income:Vests\n',
        [*VEST, "Assets:Broker -37 ACME @ 160.00 USD", TAX],
        [("13", None, None, None), ("100", "160.00", DAY, None)],
    ),
    "just enough held with no cost": (
        '\n2024-02-15 * "Gift"\n  Assets:Broker  37 ACME @ 150.00 USD\n  Income:Vests\n',
        [*VEST, "Assets:Broker -37 ACME @ 160.00 USD", TAX],
        [("100", "160.00", DAY, None)],
    ),
    "enough held with no cost, beside a lot": (
        f'{HELD}\n2024-02-15 * "Gift"\n  Assets:Broker  50 ACME @ 150.00 USD\n  Income:Vests\n',
        [*VEST, "Assets:Broker -37 ACME @ 160.00 USD", TAX],
        [("13", None, None, None), OLDER, ("100", "160.00", DAY, None)],
    ),
    "moved": (
        "",
        [*VEST, "Assets:Broker -37 ACME", "Assets:Spare 37 ACME"],
        [("-37", None, None, None), ("100", "160.00", DAY, None)],
    ),
    "moved, with a price": (
        "",
        [*VEST, "Assets:Broker -37 ACME @ 160.00 USD", "Assets:Spare 37 ACME @ 160.00 USD"],
        [("-37", None, None, None), ("100", "160.00", DAY, None)],
    ),
    "moved, the other account left open": (
        "",
        [*VEST, "Assets:Broker -37 ACME", "Assets:Spare"],
        [("-37", None, None, None), ("100", "160.00", DAY, None)],
    ),
}


@pytest.mark.parametrize(("held", "postings", "lots"), WRITES.values(), ids=WRITES)
def test_units_that_are_not_only_its_own_are_written(
    tmp_path: Path, held: str, postings: list[str], lots: list[Any]
) -> None:
    ledger = _ledger(tmp_path, held=f"2024-01-01 open Assets:Spare\n{held}")

    assert _add(ledger, *postings) == ([], [])

    assert sorted(_lots(ledger), key=str) == sorted(lots, key=str)


@pytest.mark.parametrize(
    ("short", "left"),
    [
        (
            ["Assets:Broker 10 VTI {100.00 USD}", "Assets:Broker -15 VTI @ 100.00 USD", "Assets:Cash 500.00 USD"],
            [("10", "100.00", DAY, None), ("63", "160.00", DAY, None), ("-15", None, None, None)],
        ),
        (
            [
                "Assets:Broker 10 VTI {100.00 USD}",
                "Assets:Broker 40 VTI @ 100.00 USD",
                "Assets:Broker -45 VTI @ 100.00 USD",
                "Assets:Cash -500.00 USD",
            ],
            [("10", "100.00", DAY, None), ("63", "160.00", DAY, None), ("-5", None, None, None)],
        ),
        (["Assets:Spare -80 ACME @ 160.00 USD", "Assets:Cash 12800.00 USD"], MINE[1:]),
    ],
    ids=["another commodity", "another commodity, some with no cost", "another account"],
)
def test_a_short_beside_a_vest_does_not_hide_it(tmp_path: Path, short: list[str], left: list[Any]) -> None:
    ledger = _ledger(tmp_path, held="2024-01-01 open Assets:Spare\n")

    lines, _ = _add(ledger, *short, *VEST, "Assets:Broker -37 ACME @ 160.00 USD", TAX)

    told = f"--posting {len(short) + 3} 'Assets:Broker -37 ACME @ 160.00 USD' sells ACME that this transaction brings"
    assert lines[0].startswith(told)
    _follow(ledger, lines)
    assert _lots(ledger) == left


@pytest.mark.parametrize("into", ["Assets:Spare", "Assets:Spare 20 ACME"], ids=["left open", "stated"])
def test_units_moved_beside_those_withheld_are_told_with_them(tmp_path: Path, into: str) -> None:
    ledger = _ledger(tmp_path, held="2024-01-01 open Assets:Spare\n")
    tax = "Expenses:Taxes 2720.00 USD"

    lines, _ = _add(ledger, *VEST, "Assets:Broker -17 ACME @ 160.00 USD", tax, "Assets:Broker -20 ACME", into)

    # An account left open would take the price of the units, and not the units, once they have their lot.
    text, two = " ".join(lines), [OWN.replace("-37", "-17"), OWN.replace("-37", "-20")]
    assert "If the 37 ACME are from the 100 ACME this transaction brings in, record what brings them in first" in text
    assert f"in a second one of that day, as '{two[0]}' and '{two[1]}'" in text
    assert not _commands(lines)
    assert _add(ledger, *VEST) == ([], [])
    assert _add(ledger, *two, tax, f"Assets:Spare 20 ACME {{160.00 USD, {DAY}}}") == ([], [])
    assert _lots(ledger) == MINE[1:]


def test_units_with_no_price_beside_cash_left_open_have_two_where_others_were_held(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    lines, _ = _add(ledger, *VEST, "Assets:Broker -37 ACME", "Assets:Cash")

    assert [_postings(command) for command in _commands(lines)] == [VEST, [OWN, "Assets:Cash"]], lines
    _follow(ledger, lines)
    assert (_lots(ledger), _taken_in(ledger, "Assets:Cash")) == (MINE, Decimal("5920.00"))


def test_units_of_two_commodities_may_be_older_where_one_was_held(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    bought = ["Assets:Broker 100 ACME {160.00 USD}", "Assets:Broker 10 VTI {100.00 USD}", "Assets:Cash -17000.00 USD"]
    sold = ["Assets:Broker -37 ACME @ 160.00 USD", "Assets:Broker -4 VTI @ 100.00 USD", "Assets:Cash 6320.00 USD"]

    lines, _ = _add(ledger, *bought, *sold)

    text = " ".join(lines)
    assert "If the 37 ACME and 4 VTI are from the 100 ACME and 10 VTI this transaction brings in" in text
    assert "'Assets:Broker -37 ACME {} @ 160.00 USD'" in text
    _follow(ledger, lines)
    assert _lots(ledger) == [OLDER, ("6", "100.00", DAY, None), ("63", "160.00", DAY, None)]


def test_some_held_with_no_cost_do_not_cover_a_vest(tmp_path: Path) -> None:
    gift = '\n2024-02-15 * "Gift"\n  Assets:Broker  20 ACME @ 150.00 USD\n  Income:Vests\n'
    ledger = _ledger(tmp_path, held=gift)

    lines, _ = _add(ledger, *ESPP, "Assets:Broker -37 ACME @ 160.00 USD", CASH)

    # Twenty of them may be the ones held.
    assert EITHER in " ".join(lines)
    assert "held before this transaction" not in " ".join(lines)
    _follow(ledger, lines)
    assert set(_lots(ledger)) == {("20", None, None, None), ("63", "158.20", DAY, None)}


@pytest.mark.parametrize(
    "cost",
    ["{}", "{USD}", f"{{{DAY}}}", "{160.00}", "{{USD}}", "{60.00 # USD}", "{# 6000.00 USD}"],
)
@pytest.mark.parametrize("held", [HELD, ""], ids=["older lot", "none"])
def test_a_cost_booking_fills_in_is_read_as_the_lots(tmp_path: Path, cost: str, held: str) -> None:
    ledger = _ledger(tmp_path, held=held)
    vest = [f"Assets:Broker 100 ACME {cost}", VEST[1]]

    lines, _ = _add(ledger, *vest, "Assets:Broker -37 ACME @ 160.00 USD", TAX)

    assert [_postings(command) for command in _commands(lines)] == [vest, [OWN, TAX]], lines
    _follow(ledger, lines)
    assert _lots(ledger) == (MINE if held else MINE[1:])


def test_none_booking_warns_of_a_first_vest_or_purchase_at_a_price_alone(tmp_path: Path) -> None:
    for legs, then in (
        ([*VEST, "Assets:Broker -37 ACME @ 160.00 USD", TAX], f"then '{OWN}' and '{TAX}'."),
        (
            [*ESPP, "Assets:Broker -37 ACME @ 160.00 USD", CASH],
            f"then '{ESPP_OWN}' and '{CASH}' and 'Income:Gains' with no amount.",
        ),
        (
            [VEST[0], "Assets:Cash -16000.00 USD", "Assets:Broker -37 ACME @ 160.00 USD", CASH],
            f"then '{OWN}' and '{CASH}'.",
        ),
    ):
        ledger = _ledger(tmp_path, "NONE", held="")
        lines, warnings = _add(ledger, *legs)
        assert lines == []
        [warning] = warnings
        assert warning.startswith(
            "'Assets:Broker -37 ACME @ 160.00 USD' booked a short of ACME with no cost. If the 37 ACME are from"
        )
        assert warning.endswith(then)


def test_average_booking_writes_what_no_second_transaction_could(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, "AVERAGE", held="")

    assert _add(ledger, *VEST, "Assets:Broker -37 ACME @ 160.00 USD", TAX) == ([], [])


def test_money_bought_at_a_cost_and_spent_at_once_books_its_gain(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, held="2024-01-01 open Assets:Wallet\n")
    bought = ["Assets:Wallet 100 EUR {1.10 USD}", "Assets:Cash -110.00 USD"]

    # Spent in kind, it is written as it was: the expense has the euros.
    kind = [*bought, "Assets:Wallet -30 EUR", "Expenses:Taxes 30 EUR"]
    assert _add(ledger, *kind) == ([], [])

    ledger = _ledger(tmp_path, held="2024-01-01 open Assets:Wallet\n")
    lines, _ = _add(ledger, *bought, "Assets:Wallet -30 EUR @ 1.12 USD", "Expenses:Taxes 33.60 USD")
    second = [f"Assets:Wallet -30 EUR {{1.10 USD, {DAY}}} @ 1.12 USD", "Expenses:Taxes 33.60 USD", "Income:Gains"]
    assert [_postings(command) for command in _commands(lines)] == [bought, second]
    _follow(ledger, lines)
    assert (_taken_in(ledger, "Income:Gains"), _taken_in(ledger, "Expenses:Taxes")) == (
        Decimal("-0.60"),
        Decimal("33.60"),
    )


@pytest.mark.parametrize("held", [HELD, ""], ids=["older lot", "none"])
def test_a_gain_stated_beside_cash_that_has_it_too_is_told_the_posting_alone(tmp_path: Path, held: str) -> None:
    ledger = _ledger(tmp_path, held=held)

    lines, _ = _add(
        ledger, *ESPP, "Assets:Broker -37 ACME @ 160.00 USD", "Assets:Cash 5986.60 USD", "Income:Gains -66.60 USD"
    )

    # The two would book the gain a second time.
    text = " ".join(lines)
    assert f"in a second one of that day, as '{ESPP_OWN}'" in text
    assert not _commands(lines)
    # The amounts do not add up, so with others held they may be meant.
    assert ("If the 37 ACME are from the 100 ACME" in text, OLDER_SALE in text) == (bool(held), bool(held))


@pytest.mark.parametrize("held", [HELD, ""], ids=["older lot", "none"])
@pytest.mark.parametrize("cost", ["", "{160.00 USD} "], ids=["bare", "costed"])
def test_an_account_that_is_short_already_is_told_that_alone(tmp_path: Path, cost: str, held: str) -> None:
    short = '\n2024-03-15 * "Short"\n  Assets:Broker  -20 ACME @ 155.00 USD\n  Assets:Cash  3100.00 USD\n'
    ledger = _ledger(tmp_path, held=held + short)

    lines, _ = _add(ledger, *VEST, f"Assets:Broker -37 ACME {cost}@ 160.00 USD", TAX)

    # What comes in would be refused as well on its own, as units that cover the short.
    assert "No position matches 100 ACME {160.00 USD} in Assets:Broker" in lines[1]
    assert not _commands(lines)
    assert BECAUSE not in " ".join(lines)


def test_empty_braces_in_an_account_that_holds_none_keep_their_answer(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, held="")

    lines, _ = _add(ledger, *ESPP, "Assets:Broker -37 ACME {} @ 160.00 USD", CASH, "Income:Gains")

    assert "name their cost in the leg: 'Assets:Broker -37 ACME {158.20 USD} @ 160.00 USD'." in lines[-1]
    assert not _commands(lines)


def test_a_sale_and_a_purchase_that_leave_nothing_to_pay_are_told_the_posting(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, held="")

    lines, _ = _add(ledger, "Assets:Broker -10 ACME @ 160.00 USD", "Assets:Broker 10 ACME {160.00 USD}", "Income:Gains")

    assert "If the 10 ACME given up are the ones this transaction brings in, record what brings them in first" in (
        " ".join(lines)
    )
    assert _lots(ledger) == []


def test_a_purchase_and_a_sale_in_two_rows_keep_the_sales_answer(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, held="")
    rows = [
        _row(VEST[0], "Assets:Cash -16000.00 USD"),
        _row("Assets:Broker -37 ACME @ 165.00 USD", "Assets:Cash 6105.00 USD"),
    ]

    lines, _ = _bulk(ledger, rows, partial=True)

    assert lines[0].startswith("Added 1 of 2 transactions; 1 row was rejected.")
    assert (
        f"{HELD_SALE}reduce the lot and price it, with a gains leg to balance: 'Assets:Broker -37 ACME {{}} @"
        in lines[1]
    )
    assert not _rows_told(lines[1])
    assert _lots(ledger) == [("100", "160.00", DAY, None)]


@pytest.mark.parametrize("held", [HELD, ""], ids=["older lot", "none"])
def test_a_ledger_that_has_such_a_short_says_which_transaction_left_it(tmp_path: Path, held: str) -> None:
    two = ["Assets:Broker -30 ACME @ 160.00 USD", "Assets:Broker -7 ACME @ 160.00 USD"]
    legs = "".join(f"  {leg}\n" for leg in (*VEST, *two, TAX))
    ledger = _ledger(tmp_path, held=f'{held}\n{DAY} * "Vest"\n{legs}')
    line = ledger.read_text().splitlines().index(f"  {two[0]}") + 1

    assert _bea(tmp_path, "check").returncode == 0
    assert _add(ledger, "Assets:Cash -5.00 USD", "Expenses:Fees 5.00 USD", date="2024-08-15") == ([], [])
    assert _add(ledger, OWN.replace("-37", "-20"), "Assets:Cash 3200.00 USD", date="2024-08-15") == ([], [])

    lines, _ = _add(ledger, "Assets:Broker 10 ACME {170.00 USD}", "Assets:Cash -1700.00 USD", date="2024-08-15")

    assert "No position matches 10 ACME {170.00 USD} in Assets:Broker" in lines[1]
    assert lines[2:] == [
        f"The ACME short with no cost comes from {ledger}:{line}, '{two[0]}': a price alone booked a new short beside "
        "the lot instead of reducing it. Rewrite that transaction there, then retry. If the 37 ACME are from the 100 "
        "ACME this transaction brings in, replace it with two of that day, in this order, since "
        f"{BECAUSE}: '{VEST[0]}' and '{VEST[1]}'; "
        f"then '{OWN.replace('-37', '-30')}' and '{OWN.replace('-37', '-7')}' and '{TAX}'."
    ]


def _after_a_short(tmp_path: Path, method: str, held: str) -> list[str]:
    """What a later purchase is told where a purchase for cash has left such a short in the ledger."""
    legs = [VEST[0], "Assets:Cash -16000.00 USD", "Assets:Broker -37 ACME @ 160.00 USD", CASH]
    ledger = _ledger(tmp_path, method, held=f'{held}\n{DAY} * "Purchase"\n' + "".join(f"  {leg}\n" for leg in legs))
    lines, _ = _add(ledger, "Assets:Broker 10 ACME {170.00 USD}", "Assets:Cash -1700.00 USD", date="2024-08-15")
    assert "No position matches 10 ACME {170.00 USD} in Assets:Broker" in lines[1]
    return lines[2:]


def test_a_short_in_the_ledger_that_may_be_of_older_shares_is_told_so(tmp_path: Path) -> None:
    [told] = _after_a_short(tmp_path, "STRICT", HELD)

    assert f"then '{OWN}' and '{CASH}'. {OLDER_SALE}" in told
    assert told.endswith(OLDER_LOT.format(37))


def test_average_booking_is_told_of_no_form_for_a_short_in_the_ledger(tmp_path: Path) -> None:
    # No sale reduces a lot there, and no lot was held before.
    assert _after_a_short(tmp_path, "AVERAGE", "") == []


def test_an_account_that_holds_none_takes_one_transaction(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, held="")

    assert _add(ledger, *VEST, "Assets:Broker -37 ACME {160.00 USD} @ 160.00 USD", TAX) == ([], [])

    assert _lots(ledger) == [("63", "160.00", DAY, None)]


def test_an_earlier_purchase_names_the_vest_it_breaks(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, held="")
    _add(ledger, *VEST, "Assets:Broker -37 ACME {160.00 USD} @ 160.00 USD", TAX)
    line = ledger.read_text().splitlines().index(f'{DAY} * "Vest"') + 1

    lines, _ = _add(ledger, "Assets:Broker 5 ACME {90.00 USD}", "Assets:Cash -450.00 USD", date="2024-01-10")

    assert lines[1].startswith(f"{ledger}:{line}: No position matches -37 ACME {{160.00 USD}} in Assets:Broker")
    assert lines[2] == (
        "If the 37 ACME are from the 100 ACME this transaction brings in, replace it with two of that day, in this "
        f"order, since {BECAUSE}: '{VEST[0]}' and '{VEST[1]}'; then '{OWN}' and '{TAX}'."
    )


@pytest.mark.parametrize(
    ("paid", "withheld", "lead", "older"),
    [
        (VEST[1], "{160.00 USD} ", "The 37 ACME are from", False),
        (VEST[1], "", "If the 37 ACME are from", True),
        ("Assets:Cash -16000.00 USD", "", "If the 37 ACME are from", True),
    ],
    ids=["costed", "bare", "for cash"],
)
def test_amounts_that_do_not_add_up_are_told_the_posting_alone(
    tmp_path: Path, paid: str, withheld: str, lead: str, older: bool
) -> None:
    ledger = _ledger(tmp_path)
    withheld = f"Assets:Broker -37 ACME {withheld}@ 160.00 USD"

    lines, _ = _add(ledger, VEST[0], paid, withheld, "Expenses:Taxes 5902.00 USD")

    text = " ".join(lines)
    assert f"{lead} the 100 ACME this transaction brings in" in text
    assert (f"record what brings them in first, and what gives them up in a second one of that day, as '{OWN}'") in text
    assert not _commands(lines)
    assert (OLDER_SALE in text) == older
    assert HELD_SALE not in text


def test_the_gains_account_is_an_open_one_or_said_to_stand_for_one(tmp_path: Path) -> None:
    typed = [*ESPP, "Assets:Broker -37 ACME {158.20 USD} @ 160.00 USD", CASH]
    ledger = _ledger(tmp_path)
    renamed = ledger.read_text().replace("Income:Gains USD", "Income:Gains EUR")
    more = "2024-01-01 open Income:Trading:Unrealized-Gains\n2024-01-01 open Income:Trading:Capital USD\n"
    ledger.write_text(more + renamed)

    lines, _ = _add(ledger, *typed)
    assert _postings(_commands(lines)[1])[-1] == "Income:Trading:Capital"
    assert not any("stands for" in line for line in lines)
    _follow(ledger, lines)
    assert _lots(ledger) == MINE_ESPP

    ledger = _ledger(tmp_path)
    ledger.write_text(ledger.read_text().replace("2024-01-01 open Income:Gains USD\n", ""))
    lines, _ = _add(ledger, *typed)
    assert _postings(_commands(lines)[1])[-1] == "Income:Gains"
    assert lines[-1] == "Income:Gains stands for the account your gains go to."


def test_a_price_in_another_currency_says_what_the_forms_leave_out(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    lines, _ = _add(ledger, *SHAPES["price in another currency"][0])

    assert lines[-2] == (
        "The cost is in USD, so the second one is too, at that cost, and not in EUR. If the units went for more or "
        "less, write what they fetched in USD, with an income account for the gain."
    )
    assert lines[-1].startswith(f"{OLDER_SALE}price it in its lot's currency: ")

    ledger = _ledger(tmp_path)
    ledger.write_text(ledger.read_text().replace("Expenses:Taxes", "Expenses:Taxes EUR"))
    assert not _commands(_add(ledger, *SHAPES["price in another currency"][0])[0])


@pytest.mark.parametrize("method", MATCHING)
def test_a_labeled_lot_of_the_same_cost_and_day_gives_the_new_one_a_label(tmp_path: Path, method: str) -> None:
    ledger = _ledger(
        tmp_path, method, f'\n{DAY} * "Grant A"\n  Assets:Broker  63 ACME {{160.00 USD, "A"}}\n  Income:Vests\n'
    )

    lines, _ = _add(ledger, *VEST, "Assets:Broker -37 ACME @ 160.00 USD", TAX)

    assert lines[-1] == 'The label "Vest" tells the new lot from the one labeled "A" at its cost and date.'
    _follow(ledger, lines)
    assert sorted(_lots(ledger), key=str) == [("63", "160.00", DAY, "A"), ("63", "160.00", DAY, "Vest")]


def _row(*postings: str, date: str = DAY, **header: Any) -> dict[str, Any]:
    legs = [dict(zip(("account", "amount"), posting.split(" ", 1), strict=False)) for posting in postings]
    return {"date": date, "narration": "Vest", "postings": legs, **header}


def _rows_told(line: str) -> list[dict[str, Any]]:
    """The rows a refusal gives, one JSON object after another."""
    rows, at = [], line.find('{"date"')
    while at >= 0:
        row, end = json.JSONDecoder().raw_decode(line, at)
        rows.append(row)
        at = line.find('{"date"', end)
    return rows


@pytest.mark.parametrize("withheld", ["{160.00 USD} ", ""], ids=["costed", "bare"])
def test_a_batch_is_given_two_rows(tmp_path: Path, withheld: str) -> None:
    ledger = _ledger(tmp_path)
    vest = _row(
        "Assets:Broker 100 ACME {160.00 USD}",
        "Income:Vests -16000.00 USD",
        f"Assets:Broker -37 ACME {withheld}@ 160.00 USD",
        TAX,
        payee='ACME "Inc"',
        tags=["rsu"],
        meta={"import-id": "v2", "grant": "it's 7"},
    )
    vest["postings"][3]["meta"] = {"form": "W-2"}
    other = _row("Assets:Cash -5.00 USD", "Expenses:Fees 5.00 USD", date="2024-05-16")

    lines, _ = _bulk(ledger, [other, vest])
    [refused] = [line for line in lines if line.startswith("Row 2")]
    assert "So replace the row with two, in this order: {" in refused
    first, second = _rows_told(refused)
    # Each keeps what was typed; an import id is one transaction's.
    assert (first["payee"], first["tags"], first["meta"]) == (
        'ACME "Inc"',
        ["rsu"],
        {"import-id": "v2", "grant": "it's 7"},
    )
    assert (second["payee"], second["tags"], second["meta"]) == ('ACME "Inc"', ["rsu"], {"grant": "it's 7"})
    assert second["postings"][1] == {"account": "Expenses:Taxes", "amount": "5920.00 USD", "meta": {"form": "W-2"}}

    lines, _ = _bulk(ledger, [other, vest], partial=True)
    assert lines[0].startswith("Added 1 of 2 transactions; 1 row was rejected.")
    assert _rows_told(lines[1]) == [first, second]

    # In either order, the batch books the vest first.
    assert _bulk(ledger, [second, first]) == ([], [])
    assert _lots(ledger) == MINE


@pytest.mark.parametrize("held", [HELD, ""], ids=["older lot", "none"])
@pytest.mark.parametrize("later", [DAY, "2024-08-15"], ids=["one day", "two days"])
def test_each_vest_of_a_batch_is_given_its_own_two_rows(tmp_path: Path, later: str, held: str) -> None:
    """One refused for its units leaves no short that another one is judged beside (w1/769)."""
    ledger = _ledger(tmp_path, held=held)
    grants = [
        _row(*VEST, "Assets:Broker -37 ACME @ 160.00 USD", TAX),
        _row(
            "Assets:Broker 50 ACME {161.00 USD}",
            "Income:Vests -8050.00 USD",
            "Assets:Broker -18 ACME @ 161.00 USD",
            "Expenses:Taxes 2898.00 USD",
            date=later,
        ),
    ]
    other = _row("Assets:Cash -5.00 USD", "Expenses:Fees 5.00 USD")

    lines, _ = _bulk(ledger, [grants[0], other, grants[1]], partial=True)

    assert lines[0].startswith("Added 1 of 3 transactions; 2 rows were rejected.")
    told = [_rows_told(line) for line in lines if line.startswith("Row ")]
    assert [len(rows) for rows in told] == [2, 2], lines
    assert OLDER_SALE not in " ".join(lines) and HELD_SALE not in " ".join(lines)
    assert _bulk(ledger, [*told[0], *told[1]]) == ([], [])
    assert _lots(ledger) == [*([OLDER] if held else []), ("63", "160.00", DAY, None), ("32", "161.00", later, None)]
    assert _taken_in(ledger, "Income:Gains") == 0


@pytest.mark.parametrize("held", [HELD, ""], ids=["older lot", "none"])
def test_two_vests_of_one_day_and_cost_are_each_given_two_rows(tmp_path: Path, held: str) -> None:
    ledger = _ledger(tmp_path, held=held)
    second = ["Assets:Broker 50 ACME {160.00 USD}", "Income:Vests -8000.00 USD"]
    withheld = ["Assets:Broker -18 ACME @ 160.00 USD", "Expenses:Taxes 2880.00 USD"]

    lines, _ = _bulk(ledger, [_row(*VEST, "Assets:Broker -37 ACME @ 160.00 USD", TAX), _row(*second, *withheld)])

    assert lines[0].startswith("2 of 2 row(s) failed validation; nothing was written.")
    told = [_rows_told(line) for line in lines if line.startswith("Row ")]
    assert [len(rows) for rows in told] == [2, 2], lines
    assert OLDER_SALE not in " ".join(lines) and HELD_SALE not in " ".join(lines)
    assert _bulk(ledger, [*told[0], *told[1]]) == ([], [])
    assert _lots(ledger) == [*([OLDER] if held else []), ("95", "160.00", DAY, None)]


def test_two_vests_with_no_price_in_a_batch_are_each_given_two_rows(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, held="")
    second = ["Assets:Broker 50 ACME {161.00 USD}", "Income:Vests -8050.00 USD"]
    rows = [
        _row(*VEST, "Assets:Broker -37 ACME", "Expenses:Taxes"),
        _row(*second, "Assets:Broker -18 ACME", "Expenses:Taxes"),
    ]

    lines, _ = _bulk(ledger, rows, partial=True)

    told = [_rows_told(line) for line in lines if line.startswith("Row ")]
    assert [len(two) for two in told] == [2, 2], lines
    assert _bulk(ledger, [*told[0], *told[1]]) == ([], [])
    assert _lots(ledger) == [("63", "160.00", DAY, None), ("32", "161.00", DAY, None)]


def test_a_row_keeps_a_total_cost(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    vest = _row(VEST[0], VEST[1], "Assets:Broker -37 ACME @ 160.00 USD", TAX)
    vest["postings"][0] = {
        "account": "Assets:Broker",
        "units": {"number": "100", "currency": "ACME"},
        "cost": {"number_total": "16000.00", "currency": "USD", "label": "RSU"},
    }

    rows = _rows_told(_bulk(ledger, [vest])[0][1])

    assert rows[0]["postings"][0] == vest["postings"][0]
    assert _bulk(ledger, rows) == ([], [])
    assert _lots(ledger) == [OLDER, ("63", "160.00", DAY, "RSU")]


IMPORTER = """
import datetime
from decimal import Decimal
from beancount.core import amount, data, position


class Vests:
    name = "vests"

    def identify(self, filepath):
        return filepath.endswith("vests.txt")

    def account(self, filepath):
        return "Assets:Broker"

    def extract(self, filepath, existing):
        usd = lambda number: amount.Amount(Decimal(number), "USD")
        acme = lambda number: amount.Amount(Decimal(number), "ACME")
        cost = position.CostSpec(Decimal("160.00"), None, "USD", None, None, False)
        legs = [
            data.Posting("Assets:Broker", acme("100"), cost, None, None, None),
            data.Posting("Income:Vests", usd("-16000.00"), None, None, None, None),
            data.Posting("Assets:Broker", acme("-37"), None, usd("160.00"), None, None),
            data.Posting("Expenses:Taxes", usd("5920.00"), None, None, None, None),
        ]
        meta = data.new_metadata(filepath, 1)
        day = datetime.date(2024, 5, 15)
        return [data.Transaction(meta, day, "*", "ACME", "Vest", data.EMPTY_SET, data.EMPTY_SET, legs)]


CONFIG = [Vests()]
"""


@pytest.mark.parametrize("held", [HELD, ""], ids=["older lot", "none"])
def test_an_import_row_is_given_the_commands_that_record_it(tmp_path: Path, held: str) -> None:
    ledger = _ledger(tmp_path, held=held)
    (tmp_path / "importer_of_vests.py").write_text(IMPORTER)
    (tmp_path / "vests.txt").write_text("vest")
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "vests.txt")]
    runner = CliRunner()

    preview = runner.invoke(app, [*args, "--config", str(tmp_path / "importer_of_vests.py")])
    payload = json.loads(preview.stdout)
    [row] = (payload.get("data") or payload["error"]["result"])["rows"]

    assert row["status"] == "invalid"
    assert HELD_SALE not in row["reason"]
    chained = row["reason"].partition("So record two, in this order: ")[2]
    commands = [command.strip() for command in chained.split(" && ")]
    assert [_postings(words) for words in _commands(commands)] == [VEST, [OWN, TAX]]
    assert all("--payee ACME" in command for command in commands)
    for command in commands:
        written = _bea(tmp_path, *shlex.split(command)[1:])
        assert written.returncode == 0, written.stderr
    assert _lots(ledger) == (MINE if held else MINE[1:])


@pytest.mark.parametrize(
    ("withheld", "held"),
    [("{160.00 USD} ", HELD), ("", HELD), ("", "")],
    ids=["costed", "bare", "bare, none held"],
)
def test_ask_is_given_ledger_text(tmp_path: Path, withheld: str, held: str) -> None:
    ledger = _ledger(tmp_path, held=held)
    head = f'{DAY} ! "ACME" "Vest; \\"Q2\\"" #rsu ^grant\n  grant: "it\'s 7"\n'
    text = (
        f'{head}  Assets:Broker  100 ACME {{160.00 USD}} ; released\n    lot: "7"\n  Income:Vests  -16000.00 USD\n'
        f"  Assets:Broker  -37 ACME {withheld}@ 160.00 USD\n  Expenses:Taxes  5920.00 USD\n"
    )

    with pytest.raises(protocol.EngineError) as refused:
        appending.answer(ledger, text, dry_run=True)

    told = "\n".join([str(refused.value), *refused.value.details])
    given = told.partition("in this order:\n")[2]
    assert given == (f'{head}  {VEST[0]}\n    lot: "7"\n  {VEST[1]}\n\n{head}  {OWN}\n  {TAX}')
    assert appending.answer(ledger, given)["written"] == 2
    assert _lots(ledger) == (MINE if held else MINE[1:])


def test_the_commands_keep_the_users_own_words(tmp_path: Path) -> None:
    (tmp_path / "2024.bean").write_text("")
    ledger = _ledger(tmp_path)
    ledger.write_text(f'include "2024.bean"\n{ledger.read_text()}')
    header = [
        *("--flag", "!", '--payee=-Jo\'s "Co"', "--tag", "rsu", "--tag", "q2", "--link", "grant-7"),
        *("--meta", "ref:0012", "--meta", "import-id:abc-1", "--meta", "note:it's $HOME `x`", "--meta", "ok:true"),
        *("--meta", 'said:"12"', "--meta", "paid:5 USD", "--into", "2024.bean", "--allow-errors"),
    ]
    legs = [word for leg in (*VEST, "Assets:Broker -37 ACME {160.00 USD} @ 160.00 USD", TAX) for word in ("-p", leg)]
    typed = ["add", "transaction", "--narration=-Vest's; $5 `a`", "--date", DAY, *legs, *header]

    refused = _bea(tmp_path, *typed)
    commands = [line.strip() for line in refused.stderr.splitlines() if line.strip().startswith("bea ")]
    assert [command.endswith(" --into 2024.bean --allow-errors") for command in commands] == [True, True], (
        refused.stderr
    )
    # Through a shell, as a paste is.
    shim = tmp_path / "bin" / "bea"
    shim.parent.mkdir()
    shim.write_text(f'#!/bin/sh\nexec {shlex.quote(sys.executable)} -m cli.main "$@"\n')
    shim.chmod(0o755)
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env |= {"PATH": f"{shim.parent}{os.pathsep}{env['PATH']}", "PYTHONPATH": str(ROOT / "src"), "NO_COLOR": "1"}
    env |= {"BEA_CONFIG_DIR": str(tmp_path / "config"), "XDG_CACHE_HOME": str(tmp_path / "cache")}
    env |= {"BEA_NO_UPDATE_NOTIFIER": "1", "TERM": "dumb"}
    pasted = subprocess.run(
        ["sh", "-c", " && ".join(commands)],
        env=env,
        cwd=tmp_path,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert pasted.returncode == 0, pasted.stderr

    assert _lots(ledger) == MINE
    # Alike but for the import id, which stays one transaction's.
    head = f'{DAY} ! "-Jo\'s \\"Co\\"" "-Vest\'s; $5 `a`" #q2 #rsu ^grant-7\n'
    meta = '  ref: "0012"\n  import-id: "abc-1"\n  note: "it\'s $HOME `x`"\n  ok: TRUE\n  said: "12"\n  paid: 5 USD\n'
    written = (tmp_path / "2024.bean").read_text()
    assert head + meta in written
    assert head + meta.replace('  import-id: "abc-1"\n', "") in written


def _household(method: str, seed: int, ledger: Path) -> None:
    """Two years of vests, employee stock and sales as statements give them, following what bea says, beside a model."""
    draw = random.Random(seed)
    lots: dict[tuple[str, Decimal, str | None], int] = defaultdict(int)
    gain = tax = Decimal(0)
    day = datetime.date(2024, 2, 15)
    followed = expected = 0
    for quarter in range(8):
        date = day.isoformat()
        value = Decimal(draw.randrange(12000, 20000)) / 100
        count, sold = draw.randrange(40, 160), draw.randrange(5, 40)
        label = draw.choice([None, None, f"RSU {quarter}"])
        discount = quarter % 3 == 2
        cost = (value * Decimal("0.85")).quantize(Decimal("0.01")) if discount else value
        spec = f'{{{cost} USD, "{label}"}}' if label else f"{{{cost} USD}}"
        fetched = sold * value
        given = draw.choice([spec, f"{{{cost} USD, {date}}}", ""] if not label else [spec, ""])
        if method == "NONE":
            # It books what it is given in one transaction, where that names the lot in full.
            given = spec
        postings = [
            f"Assets:Broker {count} ACME {spec}",
            f"{'Assets:Purchases' if discount else 'Income:Vests'} -{count * cost} USD",
            f"Assets:Broker -{sold} ACME {given} @ {value} USD",
            f"{'Assets:Cash' if discount else 'Expenses:Taxes'} {fetched} USD",
            *(["Income:Gains"] if discount else []),
        ]
        lines, warnings = _add(ledger, *postings, date=date)
        assert warnings == []
        if lines:
            commands = _commands(lines)
            assert len(commands) == 2, lines
            _follow(ledger, lines)
            followed += 1
        # The first one names its cost in one transaction, or is told the two as well.
        expected += method != "NONE" and (quarter > 0 or not given)
        lots[date, cost, label] += count - sold
        gain += sold * (value - cost)
        tax += Decimal(0) if discount else fetched
        # A sale of one older lot, named, between two vests.
        when, basis, name = draw.choice([lot for lot, held in lots.items() if held])
        units = draw.randrange(1, lots[when, basis, name] + 1)
        price = value + draw.randrange(-900, 900) / Decimal(100)
        named = f'{{{basis} USD, {when}, "{name}"}}' if name else f"{{{basis} USD, {when}}}"
        sale = [
            f"Assets:Broker -{units} ACME {named} @ {price} USD",
            f"Assets:Cash {units * price} USD",
            "Income:Gains",
        ]
        if price != basis:
            assert _add(ledger, *sale, date=(day + datetime.timedelta(days=30)).isoformat()) == ([], [])
            lots[when, basis, name] -= units
            gain += units * (price - basis)
        day = (day.replace(day=1) + datetime.timedelta(days=92)).replace(day=15)

    held = {(date, Decimal(str(cost)), name): int(units) for units, cost, date, name in _lots(ledger)}
    assert held == {lot: units for lot, units in lots.items() if units}
    assert -_taken_in(ledger, "Income:Gains") == gain
    assert _taken_in(ledger, "Expenses:Taxes") == tax
    assert followed == expected


@pytest.mark.parametrize("seed", [1, 2, 10])
@pytest.mark.parametrize("method", [*MATCHING, "STRICT_WITH_SIZE", "NONE"])
def test_two_years_of_vests_book_as_the_statements_say(tmp_path: Path, method: str, seed: int) -> None:
    _household(method, seed, _ledger(tmp_path, method, held=""))


def _usd(number: Decimal) -> str:
    return f"{number.quantize(Decimal('0.01'))} USD"


def _some_lots(draw: random.Random) -> tuple[str, list[tuple[int, Decimal, str]]]:
    """One to three purchases before the day, as ledger text and as a model."""
    lots = [
        (draw.randrange(20, 80), draw.randrange(9000, 20000) / Decimal(100), f"2024-0{month}-15")
        for month in range(1, draw.choice([1, 1, 2, 3]) + 1)
    ]
    text = (f'\n{day} * "Buy"\n  Assets:Broker  {n} ACME {{{cost} USD}}\n  Assets:Cash\n' for n, cost, day in lots)
    return "".join(text), lots


@pytest.mark.parametrize("method", MATCHING)
def test_any_vest_purchase_or_exercise_books_as_its_two_transactions(tmp_path: Path, method: str) -> None:
    """In whatever words: what it pays with, cash netted or not, a fee, a gain stated, left open or forgotten."""
    draw = random.Random(762)
    for _ in range(60):
        held, lots = _some_lots(draw)
        ledger = _ledger(tmp_path, method, held)
        count, cost = draw.randrange(30, 150), draw.randrange(9000, 20000) / Decimal(100)
        sold = draw.choice([count, draw.randrange(1, count), draw.randrange(1, count)])
        vest = draw.random() < 0.5
        price = cost if vest and draw.random() < 0.7 else cost + draw.randrange(-500, 900) / Decimal(100)
        fee = draw.choice([Decimal(0), Decimal(0), Decimal("4.95")])
        share = draw.choice([0, draw.randrange(5, 60)])
        income = count * cost if vest else (count * cost * share / 100).quantize(Decimal("0.01"))
        paid, fetched, gain = count * cost - income, sold * price - fee, sold * (price - cost)
        netted = not vest and draw.random() < 0.5
        settled = "Expenses:Taxes" if vest else "Assets:Cash"
        left_open = draw.choice([None, None, settled, "Income:Gains" if gain else None])
        given = draw.choice([f" {{{cost} USD}}", f" {{{cost} USD, {DAY}}}", f" {{{DAY}}}", "", ""])
        # With no price they go at their cost, or at what the other postings say.
        at = ["", ""] if not gain or (not given and not netted and left_open != settled) else []
        postings = [
            f"Assets:Broker {count} ACME {{{cost} USD}}",
            *([f"Income:Vests -{_usd(income)}"] if income else []),
            f"Assets:Broker -{sold} ACME{given}{draw.choice([*at, f' @ {price} USD', f' @@ {sold * price} USD'])}",
        ]
        money = [f"Assets:Purchases -{_usd(paid)}"] if paid and not netted else []
        fetched -= paid if netted else 0
        money += [settled if left_open == settled else f"{settled} {_usd(fetched)}"]
        money += [f"Expenses:Fees {_usd(fee)}"] if fee else []
        if left_open == "Income:Gains":
            money += [left_open]
        elif gain and draw.random() < 0.5:
            money += [f"Income:Gains {_usd(-gain)}"]
        postings += money
        draw.shuffle(postings)

        lines, _ = _add(ledger, *postings)

        if lines and "zero-net" in lines[0]:
            continue  # All sold for cash that has nothing to take but the gain.
        assert len(_commands(lines)) == 2, (postings, held, lines)
        _follow(ledger, lines)
        day = [] if sold == count else [(count - sold, cost, DAY)]
        assert [(int(n), Decimal(str(basis)), date) for n, basis, date, _ in _lots(ledger)] == lots + day, postings
        assert -_taken_in(ledger, "Income:Gains") == gain, postings
        assert -_taken_in(ledger, "Income:Vests") == income, postings


@pytest.mark.parametrize("method", [*MATCHING, "STRICT_WITH_SIZE"])
def test_any_first_vest_purchase_or_exercise_at_a_price_alone_books_as_its_two_transactions(
    tmp_path: Path, method: str
) -> None:
    """One lot or two, given up in one posting or two, paid with cash, income or both (w1/769)."""
    draw = random.Random(769)
    for _ in range(60):
        ledger = _ledger(tmp_path, method, held="")
        bought = [
            (draw.randrange(30, 150), draw.randrange(9000, 20000) / Decimal(100), label)
            for label in draw.choice([(None,), (None,), ("A", None)])
        ]
        count, cost = sum(units for units, _, _ in bought), sum(units * each for units, each, _ in bought)
        vest = draw.random() < 0.5
        price = bought[0][1] + (0 if vest and draw.random() < 0.7 else draw.randrange(-500, 900) / Decimal(100))
        sold = [draw.randrange(1, count // 2) for _ in range(draw.choice([1, 1, 2]))]
        # The lot bought at the price goes first, then the one that came in first.
        left, basis, more = [], Decimal(0), sum(sold)
        for units, each, label in sorted(bought, key=lambda lot: lot[1] != price):
            took = min(units, more)
            more, basis = more - took, basis + took * each
            left += [(units - took, each, label)] if units > took else []
        income = cost if vest else (cost * draw.choice([0, 15, 40]) / 100).quantize(Decimal("0.01"))
        fetched, gain = sum(sold) * price, sum(sold) * price - basis
        settled = "Expenses:Taxes" if vest else "Assets:Cash"
        money = [("Income:Vests", -income)] if income else []
        if not vest and draw.random() < 0.5:
            money += [(settled, fetched - (cost - income))]
        else:
            money += (
                [("Assets:Purchases", income - cost), (settled, fetched)] if cost > income else [(settled, fetched)]
            )
        others = [f"{account} {_usd(amount)}" for account, amount in money]
        if draw.random() < 0.3:
            others[-1] = others[-1].split()[0]
        elif gain and draw.random() < 0.5:
            others += [draw.choice([f"Income:Gains {_usd(-gain)}", "Income:Gains"])]
        given = [
            f"Assets:Broker -{units} ACME {draw.choice([f'@ {price}', f'@@ {units * price}'])} USD" for units in sold
        ]
        brought = [
            f"Assets:Broker {n} ACME {{{each} USD{f', {chr(34)}{label}{chr(34)}' if label else ''}}}"
            for n, each, label in bought
        ]
        postings = [*given, *others]
        draw.shuffle(postings)
        postings = [*brought, *postings] if draw.random() < 0.5 else [*postings, *brought]

        lines, _ = _add(ledger, *postings)

        assert len(_commands(lines)) == 2, (postings, lines)
        assert "held before this transaction" not in " ".join(lines), (postings, lines)
        _follow(ledger, lines)
        held = sorted((int(n), Decimal(str(each)), label or "") for n, each, _, label in _lots(ledger))
        assert held == sorted((n, each, label or "") for n, each, label in left), postings
        assert abs(_taken_in(ledger, "Income:Gains") + gain) <= Decimal("0.01"), postings
        assert -_taken_in(ledger, "Income:Vests") == income, postings


@pytest.mark.parametrize("method", MATCHING)
def test_any_sale_of_an_older_lot_beside_a_purchase_is_read_as_one(tmp_path: Path, method: str) -> None:
    draw = random.Random(704)
    for _ in range(60):
        held, lots = _some_lots(draw)
        ledger = _ledger(tmp_path, method, held)
        most, basis, date = draw.choice(lots)
        sold = draw.randrange(1, most + 1)
        price = basis + draw.choice([-1, 1]) * draw.randrange(100, 3000) / Decimal(100)
        count = sold + draw.choice([0, draw.randrange(1, 60)])
        cost = draw.choice([price, price, price + draw.randrange(-500, 500) / Decimal(100)])
        fee = draw.choice([Decimal(0), Decimal("4.95")])
        fetched, spent, gain = sold * price - fee, count * cost, sold * (price - basis)
        cash = [fetched, -spent] if draw.random() < 0.3 else [fetched - spent] if fetched != spent else []
        given = draw.choice(["", "{} " if len(lots) == 1 else f"{{{date}}} "])
        left_open = draw.choice(["gain", "cash", None])
        money = [f"Assets:Cash {_usd(number)}" for number in cash]
        if left_open == "cash" and money:
            money[-1] = "Assets:Cash"
        postings = [
            f"Assets:Broker -{sold} ACME {given}@ {price} USD",
            f"Assets:Broker {count} ACME {{{cost} USD}}",
            *money,
            *([f"Expenses:Fees {_usd(fee)}"] if fee else []),
            "Income:Gains" if left_open == "gain" else f"Income:Gains {_usd(-gain)}",
        ]
        draw.shuffle(postings)

        lines, warnings = _add(ledger, *postings)

        assert warnings == [], (postings, held)
        assert (lines == []) == bool(given), (postings, held, lines)
        # Its price is not what the new ones cost, and nothing says what the gain is: a sale of those as well.
        either = not given and left_open == "gain" and price != cost
        assert (OLDER_SALE in " ".join(lines)) == either, (postings, held, lines)
        assert (HELD_SALE in " ".join(lines)) == (not given and not either), (postings, held, lines)


@pytest.mark.parametrize("listed", [" USD", ""], ids=["lists USD", "takes any"])
def test_no_answer_sells_an_older_lot_beside_a_vest_without_a_word(tmp_path: Path, listed: str) -> None:
    ledger = _ledger(tmp_path)
    text = ledger.read_text().replace("open Expenses:Taxes", f"open Expenses:Taxes{listed}")
    text = text if listed else text.replace("open Income:Gains USD", "open Income:Gains")
    prices = ["", "@ 160.00 USD", "@@ 5920.00 USD", "@ 161.00 USD", "@ 147.20 EUR"]
    others = [[TAX], ["Expenses:Taxes"], [TAX, "Income:Gains"], ["Expenses:Taxes 5957.00 USD"]]
    older = re.compile(r"-37 ACME \{(?:\}|150)")
    for spelling, price, legs in itertools.product(["", "{} ", "{160.00 USD} ", f"{{{DAY}}} "], prices, others):
        given = f"Assets:Broker -37 ACME {spelling}{price}".strip()
        if spelling.startswith("{160") and price.endswith("EUR"):
            continue  # No posting Beancount reads.
        ledger.write_text(text)

        lines, warnings = _add(ledger, *VEST, given, *legs)

        if lines and "zero-net" in lines[0]:
            continue  # Its gains leg has nothing to take.
        if not lines:
            assert [
                f"'{given}' gave up 37 ACME {{150.00 USD, 2024-02-15}}, held before. If the 37 ACME" in warning
                for warning in warnings
            ] == [True], (given, legs)
            continue
        # Once, however many errors the transaction has.
        assert " ".join(lines).count("from the 100 ACME this transaction brings in") == 1, (given, legs, lines)
        assert HELD_SALE not in " ".join(lines), (given, legs, lines)
        for line in lines:
            if older.search(line.replace(f"'{given}'", "", 1)):
                assert OLDER_SALE in line, (given, legs, lines)
