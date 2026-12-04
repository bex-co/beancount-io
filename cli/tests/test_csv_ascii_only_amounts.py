"""Bank amount text holds ASCII digits only, as Smart Import reads it (w0/007).

Python's `Decimal`, `str.isdigit` and `\\d` also read `1_000`, Arabic-Indic
and full-width digits, which neither Beancount's grammar nor Smart Import's
`parseAmount` reads: the same export booked different amounts through
`bea import --csv` and Smart Import. `require_plain_decimal` already refuses
these spellings for typed amounts; the CSV reader must refuse them too.
"""

from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path

import pytest
from typer.testing import CliRunner

from bea_engine.csv_mapper import _is_amount_spelling, _parse_amount_cell
from bea_engine.protocol import UsageError
from cli.main import app

LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Uncategorized USD
"""

# Python's extra numeric spellings: underscores, Arabic-Indic digits (as in
# Middle-Eastern bank exports), and full-width digits (as in Japanese
# exports). Smart Import refuses every one; Beancount's grammar reads none.
PYTHON_ONLY = ["1_000", "٣٥٠", "٣٥٠.٥٠", "３５００"]


@pytest.mark.parametrize("cell", PYTHON_ONLY)
@pytest.mark.parametrize("decimal_comma", [False, True])
def test_a_python_only_spelling_is_refused(cell: str, decimal_comma: bool) -> None:
    with pytest.raises(UsageError, match="cannot parse amount"):
        _parse_amount_cell("Row 1 (line 2)", "Amount", cell, decimal_comma=decimal_comma)


@pytest.mark.parametrize("cell", PYTHON_ONLY)
def test_a_python_only_spelling_casts_no_convention_vote(cell: str) -> None:
    assert _is_amount_spelling(cell) is False


@pytest.mark.parametrize("cell", ["1,234.56", "(12.50)", "-4.50"])
def test_ascii_spellings_still_parse(cell: str) -> None:
    assert _parse_amount_cell("Row 1 (line 2)", "Amount", cell, decimal_comma=False) == Decimal(
        {"1,234.56": "1234.56", "(12.50)": "-12.50", "-4.50": "-4.50"}[cell]
    )


@pytest.mark.parametrize("cell", PYTHON_ONLY[:2])
def test_import_refuses_the_row_and_writes_nothing(tmp_path: Path, bea_config_dir: Path, cell: str) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)
    source = tmp_path / "a.csv"
    source.write_text(f'Date,Description,Amount\n2026-08-01,Fine,-1.00\n2026-08-02,Rent,"{cell}"\n')
    result = CliRunner().invoke(
        app,
        [
            "--json",
            "--no-input",
            "--file",
            str(ledger),
            "import",
            str(source),
            "--csv",
            "date=Date,amount=Amount,narration=Description",
            "--account",
            "Assets:Checking",
            "--apply",
        ],
    )
    assert result.exit_code == 2, result.output
    message = json.loads(result.stderr)["error"]["message"]
    assert message.startswith(f"Row 2 (line 3): cannot parse amount {cell!r} in column 'Amount'"), message
    assert ledger.read_text() == LEDGER
