"""`--csv auto` reads a Chase export by the columns the bank means (w0/m11).

Chase's checking export heads its DEBIT/CREDIT column `Details`, a narration
synonym. `--csv auto` refused the file as ambiguous and suggested
`narration=Details`, which booked every narration as "DEBIT" or "CREDIT".
The fixtures are synthetic rows in Chase's layouts; the dashboard's parser
tests read the same files (`dashboard/src/features/importer/hooks/__tests__/
fixtures/chase-*.csv`) and assert the same columns.
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest

from cli.csv_mapper import DIRECTION_WORDS, direction_word_columns, infer_mapping
from tests.test_import_source_facts import _bea

FIXTURES = Path(__file__).parent / "fixtures"
CHECKING = FIXTURES / "chase-checking.csv"
CARD = FIXTURES / "chase-card.csv"
CHECKING_HEADER = ["Details", "Posting Date", "Description", "Amount", "Type", "Balance", "Check or Slip #"]
CARD_HEADER = ["Card", "Transaction Date", "Post Date", "Description", "Category", "Type", "Amount", "Memo"]


def _import(tmp_path: Path, fixture: Path) -> tuple[int, dict]:
    (tmp_path / "main.bean").write_text('option "operating_currency" "USD"\n2020-01-01 open Assets:Bank USD\n')
    shutil.copy(fixture, tmp_path / fixture.name)
    result = _bea(tmp_path, "import", fixture.name, "--csv", "auto", "--account", "Assets:Bank")
    return result.returncode, json.loads(result.stdout or result.stderr)


def test_the_checking_export_imports_with_description_as_the_narration(tmp_path: Path) -> None:
    code, payload = _import(tmp_path, CHECKING)

    assert code == 0, payload
    rows = payload["data"]["rows"]
    assert [(row["date"], row["narration"], row["amount"]) for row in rows] == [
        ("2026-09-13", "Online Transfer to Savings", "-2500.00 USD"),
        ("2026-09-12", "Payroll Example Corp", "3100.00 USD"),
        ("2026-09-10", "Sample Grocery 0042", "-54.21 USD"),
    ]
    assert not any(row.get("payee") for row in rows)


def test_the_card_export_refusal_names_transaction_date_and_description(tmp_path: Path) -> None:
    code, payload = _import(tmp_path, CARD)

    assert code == 2
    details = " ".join(payload["error"]["details"])
    assert "--csv 'date=Transaction Date,amount=Amount,narration=Description," in details


def test_a_details_column_of_debit_credit_words_is_never_a_narration_candidate() -> None:
    directions = direction_word_columns(CHECKING)

    assert directions == {"Details"}
    inferred = infer_mapping(CHECKING_HEADER, directions)
    assert inferred is not None
    assert inferred.spec == "date=Posting Date,amount=Amount,narration=Description"
    assert inferred.ambiguities == []


def test_a_column_with_other_values_stays_a_candidate(tmp_path: Path) -> None:
    # Chase also writes CHECK in Details: the column is then text, the
    # ambiguity stands, and its example still names Description.
    source = tmp_path / "bank.csv"
    source.write_text(CHECKING.read_text() + "CHECK,09/08/2026,CHECK 1012,-120.00,CHECK_PAID,3779.96,1012,\n")

    directions = direction_word_columns(source)
    inferred = infer_mapping(CHECKING_HEADER, directions)

    assert directions == frozenset()
    assert inferred is not None and inferred.spec is None
    assert inferred.ambiguities == ["narration (Description, Details)"]
    assert inferred.example == "date=Posting Date,amount=Amount,narration=Description"


@pytest.mark.parametrize(
    ("header", "role", "meant"),
    [
        (["Post Date", "Transaction Date", "Description", "Amount"], "date", "Transaction Date"),
        (["Post Date", "Trans. Date", "Description", "Amount"], "date", "Trans. Date"),
        (["Booking Date", "Date", "Description", "Amount"], "date", "Date"),
        (["Date", "Details", "Memo", "Description", "Amount"], "narration", "Description"),
        (["Date", "Name", "Payee", "Description", "Amount"], "payee", "Payee"),
    ],
)
def test_an_ambiguous_example_names_the_synonym_listed_first(header: list[str], role: str, meant: str) -> None:
    inferred = infer_mapping(header)

    assert inferred is not None
    assert f"{role}={meant}" in inferred.example.split(",")


def test_the_card_header_example_names_what_the_bank_means() -> None:
    inferred = infer_mapping(CARD_HEADER, direction_word_columns(CARD))

    assert inferred is not None and inferred.spec is None
    assert inferred.example == "date=Transaction Date,amount=Amount,narration=Description,category=Category"


DISCOVER_CSV = (
    "Trans. Date,Post Date,Description,Amount,Category\n"
    "01/31/2025,02/03/2025,SHELL OIL 57444,40.00,Gasoline\n"
    "02/05/2025,02/05/2025,INTERNET PAYMENT - THANK YOU,-200.00,Payments and Credits\n"
)


def test_a_discover_export_is_ambiguous_between_trans_date_and_post_date(tmp_path: Path) -> None:
    # Discover abbreviates the purchase date: an unrecognized `Trans. Date`
    # left `Post Date` the only claimant, and a 01/31 purchase booked on 02/03.
    (tmp_path / "main.bean").write_text('option "operating_currency" "USD"\n2020-01-01 open Liabilities:Card USD\n')
    (tmp_path / "discover.csv").write_text(DISCOVER_CSV)

    result = _bea(tmp_path, "import", "discover.csv", "--csv", "auto", "--account", "Liabilities:Card")

    assert result.returncode == 2, result.stdout
    details = " ".join(json.loads(result.stderr)["error"]["details"])
    assert "Several columns could be date (Post Date, Trans. Date)" in details
    assert "--csv 'date=Trans. Date,amount=Amount,narration=Description,category=Category'" in details


@pytest.mark.parametrize("header", ["Trans. Date", "Trans Date", "Txn Date", "TRANS. DATE"])
def test_a_short_transaction_date_header_alone_is_the_date(header: str) -> None:
    inferred = infer_mapping([header, "Description", "Amount"])

    assert inferred is not None
    assert inferred.spec == f"date={header},amount=Amount,narration=Description"
    assert inferred.ambiguities == []


def test_a_trans_date_only_export_books_each_row_on_its_purchase_date(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text('option "operating_currency" "USD"\n2020-01-01 open Liabilities:Card USD\n')
    rows = [line.split(",") for line in DISCOVER_CSV.splitlines()]
    (tmp_path / "discover.csv").write_text("".join(",".join([row[0], *row[2:]]) + "\n" for row in rows))

    result = _bea(tmp_path, "import", "discover.csv", "--csv", "auto", "--account", "Liabilities:Card")

    assert result.returncode == 0, result.stderr
    assert [row["date"] for row in json.loads(result.stdout)["data"]["rows"]] == ["2025-01-31", "2025-02-05"]


def test_a_header_repeated_at_a_page_break_does_not_hide_the_direction_column(tmp_path: Path) -> None:
    header, *rows = CHECKING.read_text().splitlines(keepends=True)
    source = tmp_path / "bank.csv"
    source.write_text("".join([header, rows[0], header, *rows[1:]]))

    assert direction_word_columns(source) == {"Details"}


def test_an_unreadable_file_names_no_direction_column(tmp_path: Path) -> None:
    source = tmp_path / "bank.csv"
    source.write_text('Date,Details,Amount\n2026-09-13,"DEBIT,-1.00\n')

    assert direction_word_columns(source) == frozenset()
    assert direction_word_columns(tmp_path / "missing.csv") == frozenset()


def test_the_frontend_reads_the_engines_direction_words() -> None:
    from bea_engine import csv_mapper as engine

    assert engine._DIRECTION_WORDS == DIRECTION_WORDS
