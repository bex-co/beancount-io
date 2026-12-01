"""A conversion target the ledger only quotes keeps two significant digits in text reports (w1/390).

Two decimals of a 95,000 USD bitcoin are 950 USD, so the reports' cents
fallback printed a 12.30 USD lunch, a 12.70 USD cash balance and a whole
300 USD holding as `0.00 BTC`. Every figure of such a currency now prints at
one precision per report, widened until each nonzero figure keeps two
significant digits, the rule `bea query` follows since w1/385. Currencies the
ledger writes, and a target like EUR where cents already hold two
significant digits, print as before; JSON and CSV keep every digit.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from tests.report_helpers import bea, write_ledger

LEDGER = """option "operating_currency" "USD"

2026-01-01 open Assets:Checking USD
2026-01-01 open Assets:Cash USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Rent USD
2026-01-01 open Equity:Opening USD

2026-01-01 price BTC 95000.00 USD
2026-01-01 price EUR 1.0857 USD

2026-01-02 * "Opening"
  Assets:Checking  3625.00 USD
  Assets:Cash        25.00 USD
  Equity:Opening

2026-01-03 * "Landlord" "Rent"
  Expenses:Rent  1800.00 USD
  Assets:Checking

2026-01-04 * "Deli" "Lunch"
  Expenses:Food  12.30 USD
  Assets:Cash
"""

HOLDING = """option "operating_currency" "USD"

2026-01-01 open Assets:Brokerage
2026-01-01 open Assets:Checking USD
2026-01-01 open Equity:Opening USD

2026-01-01 price BTC 95000.00 USD
2026-01-01 price VTI 300.00 USD

2026-01-02 * "Opening"
  Assets:Checking  1000.00 USD
  Equity:Opening

2026-01-03 * "Buy VTI"
  Assets:Brokerage  1 VTI {290.00 USD}
  Assets:Checking  -290.00 USD
"""


def _text(tmp_path: Path, ledger: str, *argv: str) -> str:
    path = write_ledger(tmp_path, ledger)
    proc = bea(["--file", str(path), *argv], tmp_path)
    assert proc.returncode == 0, proc.stderr
    assert proc.stderr == ""
    return proc.stdout


def _line(stdout: str, label: str) -> str:
    """The amount printed after `label` on its line, as text."""
    match = re.search(rf"^\s*{re.escape(label)}\s+(\S+ [A-Z]+)\s*$", stdout, re.MULTILINE)
    assert match, f"no {label!r} line in:\n{stdout}"
    return match.group(1)


def test_income_statement_keeps_a_lunch_in_bitcoin(tmp_path: Path) -> None:
    stdout = _text(tmp_path, LEDGER, "report", "income-statement", "-x", "BTC")

    assert _line(stdout, "Food") == "0.00013 BTC"
    assert _line(stdout, "Rent") == "0.01895 BTC"
    assert _line(stdout, "Expenses") == "0.01908 BTC"
    # Net Profit is -(income + expenses) as printed, in the headline and the row.
    assert "Net Profit: -0.01908 BTC" in stdout
    assert re.search(r"^2026-01-04\s+0\.00000 BTC\s+0\.01908 BTC\s+-0\.01908 BTC\s*$", stdout, re.MULTILINE)
    # One precision per currency per report: every BTC figure has five decimals.
    assert {len(digits) for digits in re.findall(r"\.(\d+) BTC", stdout)} == {5}


def test_balance_sheet_keeps_a_cash_balance_and_foots(tmp_path: Path) -> None:
    stdout = _text(tmp_path, LEDGER, "report", "balance-sheet", "-x", "BTC")

    assert _line(stdout, "Cash") == "0.00013 BTC"
    assert _line(stdout, "Checking") == "0.01921 BTC"
    assert _line(stdout, "Assets") == "0.01934 BTC"
    assert _line(stdout, "Opening") == "-0.03842 BTC"
    assert _line(stdout, "Current-period earnings (credit):") == "0.01908 BTC"
    assert _line(stdout, "Total equity (credit):") == "-0.01934 BTC"
    # Net Worth is assets plus liabilities as printed.
    assert "Net Worth: 0.01934 BTC" in stdout
    assert "0.00 BTC" not in stdout


@pytest.mark.parametrize("argv", [["report", "trial-balance"], ["balance"]])
def test_trial_balance_keeps_every_figure_and_nets_to_zero(tmp_path: Path, argv: list[str]) -> None:
    stdout = _text(tmp_path, LEDGER, *argv, "-x", "BTC")

    assert _line(stdout, "Cash") == "0.00013 BTC"
    assert _line(stdout, "Food") == "0.00013 BTC"
    assert _line(stdout, "Equity") == "-0.03842 BTC"
    # 0.01934 - 0.03842 + 0.01908 nets to zero, so no adjustment line prints.
    assert "Valuation/translation adjustment" not in stdout


def test_overview_sizes_bitcoin_by_the_totals_it_prints(tmp_path: Path) -> None:
    """The overview prints no account rows, so its smallest figure, 0.0191 BTC, needs three decimals."""
    stdout = _text(tmp_path, LEDGER, "report", "overview", "-x", "BTC")

    assert _line(stdout, "Assets:") == "0.019 BTC"
    assert _line(stdout, "Expenses:") == "0.019 BTC"
    assert _line(stdout, "Net Worth:") == "0.019 BTC"
    assert re.search(r"^2026-01-04\s+0\.019 BTC\s+0\.000 BTC\s+0\.000 BTC\s+0\.019 BTC\s*$", stdout, re.MULTILINE)


def test_register_balance_is_not_zero(tmp_path: Path) -> None:
    stdout = _text(tmp_path, LEDGER, "report", "register", "Assets:Cash", "-x", "BTC")

    rows = [line.split()[-2:] for line in stdout.splitlines() if line.startswith("2026-")]
    assert rows == [["0.00026", "BTC"], ["0.00013", "BTC"]]


def test_holdings_value_a_whole_position_in_bitcoin(tmp_path: Path) -> None:
    stdout = _text(tmp_path, HOLDING, "report", "holdings", "-x", "BTC")

    row = next(line for line in stdout.splitlines() if line.startswith("Assets:Brokerage"))
    assert row.split()[4:] == ["0.0031", "BTC", "0.0031", "BTC", "0.0032", "BTC"]
    # The totals sum their printed rows.
    assert _line(stdout, "Cost basis:") == "0.0031 BTC"
    assert _line(stdout, "Market value:") == "0.0032 BTC"


def test_a_euro_conversion_still_prints_cents(tmp_path: Path) -> None:
    """Two decimals already hold two significant digits of a dollar-sized unit."""
    statement = _text(tmp_path, LEDGER, "report", "income-statement", "-x", "EUR")

    assert _line(statement, "Food") == "11.33 EUR"
    assert _line(statement, "Rent") == "1,657.92 EUR"
    assert _line(statement, "Expenses") == "1,669.25 EUR"
    assert "Net Profit: -1,669.25 EUR" in statement

    sheet = _text(tmp_path, LEDGER, "report", "balance-sheet", "-x", "EUR")
    assert _line(sheet, "Cash") == "11.70 EUR"


def test_a_written_currency_keeps_its_written_precision(tmp_path: Path) -> None:
    """A whole-dollar ledger prints whole dollars beside the bitcoin figures it is valued in."""
    whole = """option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Equity:Opening USD
2026-01-01 price BTC 95000 USD
2026-01-02 * "Opening"
  Assets:Checking  1000 USD
  Equity:Opening
2026-01-03 * "Food"
  Expenses:Food  12 USD
  Assets:Checking
"""
    statement = _text(tmp_path, whole, "report", "income-statement", "-x", "USD")
    assert _line(statement, "Food") == "12 USD"
    assert "Net Profit: -12 USD" in statement

    register = _text(tmp_path, whole, "report", "register", "Assets:Checking", "-x", "BTC")
    rows = [line.split()[-4:] for line in register.splitlines() if line.startswith("2026-")]
    # The 12 USD purchase moves the balance by 0.00013 BTC, which keeps its
    # two significant digits too (w1/393): at three decimals it read -0.001.
    assert rows == [["1,000", "USD", "0.01053", "BTC"], ["-12", "USD", "0.01040", "BTC"]]


@pytest.mark.parametrize(
    "argv",
    [
        ["report", "income-statement"],
        ["report", "balance-sheet"],
        ["report", "register", "Assets:Cash"],
        ["report", "trial-balance"],
    ],
)
def test_json_and_csv_keep_the_exact_quotients(tmp_path: Path, argv: list[str]) -> None:
    # Food's 0.000129… BTC or Cash's 0.000133… BTC, every digit kept.
    exact = _text(tmp_path, LEDGER, "--json", *argv, "-x", "BTC")
    assert "display_precision" not in json.loads(exact)["data"]
    assert re.search(r'"0\.0001[23]\d{20,}"', exact)

    csv = _text(tmp_path, LEDGER, *argv, "-x", "BTC", "--format", "csv")
    assert "0.00013 " not in csv
    assert re.search(r"0\.0001[23]\d{20,}", csv)
