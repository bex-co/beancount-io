"""`doctor region`/`linked` number the tree from the scope, not the ledger (w3-routine/352)."""

from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
# 5.50 in scope; whole-dollar amounts everywhere else, so the ledger-wide
# display context infers zero fractional digits for USD.
CENTS_IN_SCOPE = """option "operating_currency" "USD"
2020-01-01 open Assets:Checking USD
2020-01-01 open Expenses:Food USD
2020-01-01 open Income:Job USD

2020-02-01 * "Coffee" ^coffee-feb
  Expenses:Food       5.50 USD
  Assets:Checking    -5.50 USD

2020-03-01 * "Paycheck"
  Assets:Checking   100 USD
  Income:Job       -100 USD

2020-04-01 * "Paycheck"
  Assets:Checking   200 USD
  Income:Job       -200 USD

2020-05-01 * "Paycheck"
  Assets:Checking   300 USD
  Income:Job       -300 USD
"""


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=60,
    )


def _ledger(tmp_path: Path, text: str) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(text)
    return ledger


def _tree_amounts(stdout: str) -> set[str]:
    """The amounts on the tree lines, which is where the rounding showed."""
    return {
        match.group(1)
        for line in stdout.splitlines()
        if "--" in line
        for match in re.finditer(r"(-?[\d.,]+) USD", line)
    }


@pytest.mark.parametrize(
    ("op", "scope"),
    [("region", "6:8"), ("linked", "^coffee-feb")],
)
def test_the_tree_keeps_the_cents_the_scope_has(tmp_path: Path, op: str, scope: str) -> None:
    result = _bea(tmp_path, "doctor", op, str(_ledger(tmp_path, CENTS_IN_SCOPE)), scope)
    assert result.returncode == 0, result.stdout + result.stderr
    assert _tree_amounts(result.stdout) == {"-5.50", "5.50"}
    assert "Net Income: (-5.50 USD)" in result.stdout


def test_a_whole_number_scope_keeps_no_trailing_zeros(tmp_path: Path) -> None:
    ledger = _ledger(
        tmp_path,
        CENTS_IN_SCOPE.replace("2020-02-01", "2020-06-01").replace("5.50", "42").replace("Coffee", "Round"),
    )
    result = _bea(tmp_path, "doctor", "linked", str(ledger), "^coffee-feb")
    assert result.returncode == 0, result.stdout + result.stderr
    # The tree agrees with Net Income in this direction too.
    assert _tree_amounts(result.stdout) == {"-42", "42"}
    assert "Net Income: (-42 USD)" in result.stdout


def test_an_empty_scope_still_fails(tmp_path: Path) -> None:
    result = _bea(tmp_path, "doctor", "linked", str(_ledger(tmp_path, CENTS_IN_SCOPE)), "^nope")
    assert result.returncode == 1
    assert "matched no entries" in result.stderr


def test_upstream_usage_errors_are_still_upstream_s(tmp_path: Path) -> None:
    result = _bea(tmp_path, "doctor", "region", str(_ledger(tmp_path, CENTS_IN_SCOPE)), "not-a-region")
    assert result.returncode == 2
    assert "is not a valid region" in result.stdout + result.stderr


def test_conversion_is_still_forwarded(tmp_path: Path) -> None:
    result = _bea(tmp_path, "doctor", "region", str(_ledger(tmp_path, CENTS_IN_SCOPE)), "6:8", "--conversion", "cost")
    assert result.returncode == 0, result.stdout + result.stderr
    assert _tree_amounts(result.stdout) == {"-5.50", "5.50"}


# Two whole-number postings and one in cents under one link: the fractional
# amounts are the minority, so a "most common" precision drops them (w5/101).
MIXED_SCOPE = """option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Income:Salary USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Rent USD

2026-01-15 * "Acme" "Salary" ^jan
  Assets:Checking  3000 USD
  Income:Salary

2026-01-20 * "Grocer" "Food" ^jan
  Expenses:Food  45.25 USD
  Assets:Checking

2026-02-01 * "Landlord" "Rent" ^jan
  Expenses:Rent  1200 USD
  Assets:Checking
"""


@pytest.mark.parametrize("scope", [["linked", "^jan"], ["region", "7:17"]], ids=["linked", "region"])
def test_a_minority_of_fractional_postings_is_not_rounded_out_of_the_tree(tmp_path: Path, scope: list[str]) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(MIXED_SCOPE)
    op, selector = scope

    result = _bea(tmp_path, "doctor", op, str(ledger), selector)

    assert result.returncode == 0, result.stderr
    tree = " ".join(result.stdout.split())
    assert "Checking 1754.75 USD" in tree
    assert "Food 45.25 USD" in tree
    assert "Net Income: (1754.75 USD)" in tree
    assert "1755 USD" not in tree and "Food 45 USD" not in tree


def test_an_all_whole_scope_still_prints_whole_numbers(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(MIXED_SCOPE)

    result = _bea(tmp_path, "doctor", "region", str(ledger), "7:9")

    assert result.returncode == 0, result.stderr
    tree = " ".join(result.stdout.split())
    assert "Checking 3000 USD" in tree and "Salary -3000 USD" in tree


INFERRED_LEG = """2024-01-01 open Assets:Broker
2024-01-01 open Assets:Cash USD
2024-01-01 open Expenses:Food USD

2024-01-03 * "Buy" ^x
  Assets:Broker  3 HOOL {{100.00 USD}}
  Assets:Cash

2024-01-04 * "Lunch" ^x
  Expenses:Food  12.50 USD
  Assets:Cash
"""


def _tree_line(stdout: str, account: str) -> str:
    return next(line for line in stdout.splitlines() if re.search(rf"`-- {account}\b", line))


def test_an_inferred_leg_does_not_widen_the_tree(tmp_path: Path) -> None:
    """Its whole division result set 26 decimals for the column (w5/571)."""
    result = _bea(tmp_path, "doctor", "linked", str(_ledger(tmp_path, INFERRED_LEG)), "^x")

    assert result.returncode == 0, result.stderr
    assert _tree_line(result.stdout, "Cash").split()[-2:] == ["-112.50", "USD"], result.stdout
    assert _tree_line(result.stdout, "Food").split()[-2:] == ["12.50", "USD"], result.stdout
    assert "Net Income: (-12.50 USD)" in result.stdout


PRICED_SCOPE = """2024-01-01 open Assets:Broker
2024-01-01 open Assets:Cash USD
2024-01-01 open Expenses:Food USD

2024-01-02 * "lunch"
  Expenses:Food  12.50 USD
  Assets:Cash

2024-01-03 * "Buy VTI" ^b
  Assets:Broker  10 VTI {245.12 USD}
  Assets:Cash

2024-01-31 price VTI 251.3378 USD
"""

SPLIT_COST = """2024-01-01 open Assets:Broker
2024-01-01 open Assets:Cash USD

2024-01-03 * "Buy" ^x
  Assets:Broker  3 HOOL {{100.00 USD}}
  Assets:Cash

2024-01-05 price HOOL 40.00 USD
"""


def _tree_amount(stdout: str, account: str) -> list[str]:
    line = next(line for line in stdout.splitlines() if re.search(rf"[|`]-- {account}\b", line))
    return line.split()[-2:]


def test_an_inferred_only_currency_uses_the_ledger_usual_precision(tmp_path: Path) -> None:
    """Copying the ledger context let a price's 4 places set the column (w5/768)."""
    result = _bea(tmp_path, "doctor", "linked", str(_ledger(tmp_path, PRICED_SCOPE)), "^b")

    assert result.returncode == 0, result.stderr
    assert _tree_amount(result.stdout, "Cash") == ["-2451.20", "USD"], result.stdout
    assert ".2000" not in result.stdout


@pytest.mark.parametrize(
    ("conversion", "shown"),
    [
        ("cost", {"Broker": ["100.00", "USD"], "Cash": ["-100.00", "USD"]}),
        (
            "value",
            {"Broker": ["120.00", "USD"], "Cash": ["-100.00", "USD"], "Unrealized": ["-20.00", "USD"]},
        ),
    ],
    ids=["cost", "value"],
)
def test_converted_division_artifacts_round_to_the_usual_precision(
    tmp_path: Path, conversion: str, shown: dict[str, list[str]]
) -> None:
    """A total-cost split's 26 digits are learned rounded, not raw (w5/768)."""
    result = _bea(tmp_path, "doctor", "region", str(_ledger(tmp_path, SPLIT_COST)), "4:6", "--conversion", conversion)

    assert result.returncode == 0, result.stderr
    for account, amount in shown.items():
        assert _tree_amount(result.stdout, account) == amount, result.stdout


def test_a_fixed_display_precision_is_kept(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, 'option "display_precision" "USD:0.001"\n' + INFERRED_LEG)

    result = _bea(tmp_path, "doctor", "linked", str(ledger), "^x")

    assert result.returncode == 0, result.stderr
    assert _tree_line(result.stdout, "Cash").split()[-2:] == ["-112.500", "USD"], result.stdout
    assert _tree_line(result.stdout, "Food").split()[-2:] == ["12.500", "USD"], result.stdout
