"""`fiscal_year` and `fiscal_quarter` budget lines follow the ledger's fiscal year end (w3-routine/687).

`bea report budget` looked a budget's interval up among the calendar names
only, so on a ledger declaring `custom "fava-option" "fiscal-year-end"
"06-30"` it ignored a `"fiscal_year"` line as an unknown interval and listed
the account as unbudgeted. Fava 1.31 reads the line there (`get_interval`
under the year end): FY2026 is 10,711.23, the 181 days from the budget's
2026-01-01 start of a 365-day fiscal year of 21,600.00, and FY2027 is the
whole 21,600.00. Where the fiscal year is the calendar year, Fava refuses
both names, and so does bea. `bea add custom` judges a budget by the same
rule, and `bea add close` names a fiscal budget its close ends.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any

import pytest

from tests.report_helpers import bea, write_ledger

HEAD = """\
option "operating_currency" "USD"
2025-01-01 open Assets:Bank USD
2025-01-01 open Expenses:Housing:Rent USD
"""
SPENT = """\
2026-01-05 * "Rent"
  Expenses:Housing:Rent  1800.00 USD
  Assets:Bank
2026-08-05 * "Rent"
  Expenses:Housing:Rent  1800.00 USD
  Assets:Bank
"""
FISCAL_YEAR = '2026-01-01 custom "budget" Expenses:Housing:Rent "fiscal_year" 21600.00 USD\n'
FISCAL_QUARTER = '2026-02-01 custom "budget" Expenses:Housing:Rent "fiscal_quarter" 8900.00 USD\n'


def _unknown(interval: str) -> str:
    return f'unknown interval "{interval}" (use daily, weekly, monthly, quarterly or yearly)'


def _year_end(month_day: str) -> str:
    return f'2020-01-01 custom "fava-option" "fiscal-year-end" "{month_day}"\n'


def _report(ledger: Path, *argv: str) -> dict[str, Any]:
    run = bea(["--json", "-f", str(ledger), "report", "budget", "-a", "Expenses:Housing:Rent", *argv], ledger.parent)
    assert run.returncode == 0, run.stderr
    return json.loads(run.stdout)["data"]


def _budgets(data: dict[str, Any]) -> list[tuple[str, str | None, str]]:
    return [(period["begin"], row["budget"], row["status"]) for period in data["periods"] for row in period["rows"]]


def test_a_fiscal_year_budget_is_prorated_over_the_declared_fiscal_year(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, HEAD + _year_end("06-30") + FISCAL_YEAR + SPENT)

    data = _report(ledger, "-t", "FY2026 - FY2027", "-i", "fiscal_year")

    assert data["budget_errors"] == []
    # Fava 1.31: FY2026 counts the 181 days from 2026-01-01 of its 365.
    assert _budgets(data) == [("2025-07-01", "10711.23", "budgeted"), ("2026-07-01", "21600.00", "budgeted")]


def test_a_fiscal_quarter_budget_is_spread_over_the_fiscal_quarters(tmp_path: Path) -> None:
    # A year ending 01-31 opens its quarters in February, May, August and
    # November: February to April is 89 days, May to July 92.
    ledger = write_ledger(tmp_path, HEAD + _year_end("01-31") + FISCAL_QUARTER + SPENT)

    data = _report(ledger, "-t", "2026-02 - 2026-05", "-i", "monthly")

    assert data["budget_errors"] == []
    assert [budget for _, budget, _ in _budgets(data)] == ["2800.00", "3100.00", "3000.00", "2998.91"]


def test_a_year_without_quarters_reads_its_fiscal_year_and_refuses_fiscal_quarters(tmp_path: Path) -> None:
    # A year ending 04-05 starts on 04-06, so Fava defines no fiscal quarters for it.
    power = '2026-02-01 custom "budget" Expenses:Housing:Power "fiscal_quarter" 300.00 USD\n'
    opened = HEAD + "2025-01-01 open Expenses:Housing:Power USD\n"
    ledger = write_ledger(tmp_path, opened + _year_end("04-05") + FISCAL_YEAR + power + SPENT)

    data = _report(ledger, "-t", "FY2026", "-i", "fiscal_year")

    assert data["budget_errors"] == [
        f"{ledger}:7: Budget for Expenses:Housing:Power ignored: {_unknown('fiscal_quarter')}"
    ]
    # FY2026 runs 2025-04-06 to 2026-04-05: 95 of its 365 days from 2026-01-01.
    assert _budgets(data) == [("2025-04-06", "5621.92", "budgeted")]


@pytest.mark.parametrize("declared", ["", _year_end("12-31")], ids=["undeclared", "12-31"])
def test_a_calendar_fiscal_year_still_refuses_both_fiscal_names(tmp_path: Path, declared: str) -> None:
    ledger = write_ledger(tmp_path, HEAD + declared + FISCAL_YEAR + FISCAL_QUARTER + SPENT)
    first = 5 if declared else 4

    data = _report(ledger, "-t", "2026-01", "-i", "monthly")

    assert data["budget_errors"] == [
        f"{ledger}:{first}: Budget for Expenses:Housing:Rent ignored: {_unknown('fiscal_year')}",
        f"{ledger}:{first + 1}: Budget for Expenses:Housing:Rent ignored: {_unknown('fiscal_quarter')}",
    ]
    assert data["has_budgets"] is False
    assert _budgets(data) == [("2026-01-01", None, "unbudgeted")]
    text = bea(["-f", str(ledger), "report", "budget", "-t", "2026-01"], tmp_path)
    assert text.returncode == 0, text.stderr
    assert f"ignored: {_unknown('fiscal_year')}" in text.stderr


def _add_fiscal_year(ledger: Path) -> subprocess.CompletedProcess[str]:
    values = ["-v", "account:Expenses:Housing:Rent", "-v", "text:fiscal_year", "-v", "amount:21600.00 USD"]
    return bea(
        ["--json", "-f", str(ledger), "add", "custom", "--date", "2026-01-01", "-t", "budget", *values], ledger.parent
    )


def test_add_custom_writes_a_fiscal_budget_the_report_reads(tmp_path: Path) -> None:
    # The year end sits in an included file, as the report reads it from the whole ledger.
    (tmp_path / "options.beancount").write_text(_year_end("06-30"))
    ledger = write_ledger(tmp_path, 'include "options.beancount"\n' + HEAD + SPENT)

    run = _add_fiscal_year(ledger)

    assert run.returncode == 0, run.stderr
    assert json.loads(run.stdout)["data"]["written"] == 1
    assert ledger.read_text().endswith(FISCAL_YEAR)
    assert _budgets(_report(ledger, "-t", "FY2026", "-i", "fiscal_year")) == [("2025-07-01", "10711.23", "budgeted")]


def test_add_custom_refuses_a_fiscal_budget_on_a_calendar_fiscal_year(tmp_path: Path) -> None:
    text = HEAD + SPENT
    ledger = write_ledger(tmp_path, text)

    run = _add_fiscal_year(ledger)

    assert run.returncode == 2, run.stdout
    error = json.loads(run.stderr)["error"]["message"]
    assert error.startswith(
        f"Budget for Expenses:Housing:Rent would be ignored by bea report budget: {_unknown('fiscal_year')}."
    )
    assert ledger.read_text() == text


def test_add_close_names_the_fiscal_budget_it_ends(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, HEAD + _year_end("06-30") + FISCAL_YEAR)

    run = bea(
        ["--json", "-f", str(ledger), "add", "close", "--date", "2026-03-15", "-a", "Expenses:Housing:Rent"], tmp_path
    )

    assert run.returncode == 0, run.stderr
    (warning,) = json.loads(run.stdout)["data"]["warnings"]
    assert warning.startswith(f"The budget on Expenses:Housing:Rent at {ledger}:5 ends at its close on 2026-03-15:")
