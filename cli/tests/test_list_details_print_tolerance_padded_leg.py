"""`list` and `PRINT` show an omitted leg without the zeros a tolerance padded it with (w1/564).

`bea init --preset personal@1` writes `inferred_tolerance_default` `*:0.001`.
A currency the entry writes only in whole numbers takes that default, so
booking quantizes the omitted leg of `Expenses:Food 30` to `-30.000 USD`.
Reports still read `-30 USD`, but the table, `--details` and `PRINT` printed
the booked literal, and once that text was pasted back, every report printed
USD to three decimals (`72.500 USD`); a JPY ledger was hit on every entry.
They now print the leg at the digits its transaction states, as w1/453 does
for a division quotient. JSON keeps the booked number.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from tests.query_terminal import QueryTerminal
from tests.test_list_replay_inferred_leg import _bea, _data

#: A whole-number purchase, then a second one (USD's `12.50` is the cents control),
#: and the `Food` total before and after the first one's `--details` is pasted back.
PRESET = pytest.mark.parametrize(
    ("currency", "amount", "second", "before", "after"),
    [("USD", "30", "12.50", "42.50 USD", "72.50 USD"), ("JPY", "980", "1200", "2,180 JPY", "3,160 JPY")],
    ids=["usd", "jpy"],
)


def _preset(tmp_path: Path, currency: str, *amounts: str) -> Path:
    """A `personal@1` ledger with one cash purchase of food per amount, typed as `add --help` shows."""
    book = tmp_path / "books" / "main.bean"
    created = _bea(
        tmp_path, book, "init", "--preset", "personal@1", "--currency", currency, "--date", "2026-01-01",
        json_output=False,
    )  # fmt: skip
    assert created.returncode == 0, created.stderr or created.stdout
    assert 'option "inferred_tolerance_default" "*:0.001"' in book.read_text()
    for day, amount in enumerate(amounts, start=5):
        added = _bea(
            tmp_path, book, "add", "transaction", f"Food {amount}", "--date", f"2026-01-{day:02d}",
            "-p", f"Expenses:Food {amount}", "-p", "Assets:Cash", json_output=False,
        )  # fmt: skip
        assert added.returncode == 0, added.stderr or added.stdout
    return book


def _food(tmp_path: Path, book: Path) -> str:
    """The trial balance's `Food` row, as a person reads it."""
    assert _bea(tmp_path, book, "check").returncode == 0
    report = _bea(tmp_path, book, "balance", "Food", json_output=False)
    assert report.returncode == 0, report.stderr
    (line,) = [line for line in report.stdout.splitlines() if line.strip().startswith("Food ")]
    return " ".join(line.split()[1:])


def _cash_lines(text: str) -> list[str]:
    return [" ".join(line.split()) for line in text.splitlines() if re.match(r"Assets:Cash\s+-", line.strip())]


@PRESET
def test_details_pasted_back_keep_every_report_precision(
    tmp_path: Path, currency: str, amount: str, second: str, before: str, after: str
) -> None:
    book = _preset(tmp_path, currency, amount, second)
    assert _food(tmp_path, book) == before

    listed = _bea(tmp_path, book, "list", "transaction", "--details", "--sort", "oldest", "--limit", "1",
                  json_output=False)  # fmt: skip

    assert listed.returncode == 0, listed.stderr
    assert _cash_lines(listed.stdout) == [f"Assets:Cash -{amount} {currency}"]
    with book.open("a") as ledger:
        ledger.write("\n" + listed.stdout.replace("2026-01-05", "2026-01-07"))
    # Not `72.500 USD`: the pasted leg adds no digits to the currency.
    assert _food(tmp_path, book) == after


@PRESET
def test_print_export_reloads_at_the_ledger_precision(
    tmp_path: Path, currency: str, amount: str, second: str, before: str, after: str
) -> None:
    book = _preset(tmp_path, currency, amount, second)
    export = tmp_path / "export.bean"

    shown = _bea(tmp_path, book, "query", "-f", "beancount", "PRINT FROM date = 2026-01-05", json_output=False)
    printed = _bea(tmp_path, book, "query", "PRINT", "-f", "beancount", "-o", str(export), json_output=False)

    assert shown.returncode == 0, shown.stderr
    assert printed.returncode == 0, printed.stderr
    assert _cash_lines(shown.stdout) == [f"Assets:Cash -{amount} {currency}"]
    assert _cash_lines(export.read_text()) == [f"Assets:Cash -{amount} {currency}", f"Assets:Cash -{second} {currency}"]
    assert _food(tmp_path, export) == before


@PRESET
def test_the_table_shows_the_leg_as_typed_and_json_the_booked_number(
    tmp_path: Path, currency: str, amount: str, second: str, before: str, after: str
) -> None:
    book = _preset(tmp_path, currency, amount, second)

    table = _bea(tmp_path, book, "list", "transaction", json_output=False)
    rows = _data(_bea(tmp_path, book, "list", "transaction", "--sort", "oldest"))

    assert table.returncode == 0, table.stderr
    for number in (amount, second):
        assert re.search(rf"; Assets:Cash: -{re.escape(number)} {currency}\s*$", table.stdout, re.M), table.stdout
    assert ".000" not in table.stdout
    assert rows[0]["postings"][1]["units"] == {"number": f"-{amount}.000", "currency": currency, "inferred": True}


def test_the_query_shell_prints_the_leg_as_typed(tmp_path: Path) -> None:
    book = _preset(tmp_path, "USD", "30")

    with QueryTerminal(tmp_path, ["--file", str(book), "query"]) as shell:
        shell.read("beanquery>")
        shell.send("PRINT FROM date = 2026-01-05;")
        screen = shell.read("beanquery>")
        assert shell.finish() == 0

    assert _cash_lines(screen) == ["Assets:Cash -30 USD"], screen


TOLERANT = 'option "inferred_tolerance_default" "*:0.001"\n'
BASE = """option "operating_currency" "USD"
2026-01-01 open Assets:Cash USD
2026-01-01 open Assets:Wise EUR
2026-01-01 open Expenses:Food USD
"""


@pytest.mark.parametrize(
    ("options", "entry", "leg"),
    [
        ("", '2026-01-05 * "Food"\n  Expenses:Food  30 USD\n  Assets:Cash\n', "-30 USD"),
        # w1/453's quotient, quantized by the default: the cents it states stay.
        (TOLERANT, '2026-01-05 * "Wise"\n  Assets:Wise  90.00 EUR @@ 100.00 USD\n  Assets:Cash\n', "-100.00 USD"),
        ("", '2026-01-05 * "Wise"\n  Assets:Wise  90.00 EUR @@ 100.00 USD\n  Assets:Cash\n', "-100.00 USD"),
        # Digits the transaction writes are its own, zeros included.
        (TOLERANT, '2026-01-05 * "Food"\n  Expenses:Food  30.000 USD\n  Assets:Cash\n', "-30.000 USD"),
    ],
    ids=["no-tolerance-option", "quotient-under-default", "quotient", "stated-zeros"],
)
def test_controls_print_at_the_digits_the_transaction_states(
    tmp_path: Path, options: str, entry: str, leg: str
) -> None:
    book = tmp_path / "main.bean"
    book.write_text(options + BASE + entry)

    listed = _bea(tmp_path, book, "list", "transaction", "--details", json_output=False)
    printed = _bea(tmp_path, book, "query", "-f", "beancount", "PRINT", json_output=False)

    assert listed.returncode == 0, listed.stderr
    assert printed.returncode == 0, printed.stderr
    for text in (listed.stdout, printed.stdout):
        assert _cash_lines(text) == [f"Assets:Cash {leg}"], text
