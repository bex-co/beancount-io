"""`--interval fiscal_year` and `fiscal_quarter` group by the ledger's fiscal year end, as Fava 1.31 does.

w31-routine/224.

`bea report … --interval fiscal_year` stopped at argument parsing, though the
ledger declared `custom "fava-option" "fiscal-year-end"`, Fava 1.31's
`get_interval` groups by both names there, and the hosted reports do too
(w31-routine/222). The expected rows are Fava 1.31's `interval_totals` and `net_worth`
over the MCP agent eval fixture's activity plus that option line; the last
bucket is dated at the report's as-of date, as every bea series is (w5/261).
Without a fiscal year end, both names are refused naming the option, and
`fiscal_quarter` is refused for a year that does not start on the first of a
month.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from cli.main import app

runner = CliRunner()

LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Assets:Savings USD
2026-01-01 open Liabilities:Visa USD
2026-01-01 open Income:Salary USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Rent USD
2026-01-01 open Expenses:Streaming USD
2026-01-01 open Equity:Opening-Balances USD
2026-01-01 * "Opening balances"
  Assets:Checking  3000.00 USD
  Assets:Savings  10200.00 USD
  Equity:Opening-Balances
2026-02-10 * "Streaming"
  Expenses:Streaming  15.49 USD
  Assets:Checking
2026-03-15 * "Transfer"
  Assets:Savings  500.00 USD
  Assets:Checking
2026-07-01 * "Salary"
  Assets:Checking  4000.00 USD
  Income:Salary
2026-07-03 * "Rent"
  Expenses:Rent  1800.00 USD
  Assets:Checking
2026-07-10 * "Groceries"
  Expenses:Food  180.40 USD
  Liabilities:Visa
2026-08-01 * "Salary"
  Assets:Checking  4000.00 USD
  Income:Salary
2026-08-03 * "Rent"
  Expenses:Rent  1800.00 USD
  Assets:Checking
2026-08-28 * "Groceries"
  Expenses:Food  295.60 USD
  Liabilities:Visa
"""
AS_OF = "2026-08-28"


def _ledger(tmp_path: Path, *year_ends: str) -> Path:
    ledger = tmp_path / "main.bean"
    options = "".join(f'2026-01-01 custom "fava-option" "fiscal-year-end" "{end}"\n' for end in year_ends)
    ledger.write_text(LEDGER + options)
    return ledger


def _bea(ledger: Path, *args: str) -> tuple[int, Any]:
    result = runner.invoke(app, ["--json", "--file", str(ledger), "report", *args])
    return result.exit_code, json.loads(result.stdout if result.exit_code == 0 else result.stderr)


def _rows(ledger: Path, interval: str, *args: str) -> dict[str, list[tuple[str, str]]]:
    """Each report's interval rows as (date, USD amount), quiet rows as "0"."""

    def usd(balance: dict[str, str]) -> str:
        return balance.get("USD", "0")

    rows: dict[str, list[tuple[str, str]]] = {}
    for kind in ("income-statement", "balance-sheet", "overview"):
        exit_code, payload = _bea(ledger, kind, "--interval", interval, *args)
        assert exit_code == 0, payload
        data = payload["data"]
        assert data["interval"] == interval
        if kind == "income-statement":
            rows["income"] = [(p["date"], usd(p["income"])) for p in data["periods"]]
            rows["expenses"] = [(p["date"], usd(p["expenses"])) for p in data["periods"]]
        elif kind == "balance-sheet":
            rows["net_worth"] = [(p["date"], usd(p["balance"])) for p in data["net_worth_series"]]
        else:
            rows["overview_expenses"] = [(p["date"], usd(p["balance"])) for p in data["series"]["expenses"]]
    return rows


def test_fiscal_year_groups_by_the_declared_year_end(tmp_path: Path) -> None:
    rows = _rows(_ledger(tmp_path, "03-31"), "fiscal_year")

    # Fava 1.31: FY2026 ends 2026-03-31 and FY2027 2027-03-31.
    assert rows == {
        "income": [("2026-03-31", "0"), (AS_OF, "-8000.00")],
        "expenses": [("2026-03-31", "15.49"), (AS_OF, "4076.00")],
        "net_worth": [("2026-03-31", "13184.51"), (AS_OF, "17108.51")],
        "overview_expenses": [("2026-03-31", "15.49"), (AS_OF, "4076.00")],
    }


def test_fiscal_quarter_counts_from_the_first_month_of_the_fiscal_year(tmp_path: Path) -> None:
    # A year ending 01-31 opens its quarters in February, May, August and
    # November, so these are not the calendar quarters.
    rows = _rows(_ledger(tmp_path, "01-31"), "fiscal_quarter")

    assert rows["expenses"] == [
        ("2026-01-31", "0"),
        ("2026-04-30", "15.49"),
        ("2026-07-31", "1980.40"),
        (AS_OF, "2095.60"),
    ]
    assert rows["net_worth"] == [
        ("2026-01-31", "13200.00"),
        ("2026-04-30", "13184.51"),
        ("2026-07-31", "15204.11"),
        (AS_OF, "17108.51"),
    ]
    assert rows["overview_expenses"] == rows["expenses"]


def test_fiscal_quarter_under_06_30(tmp_path: Path) -> None:
    rows = _rows(_ledger(tmp_path, "06-30"), "fiscal_quarter")

    assert rows["expenses"] == [("2026-03-31", "15.49"), ("2026-06-30", "0"), (AS_OF, "4076.00")]
    assert rows["net_worth"] == [("2026-03-31", "13184.51"), ("2026-06-30", "13184.51"), (AS_OF, "17108.51")]


def test_fiscal_quarters_of_a_fiscal_year_period(tmp_path: Path) -> None:
    rows = _rows(_ledger(tmp_path, "01-31"), "fiscal_quarter", "--time", "FY2027")

    # Fava 1.31 under `-t FY2027`: 2026-02-01 through 2027-01-31.
    assert rows["expenses"] == [
        ("2026-04-30", "15.49"),
        ("2026-07-31", "1980.40"),
        ("2026-10-31", "2095.60"),
        ("2027-01-31", "0"),
    ]
    assert rows["net_worth"][-1] == ("2027-01-31", "17108.51")


def test_text_heading_names_the_fiscal_interval(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, "03-31")

    statement = runner.invoke(app, ["--file", str(ledger), "report", "income-statement", "-i", "fiscal_year"])
    sheet = runner.invoke(app, ["--file", str(ledger), "report", "balance-sheet", "-i", "fiscal_quarter"])

    assert statement.exit_code == 0, statement.output
    assert "\nFiscal year breakdown\n" in statement.output
    assert sheet.exit_code == 0, sheet.output
    assert "\nFiscal quarter net worth\n" in sheet.output


@pytest.mark.parametrize("year_ends", [(), ("12-31",)])
@pytest.mark.parametrize(("interval", "calendar"), [("fiscal_year", "yearly"), ("fiscal_quarter", "quarterly")])
def test_a_calendar_fiscal_year_is_refused_naming_the_option(
    tmp_path: Path, year_ends: tuple[str, ...], interval: str, calendar: str
) -> None:
    ledger = _ledger(tmp_path, *year_ends)

    exit_code, payload = _bea(ledger, "income-statement", "--interval", interval)

    assert exit_code == 2, payload
    message = payload["error"]["message"]
    assert message.startswith(f"--interval {interval} groups by fiscal ")
    assert "fiscal year is the calendar year" in message
    assert '"fava-option" "fiscal-year-end"' in message
    if year_ends:
        assert f'ends on 12-31 (custom "fava-option" "fiscal-year-end" at {ledger}:' in message
    assert payload["error"]["details"][0].endswith(f"or pass --interval {calendar}.")


def test_fiscal_quarter_is_refused_for_a_year_without_quarters(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, "04-05")
    line = LEDGER.count("\n") + 1

    exit_code, payload = _bea(ledger, "balance-sheet", "--interval", "fiscal_quarter")

    assert exit_code == 2, payload
    assert payload["error"]["message"] == (
        "--interval fiscal_quarter groups by fiscal quarter, but this ledger's fiscal year ends on 04-05 "
        f'(custom "fava-option" "fiscal-year-end" at {ledger}:{line}), so it does not start on the first of a '
        "month and has no fiscal quarters."
    )
    # The whole fiscal year still groups: FY2026 ends 2026-04-05.
    exit_code, payload = _bea(ledger, "balance-sheet", "--interval", "fiscal_year")
    assert exit_code == 0, payload
    assert [point["date"] for point in payload["data"]["net_worth_series"]] == ["2026-04-05", AS_OF]


def test_an_invalid_year_end_is_refused_as_the_time_filter_refuses_it(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, "06-31")

    exit_code, payload = _bea(ledger, "overview", "--interval", "fiscal_year", "--allow-errors")

    assert exit_code == 1, payload
    assert payload["error"]["message"] == (
        "The ledger's fiscal-year-end option is invalid, so the periods --interval fiscal_year groups by are undefined."
    )
    assert payload["error"]["details"][-1] == (
        'Declare the year end as MM-DD, such as "06-30", or pass --interval yearly.'
    )


def test_budget_periods_follow_the_fiscal_year(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, "03-31")
    ledger.write_text(ledger.read_text() + '2026-01-01 custom "budget" Expenses:Food "monthly" 100 USD\n')

    exit_code, payload = _bea(ledger, "budget", "--interval", "fiscal_year")

    assert exit_code == 0, payload
    assert [(p["begin"], p["end"]) for p in payload["data"]["periods"]] == [
        ("2026-01-01", "2026-03-31"),
        ("2026-04-01", AS_OF),
    ]
