"""Reports name accounts outside the root ledger's roots instead of dropping them (w5/463).

An include's `option "name_assets" "Aktiva"` applies only while Beancount
parses that include, so `Aktiva:Bank` loaded cleanly but `balance` and the
reports, cut from the root file's five roots, omitted its balance silently.

Left out of every tree, that balance was also the trees' residual, so the
trial balance and the balance sheet printed it as a `Rounding residual`
though its transaction balanced exactly (w3-routine/685). It is its own
line now, and neither residual line holds it.
"""

from __future__ import annotations

import csv
import io
import json
import os
import subprocess
import sys
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parents[1]
MAIN = """option "operating_currency" "USD"
include "inc.bean"
2026-01-01 open Assets:Cash USD
2026-01-01 open Equity:O USD
"""
INC = """option "name_assets" "Aktiva"
2026-01-01 open Aktiva:Bank USD
2026-01-02 * "x"
  Aktiva:Bank 5 USD
  Equity:O
"""


def _bea(tmp_path: Path, *args: str, inc: str = INC, main: str = MAIN) -> subprocess.CompletedProcess[str]:
    (tmp_path / "main.bean").write_text(main, encoding="utf-8")
    (tmp_path / "inc.bean").write_text(inc, encoding="utf-8")
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    flags = [arg for arg in args if arg == "--json"]
    rest = [arg for arg in args if arg != "--json"]
    command = [*flags, "-f", str(tmp_path / "main.bean"), *rest]
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *command],
        env=env,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=120,
        stdin=subprocess.DEVNULL,
    )


REPORTS = [["balance"], ["report", "balance-sheet"], ["report", "trial-balance"]]


@pytest.mark.parametrize("command", REPORTS)
def test_text_reports_name_the_account_they_cannot_show(tmp_path: Path, command: list[str]) -> None:
    result = _bea(tmp_path, *command)
    assert result.returncode == 0, result.stderr
    assert "Not shown: 1 account(s) outside the root ledger's account roots: Aktiva:Bank." in result.stderr


@pytest.mark.parametrize("command", REPORTS)
def test_json_reports_list_unrooted_accounts(tmp_path: Path, command: list[str]) -> None:
    result = _bea(tmp_path, "--json", *command)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["data"]["unrooted_accounts"] == ["Aktiva:Bank"]


def test_an_ordinary_ledger_reports_none(tmp_path: Path) -> None:
    inc = INC.replace('option "name_assets" "Aktiva"\n', "").replace("Aktiva", "Assets")
    result = _bea(tmp_path, "--json", "balance", inc=inc)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["data"]["unrooted_accounts"] == []
    text = _bea(tmp_path, "balance", inc=inc)
    assert "Not shown" not in text.stderr


# The 2026-12-06 report: the entry file keeps the default roots, the include
# renames Assets and books against the entry file's `Income:Salary`.
SALARY = """option "operating_currency" "USD"
include "inc.bean"
2026-01-01 open Assets:Bank USD
2026-01-01 open Income:Salary USD
2026-01-05 * "Pay"
  Assets:Bank 1000.00 USD
  Income:Salary
"""
RENAMED = """option "name_assets" "Vermögen"
2026-01-01 open Vermögen:X USD
2026-01-10 * "Bonus"
  Vermögen:X 3000.00 USD
  Income:Salary
"""
# Shares under the renamed root gain 500.00 USD: that is valuation, and the
# line totals the accounts at their value.
HELD = (
    RENAMED
    + """2026-01-01 open Vermögen:Stocks ACME
2026-01-15 * "Buy"
  Vermögen:Stocks 10 ACME {100.00 USD}
  Vermögen:X -1000.00 USD
2026-01-20 price ACME 150.00 USD
"""
)
SECTIONS = ("assets", "liabilities", "equity", "income", "expenses")


def _report(tmp_path: Path, *args: str, inc: str = RENAMED) -> str:
    result = _bea(tmp_path, *args, inc=inc, main=SALARY)
    assert result.returncode == 0, result.stderr
    return result.stdout


def _data(tmp_path: Path, *args: str, inc: str = RENAMED) -> dict[str, Any]:
    return dict(json.loads(_report(tmp_path, "--json", *args, inc=inc))["data"])


def _amount(text: str, label: str) -> str | None:
    """The amount printed on a labelled text line, or None when the line is absent."""
    for line in text.splitlines():
        if line.strip().startswith(label):
            return line.split(":", 1)[1].strip()
    return None


def _figure(text: str) -> Decimal:
    number, currency = text.replace(",", "").split()
    assert currency == "USD"
    return Decimal(number)


@pytest.mark.parametrize("command", [["report", "trial-balance"], ["balance"]])
def test_the_trial_balance_does_not_call_the_hidden_balance_rounding(tmp_path: Path, command: list[str]) -> None:
    text = _report(tmp_path, *command)

    assert "Rounding residual" not in text
    assert "Valuation/translation adjustment" not in text
    assert _amount(text, "Accounts outside the roots:") == "3,000.00 USD"
    # The printed sections and the line still foot to zero.
    roots = [line for line in text.splitlines() if line.startswith("  ") and not line.startswith("   ")]
    assert sum((_figure(line[48:]) for line in roots if not line.rstrip().endswith("—")), Decimal(0)) == 0

    data = _data(tmp_path, *command)
    assert (data["valuation_adjustment"], data["rounding_residual"]) == ({"USD": "0"}, {"USD": "0"})
    assert data["unrooted_balance"] == {"USD": "3000.00"}


def test_the_balance_sheet_does_not_call_it_rounding_or_equity(tmp_path: Path) -> None:
    text = _report(tmp_path, "report", "balance-sheet")

    assert "Rounding residual" not in text
    assert _amount(text, "Total equity (credit):") == "-4,000.00 USD"
    assert _amount(text, "Accounts outside the roots:") == "3,000.00 USD"
    assert _amount(text, "Net Worth:") == "1,000.00 USD"

    data = _data(tmp_path, "report", "balance-sheet")
    assert (data["rounding_residual"], data["equity_total"]) == ({"USD": "0"}, {"USD": "-4000.00"})
    assert data["unrooted_balance"] == {"USD": "3000.00"}


@pytest.mark.parametrize(
    ("conversion", "valuation", "unrooted"),
    [("USD", Decimal("-500.00"), Decimal("3500.00")), ("at_cost", Decimal(0), Decimal("3000.00"))],
)
def test_a_hidden_holding_is_valued_on_its_own_line(
    tmp_path: Path, conversion: str, valuation: Decimal, unrooted: Decimal
) -> None:
    data = _data(tmp_path, "report", "trial-balance", "-x", conversion, inc=HELD)

    lines = {name: Decimal(data[name].get("USD", 0)) for name in ("valuation_adjustment", "rounding_residual")}
    assert lines == {"valuation_adjustment": valuation, "rounding_residual": Decimal(0)}
    assert Decimal(data["unrooted_balance"]["USD"]) == unrooted
    sections = (Decimal(number) for name in SECTIONS for number in data[name]["balance_children"].values())
    assert sum(sections, valuation + unrooted) == 0


@pytest.mark.parametrize("report", ["trial-balance", "balance-sheet"])
def test_csv_carries_the_hidden_balance_on_its_own_row(tmp_path: Path, report: str) -> None:
    rows = list(csv.DictReader(io.StringIO(_report(tmp_path, "report", report, "--format", "csv"))))
    by_section = {row["section"]: row for row in rows}

    assert (by_section["unrooted_balance"]["currency"], by_section["unrooted_balance"]["amount"]) == ("USD", "3000.00")
    assert Decimal(by_section["rounding_residual"]["amount"]) == 0

    inc = RENAMED.replace('option "name_assets" "Vermögen"\n', "").replace("Vermögen", "Assets")
    plain = list(csv.DictReader(io.StringIO(_report(tmp_path, "report", report, "--format", "csv", inc=inc))))
    assert "unrooted_balance" not in {row["section"] for row in plain}
