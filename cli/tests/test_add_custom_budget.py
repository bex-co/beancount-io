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
import os
import re
import shlex
import subprocess
import sys
from collections.abc import Callable
from datetime import date
from pathlib import Path

import pytest
from beancount.core.data import Close, Open
from beancount.loader import load_string

from bea_engine.ledger.text import bea_command as engine_bea_command
from bea_engine.report import budget_closes, budget_live_opens
from cli.utils import bea_command as frontend_bea_command
from tests.report_helpers import CLI_ROOT, bea, run_env, write_ledger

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


def _add(ledger: Path, values: list[str], *extra: str, day: str = "2026-01-01") -> subprocess.CompletedProcess[str]:
    flags = [arg for value in values for arg in ("-v", value)]
    return bea(
        ["--json", "-f", str(ledger), "add", "custom", "--date", day, "-t", "budget", *flags, *extra],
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


def test_a_budget_on_a_whole_root_is_written_quoted_and_read(tmp_path: Path) -> None:
    """`Expenses` alone is no account token, so it is given as text, as the app writes it (w23-routine/535)."""
    ledger = write_ledger(tmp_path, LEDGER)

    written = _add(ledger, ["text:Expenses", "text:monthly", "amount:300.00 USD"])

    assert written.returncode == 0, written.stderr
    assert ledger.read_text() == LEDGER + '\n2026-01-01 custom "budget" "Expenses" "monthly" 300.00 USD\n'
    report = _report(ledger)
    assert report.returncode == 0, report.stderr
    assert report.stderr == ""
    assert "Expenses  300.00 USD  120.00 USD  -180.00 USD" in [
        "  ".join(re.split(r"\s{2,}", line.strip())) for line in report.stdout.splitlines()
    ]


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


def _hint(report: subprocess.CompletedProcess[str]) -> str:
    """The empty report's suggested command, as printed."""
    assert report.returncode == 0, report.stderr
    (hint,) = [line for line in report.stdout.splitlines() if line.startswith("No budgets.")]
    return hint.removeprefix("No budgets. Declare one with: ")


def _as_printed(command: str, cwd: Path, tmp_path: Path) -> subprocess.CompletedProcess[str]:
    """Run a printed `bea …` command exactly as printed, from `cwd`, nothing prepended."""
    argv = shlex.split(command)
    assert argv[0] == "bea", argv
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *argv[1:]],
        env=run_env(tmp_path),
        cwd=cwd,
        capture_output=True,
        text=True,
        timeout=300,
        check=False,
    )


def test_the_empty_report_hints_a_command_this_ledger_accepts(tmp_path: Path) -> None:
    ledger = write_ledger(
        tmp_path,
        'option "operating_currency" "EUR"\n2026-01-01 open Assets:Bank\n2026-01-01 open Expenses:Groceries\n'
        '2026-02-03 * "Shop"\n  Expenses:Groceries  10.00 EUR\n  Assets:Bank\n',
    )

    command = _hint(bea(["-f", str(ledger), "report", "budget"], tmp_path))

    # Run from the ledger's own folder, where cwd discovery finds it: bare `bea`.
    assert command == (
        "bea add custom --date 2026-02-01 -t budget -v account:Expenses:Groceries -v text:monthly "
        "-v 'amount:300.00 EUR'"
    )
    # The account is open, so no `add open` step comes first (w1/466).
    example = json.loads(bea(["--json", "-f", str(ledger), "report", "budget"], tmp_path).stdout)["data"]
    assert example["budget_example"]["open"] is None
    written = _as_printed(command, tmp_path, tmp_path)
    assert written.returncode == 0, written.stderr
    again = bea(["-f", str(ledger), "report", "budget"], tmp_path)
    assert "No budgets." not in again.stdout
    assert again.stderr == ""


BOOKS = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
2026-01-05 * "Lunch"
  Expenses:Food  12.00 USD
  Assets:Checking
"""


@pytest.mark.parametrize(
    ("cwd", "named", "shown"),
    [
        # Another folder whose own main.bean opens the same account: a bare hint wrote there, exit 0.
        ("archive", "../books/main.bean", "{root}/books/main.bean"),
        # A folder with no ledger: a bare hint was refused "No ledger file at 'main.bean'".
        ("empty", "{root}/books/main.bean", "{root}/books/main.bean"),
        # Under the working directory, whose own main.bean is another ledger: relative.
        (".", "books/main.bean", "books/main.bean"),
    ],
    ids=["beside-another-ledger", "no-ledger-here", "under-the-working-directory"],
)
def test_the_hint_writes_the_ledger_the_report_read(tmp_path: Path, cwd: str, named: str, shown: str) -> None:
    """The hint names the report's ledger the way every other remedy does (w1/451)."""
    root = tmp_path.resolve()
    books = root / "books" / "main.bean"
    books.parent.mkdir()
    books.write_text(BOOKS)
    decoy = (
        'option "operating_currency" "USD"\n2026-01-01 open Assets:Checking USD\n2026-01-01 open Expenses:Food USD\n'
    )
    for folder in ("archive", "."):
        (root / folder).mkdir(exist_ok=True)
        (root / folder / "main.bean").write_text(decoy)
    (root / "empty").mkdir()
    here = root / cwd
    before = {path: path.read_bytes() for path in (root / "archive" / "main.bean", root / "main.bean")}

    report = subprocess.run(
        [sys.executable, "-m", "cli.main", "--file", named.format(root=root), "report", "budget"],
        env=run_env(tmp_path),
        cwd=here,
        capture_output=True,
        text=True,
        timeout=300,
        check=False,
    )
    command = _hint(report)

    assert command == shlex.join(
        ["bea", "--file", shown.format(root=root), "add", "custom", "--date", "2026-01-01", "-t", "budget"]
        + ["-v", "account:Expenses:Food", "-v", "text:monthly", "-v", "amount:300.00 USD"]
    )
    written = _as_printed(command, here, tmp_path)
    assert written.returncode == 0, written.stderr
    assert books.read_text() == BOOKS + '\n2026-01-01 custom "budget" Expenses:Food "monthly" 300.00 USD\n'
    assert {path: path.read_bytes() for path in before} == before


@pytest.mark.parametrize("bea_command", [frontend_bea_command, engine_bea_command], ids=["frontend", "engine"])
@pytest.mark.parametrize(
    ("ledger", "files", "bea_file", "expected"),
    [
        ("main.bean", ["main.bean"], None, "bea"),
        ("main.beancount", ["main.beancount"], None, "bea"),
        # BEA_FILE overrides cwd discovery, so the command names the ledger outright.
        ("main.bean", ["main.bean"], "main.bean", "bea --file main.bean"),
        # Discovery stops at main.bean, even when it is another ledger.
        ("main.beancount", ["main.bean", "main.beancount"], None, "bea --file main.beancount"),
        ("my books/main.bean", ["main.bean", "my books/main.bean"], None, "bea --file 'my books/main.bean'"),
        # A control byte in the path is rebuilt by `printf` from its octal escape on both sides (w5/887).
        (
            "my\x01books/main.bean",
            ["main.bean", "my\x01books/main.bean"],
            None,
            "bea --file \"$(printf 'my\\001books/main.bean')\"",
        ),
        ("../elsewhere/main.bean", [], None, "bea --file {root}/elsewhere/main.bean"),
    ],
)
def test_the_frontend_bea_command_agrees_with_the_engines(
    bea_command: Callable[[Path], str],
    ledger: str,
    files: list[str],
    bea_file: str | None,
    expected: str,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    root = tmp_path.resolve()
    here = root / "here"
    for name in [*files, "../elsewhere/main.bean"]:
        (here / name).parent.mkdir(parents=True, exist_ok=True)
        (here / name).write_text(LEDGER)
    monkeypatch.chdir(here)
    if bea_file is None:
        monkeypatch.delenv("BEA_FILE", raising=False)
    else:
        monkeypatch.setenv("BEA_FILE", bea_file)

    assert bea_command(Path(os.path.abspath(here / ledger))) == expected.format(root=root)


OPEN_FIRST = "No budgets, and no expense account is open yet. Open one, then declare a budget on it:"
PLACEHOLDER = "Replace CURRENCY with the currency you spend in: this ledger names none yet."
SALARY = (
    "2026-01-01 open Assets:Bank EUR\n2026-01-01 open Income:Salary EUR\n"
    '2026-01-05 * "Employer" "Salary"\n  Assets:Bank  2000.00 EUR\n  Income:Salary\n'
)


def _steps(report: subprocess.CompletedProcess[str]) -> list[str]:
    """Every command the empty report suggests, in the order it prints them."""
    assert report.returncode == 0, report.stderr
    lines = report.stdout.splitlines()
    (at,) = [index for index, line in enumerate(lines) if line.startswith("No budgets")]
    if lines[at].startswith("No budgets. Declare one with: "):
        return [lines[at].removeprefix("No budgets. Declare one with: ")]
    assert lines[at] == OPEN_FIRST, lines[at]
    return [line.removeprefix("  ") for line in lines[at + 1 : at + 3]]


def _follow(steps: list[str], cwd: Path, tmp_path: Path) -> None:
    for step in steps:
        written = _as_printed(step, cwd, tmp_path)
        assert written.returncode == 0, (step, written.stderr)
        assert "warning" not in written.stderr.lower(), (step, written.stderr)


@pytest.mark.parametrize(
    ("text", "account", "currency", "day"),
    [
        # The note's repro: income recorded, nothing under Expenses opened yet.
        ('option "operating_currency" "EUR"\n' + SALARY, "Expenses:Food", "EUR", "2026-01-01"),
        (
            'option "name_expenses" "Aufwand"\noption "operating_currency" "EUR"\n' + SALARY,
            "Aufwand:Food",
            "EUR",
            "2026-01-01",
        ),
        # No operating currency: the one the ledger already names, not an invented USD.
        (SALARY.replace("EUR", "GBP"), "Expenses:Food", "GBP", "2026-01-01"),
        # Nothing names a currency at all: a placeholder the report calls one.
        ("", "Expenses:Food", None, None),
        # Every expense account closed by the hint's date counts as none open (w1/467).
        (
            'option "operating_currency" "EUR"\n' + SALARY + "2025-01-01 open Expenses:Dining EUR\n"
            "2025-06-30 close Expenses:Dining\n",
            "Expenses:Food",
            "EUR",
            "2026-01-01",
        ),
        # A closed Expenses:Food cannot open again: an account opens once.
        (
            'option "operating_currency" "EUR"\n' + SALARY + "2025-01-01 open Expenses:Food EUR\n"
            "2025-06-30 close Expenses:Food\n",
            "Expenses:Groceries",
            "EUR",
            "2026-01-01",
        ),
    ],
    ids=["only-income", "renamed-expenses-root", "no-operating-currency", "empty-file", "closed", "closed-food"],
)
def test_with_no_expense_account_open_the_hint_opens_one_first(
    tmp_path: Path, text: str, account: str, currency: str | None, day: str | None
) -> None:
    """The hint named an unopened `Expenses:Food`, which `bea add custom` refused with exit 2 (w1/466)."""
    ledger = tmp_path / "main.bean"
    ledger.write_text(text)
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    # With no dated activity, the report's period, and so the hint's date, is this month.
    day = day or date.today().replace(day=1).isoformat()
    prefix = f"bea --file {ledger.resolve()}"

    report = _as_printed("bea --file ../main.bean report budget", elsewhere, tmp_path)
    steps = _steps(report)

    shown = currency or "CURRENCY"
    assert steps == [
        f"{prefix} add open --date {day} --account {account}" + (f" --currency {currency}" if currency else ""),
        f"{prefix} add custom --date {day} -t budget -v account:{account} -v text:monthly -v 'amount:300.00 {shown}'",
    ]
    assert (PLACEHOLDER in report.stdout.splitlines()) is (currency is None)
    as_json = _as_printed("bea --json --file ../main.bean report budget", elsewhere, tmp_path)
    example = {"date": day, "account": account, "currency": currency}
    assert json.loads(as_json.stdout)["data"]["budget_example"] == example | {"open": example}

    # Each command as printed, in order; a placeholder replaced as the report says.
    _follow([step.replace("CURRENCY", "JPY") for step in steps], elsewhere, tmp_path)

    # The whole month, so the row reads the declared amount rather than a one-day share.
    again = _as_printed(f"bea --file ../main.bean report budget -t {day[:7]}", elsewhere, tmp_path)
    assert "No budgets" not in again.stdout
    budgeted = [line.split() for line in again.stdout.splitlines() if line.startswith(account + " ")]
    assert budgeted and budgeted[0][1:3] == ["300.00", currency or "JPY"], again.stdout


def test_a_blank_preset_ledgers_hint_opens_an_expense_account_first(tmp_path: Path) -> None:
    """`init --preset blank@1` opens nothing, so its first budget needs an open too (w1/466, after w1/450)."""
    created = bea(["--no-input", "init", "books", "--preset", "blank@1", "--currency", "EUR"], tmp_path)
    assert created.returncode == 0, created.stderr
    books = tmp_path / "books"
    day = date.today().replace(day=1).isoformat()

    # From the ledger's own folder, where cwd discovery finds it: bare `bea`.
    steps = _steps(_as_printed("bea report budget", books, tmp_path))

    assert steps == [
        f"bea add open --date {day} --account Expenses:Food --currency EUR",
        f"bea add custom --date {day} -t budget -v account:Expenses:Food -v text:monthly -v 'amount:300.00 EUR'",
    ]
    _follow(steps, books, tmp_path)
    again = _as_printed(f"bea report budget -t {day[:7]}", books, tmp_path)
    assert "No budgets" not in again.stdout
    assert ["Expenses:Food", "300.00", "EUR"] in [line.split()[:3] for line in again.stdout.splitlines()]


CLOSED_RENT = LEDGER + "2026-03-31 close Expenses:Rent\n"
RENT_CLOSE = CLOSED_RENT.count("\n")


@pytest.mark.parametrize("day", ["2026-04-01", "2026-03-31"])
def test_a_budget_dated_on_or_after_its_accounts_close_is_refused(tmp_path: Path, day: str) -> None:
    """Beancount refuses every posting after a close, so the budget read 0 actual forever (w1/467)."""
    ledger = write_ledger(tmp_path, CLOSED_RENT)
    before = ledger.read_bytes()

    refused = _add(ledger, ["account:Expenses:Rent", "text:monthly", "amount:1500.00 USD"], day=day)

    assert refused.returncode == 2, refused.stdout + refused.stderr
    message = json.loads(refused.stderr)["error"]["message"]
    assert message.startswith(
        f"Budget account Expenses:Rent is closed on 2026-03-31 at {ledger}:{RENT_CLOSE}, on or before the "
        f"budget's date {day}, so bea report budget would match no spending to it"
    )
    assert f"Budget an account still open on {day} (nearest open: Expenses:Food, Expenses:Home:Rent)" in message
    assert "--allow-errors" in message
    assert ledger.read_bytes() == before


def test_a_budget_dated_before_its_accounts_close_is_written(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, CLOSED_RENT)

    written = _add(ledger, ["account:Expenses:Rent", "text:monthly", "amount:1500.00 USD"], day="2026-03-01")

    assert written.returncode == 0, written.stderr
    assert json.loads(written.stdout)["data"]["warnings"] == []


def test_allow_errors_records_the_closed_accounts_budget_with_a_warning(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, CLOSED_RENT)

    written = _add(
        ledger, ["account:Expenses:Rent", "text:monthly", "amount:1500.00 USD"], "--allow-errors", day="2026-04-01"
    )

    assert written.returncode == 0, written.stderr
    data = json.loads(written.stdout)["data"]
    assert data["written"] == 1
    (warning,) = data["warnings"]
    assert warning.startswith("Budget account Expenses:Rent is closed on 2026-03-31")
    assert ledger.read_text() == CLOSED_RENT + '\n2026-04-01 custom "budget" Expenses:Rent "monthly" 1500.00 USD\n'


def test_a_parent_is_budgetable_while_any_account_under_it_is_open(tmp_path: Path) -> None:
    text = LEDGER + "2026-01-01 open Expenses:Home:Power USD\n2026-03-31 close Expenses:Home:Rent\n"
    ledger = write_ledger(tmp_path, text)

    written = _add(ledger, ["account:Expenses:Home", "text:monthly", "amount:300.00 USD"], day="2026-04-01")

    assert written.returncode == 0, written.stderr
    assert json.loads(written.stdout)["data"]["warnings"] == []
    ledger.write_text(text + "2026-03-31 close Expenses:Home:Power\n")
    before = ledger.read_bytes()

    refused = _add(ledger, ["account:Expenses:Home", "text:monthly", "amount:310.00 USD"], day="2026-05-01")

    assert refused.returncode == 2, refused.stdout + refused.stderr
    message = json.loads(refused.stderr)["error"]["message"]
    lines = text.count("\n")
    assert message.startswith(
        "Every account opened at or under Expenses:Home is closed on or before the budget's date 2026-05-01 "
        f"(Expenses:Home:Power on 2026-03-31 at {ledger}:{lines + 1}; "
        f"Expenses:Home:Rent on 2026-03-31 at {ledger}:{lines}), so bea report budget would match no spending"
    )
    assert ledger.read_bytes() == before


# Closed once, closed later, opened twice, reopened, reopened and closed again, and reopened on the day of its close.
REOPENED = (
    LEDGER
    + "".join(
        f"2026-01-01 open Expenses:{name}\n" for name in ("Again", "Closing", "Coffee", "Once", "SameDay", "Twice")
    )
    + "".join(f"2026-06-30 close Expenses:{name}\n" for name in ("Again", "Coffee", "Once", "SameDay"))
    + "2026-06-30 open Expenses:SameDay\n"
    + "".join(f"2026-09-01 open Expenses:{name}\n" for name in ("Again", "Coffee", "Twice"))
    + "2026-10-31 close Expenses:Again\n2027-03-31 close Expenses:Closing\n"
)


@pytest.mark.parametrize(
    ("day", "refused"),
    [
        ("2026-06-29", {}),
        # Coffee and Again open again in September, where the budget matches.
        ("2026-07-15", {"Once": "2026-06-30", "SameDay": "2026-06-30"}),
        ("2026-10-15", {"Once": "2026-06-30", "SameDay": "2026-06-30"}),
        ("2026-12-01", {"Again": "2026-10-31", "Once": "2026-06-30", "SameDay": "2026-06-30"}),
        (
            "2027-04-01",
            {"Again": "2026-10-31", "Closing": "2027-03-31", "Once": "2026-06-30", "SameDay": "2026-06-30"},
        ),
    ],
)
def test_a_budget_on_an_account_opened_again_goes_by_its_last_open(day: str, refused: dict[str, str]) -> None:
    """The close before the later `open` refused every budget after it (w23-routine/542)."""
    entries, _, _ = load_string(REOPENED)
    opens = [entry for entry in entries if isinstance(entry, Open)]
    closes = [entry for entry in entries if isinstance(entry, Close)]

    live = {entry.account for entry in budget_live_opens(opens, closes, date.fromisoformat(day))}
    ended = {name: str(entry.date) for name, entry in budget_closes(opens, closes).items() if str(entry.date) <= day}

    assert {entry.account for entry in opens} - live == ended.keys()
    assert ended == {f"Expenses:{name}": closed for name, closed in refused.items()}


def test_a_budget_on_an_account_opened_again_is_written_and_reported(tmp_path: Path) -> None:
    ledger = write_ledger(tmp_path, REOPENED)
    coffee = ["account:Expenses:Coffee", "text:monthly", "amount:40.00 USD"]

    # Beancount reports the second open, and nothing is written to a ledger with an error unless asked.
    gated = _add(ledger, coffee, day="2026-10-01")
    assert gated.returncode == 1, gated.stdout + gated.stderr
    assert "The ledger already has" in json.loads(gated.stderr)["error"]["message"]
    written = _add(ledger, coffee, "--allow-errors", day="2026-10-01")

    assert written.returncode == 0, written.stderr
    assert not [line for line in json.loads(written.stdout)["data"]["warnings"] if "Budget account" in line]
    report = bea(["--json", "-f", str(ledger), "report", "budget", "-t", "2026-11", "--allow-errors"], tmp_path)
    (period,) = json.loads(report.stdout)["data"]["periods"]
    assert [(row["account"], row["budget"]) for row in period["rows"]] == [("Expenses:Coffee", "40.00")]

    before = ledger.read_bytes()
    closed_again = _add(ledger, ["account:Expenses:Again", "text:monthly", "amount:40.00 USD"], day="2026-12-01")

    assert closed_again.returncode == 2, closed_again.stdout + closed_again.stderr
    line = REOPENED.splitlines().index("2026-10-31 close Expenses:Again") + 1
    assert json.loads(closed_again.stderr)["error"]["message"].startswith(
        f"Budget account Expenses:Again is closed on 2026-10-31 at {ledger}:{line}, on or before the "
    )
    assert ledger.read_bytes() == before


def test_a_closed_account_widens_no_budget_currency(tmp_path: Path) -> None:
    """Only the EUR account under Expenses:Home is closed, so a EUR budget there matches nothing (w1/443, w1/467)."""
    ledger = write_ledger(
        tmp_path, LEDGER + "2026-01-01 open Expenses:Home:Abroad EUR\n2026-03-31 close Expenses:Home:Abroad\n"
    )

    refused = _add(ledger, ["account:Expenses:Home", "text:monthly", "amount:300.00 EUR"], day="2026-04-01")

    assert refused.returncode == 2, refused.stdout + refused.stderr
    message = json.loads(refused.stderr)["error"]["message"]
    assert "allows other currencies only (Expenses:Home:Rent at " in message
    assert "Abroad" not in message


REPRO = """\
option "operating_currency" "USD"
2025-01-01 open Assets:Cash USD
2025-01-01 open Income:Salary USD
2025-01-01 open Expenses:Dining USD
2025-01-01 open Expenses:Groceries USD
2025-06-30 close Expenses:Dining
2026-01-15 * "pay"
  Assets:Cash  3000.00 USD
  Income:Salary
"""


@pytest.mark.parametrize(
    "text",
    [
        REPRO,
        # Spending on the close's own day is still a row, yet a budget from then matches nothing more.
        REPRO.replace("2025-06-30 close", "2026-01-01 close")
        + '2026-01-01 * "dinner"\n  Expenses:Dining  40.00 USD\n  Assets:Cash\n',
    ],
    ids=["closed-before", "spent-then-closed"],
)
def test_the_empty_reports_hint_skips_an_expense_account_closed_by_its_date(tmp_path: Path, text: str) -> None:
    """The hint named the closed Expenses:Dining beside an open Expenses:Groceries (w1/467)."""
    ledger = write_ledger(tmp_path, text)

    command = _hint(bea(["-f", str(ledger), "report", "budget"], tmp_path))

    assert command == (
        "bea add custom --date 2026-01-01 -t budget -v account:Expenses:Groceries -v text:monthly "
        "-v 'amount:300.00 USD'"
    )
    as_json = json.loads(bea(["--json", "-f", str(ledger), "report", "budget"], tmp_path).stdout)["data"]
    assert as_json["budget_example"] == {
        "date": "2026-01-01",
        "account": "Expenses:Groceries",
        "currency": "USD",
        "open": None,
    }
    written = _as_printed(command, tmp_path, tmp_path)
    assert written.returncode == 0, written.stderr
    assert "warning" not in written.stderr.lower()
    again = bea(["-f", str(ledger), "report", "budget", "-t", "2026-01"], tmp_path)
    assert ["Expenses:Groceries", "300.00 USD", "0.00 USD", "-300.00 USD"] in _cells(again.stdout)


INCOME = LEDGER + "2026-01-01 open Income:Salary USD\n"


def _budget_line(account: str, amount: str) -> str:
    return f'\n2026-01-01 custom "budget" {account} "monthly" {amount}\n'


@pytest.mark.parametrize("typed", ["5000.00", "-5000.00", "+5000.00"])
def test_an_income_target_is_stored_negative_as_the_budget_page_stores_it(tmp_path: Path, typed: str) -> None:
    """`5000.00 USD` on Income:Salary was written as typed, a cap the Budget page read backwards (w1/454)."""
    ledger = write_ledger(tmp_path, INCOME)

    written = _add(ledger, ["account:Income:Salary", "text:monthly", f"amount:{typed} USD"])

    assert written.returncode == 0, written.stderr
    data = json.loads(written.stdout)["data"]
    # Bare, not `(-5000.00) USD`: the hosted ledger's parser reads only this as an amount.
    assert ledger.read_text() == INCOME + _budget_line("Income:Salary", "-5000.00 USD")
    assert data["directive"]["values"][2] == {"kind": "amount", "number": "-5000.00", "currency": "USD"}
    if typed.startswith("-"):
        assert data["warnings"] == []
    else:
        assert data["warnings"] == [
            "The Income:Salary budget is stored as -5000.00 USD, not 5000.00 USD: an income target is stored "
            "negative, as the Budget page and the app store it, and bea report budget reads it as 5000.00 USD "
            "to earn."
        ]
    report = _report(ledger)
    assert report.returncode == 0, report.stderr
    salary = next(line for line in report.stdout.splitlines() if line.startswith("Income:Salary"))
    assert salary.split() == ["Income:Salary", "5,000.00", "USD", "0.00", "USD", "-5,000.00", "USD"]


@pytest.mark.parametrize("typed", ["5000.00", "-5000.00"])
def test_a_stored_income_target_repeated_in_either_spelling_is_already_recorded(tmp_path: Path, typed: str) -> None:
    ledger = write_ledger(tmp_path, INCOME + _budget_line("Income:Salary", "-5000.00 USD"))
    before = ledger.read_bytes()

    repeat = _add(ledger, ["account:Income:Salary", "text:monthly", f"amount:{typed} USD"])

    assert repeat.returncode == 0, repeat.stderr
    data = json.loads(repeat.stdout)["data"]
    assert (data["written"], data["duplicate"]) == (0, True)
    assert data["source"]["lineno"] == INCOME.count("\n") + 2
    assert len(data["warnings"]) == (0 if typed.startswith("-") else 1)
    assert ledger.read_bytes() == before
    human = bea(
        ["-f", str(ledger), "add", "custom", "--date", "2026-01-01", "-t", "budget"]
        + ["-v", "account:Income:Salary", "-v", "text:monthly", "-v", f"amount:{typed} USD"],
        tmp_path,
    )
    assert human.returncode == 0, human.stderr
    assert "already recorded" in human.stdout + human.stderr
    assert ledger.read_bytes() == before


def test_a_target_under_a_renamed_income_root_is_stored_negative(tmp_path: Path) -> None:
    text = 'option "name_income" "Revenue"\n' + LEDGER + "2026-01-01 open Revenue:Sales USD\n"
    ledger = write_ledger(tmp_path, text)

    written = _add(ledger, ["account:Revenue:Sales", "text:monthly", "amount:800.00 USD"])

    assert written.returncode == 0, written.stderr
    assert ledger.read_text() == text + _budget_line("Revenue:Sales", "-800.00 USD")


def test_a_negative_expense_budget_is_stored_positive_with_a_warning(tmp_path: Path) -> None:
    """`-200.00 USD` on Expenses:Food was written as `(-200.00) USD`, which the web and the app read as income."""
    ledger = write_ledger(tmp_path, LEDGER)

    written = _add(ledger, ["account:Expenses:Food", "text:monthly", "amount:-200.00 USD"])

    assert written.returncode == 0, written.stderr
    assert ledger.read_text() == LEDGER + _budget_line("Expenses:Food", "200.00 USD")
    (warning,) = json.loads(written.stdout)["data"]["warnings"]
    assert warning.startswith("The Expenses:Food budget is stored as 200.00 USD, not -200.00 USD: a budget outside ")
    assert "Income is a spending cap" in warning
    again = _add(ledger, ["account:Expenses:Food", "text:monthly", "amount:200.00 USD"])
    assert again.returncode == 0, again.stderr
    assert json.loads(again.stdout)["data"]["duplicate"] is True


@pytest.mark.parametrize("account", ["Income:Salary", "Expenses:Food"])
def test_a_zero_budget_stays_unsigned_without_a_warning(tmp_path: Path, account: str) -> None:
    ledger = write_ledger(tmp_path, INCOME)

    written = _add(ledger, [f"account:{account}", "text:monthly", "amount:-0.00 USD"])

    assert written.returncode == 0, written.stderr
    assert json.loads(written.stdout)["data"]["warnings"] == []
    assert ledger.read_text() == INCOME + _budget_line(account, "0.00 USD")


def test_a_negative_custom_value_is_parenthesized_only_after_a_number(tmp_path: Path) -> None:
    """Only a number can be subtracted from; a bare `-3 USD` elsewhere is what the hosted parser reads."""
    ledger = write_ledger(tmp_path, LEDGER)

    written = bea(
        ["-f", str(ledger), "add", "custom", "--date", "2026-01-01", "-t", "goal"]
        + ["-v", "number:-1", "-v", "number:5", "-v", "number:-2", "-v", "amount:-2.50 USD"]
        + ["-v", "amount:-3 USD", "-v", "number:-4", "-v", "text:x", "-v", "number:-6"],
        tmp_path,
    )

    assert written.returncode == 0, written.stderr
    assert ledger.read_text().endswith('\n2026-01-01 custom "goal" -1 5 (-2) (-2.50) USD -3 USD -4 "x" -6\n')
    listed = bea(["--json", "-f", str(ledger), "list", "custom"], tmp_path)
    assert listed.returncode == 0, listed.stderr
    (entry,) = json.loads(listed.stdout)["data"]
    assert [value.get("value", value.get("number")) for value in entry["values"]] == [
        "-1",
        "5",
        "-2",
        "-2.50",
        "-3",
        "-4",
        "x",
        "-6",
    ]
