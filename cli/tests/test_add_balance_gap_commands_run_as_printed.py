"""The commands `add balance` prints for a gap in shares held at cost run as printed (w1/765).

w1/557 explained why no pad fills that gap and printed the transaction that
does, with `{}` for the lot: `-0.123 VFIFX {}`. Beancount cannot tell which lot
that means once the account holds two, so on nearly every real account the
command bea wrote was refused by bea. The transaction now names its lots, is
dated when they are there to take, and is tried against the ledger with the
assertion before it is printed. Where the ledger takes no such transaction,
its reason is given and no command.

Every case here runs each printed command through a shell, in order.
"""

from __future__ import annotations

import datetime
import json
import os
import re
import shlex
import subprocess
import sys
from collections import defaultdict
from dataclasses import dataclass
from decimal import Decimal as D
from pathlib import Path
from typing import Any

import pytest
from beancount import loader
from beancount.core.data import Transaction

ROOT = Path(__file__).resolve().parents[1]
OPENS = """option "operating_currency" "USD"

2024-01-01 open Assets:F
2024-01-01 open Assets:F:Pre
2024-01-01 open Assets:F:Roth
2024-01-01 open Assets:Cash USD
2024-01-01 open Assets:Other
2024-01-01 open Income:Salary
2024-01-01 open Expenses:Fees
2024-01-01 open Expenses:Shares X
2024-01-01 open Equity:Opening
"""
DAY = "2024-03-31"
COMMAND = re.compile(r"(?:^|: )(bea (?:--file \S+ )?add .*)")


def _buy(day: str, units: str, cost: str = "", account: str = "Assets:F") -> str:
    lot = f" {{{cost}}}" if cost else ""
    return f'\n{day} * "Buy"\n  {account}  {units} X{lot}\n  Income:Salary{"" if cost else f"  -{units} X"}\n'


def _sell(day: str, posting: str) -> str:
    return f'\n{day} * "Sell"\n  {posting}\n  Expenses:Fees\n'


TWO = _buy("2024-01-10", "10", "40.00 USD") + _buy("2024-02-10", "10", "42.00 USD")
SUBS = _buy("2024-01-10", "10", "40.00 USD", "Assets:F:Pre") + _buy("2024-02-10", "10", "42.00 USD", "Assets:F:Roth")
QUOTED = '40.00 USD, 2024-01-10, "Tom\'s \\"A\\" lot"'
HOLDS_X = '\n2024-01-02 * "Elsewhere"\n  Assets:Other  1 X {39.00 USD}\n  Income:Salary\n'
SHORT = _buy("2024-01-10", "-10", "40.00 USD") + _buy("2024-02-10", "-4", "50.00 USD")
MONTHS = [datetime.date(2021 + n // 12, n % 12 + 1, 5) for n in range(36)]


def _books(body: str, booking: str = "") -> str:
    return (OPENS.replace("open Assets:F\n", f'open Assets:F "{booking}"\n') if booking else OPENS) + body


@pytest.fixture
def books(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A folder of its own, and a `bea` on PATH that is this checkout's."""
    commands = tmp_path / "bin"
    commands.mkdir()
    bea = commands / "bea"
    bea.write_text(f'#!/bin/sh\nexec {shlex.quote(sys.executable)} -m cli.main --no-input "$@"\n')
    bea.chmod(0o755)
    monkeypatch.setenv("PATH", f"{commands}{os.pathsep}{os.environ['PATH']}")
    monkeypatch.setenv("PYTHONPATH", str(ROOT / "src"))
    monkeypatch.setenv("BEA_NO_UPDATE_NOTIFIER", "1")
    monkeypatch.setenv("NO_COLOR", "1")
    folder = tmp_path / "books"
    folder.mkdir()
    return folder


def _run(books: Path, command: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        command, shell=True, cwd=books, stdin=subprocess.DEVNULL, capture_output=True, text=True, check=False
    )


def _asked(books: Path, statement: str, *options: str) -> dict[str, Any]:
    words = ["bea", "--json", "add", "balance", "--date", DAY, "-a", "Assets:F", "--amount", statement, *options]
    result = _run(books, shlex.join(words))
    assert result.returncode == 1, result.stdout + result.stderr
    error: dict[str, Any] = json.loads(result.stderr)["error"]
    return error


def _commands(details: list[str]) -> list[str]:
    return [found[1] for line in details if (found := COMMAND.search(line))]


def _legs(command: str) -> list[str]:
    words = shlex.split(command)
    return [words[at + 1] for at, word in enumerate(words) if word == "-p"]


def _follow(books: Path, commands: list[str], *filled: tuple[str, str]) -> None:
    for command in commands:
        for hole, value in filled:
            command = command.replace(hole, value)
        result = _run(books, command)
        assert result.returncode == 0, f"{command}\n{result.stdout}{result.stderr}"
        assert "Added 1" in result.stdout


def _booked(books: Path, day: str = DAY) -> dict[str, dict[str, D]]:
    """What each account holds when `day` starts, units and what they cost, by commodity and currency."""
    entries, errors, _ = loader.load_file(str(books / "main.bean"))
    assert [error.message for error in errors] == []
    held: dict[str, dict[str, D]] = defaultdict(lambda: defaultdict(D))
    for entry in entries:
        if isinstance(entry, Transaction) and entry.date < datetime.date.fromisoformat(day):
            for posting in entry.postings:
                held[posting.account][posting.units.currency] += posting.units.number
                if posting.cost is not None:
                    held[posting.account][f"at {posting.cost.currency}"] += posting.units.number * posting.cost.number
    return held


@dataclass(frozen=True)
class Gap:
    """Books, the units a statement shows, and the postings that must record the difference."""

    name: str
    body: str
    statement: str
    legs: tuple[str, ...]  # without the source's
    cost: str  # what the source takes
    says: str  # how the lots were chosen
    booking: str = ""
    source: str = "Expenses:Fees"
    date: str = "2024-03-30"
    options: tuple[str, ...] = ()


OLDEST = "reduces a lot, the oldest that covers them (name another if the statement does): "
IN_TURN = "reduces the lots, oldest first, since no one lot covers them (name others if the statement does): "
GAPS = [
    Gap("two lots", TWO, "19.877", ("Assets:F -0.123 X {40.00 USD, 2024-01-10}",), "4.92 USD", OLDEST),
    Gap(
        "more than the oldest lot holds",
        _buy("2024-01-10", "2", "40.00 USD") + _buy("2024-02-10", "10", "42.00 USD"),
        "9",
        ("Assets:F -3 X {42.00 USD, 2024-02-10}",),
        "126.00 USD",
        OLDEST,
    ),
    Gap(
        "more than any lot holds",
        TWO,
        "7",
        ("Assets:F -10 X {40.00 USD, 2024-01-10}", "Assets:F -3 X {42.00 USD, 2024-02-10}"),
        "526.00 USD",
        IN_TURN,
    ),
    Gap(
        "thirty monthly lots",
        "".join(_buy(str(day), "1", f"{number + 10}.00 USD") for number, day in enumerate(MONTHS)).replace(
            "2024-01-01 open", "2021-01-01 open"
        ),
        "6.5",
        tuple(
            f"Assets:F -{'0.5' if number == 29 else '1'} X {{{number + 10}.00 USD, {MONTHS[number]}}}"
            for number in range(30)
        ),
        "715.500 USD",
        IN_TURN,
    ),
    Gap("one lot", _buy("2024-01-10", "10", "40.00 USD"), "9", ("Assets:F -1 X {}",), "40.00 USD", "reduces a lot: "),
    Gap(
        "one lot, partly sold later",
        _buy("2024-01-10", "10", "40.00 USD") + _sell("2024-05-01", "Assets:F -4 X {}"),
        "7",
        ("Assets:F -3 X {}",),
        "120.00 USD",
        "reduces a lot: ",
    ),
    Gap("the whole holding", TWO, "0", ("Assets:F -20 X {}",), "820.00 USD", "reduces the lots: "),
    Gap("FIFO", TWO, "8", ("Assets:F -12 X {}",), "484.00 USD", "reduces the lots: ", booking="FIFO"),
    Gap("LIFO", TWO, "8", ("Assets:F -12 X {}",), "500.00 USD", "reduces the lots: ", booking="LIFO"),
    Gap("HIFO", TWO, "19", ("Assets:F -1 X {}",), "42.00 USD", "reduces a lot: ", booking="HIFO"),
    Gap("NONE", TWO, "19", ("Assets:F -1 X {40.00 USD, 2024-01-10}",), "40.00 USD", OLDEST, booking="NONE"),
    Gap(
        "NONE, the whole holding",
        TWO,
        "0",
        ("Assets:F -10 X {40.00 USD, 2024-01-10}", "Assets:F -10 X {42.00 USD, 2024-02-10}"),
        "820.00 USD",
        "reduces the lots: ",
        booking="NONE",
    ),
    Gap(
        "STRICT_WITH_SIZE, a lot of that size",
        _buy("2024-01-10", "10", "40.00 USD") + _buy("2024-02-10", "3", "50.00 USD"),
        "10",
        ("Assets:F -3 X {}",),
        "150.00 USD",
        "reduces a lot, the one of that size (name another if the statement does): ",
        booking="STRICT_WITH_SIZE",
    ),
    Gap(
        "STRICT_WITH_SIZE, no lot of that size",
        TWO,
        "18",
        ("Assets:F -2 X {40.00 USD, 2024-01-10}",),
        "80.00 USD",
        OLDEST,
        booking="STRICT_WITH_SIZE",
    ),
    Gap(
        "alike but for a label with quotes",
        _buy("2024-01-10", "10", QUOTED) + _buy("2024-01-10", "10", "40.00 USD"),
        "19",
        (f"Assets:F -1 X {{{QUOTED}}}",),
        "40.00 USD",
        OLDEST,
    ),
    Gap(
        "only the lot with no label covers them",
        _buy("2024-01-10", "1", QUOTED) + _buy("2024-01-10", "10", "40.00 USD"),
        "7",
        (f"Assets:F -1 X {{{QUOTED}}}", "Assets:F -3 X {40.00 USD, 2024-01-10}"),
        "160.00 USD",
        "reduces the lots, oldest first, since the one that covers them has no label to tell it from one like it (name",
    ),
    Gap(
        "the labeled twin is sold later",
        _buy("2024-01-10", "5", QUOTED)
        + _buy("2024-01-10", "10", "40.00 USD")
        + _buy("2024-02-10", "10", "42.00 USD")
        + _sell("2024-05-01", f"Assets:F -5 X {{{QUOTED}}}"),
        "24",
        ("Assets:F -1 X {42.00 USD, 2024-02-10}",),
        "42.00 USD",
        "reduces a lot, the oldest that covers them and that no later entry counts on (name another if",
    ),
    Gap(
        "NONE, the labeled twin is sold later",
        _buy("2024-01-10", "5", QUOTED)
        + _buy("2024-01-10", "10", "40.00 USD")
        + _sell("2024-05-01", f"Assets:F -5 X {{{QUOTED}}}"),
        "14",
        ("Assets:F -1 X {40.00 USD, 2024-01-10}",),
        "40.00 USD",
        "reduces a lot, the oldest that covers them and that no later entry counts on (name another if",
        booking="NONE",
    ),
    Gap(
        "the oldest lot is sold later",
        TWO + _sell("2024-05-01", "Assets:F -10 X {40.00 USD}"),
        "19",
        ("Assets:F -1 X {42.00 USD, 2024-02-10}",),
        "42.00 USD",
        "reduces a lot, the oldest that covers them and that no later entry counts on (name another if",
    ),
    Gap(
        "FIFO, the oldest lot is sold later",
        TWO + _sell("2024-05-01", "Assets:F -10 X {40.00 USD}"),
        "19",
        ("Assets:F -1 X {42.00 USD, 2024-02-10}",),
        "42.00 USD",
        "reduces a lot, the oldest that covers them and that no later entry counts on (name another if",
        booking="FIFO",
    ),
    Gap(
        "no one lot that is not sold later covers them",
        TWO + _buy("2024-02-20", "2", "43.00 USD") + _sell("2024-05-01", "Assets:F -9 X {40.00 USD}"),
        "11",
        ("Assets:F -1 X {40.00 USD, 2024-01-10}", "Assets:F -10 X {42.00 USD, 2024-02-10}"),
        "460.00 USD",
        "reduces the lots, oldest first, since no one lot that no later entry counts on covers them (name others if",
    ),
    Gap(
        "two accounts under it",
        SUBS,
        "19",
        ("Assets:F:Pre -1 X {}",),
        "40.00 USD",
        "reduces a lot, the oldest that covers them (name another lot or account if the statement does): ",
    ),
    Gap(
        "more than either account holds",
        SUBS,
        "5",
        ("Assets:F:Pre -10 X {}", "Assets:F:Roth -5 X {}"),
        "610.00 USD",
        "reduces the lots, oldest first, since no one lot covers them (name another lot or account if the statement",
    ),
    Gap(
        "all that one of the accounts holds",
        SUBS + _buy("2024-01-11", "2", "41.00 USD", "Assets:F:Pre"),
        "10",
        ("Assets:F:Pre -12 X {}",),
        "482.00 USD",
        "reduces the lots, all that Assets:F:Pre holds (name another lot or account if the statement does): ",
    ),
    Gap(
        "only the newer account has a lot that covers them",
        SUBS.replace("10 X {40.00 USD}", "2 X {40.00 USD}") + _buy("2024-01-11", "2", "41.00 USD", "Assets:F:Pre"),
        "11",
        ("Assets:F:Roth -3 X {}",),
        "126.00 USD",
        "reduces a lot, the oldest that covers them (name another lot or account if the statement does): ",
    ),
    Gap(
        "one account is closed by then",
        SUBS + "\n2024-03-01 close Assets:F:Pre\n",
        "19",
        ("Assets:F:Roth -1 X {}",),
        "42.00 USD",
        "reduces a lot, the oldest that covers them and that no later entry counts on (name another lot or account if",
    ),
    Gap(
        "the only account with lots is closed by then",
        _buy("2024-01-10", "10", "40.00 USD", "Assets:F:Pre") + "\n2024-03-01 close Assets:F:Pre\n",
        "9",
        ("Assets:F:Pre -1 X {}",),
        "40.00 USD",
        "reduces a lot: ",
        date="2024-03-01",
    ),
    Gap(
        "one account is asserted later",
        SUBS + "\n2024-05-01 balance Assets:F:Pre  10 X\n",
        "19",
        ("Assets:F:Roth -1 X {}",),
        "42.00 USD",
        "reduces a lot, the oldest that covers them and that no later entry counts on (name another lot or account if",
    ),
    Gap(
        "one account does not implement its booking",
        SUBS.replace("Assets:F:Pre", "Assets:F"),
        "19",
        ("Assets:F:Roth -1 X {}",),
        "42.00 USD",
        "reduces a lot, the oldest that covers them (name another lot or account if the statement does): ",
        booking="AVERAGE",
    ),
    Gap(
        "costed in two currencies",
        _buy("2024-01-10", "10", "40.00 USD") + _buy("2024-02-10", "10", "38.00 EUR"),
        "5",
        ("Assets:F -10 X {40.00 USD, 2024-01-10}", "Assets:F -5 X {38.00 EUR, 2024-02-10}"),
        "400.00 USD, 190.00 EUR",
        "reduces the lots, oldest first (name others if the statement does): ",
        booking="FIFO",
    ),
    Gap(
        "one lot beside a fund costed in another currency",
        _buy("2024-01-10", "10", "40.00 USD") + _buy("2024-01-05", "3", "9.00 EUR").replace(" X ", " Y "),
        "9",
        ("Assets:F -1 X {40.00 USD, 2024-01-10}",),
        "40.00 USD",
        "reduces a lot: ",
    ),
    Gap(
        "units with no cost beside the lots",
        _buy("2024-01-10", "10", "40.00 USD") + _buy("2024-02-10", "5"),
        "3",
        ("Assets:F -10 X {40.00 USD, 2024-01-10}", "Assets:F -2 X"),
        "400.00 USD, 2 X",
        "reduces a lot and takes 2 held with no cost: ",
    ),
    Gap(
        "lots that cost nothing",
        _buy("2024-01-10", "10", "0 USD") + _buy("2024-01-11", "10", "0 USD"),
        "19",
        ("Assets:F -1 X {0 USD, 2024-01-10}",),
        "0 USD",
        OLDEST,
    ),
    Gap(
        "a cost divided out of a total",
        '\n2024-01-10 * "Buy"\n  Assets:F  3 X {{100.00 USD}}\n  Assets:Cash  -100.00 USD\n' + TWO,
        "22",
        ("Assets:F -1 X {33.33333333333333333333333333 USD, 2024-01-10}",),
        "33.33333333333333333333333333 USD",
        OLDEST,
    ),
    Gap(
        "a short, bought back",
        SHORT,
        "-12",
        ("Assets:F 2 X {40.00 USD, 2024-01-10}",),
        "-80.00 USD",
        "buys back a short lot, the oldest that covers them (name another if the statement does): ",
    ),
    Gap(
        "a short of one lot",
        _buy("2024-01-10", "-10", "40.00 USD"),
        "-9",
        ("Assets:F 1 X {40.00 USD, 2024-01-10}",),
        "-40.00 USD",
        "buys back a short lot: ",
    ),
    Gap(
        "a lot booked later that day in another file",
        '\ninclude "late.bean"\n' + _buy("2024-01-10", "1", "40.00 USD"),
        "9",
        ("Assets:F -1 X {}",),
        "40.00 USD",
        "reduces a lot: ",
    ),
    Gap(
        "from the day given with --pad-date",
        TWO,
        "19",
        ("Assets:F -1 X {}",),
        "40.00 USD",
        "reduces a lot: ",
        date="2024-01-20",
        options=("--pad-date", "2024-01-20"),
    ),
    Gap(
        "too few there on the day given with --pad-date",
        TWO,
        "9",
        ("Assets:F -10 X {40.00 USD, 2024-01-10}", "Assets:F -1 X {42.00 USD, 2024-02-10}"),
        "442.00 USD",
        IN_TURN,
        options=("--pad-date", "2024-01-20"),
    ),
    *(
        Gap(
            f"from {source}",
            TWO,
            "19",
            ("Assets:F -1 X {40.00 USD, 2024-01-10}",),
            "40.00 USD",
            OLDEST,
            source=source,
        )
        for source in ("Equity:Opening", "Income:Salary")
    ),
]


@pytest.mark.parametrize("gap", GAPS, ids=[gap.name for gap in GAPS])
def test_the_commands_for_units_that_left_run_as_printed(books: Path, gap: Gap) -> None:
    text = _books(gap.body, gap.booking).replace("2024-01-01 open", "2021-01-01 open")
    (books / "main.bean").write_text(text)
    if "late.bean" in gap.body:
        (books / "late.bean").write_text("\n" * 200 + _buy("2024-03-30", "9", "50.00 USD"))
    before = _booked(books)

    error = _asked(books, f"{gap.statement} X", "--pad-from", gap.source, *gap.options)

    assert (books / "main.bean").read_text() == text
    record, assertion = error["details"]
    left = sum((own["X"] for name, own in before.items() if name.startswith("Assets:F")), D(0)) - D(gap.statement)
    verb = "missing from the books" if left < 0 else "that left"
    assert record.startswith(f"Record the {abs(left):f} X {verb} as a transaction that {gap.says}")
    assert assertion.startswith("Then assert the balance without --pad-from: bea add balance ")
    commands = _commands(error["details"])
    assert len(commands) == 2
    assert f" --date {gap.date} " in commands[0]
    *legs, source = _legs(commands[0])
    assert (tuple(legs), source.split()[0]) == (gap.legs, gap.source)

    _follow(books, commands)

    after = _booked(books)
    assert sum((own["X"] for name, own in after.items() if name.startswith("Assets:F")), D(0)) == D(gap.statement)
    for amount in gap.cost.split(", "):
        number, currency = amount.split()
        assert after[gap.source][currency] - before[gap.source][currency] == D(number)
    lots = sum((own["at USD"] for name, own in after.items() if name.startswith("Assets:F")), D(0))
    was = sum((own["at USD"] for name, own in before.items() if name.startswith("Assets:F")), D(0))
    basis = sum((D(amount.split()[0]) for amount in gap.cost.split(", ") if amount.endswith("USD")), D(0))
    assert was - lots == pytest.approx(basis, abs=D("1e-20"))


FILLED = (("COST", "41.00"), ("PRICE", "41.00"), ("YYYY-MM-DD", "2024-01-05"))


@pytest.mark.parametrize(
    ("body", "statement", "legs", "says", "options"),
    [
        (TWO, "21", ("Assets:F 1 X {COST USD, YYYY-MM-DD}",),
         "Record the missing X as a transaction, filling in their cost and acquisition date: ", ()),
        (TWO, "21", ("Assets:F 1 X {COST USD, YYYY-MM-DD}",),
         "Record the missing X as a transaction, filling in their cost and acquisition date, which is 2024-01-20 or "
         "earlier: ", ("--pad-date", "2024-01-20")),
        (SUBS, "21", ("Assets:F:Roth 1 X {COST USD, YYYY-MM-DD}",),
         "Record the missing X as a transaction, filling in their cost and acquisition date (name another account if "
         "the statement does): ", ()),
        (SUBS + "\n2024-03-01 close Assets:F:Roth\n", "21", ("Assets:F:Roth 1 X {COST USD, YYYY-MM-DD}",),
         "Record the missing X as a transaction, filling in their cost and acquisition date, which is 2024-03-01 or "
         "earlier (name another account if the statement does): ", ()),
        (SHORT, "3", ("Assets:F 10 X {40.00 USD, 2024-01-10}", "Assets:F 4 X {50.00 USD, 2024-02-10}",
                      "Assets:F 3 X {COST USD, YYYY-MM-DD}"),
         "Record the 17 X missing from the books as a transaction that buys back the short lots and adds the other 3, "
         "filling in their cost and acquisition date: ", ()),
        (TWO, "-3", ("Assets:F -10 X {40.00 USD, 2024-01-10}", "Assets:F -10 X {42.00 USD, 2024-02-10}",
                     "Assets:F -3 X {PRICE USD}"),
         "Record the 23 X that left as a transaction that reduces the lots and sells 3 short, filling in their price: ",
         ()),
    ],
    ids=["missing", "missing, dated earlier", "missing, two accounts", "missing, closed", "short to long", "to short"],
)  # fmt: skip
def test_what_only_the_statement_knows_is_the_only_thing_to_fill_in(
    books: Path, body: str, statement: str, legs: tuple[str, ...], says: str, options: tuple[str, ...]
) -> None:
    (books / "main.bean").write_text(_books(body))

    error = _asked(books, f"{statement} X", "--pad-from", "Expenses:Fees", *options)

    assert error["details"][0].startswith(says + "bea add transaction ")
    commands = _commands(error["details"])
    assert tuple(_legs(commands[0])) == (*legs, "Expenses:Fees")
    _follow(books, commands, *FILLED)
    held = _booked(books)
    assert sum((own["X"] for name, own in held.items() if name.startswith("Assets:F")), D(0)) == D(statement)


def test_the_note_the_owner_reads_in_the_terminal_is_the_command_to_run(books: Path) -> None:
    (books / "main.bean").write_text(_books(TWO))

    result = _run(books, f"bea add balance --date {DAY} -a Assets:F --amount '19.877 X' --pad-from Expenses:Fees")

    assert (result.returncode, result.stdout) == (1, "")
    _, record, assertion = result.stderr.splitlines()
    assert record == (
        "  Record the 0.123 X that left as a transaction that reduces a lot, the oldest that covers them (name another "
        "if the statement does): bea add transaction --date 2024-03-30 'X missing from the statement' "
        "-p 'Assets:F -0.123 X {40.00 USD, 2024-01-10}' -p Expenses:Fees"
    )
    _follow(books, _commands([record, assertion]))


def test_an_account_that_holds_the_shares_gets_the_lots_themselves(books: Path) -> None:
    """A pad moves units between its accounts: from one that holds the commodity, the lot keeps its cost and date."""
    (books / "main.bean").write_text(_books(HOLDS_X + TWO))

    error = _asked(books, "7 X", "--pad-from", "Assets:Other")

    assert error["details"][0].startswith(
        "Record the 13 X that left as a transfer to Assets:Other of the lots, oldest first, since no one lot covers "
        "them (name others if the statement does): "
    )
    commands = _commands(error["details"])
    assert _legs(commands[0]) == [
        "Assets:F -10 X {40.00 USD, 2024-01-10}",
        "Assets:Other 10 X {40.00 USD, 2024-01-10}",
        "Assets:F -3 X {42.00 USD, 2024-02-10}",
        "Assets:Other 3 X {42.00 USD, 2024-02-10}",
    ]
    _follow(books, commands)
    held = _booked(books)
    assert (held["Assets:Other"]["X"], held["Assets:Other"]["at USD"]) == (D(14), D("565.00"))


def test_shares_missing_come_from_the_account_that_holds_them(books: Path) -> None:
    (books / "main.bean").write_text(_books(HOLDS_X + TWO))

    error = _asked(books, "21 X", "--pad-from", "Assets:Other")

    assert error["details"][0].startswith(
        "Record the 1 X missing from the books as a transfer from Assets:Other of a lot: "
    )
    commands = _commands(error["details"])
    assert _legs(commands[0]) == ["Assets:Other -1 X {39.00 USD, 2024-01-02}", "Assets:F 1 X {39.00 USD, 2024-01-02}"]
    _follow(books, commands)


def test_more_missing_than_the_other_account_holds_is_a_purchase(books: Path) -> None:
    (books / "main.bean").write_text(_books(HOLDS_X + TWO))

    error = _asked(books, "23 X", "--pad-from", "Assets:Other")

    commands = _commands(error["details"])
    assert _legs(commands[0]) == ["Assets:F 3 X {COST USD, YYYY-MM-DD}", "Assets:Other"]
    _follow(books, commands, *FILLED)


def test_cash_that_takes_what_the_units_cost_is_said_to(books: Path) -> None:
    (books / "main.bean").write_text(_books(TWO))

    error = _asked(books, "19 X", "--pad-from", "Assets:Cash")

    note, record, _ = error["details"]
    assert note == (
        "The transaction books what the units cost into Assets:Cash, as a sale at cost would. For a fee, name an "
        "expense account instead; for a sale, add its price, its proceeds and an income account."
    )
    assert _legs(record) == ["Assets:F -1 X {40.00 USD, 2024-01-10}", "Assets:Cash"]
    _follow(books, _commands(error["details"]))


NOTHING = "The ledger takes no transaction that records the 1 X that left: correct what it reports, then try again."


@pytest.mark.parametrize(
    ("body", "booking", "source", "reason"),
    [
        (TWO, "", "Expenses:Nope", "Invalid reference to unknown account 'Expenses:Nope'"),
        (TWO, "", "Expenses:Shares", "Invalid currency USD for account 'Expenses:Shares'"),
        (TWO.replace("42.00 USD", "42.00 EUR"), "FIFO", "Expenses:Nope", "unknown account 'Expenses:Nope'"),
        (
            TWO + _sell("2024-05-01", "Assets:F -10 X {40.00 USD}"),
            "",
            "Expenses:Nope",
            "unknown account 'Expenses:Nope'",
        ),
        (TWO, "AVERAGE", "Expenses:Fees", "edit that account's open directive to use FIFO, LIFO, HIFO, STRICT or NONE"),
        (TWO + "\n2024-05-01 balance Assets:F  20 X\n", "", "Expenses:Fees", "expected 20 X != accumulated 19 X"),
        (
            TWO + _sell("2024-05-01", "Assets:F -20 X {}"),
            "",
            "Expenses:Fees",
            'main.bean:21: Ambiguous matches for "-20 X {}"',
        ),
    ],
    ids=[
        "source not open",
        "source of another currency",
        "source not open, two currencies",
        "source not open, one lot sold later",
        "AVERAGE",
        "asserted later",
        "sold later",
    ],
)
def test_books_that_take_no_such_transaction_say_why_and_print_none(
    books: Path, body: str, booking: str, source: str, reason: str
) -> None:
    text = _books(body, booking)
    (books / "main.bean").write_text(text)

    error = _asked(books, "19 X", "--pad-from", source)

    assert error["message"].endswith("Nothing was written.")
    assert error["details"][0] == NOTHING
    assert reason in error["details"][1]
    assert not any("add transaction --date" in command for command in _commands(error["details"]))
    assert (books / "main.bean").read_text() == text


def test_a_source_not_open_is_reported_beside_a_lot_that_cost_nothing(books: Path) -> None:
    (books / "main.bean").write_text(_books(_buy("2024-01-10", "10", "0 USD")))

    error = _asked(books, "11 X", "--pad-from", "Expenses:Nope")

    assert error["details"][0] == (
        "The ledger takes no transaction that records the 1 X that are missing from the books at, for example, 1 USD: "
        "correct what it reports, then try again."
    )
    assert "Invalid reference to unknown account 'Expenses:Nope'" in error["details"][1]


@pytest.mark.parametrize("staged", [False, True], ids=["used", "staged"])
def test_a_pad_in_the_books_gets_commands_that_run(books: Path, staged: bool) -> None:
    """The transaction is dated before the assertion: the lots are not there on the pad's own day."""
    pad = "2024-01-01 pad Assets:F Equity:Opening\n"
    used = "" if staged else "2024-02-01 balance Assets:F  5.00 USD\n"
    ledger = books / "main.bean"
    ledger.write_text(_books(TWO) + "\n" + pad + used)

    error = _asked(books, "19 X")

    *first, record, again = error["details"]
    assert len(first) == staged and all(line.startswith("First delete the pad at ") for line in first)
    assert _legs(record) == ["Assets:F -1 X {40.00 USD, 2024-01-10}", "Equity:Opening"]
    assert again.startswith("Then assert the balance again: bea add balance ")
    if staged:
        ledger.write_text(ledger.read_text().replace(pad, ""))
    _follow(books, _commands(error["details"]))


def test_the_commands_repeat_the_file_the_write_goes_to(books: Path) -> None:
    (books / "main.bean").write_text(_books('\ninclude "fund.bean"\n'))
    (books / "fund.bean").write_text(TWO)

    error = _asked(books, "19 X", "--pad-from", "Expenses:Fees", "--into", "fund.bean")

    commands = _commands(error["details"])
    assert all(command.endswith(" --into fund.bean") for command in commands) and len(commands) == 2
    _follow(books, commands)
    assert "missing from the statement" in (books / "fund.bean").read_text()
    assert f"{DAY} balance" in (books / "fund.bean").read_text()


def test_a_ledger_with_errors_gets_commands_that_allow_them_only_when_asked(books: Path) -> None:
    ledger = books / "main.bean"
    ledger.write_text(_books(TWO + "\n2024-02-20 balance Assets:Cash  5.00 USD\n"))

    refused = _asked(books, "19 X", "--pad-from", "Expenses:Fees")
    allowed = _asked(books, "19 X", "--pad-from", "Expenses:Fees", "--allow-errors")

    assert refused["details"][0] == NOTHING
    commands = _commands(allowed["details"])
    assert all(command.endswith(" --allow-errors") for command in commands) and len(commands) == 2
    _follow(books, commands)


def test_raw_mode_where_pads_insert_nothing_is_not_refused(books: Path) -> None:
    (books / "main.bean").write_text('option "plugin_processing_mode" "raw"\n' + _books(TWO))

    result = _run(books, f"bea add balance --date {DAY} -a Assets:F --amount '19 X' --pad-from Expenses:Fees")

    assert result.returncode == 0, result.stderr
    assert "in lots at cost" not in result.stdout + result.stderr


def test_a_later_assertion_that_fails_already_keeps_no_lot(books: Path) -> None:
    (books / "main.bean").write_text(_books(SUBS + "\n2024-05-01 balance Assets:F:Pre  99 X\n"))

    error = _asked(books, "19 X", "--pad-from", "Expenses:Fees", "--allow-errors")

    commands = _commands(error["details"])
    assert _legs(commands[0]) == ["Assets:F:Pre -1 X {}", "Expenses:Fees"]
    _follow(books, commands)


def test_a_cost_with_more_places_than_a_number_can_take_is_no_crash(books: Path) -> None:
    """Its currency's usual precision is then finer than 28 digits leave a larger cost."""
    long = "39.37404650284965235417879755"
    body = _buy("2024-01-10", "8", f"{long} USD") + _buy("2024-01-11", "9", f"{long} USD")
    body += '\n2024-02-10 * "Buy"\n  Assets:F  7 X {{1000 USD}}\n  Income:Salary\n'
    (books / "main.bean").write_text(_books(body))

    error = _asked(books, "23 X", "--pad-from", "Expenses:Fees")

    assert "7 X {142.8571428571428571428571429 USD, 2024-02-10}" in error["message"]
    commands = _commands(error["details"])
    assert _legs(commands[0]) == [f"Assets:F -1 X {{{long} USD, 2024-01-10}}", "Expenses:Fees"]
    _follow(books, commands)


IMPORTER = """
import datetime
from decimal import Decimal as D
from beancount.core import amount, data, position

def lot(filepath, day, number, cost):
    spec = position.CostSpec(D(cost), None, "USD", None, None, None)
    return data.Transaction(data.new_metadata(filepath, 1), datetime.date.fromisoformat(day), "*", None, "Buy",
        frozenset(), frozenset(), [
            data.Posting("Assets:F", amount.Amount(D(number), "X"), spec, None, None, None),
            data.Posting("Assets:Cash", amount.Amount(-D(number) * D(cost), "USD"), None, None, None, None),
        ])

class Statement:
    name = "gap-statement"
    def identify(self, filepath): return True
    def account(self, filepath): return "Assets:F"
    def extract(self, filepath, existing):
        rows = open(filepath).read().split()
        lots = [lot(filepath, *row.split(",")) for row in rows[1:] if row != "pad"]
        day, number = rows[0].split(",")
        if "pad" in rows:
            before = datetime.date(2024, 3, 30)
            lots.append(data.Pad(data.new_metadata(filepath, 8), before, "Assets:F", "Expenses:Fees"))
        return [*lots, data.Balance(data.new_metadata(filepath, 9), datetime.date.fromisoformat(day), "Assets:F",
                                    amount.Amount(D(number), "X"), None, None)]

CONFIG = [Statement()]
"""
USED_PAD = "\n2024-01-01 pad Assets:F Equity:Opening\n2024-02-01 balance Assets:F  5.00 USD\n"


def _import(books: Path) -> tuple[int, str]:
    """The exit code of importing the statement, and why its balance is blocked."""
    (books / "gap_importer.py").write_text(IMPORTER)
    result = _run(books, "bea --json import statement.gap --config gap_importer.py --apply")
    if result.returncode == 0:
        return 0, ""
    rows = json.loads(result.stderr)["error"]["result"]["rows"]
    return result.returncode, str(next(row["reason"] for row in rows if row.get("status") == "blocked"))


def _in_line(reason: str) -> list[str]:
    """The commands in a row's reason, which runs on in one line."""
    return [found.strip() for found in re.findall(r"(bea add .*?)(?= Then | Have |$)", reason)]


def test_an_imported_balance_names_the_lot_and_then_imports(books: Path) -> None:
    (books / "main.bean").write_text(_books(TWO + USED_PAD))
    (books / "statement.gap").write_text(f"{DAY},19\n")

    code, reason = _import(books)

    assert code == 4
    commands = _in_line(reason)
    assert _legs(commands[0]) == ["Assets:F -1 X {40.00 USD, 2024-01-10}", "Equity:Opening"]
    assert commands[1].startswith("bea add balance ") and " Then assert the balance again: " in reason
    _follow(books, commands)
    assert _import(books) == (0, "")


def test_a_pad_the_importer_adds_itself_is_to_be_left_out(books: Path) -> None:
    (books / "main.bean").write_text(_books(TWO))
    (books / "statement.gap").write_text(f"{DAY},19\npad\n")

    code, reason = _import(books)

    assert code == 4
    assert reason.endswith("Have the importer leave that pad out: the books then hold the balance without it.")
    commands = _in_line(reason)
    assert _legs(commands[0]) == ["Assets:F -1 X {40.00 USD, 2024-01-10}", "Expenses:Fees"]
    _follow(books, commands)
    (books / "statement.gap").write_text(f"{DAY},19\n")
    assert _import(books) == (0, "")


def test_an_import_that_brings_another_lot_names_the_one_in_the_books(books: Path) -> None:
    """`{}` books against the only lot, and is ambiguous once the import adds its own."""
    (books / "main.bean").write_text(_books(_buy("2024-01-10", "10", "40.00 USD") + USED_PAD))
    (books / "statement.gap").write_text(f"{DAY},14\n2024-03-01,5,41.00\n")

    code, reason = _import(books)

    assert code == 4
    (command,) = _in_line(reason)
    assert _legs(command) == ["Assets:F -1 X {40.00 USD, 2024-01-10}", "Equity:Opening"]
    assert reason.endswith("Then import the file again.")
    _follow(books, [command])
    assert _import(books) == (0, "")
    assert _booked(books)["Assets:F"]["X"] == D(14)


def test_an_import_missing_more_than_the_other_account_holds_is_a_purchase(books: Path) -> None:
    """Nothing asserts the balance before the rest is imported, so a transfer of too few units would go unseen."""
    pad = USED_PAD.replace("Equity:Opening", "Assets:Other")
    (books / "main.bean").write_text(_books(HOLDS_X + _buy("2024-01-10", "10", "40.00 USD") + pad))
    (books / "statement.gap").write_text(f"{DAY},19\n2024-03-01,5,41.00\n")

    code, reason = _import(books)

    assert code == 4
    (command,) = _in_line(reason)
    assert _legs(command) == ["Assets:F 4 X {COST USD, YYYY-MM-DD}", "Assets:Other"]
    _follow(books, [command], *FILLED)
    assert _import(books) == (0, "")
    assert _booked(books)["Assets:F"]["X"] == D(19)


def test_an_import_that_brings_the_only_lot_asserts_the_balance_after_it(books: Path) -> None:
    (books / "main.bean").write_text(_books(USED_PAD))
    (books / "statement.gap").write_text(f"{DAY},4\n2024-03-01,5,41.00\n")

    code, reason = _import(books)

    assert code == 4
    assert "Leave this row out, import the rest, then assert the balance to be told the lot to reduce: " in reason
    (command,) = _in_line(reason)
    # The rest, then the assertion, which names the lot now that it is in the books.
    (books / "main.bean").write_text(_books(USED_PAD + _buy("2024-03-01", "5", "41.00 USD")))
    told = _run(books, command.replace("bea add", "bea --json add"))
    details = json.loads(told.stderr)["error"]["details"]
    assert _legs(_commands(details)[0]) == ["Assets:F -1 X {}", "Equity:Opening"]
    _follow(books, _commands(details))
