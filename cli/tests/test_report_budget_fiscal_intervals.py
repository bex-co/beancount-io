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

The refusal of a line's interval lists the names this ledger reads, and a
fiscal name it has no periods for is refused for that reason, in
`--interval`'s words, not as unknown (w1/539).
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


CALENDAR = "daily, weekly, monthly, quarterly or yearly"
DECLARE = 'declare the year end, such as 2026-01-01 custom "fava-option" "fiscal-year-end" "06-30"'


def _unknown(interval: str, names: str = CALENDAR) -> str:
    return f'unknown interval "{interval}" (use {names})'


def _year_end(month_day: str) -> str:
    return f'2020-01-01 custom "fava-option" "fiscal-year-end" "{month_day}"\n'


def _cited(month_day: str, ledger: Path, line: int) -> str:
    return f'{month_day} (custom "fava-option" "fiscal-year-end" at {ledger}:{line})'


def _no_quarters(ledger: Path, line: int) -> str:
    """The refusal of `fiscal_quarter` under a year end of 04-05, declared at `ledger:line`."""
    return (
        f'interval "fiscal_quarter" budgets per fiscal quarter, but this ledger\'s fiscal year ends on '
        f"{_cited('04-05', ledger, line)}, so it does not start on the first of a month and has no fiscal "
        "quarters (use daily, weekly, monthly, quarterly, yearly or fiscal_year)"
    )


def _calendar_year(interval: str, why: str) -> str:
    """The refusal of a fiscal name where the fiscal year is the calendar year."""
    unit = interval.removeprefix("fiscal_")
    return (
        f'interval "{interval}" budgets per fiscal {unit}, but this ledger\'s fiscal year is the calendar year: '
        f"{why} (use {CALENDAR}, or {DECLARE})"
    )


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
        f"{ledger}:7: Budget for Expenses:Housing:Power ignored: {_no_quarters(ledger, 5)}"
    ]
    # FY2026 runs 2025-04-06 to 2026-04-05: 95 of its 365 days from 2026-01-01.
    assert _budgets(data) == [("2025-04-06", "5621.92", "budgeted")]


@pytest.mark.parametrize("declared", ["", _year_end("12-31")], ids=["undeclared", "12-31"])
def test_a_calendar_fiscal_year_still_refuses_both_fiscal_names(tmp_path: Path, declared: str) -> None:
    ledger = write_ledger(tmp_path, HEAD + declared + FISCAL_YEAR + FISCAL_QUARTER + SPENT)
    first = 5 if declared else 4
    # Named for the reason, never as unknown: the option is missing, or declares the calendar year.
    why = (
        f"its fiscal year ends on {_cited('12-31', ledger, 4)}"
        if declared
        else ('it declares no custom "fava-option" "fiscal-year-end"')
    )

    data = _report(ledger, "-t", "2026-01", "-i", "monthly")

    assert data["budget_errors"] == [
        f"{ledger}:{first}: Budget for Expenses:Housing:Rent ignored: {_calendar_year('fiscal_year', why)}",
        f"{ledger}:{first + 1}: Budget for Expenses:Housing:Rent ignored: {_calendar_year('fiscal_quarter', why)}",
    ]
    assert data["has_budgets"] is False
    assert _budgets(data) == [("2026-01-01", None, "unbudgeted")]
    text = bea(["-f", str(ledger), "report", "budget", "-t", "2026-01"], tmp_path)
    assert text.returncode == 0, text.stderr
    assert f"ignored: {_calendar_year('fiscal_year', why)}" in text.stderr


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
    why = 'it declares no custom "fava-option" "fiscal-year-end"'
    assert error.startswith(
        f"Budget for Expenses:Housing:Rent would be ignored by bea report budget: {_calendar_year('fiscal_year', why)}."
    )
    assert ledger.read_text() == text


QUARTERLESS = """\
option "operating_currency" "USD"
2026-01-01 custom "fava-option" "fiscal-year-end" "04-05"
2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
"""
FOOD = """\
2026-01-10 * "Shop"
  Expenses:Food 30.00 USD
  Assets:Checking
"""


FISCAL_NAMES = "daily, weekly, monthly, quarterly, yearly, fiscal_year or fiscal_quarter"


def _add_budget(ledger: Path, interval: str) -> subprocess.CompletedProcess[str]:
    values = ["-v", "account:Expenses:Food", "-v", f"text:{interval}", "-v", "amount:900.00 USD"]
    return bea(
        ["--json", "-f", str(ledger), "add", "custom", "--date", "2026-04-06", "-t", "budget", *values], ledger.parent
    )


def _refused_by_add(run: subprocess.CompletedProcess[str], why: str) -> None:
    assert run.returncode == 2, run.stdout
    form = "-t budget -v account:ACCOUNT -v text:monthly -v 'amount:NUMBER CURRENCY'"
    assert json.loads(run.stderr)["error"]["message"] == (
        f"Budget for Expenses:Food would be ignored by bea report budget: {why}. Write a budget as {form}. "
        "Nothing was written."
    )


def test_a_fiscal_quarter_line_on_a_year_without_quarters_is_refused_for_that_reason(tmp_path: Path) -> None:
    budget = '2026-01-01 custom "budget" Expenses:Food "fiscal_quarter" 900.00 USD\n'
    ledger = write_ledger(tmp_path, QUARTERLESS + budget + FOOD)
    refused = f"{ledger}:5: Budget for Expenses:Food ignored: {_no_quarters(ledger, 2)}"

    text = bea(["-f", str(ledger), "report", "budget"], tmp_path)
    data = json.loads(bea(["--json", "-f", str(ledger), "report", "budget"], tmp_path).stdout)["data"]

    # Still ignored, and the account still reads unbudgeted: only the words changed.
    assert text.returncode == 0, text.stderr
    assert refused in text.stderr
    assert data["budget_errors"] == [refused]
    assert data["has_budgets"] is False
    assert {row["status"] for period in data["periods"] for row in period["rows"]} == {"unbudgeted"}
    # The report's line and --interval give the same reason.
    control = bea(["-f", str(ledger), "report", "budget", "-i", "fiscal_quarter"], tmp_path)
    assert control.returncode == 2
    assert "so it does not start on the first of a month and has no fiscal quarters." in control.stderr


def test_add_custom_refuses_a_fiscal_quarter_on_a_year_without_quarters_for_that_reason(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, QUARTERLESS + FOOD)
    before = ledger.read_bytes()

    run = _add_budget(ledger, "fiscal_quarter")

    _refused_by_add(run, _no_quarters(ledger, 2))
    assert ledger.read_bytes() == before


def test_a_mistyped_interval_on_a_fiscal_ledger_is_pointed_to_the_fiscal_names_it_reads(tmp_path: Path) -> None:
    head = QUARTERLESS.replace('"04-05"', '"06-30"')
    ledger = write_ledger(tmp_path, head + '2026-01-01 custom "budget" Expenses:Food "fiscal_yaer" 900.00 USD\n' + FOOD)
    refused = f"{ledger}:5: Budget for Expenses:Food ignored: {_unknown('fiscal_yaer', FISCAL_NAMES)}"

    text = bea(["-f", str(ledger), "report", "budget"], tmp_path)
    run = bea(["--json", "-f", str(ledger), "report", "budget"], tmp_path)

    assert text.returncode == 0, text.stderr
    assert refused in text.stderr
    assert run.returncode == 0, run.stderr
    assert json.loads(run.stdout)["data"]["budget_errors"] == [refused]


def test_add_custom_judges_a_mistyped_interval_under_the_ledger_year_end(tmp_path: Path) -> None:
    # The year end sits in an included file; the typo names no fiscal interval to look it up for.
    (tmp_path / "options.beancount").write_text(_year_end("06-30"))
    head = QUARTERLESS.replace('2026-01-01 custom "fava-option" "fiscal-year-end" "04-05"\n', "")
    ledger = write_ledger(tmp_path, 'include "options.beancount"\n' + head + FOOD)
    before = ledger.read_bytes()

    run = _add_budget(ledger, "fiscal_yaer")

    _refused_by_add(run, _unknown("fiscal_yaer", FISCAL_NAMES))
    assert ledger.read_bytes() == before


def test_add_close_names_the_fiscal_budget_it_ends(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, HEAD + _year_end("06-30") + FISCAL_YEAR)

    run = bea(
        ["--json", "-f", str(ledger), "add", "close", "--date", "2026-03-15", "-a", "Expenses:Housing:Rent"], tmp_path
    )

    assert run.returncode == 0, run.stderr
    (warning,) = json.loads(run.stdout)["data"]["warnings"]
    assert warning.startswith(f"The budget on Expenses:Housing:Rent at {ledger}:5 ends at its close on 2026-03-15:")
