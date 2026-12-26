"""A budget ends at its account's `close` (w1/469).

`bea add close` wrote a close under a live budget with `"warnings": []`, and
`bea report budget` then prorated that budget against 0.00 actual every month
after the close, although Beancount refuses every posting to a closed account
and bea's income statement drops the account from those months. The empty
report's hint could also name an expense account the ledger closes later. The
report now counts a budget only through the close of its account and of every
account opened under it, `bea add close` names each budget line it ends, and
the hint prefers an account the ledger never closes.
"""

from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path
from typing import Any

import pytest

from tests.report_helpers import bea, write_ledger

REPRO = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Cash USD
2026-01-01 open Income:Salary USD
2026-01-01 open Expenses:Dining USD
2026-01-01 open Expenses:Groceries USD
2026-01-01 custom "budget" Expenses:Dining "monthly" 300.00 USD
2026-01-15 * "pay"
  Assets:Cash  3000.00 USD
  Income:Salary
"""
BUDGET_LINE = 6

HOME = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Cash USD
2026-01-01 open Expenses:Home:Rent USD
2026-01-01 open Expenses:Home:Power USD
2026-01-01 custom "budget" Expenses:Home "monthly" 300.00 USD
"""


def _close(ledger: Path, account: str, day: str, *extra: str) -> subprocess.CompletedProcess[str]:
    return bea(["--json", "-f", str(ledger), "add", "close", "--date", day, "-a", account, *extra], ledger.parent)


def _periods(ledger: Path, time: str, *extra: str) -> list[dict[str, Any]]:
    run = bea(["--json", "-f", str(ledger), "report", "budget", "-t", time, *extra], ledger.parent)
    assert run.returncode == 0, run.stderr
    data = json.loads(run.stdout)["data"]
    assert data["has_budgets"] is True
    return list(data["periods"])


def _budgets(ledger: Path, time: str, account: str, *extra: str) -> list[str | None]:
    """Each period's budget on `account`, or None when the period has no row for it."""
    found: list[str | None] = []
    for period in _periods(ledger, time, *extra):
        rows = [row for row in period["rows"] if row["account"] == account]
        assert len(rows) <= 1, rows
        found.append(rows[0]["budget"] if rows else None)
    return found


def _warnings(run: subprocess.CompletedProcess[str]) -> list[str]:
    assert run.returncode == 0, run.stdout + run.stderr
    data = json.loads(run.stdout)["data"]
    assert data["written"] == 1
    return list(data["warnings"])


def test_a_budget_goes_on_when_its_account_opens_again(tmp_path: Path) -> None:
    """The report dropped the budget from its first close on, though Beancount took postings again (w23-routine/542)."""
    again = "2026-03-31 close Expenses:Dining\n2026-05-01 open Expenses:Dining USD\n"
    ledger = write_ledger(tmp_path, REPRO + again)

    # Beancount reports the second open, so the report needs --allow-errors.
    assert _budgets(ledger, "2026-03 - 2026-06", "Expenses:Dining", "--allow-errors") == ["300.00"] * 4

    ledger.write_text(REPRO + again + "2026-05-31 close Expenses:Dining\n")
    assert _budgets(ledger, "2026-05 - 2026-06", "Expenses:Dining", "--allow-errors") == ["300.00", None]


def test_a_closed_accounts_budget_counts_through_the_close_day_and_then_has_no_row(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, REPRO + "2026-03-15 close Expenses:Dining\n")

    # March counts 15 of its 31 days: 300 x 15/31.
    assert _budgets(ledger, "2026-03 - 2026-05", "Expenses:Dining") == ["145.16", None, None]
    assert _budgets(ledger, "2026-02", "Expenses:Dining") == ["300.00"]

    text = bea(["-f", str(ledger), "report", "budget", "-t", "2026-03 - 2026-05"], tmp_path)
    assert text.returncode == 0, text.stderr
    march, april, may = re.split(r"\n(?=2026-0[345]-01 through)", text.stdout)[1:]
    assert re.search(r"Expenses:Dining\s+145\.16 USD\s+0\.00 USD\s+-145\.16 USD", march)
    for period in (april, may):
        assert "Expenses:Dining" not in period
        assert "Nothing budgeted or spent." in period


def test_spending_on_the_close_day_still_meets_the_budget(tmp_path: Path) -> None:
    ledger = write_ledger(
        tmp_path,
        REPRO
        + '2026-03-15 * "dinner"\n  Expenses:Dining  40.00 USD\n  Assets:Cash\n2026-03-15 close Expenses:Dining\n',
    )

    (march,) = _periods(ledger, "2026-03")
    (row,) = [row for row in march["rows"] if row["account"] == "Expenses:Dining"]
    assert (row["budget"], row["actual"], row["variance"]) == ("145.16", "40.00", "-105.16")


def test_a_close_on_a_periods_last_day_keeps_its_whole_budget(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, REPRO + "2026-03-31 close Expenses:Dining\n")

    assert _budgets(ledger, "2026-03 - 2026-04", "Expenses:Dining") == ["300.00", None]
    # The first quarter ends on the close, so it keeps all three months; no later quarter has a row.
    quarters = bea(["--json", "-f", str(ledger), "report", "budget", "-t", "2026", "-i", "quarterly"], tmp_path)
    assert quarters.returncode == 0, quarters.stderr
    by_quarter = [
        [row["budget"] for row in period["rows"] if row["account"] == "Expenses:Dining"]
        for period in json.loads(quarters.stdout)["data"]["periods"]
    ]
    assert by_quarter == [["900.00"], [], [], []]


def test_a_parent_budget_runs_until_its_last_open_child_closes(tmp_path: Path) -> None:
    one = write_ledger(tmp_path, HOME + "2026-02-15 close Expenses:Home:Rent\n")
    assert _budgets(one, "2026-02 - 2026-04", "Expenses:Home") == ["300.00", "300.00", "300.00"]

    both = write_ledger(tmp_path, HOME + "2026-02-15 close Expenses:Home:Rent\n2026-03-15 close Expenses:Home:Power\n")
    assert _budgets(both, "2026-02 - 2026-04", "Expenses:Home") == ["300.00", "145.16", None]


def test_add_close_names_the_budget_it_ends(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, REPRO)

    (warning,) = _warnings(_close(ledger, "Expenses:Dining", "2026-03-15"))

    assert warning == (
        f"The budget on Expenses:Dining at {ledger}:{BUDGET_LINE} ends at its close on 2026-03-15: bea report "
        "budget counts it through that day and shows no row for it after, since Beancount refuses every posting "
        "to a closed account."
    )
    assert ledger.read_text() == REPRO + "\n2026-03-15 close Expenses:Dining\n"


def test_add_close_names_each_budget_line_dated_before_the_close(tmp_path: Path) -> None:
    text = (
        REPRO
        + '2026-02-01 custom "budget" Expenses:Dining "monthly" 350.00 USD\n'
        + '2026-04-01 custom "budget" Expenses:Dining "monthly" 400.00 USD\n'
    )
    ledger = write_ledger(tmp_path, text)

    (warning,) = _warnings(_close(ledger, "Expenses:Dining", "2026-03-15", "--allow-errors"))

    lines = text.count("\n")
    assert warning.startswith(
        f"The budgets on Expenses:Dining at {ledger}:{BUDGET_LINE}, {ledger}:{lines - 1} end at its close on "
        "2026-03-15: bea report budget counts them through that day"
    )


def test_a_forced_close_names_the_budget_it_ends_too(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, REPRO + '2026-02-01 * "dinner"\n  Expenses:Dining  40.00 USD\n  Assets:Cash\n')

    refused = _close(ledger, "Expenses:Dining", "2026-03-15")
    assert refused.returncode != 0
    assert "--force" in refused.stderr

    (warning,) = _warnings(_close(ledger, "Expenses:Dining", "2026-03-15", "--force"))
    assert warning.startswith(f"The budget on Expenses:Dining at {ledger}:{BUDGET_LINE} ends at its close on")


@pytest.mark.parametrize(
    ("account", "written"),
    # A whole root is budgeted in quotes (w23-routine/535).
    [("Expenses:Home", "Expenses:Home"), ("Expenses", '"Expenses"')],
)
def test_add_close_names_a_parents_budget_only_when_it_closes_the_last_open_child(
    tmp_path: Path, account: str, written: str
) -> None:
    ledger = write_ledger(tmp_path, HOME.replace('Expenses:Home "monthly"', f'{written} "monthly"'))

    assert _warnings(_close(ledger, "Expenses:Home:Rent", "2026-02-15")) == []
    (warning,) = _warnings(_close(ledger, "Expenses:Home:Power", "2026-03-15"))

    assert warning == (
        f"The budget on {account} at {ledger}:5 ends on 2026-03-15, when the last account opened at or "
        "under it closes: bea report budget counts it through that day and shows no row for it after, since "
        "Beancount refuses every posting to a closed account."
    )


def test_add_close_names_a_childs_budget_the_close_tree_plugin_ends(tmp_path: Path) -> None:
    text = (
        'plugin "beancount.plugins.close_tree"\n'
        + HOME.replace('Expenses:Home "monthly"', 'Expenses:Home:Power "monthly"')
        + "2026-01-01 open Expenses:Home USD\n"
    )
    ledger = write_ledger(tmp_path, text)

    (warning,) = _warnings(_close(ledger, "Expenses:Home", "2026-03-15"))

    assert warning.startswith(f"The budget on Expenses:Home:Power at {ledger}:6 ends at its close on 2026-03-15:")


@pytest.mark.parametrize(
    "text,account",
    [
        # Nothing budgeted on the account or above it.
        (REPRO, "Expenses:Groceries"),
        # The budget is already dated on the close: it never matched a day (w1/467).
        (REPRO.replace('2026-01-01 custom "budget"', '2026-03-15 custom "budget"'), "Expenses:Dining"),
    ],
    ids=["unbudgeted", "dated-on-the-close"],
)
def test_add_close_stays_quiet_when_it_ends_no_budget(tmp_path: Path, text: str, account: str) -> None:
    ledger = write_ledger(tmp_path, text)

    assert _warnings(_close(ledger, account, "2026-03-15")) == []


def test_the_text_close_prints_the_warning(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, REPRO)

    run = bea(["-f", str(ledger), "add", "close", "--date", "2026-03-15", "-a", "Expenses:Dining"], tmp_path)

    assert run.returncode == 0, run.stderr
    assert "The budget on Expenses:Dining at" in run.stderr


def test_the_empty_reports_hint_prefers_an_account_the_ledger_never_closes(tmp_path: Path) -> None:
    text = REPRO.replace('2026-01-01 custom "budget" Expenses:Dining "monthly" 300.00 USD\n', "")
    ledger = write_ledger(tmp_path, text + "2026-06-30 close Expenses:Dining\n")

    run = bea(["--json", "-f", str(ledger), "report", "budget", "-t", "2026-01"], tmp_path)

    assert run.returncode == 0, run.stderr
    assert json.loads(run.stdout)["data"]["budget_example"] == {
        "date": "2026-01-01",
        "account": "Expenses:Groceries",
        "currency": "USD",
        "open": None,
    }


def test_the_hint_names_an_account_closed_later_only_when_every_one_is(tmp_path: Path) -> None:
    text = REPRO.replace('2026-01-01 custom "budget" Expenses:Dining "monthly" 300.00 USD\n', "")
    ledger = write_ledger(tmp_path, text + "2026-06-30 close Expenses:Dining\n2026-07-31 close Expenses:Groceries\n")

    run = bea(["--json", "-f", str(ledger), "report", "budget", "-t", "2026-01"], tmp_path)

    assert run.returncode == 0, run.stderr
    example = json.loads(run.stdout)["data"]["budget_example"]
    assert (example["account"], example["open"]) == ("Expenses:Dining", None)
