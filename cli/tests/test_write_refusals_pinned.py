"""What `bea` answers for every write it refuses or warns of, and which refusal wins where several hold (w2/m61).

`fixtures/write_refusals.json` holds each case's answer in both forms, as text and as `--json`: the exit code, both
streams, and what the write added to the ledger. After a change that rewords one on purpose, record them again with
`BEA_RECORD=1 uv run pytest tests/test_write_refusals_pinned.py -n 0`, and read the fixture's diff.
"""

from __future__ import annotations

import difflib
import json
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from cli.config import package_version
from cli.main import app

RECORDED = Path(__file__).parent / "fixtures" / "write_refusals.json"
RECORDING = bool(os.environ.get("BEA_RECORD"))

OPENS = """\
option "title" "Refusals"
option "operating_currency" "USD"
2020-01-01 open Assets:Cash
2020-01-01 open Assets:Broker
2020-01-01 open Assets:Other
2020-01-01 open Assets:Loose "NONE"
2020-01-01 open Income:Gains
2020-01-01 open Income:Salary
2020-01-01 open Expenses:Fees
2020-01-01 open Equity:Opening
"""

LOTS = f"""\
{OPENS}
2024-01-10 * "First lot"
  Assets:Broker  10 VTI {{100.00 USD}}
  Assets:Cash
2024-02-10 * "Second lot"
  Assets:Broker  10 VTI {{110.00 USD}}
  Assets:Cash
2024-03-10 * "Unmatched booking"
  Assets:Loose  10 VEA {{50.00 USD}}
  Assets:Cash
2024-04-10 * "Coins"
  Assets:Broker  2 BTC {{30000.00 USD}}
  Assets:Cash
"""

# A sale in the root at a lower line than the same day's purchase in an include books first.
EARLY = {
    "main.bean": f'{OPENS}include "broker.bean"\n',
    "broker.bean": ";\n" * 60 + '2024-06-01 * "Buy"\n  Assets:Broker  5 HOOL {20.00 USD}\n  Assets:Cash\n',
}
SHORTED = {
    **EARLY,
    "broker.bean": ";\n" * 60 + '2024-06-01 * "Sell"\n  Assets:Broker  -1 PUT150 {20.00 USD}\n  Assets:Cash\n',
}

SELF_COST = ("Assets:Other 5 USD {}", "Income:Salary -5 USD")
UNDATED_MOVE = ("Assets:Broker -10 VTI {100.00 USD, 2024-01-10}", "Assets:Other 10 VTI {100.00 USD}")
LATE_LOT = ("Assets:Broker 1 VTI {100.00 USD, 2031-01-01}", "Assets:Cash -100.00 USD")
EARLY_SALE = ("Assets:Broker -5 HOOL {20.00 USD} @ 25 USD", "Assets:Cash 125.00 USD", "Income:Gains")
EARLY_COVER = ("Assets:Broker 1 PUT150 {20.00 USD} @ 15 USD", "Assets:Cash -15.00 USD", "Income:Gains")
CURRENCY_LESS = ("Assets:Other 1 ABC {250.00}", "Equity:Opening")
PRICED_SALE = ("Assets:Broker -5 VTI @ 120 USD", "Assets:Cash 600 USD")
FILLED_SALE = ("Assets:Broker -5 VTI", "Income:Gains")
EMPTY_UNDER_NONE = ("Assets:Loose -5 VEA {} @ 60 USD", "Assets:Cash 300 USD", "Income:Gains -50 USD")
UNKNOWN = ("Assets:Nope 1 USD", "Assets:Cash -1 USD")
UNHELD = ("Assets:Other -5 VTI {100.00 USD, 2024-01-10}", "Assets:Cash 500.00 USD")
LUNCH = ("Expenses:Fees 7 USD", "Assets:Cash -7 USD")


@dataclass(frozen=True)
class Case:
    """One write: the transactions to add in a batch, or the arguments of another `bea add` command."""

    rows: tuple[tuple[str, ...], ...] = ()
    args: tuple[str, ...] = ()
    verb: str = "add"
    ledger: str = LOTS
    files: dict[str, str] = field(default_factory=dict)
    flags: tuple[str, ...] = ()
    date: str = "2024-06-01"


def one(*postings: str, **rest: Any) -> Case:
    """A single `bea add transaction`, whose refusals name no row."""
    date = rest.pop("date", "2024-06-01")
    typed = [part for posting in postings for part in ("-p", posting)]
    return Case(args=("transaction", "--date", date, "-n", "One", *typed), **rest)


def batch(*rows: tuple[str, ...], **rest: Any) -> Case:
    return Case(rows=rows, **rest)


def ledger(*lines: str, books: str = LOTS) -> str:
    return books + "".join(f"{line}\n" for line in lines)


def plugin(name: str, books: str = LOTS) -> str:
    return f'plugin "{name}"\n{books}'


def script(body: str, books: str = LOTS) -> dict[str, Any]:
    """A ledger loading a plugin of its own from the file beside it."""
    code = f"__plugins__ = ('run',)\n\n\ndef run(entries, options):\n{body}"
    return {"ledger": f'option "insert_pythonpath" "TRUE"\nplugin "local"\n{books}', "files": {"local.py": code}}


NO_TAGS = """\
    return [e._replace(tags=None) if getattr(e, 'narration', '') == {} else e for e in entries], []
"""
STOPS = """\
    import sys
    if not any(getattr(e, "account", "") == "Assets:New" for e in entries):
        sys.exit("stopped")
    return entries, []
"""
PROBLEM = """\
    from collections import namedtuple
    Problem = namedtuple("Problem", "source message entry")
    return entries, [Problem(e.meta, "Too cheap", e) for e in entries if getattr(e, "narration", "") == "One"]
"""
AVERAGE = LOTS.replace("open Assets:Other", 'open Assets:Other USD, HOOL "AVERAGE"')
BROKEN = ledger("2024-05-01 balance Assets:Cash 1.00 USD")
UNREADABLE = ledger('2024-05-01 * "Unfinished', "  Assets:Cash 1 USD")

REFUSED = {
    # The load itself.
    "amount too wide": one("Assets:Other 12345678901.123456789012345678 SHIB", "Equity:Opening"),
    "plugin exits": one(
        *LUNCH,
        **script(
            "    import sys\n    if any(getattr(e, 'narration', '') == 'One' for e in entries):\n"
            "        sys.exit('stopped')\n    return entries, []\n"
        ),
    ),
    # The cost of a posting, in the order the checks run.
    "self cost": batch(SELF_COST),
    "self cost alone": one(*SELF_COST),
    "undated move": batch(UNDATED_MOVE),
    "undated move alone": one(*UNDATED_MOVE),
    "late lot": batch(LATE_LOT),
    "late lot alone": one(*LATE_LOT),
    "early sale": batch(EARLY_SALE, ledger=EARLY["main.bean"], files=EARLY),
    "early sale alone": one(*EARLY_SALE, ledger=EARLY["main.bean"], files=EARLY),
    "early cover": batch(EARLY_COVER, ledger=SHORTED["main.bean"], files=SHORTED),
    "early cover alone": one(*EARLY_COVER, ledger=SHORTED["main.bean"], files=SHORTED),
    "cost with no currency": batch(CURRENCY_LESS),
    "cost with no currency alone": one(*CURRENCY_LESS),
    # Legs that book beside the lots.
    "priced sale": batch(PRICED_SALE),
    "priced sale alone": one(*PRICED_SALE),
    "priced purchase": one("Assets:Broker 5 VTI @ 120 USD", "Assets:Cash -600 USD"),
    "filled sale": one(*FILLED_SALE),
    "filled purchase": one("Assets:Broker 5 VTI", "Assets:Cash"),
    "filled expense": one("Assets:Broker -5 VTI", "Expenses:Fees"),
    "move": one("Assets:Broker -5 VTI", "Assets:Other 5 VTI"),
    "payment": one("Assets:Broker -1 BTC", "Assets:Other 20 ETH @ 0.05 BTC"),
    "receipt": one("Assets:Broker 1 BTC", "Assets:Other -20 ETH @ 0.05 BTC"),
    "purchase stated twice": one(
        "Assets:Broker 1 BTC {30000 USD}", "Assets:Cash -30000 USD @ 0.0000333 BTC", "Equity:Opening"
    ),
    "return of capital": one("Assets:Broker -20 VTI", "Assets:Broker 20 VTI {95.00 USD}", "Assets:Cash 200 USD"),
    "split with no lot": one("Assets:Broker -20 VTI", "Assets:Broker 40 VTI {52.50 USD}"),
    "empty cost under NONE": one(*EMPTY_UNDER_NONE),
    "own units at an open cost": one(
        "Assets:Other 10 NEW {5.00 USD}",
        "Assets:Cash -50.00 USD",
        "Assets:Other -4 NEW {} @ 6 USD",
        "Assets:Cash 24 USD",
    ),
    "own units at a price": one(
        "Assets:Other 10 NEW {5.00 USD}", "Assets:Other -4 NEW @ 5 USD", "Income:Salary -30 USD"
    ),
    # What Beancount reports of the ledger with the write.
    "lot currency": one(
        "Assets:Broker -5 VTI {2024-01-10}",
        "Assets:Other 5 VTI {2024-01-10}",
        ledger=ledger('2024-01-10 * "In euros"', "  Assets:Broker  10 VTI {90.00 EUR}", "  Equity:Opening"),
    ),
    "unknown account": batch(UNKNOWN),
    "unknown account alone": one(*UNKNOWN),
    "nothing held": batch(UNHELD),
    "nothing held alone": one(*UNHELD),
    "does not balance": one("Assets:Cash 1 USD", "Income:Salary -2 USD"),
    "exchange with no price": one("Assets:Other 100 EUR", "Assets:Cash -108 USD"),
    "sale with no lot or price": one("Assets:Broker -5 VTI", "Assets:Cash 600 USD"),
    "purchase with no cost": one("Assets:Broker 5 VTI", "Assets:Cash -600 USD"),
    "purchase as a statement rounds it": one("Assets:Broker 2.190 VTI {45.6567 USD}", "Assets:Cash -100.00 USD"),
    "ambiguous lots": one("Assets:Broker -5 VTI {} @ 120 USD", "Assets:Cash 600 USD", "Income:Gains -75 USD"),
    "not enough held": one("Assets:Broker -50 VTI {} @ 120 USD", "Assets:Cash 6000 USD", "Income:Gains"),
    "lot not found": one("Assets:Broker -5 VTI {99.00 USD} @ 120 USD", "Assets:Cash 600 USD", "Income:Gains"),
    "price in another currency": one(
        "Assets:Broker -5 VTI {100.00 USD} @ 110 EUR", "Assets:Cash 550 EUR", "Income:Gains"
    ),
    "empty cost priced in another currency": one(
        "Assets:Broker -2 BTC {} @ 110 EUR", "Assets:Cash 220 EUR", "Income:Gains"
    ),
    "none held to sell": one("Assets:Other -5 VTI {} @ 120 USD", "Assets:Cash 600 USD", "Income:Gains"),
    "average booking": one(
        "Assets:Other -1 HOOL {} @ 9 USD",
        "Assets:Cash 9 USD",
        "Income:Gains",
        ledger=AVERAGE + ('2024-04-01 * "Buy"\n  Assets:Other  5 HOOL {8.00 USD}\n  Assets:Cash\n'),
    ),
    "earlier priced sale": one(
        "Assets:Broker 5 VTI {120.00 USD}",
        "Assets:Cash -600 USD",
        ledger=ledger(
            '2024-05-01 * "Sold beside the lot"', "  Assets:Broker  -5 VTI @ 120 USD", "  Assets:Cash  600 USD"
        ),
    ),
    "earlier priced purchase": one(
        "Assets:Other -5 VTI {}",
        "Assets:Cash 600 USD",
        "Income:Gains",
        ledger=ledger(
            '2024-05-01 * "Bought beside a lot"',
            "  Assets:Other  5 VTI @ 120 USD",
            "  Assets:Cash  -600 USD",
            '2024-05-02 * "Lot"',
            "  Assets:Other  2 VTI {120.00 USD}",
            "  Assets:Cash",
        ),
    ),
    "before the open": one(*LUNCH, date="2019-06-01"),
    "after the close": one("Assets:Other 1 USD", "Assets:Cash -1 USD", ledger=ledger("2024-05-01 close Assets:Other")),
    "currency not allowed": one(
        "Assets:Euro 1 USD", "Assets:Cash -1 USD", ledger=ledger("2020-01-01 open Assets:Euro EUR")
    ),
    "duplicate open": Case(args=("open", "--account", "Assets:Cash", "--date", "2024-06-01")),
    "duplicate close": Case(
        args=("close", "--account", "Assets:Other", "--date", "2024-06-01"),
        ledger=ledger("2024-05-01 close Assets:Other"),
    ),
    "close of an unopened account": Case(args=("close", "--account", "Assets:Othr", "--date", "2024-06-01")),
    "duplicate commodity": Case(
        args=("commodity", "--currency", "VTI", "--date", "2024-06-01"), ledger=ledger("2020-01-01 commodity VTI")
    ),
    "conflicting price": one(
        "Assets:Other 1 NEW @ 121 USD",
        "Assets:Cash -121 USD",
        ledger=plugin(
            "beancount.plugins.implicit_prices",
            plugin("beancount.plugins.unique_prices", ledger("2024-06-01 price NEW 120 USD")),
        ),
    ),
    "missing commodity": one(
        "Assets:Other 1 NEW {5.00 USD}",
        "Assets:Cash -5.00 USD",
        ledger=plugin(
            "beancount.plugins.check_commodity",
            ledger(
                "2020-01-01 commodity USD",
                "2020-01-01 commodity VTI",
                "2020-01-01 commodity VEA",
                "2020-01-01 commodity BTC",
            ),
        ),
    ),
    "duplicate of an entry": one(
        *LUNCH,
        ledger=plugin(
            "beancount.plugins.noduplicates",
            ledger('2024-06-01 * "One"', "  Expenses:Fees  7 USD", "  Assets:Cash  -7 USD"),
        ),
    ),
    "two rows alike": batch(LUNCH, LUNCH, ledger=plugin("beancount.plugins.noduplicates")),
    "another plugin's error": one(
        *LUNCH,
        **script(PROBLEM),
    ),
    "unused account": Case(
        args=("open", "--account", "Assets:New", "--date", "2024-06-01"),
        ledger=plugin("beancount.plugins.nounused", OPENS.split("2020")[0]),
    ),
    "failing assertion": Case(
        args=("balance", "--account", "Assets:Other", "--amount", "5 USD", "--date", "2024-06-01")
    ),
    "assertion that held": one(*LUNCH, ledger=ledger("2024-06-02 balance Assets:Cash -62600.00 USD")),
    "assertion that already failed": one(*LUNCH, ledger=ledger("2024-06-02 balance Assets:Cash -63600.00 USD")),
    "unused pad": Case(args=("pad", "--account", "Assets:Other", "--source", "Equity:Opening", "--date", "2024-06-01")),
    "inactive pad account": Case(
        args=("pad", "--account", "Assets:Nope", "--source", "Equity:Opening", "--date", "2024-06-01")
    ),
    "inactive --pad-from account": Case(
        args=(
            "balance",
            "--account",
            "Assets:Other",
            "--amount",
            "5 USD",
            "--date",
            "2020-01-01",
            "--pad-from",
            "Equity:Opening",
        )
    ),
    "close with a balance": Case(
        args=("close", "--account", "Assets:Loose", "--date", "2024-06-01"),
        ledger=plugin("beancount.plugins.check_drained"),
    ),
    "old sale broken by a backdated one": one(
        "Assets:Broker -15 VTI {100.00 USD}", "Assets:Cash 1500 USD", date="2024-01-11"
    ),
    "old sale left with no lot": one(
        "Assets:Broker -10 VTI {100.00 USD} @ 120 USD",
        "Assets:Cash 1200 USD",
        "Income:Gains",
        date="2024-01-20",
        ledger=ledger(
            '2024-05-01 * "Sold"',
            "  Assets:Broker  -10 VTI {100.00 USD} @ 130 USD",
            "  Assets:Cash  1300 USD",
            "  Income:Gains",
        ),
    ),
    # A ledger that already has errors.
    "errors it had": one(*LUNCH, ledger=BROKEN),
    "unreadable text it had": one(*LUNCH, ledger=UNREADABLE),
    "wrong type it had": one(*LUNCH, **script(NO_TAGS.format("'First lot'"))),
    "wrong type it adds": one(*LUNCH, **script(NO_TAGS.format("'One'"))),
    "new error allowed for old ones": one(*UNKNOWN, ledger=BROKEN, flags=("--allow-errors",)),
    "nothing held allowed for old ones": one(*UNHELD, ledger=BROKEN, flags=("--allow-errors",)),
    "unreadable text allowed": one(*LUNCH, ledger=UNREADABLE, flags=("--allow-errors",)),
    # The ledger loads with the write and has an error, and does not load without it: nothing says whose the error is.
    "error allowed where the ledger did not load": Case(
        args=("open", "--account", "Assets:New", "--date", "2024-06-01"),
        flags=("--allow-errors",),
        **script(STOPS, BROKEN),
    ),
}

# A change to an entry the ledger has: the coins it buys, which a later sale gives up.
TRADES = ledger(
    '2024-05-01 * "Sold"',
    "  Assets:Broker  -2 BTC {30000.00 USD, 2024-04-10} @ 31000 USD",
    "  Assets:Cash  62000 USD",
    "  Income:Gains",
    "2024-05-02 balance Assets:Cash -600.00 USD",
)
COINS = f"main.bean:{TRADES[: TRADES.index('Coins')].count(chr(10)) + 1}"
LATEST = f"main.bean:{TRADES[: TRADES.index('Sold')].count(chr(10)) + 1}"


def update(place: str, *changes: str, books: str = TRADES) -> Case:
    return Case(args=("transaction", "--id", place, *changes, "--apply"), verb="update", ledger=books)


REFUSED |= {
    "update to an unknown account": update(LATEST, "--account", "Assets:Cash=Assets:Csh"),
    "update that breaks an assertion": update(LATEST, "--account", "Assets:Cash=Assets:Other"),
    "update that takes a lot": update(COINS, "--account", "Assets:Broker=Assets:Other"),
    "update of a ledger with errors": update(COINS, "--narration", "Tokens", books=TRADES.replace("-600.00", "1.00")),
}

# Two refusals that hold at once, each next to the other in the order the checks run.
ORDERED = {
    "self cost, undated move": batch(UNDATED_MOVE, SELF_COST),
    "undated move, late lot": batch(LATE_LOT, UNDATED_MOVE),
    # In a batch, each of its rows is told its own.
    "late lot, early sale": one(
        *EARLY_SALE,
        "Assets:Other 1 VTI {100.00 USD, 2031-01-01}",
        "Assets:Cash -100.00 USD",
        ledger=EARLY["main.bean"],
        files=EARLY,
    ),
    "early sale, early cover": batch(
        EARLY_COVER,
        EARLY_SALE,
        ledger=EARLY["main.bean"],
        files={**EARLY, "broker.bean": EARLY["broker.bean"] + SHORTED["broker.bean"]},
    ),
    "early sale, cost with no currency": batch(CURRENCY_LESS, EARLY_SALE, ledger=EARLY["main.bean"], files=EARLY),
    "early cover, cost with no currency": batch(CURRENCY_LESS, EARLY_COVER, ledger=SHORTED["main.bean"], files=SHORTED),
    "cost with no currency, priced sale": batch(PRICED_SALE, CURRENCY_LESS),
    "priced sale, filled sale": batch(FILLED_SALE, PRICED_SALE),
    "priced sale, empty cost under NONE": batch(PRICED_SALE, EMPTY_UNDER_NONE),
    "priced sale, unknown account": batch(UNKNOWN, PRICED_SALE),
    "priced sale, wrong type it had": one(*PRICED_SALE, **script(NO_TAGS.format("'First lot'"))),
    "priced sale, errors it had": batch(PRICED_SALE, ledger=BROKEN),
    "unknown account, nothing held": batch(UNHELD, UNKNOWN),
    "nothing held, errors it had": batch(UNHELD, ledger=BROKEN),
    "wrong type it had, other errors it had": one(*LUNCH, **script(NO_TAGS.format("'First lot'"), BROKEN)),
    "wrong type it had, new error": one(*UNKNOWN, **script(NO_TAGS.format("'First lot'"))),
    "unreadable text it had, new error": one(*UNKNOWN, ledger=UNREADABLE),
}

WARNED = {
    "update": update(COINS, "--narration", "Tokens"),
    "clean": one(*LUNCH),
    "early expiry": one(
        "Assets:Broker 1 PUT150 {20.00 USD}", "Income:Gains", ledger=SHORTED["main.bean"], files=SHORTED
    ),
    "clean where the ledger did not load": Case(
        args=("open", "--account", "Assets:New", "--date", "2024-06-01"), **script(STOPS)
    ),
    # The same with the flag, which has no error to tolerate and so no older load to read (w2/145).
    "old errors of no load allowed": Case(
        args=("open", "--account", "Assets:New", "--date", "2024-06-01"), flags=("--allow-errors",), **script(STOPS)
    ),
    "errors tolerated": one(*LUNCH, ledger=BROKEN, flags=("--allow-errors",)),
    "gain of an old sale changed": one(
        "Assets:Broker 5 VTI {90.00 USD}",
        "Assets:Cash -450.00 USD",
        date="2024-01-05",
        ledger=ledger(
            '2024-05-01 * "Sold"', "  Assets:Broker  -5 VTI {} @ 130 USD", "  Assets:Cash  650 USD", "  Income:Gains"
        ).replace("open Assets:Broker\n", 'open Assets:Broker "FIFO"\n'),
    ),
    "ticker change": one("Assets:Broker -10 VTI {100.00 USD, 2024-01-10}", "Assets:Broker 10 VTX {100.00 USD}"),
    "older lot taken by a vest": one(
        "Assets:Broker 100 VEST {160.00 USD}",
        "Income:Salary -16000.00 USD",
        "Assets:Broker -37 VEST {} @ 160.00 USD",
        "Expenses:Fees 5920.00 USD",
        "Income:Gains",
        ledger=ledger('2024-02-15 * "Vest"', "  Assets:Broker  63 VEST {150.00 USD}", "  Income:Salary"),
    ),
    "average inherited": Case(
        args=("open", "--account", "Assets:New", "--date", "2024-06-01"),
        ledger=f'option "booking_method" "AVERAGE"\n{OPENS}',
    ),
    "held back by a plugin": one(
        *LUNCH, **script("    return [e for e in entries if getattr(e, 'narration', '') != 'One'], []\n")
    ),
    "old sale left as a short": one(
        "Assets:Broker -2 BTC {30000.00 USD, 2024-04-10}",
        "Assets:Other 2 BTC {30000.00 USD, 2024-04-10}",
        date="2024-04-20",
        ledger=OPENS
        + "".join(
            f"{line}\n"
            for line in (
                '2024-04-10 * "Coins"',
                "  Assets:Broker  2 BTC {30000.00 USD}",
                "  Assets:Cash",
                '2024-05-01 * "Sold"',
                "  Assets:Broker  -2 BTC {30000.00 USD, 2024-04-10} @ 31000 USD",
                "  Assets:Cash  62000 USD",
                "  Income:Gains  -2000 USD",
            )
        ),
    ),
    "amount rounded": one("Expenses:Fees 12.34 USD", "Expenses:Fees 2.5 USD", "Assets:Cash"),
    "account staged before its use": Case(
        args=("open", "--account", "Assets:New", "--date", "2024-06-01"),
        flags=("--allow-errors",),
        ledger=plugin("beancount.plugins.nounused", OPENS.split("2020")[0]),
    ),
    "pad staged before its assertion": Case(
        args=("pad", "--account", "Assets:Other", "--source", "Equity:Opening", "--date", "2024-06-01"),
        flags=("--allow-errors",),
    ),
    "several at once": batch(
        ("Assets:Broker -10 VTI {100.00 USD, 2024-01-10}", "Assets:Broker 10 VTX {100.00 USD}"),
        ("Expenses:Fees 12.34 USD", "Expenses:Fees 2.5 USD", "Assets:Cash"),
        LUNCH,
        ledger=BROKEN,
        flags=("--allow-errors",),
    ),
}

CASES = REFUSED | {f"{name} (both)": case for name, case in ORDERED.items()} | WARNED


def answer(case: Case, folder: Path, form: str) -> dict[str, Any]:
    folder.mkdir()
    for name, text in ({"main.bean": case.ledger} | case.files).items():
        (folder / name).write_text(text)
    args = ["--json"] if form == "json" else []
    args += ["--file", str(folder / "main.bean"), case.verb]
    stdin = None
    if case.rows:
        rows = [
            {
                "date": case.date,
                "narration": "Row",
                "postings": [
                    dict(zip(("account", "amount"), posting.split(" ", 1), strict=False)) for posting in postings
                ],
            }
            for postings in case.rows
        ]
        stdin = json.dumps(rows)
        args += ["transactions", "--from", "-"]
    result = CliRunner().invoke(app, [*args, *case.args, *case.flags], input=stdin)

    def plain(text: str) -> Any:
        for path in (str(folder.resolve()), str(folder)):
            text = text.replace(path, "<ledger>")
        return text.replace(f'{{"bea": "{package_version()}"', '{"bea": "<version>"')

    before, after = case.ledger, (folder / "main.bean").read_text()
    return {
        "exit": result.exit_code,
        "stdout": plain(result.stdout).splitlines(),
        "stderr": plain(result.stderr).splitlines(),
        "wrote": [line for line in difflib.ndiff(before.splitlines(), after.splitlines()) if line[0] in "+-"],
    }


@pytest.mark.parametrize("form", ["text", "json"])
@pytest.mark.parametrize("name", CASES)
def test_the_answer_is_the_recorded_one(name: str, form: str, tmp_path: Path) -> None:
    recorded = json.loads(RECORDED.read_text()) if RECORDED.exists() else {}
    said = answer(CASES[name], tmp_path / "books", form)
    if RECORDING:
        recorded.setdefault(name, {})[form] = said
        kept = {case: recorded[case] for case in CASES if case in recorded}
        RECORDED.write_text(json.dumps(kept, indent=1, ensure_ascii=False) + "\n")
    assert said == recorded[name][form]


def test_a_refused_write_leaves_the_ledger_as_it_was() -> None:
    recorded = json.loads(RECORDED.read_text())
    assert list(recorded) == list(CASES)
    refused = {name for name in recorded if name not in WARNED}
    for name, forms in recorded.items():
        for form, said in forms.items():
            assert (said["exit"] != 0) == (name in refused), (name, form)
            assert bool(said["wrote"]) == (name not in refused), (name, form)
