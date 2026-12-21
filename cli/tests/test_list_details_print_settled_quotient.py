"""`list --details` and `PRINT` show a booked quotient at the transaction's precision (w1/453).

Booking divides an `@@` total price or a `{{total}}` cost by the units, so the
leg a ledger line leaves to booking weighs a 28-digit quotient: the cash leg of
`90.00 EUR @@ 100.00 USD` books `-99.99999999999999999999999999 USD`. Both
renderers printed that literal, so once `--details` text was pasted back or a
`PRINT -f beancount` export reloaded, `bea check` stayed green while every
report printed USD to 26 decimals. w1/327 fixed the `list --json` replay; these
two paths now print `-100.00 USD`, and the reload reads as the source does.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from tests.test_list_replay_inferred_leg import _bea, _data

BASE = """option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Assets:Wise EUR
2026-01-01 open Assets:Broker
2026-01-01 open Equity:Opening
2026-01-02 * "Opening"
  Assets:Checking  1000.00 USD
  Equity:Opening
"""
CONVERT = '2026-01-03 * "Wise" "Convert to EUR"\n  Assets:Wise  90.00 EUR @@ 100.00 USD\n  Assets:Checking\n'
BUY = '2026-01-03 * "Buy HOOL"\n  Assets:Broker  3 HOOL {{100.00 USD}}\n  Assets:Checking\n'
CASES = pytest.mark.parametrize("entry", [CONVERT, BUY], ids=["total-price", "total-cost"])


def _ledger(tmp_path: Path, entry: str) -> Path:
    book = tmp_path / "main.bean"
    book.write_text(BASE + entry)
    return book


def _checking(tmp_path: Path, book: Path) -> str:
    """The balance sheet's `Checking` row, as a person reads it."""
    assert _bea(tmp_path, book, "check").returncode == 0
    report = _bea(tmp_path, book, "report", "balance-sheet", "-x", "units", json_output=False)
    assert report.returncode == 0, report.stderr
    (line,) = [line for line in report.stdout.splitlines() if line.strip().startswith("Checking ")]
    return " ".join(line.split()[1:])


def _cash_line(text: str) -> str:
    (line,) = [line for line in text.splitlines() if re.match(r"Assets:Checking\s+-", line.strip())]
    return " ".join(line.split())


@CASES
def test_details_pasted_back_reads_like_the_source(tmp_path: Path, entry: str) -> None:
    book = _ledger(tmp_path, entry)
    assert _checking(tmp_path, book) == "900.00 USD"

    listed = _bea(tmp_path, book, "list", "transaction", "--details", "--from-date", "2026-01-03", json_output=False)

    assert listed.returncode == 0, listed.stderr
    assert _cash_line(listed.stdout) == "Assets:Checking -100.00 USD"
    copy = tmp_path / "copy.bean"
    copy.write_text(BASE + "\n" + listed.stdout)
    assert _checking(tmp_path, copy) == "900.00 USD"


@CASES
def test_print_export_reloads_like_the_source(tmp_path: Path, entry: str) -> None:
    book = _ledger(tmp_path, entry)
    export = tmp_path / "export.bean"

    printed = _bea(tmp_path, book, "query", "PRINT", "-f", "beancount", "-o", str(export), json_output=False)

    assert printed.returncode == 0, printed.stderr
    assert _cash_line(export.read_text()) == "Assets:Checking -100.00 USD"
    assert _checking(tmp_path, export) == "900.00 USD"
    register = _bea(tmp_path, export, "report", "register", "Assets:Checking", json_output=False)
    assert register.returncode == 0, register.stderr
    assert "99999" not in register.stdout
    assert re.search(r"-100\.00 USD\s+900\.00 USD", register.stdout), register.stdout


def test_the_table_shows_the_settled_leg_and_json_the_booked_one(tmp_path: Path) -> None:
    book = _ledger(tmp_path, CONVERT)

    table = _bea(tmp_path, book, "list", "transaction", "--search", "Convert", json_output=False)
    (row,) = _data(_bea(tmp_path, book, "list", "transaction", "--search", "Convert"))

    assert table.returncode == 0, table.stderr
    assert "Assets:Checking: -100.00 USD" in table.stdout
    assert "99999" not in table.stdout
    # JSON keeps the booked figure a replay is checked against (w1/327).
    assert row["postings"][1]["units"] == {
        "number": "-99.99999999999999999999999999",
        "currency": "USD",
        "inferred": True,
    }


def test_an_exact_inferred_leg_and_an_undated_lot_quantity_print_as_before(tmp_path: Path) -> None:
    book = _ledger(
        tmp_path,
        '2026-01-03 * "Exact"\n  Assets:Broker  2 HOOL {40.00 USD}\n  Assets:Checking\n'
        '2026-01-04 * "Undated"\n  Assets:Broker  HOOL {3.00 USD}\n  Assets:Checking  -10.00 USD\n',
    )
    export = tmp_path / "export.bean"

    listed = _bea(tmp_path, book, "list", "transaction", "--details", json_output=False)
    printed = _bea(tmp_path, book, "query", "PRINT", "-f", "beancount", "-o", str(export), json_output=False)

    assert listed.returncode == 0, listed.stderr
    assert printed.returncode == 0, printed.stderr
    for text in (listed.stdout, export.read_text()):
        assert re.search(r"\n  Assets:Checking\s+-80\.00 USD\n", text), text
        # An undated lot's quantity stays open, so the reload keeps one undated lot (w5/1066, w5/1088).
        assert re.search(r"\n  Assets:Broker\s+HOOL \{3\.00 USD\}\n", text), text


# A ledger that writes USD and JPY only in whole numbers, as a plain `bea init`
# one does, and sets no tolerance option (w1/615).
WHOLE = """option "operating_currency" "USD"
2026-01-01 open Assets:Wise EUR
2026-01-01 open Assets:Broker
2026-01-01 open Assets:Yen JPY
2026-01-01 open Liabilities:CreditCard USD
"""
WHOLE_CASES = pytest.mark.parametrize(
    ("entry", "account", "balance"),
    [
        (
            '2026-01-03 * "Dinner in Paris"\n  Assets:Wise  90 EUR @@ 100 USD\n  Liabilities:CreditCard\n',
            "Liabilities:CreditCard",
            "-100 USD",
        ),
        (
            '2026-01-03 * "Buy VTI"\n  Assets:Broker  3 VTI {{100 USD}}\n  Liabilities:CreditCard\n',
            "Liabilities:CreditCard",
            "-100 USD",
        ),
        (
            '2026-01-03 * "Buy FUND"\n  Assets:Broker  3 FUND {{10000 JPY}}\n  Assets:Yen\n',
            "Assets:Yen",
            "-10,000 JPY",
        ),
    ],
    ids=["total-price", "total-cost", "total-cost-yen"],
)


def _balance(tmp_path: Path, book: Path, account: str) -> str:
    """The account's `balance -x units` row, after `check` passes with nothing on stderr."""
    checked = _bea(tmp_path, book, "check", json_output=False)
    assert checked.returncode == 0, checked.stderr or checked.stdout
    report = _bea(tmp_path, book, "balance", account, "-x", "units", json_output=False)
    assert report.returncode == 0, report.stderr
    assert report.stderr == ""
    leaf = account.rpartition(":")[2]
    (line,) = [line for line in report.stdout.splitlines() if line.strip().startswith(f"{leaf} ")]
    return " ".join(line.split()[1:])


def _left_open(text: str, account: str) -> bool:
    """Whether `text` writes the account's leg with a currency and no number."""
    return re.search(rf"\n  {re.escape(account)}\s+[A-Z]+\n", text) is not None


@WHOLE_CASES
def test_details_of_a_whole_number_total_pasted_back_checks_and_reads_like_the_source(
    tmp_path: Path, entry: str, account: str, balance: str
) -> None:
    book = tmp_path / "main.bean"
    book.write_text(WHOLE + entry)
    assert _balance(tmp_path, book, account) == balance

    listed = _bea(tmp_path, book, "list", "transaction", "--details", json_output=False)

    assert listed.returncode == 0, listed.stderr
    # `-100 USD` brings no tolerance for the quotient's residue, so the leg is
    # left for booking to infer again.
    assert _left_open(listed.stdout, account), listed.stdout
    copy = tmp_path / "copy.bean"
    copy.write_text(WHOLE + "\n" + listed.stdout)
    assert _balance(tmp_path, copy, account) == balance
    # The copy's own text lists the same way, so a second copy does too.
    again = _bea(tmp_path, copy, "list", "transaction", "--details", json_output=False)
    assert again.returncode == 0, again.stderr
    assert _left_open(again.stdout, account), again.stdout


@WHOLE_CASES
def test_print_export_of_a_whole_number_total_checks_and_reads_like_the_source(
    tmp_path: Path, entry: str, account: str, balance: str
) -> None:
    book = tmp_path / "main.bean"
    book.write_text(WHOLE + entry)
    export = tmp_path / "export.bean"

    printed = _bea(tmp_path, book, "query", "PRINT", "-f", "beancount", "-o", str(export), json_output=False)

    assert printed.returncode == 0, printed.stderr
    assert _left_open(export.read_text(), account), export.read_text()
    assert _balance(tmp_path, export, account) == balance


def test_a_whole_number_leg_shows_its_number_where_nothing_reloads_or_a_tolerance_absorbs_it(tmp_path: Path) -> None:
    entry = '2026-01-03 * "Dinner in Paris"\n  Assets:Wise  90 EUR @@ 100 USD\n  Liabilities:CreditCard\n'
    book = tmp_path / "main.bean"
    book.write_text(WHOLE + entry)
    preset = tmp_path / "preset.bean"
    preset.write_text(WHOLE + 'option "inferred_tolerance_default" "*:0.001"\n' + entry)

    table = _bea(tmp_path, book, "list", "transaction", json_output=False)
    listed = _bea(tmp_path, preset, "list", "transaction", "--details", json_output=False)

    assert table.returncode == 0, table.stderr
    assert "Liabilities:CreditCard: -100 USD" in table.stdout
    assert listed.returncode == 0, listed.stderr
    # `personal@1`'s `*:0.001` absorbs the residue, so the number stays.
    assert re.search(r"\n  Liabilities:CreditCard\s+-100 USD\n", listed.stdout), listed.stdout
    copy = tmp_path / "copy.bean"
    copy.write_text(WHOLE + 'option "inferred_tolerance_default" "*:0.001"\n\n' + listed.stdout)
    assert _balance(tmp_path, copy, "Liabilities:CreditCard") == "-100 USD"
