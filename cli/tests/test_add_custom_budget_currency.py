"""`bea add custom -t budget` refuses a budget in a currency its account can never hold (w1/443).

Beancount refuses every posting in a currency an account's open does not name,
and `bea report budget` never converts. So a budget whose currency no open at
or under its account allows (a typo such as `USDD`, or USD on an account
opened for EUR only) was written with exit 0 and no warning, and the report
then showed it with 0 actual forever, while the account's real spending sat on
a `no budget` row. It is now refused like w1/410's unopened account, naming
each limiting open, and `--allow-errors` still records it with a warning.
"""

from __future__ import annotations

import json
import re
import shlex
import subprocess
from pathlib import Path

import pytest

from tests.report_helpers import bea, write_ledger

LEDGER = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD,EUR
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Travel EUR
2026-01-01 open Expenses:Misc
2026-01-01 open Expenses:Home:Rent USD
2026-01-01 open Expenses:Home:Power USD,CAD

2026-01-10 * "Grocer"
  Expenses:Food  120.00 USD
  Assets:Checking
"""

ABROAD = """\
2026-01-01 open Expenses:Food:Abroad EUR

2026-01-15 * "Bistro"
  Expenses:Food:Abroad  20.00 EUR
  Assets:Checking
"""


def _add(ledger: Path, account: str, amount: str, *extra: str) -> subprocess.CompletedProcess[str]:
    return bea(
        ["--json", "-f", str(ledger), "add", "custom", "--date", "2026-01-01", "-t", "budget"]
        + ["-v", f"account:{account}", "-v", "text:monthly", "-v", f"amount:{amount}", *extra],
        ledger.parent,
    )


def _rows(ledger: Path) -> list[list[str]]:
    report = bea(["-f", str(ledger), "report", "budget", "-t", "2026-01"], ledger.parent)
    assert report.returncode == 0, report.stderr
    return [re.split(r"\s{2,}", line.strip()) for line in report.stdout.splitlines() if line.startswith("Expenses:")]


@pytest.mark.parametrize(
    ("account", "amount", "line", "allowed"),
    [
        ("Expenses:Food", "300.00 USDD", 3, "USD"),
        ("Expenses:Travel", "200.00 USD", 4, "EUR"),
    ],
)
def test_a_budget_in_a_currency_the_accounts_open_forbids_is_refused(
    tmp_path: Path, account: str, amount: str, line: int, allowed: str
) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    before = ledger.read_bytes()
    currency = amount.split()[1]

    refused = _add(ledger, account, amount)

    assert refused.returncode == 2, refused.stdout + refused.stderr
    error = json.loads(refused.stderr)["error"]
    assert error["category"] == "usage"
    assert error["message"] == (
        f"{account} is opened at {ledger}:{line} for {allowed} only, so a {currency} budget on {account} would "
        f"match no spending: bea report budget never converts. Budget in {allowed}, or widen that open; or pass "
        "--allow-errors to record the budget anyway. Nothing was written."
    )
    assert ledger.read_bytes() == before


def test_a_subtree_whose_opens_all_forbid_the_currency_names_each_open(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    before = ledger.read_bytes()

    refused = _add(ledger, "Expenses:Home", "200.00 GBP")

    assert refused.returncode == 2, refused.stdout + refused.stderr
    message = json.loads(refused.stderr)["error"]["message"]
    assert message.startswith(
        f"Every account opened at or under Expenses:Home allows other currencies only (Expenses:Home:Power at "
        f"{ledger}:7 for USD, CAD; Expenses:Home:Rent at {ledger}:6 for USD), so a GBP budget on Expenses:Home "
        "would match no spending"
    )
    assert "Budget in USD or CAD, or widen one of those opens; or pass --allow-errors" in message
    assert ledger.read_bytes() == before


def test_allow_errors_records_the_unmatched_currency_with_a_warning(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, LEDGER)

    written = _add(ledger, "Expenses:Travel", "200.00 USD", "--allow-errors")

    assert written.returncode == 0, written.stderr
    data = json.loads(written.stdout)["data"]
    assert data["written"] == 1
    assert data["warnings"] == [
        f"Expenses:Travel is opened at {ledger}:4 for EUR only, so a USD budget on Expenses:Travel would match no "
        "spending: bea report budget never converts. Budget in EUR, or widen that open."
    ]
    assert ledger.read_text() == LEDGER + '\n2026-01-01 custom "budget" Expenses:Travel "monthly" 200.00 USD\n'
    human = bea(
        ["-f", str(ledger), "add", "custom", "--date", "2026-02-01", "-t", "budget", "--allow-errors"]
        + ["-v", "account:Expenses:Food", "-v", "text:monthly", "-v", "amount:300.00 USDD"],
        tmp_path,
    )
    assert human.returncode == 0, human.stderr
    assert "Expenses:Food is opened at" in human.stderr
    assert "for USD only, so a USDD budget" in human.stderr


def test_a_budget_a_subtree_may_hold_is_written_and_read_as_before(tmp_path: Path) -> None:
    """The controls: no currency list, the account's own currency, and a child opened for the budget's."""
    ledger = write_ledger(tmp_path, LEDGER + "\n" + ABROAD)

    for account, amount in (
        ("Expenses:Misc", "50.00 GBP"),
        ("Expenses:Food", "300.00 USD"),
        ("Expenses:Food", "100.00 EUR"),
        ("Expenses:Home", "200.00 CAD"),
    ):
        written = _add(ledger, account, amount)
        assert written.returncode == 0, written.stderr
        assert json.loads(written.stdout)["data"]["warnings"] == [], (account, amount)

    rows = _rows(ledger)
    assert ["Expenses:Food", "100.00 EUR", "20.00 EUR", "-80.00 EUR"] in rows
    assert ["Expenses:Food", "300.00 USD", "120.00 USD", "-180.00 USD"] in rows
    assert ["Expenses:Misc", "50.00 GBP", "0.00 GBP", "-50.00 GBP"] in rows
    assert ["Expenses:Home", "200.00 CAD", "0.00 CAD", "-200.00 CAD"] in rows
    assert not [row for row in rows if "no budget" in row]


@pytest.mark.parametrize(
    ("ledger_text", "currency"),
    [
        # The only expense spent in EUR on an EUR-only account: the operating USD would be refused.
        (
            'option "operating_currency" "USD"\n2026-01-01 open Assets:Bank EUR\n2026-01-01 open Expenses:Travel EUR\n'
            '2026-02-03 * "Hotel"\n  Expenses:Travel  80.00 EUR\n  Assets:Bank\n',
            "EUR",
        ),
        # No spending yet: the first currency its open allows.
        (
            'option "operating_currency" "USD"\n2026-01-01 open Assets:Bank EUR\n2026-01-01 open Expenses:Travel EUR\n'
            '2026-02-03 * "Deposit"\n  Assets:Bank  80.00 EUR\n  Equity:Opening\n2026-01-01 open Equity:Opening\n',
            "EUR",
        ),
    ],
)
def test_the_empty_reports_hint_budgets_in_a_currency_its_account_may_hold(
    tmp_path: Path, ledger_text: str, currency: str
) -> None:
    ledger = write_ledger(tmp_path, ledger_text)

    report = bea(["--json", "-f", str(ledger), "report", "budget"], tmp_path)

    assert report.returncode == 0, report.stderr
    example = json.loads(report.stdout)["data"]["budget_example"]
    assert (example["account"], example["currency"]) == ("Expenses:Travel", currency)
    human = bea(["-f", str(ledger), "report", "budget"], tmp_path)
    (hint,) = [line for line in human.stdout.splitlines() if line.startswith("No budgets.")]
    command = hint.removeprefix("No budgets. Declare one with: ")
    written = bea(["-f", str(ledger), *shlex.split(command)[1:]], tmp_path)
    assert written.returncode == 0, written.stderr
    assert "warning" not in written.stderr.lower()
