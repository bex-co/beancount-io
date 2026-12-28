"""The `--csv` line a header refusal prints keeps the reading keys that were typed (w1/646).

`--csv encoding=cp1252` alone was told to name the columns without
`encoding=`, which asked for `encoding=cp1252` again; with `sign=ledger` or
`decimal=comma` the printed line previewed every amount with the wrong sign or
1000 times too small, exit 0. Each test takes the line out of the refusal, runs
it, and compares the rows with the control's.
"""

from __future__ import annotations

import json
import re
import shlex
import subprocess
from pathlib import Path

import pytest

from tests.test_import_source_facts import _bea

LEDGER = (
    'option "operating_currency" "EUR"\n2026-01-01 open Assets:Bank EUR\n2026-01-01 open Expenses:Uncategorized EUR\n'
)
RUN = ("import", "bank.csv", "--account", "Assets:Bank", "--csv")

UNREAD = "When,What,HowMuch\n2026-03-14,Cafe,4.50\n2026-03-15,Refund,-2.00\n"
NAMED = {"date": "When", "amount": "HowMuch", "narration": "What"}
SIGNED = [("Cafe", "-4.50 EUR"), ("Refund", "2.00 EUR")]


def _import(tmp_path: Path, spec: str) -> subprocess.CompletedProcess[str]:
    return _bea(tmp_path, *RUN, spec)


def _refusal(tmp_path: Path, spec: str) -> str:
    result = _import(tmp_path, spec)
    assert result.returncode == 2, result.stdout
    return str(json.loads(result.stderr)["error"]["message"])


def _rows(tmp_path: Path, spec: str) -> list[tuple[str, str]]:
    result = _import(tmp_path, spec)
    assert result.returncode == 0, result.stderr
    return [(row["narration"], row["amount"]) for row in json.loads(result.stdout)["data"]["rows"]]


def _printed(message: str, **columns: str) -> str:
    """The last `--csv` value in the message as the shell would pass it, each `role=COLUMN` filled in."""
    word = re.findall(r"--csv ((?:'[^']*'|[^\s'])+)", message)[-1]
    # A `;` outside quotes would end the command there.
    lexer = shlex.shlex(word.rstrip("."), posix=True, punctuation_chars=True)
    lexer.whitespace_split = True
    (value,) = list(lexer)
    for role, column in columns.items():
        value = value.replace(f"{role}=COLUMN", f"{role}={column}")
    assert "COLUMN" not in value
    return value


def _books(tmp_path: Path, csv: str, encoding: str = "utf-8") -> None:
    (tmp_path / "main.bean").write_text(LEDGER)
    (tmp_path / "bank.csv").write_text(csv, encoding=encoding)


@pytest.mark.parametrize(
    ("csv", "encoding", "typed", "columns", "rows"),
    [
        (
            "Buchung;Wozu;Betrag\n14.03.2026;Café;-4,50\n",
            "cp1252",
            "encoding=cp1252",
            {"date": "Buchung", "narration": "Wozu"},
            [("Café", "-4.50 EUR")],
        ),
        (UNREAD, "utf-8", "sign=ledger", NAMED, SIGNED),
        ("When;What;HowMuch\n2026-03-14;Rent;-1.234\n", "utf-8", "decimal=comma", NAMED, [("Rent", "-1234 EUR")]),
        (
            "When;What;HowMuch\n2026-03-14;Café;1.234\n",
            "cp1252",
            "decimal=comma,delimiter=;,sign=ledger,encoding=cp1252",
            NAMED,
            [("Café", "-1234 EUR")],
        ),
        (UNREAD, "utf-8", "delimiter=comma,sign=ledger", NAMED, SIGNED),
        (f"Report\n{UNREAD}", "utf-8", "skip=1,sign=ledger", NAMED, SIGNED),
    ],
    ids=["encoding", "sign", "decimal", "all", "comma-delimiter", "typed-skip"],
)
def test_the_columns_line_keeps_the_typed_keys(
    tmp_path: Path, csv: str, encoding: str, typed: str, columns: dict[str, str], rows: list[tuple[str, str]]
) -> None:
    _books(tmp_path, csv, encoding)
    line = _printed(_refusal(tmp_path, typed), **columns)

    assert set(typed.split(",")) <= set(line.split(","))
    assert _rows(tmp_path, line) == rows


@pytest.mark.parametrize(
    ("header", "columns"),
    [("Date,Description,Amount", {}), ("When,What,HowMuch", NAMED)],
    ids=["read", "unread"],
)
def test_the_line_reaching_a_header_further_down_keeps_the_typed_keys(
    tmp_path: Path, header: str, columns: dict[str, str]
) -> None:
    _books(tmp_path, f"Report\n{UNREAD.replace('When,What,HowMuch', header)}")
    message = _refusal(tmp_path, "sign=ledger")

    if not columns:
        assert "Pass --csv sign=ledger,skip=1 to start there." in message
    assert _rows(tmp_path, _printed(message, **columns)) == SIGNED


@pytest.mark.parametrize(
    ("csv", "encoding", "typed", "rows"),
    [
        ("14.03.2026;Café;-4,50\n15.03.2026;Kino;-9,00\n", "cp1252", "encoding=cp1252", ["-4.50 EUR", "-9.00 EUR"]),
        ("2026-03-14,Cafe,4.50\n2026-03-15,Kino,9.00\n", "utf-8", "sign=ledger", ["-4.50 EUR", "-9.00 EUR"]),
        (
            "2026-03-14,Cafe,4.50\n2026-03-15,Kino,9.00\n",
            "utf-8",
            "header=none,sign=ledger",
            ["-4.50 EUR", "-9.00 EUR"],
        ),
        ("Report\n2026-03-14,Cafe,4.50\n2026-03-15,Kino,9.00\n", "utf-8", "skip=1", ["4.50 EUR", "9.00 EUR"]),
    ],
    ids=["encoding", "sign", "header-none", "typed-skip"],
)
def test_the_positional_line_keeps_the_typed_keys(
    tmp_path: Path, csv: str, encoding: str, typed: str, rows: list[str]
) -> None:
    _books(tmp_path, csv, encoding)
    line = _printed(_refusal(tmp_path, typed))

    assert line.startswith("header=none,date=1,")
    assert [amount for _narration, amount in _rows(tmp_path, line)] == rows


def test_the_payee_only_line_keeps_the_typed_keys(tmp_path: Path) -> None:
    _books(tmp_path, "Date,Payee,Blurb,Amount\n2026-03-14,Shop,Card,4.50\n2026-03-15,,Transfer,9.00\n")
    line = _printed(_refusal(tmp_path, "sign=ledger"))

    assert line == "date=Date,amount=Amount,payee=Payee,narration=Blurb,sign=ledger"
    assert _rows(tmp_path, line) == [("Card", "-4.50 EUR"), ("Transfer", "-9.00 EUR")]


def test_the_ambiguity_example_keeps_the_typed_keys_and_skip(tmp_path: Path) -> None:
    _books(tmp_path, "Report\nDate,Description,Memo,Amount\n2026-03-14,Cafe,x,4.50\n")
    result = _import(tmp_path, "skip=1,sign=ledger")
    assert result.returncode == 2, result.stdout
    (note,) = [line for line in json.loads(result.stderr)["error"]["details"] if "For example: " in line]

    assert _rows(tmp_path, _printed(note)) == [("Cafe", "-4.50 EUR")]


def test_a_typed_mapping_is_told_the_skip_with_its_keys(tmp_path: Path) -> None:
    """The engine's hint: `skip=1` alone reads the mapping off the header, without the sign."""
    _books(tmp_path, f"Report\n{UNREAD}")
    mapping = "date=When,amount=HowMuch,narration=What"

    assert "Pass --csv skip=1 to start the header there." in _refusal(tmp_path, mapping)
    line = _printed(_refusal(tmp_path, f"{mapping},currency=EUR,sign=ledger"))
    assert line == f"{mapping},currency=EUR,sign=ledger,skip=1"
    assert _rows(tmp_path, line) == SIGNED


def test_a_typed_semicolon_is_printed_quoted_in_the_positional_line(tmp_path: Path) -> None:
    """Printed bare, the `;` ended the command in a shell."""
    _books(tmp_path, "2026-03-14;Cafe;4.50\n2026-03-15;Kino;9.00\n")
    line = _printed(_refusal(tmp_path, "date=2026-03-14,narration=Cafe,amount=4.50,delimiter=;,sign=ledger"))

    assert _rows(tmp_path, line) == [("Cafe", "-4.50 EUR"), ("Kino", "-9.00 EUR")]


@pytest.mark.parametrize("typed", ["auto", "encoding=utf-8"])
def test_without_a_key_that_changes_the_reading_the_line_reads_the_same_rows(tmp_path: Path, typed: str) -> None:
    _books(tmp_path, UNREAD)
    line = _printed(_refusal(tmp_path, typed), **NAMED)

    if typed == "auto":
        assert line == "date=When,amount=HowMuch,narration=What"
    assert _rows(tmp_path, line) == [("Cafe", "4.50 EUR"), ("Refund", "-2.00 EUR")]
