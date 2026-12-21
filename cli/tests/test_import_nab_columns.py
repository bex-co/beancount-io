"""`bea import` reads a NAB export's `Transaction Details` as the narration (w1/616).

NAB heads its description `Transaction Details` and fills `Merchant Name`
for card purchases only. Inference read `Merchant Name` as the payee, did
not know `Transaction Details`, and accepted the mapping because one text
role was read: every salary and transfer was written with no payee and no
narration, exit 0, and two same-day transfers of one amount were offered as
each other's duplicates. bea now reads the name, refuses an inferred
mapping whose only text is a payee that rows leave blank while an unmapped
column holds their text, and notes the rows an explicit mapping writes with
no text. All rows are synthetic, under NAB's header as publicly described.
"""

from __future__ import annotations

import json
import shlex
import subprocess
from pathlib import Path

import pytest

from cli.csv_mapper import infer_mapping
from tests.test_import_amount_header_currency import _text_run
from tests.test_import_source_facts import _bea, _written

HEADER = "Date,Amount,Account Number,,Transaction Type,Transaction Details,Balance,Category,Merchant Name"
NAB = (
    f"{HEADER}\n"
    "15 Jan 26,-12.50,123456789,,EFTPOS DEBIT,WOOLWORTHS 1234 SYDNEY,987.50,Groceries,Woolworths\n"
    "16 Jan 26,1500.00,123456789,,SALARY,ACME PTY LTD SALARY,2487.50,Income,\n"
    "17 Jan 26,-200.00,123456789,,TRANSFER DEBIT,TRANSFER TO J SMITH RENT,2287.50,Transfers out,\n"
)
SPEC = "date=Date,amount=Amount,payee=Merchant Name,narration=Transaction Details,category=Category"
#: NAB's two-digit-year dates, which inference does not read yet (w1/617).
DATES = ("--date-format", "%d %b %y")
#: A payee-only header whose description column bea does not read.
REMARKS = (
    "Date,Amount,Merchant Name,Remarks\n"
    "2026-01-15,-12.50,Woolworths,Card purchase 1234\n"
    "2026-01-16,1500.00,,ACME PTY LTD SALARY\n"
)
PAYEE_ONLY = "date=Date,amount=Amount,payee=Merchant Name"
TEXTLESS_NOTE = "1 row(s) have no payee and no narration (row 2), so they are written with no text"


def _book(tmp_path: Path, name: str, body: str) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(
        'option "operating_currency" "AUD"\n2026-01-01 open Assets:NAB AUD\n2026-01-01 open Expenses:Uncategorized\n'
    )
    (tmp_path / name).write_text(body)
    return ledger


def _import(tmp_path: Path, name: str, *args: str) -> subprocess.CompletedProcess[str]:
    return _bea(tmp_path, "import", name, "--account", "Assets:NAB", *args)


def _rows(result: subprocess.CompletedProcess[str]) -> list[tuple[str, str | None, str]]:
    return [(row["date"], row["payee"], row["narration"]) for row in json.loads(result.stdout)["data"]["rows"]]


def test_the_nab_header_reads_transaction_details_as_the_narration() -> None:
    inferred = infer_mapping(HEADER.split(","))

    assert inferred is not None
    assert inferred.spec == SPEC
    assert inferred.ambiguities == []


@pytest.mark.parametrize("mapping", [[], ["--csv", "auto"]])
def test_a_nab_export_writes_every_row_with_its_details(tmp_path: Path, mapping: list[str]) -> None:
    ledger = _book(tmp_path, "nab.csv", NAB)

    result = _import(tmp_path, "nab.csv", *mapping, *DATES, "--apply")

    assert _written(result) == 3
    notes = " ".join(json.loads(result.stdout)["data"]["notes"])
    assert f"--csv {shlex.quote(SPEC)} " in notes
    assert "no payee and no narration" not in notes
    assert _rows(result) == [
        ("2026-01-15", "Woolworths", "WOOLWORTHS 1234 SYDNEY"),
        ("2026-01-16", None, "ACME PTY LTD SALARY"),
        ("2026-01-17", None, "TRANSFER TO J SMITH RENT"),
    ]
    text = ledger.read_text()
    assert '2026-01-15 ! "Woolworths" "WOOLWORTHS 1234 SYDNEY"' in text
    assert '2026-01-16 ! "ACME PTY LTD SALARY"' in text
    assert '2026-01-17 ! "TRANSFER TO J SMITH RENT"' in text
    assert _bea(tmp_path, "check").returncode == 0


def test_a_nab_export_says_in_text_which_column_it_read_as_the_narration(tmp_path: Path) -> None:
    _book(tmp_path, "nab.csv", NAB)

    result = _text_run(tmp_path, "import", "nab.csv", "--account", "Assets:NAB", *DATES)

    assert result.returncode == 0, result.stderr
    assert f"Read the column mapping from the header row: --csv {shlex.quote(SPEC)} " in result.stderr
    assert "ACME PTY LTD SALARY" in result.stdout


def test_two_same_day_transfers_of_one_amount_are_no_duplicates(tmp_path: Path) -> None:
    _book(
        tmp_path,
        "nab.csv",
        f"{HEADER}\n"
        "17 Jan 26,-200.00,123456789,,TRANSFER DEBIT,TRANSFER TO J SMITH RENT,2287.50,Transfers out,\n"
        "17 Jan 26,-200.00,123456789,,TRANSFER DEBIT,TRANSFER TO A JONES LOAN,2087.50,Transfers out,\n",
    )

    result = _import(tmp_path, "nab.csv", *DATES)

    assert result.returncode == 0, result.stderr
    data = json.loads(result.stdout)["data"]
    assert (data["ready"], data["possible_duplicates"]) == (2, 0)
    assert [row["status"] for row in data["rows"]] == ["new", "new"]


@pytest.mark.parametrize("mapping", [[], ["--csv", "auto"]])
def test_a_payee_only_reading_that_rows_leave_blank_is_refused(tmp_path: Path, mapping: list[str]) -> None:
    ledger = _book(tmp_path, "bank.csv", REMARKS)
    before = ledger.read_bytes()

    # Twice: the refusal remembers nothing, so the second run is refused alike.
    for _ in range(2):
        result = _import(tmp_path, "bank.csv", *mapping, "--apply")

        assert result.returncode == 2, result.stdout
        message = json.loads(result.stderr)["error"]["message"]
        assert "1 of 2 rows leave its payee column 'Merchant Name' blank" in message
        assert "with no payee and no narration" in message
        assert (
            "Column 'Remarks' holds their text: "
            "--csv 'date=Date,amount=Amount,payee=Merchant Name,narration=Remarks' --account Assets:NAB."
        ) in message
        assert ledger.read_bytes() == before

    # The line it offers pastes back and writes both rows with their text.
    pasted = _import(tmp_path, "bank.csv", "--csv", f"{PAYEE_ONLY},narration=Remarks", "--apply")
    assert _written(pasted) == 2
    assert _rows(pasted) == [
        ("2026-01-15", "Woolworths", "Card purchase 1234"),
        ("2026-01-16", None, "ACME PTY LTD SALARY"),
    ]


def test_the_refusal_names_every_unmapped_column_holding_text_and_leaves_the_choice(tmp_path: Path) -> None:
    # NAB's header with its description under a name bea does not read.
    _book(tmp_path, "nab.csv", NAB.replace("Transaction Details", "Remarks"))

    result = _text_run(tmp_path, "import", "nab.csv", "--account", "Assets:NAB", *DATES)

    assert result.returncode == 2, result.stdout
    # The account number, the balance and the blank unnamed column hold no text.
    assert (
        "2 of 3 rows leave its payee column 'Merchant Name' blank, so they would be written with no payee and no "
        "narration. Columns 'Transaction Type' and 'Remarks' hold their text; map the one that describes each row: "
        "--csv 'date=Date,amount=Amount,payee=Merchant Name,category=Category,narration=COLUMN' --account Assets:NAB."
    ) in " ".join(result.stderr.split())


def test_a_payee_every_row_fills_is_read_as_before(tmp_path: Path) -> None:
    _book(tmp_path, "bank.csv", REMARKS.replace(",,ACME", ",ACME PTY LTD,ACME"))

    result = _import(tmp_path, "bank.csv")

    assert result.returncode == 0, result.stderr
    assert f"--csv {shlex.quote(PAYEE_ONLY)} " in " ".join(json.loads(result.stdout)["data"]["notes"])


def test_a_file_with_no_other_text_imports_its_blank_row_with_the_note(tmp_path: Path) -> None:
    # No column holds the row's text, so no mapping could give it any.
    _book(
        tmp_path,
        "bank.csv",
        "Date,Amount,Merchant Name,Balance\n2026-01-15,-12.50,Woolworths,987.50\n2026-01-16,1500.00,,2487.50\n",
    )

    result = _import(tmp_path, "bank.csv", "--apply")

    assert _written(result) == 2
    assert TEXTLESS_NOTE in " ".join(json.loads(result.stdout)["data"]["notes"])


def test_an_explicit_payee_only_mapping_writes_as_asked_and_counts_the_rows_with_no_text(tmp_path: Path) -> None:
    ledger = _book(tmp_path, "bank.csv", REMARKS)

    preview = _text_run(tmp_path, "import", "bank.csv", "--account", "Assets:NAB", "--csv", PAYEE_ONLY)
    applied = _import(tmp_path, "bank.csv", "--csv", PAYEE_ONLY, "--apply")

    assert preview.returncode == 0, preview.stderr
    assert f"{TEXTLESS_NOTE} and only their date and amount tell them apart." in preview.stderr
    assert "Add narration=COLUMN to the --csv mapping" in preview.stderr
    assert _written(applied) == 2
    assert TEXTLESS_NOTE in " ".join(json.loads(applied.stdout)["data"]["notes"])
    assert "2026-01-16 !\n" in ledger.read_text()


def test_a_mapped_narration_left_blank_is_counted_without_advice_to_map_one(tmp_path: Path) -> None:
    _book(tmp_path, "bank.csv", "Date,Amount,Description\n2026-01-15,-12.50,Coffee\n2026-01-16,1500.00,\n")

    result = _import(tmp_path, "bank.csv")

    assert result.returncode == 0, result.stderr
    notes = " ".join(json.loads(result.stdout)["data"]["notes"])
    assert TEXTLESS_NOTE in notes
    assert "narration=COLUMN" not in notes
