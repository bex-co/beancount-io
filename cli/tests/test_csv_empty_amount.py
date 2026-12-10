"""An empty single-amount cell is refused as empty, not as a bad spelling (w1/543).

A Bank of America checking export opens its rows with
`Beginning balance as of …`, whose Amount cell is empty and whose figure sits
in `Running Bal.`. The cell reached the number parser, which called `''`
unparseable and listed the accepted spellings: advice about decimals for a
cell with no number in it, and no way past the row. The row is still refused,
never left out, because an `amount=` mapped to the wrong column would then drop
real transactions without a word.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from typer.testing import CliRunner

from cli.main import app

LEDGER = """option "operating_currency" "USD"
2025-01-01 open Assets:Bank:BofA USD
2025-01-01 open Expenses:Uncategorized USD
"""
# The download as Bank of America serves it: a summary block, a blank line,
# then the transaction header on line 7 and the beginning-balance row on line 8.
STATEMENT = (
    "Description,,Summary Amt.\n"
    'Beginning balance as of 01/01/2025,,"1,000.00"\n'
    'Total credits,,"500.00"\n'
    'Total debits,,"-200.00"\n'
    'Ending balance as of 01/31/2025,,"1,300.00"\n'
    "\n"
    "Date,Description,Amount,Running Bal.\n"
    '01/01/2025,Beginning balance as of 01/01/2025,{cell},"1,000.00"\n'
    '01/15/2025,"PAYROLL ACME DES:PAYROLL","500.00","1,500.00"\n'
    '01/20/2025,"CHECKCARD 0119 SAFEWAY","-200.00","1,300.00"\n'
)
EMPTY = (
    "Row 1 (line 8): column 'Amount' is empty (01/01/2025 Beginning balance as of 01/01/2025), so there is "
    "nothing to book. If this line is not a transaction, such as a statement's beginning-balance line, delete it "
    "from the file and import again; if the row's amount is in another column, map that column with amount= in "
    "--csv. Nothing was written."
)
SPELLINGS = "Accepted: plain decimals (1000.50)"


@pytest.fixture
def ledger(tmp_path: Path, bea_config_dir: Path) -> Path:
    path = tmp_path / "main.bean"
    path.write_text(LEDGER)
    return path


def _import(ledger: Path, name: str, body: str, *args: str, json_output: bool = False) -> tuple[int, str, str]:
    source = ledger.parent / name
    source.write_text(body)
    prefix = ["--json"] if json_output else []
    result = CliRunner().invoke(
        app,
        [*prefix, "--no-input", "--file", str(ledger), "import", str(source), "--account", "Assets:Bank:BofA", *args],
    )
    return result.exit_code, result.stdout, result.stderr


def _error(stderr: str) -> dict[str, object]:
    return json.loads(stderr)["error"]


def test_the_statement_names_its_header_line_first(ledger: Path) -> None:
    code, _stdout, stderr = _import(ledger, "stmt.csv", STATEMENT.format(cell=""))

    assert code == 2
    assert "Pass --csv skip=6" in stderr


@pytest.mark.parametrize("apply", [False, True], ids=["preview", "apply"])
def test_the_beginning_balance_row_is_refused_as_empty_in_text(ledger: Path, apply: bool) -> None:
    extra = ("--apply",) if apply else ()
    code, _stdout, stderr = _import(ledger, "stmt.csv", STATEMENT.format(cell=""), "--csv", "skip=6", *extra)

    assert code == 2, stderr
    assert EMPTY in " ".join(stderr.split())
    assert SPELLINGS not in stderr
    assert ledger.read_text() == LEDGER


@pytest.mark.parametrize("cell", ["", "   ", '"  "'], ids=["empty", "spaces", "quoted-spaces"])
@pytest.mark.parametrize("apply", [False, True], ids=["preview", "apply"])
def test_an_empty_or_whitespace_amount_is_refused_as_empty_in_json(ledger: Path, cell: str, apply: bool) -> None:
    extra = ("--apply",) if apply else ()
    code, stdout, stderr = _import(
        ledger, "stmt.csv", STATEMENT.format(cell=cell), "--csv", "skip=6", *extra, json_output=True
    )

    assert code == 2, stdout
    error = _error(stderr)
    assert error["category"] == "usage"
    assert error["exit_code"] == 2
    assert error["message"] == EMPTY
    assert ledger.read_text() == LEDGER


def test_once_the_row_is_deleted_the_rest_of_the_statement_imports(ledger: Path) -> None:
    lines = STATEMENT.format(cell="").splitlines(keepends=True)
    del lines[7]

    code, stdout, stderr = _import(ledger, "stmt.csv", "".join(lines), "--csv", "skip=6", "--apply", json_output=True)

    assert code == 0, stderr
    data = json.loads(stdout)["data"]
    assert [row["amount"] for row in data["rows"]] == ["500.00 USD", "-200.00 USD"]
    assert data["written"] == 2


def test_a_direction_column_gets_the_same_refusal(ledger: Path) -> None:
    body = "Date,Description,Amount,Type\n2025-01-02,Opening balance,,CREDIT\n2025-01-03,SAFEWAY,12.00,DEBIT\n"

    code, _stdout, stderr = _import(
        ledger,
        "typed.csv",
        body,
        "--csv",
        "date=Date,amount=Amount,narration=Description,direction=Type",
        json_output=True,
    )

    assert code == 2
    message = _error(stderr)["message"]
    assert message.startswith("Row 1 (line 2): column 'Amount' is empty (2025-01-02 Opening balance), so"), message
    assert SPELLINGS not in message


def test_a_misspelled_amount_still_lists_the_spellings(ledger: Path) -> None:
    code, _stdout, stderr = _import(
        ledger, "stmt.csv", STATEMENT.format(cell='"12,34,56"'), "--csv", "skip=6", json_output=True
    )

    assert code == 2
    message = _error(stderr)["message"]
    assert message.startswith("Row 1 (line 8): cannot parse amount '12,34,56' in column 'Amount'."), message
    assert SPELLINGS in message


def test_an_empty_debit_credit_pair_keeps_its_own_refusal(ledger: Path) -> None:
    body = "Date,Description,Debit,Credit\n01/01/2025,Beginning balance,,\n01/02/2025,SAFEWAY,12.00,\n"

    code, _stdout, stderr = _import(ledger, "pair.csv", body, json_output=True)

    assert code == 2
    assert _error(stderr)["message"] == "Row 1 (line 2): fill exactly one of 'Debit' or 'Credit'."
