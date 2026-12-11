"""`--csv auto` reads an N26 export by the columns N26 writes (w1/562).

N26 has no `Description` column: its free text is under `Payment Reference`
and its payee under `Partner Name` (`Payee` in exports before 2023). Neither
was a synonym, so the current export was refused for having no description
column, and the older one imported with every narration empty. The fixture is
synthetic rows in N26's layout; the dashboard's parser tests read the same
file (`dashboard/src/features/importer/hooks/__tests__/fixtures/n26.csv`) and
assert the same columns.
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest

from cli.csv_mapper import infer_mapping
from tests.test_import_source_facts import _bea

N26 = Path(__file__).parent / "fixtures" / "n26.csv"
SPEC = "date=Booking Date,amount=Amount (EUR),payee=Partner Name,narration=Payment Reference"
LEGACY_HEADER = [
    "Date",
    "Payee",
    "Account number",
    "Transaction type",
    "Payment reference",
    "Amount (EUR)",
    "Amount (Foreign Currency)",
    "Type Foreign Currency",
    "Exchange Rate",
]


def test_the_n26_export_imports_with_no_csv_mapping(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text('option "operating_currency" "EUR"\n2026-01-01 open Assets:N26 EUR\n')
    shutil.copy(N26, tmp_path / N26.name)

    result = _bea(tmp_path, "import", N26.name, "--csv", "auto", "--account", "Assets:N26")

    assert result.returncode == 0, result.stderr
    payload = json.loads(result.stdout)["data"]
    assert f"--csv '{SPEC}'" in " ".join(payload["notes"])
    assert [(row["date"], row["payee"], row["narration"], row["amount"]) for row in payload["rows"]] == [
        ("2026-01-05", "Example Grocer", "Card purchase 0001", "-12.34 EUR"),
        ("2026-01-07", "Example Employer GmbH", "Salary January", "1500.00 EUR"),
    ]


def test_the_older_n26_export_keeps_its_payment_reference_as_the_narration() -> None:
    inferred = infer_mapping(LEGACY_HEADER)

    assert inferred is not None
    assert inferred.spec == "date=Date,amount=Amount (EUR),payee=Payee,narration=Payment reference"
    assert inferred.ambiguities == []


def test_beside_payee_the_n26_payee_name_is_a_tie_resolved_to_payee() -> None:
    # The dashboard ranks `Partner Name` with `Payee`, so neither reader
    # picks one of the two columns.
    inferred = infer_mapping(["Date", "Partner Name", "Payee", "Description", "Amount"])

    assert inferred is not None
    assert inferred.spec is None
    assert inferred.ambiguities == ["payee (Partner Name, Payee)"]
    assert "payee=Payee" in inferred.example.split(",")


@pytest.mark.parametrize("other", ["Description", "Memo"])
def test_beside_another_narration_column_payment_reference_claims_nothing(other: str) -> None:
    # A Wise statement carries `Payment Reference` beside `Description`, and
    # the tie booked its transfers with no text (w1/574).
    inferred = infer_mapping(["Date", "Payment Reference", other, "Amount"])

    assert inferred is not None
    assert inferred.spec == f"date=Date,amount=Amount,narration={other}"
    assert inferred.ambiguities == []
