"""`bea import` reads a Lloyds and a Starling export by the columns they write (w1/572).

Lloyds splits money out and in into `Debit Amount` and `Credit Amount`, and
Starling heads its payee `Counter Party`. None was a synonym, so `--csv auto`
(and `bea import FILE` with no `--csv`) refused both, and the refusal's fixed
`amount=COLUMN` template, filled in as `amount=Debit Amount`, booked every
purchase on a debits-only export as money in with exit 0. The rows are
synthetic, in each bank's layout.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest

import bea_engine.csv_mapper as engine
from cli.csv_mapper import MONEY_SIDE_WORDS, refusal_roles
from tests.test_import_source_facts import _bea

LEDGER = """option "operating_currency" "GBP"
2026-01-01 open Assets:Lloyds GBP
2026-01-01 open Assets:Starling GBP
2026-01-01 open Expenses:Uncategorized
"""
LLOYDS_HEADER = (
    "Transaction Date,Transaction Type,Sort Code,Account Number,Transaction Description,Debit Amount,Credit Amount,"
    "Balance"
)
LLOYDS = "\r\n".join(
    [
        LLOYDS_HEADER,
        "17/01/2026,DD,'00-00-00,00000000,EXAMPLE ENERGY,45.00,,3431.60",
        "16/01/2026,FPI,'00-00-00,00000000,EXAMPLE EMPLOYER SALARY,,2500.00,3476.60",
        "15/01/2026,DEB,'00-00-00,00000000,SAMPLE GROCER 0001,23.40,,976.60",
        "",
    ]
)
LLOYDS_SPEC = "date=Transaction Date,debit=Debit Amount,credit=Credit Amount,narration=Transaction Description"
STARLING = "\n".join(
    [
        "Date,Counter Party,Reference,Type,Amount (GBP),Balance (GBP),Spending Category,Notes",
        "15/01/2026,Sample Grocer,SAMPLE GROCER 0001,CONTACTLESS,-23.40,976.60,GROCERIES,",
        "16/01/2026,Example Employer Ltd,SALARY JAN,FASTER PAYMENT,2500.00,3476.60,INCOME,",
        "",
    ]
)


@pytest.fixture
def books(tmp_path: Path) -> Path:
    (tmp_path / "main.bean").write_text(LEDGER)
    (tmp_path / "lloyds.csv").write_bytes(LLOYDS.encode())
    (tmp_path / "starling.csv").write_text(STARLING)
    return tmp_path


def _preview(result: subprocess.CompletedProcess[str]) -> tuple[str, list[tuple[str, str | None, str, str]]]:
    assert result.returncode == 0, result.stderr
    payload = json.loads(result.stdout)["data"]
    rows = [(row["date"], row["payee"], row["narration"], row["amount"]) for row in payload["rows"]]
    return " ".join(payload["notes"]), rows


def _refusal(result: subprocess.CompletedProcess[str]) -> str:
    assert result.returncode == 2, result.stdout + result.stderr
    return " ".join(json.loads(result.stderr)["error"]["message"].split())


@pytest.mark.parametrize("csv", [("--csv", "auto"), ()], ids=["csv-auto", "no-csv"])
def test_the_lloyds_export_maps_its_debit_and_credit_columns(books: Path, csv: tuple[str, ...]) -> None:
    notes, rows = _preview(_bea(books, "import", "lloyds.csv", *csv, "--account", "Assets:Lloyds"))

    assert f"--csv '{LLOYDS_SPEC}'" in notes
    assert rows == [
        ("2026-01-17", None, "EXAMPLE ENERGY", "-45.00 GBP"),
        ("2026-01-16", None, "EXAMPLE EMPLOYER SALARY", "2500.00 GBP"),
        ("2026-01-15", None, "SAMPLE GROCER 0001", "-23.40 GBP"),
    ]


def test_the_starling_export_reads_counter_party_as_the_payee(books: Path) -> None:
    notes, rows = _preview(_bea(books, "import", "starling.csv", "--csv", "auto", "--account", "Assets:Starling"))

    assert "--csv 'date=Date,amount=Amount (GBP),payee=Counter Party'" in notes
    assert rows == [
        ("2026-01-15", "Sample Grocer", "", "-23.40 GBP"),
        ("2026-01-16", "Example Employer Ltd", "", "2500.00 GBP"),
    ]


def test_a_starling_export_keeps_its_reference_when_mapped_as_the_narration(books: Path) -> None:
    # The mapping IMPORTING.md gives for keeping each payment's reference.
    spec = "date=Date,amount=Amount (GBP),payee=Counter Party,narration=Reference"

    _notes, rows = _preview(_bea(books, "import", "starling.csv", "--csv", spec, "--account", "Assets:Starling"))

    assert [(payee, narration) for _date, payee, narration, _amount in rows] == [
        ("Sample Grocer", "SAMPLE GROCER 0001"),
        ("Example Employer Ltd", "SALARY JAN"),
    ]


def test_amount_mapped_to_the_debit_column_names_the_pair_at_a_credit_row(books: Path) -> None:
    spec = "date=Transaction Date,amount=Debit Amount,narration=Transaction Description"

    message = _refusal(_bea(books, "import", "lloyds.csv", "--csv", spec, "--account", "Assets:Lloyds"))

    assert "column 'Debit Amount' is empty" in message
    assert "'Credit Amount' holds '2500.00'" in message
    assert "map 'Debit Amount' with debit= and 'Credit Amount' with credit= in --csv, in place of amount=" in message
    assert "map that column with amount=" not in message


@pytest.mark.parametrize(
    ("header", "csv", "where", "read"),
    [
        (
            "Date,Description,Debit Amt,Credit Amt,Balance",
            ("--csv", "auto"),
            "Cannot read a column mapping",
            ("Date", "Description"),
        ),
        # No column claims a role, so this is the no-importer refusal.
        ("When,What,Withdrawal Amt,Deposit Amt", (), "Choose a Python importer", ("COLUMN", "COLUMN")),
    ],
    ids=["inferred-mapping", "no-importer"],
)
def test_a_refusal_names_the_split_pair_the_header_has(
    books: Path, header: str, csv: tuple[str, ...], where: str, read: tuple[str, str]
) -> None:
    columns = header.split(",")
    debit, credit = columns[2:4]
    row = ["15/01/2026", "SAMPLE GROCER 0001", "23.40", "", "976.60"][: len(columns)]
    (books / "split.csv").write_text(f"{header}\n{','.join(row)}\n")

    message = _refusal(_bea(books, "import", "split.csv", *csv, "--account", "Assets:Lloyds"))

    assert where in message
    assert (
        "Money out and in are separate columns, so name them with "
        f"--csv 'date={read[0]},debit={debit},credit={credit},narration={read[1]}' --account Assets:Lloyds."
    ) in message
    assert "amount=COLUMN" not in message


def test_a_refusal_with_no_amount_column_names_both_forms(books: Path) -> None:
    (books / "partial.csv").write_text("Date,What,HowMuch\n2026-02-01,A,-1.00\n")

    message = _refusal(_bea(books, "import", "partial.csv", "--csv", "auto", "--account", "Assets:Lloyds"))

    assert (
        "Name them with --csv date=Date,amount=COLUMN,narration=COLUMN --account Assets:Lloyds. "
        "When money out and in are separate columns, map them with debit=COLUMN,credit=COLUMN in place of "
        "amount=COLUMN."
    ) in message


def test_a_refusal_whose_header_has_an_amount_offers_amount_alone(books: Path) -> None:
    (books / "undated.csv").write_text("When,Description,Amount\nyesterday,A,-1.00\n")

    message = _refusal(_bea(books, "import", "undated.csv", "--csv", "auto", "--account", "Assets:Lloyds"))

    assert message.endswith(
        "Name them with --csv date=COLUMN,amount=Amount,narration=Description --account Assets:Lloyds."
    )


@pytest.mark.parametrize(
    "header",
    [
        ["Date", "Description", "Debit/Credit", "Value"],  # one column naming both sides is a direction
        ["Date", "Description", "Debit", "Withdrawals", "Credit"],  # two money-out columns: no one pair
        ["Date", "Description", "Amount", "Debit", "Credit"],  # the amount column wins, as the mapping does
    ],
)
def test_no_pair_is_named_unless_one_column_names_each_side(header: list[str]) -> None:
    assert "debit" not in refusal_roles(header)


def test_the_engine_reads_the_same_money_side_words() -> None:
    assert engine._MONEY_SIDE_WORDS == MONEY_SIDE_WORDS
