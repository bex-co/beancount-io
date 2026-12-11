"""An ID one export repeats with different data is refused in its importer's terms (w1/588).

w1/168 sent the in-export repeat to the source file, and added "or map a
different id column", which only a CSV mapping has. An OFX row's ID is always
`ofx:<FITID>`, so its fix is a `<STMTTRN>` row of the file, and a `--config`
importer's ID comes from the keys `--id-key` names. Neither the row reason nor
the refusal said which ID repeated. All ids and amounts below are invented.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from cli.main import app
from tests.conftest import write_ofx

runner = CliRunner()

ACCOUNT = "Assets:Bank:Checking"
LEDGER = f"""option "operating_currency" "USD"
2026-01-01 open {ACCOUNT} USD
2026-01-01 open Expenses:Uncategorized USD
"""
REVIEW = "Import needs review; nothing was written. "
FILE_FIX = "correct or drop one of those rows in the source file"

IMPORTER = f"""import csv, datetime
from decimal import Decimal
from beancount.core import amount, data


class Bank:
    name = "bank"

    def identify(self, filepath):
        return filepath.endswith(".csv")

    def account(self, filepath):
        return "{ACCOUNT}"

    def extract(self, filepath, existing):
        out = []
        with open(filepath) as handle:
            for index, row in enumerate(csv.DictReader(handle), start=2):
                meta = data.new_metadata(filepath, index)
                meta["bankref"] = row["Ref"]
                if row["Own"]:
                    meta["import-id"] = row["Own"]
                number = Decimal(row["Amount"])
                postings = [
                    data.Posting("{ACCOUNT}", amount.Amount(number, "USD"), None, None, None, None),
                    data.Posting("Expenses:Uncategorized", amount.Amount(-number, "USD"), None, None, None, None),
                ]
                out.append(data.Transaction(meta, datetime.date.fromisoformat(row["Date"]), "*", None,
                                            row["Description"], frozenset(), frozenset(), postings))
        return out


CONFIG = [Bank()]
"""


@pytest.fixture
def book(tmp_path: Path, bea_config_dir: Path) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)
    return ledger


@pytest.fixture
def ofx_book(book: Path, beangulp_engine: str, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    monkeypatch.delenv("BEA_ENGINE_DIR", raising=False)
    return book


def _refusal(book: Path, *args: str) -> dict[str, Any]:
    """Preview, then `--apply`: the refusal, after proving it wrote nothing."""
    before = book.read_bytes()
    preview = runner.invoke(app, ["--json", "--no-input", "--file", str(book), "import", *args])
    assert preview.exit_code == 0, preview.output
    applied = runner.invoke(app, ["--json", "--no-input", "--file", str(book), "import", *args, "--apply"])
    assert applied.exit_code == 4, applied.output
    error = json.loads(applied.stderr)["error"]
    assert error["category"] == "conflict"
    assert book.read_bytes() == before
    rows = error["result"]["rows"]
    assert rows == json.loads(preview.stdout)["data"]["rows"]
    conflicts = [row for row in rows if row["status"] == "conflict"]
    assert error["details"] == [f"Row {row['row']} (conflict): {row['reason']}" for row in conflicts]
    return error


def _reasons(error: dict[str, Any]) -> list[str]:
    return [row["reason"] for row in error["result"]["rows"] if row["status"] == "conflict"]


def test_an_ofx_fitid_repeat_names_the_fitid_and_the_file(ofx_book: Path) -> None:
    source = write_ofx(
        ofx_book.parent / "dup.ofx",
        [
            ("DEBIT", "20260203", "-12.34", "0", "COFFEE SHOP", None),
            ("DEBIT", "20260204", "-40.00", "0", "FUEL STATION", None),
        ],
    )

    error = _refusal(ofx_book, str(source), "--account", ACCOUNT)

    assert _reasons(error) == ["Stable ID ofx:0 repeats row 1 of this import with different transaction data."]
    assert error["message"] == (
        f"{REVIEW}The bank sent FITID 0 for different transactions in dup.ofx — correct or remove one of those "
        "<STMTTRN> rows in the file."
    )


def test_several_repeated_fitids_are_each_named(ofx_book: Path) -> None:
    source = write_ofx(
        ofx_book.parent / "dup.ofx",
        [
            ("DEBIT", "20260203", "-12.34", "A-7", "COFFEE SHOP", None),
            ("DEBIT", "20260204", "-40.00", "A-7", "FUEL STATION", None),
            ("DEBIT", "20260205", "-3.00", "B-9", "NEWSSTAND", None),
            ("DEBIT", "20260206", "-9.00", "B-9", "BAKERY", None),
            ("DEBIT", "20260207", "-5.00", "C-1", "KIOSK", None),
        ],
    )

    error = _refusal(ofx_book, str(source), "--account", ACCOUNT)

    assert [row["status"] for row in error["result"]["rows"]] == ["new", "conflict", "new", "conflict", "new"]
    assert _reasons(error) == [
        "Stable ID ofx:A-7 repeats row 1 of this import with different transaction data.",
        "Stable ID ofx:B-9 repeats row 3 of this import with different transaction data.",
    ]
    assert "each of FITIDs A-7, B-9 for different transactions in dup.ofx" in error["message"]
    assert "id column" not in error["message"]


@pytest.mark.parametrize(
    ("own", "id_key", "fix"),
    [
        ("", ["--id-key", "bankref"], "or read the ID from a metadata key unique to each transaction with --id-key"),
        ("own-1", [], "or have the importer write an import-id unique to each transaction"),
    ],
    ids=["read-key", "importer-import-id"],
)
def test_a_config_import_points_at_its_own_id(book: Path, own: str, id_key: list[str], fix: str) -> None:
    (book.parent / "importers.py").write_text(IMPORTER)
    source = book.parent / "statement.csv"
    source.write_text(
        "Date,Description,Amount,Ref,Own\n"
        f"2026-02-03,COFFEE SHOP,-12.34,X1,{own}\n"
        f"2026-02-04,FUEL STATION,-40.00,{'X2' if own else 'X1'},{own}\n"
    )

    error = _refusal(book, str(source), "--config", str(book.parent / "importers.py"), *id_key)

    repeated = own or "bankref:X1"
    assert _reasons(error) == [f"Stable ID {repeated} repeats row 1 of this import with different transaction data."]
    assert error["message"] == (
        f"{REVIEW}A stable ID repeats within this export with different data — {FILE_FIX}, {fix}."
    )


def test_a_csv_import_keeps_the_id_column_advice(book: Path) -> None:
    source = book.parent / "statement.csv"
    source.write_text(
        "Date,Description,Amount,Id\n2026-02-03,COFFEE SHOP,-12.34,Q9\n2026-02-04,FUEL STATION,-40.00,Q9\n"
    )

    error = _refusal(
        book, str(source), "--csv", "date=Date,amount=Amount,narration=Description,id=Id", "--account", ACCOUNT
    )

    assert _reasons(error) == ["Stable ID bank:Q9 repeats row 1 of this import with different transaction data."]
    assert error["message"] == (
        f"{REVIEW}A stable ID repeats within this export with different data — {FILE_FIX}, or map a different id "
        "column."
    )
