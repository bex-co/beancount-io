"""A cent display rounding leaves is rounding where nothing was valued (w1/447).

Text totals foot from the printed figures (w1/358), so the trial balance and
balance sheet put the cent that rounding each figure on its own leaves onto a
derived line. That cent used to land on `Valuation/translation adjustment`
even where the exact adjustment is zero: an all-USD ledger with no prices read
as if something had been valued or translated, while `--json` said `0` and cash
flow called the same cent a `Rounding residual`. Where the exact adjustment is
zero in a currency, the cent now goes on the rounding line; where it is not, it
stays on the valuation line. JSON and CSV keep the exact figures.
"""

from __future__ import annotations

import csv
import io
import json
import re
from decimal import Decimal
from pathlib import Path

import pytest

from tests.report_helpers import bea, write_ledger

# Checking 89.995, Fees 10.005 and Salary -100.00 net to zero, and print
# 90.00, 10.01 and -100.00: a cent that only display rounding leaves.
INFERRED = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Assets:Broker
2026-01-01 open Expenses:Fees USD
2026-01-01 open Income:Salary USD
2026-01-02 * "Employer" "Pay"
  Assets:Checking  100.00 USD
  Income:Salary
2026-01-03 * "Broker" "Buy fund"
  Assets:Broker  3 FUND {3.335 USD}
  Assets:Checking
2026-01-04 * "Broker" "Advisory fee paid in fund units"
  Assets:Broker  -3 FUND {3.335 USD}
  Expenses:Fees
"""
# The same cent with no inferred leg, at a declared display precision.
DECLARED = """\
option "operating_currency" "USD"
option "display_precision" "USD:0.01"
2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Fees USD
2026-01-01 open Income:Salary USD
2026-01-02 * "Employer" "Pay"
  Assets:Checking  100.00 USD
  Income:Salary
2026-01-03 * "Broker" "Advisory fee"
  Expenses:Fees  10.005 USD
  Assets:Checking
"""
# Half a share at a two-decimal price: the exact adjustment is 11.375 USD.
PRICED = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Cash USD
2026-01-01 open Assets:Broker VTI
2026-01-01 open Equity:Opening USD
2026-01-02 * "Opening"
  Assets:Cash 10000.00 USD
  Equity:Opening
2026-01-10 * "Buy"
  Assets:Broker 2.5 VTI {100.00 USD}
  Assets:Cash
2026-01-31 price VTI 95.45 USD
"""
AMOUNT = r"(-?[\d,]+\.\d+) USD"
VALUATION = "Valuation/translation adjustment"
UNVALUED = pytest.mark.parametrize("ledger", [INFERRED, DECLARED], ids=["inferred", "declared"])


def _run(tmp_path: Path, ledger: str, *args: str) -> str:
    proc = bea(["--file", str(write_ledger(tmp_path, ledger)), *args], tmp_path)
    assert proc.returncode == 0, proc.stderr
    return proc.stdout


def _line(out: str, label: str) -> Decimal:
    """The USD figure on the one line that starts with `label`."""
    found = re.findall(rf"^\s*{re.escape(label)}\s+{AMOUNT}\s*$", out, re.MULTILINE)
    assert len(found) == 1, (label, out)
    return Decimal(found[0].replace(",", ""))


@UNVALUED
@pytest.mark.parametrize(
    "args", [("report", "trial-balance"), ("balance",), ("report", "trial-balance", "-t", "2026-01")]
)
def test_trial_balance_puts_the_cent_on_the_rounding_line(tmp_path: Path, ledger: str, args: tuple[str, ...]) -> None:
    out = _run(tmp_path, ledger, *args)

    assert VALUATION not in out
    assert re.search(r"^  Equity\s+—\n  Rounding residual:\s+-0\.01 USD\n", out, re.MULTILINE), out
    printed = [_line(out, label) for label in ("Assets", "Income", "Expenses", "Rounding residual:")]
    assert printed == [Decimal("90.00"), Decimal("-100.00"), Decimal("10.01"), Decimal("-0.01")]
    assert sum(printed, Decimal(0)) == 0


@UNVALUED
def test_balance_sheet_keeps_a_zero_valuation_line_and_foots_through_rounding(tmp_path: Path, ledger: str) -> None:
    out = _run(tmp_path, ledger, "report", "balance-sheet")

    labels = ("Current-period earnings (credit):", f"{VALUATION} (credit):", "Rounding residual (credit):")
    lines = [_line(out, label) for label in labels]
    assert lines == [Decimal("-89.99"), Decimal("0.00"), Decimal("-0.01")]
    assert sum(lines, Decimal(0)) == _line(out, "Total equity (credit):") == -_line(out, "Assets") == Decimal("-90.00")


@pytest.mark.parametrize("args", [("report", "trial-balance"), ("balance",), ("report", "balance-sheet")])
def test_a_valued_ledger_keeps_its_plug_on_the_valuation_line(tmp_path: Path, args: tuple[str, ...]) -> None:
    out = _run(tmp_path, PRICED, *args)

    label = f"{VALUATION} (credit):" if "balance-sheet" in args else f"{VALUATION}:"
    assert _line(out, label) == Decimal("11.37")
    assert "Rounding residual" not in out


@pytest.mark.parametrize("report", ["trial-balance", "balance-sheet"])
def test_json_and_csv_keep_the_exact_zero_lines(tmp_path: Path, report: str) -> None:
    data = json.loads(_run(tmp_path, INFERRED, "--json", "report", report))["data"]
    assert data["valuation_adjustment"] == {"USD": "0"}
    assert data["rounding_residual"] == {"USD": "0"}

    rows = list(csv.DictReader(io.StringIO(_run(tmp_path, INFERRED, "report", report, "--format", "csv"))))
    lines = ("valuation_adjustment", "rounding_residual")
    derived = {row["section"]: (row["currency"], Decimal(row["amount"])) for row in rows if row["section"] in lines}
    assert derived == {line: ("USD", Decimal(0)) for line in lines}
