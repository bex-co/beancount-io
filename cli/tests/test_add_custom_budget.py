"""`bea add custom -t budget` writes only budgets `bea report budget` reads (w1/410).

A first value that is not an account, an unknown interval, a number with no
currency, or an account the ledger never opened was written with exit 0 and
no warning, `bea check` stayed green, and the mistake surfaced only as one
note on a later report, or as a budget row no spending ever matched. Each is
now refused before anything is written, in the report's own words for the
same line, and `--allow-errors` still records the unopened account, as the
hosted writes' `allowInvalid: true` does.
"""

from __future__ import annotations

import json
import re
import shlex
import subprocess
from pathlib import Path

import pytest

from tests.report_helpers import CLI_ROOT, bea, write_ledger

LEDGER = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Assets:Cash USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Rent USD
2026-01-01 open Expenses:Home:Rent USD

2026-01-10 * "Grocer"
  Expenses:Food  120.00 USD
  Assets:Checking
"""

USAGE = CLI_ROOT / "docs" / "USAGE.md"

MALFORMED = {
    # USAGE's old `add custom` example.
    "not-an-account": (
        ["text:travel", "number:1000", "amount:500 USD", "account:Assets:Cash", "bool:true", "date:2026-01-01"],
        '2026-01-01 custom "budget" "travel" 1000 500 USD Assets:Cash TRUE 2026-01-01',
    ),
    "unknown-interval": (
        ["account:Expenses:Rent", "text:montly", "amount:1500.00 USD"],
        '2026-01-01 custom "budget" Expenses:Rent "montly" 1500.00 USD',
    ),
    "number-without-currency": (
        ["account:Expenses:Food", "text:monthly", "number:300"],
        '2026-01-01 custom "budget" Expenses:Food "monthly" 300',
    ),
    "no-amount": (
        ["account:Expenses:Food", "text:monthly"],
        '2026-01-01 custom "budget" Expenses:Food "monthly"',
    ),
}


def _add(ledger: Path, values: list[str], *extra: str) -> subprocess.CompletedProcess[str]:
    flags = [arg for value in values for arg in ("-v", value)]
    return bea(
        ["--json", "-f", str(ledger), "add", "custom", "--date", "2026-01-01", "-t", "budget", *flags, *extra],
        ledger.parent,
    )


def _report(ledger: Path, *extra: str) -> subprocess.CompletedProcess[str]:
    return bea(["-f", str(ledger), "report", "budget", "-t", "2026-01", *extra], ledger.parent)


def _cells(stdout: str) -> list[list[str]]:
    return [re.split(r"\s{2,}", line.strip()) for line in stdout.splitlines() if line.startswith("Expenses:")]


@pytest.mark.parametrize("case", list(MALFORMED))
def test_a_budget_the_report_would_ignore_is_refused_in_the_reports_words(tmp_path: Path, case: str) -> None:
    values, line = MALFORMED[case]
    ledger = write_ledger(tmp_path, LEDGER)
    before = ledger.read_bytes()

    refused = _add(ledger, values)

    assert refused.returncode == 2, refused.stdout + refused.stderr
    error = json.loads(refused.stderr)["error"]
    assert error["category"] == "usage"
    assert error["message"].endswith("Nothing was written.")
    assert ledger.read_bytes() == before
    # The same line written by hand: the report names it with the same reason.
    ledger.write_text(LEDGER + line + "\n")
    report = _report(ledger)
    assert report.returncode == 0, report.stderr
    (ignored,) = report.stderr.splitlines()
    subject, why = ignored.split(": ", 1)[1].split(" ignored: ")
    assert error["message"].startswith(f"{subject} would be ignored by bea report budget: {why}.")


def test_a_budget_on_an_account_the_ledger_never_opened_is_refused(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, LEDGER)
    before = ledger.read_bytes()

    refused = _add(ledger, ["account:Expenses:Fod", "text:monthly", "amount:300.00 USD"])

    assert refused.returncode == 2, refused.stdout + refused.stderr
    message = json.loads(refused.stderr)["error"]["message"]
    assert message.startswith("Budget account Expenses:Fod is not opened in this ledger, nor is any account under it")
    assert "(nearest opened: Expenses:Food, Expenses:Home:Rent, Expenses:Rent)" in message
    assert "--allow-errors" in message
    assert ledger.read_bytes() == before


def test_allow_errors_still_records_the_unopened_budget_with_a_warning(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, LEDGER)

    written = _add(ledger, ["account:Expenses:Fod", "text:monthly", "amount:300.00 USD"], "--allow-errors")

    assert written.returncode == 0, written.stderr
    data = json.loads(written.stdout)["data"]
    assert data["written"] == 1
    (warning,) = data["warnings"]
    assert warning.startswith("Budget account Expenses:Fod is not opened in this ledger")
    assert ledger.read_text().endswith('\n2026-01-01 custom "budget" Expenses:Fod "monthly" 300.00 USD\n')
    human = bea(
        ["-f", str(ledger), "add", "custom", "--date", "2026-02-01", "-t", "budget", "--allow-errors"]
        + ["-v", "account:Expenses:Fod", "-v", "text:monthly", "-v", "amount:310.00 USD"],
        tmp_path,
    )
    assert human.returncode == 0, human.stderr
    assert "Budget account Expenses:Fod is not opened" in human.stderr


@pytest.mark.parametrize(
    ("account", "row"),
    [
        ("Expenses:Food", ["Expenses:Food", "300.00 USD", "120.00 USD", "-180.00 USD"]),
        # A parent of an opened account budgets its subtree.
        ("Expenses:Home", ["Expenses:Home", "300.00 USD", "0.00 USD", "-300.00 USD"]),
    ],
)
def test_a_budget_the_report_reads_is_written_and_read(tmp_path: Path, account: str, row: list[str]) -> None:
    ledger = write_ledger(tmp_path, LEDGER)

    written = _add(ledger, [f"account:{account}", "text:monthly", "amount:300.00 USD"])

    assert written.returncode == 0, written.stderr
    assert json.loads(written.stdout)["data"]["warnings"] == []
    assert ledger.read_text() == LEDGER + f'\n2026-01-01 custom "budget" {account} "monthly" 300.00 USD\n'
    report = _report(ledger)
    assert report.returncode == 0, report.stderr
    assert report.stderr == ""
    assert row in _cells(report.stdout)


def test_only_the_exact_type_budget_is_judged(tmp_path: Path) -> None:
    """Fava reads no other type as a budget, so `Budget` takes any values, as before."""
    ledger = write_ledger(tmp_path, LEDGER)

    written = bea(
        ["-f", str(ledger), "add", "custom", "--date", "2026-01-01", "-t", "Budget", "-v", "text:travel"], tmp_path
    )

    assert written.returncode == 0, written.stderr
    assert ledger.read_text().endswith('\n2026-01-01 custom "Budget" "travel"\n')


def _usage_command(heading: str) -> list[str]:
    """The first `bea add custom` command in a USAGE section, as argv without `bea`."""
    section = USAGE.read_text().split(f"\n### {heading}\n", 1)[1].split("\n### ", 1)[0]
    block = section.split("```bash\n", 1)[1].split("```", 1)[0]
    argv = shlex.split(block.replace("\\\n", " "))
    assert argv[:3] == ["bea", "add", "custom"], argv
    return argv[1:]


@pytest.mark.parametrize("heading", ["Custom directives", "Budgets"])
def test_following_usage_leaves_no_ignored_budget(tmp_path: Path, heading: str) -> None:
    ledger = write_ledger(tmp_path, LEDGER)

    written = bea(["-f", str(ledger), *_usage_command(heading)], tmp_path)

    assert written.returncode == 0, written.stderr
    report = bea(["-f", str(ledger), "report", "budget"], tmp_path)
    assert report.returncode == 0, report.stderr
    assert "ignored" not in report.stderr


def test_the_empty_report_hints_a_command_this_ledger_accepts(tmp_path: Path) -> None:
    ledger = write_ledger(
        tmp_path,
        'option "operating_currency" "EUR"\n2026-01-01 open Assets:Bank\n2026-01-01 open Expenses:Groceries\n'
        '2026-02-03 * "Shop"\n  Expenses:Groceries  10.00 EUR\n  Assets:Bank\n',
    )

    report = bea(["-f", str(ledger), "report", "budget"], tmp_path)

    assert report.returncode == 0, report.stderr
    (hint,) = [line for line in report.stdout.splitlines() if line.startswith("No budgets.")]
    command = hint.removeprefix("No budgets. Declare one with: ")
    assert command == (
        "bea add custom --date 2026-02-01 -t budget -v account:Expenses:Groceries -v text:monthly "
        "-v 'amount:300.00 EUR'"
    )
    written = bea(["-f", str(ledger), *shlex.split(command)[1:]], tmp_path)
    assert written.returncode == 0, written.stderr
    again = bea(["-f", str(ledger), "report", "budget"], tmp_path)
    assert "No budgets." not in again.stdout
    assert again.stderr == ""
