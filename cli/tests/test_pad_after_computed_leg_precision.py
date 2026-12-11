"""A pad after an omitted or priced leg leaves every report at the ledger's precision (w1/576).

Beancount books a padding transaction at the asserted amount less the balance
as booked. A preset ledger books the omitted cash leg of `Expenses:Food 30` at
the tolerance's `-30.000 USD`, so a pad to `965.50 USD` inserted `-4.500 USD`,
and beside `20.00 EUR @ 1.10 USD` the leg's `-22.0000 USD` made a pad insert
`-8.0000 USD`. Those legs counted as written amounts, so one reconciliation
made `balance`, every report and `bea query`'s tables print USD to three or
four decimals. They are computed now, as an interpolated leg is: `list`, the
`--pad-from` message and the reports print cents. JSON keeps the booked numbers.
"""

from __future__ import annotations

import re
from pathlib import Path

from tests.test_list_replay_inferred_leg import _bea, _data

PAD = ("--pad-from", "Equity:OpeningBalances")


def _ok(tmp_path: Path, book: Path, *args: str) -> str:
    """A human command's output, which must succeed."""
    result = _bea(tmp_path, book, *args, json_output=False)
    assert result.returncode == 0, result.stderr or result.stdout
    return result.stdout + result.stderr


def _row(tmp_path: Path, book: Path, account: str) -> str:
    """`bea balance`'s row for the leaf `account`, as a person reads it."""
    assert _bea(tmp_path, book, "check").returncode == 0
    (line,) = [line for line in _ok(tmp_path, book, "balance", account).splitlines() if line.split()[:1] == [account]]
    return " ".join(line.split()[1:])


def _said(output: str) -> str:
    return " ".join(output.split())


def _figures(output: str) -> str:
    """The output without Beancount's padding narration, which names the booked difference."""
    return re.sub(r"for difference [-\d.]+ USD\)", "", output)


def _preset(tmp_path: Path) -> Path:
    """The item's repro: a `personal@1` bank account padded open, then a whole-dollar purchase."""
    book = tmp_path / "books" / "main.bean"
    _ok(tmp_path, book, "init", "--preset", "personal@1", "--currency", "USD", "--date", "2026-01-01")
    opened = _ok(tmp_path, book, "add", "balance", "--date", "2026-01-02", "-a", "Assets:Bank",
                 "--amount", "1000.00 USD", *PAD)  # fmt: skip
    # The control: a pad whose difference has no extra digits changes nothing.
    assert "the pad inserts 1000.00 USD into Assets:Bank" in _said(opened)
    _ok(tmp_path, book, "add", "transaction", "Groceries", "--date", "2026-01-05",
        "-p", "Expenses:Food 30", "-p", "Assets:Bank")  # fmt: skip
    assert _row(tmp_path, book, "Bank") == "970.00 USD"
    return book


def test_a_pad_after_a_tolerance_leg_keeps_every_table_in_cents(tmp_path: Path) -> None:
    book = _preset(tmp_path)

    padded = _ok(tmp_path, book, "add", "balance", "--date", "2026-02-01", "-a", "Assets:Bank",
                 "--amount", "965.50 USD", *PAD)  # fmt: skip

    assert "the pad inserts -4.50 USD into Assets:Bank" in _said(padded)
    assert _row(tmp_path, book, "Bank") == "965.50 USD"
    statement = _said(_ok(tmp_path, book, "report", "income-statement"))
    assert "Food 30.00 USD" in statement
    assert "Net Profit: -30.00 USD" in statement
    sheet = _said(_ok(tmp_path, book, "report", "balance-sheet"))
    assert "OpeningBalances -995.50 USD" in sheet
    assert "Net Worth: 965.50 USD" in sheet
    register = _ok(tmp_path, book, "report", "register", "Assets:Bank")
    assert "1,000.00 USD" in register
    assert "Balance check: 965.50 USD" in register
    table = _ok(tmp_path, book, "query", "SELECT account, sum(position) AS total GROUP BY account ORDER BY account")
    assert [" ".join(line.split()) for line in table.splitlines()[2:]] == [
        "Assets:Bank 965.50 USD",
        "Equity:OpeningBalances -995.50 USD",
        "Expenses:Food 30.00 USD",
    ]
    listed = _ok(tmp_path, book, "list", "transaction")
    assert "Assets:Bank: -4.50 USD; Equity:OpeningBalances: 4.50 USD" in listed
    assert "Assets:Bank: 1000.00 USD; Equity:OpeningBalances: -1000.00 USD" in listed
    printed = _ok(tmp_path, book, "query", "-f", "beancount", "PRINT FROM date = 2026-01-31")
    assert re.search(r"^\s+Assets:Bank\s+-4\.50 USD$", printed, re.M), printed
    for text in (statement, sheet, register, table, listed):
        assert not re.search(r"\d\.\d{3} USD", _figures(text)), text


def test_json_keeps_the_booked_padding(tmp_path: Path) -> None:
    book = _preset(tmp_path)
    _ok(tmp_path, book, "add", "balance", "--date", "2026-02-01", "-a", "Assets:Bank", "--amount", "965.50 USD", *PAD)

    sheet = _data(_bea(tmp_path, book, "report", "balance-sheet"))
    (padding, *_) = _data(_bea(tmp_path, book, "list", "transaction"))

    assert sheet["net_worth"] == {"USD": "965.500"}
    assert padding["flag"] == "P"
    assert padding["postings"][0]["units"] == {"number": "-4.500", "currency": "USD"}


def test_a_pad_after_a_priced_leg_prints_the_cents_its_assertion_writes(tmp_path: Path) -> None:
    book = tmp_path / "books" / "main.bean"
    _ok(tmp_path, book, "init", "--currency", "USD", "--date", "2026-01-01",
        "--opening-balance", "Assets:Checking 1000")  # fmt: skip
    _ok(tmp_path, book, "add", "transaction", "Paris dinner", "--date", "2026-01-10",
        "-p", "Expenses:Dining 20.00 EUR @ 1.10 USD", "-p", "Assets:Checking")  # fmt: skip
    # USD is written only in whole numbers so far.
    assert _row(tmp_path, book, "Checking") == "978 USD"

    padded = _ok(tmp_path, book, "add", "balance", "--date", "2026-02-01", "-a", "Assets:Checking",
                 "--amount", "970.00 USD", *PAD)  # fmt: skip

    assert "the pad inserts -8.00 USD into Assets:Checking" in _said(padded)
    assert _row(tmp_path, book, "Checking") == "970.00 USD"
    register = _said(_ok(tmp_path, book, "report", "register", "Assets:Checking"))
    for figure in ("1,000.00 USD", "-22.00 USD", "-8.00 USD", "Balance check: 970.00 USD"):
        assert figure in register
    listed = _ok(tmp_path, book, "list", "transaction")
    assert "Assets:Checking: -8.00 USD; Equity:OpeningBalances: 8.00 USD" in listed
    assert "Assets:Checking: -22.00 USD" in listed
    assert ".0000 USD" not in _figures(register + listed)


def test_a_pad_keeps_a_third_decimal_the_ledger_writes(tmp_path: Path) -> None:
    book = tmp_path / "main.bean"
    book.write_text(
        'option "operating_currency" "USD"\n'
        "2026-01-01 open Assets:Bank USD\n"
        "2026-01-01 open Expenses:Fees USD\n"
        "2026-01-01 open Equity:OpeningBalances USD\n"
        '\n2026-01-05 * "Fee"\n  Expenses:Fees  0.125 USD\n  Assets:Bank\n'
    )

    real = _ok(tmp_path, book, "add", "balance", "--date", "2026-02-01", "-a", "Assets:Bank",
               "--amount", "100.00 USD", *PAD)  # fmt: skip
    # The reports print USD at the three places `0.125` writes, so a pad's
    # zeros down to those stay.
    zeros = _ok(tmp_path, book, "add", "balance", "--date", "2026-03-01", "-a", "Assets:Bank",
                "--amount", "104.50 USD", *PAD)  # fmt: skip

    assert "the pad inserts 100.125 USD into Assets:Bank" in _said(real)
    assert "the pad inserts 4.500 USD into Assets:Bank" in _said(zeros)
    assert _row(tmp_path, book, "Bank") == "104.500 USD"
    listed = _ok(tmp_path, book, "list", "transaction")
    assert "Assets:Bank: 100.125 USD; Equity:OpeningBalances: -100.125 USD" in listed
    assert "Assets:Bank: 4.500 USD; Equity:OpeningBalances: -4.500 USD" in listed
