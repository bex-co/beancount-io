"""`list` and `PRINT` show an omitted leg without the zeros a price or cost multiplied into it (w1/569).

Booking a priced or costed leg beside an omitted one keeps the places of both
factors: `100.00 EUR @ 1.10 USD` books the cash leg at `-110.0000 USD`,
`2.5 VTI {200.00 USD}` at `-500.000 USD` and `2.5 FUND {10000 JPY}` at
`-25000.0 JPY`. Reports leave those zeros out, but the table, `--details` and
`PRINT` printed the booked literal, and once that text was pasted back or the
export reloaded, every report printed the currency at the product's places
(`-289.6500 USD`, `12.5000 USD`). A zero now stays only where the transaction
states its digit and the ledger's reports print it; a nonzero digit always
stays. JSON keeps the booked number, as for w1/453 and w1/564.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from tests.query_terminal import QueryTerminal
from tests.test_list_replay_inferred_leg import _bea, _data

#: The purchase whose omitted cash leg is under test, the cash leg it shows, the
#: `Checking` row before and after its `--details` text is pasted back, and the
#: `Dining` row the paste never touches (USD's `12.50` is the cents control).
CASES = pytest.mark.parametrize(
    ("currency", "entry", "leg", "before", "after", "dining"),
    [
        ("USD", "Expenses:Travel  100.00 EUR @ 1.10 USD", "-110.00 USD", "-122.50 USD", "-232.50 USD", "12.50 USD"),
        ("USD", "Assets:Broker  2.5 VTI {200.00 USD}", "-500.00 USD", "-512.50 USD", "-1,012.50 USD", "12.50 USD"),
        ("JPY", "Assets:Broker  2.5 FUND {10000 JPY}", "-25000 JPY", "-25,980 JPY", "-50,980 JPY", "980 JPY"),
    ],
    ids=["price", "cost", "jpy"],
)

LUNCH = {"USD": "12.50", "JPY": "980"}
#: The number booking gives each case's cash leg.
BOOKED = {"-110.00 USD": "-110.0000", "-500.00 USD": "-500.000", "-25000 JPY": "-25000.0"}


def _ledger(tmp_path: Path, currency: str, entry: str, lunch: str | None = None, *, omitted: bool = True) -> Path:
    """A purchase on Jan 5 (its cash leg left to booking unless `omitted` is off), then a lunch on Jan 6."""
    book = tmp_path / "main.bean"
    cash = "\n  Assets:Checking" if omitted else ""
    book.write_text(
        f'option "operating_currency" "{currency}"\n'
        f"2026-01-01 open Assets:Checking {currency}\n"
        "2026-01-01 open Assets:Broker\n"
        "2026-01-01 open Expenses:Travel\n"
        f"2026-01-01 open Expenses:Dining {currency}\n"
        "2026-01-05 price EUR 1.10 USD\n"
        f'\n2026-01-05 * "Buy"\n  {entry}{cash}\n'
        f'\n2026-01-06 * "Lunch"\n  Expenses:Dining  {lunch or LUNCH[currency]} {currency}\n  Assets:Checking\n'
    )
    return book


def _row(tmp_path: Path, book: Path, account: str) -> str:
    """The trial balance's row for `account`, as a person reads it."""
    checked = _bea(tmp_path, book, "check", json_output=False)
    assert checked.returncode == 0, checked.stderr or checked.stdout
    report = _bea(tmp_path, book, "balance", account, json_output=False)
    assert report.returncode == 0, report.stderr
    (line,) = [line for line in report.stdout.splitlines() if line.strip().startswith(f"{account} ")]
    return " ".join(line.split()[1:])


def _cash_lines(text: str) -> list[str]:
    return [" ".join(line.split()) for line in text.splitlines() if re.match(r"Assets:Checking\s+-", line.strip())]


@CASES
def test_details_pasted_back_keep_every_report_precision(
    tmp_path: Path, currency: str, entry: str, leg: str, before: str, after: str, dining: str
) -> None:
    book = _ledger(tmp_path, currency, entry)
    assert _row(tmp_path, book, "Checking") == before

    listed = _bea(tmp_path, book, "list", "transaction", "--details", "--sort", "oldest", "--limit", "1",
                  json_output=False)  # fmt: skip

    assert listed.returncode == 0, listed.stderr
    assert _cash_lines(listed.stdout) == [f"Assets:Checking {leg}"]
    with book.open("a") as ledger:
        ledger.write("\n" + listed.stdout.replace("2026-01-05", "2026-02-05"))
    # Not `-232.5000 USD`: the pasted leg adds no digits to the currency.
    assert _row(tmp_path, book, "Checking") == after
    assert _row(tmp_path, book, "Dining") == dining


@CASES
def test_print_export_reloads_at_the_ledger_precision(
    tmp_path: Path, currency: str, entry: str, leg: str, before: str, after: str, dining: str
) -> None:
    book = _ledger(tmp_path, currency, entry)
    export = tmp_path / "export.bean"

    shown = _bea(tmp_path, book, "query", "-f", "beancount", "PRINT FROM date = 2026-01-05", json_output=False)
    printed = _bea(tmp_path, book, "query", "PRINT", "-f", "beancount", "-o", str(export), json_output=False)

    assert shown.returncode == 0, shown.stderr
    assert printed.returncode == 0, printed.stderr
    assert _cash_lines(shown.stdout) == [f"Assets:Checking {leg}"]
    assert _cash_lines(export.read_text()) == [
        f"Assets:Checking {leg}",
        f"Assets:Checking -{LUNCH[currency]} {currency}",
    ]
    assert _row(tmp_path, export, "Checking") == before
    assert _row(tmp_path, export, "Dining") == dining


@CASES
def test_the_table_shows_the_settled_leg_and_json_the_booked_number(
    tmp_path: Path, currency: str, entry: str, leg: str, before: str, after: str, dining: str
) -> None:
    book = _ledger(tmp_path, currency, entry)

    table = _bea(tmp_path, book, "list", "transaction", "--search", "Buy", json_output=False)
    (row,) = _data(_bea(tmp_path, book, "list", "transaction", "--search", "Buy"))

    assert table.returncode == 0, table.stderr
    assert re.search(rf"; Assets:Checking: {re.escape(leg)}\s*$", table.stdout, re.M), table.stdout
    # JSON keeps the booked figure a replay is checked against (w1/327).
    assert row["postings"][1]["units"] == {"number": BOOKED[leg], "currency": currency, "inferred": True}


def test_the_query_shell_prints_the_settled_leg(tmp_path: Path) -> None:
    book = _ledger(tmp_path, "USD", "Expenses:Travel  100.00 EUR @ 1.10 USD")

    with QueryTerminal(tmp_path, ["--file", str(book), "query"]) as shell:
        shell.read("beanquery>")
        shell.send("PRINT FROM date = 2026-01-05;")
        screen = shell.read("beanquery>")
        assert shell.finish() == 0

    assert _cash_lines(screen) == ["Assets:Checking -110.00 USD"], screen


@pytest.mark.parametrize(
    ("entry", "lunch", "omitted", "leg"),
    [
        # Zeros past the cents the reports print go; the rate's own digits are no reason to keep them.
        ("Expenses:Travel  100.00 EUR @ 1.0833 USD", None, True, "-108.33 USD"),
        # A nonzero digit past the ledger's precision stays.
        ("Expenses:Travel  25 EUR @ 1.0842 USD", None, True, "-27.105 USD"),
        # w1/453's quotient keeps the cents its total states.
        ("Expenses:Travel  45.00 GBP @@ 57.15 USD", None, True, "-57.15 USD"),
        # A ledger whose reports print four decimals keeps the four.
        ("Expenses:Travel  100.00 EUR @ 1.10 USD", "12.5000", True, "-110.0000 USD"),
        # Digits written by hand are the ledger's own, zeros included.
        ("Expenses:Travel  100.00 EUR @ 1.10 USD\n  Assets:Checking  -110.0000 USD", None, False, "-110.0000 USD"),
    ],
    ids=["rate-digits", "real-digit", "quotient", "four-decimal-ledger", "stated-zeros"],
)
def test_controls_print_at_the_digits_the_reports_print(
    tmp_path: Path, entry: str, lunch: str | None, omitted: bool, leg: str
) -> None:
    book = _ledger(tmp_path, "USD", entry, lunch, omitted=omitted)

    listed = _bea(tmp_path, book, "list", "transaction", "--details", "--search", "Buy", json_output=False)
    printed = _bea(tmp_path, book, "query", "-f", "beancount", "PRINT FROM date = 2026-01-05", json_output=False)

    assert listed.returncode == 0, listed.stderr
    assert printed.returncode == 0, printed.stderr
    for text in (listed.stdout, printed.stdout):
        assert _cash_lines(text) == [f"Assets:Checking {leg}"], text
