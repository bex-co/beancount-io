"""`query -m` numberifies a PIVOT BY whose inventory cells include NULL (w1/627).

An account with no postings in one of the pivoted years leaves that cell NULL.
Upstream's numberify read `.currencies()` off every inventory cell, so `-m`
stopped with `AttributeError: 'NoneType' object has no attribute 'currencies'`
and exit 1 in text, CSV, `--json` and `--source` alike, while the same pivot
without `-m` printed. A gap now leaves each of its currency cells blank, as
`-m` already leaves a currency a row lacks.
"""

from __future__ import annotations

import csv
import io
import json
from pathlib import Path

import pytest

from tests.test_query_mixed_order_and_sets import _bea

LEDGER = """option "operating_currency" "USD"
2025-01-01 open Assets:Checking
2025-01-01 open Expenses:Food
2025-01-01 open Expenses:Rent
2025-01-01 open Equity:Opening-Balances

2025-01-02 * "Opening"
  Assets:Checking  10000.00 USD
  Equity:Opening-Balances
2025-03-03 * "Food"
  Expenses:Food  12.50 USD
  Assets:Checking
2025-04-03 * "Rent"
  Expenses:Rent  1000.00 USD
  Assets:Checking
2026-02-03 * "Food"
  Expenses:Food  20.00 USD
  Assets:Checking
2026-02-04 * "Food EUR"
  Expenses:Food  5.00 EUR
  Assets:Checking
"""

# Expenses:Rent has no 2026 postings: its 2026 cell is NULL.
GAP = (
    "SELECT account, year, sum(position) AS total WHERE account ~ '^Expenses' "
    "GROUP BY account, year PIVOT BY account, year"
)
NO_GAP = GAP.replace("'^Expenses'", "'Food'")

COLUMNS = ["account/year", "2025 (USD)", "2026 (USD)", "2026 (EUR)"]
FOOD = ["Expenses:Food", "12.50", "20.00", "5.00"]
RENT = ["Expenses:Rent", "1000.00", None, None]

# bea's own query path and upstream's shell behind `--source`.
TARGETS = [
    pytest.param(("--file", "{ledger}", "query"), id="file"),
    pytest.param(("query", "--source", "{ledger}"), id="source"),
]


def _ledger(tmp_path: Path) -> Path:
    path = tmp_path / "main.bean"
    path.write_text(LEDGER)
    return path


def _answer(tmp_path: Path, *args: str) -> str:
    result = _bea(tmp_path, *args)
    assert result.returncode == 0, result.stderr or result.stdout
    assert "AttributeError" not in result.stdout + result.stderr
    return result.stdout


def _csv_rows(text: str) -> list[list[str]]:
    return [[cell.strip() for cell in row] for row in csv.reader(io.StringIO(text))]


def _csv_expected(*rows: list[str | None]) -> list[list[str]]:
    return [COLUMNS, *([cell or "" for cell in row] for row in rows)]


def test_json_leaves_a_gap_null(tmp_path: Path) -> None:
    out = _answer(tmp_path, "--json", "--file", str(_ledger(tmp_path)), "query", "-m", GAP)

    data = json.loads(out)["data"]
    assert [column["name"] for column in data["columns"]] == COLUMNS
    assert data["rows"] == [FOOD, RENT]


@pytest.mark.parametrize("target", TARGETS)
def test_csv_leaves_a_gap_empty(tmp_path: Path, target: tuple[str, ...]) -> None:
    ledger = str(_ledger(tmp_path))

    out = _answer(tmp_path, *(arg.format(ledger=ledger) for arg in target), "-m", "-f", "csv", GAP)

    assert _csv_rows(out) == _csv_expected(FOOD, RENT)


@pytest.mark.parametrize("target", TARGETS)
def test_text_leaves_a_gap_blank(tmp_path: Path, target: tuple[str, ...]) -> None:
    ledger = str(_ledger(tmp_path))

    lines = _answer(tmp_path, *(arg.format(ledger=ledger) for arg in target), "-m", GAP).splitlines()

    body = [line.split() for line in lines[2:]]
    assert body == [FOOD, ["Expenses:Rent", "1000.00"]]


def test_a_pivot_without_gaps_still_numberifies(tmp_path: Path) -> None:
    out = _answer(tmp_path, "--file", str(_ledger(tmp_path)), "query", "-m", "-f", "csv", NO_GAP)

    assert _csv_rows(out) == _csv_expected(FOOD)
