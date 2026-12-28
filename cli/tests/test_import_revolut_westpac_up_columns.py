"""`bea import` reads Revolut's, Westpac's and Up's headers and NAB's `15 Jan 26` dates (w1/617).

None of the four imported on first contact. Revolut's `Started Date` and
`Completed Date`, Westpac's `Narrative`, and Up's `Time` and `Total (AUD)`
were no header names, and `%d %b %y` was no date format bea inferred. The
refusal's `--csv` line was a fixed `date=COLUMN,amount=COLUMN,narration=COLUMN`
that asked for `date=COLUMN` beside Westpac's `Date`. bea now reads the
names (`Time` and `Total` only where no other column claims the role, so
Monzo's `Date` beside its `Time` stays the date), reads `State` as the
status, infers `%d %b %y`, and a header refusal fills in every role the
header names. All rows are synthetic, under each bank's header as publicly
described.
"""

from __future__ import annotations

import json
import shlex
import subprocess
from pathlib import Path

import pytest

from cli.csv_mapper import infer_mapping
from tests.test_import_amount_header_currency import _text_run
from tests.test_import_source_facts import _bea

LEDGER = """option "operating_currency" "GBP"
1960-01-01 open Assets:Bank
1960-01-01 open Expenses:Uncategorized
"""
REVOLUT_HEADER = "Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance"
REVOLUT = (
    f"{REVOLUT_HEADER}\n"
    "CARD_PAYMENT,Current,2026-01-15 10:23:45,2026-01-16 08:00:01,Tesco,-12.50,0.00,GBP,COMPLETED,987.50\n"
    "TOPUP,Current,2026-01-16 09:00:00,2026-01-16 09:00:05,Top-Up by *1234,100.00,0.00,GBP,COMPLETED,1087.50\n"
    "CARD_PAYMENT,Current,2026-01-17 19:02:11,,Uber,-8.20,0.00,GBP,PENDING,\n"
    "CARD_PAYMENT,Current,2026-01-18 12:00:00,2026-01-19 12:00:00,Amazon,-30.00,0.00,GBP,REVERTED,\n"
)
REVOLUT_SPEC = "date=Started Date,amount=Amount,narration=Description,currency=Currency,status=State"
WESTPAC_HEADER = "Bank Account,Date,Narrative,Debit Amount,Credit Amount,Balance,Categories,Serial"
WESTPAC = (
    f"{WESTPAC_HEADER}\n"
    "032000123456,15/01/2026,EFTPOS WOOLWORTHS 1234 SYDNEY,12.50,,987.50,OTHER,\n"
    "032000123456,16/01/2026,SALARY ACME PTY LTD,,1500.00,2487.50,PAYMENT,\n"
)
WESTPAC_SPEC = "date=Date,debit=Debit Amount,credit=Credit Amount,narration=Narrative"
UP_HEADER = (
    "Time,BSB / Account Number,Transaction Type,Payee,Description,Category,Tags,Subtotal (AUD),Currency,"
    "Subtotal (Transaction Currency),Round Up (AUD),Total (AUD),Payment Method,Settled Date"
)
UP = (
    f"{UP_HEADER}\n"
    "2026-01-15T10:23:45+11:00,633-123 123456789,Purchase,Woolworths,Woolworths 1234 Sydney,Groceries,,-12.50,AUD,"
    "-12.50,,-12.50,Card,2026-01-16\n"
)
UP_SPEC = "date=Time,amount=Total (AUD),payee=Payee,narration=Description,currency=Currency,category=Category"
MONZO_HEADER = (
    "Transaction ID,Date,Time,Type,Name,Emoji,Category,Amount,Currency,Local amount,Local currency,"
    "Notes and #tags,Address,Receipt,Description,Category split,Money Out,Money In"
)


def _book(tmp_path: Path, name: str, body: str, currency: str = "GBP") -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER.replace("GBP", currency))
    (tmp_path / name).write_text(body)
    return ledger


def _import(tmp_path: Path, name: str, *args: str) -> subprocess.CompletedProcess[str]:
    return _bea(tmp_path, "import", name, "--account", "Assets:Bank", *args)


def _rows(result: subprocess.CompletedProcess[str]) -> list[tuple[str, str | None, str, str]]:
    assert result.returncode == 0, result.stderr
    rows = json.loads(result.stdout)["data"]["rows"]
    return [(row["date"], row["payee"], row["narration"], row["amount"]) for row in rows]


def _refusal(result: subprocess.CompletedProcess[str]) -> dict[str, object]:
    assert result.returncode == 2, result.stdout
    return json.loads(result.stderr)["error"]


@pytest.mark.parametrize(
    ("header", "spec"),
    [(WESTPAC_HEADER, WESTPAC_SPEC), (UP_HEADER, UP_SPEC)],
    ids=["westpac", "up"],
)
def test_the_header_reads_as_the_bank_means_it(header: str, spec: str) -> None:
    inferred = infer_mapping(header.split(","))

    assert inferred is not None
    assert inferred.spec == spec
    assert inferred.ambiguities == []


def test_revolut_s_two_dates_stay_ambiguous_naming_the_started_date() -> None:
    inferred = infer_mapping(REVOLUT_HEADER.split(","))

    assert inferred is not None and inferred.spec is None
    assert inferred.ambiguities == ["date (Completed Date, Started Date)"]
    assert inferred.example == REVOLUT_SPEC


@pytest.mark.parametrize(
    ("header", "role", "column"),
    [
        # Monzo writes the time of day beside its date.
        (MONZO_HEADER, "date", "Date"),
        ("Date,Description,Amount,Total", "amount", "Amount"),
        ("Date,Description,Amount,Status,State", "status", "Status"),
    ],
    ids=["monzo-date", "amount-total", "status-state"],
)
def test_a_fallback_name_never_displaces_another_claimant(header: str, role: str, column: str) -> None:
    inferred = infer_mapping(header.split(","))

    assert inferred is not None and inferred.spec is not None
    assert f"{role}={column}" in inferred.spec.split(",")


def test_a_total_beside_money_out_and_in_never_replaces_the_pair() -> None:
    # Read as the amount, a running total would be booked as every row's.
    inferred = infer_mapping(["Date", "Description", "Debit Amt", "Credit Amt", "Total"])

    assert inferred is not None and inferred.spec is None
    assert "amount" not in inferred.roles


@pytest.mark.parametrize("mapping", [[], ["--csv", "auto"]], ids=["no-csv", "csv-auto"])
def test_a_westpac_export_previews_without_a_mapping(tmp_path: Path, mapping: list[str]) -> None:
    ledger = _book(tmp_path, "westpac.csv", WESTPAC, "AUD")
    before = ledger.read_text()

    result = _import(tmp_path, "westpac.csv", *mapping)

    assert _rows(result) == [
        ("2026-01-15", None, "EFTPOS WOOLWORTHS 1234 SYDNEY", "-12.50 AUD"),
        ("2026-01-16", None, "SALARY ACME PTY LTD", "1500.00 AUD"),
    ]
    assert f"--csv {shlex.quote(WESTPAC_SPEC)} " in " ".join(json.loads(result.stdout)["data"]["notes"])
    assert ledger.read_text() == before


def test_an_up_export_previews_on_the_day_its_time_column_states(tmp_path: Path) -> None:
    _book(tmp_path, "up.csv", UP, "AUD")

    result = _import(tmp_path, "up.csv")

    assert _rows(result) == [("2026-01-15", "Woolworths", "Woolworths 1234 Sydney", "-12.50 AUD")]
    assert f"--csv {shlex.quote(UP_SPEC)} " in " ".join(json.loads(result.stdout)["data"]["notes"])


@pytest.mark.parametrize(("name", "body", "spec"), [("westpac.csv", WESTPAC, WESTPAC_SPEC), ("up.csv", UP, UP_SPEC)])
def test_the_text_run_says_which_columns_it_read(tmp_path: Path, name: str, body: str, spec: str) -> None:
    _book(tmp_path, name, body, "AUD")

    result = _text_run(tmp_path, "import", name, "--account", "Assets:Bank")

    assert result.returncode == 0, result.stderr
    assert f"Read the column mapping from the header row: --csv {shlex.quote(spec)} " in result.stderr


def test_a_revolut_export_is_refused_with_a_line_that_leaves_unposted_rows_out(tmp_path: Path) -> None:
    ledger = _book(tmp_path, "revolut.csv", REVOLUT)
    before = ledger.read_text()

    error = _refusal(_import(tmp_path, "revolut.csv"))

    assert (
        "Name them with --csv date=COLUMN,amount=Amount,narration=Description,currency=Currency,status=State "
        "--account Assets:Bank."
    ) in str(error["message"])
    assert error["details"] == [
        "Several columns could be date (Completed Date, Started Date); none was chosen. "
        f"For example: --csv {shlex.quote(REVOLUT_SPEC)}"
    ]
    assert ledger.read_text() == before

    followed = _import(tmp_path, "revolut.csv", "--csv", REVOLUT_SPEC)

    assert _rows(followed) == [
        ("2026-01-15", None, "Tesco", "-12.50 GBP"),
        ("2026-01-16", None, "Top-Up by *1234", "100.00 GBP"),
    ]
    notes = " ".join(json.loads(followed.stdout)["data"]["notes"])
    assert "Left out 1 pending row(s) (2026-01-17 19:02:11 Uber -8.20)" in notes
    assert "Left out 1 row(s) whose status says they never posted (2026-01-18 12:00:00 Amazon -30.00)" in notes


def test_a_refusal_fills_in_the_roles_its_header_names(tmp_path: Path) -> None:
    _book(tmp_path, "westpac.csv", WESTPAC.replace("Narrative", "Remarks"), "AUD")

    error = _refusal(_import(tmp_path, "westpac.csv"))

    assert str(error["message"]).endswith(
        "Money out and in are separate columns, so name them with "
        "--csv 'date=Date,debit=Debit Amount,credit=Credit Amount,narration=COLUMN' --account Assets:Bank."
    )


def test_a_refusal_never_names_a_column_of_direction_words_as_the_text(tmp_path: Path) -> None:
    # Chase heads its DEBIT/CREDIT column `Details`: offered as the
    # narration, it booked every row as "DEBIT" or "CREDIT".
    _book(tmp_path, "bank.csv", "Details,Posted,Amount\nDEBIT,2026-01-15,12.50\n")

    error = _refusal(_import(tmp_path, "bank.csv", "--csv", "auto"))

    assert str(error["message"]).endswith(
        "Name them with --csv date=COLUMN,amount=Amount,narration=COLUMN --account Assets:Bank."
    )


NAB = "Date,Amount,Description\n15 Jan 26,-12.50,WOOLWORTHS 1234 SYDNEY\n16 Jan 26,1500.00,ACME PTY LTD SALARY\n"


def test_nab_s_two_digit_year_dates_read_without_a_date_format(tmp_path: Path) -> None:
    _book(tmp_path, "nab.csv", NAB)

    result = _import(tmp_path, "nab.csv")

    assert [row[0] for row in _rows(result)] == ["2026-01-15", "2026-01-16"]
    assert json.loads(result.stdout)["data"]["date_format"] == "%d %b %y"

    text = _text_run(tmp_path, "import", "nab.csv", "--account", "Assets:Bank")

    assert text.returncode == 0, text.stderr
    assert "--date-format '%d %b %y'" in text.stderr


def test_a_named_month_s_two_digit_year_pivots_as_smart_import_reads_it(tmp_path: Path) -> None:
    """`csv-validator.ts` `fullYear` pins the same pivot as DKB's `15.01.26` (w1/567): 69–99 are the 1900s."""
    _book(tmp_path, "nab.csv", "Date,Amount,Description\n31 Dec 68,-1.00,a\n01 Jan 69,-2.00,b\n")

    assert [row[0] for row in _rows(_import(tmp_path, "nab.csv"))] == ["2068-12-31", "1969-01-01"]
