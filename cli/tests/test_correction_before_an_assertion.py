"""A transaction that stands before a balance assertion is put right by one batch, and the refusal says so (w1/805).

`bea update` changes no date, payee, price, amount or lot, so such a mistake is
taken back and entered again. Each half alone breaks the assertion, and the
advice for an entry that is late or there twice ("leave it out", "date it on
the assertion's day or later") left a sale undone in August whose right form
could no longer be added in June. The refusal now names the transaction that
the write turns round or may replace, and the batch that puts it right; the
old advice stays beside it, because a refund looks the same as an undoing.
"""

from __future__ import annotations

import json
import re
import shlex
from pathlib import Path

import pytest
from click.testing import Result
from typer.testing import CliRunner

from cli.main import app

runner = CliRunner()

OPENED = """\
option "operating_currency" "USD"
2024-01-01 open Assets:Checking USD
2024-01-01 open Assets:Savings USD
2024-01-01 open Assets:Broker
2024-01-01 open Income:Gains USD
2024-01-01 open Expenses:Food
2024-01-01 open Expenses:Rent USD
2024-01-01 open Equity:Opening-Balances USD
2026-01-01 * "Opening"
  Assets:Checking  5000.00 USD
  Equity:Opening-Balances
2026-01-05 * "Buy"
  Assets:Broker     10 VTI {200.00 USD}
  Assets:Checking  -2000.00 USD
2026-02-05 * "Buy"
  Assets:Broker     10 VTI {210.00 USD}
  Assets:Checking  -2100.00 USD
"""
SOLD = """\
2026-06-10 * "Sell"
  Assets:Broker    -10 VTI {200.00 USD, 2026-01-05} @ 220.00 USD
  Assets:Checking   2200.00 USD
  Income:Gains
"""
CAFE = """\
2026-06-20 * "Cafe"
  Assets:Checking  -20.00 USD
  Expenses:Food     20.00 USD
"""
BOOKS = f"{OPENED}{SOLD}{CAFE}2026-07-01 balance Assets:Checking  3080.00 USD\n"


def _rents(*months: int) -> str:
    rents = (
        f'2026-0{month}-01 * "Landlord" "Rent"\n  Assets:Checking  -100.00 USD\n  Expenses:Rent  100.00 USD\n'
        for month in months
    )
    return f"{OPENED}{''.join(rents)}2026-07-01 balance Assets:Checking  {900 - 100 * len(months)}.00 USD\n"


RENTS = _rents(1, 2, 3, 4, 5, 6)

FIRST, SECOND = "{200.00 USD, 2026-01-05}", "{210.00 USD, 2026-02-05}"
SALE_BACK = [f"Assets:Broker 10 VTI {FIRST} @ 220.00 USD", "Assets:Checking -2200.00 USD", "Income:Gains"]
RIGHT_SALE = [f"Assets:Broker -10 VTI {SECOND} @ 220.00 USD", "Assets:Checking 2200.00 USD", "Income:Gains"]
CAFE_BACK = ["Assets:Checking 20.00 USD", "Expenses:Food -20.00 USD"]
CAFE_AGAIN = ["Assets:Checking -20.00 USD", "Expenses:Food 20.00 USD"]
RENT_BACK = ["Assets:Checking 100.00 USD", "Expenses:Rent -100.00 USD"]

Entry = tuple[str, str, list[str]]
UNDO: Entry = ("Undo: wrong lot", "2026-06-10", SALE_BACK)
RIGHT: Entry = ("Sell", "2026-06-10", RIGHT_SALE)


def _books(tmp_path: Path, text: str = BOOKS, **more: str) -> Path:
    for name, other in more.items():
        (tmp_path / f"{name}.bean").write_text(other)
    ledger = tmp_path / "main.bean"
    ledger.write_text(text)
    return ledger


def _row(entry: Entry) -> dict[str, object]:
    narration, date, legs = entry
    postings = [
        {"account": a, **({"amount": amount} if amount else {})} for a, _, amount in (x.partition(" ") for x in legs)
    ]
    return {"date": date, "narration": narration, "postings": postings}


def _add(ledger: Path, entry: Entry, *flags: str, json_output: bool = False) -> Result:
    narration, date, legs = entry
    argv = ["--json"] if json_output else []
    argv += ["--file", str(ledger), "add", "transaction", narration, "--date", date]
    for leg in legs:
        argv += ["--posting", leg]
    return runner.invoke(app, [*argv, *flags])


def _batch(ledger: Path, *entries: Entry, flags: tuple[str, ...] = ()) -> Result:
    argv = ["--file", str(ledger), "add", "transactions", "--from", "-", *flags]
    return runner.invoke(app, argv, input=json.dumps([_row(entry) for entry in entries]))


def _told(ledger: Path, result: Result) -> str | None:
    """What a refusal says of a correction, or None, with the paths as names."""
    assert result.exit_code == 1, result.output
    found = re.findall(r"^ *(If this (?:entry|batch) (?:takes back|replaces|corrects) .*)$", result.output, re.M)
    assert len(found) <= 1, result.output
    return found[0].replace(f"{ledger.parent}/", "") if found else None


def _command(ledger: Path, flags: str = "") -> str:
    return f"bea --file {shlex.quote(ledger.name)} add transactions --from FILE{flags}"


def _gains(ledger: Path) -> tuple[bool, str]:
    checked = runner.invoke(app, ["--file", str(ledger), "check"])
    report = runner.invoke(app, ["--json", "--file", str(ledger), "report", "capital-gains", "--allow-errors"])
    assert report.exit_code == 0, report.output
    return checked.exit_code == 0, json.loads(report.stdout)["data"]["totals"]["one_year_or_less"]["USD"]


def _old_advice(pronoun: str = "it", day: str = "2026-07-01") -> str:
    return (
        f"If {pronoun} is already recorded, leave it out; if it happened after that statement, date it {day} or later."
    )


@pytest.mark.parametrize(
    "text, entry, at",
    [
        (BOOKS, UNDO, 'main.bean:18 "Sell" dated 2026-06-10'),
        (BOOKS, ("Undo", "2026-06-20", CAFE_BACK), 'main.bean:22 "Cafe" dated 2026-06-20'),
        (
            BOOKS,
            ("Undo", "2026-02-05", [f"Assets:Broker -10 VTI {SECOND}", "Assets:Checking 2100.00 USD"]),
            'main.bean:15 "Buy" dated 2026-02-05',
        ),
        (
            f'{OPENED}2026-06-02 * "Save"\n  Assets:Checking  -500.00 USD\n  Assets:Savings  500.00 USD\n'
            "2026-07-01 balance Assets:Checking  400.00 USD\n",
            ("Undo", "2026-06-02", ["Assets:Savings -500.00 USD", "Assets:Checking 500.00 USD"]),
            'main.bean:18 "Save" dated 2026-06-02',
        ),
        (RENTS, ("Undo", "2026-05-01", RENT_BACK), 'main.bean:30 "Landlord" "Rent" dated 2026-05-01'),
    ],
    ids=["a sale", "an expense", "a purchase", "a transfer", "one rent of six, by its day"],
)
def test_an_undoing_sent_alone_is_told_the_batch(tmp_path: Path, text: str, entry: Entry, at: str) -> None:
    ledger = _books(tmp_path, text)
    result = _add(ledger, entry)
    assert _told(ledger, result) == (
        f"If this entry takes back the transaction at {at} to correct it, keep that date and write it in one batch "
        f"ahead of the right entry: bea --file {ledger} add transactions --from FILE"
    ).replace(f"{ledger.parent}/", "")
    # A refund or a transfer back is an entry of its own, and the old advice is the one for it.
    assert _old_advice() in result.output
    assert ledger.read_text() == text


def test_the_json_refusal_says_the_same(tmp_path: Path) -> None:
    ledger = _books(tmp_path)
    for entry in (UNDO, RIGHT):
        plain, as_json = _add(ledger, entry), _add(ledger, entry, json_output=True)
        details = json.loads(as_json.stderr)["error"]["details"]
        assert as_json.exit_code == 1
        assert details[-1].startswith("If this entry ")
        assert all(detail in plain.output for detail in details)


@pytest.mark.parametrize(
    "entry, at, back",
    [
        (
            RIGHT,
            'main.bean:18 "Sell" dated 2026-06-10',
            f"('Assets:Broker 10 VTI {FIRST} @ 220.00 USD', 'Assets:Checking -2200.00 USD' and 'Income:Gains')",
        ),
        (
            ("Cafe", "2026-05-20", CAFE_AGAIN),
            'main.bean:22 "Cafe" dated 2026-06-20',
            "('Assets:Checking 20.00 USD' and 'Expenses:Food -20.00 USD')",
        ),
        (
            ("Bistro", "2026-06-20", CAFE_AGAIN),
            'main.bean:22 "Cafe" dated 2026-06-20',
            "('Assets:Checking 20.00 USD' and 'Expenses:Food -20.00 USD')",
        ),
    ],
    ids=["another lot", "another day", "other words"],
)
def test_the_right_entry_sent_first_is_told_what_it_replaces(tmp_path: Path, entry: Entry, at: str, back: str) -> None:
    ledger = _books(tmp_path)
    result = _add(ledger, entry)
    day = at[-10:]
    assert _told(ledger, result) == (
        f"If this entry replaces the transaction at {at}, write it in one batch after an entry dated {day} that "
        f"takes that one back {back}: bea --file {ledger.name} add transactions --from FILE"
    )
    assert _old_advice() in result.output


def _from_refusal(told: str) -> Entry:
    """The undoing that a refusal spells out, as an entry."""
    day, legs = re.search(r"an entry dated (\S+) that takes that one back \((.*)\): bea", told).groups()
    return "Undo", day, re.findall(r"'([^']+)'", legs)


@pytest.mark.parametrize("first", [UNDO, RIGHT], ids=["the undoing first", "the right sale first"])
@pytest.mark.parametrize(
    "flags", [(), ("--into", "broker.bean"), ("--allow-errors",)], ids=["", "into", "allow-errors"]
)
def test_the_command_runs_as_printed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, first: Entry, flags: tuple[str, ...]
) -> None:
    older = "2026-03-01 balance Assets:Savings  1.00 USD\n" if "--allow-errors" in flags else ""
    ledger = _books(tmp_path, f'include "broker.bean"\n{OPENED}{CAFE}{older}', broker=SOLD)
    with (tmp_path / "broker.bean").open("a") as sub:
        sub.write("2026-07-01 balance Assets:Checking  3080.00 USD\n")
    told = _told(ledger, _add(ledger, first, *flags))
    assert told is not None and "the transaction at broker.bean:1 " in told
    command = shlex.split(told.partition(": bea ")[2])
    assert command[2:] == ["add", "transactions", "--from", "FILE", *flags]

    undoing = UNDO if first is UNDO else _from_refusal(told)
    (tmp_path / "FILE").write_text(json.dumps([_row(undoing), _row(RIGHT)]))
    monkeypatch.chdir(tmp_path)
    written = runner.invoke(app, command)
    assert written.exit_code == 0, written.output
    assert _gains(ledger) == (not older, "100.00")


def test_an_undoing_after_the_assertion_is_dated_back_first(tmp_path: Path) -> None:
    """A sale undone in August leaves its right form nowhere to go: the way on is the undoing's own date."""
    ledger = _books(tmp_path)
    assert _add(ledger, ("Undo: wrong lot", "2026-08-01", SALE_BACK)).exit_code == 0
    told = _told(ledger, _add(ledger, RIGHT))
    place = re.search(r'the one at (main\.bean:\d+) "Undo: wrong lot" dated 2026-08-01', told)
    assert place is not None
    assert told == (
        f'If this entry replaces the transaction at main.bean:18 "Sell" dated 2026-06-10 and {place.group(0)} was '
        "written to take that back, change its date to 2026-06-10 in the file, then add this again."
    )
    lines = ledger.read_text().splitlines()
    at = int(place.group(1).rpartition(":")[2]) - 1
    assert lines[at].startswith("2026-08-01 ")
    lines[at] = lines[at].replace("2026-08-01", "2026-06-10")
    ledger.write_text("\n".join(lines) + "\n")
    again = _add(ledger, RIGHT)
    assert again.exit_code == 0, again.output
    assert _gains(ledger) == (True, "100.00")


@pytest.mark.parametrize(
    "entry, steps",
    [
        (("Undo", "2026-06-25", SALE_BACK), "date it 2026-06-10 and"),
        (
            ("Undo", "2026-06-10", ["Assets:Broker 10 VTI {200.00 USD} @ 220.00 USD", *SALE_BACK[1:]]),
            f"keep that date, post 'Assets:Broker 10 VTI {FIRST} @ 220.00 USD' and",
        ),
        (
            ("Undo", "2026-06-10", [f"Assets:Broker 10 VTI {FIRST}", SALE_BACK[1], "Income:Gains 200.00 USD"]),
            f"keep that date, post 'Assets:Broker 10 VTI {FIRST} @ 220.00 USD' and",
        ),
    ],
    ids=["a later day", "no date in the lot", "no price"],
)
def test_an_undoing_is_told_what_it_lacks(tmp_path: Path, entry: Entry, steps: str) -> None:
    ledger = _books(tmp_path)
    assert f"to correct it, {steps} write it in one batch" in (_told(ledger, _add(ledger, entry)) or "")


@pytest.mark.parametrize(
    "sale, back",
    [
        ("{200.00 USD} @@ 2200.00 USD", f"{FIRST} @@ 2200.00 USD"),
        ("{{2000.00 USD}} @ 220.00 USD", f"{FIRST} @ 220.00 USD"),
    ],
    ids=["a total price", "a total cost"],
)
def test_the_undoing_is_spelled_from_the_lot_that_was_sold(tmp_path: Path, sale: str, back: str) -> None:
    ledger = _books(tmp_path, BOOKS.replace(f"{FIRST} @ 220.00 USD", sale))
    assert f"('Assets:Broker 10 VTI {back}', 'Assets:Checking -2200.00 USD' and 'Income:Gains')" in (
        _told(ledger, _add(ledger, RIGHT)) or ""
    )


def test_a_sale_of_several_lots_is_taken_back_lot_by_lot(tmp_path: Path) -> None:
    """One line sold 15 shares for a total: each lot it took goes back at the price of a share."""
    text = (
        OPENED.replace("open Assets:Broker", 'open Assets:Broker "FIFO"', 1)
        + '2026-03-05 * "Buy"\n  Assets:Broker  20 VTI {215.00 USD}\n  Equity:Opening-Balances\n'
        + '2026-06-10 * "Sell"\n  Assets:Broker  -15 VTI {} @@ 3300.00 USD\n  Assets:Checking  3300.00 USD\n'
        + "  Income:Gains\n"
        + "2026-07-01 balance Assets:Checking  4200.00 USD\n"
    )
    ledger = _books(tmp_path, text)
    right: Entry = (
        "Sell",
        "2026-06-10",
        ["Assets:Broker -15 VTI {215.00 USD, 2026-03-05} @ 220.00 USD", "Assets:Checking 3300.00 USD", "Income:Gains"],
    )
    told = _told(ledger, _add(ledger, right)) or ""
    assert (
        f"('Assets:Broker 10 VTI {FIRST} @ 220.00 USD', 'Assets:Broker 5 VTI {SECOND} @ 220.00 USD', "
        "'Assets:Checking -3300.00 USD' and 'Income:Gains')"
    ) in told
    written = _batch(ledger, _from_refusal(told), right)
    assert written.exit_code == 0, written.output
    assert _gains(ledger) == (True, "75.00")


def test_words_on_two_lines_are_the_same_as_on_one(tmp_path: Path) -> None:
    """`bea add` writes on one line what an importer or a hand wrote on two."""
    ledger = _books(tmp_path, BOOKS.replace('"Cafe"', '"Cafe\nNero"'))
    assert "If this entry replaces the transaction at main.bean:22 " in (
        _told(ledger, _add(ledger, ("Cafe Nero", "2026-05-20", CAFE_AGAIN))) or ""
    )


def test_an_amount_that_booking_divided_is_still_the_same(tmp_path: Path) -> None:
    """18.01 EUR @@ 20.00 USD leaves the bank 19.99999999999999999999999999 USD down."""
    ledger = _books(
        tmp_path,
        BOOKS.replace(CAFE, '2026-06-20 * "Cafe"\n  Expenses:Food  18.01 EUR @@ 20.00 USD\n  Assets:Checking\n'),
    )
    back: Entry = ("Undo", "2026-06-20", ["Expenses:Food -18.01 EUR @@ 20.00 USD", "Assets:Checking 20.00 USD"])
    assert 'takes back the transaction at main.bean:22 "Cafe"' in (_told(ledger, _add(ledger, back)) or "")


def test_a_pad_takes_up_what_changes_before_it(tmp_path: Path) -> None:
    """A transfer's fee was 15.00, not 10.00: the pad of the account it left fills in the rest."""
    text = (
        f'{OPENED}2026-05-02 * "Wire"\n  Assets:Checking  -510.00 USD\n  Assets:Savings  500.00 USD\n'
        "  Expenses:Food  10.00 USD\n2026-05-31 pad Assets:Checking Equity:Opening-Balances\n"
        "2026-06-01 balance Assets:Checking  800.00 USD\n2026-06-01 balance Assets:Savings  500.00 USD\n"
    )
    ledger = _books(tmp_path, text)
    right: Entry = ("Wire", "2026-05-02", ["Assets:Checking -515.00 USD", "Assets:Savings 500.00 USD", "Expenses:Food"])
    told = _told(ledger, _add(ledger, right)) or ""
    assert 'replaces the transaction at main.bean:18 "Wire" dated 2026-05-02' in told
    written = _batch(ledger, _from_refusal(told), right)
    assert written.exit_code == 0, written.output
    assert runner.invoke(app, ["--file", str(ledger), "check"]).exit_code == 0


@pytest.mark.parametrize(
    "text, which",
    [
        (RENTS, "one of the 6 transactions it turns round"),
        (
            _rents(2, 4),
            'the transaction at main.bean:18 "Landlord" "Rent" dated 2026-02-01 or main.bean:21 "Landlord" "Rent" '
            "dated 2026-04-01",
        ),
    ],
    ids=["six", "two"],
)
def test_several_that_fit_are_all_named_or_counted(tmp_path: Path, text: str, which: str) -> None:
    ledger = _books(tmp_path, text)
    told = _told(ledger, _add(ledger, ("Undo", "2026-06-15", RENT_BACK)))
    assert told is not None and told.startswith(
        f"If this entry takes back {which} to correct it, date it on the day of that one and write it in one batch "
    )


PADDED = (
    f'{OPENED}2026-05-02 * "Cafe"\n  Assets:Checking  -20.00 USD\n  Expenses:Food  20.00 USD\n'
    "2026-05-31 pad Assets:Checking Equity:Opening-Balances\n"
    "2026-06-01 balance Assets:Checking  800.00 USD\n2026-07-01 balance Assets:Checking  800.00 USD\n"
)
ONE_LOT = BOOKS.replace(
    '2026-02-05 * "Buy"\n  Assets:Broker     10 VTI {210.00 USD}\n',
    '2026-02-05 * "Rest"\n  Assets:Savings  2100.00 USD\n',
)


@pytest.mark.parametrize(
    "text, entry",
    [
        (BOOKS, ("Cafe", "2026-06-20", CAFE_AGAIN)),
        (BOOKS, ("Lunch", "2026-06-21", CAFE_AGAIN)),
        (BOOKS, ("Cafe", "2026-06-20", ["Assets:Checking -4.00 USD", "Expenses:Food 4.00 USD"])),
        (BOOKS, ("Refund", "2026-06-25", ["Assets:Checking 4.00 USD", "Expenses:Food -4.00 USD"])),
        (BOOKS, ("Sell", "2026-06-15", RIGHT_SALE)),
        (
            BOOKS,
            (
                "Sell",
                "2026-06-10",
                [f"Assets:Broker -10 VTI {SECOND} @ 215.00 USD", "Assets:Checking 2150.00 USD", "Income:Gains"],
            ),
        ),
        (RENTS, ("Rent", "2026-06-20", ["Assets:Checking -100.00 USD", "Expenses:Rent 100.00 USD"])),
        (
            RENTS.replace('"Landlord" ', ""),
            ("Rent", "2026-06-20", ["Assets:Checking -100.00 USD", "Expenses:Rent 100.00 USD"]),
        ),
        (
            BOOKS.replace("3080.00", "3100.00").replace(
                "2026-07-01 balance",
                '2026-06-20 * "Undo"\n  Assets:Checking  20.00 USD\n  Expenses:Food  -20.00 USD\n2026-07-01 balance',
            ),
            ("Undo", "2026-06-20", CAFE_BACK),
        ),
        (
            RENTS.replace('2026-06-01 * "Landlord"', '2026-06-01 * "Landlady"')
            + '2026-08-01 * "Landlord" "Rent"\n  Assets:Checking  -100.00 USD\n  Expenses:Rent  100.00 USD\n'
            + '2026-08-20 * "Undo"\n  Assets:Checking  100.00 USD\n  Expenses:Rent  -100.00 USD\n',
            ("Landlord: rent", "2026-06-01", ["Assets:Checking -100.00 USD", "Expenses:Rent 100.00 USD"]),
        ),
        (
            RENTS.replace('"Landlord" ', "") + "2026-06-01 balance Assets:Checking  400.00 USD\n",
            ("Rent", "2026-06-20", ["Assets:Checking -100.00 USD", "Expenses:Rent 100.00 USD"]),
        ),
        (BOOKS, ("Refund", "2026-06-15", CAFE_BACK)),
        (
            BOOKS.replace(CAFE, CAFE + CAFE.replace("Cafe", "Teahouse")).replace("3080.00", "3060.00"),
            ("Bistro", "2026-06-20", CAFE_AGAIN),
        ),
        (PADDED, ("Cafe", "2026-06-02", CAFE_AGAIN)),
        (ONE_LOT, ("Undo", "2026-01-05", [f"Assets:Broker -10 VTI {FIRST}", "Assets:Checking 2000.00 USD"])),
        (BOOKS, ("Undo", "2026-01-05", [f"Assets:Broker -10 VTI {FIRST}", "Assets:Checking 2000.00 USD"])),
    ],
    ids=[
        "there already",
        "the same amount in other words on another day",
        "another amount that day",
        "part of it refunded",
        "one more sale",
        "an amount that the assertion did not hold with",
        "a rent in other words",
        "one more rent",
        "taken back already",
        "taken back already, or another of its kind",
        "one more rent, and only one it could stand for",
        "turned round before it happened",
        "two of the same amount that day",
        "on the other side of a pad",
        "a purchase whose shares were sold since",
        "a purchase whose sale books no more without it",
    ],
)
def test_nothing_is_said_where_the_batch_would_not_help(tmp_path: Path, text: str, entry: Entry) -> None:
    ledger = _books(tmp_path, text)
    result = _add(ledger, entry)
    assert _told(ledger, result) is None
    assert " before this write; the proposed transaction " in result.output


def test_an_entry_that_a_plugin_made_is_not_named(tmp_path: Path) -> None:
    (tmp_path / "w805_again.py").write_text(
        "import datetime\n__plugins__ = ['again']\n\n\ndef again(entries, options):\n"
        "    later = [e._replace(date=e.date + datetime.timedelta(days=2)) for e in entries\n"
        "             if getattr(e, 'narration', '') == 'Cafe']\n"
        "    return [*entries, *later], []\n"
    )
    text = BOOKS.replace("3080.00", "3060.00").replace('USD"\n', 'USD"\nplugin "w805_again"\n', 1)
    ledger = _books(tmp_path, f'option "insert_pythonpath" "TRUE"\n{text}')
    assert _told(ledger, _add(ledger, ("Undo", "2026-06-22", CAFE_BACK))) is None
    assert 'takes back the transaction at main.bean:24 "Cafe" dated 2026-06-20' in (
        _told(ledger, _add(ledger, ("Undo", "2026-06-20", CAFE_BACK))) or ""
    )


def test_a_pad_is_not_taken_for_a_correction(tmp_path: Path) -> None:
    """The padding of a part of the asserted account equals an entry of its day: it replaces nothing."""
    text = (
        "2024-01-01 open Assets:Bank:Checking\n2024-01-01 open Assets:Bank\n2024-01-01 open Equity:Opening-Balances\n"
        '2026-01-14 * "Moved in"\n  Assets:Bank:Checking  200.00 USD\n  Equity:Opening-Balances\n'
        "2026-02-01 balance Assets:Bank  200.00 USD\n"
    )
    ledger = _books(tmp_path, text)
    argv = ["--file", str(ledger), "add", "balance", "--date", "2026-01-15", "--account", "Assets:Bank:Checking"]
    result = runner.invoke(app, [*argv, "--amount", "400.00 USD", "--pad-from", "Equity:Opening-Balances"])
    assert "before this write; the proposed pad of Assets:Bank:Checking" in result.output
    assert _told(ledger, result) is None


def test_an_imported_row_is_not_taken_for_a_correction(tmp_path: Path) -> None:
    """A statement's rows happened: one that turns an older one round is a refund."""
    ledger = _books(tmp_path)
    statement = tmp_path / "june.csv"
    statement.write_text("Date,Amount,Description\n2026-06-25,20.00,Refund\n")
    argv = ["--file", str(ledger), "import", str(statement), "--csv", "auto", "--account", "Assets:Checking"]
    result = runner.invoke(app, [*argv, "--default-account", "Expenses:Food", "--apply"])
    assert result.exit_code == 1, result.output
    assert "before this write; the proposed transaction" in result.output
    assert "If this " not in result.output


U, R = UNDO, RIGHT
CHEAPER: Entry = (
    "Sell",
    "2026-06-10",
    [f"Assets:Broker -10 VTI {SECOND} @ 215.00 USD", "Assets:Checking 2150.00 USD", "Income:Gains"],
)


@pytest.mark.parametrize(
    "rows, said",
    [
        (
            [U],
            'If this batch takes back the transaction at main.bean:18 "Sell" dated 2026-06-10 to correct it, keep that '
            "date and have the right entry in the same batch.",
        ),
        (
            [U, ("Undo", "2026-06-25", CAFE_BACK)],
            'If this batch takes back the transactions at main.bean:18 "Sell" dated 2026-06-10 and main.bean:22 "Cafe" '
            "dated 2026-06-20 to correct them, date each on the day of the one it takes back and have the right ones "
            "in the same batch.",
        ),
        (
            [R],
            'If this batch replaces the transaction at main.bean:18 "Sell" dated 2026-06-10, have an entry dated '
            f"2026-06-10 that takes that one back ('Assets:Broker 10 VTI {FIRST} @ 220.00 USD', "
            "'Assets:Checking -2200.00 USD' and 'Income:Gains') ahead of its row.",
        ),
        (
            [U, CHEAPER],
            'If this batch corrects the transaction at main.bean:18 "Sell" dated 2026-06-10, compare the amount and '
            "the date of the right entry with the statement: the balance held with that one as it stands.",
        ),
        (
            [("Undo", "2026-08-01", SALE_BACK), R],
            'If this batch corrects the transaction at main.bean:18 "Sell" dated 2026-06-10, date the entry that takes '
            "it back 2026-06-10: the balance held with that one as it stands.",
        ),
        (
            [("Undo", "2026-06-20", CAFE_BACK), ("Cafe", "2026-07-02", CAFE_AGAIN)],
            'If this batch corrects the transaction at main.bean:22 "Cafe" dated 2026-06-20, compare the amount and '
            "the date of the right entry with the statement: the balance held with that one as it stands.",
        ),
        ([U, ("Tea", "2026-06-21", ["Assets:Checking -3.00 USD", "Expenses:Food 3.00 USD"])], None),
        ([R, ("Cafe", "2026-05-20", CAFE_AGAIN)], None),
    ],
    ids=[
        "the undoing",
        "two undoings",
        "the right one",
        "another amount",
        "undone in August",
        "right in July",
        "and tea",
        "two right ones",
    ],
)
def test_a_batch_is_not_told_to_write_a_batch(tmp_path: Path, rows: list[Entry], said: str | None) -> None:
    ledger = _books(tmp_path)
    assert _told(ledger, _batch(ledger, *rows)) == said


def test_another_row_that_moves_the_balance_too_leaves_the_old_advice(tmp_path: Path) -> None:
    text = (
        f"2024-01-01 open Assets:Bank\n2024-01-01 open Assets:Bank:Checking\n{OPENED}"
        '2026-06-20 * "Cafe"\n  Assets:Bank:Checking  -20.00 USD\n  Expenses:Food  20.00 USD\n'
        "2026-07-01 balance Assets:Bank  -20.00 USD\n"
    )
    undoing: Entry = ("Undo", "2026-06-20", ["Assets:Bank:Checking 20.00 USD", "Expenses:Food -20.00 USD"])
    interest: Entry = ("Interest", "2026-06-21", ["Assets:Bank 1.00 USD", "Income:Gains -1.00 USD"])
    ledger = _books(tmp_path, text)
    assert _told(ledger, _batch(ledger, undoing)) is not None
    assert _told(ledger, _batch(ledger, undoing, interest)) is None


def test_a_batch_of_both_is_written(tmp_path: Path) -> None:
    ledger = _books(tmp_path)
    result = _batch(ledger, U, R)
    assert result.exit_code == 0, result.output
    assert _gains(ledger) == (True, "100.00")


@pytest.mark.parametrize(
    "older", ["", "2026-03-01 balance Assets:Savings  1.00 USD\n"], ids=["sound", "an older error"]
)
def test_allow_errors_gets_the_same_advice(tmp_path: Path, older: str) -> None:
    """The flag lets older errors stand; the one that the write makes was only told to review the assertion."""
    ledger = _books(tmp_path, BOOKS + older)
    result = _add(ledger, UNDO, "--allow-errors")
    assert f"The existing assertion at {ledger}:25 held at 3080.00 USD before this write;" in result.output
    assert _old_advice() in result.output
    assert "still fails validation" not in result.output
    assert (_told(ledger, result) or "").endswith(f"add transactions --from FILE{' --allow-errors' if older else ''}")


def test_an_older_error_that_the_undoing_alone_would_mend_needs_the_flag_too(tmp_path: Path) -> None:
    ledger = _books(tmp_path, f"{BOOKS}2026-08-01 balance Assets:Checking  880.00 USD\n")
    assert (_told(ledger, _add(ledger, UNDO)) or "").endswith("add transactions --from FILE --allow-errors")
    assert _batch(ledger, UNDO, RIGHT).exit_code == 1
    assert _batch(ledger, UNDO, RIGHT, flags=("--allow-errors",)).exit_code == 0


def test_every_assertion_has_to_hold_with_the_two_exchanged(tmp_path: Path) -> None:
    """A cafe of June that belongs in May passes the balance of July, not one of the first of June."""
    ledger = _books(tmp_path, f"{BOOKS}2026-06-01 balance Assets:Checking  900.00 USD\n")
    assert _told(ledger, _add(ledger, ("Cafe", "2026-05-20", CAFE_AGAIN))) is None


def test_it_is_said_once_for_many_assertions(tmp_path: Path) -> None:
    more = "2026-07-01 balance Assets:Broker  10 VTI\n2026-08-01 balance Assets:Checking  3080.00 USD\n"
    ledger = _books(tmp_path, BOOKS + more)
    result = _add(ledger, UNDO)
    assert result.output.count(" before this write; the proposed transaction ") == 3
    assert _told(ledger, result) is not None
