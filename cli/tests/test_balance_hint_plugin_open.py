"""A first assertion on an account a plugin opens gets the opening adjustment, never "move that open" (w1/717).

`auto_accounts` opens an account on the day something first names it. For the
first `add balance` of an account that is the assertion itself, so the refusal
cited an open at `<auto_accounts>:2`, a line in no file, and offered a later
--date, which took the open along. The command that works was not printed.
"""

from __future__ import annotations

import json
import re
import shlex
import sys
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from bea_engine import importing, protocol
from bea_engine.ledger import appending
from cli.main import app

runner = CliRunner()

USD = 'option "operating_currency" "USD"\n'
AUTO = USD + 'plugin "beancount.plugins.auto_accounts"\n'
BANK = '2026-01-02 * "Opening"\n  Assets:Bank  1000.00 USD\n  Equity:Opening\n'
BANK_OPENS = "2026-01-01 open Assets:Bank\n2026-01-01 open Equity:Opening\n"
FAILED = "Balance failed for '{}': expected 50.00 USD != accumulated 0 USD (50.00 too little)"
PROPOSED = "Proposed append (not written): " + FAILED
TOO_LATE = (
    "Review the assertion date: Liabilities:Card opens 2026-02-05 at {}, not before this {} assertion. "
    "Move that open earlier, or use a later --date. Balance assertions run at the start of the day."
)
#: Opens what nothing opens: on its first use, at that entry's own line, or on a fixed day.
OPENER = """import datetime
from beancount.core import data

__plugins__ = ["run"]


def run(entries, options, config):
    opened = {entry.account for entry in entries if isinstance(entry, data.Open)}
    new = []
    for entry in entries:
        if (account := getattr(entry, "account", None)) and account not in opened:
            opened.add(account)
            meta = dict(entry.meta) if config == "line" else data.new_metadata("<opener>", 3)
            date = datetime.date(2026, 6, 1) if config == "june" else entry.date
            new.append(data.Open(meta, date, account, None, None))
    return sorted([*new, *entries], key=data.entry_sortkey), []
"""
#: Returns the CSV's `date,account,amount` rows as balances.
IMPORTER = """import csv, datetime
from decimal import Decimal
from beancount.core.amount import Amount
from beancount.core.data import Balance, new_metadata


class Statement:
    name = "statement"

    def identify(self, filepath):
        return filepath.endswith(".csv")

    def account(self, filepath):
        return "Liabilities:Card"

    def extract(self, filepath, existing):
        with open(filepath, newline="") as stream:
            return [
                Balance(
                    new_metadata(filepath, line), datetime.date.fromisoformat(date), account,
                    Amount(Decimal(amount), "USD"), None, None,
                )
                for line, (date, account, amount) in enumerate(csv.reader(stream), start=1)
            ]


CONFIG = [Statement()]
"""


@pytest.fixture(autouse=True)
def _own_plugin() -> Iterator[None]:
    yield
    sys.modules.pop("opener", None)


def _books(tmp_path: Path, text: str, **others: str) -> Path:
    for name, content in others.items():
        (tmp_path / f"{name}.bean").write_text(content)
    ledger = tmp_path / "main.bean"
    ledger.write_text(text)
    return ledger


def _command(account: str, amount: str, date: str = "2026-02-05") -> list[str]:
    return ["add", "balance", "--date", date, "--account", account, "--amount", amount]


def _refused(ledger: Path, command: list[str]) -> list[str]:
    """The details of a write that must be refused, the same in text and under `--json`, with nothing written."""
    before = {path: path.read_bytes() for path in ledger.parent.glob("*.bean")}
    answered = runner.invoke(app, ["--json", "--no-input", "--file", str(ledger), *command])
    said = runner.invoke(app, ["--no-input", "--file", str(ledger), *command])
    assert answered.exit_code == said.exit_code == 1, (answered.output, said.output)
    assert {path: path.read_bytes() for path in ledger.parent.glob("*.bean")} == before
    details: list[str] = json.loads(answered.stderr)["error"]["details"]
    text = " ".join(said.stderr.split())
    assert all(" ".join(line.split()) in text for line in details), (text, details)
    assert not re.search(r"<[\w.]+>", text), text
    return [line.replace(f"{ledger.parent}/", "") for line in details]


def _follow(ledger: Path, details: list[str], source: str) -> dict[str, Any]:
    """Run the first command the details print, then `check`; the totals of `report overview`."""
    printed = re.search(r"bea --file .*? --pad-from \S+(?: --into \S+)?", " ".join(details))
    assert printed is not None, details
    command = printed[0].replace("SOURCE_ACCOUNT", source).replace("--file main.bean", f"--file {ledger}")
    written = runner.invoke(app, ["--no-input", *shlex.split(command)[1:]])
    assert written.exit_code == 0, (command, written.output)
    checked = runner.invoke(app, ["--no-input", "--file", str(ledger), "check"])
    assert checked.exit_code == 0, checked.output
    overview = runner.invoke(app, ["--json", "--no-input", "--file", str(ledger), "report", "overview"])
    totals: dict[str, Any] = json.loads(overview.stdout)["data"]["totals"]
    return totals


@pytest.mark.parametrize(
    ("account", "amount", "date", "body", "section", "total", "net_worth"),
    [
        ("Liabilities:Card", "50.00 USD", "2026-02-05", BANK, "liabilities", "-50.00", "950.00"),
        ("Liabilities:Card", "50.00 USD", "2026-03-05", BANK, "liabilities", "-50.00", "950.00"),
        ("Liabilities:Card", "-50.00 USD", "2026-02-05", BANK, "liabilities", "-50.00", "950.00"),
        ("Assets:Savings", "70.00 USD", "2026-02-05", BANK, "assets", "1070.00", "1070.00"),
        ("Income:Gift", "50.00 USD", "2026-02-05", BANK, "income", "-50.00", "1000.00"),
        ("Assets:Savings", "70.00 USD", "2026-02-05", "", "assets", "70.00", "70.00"),
    ],
    ids=["liability", "a-later-date", "signed", "asset", "income", "first-entry-of-the-books"],
)
def test_the_first_assertion_is_answered_as_with_the_account_opened_by_hand(
    tmp_path: Path, account: str, amount: str, date: str, body: str, section: str, total: str, net_worth: str
) -> None:
    ledger = _books(tmp_path, USD + BANK_OPENS + f"2026-01-01 open {account}\n" + body)
    by_hand = _refused(ledger, _command(account, amount, date))
    ledger.write_text(AUTO + body)
    details = _refused(ledger, _command(account, amount, date))

    assert details == by_hand
    # A positive amount owed is told its sign first, and that command is the first one printed.
    owed = f"balances are negative in Beancount, so an amount owed of {amount} is asserted as -{amount}"
    assert any(owed in line for line in details) is (section in ("liabilities", "income") and amount[0] != "-")
    totals = _follow(ledger, details, "Equity:Opening")
    assert (totals[section]["USD"], totals["net_worth"]["USD"]) == (total, net_worth)


def test_renamed_roots_and_an_included_file(tmp_path: Path) -> None:
    roots = 'option "name_liabilities" "Debts"\noption "name_equity" "Capital"\n'
    body = (AUTO + roots + 'include "card.bean"\n' + BANK).replace("Equity:Opening", "Capital:OpeningBalances")
    ledger = _books(tmp_path, body, card=roots)

    details = _refused(ledger, [*_command("Debts:Card", "50.00 USD"), "--into", "card.bean"])

    assert "Debts balances are negative in Beancount" in details[3]
    assert details[3].endswith("--amount '-50.00 USD' --pad-from Capital:OpeningBalances --into card.bean")
    totals = _follow(ledger, details, "")
    assert totals["liabilities"] == {"USD": "-50.00"}
    assert ledger.read_text() == body and "pad Debts:Card" in (tmp_path / "card.bean").read_text()


def test_each_currency_can_be_opened_in_turn(tmp_path: Path) -> None:
    ledger = _books(tmp_path, AUTO + "2026-01-01 price EUR 2 USD\n" + BANK)
    details = _refused(ledger, _command("Liabilities:Card", "50.00 EUR"))
    assert _follow(ledger, details, "Equity:Opening")["liabilities"] == {"USD": "-100.00"}

    # The pad now opens the account, and the second currency is told of that pad, a line of the file.
    details = _refused(ledger, _command("Liabilities:Card", "20.00 USD"))
    assert details == [
        "Record the missing transaction or fix the amount; pass --pad-from Equity:Opening to pad explicitly, "
        "or --force to record the padded assertion."
    ]
    second = [*_command("Liabilities:Card", "-20.00 USD"), "--pad-from", "Equity:Opening"]
    assert runner.invoke(app, ["--no-input", "--file", str(ledger), *second]).exit_code == 0
    assert runner.invoke(app, ["--no-input", "--file", str(ledger), "check"]).exit_code == 0


@pytest.mark.parametrize("plugin", [True, False])
@pytest.mark.parametrize("place", ["main.bean", "accounts.bean"])
def test_a_written_open_that_is_too_late_is_still_the_line_to_move(tmp_path: Path, plugin: bool, place: str) -> None:
    late = "; accounts\n" * 40 + "2026-02-05 open Liabilities:Card\n"
    head = AUTO if plugin else USD + BANK_OPENS
    if place == "main.bean":
        ledger = _books(tmp_path, head + late + BANK)
        line = f"main.bean:{len(head.splitlines()) + 41}"
    else:
        ledger = _books(tmp_path, head + 'include "accounts.bean"\n' + BANK, accounts=late)
        line = "accounts.bean:41"
    failed = PROPOSED.format("Liabilities:Card")

    same_day = _refused(ledger, _command("Liabilities:Card", "50.00 USD"))
    before = _refused(ledger, _command("Liabilities:Card", "50.00 USD", "2026-01-20"))

    assert same_day == [failed, TOO_LATE.format(line, "2026-02-05")]
    assert before == [
        failed,
        TOO_LATE.format(line, "2026-01-20"),
        "Proposed append (not written): Invalid reference to inactive account 'Liabilities:Card' Account opened "
        f"2026-02-05 at {line}. Correct the balance date or edit that directive; for new books use "
        "bea init --date YYYY-MM-DD.",
    ]


def test_an_account_the_plugin_opened_earlier_keeps_its_answer(tmp_path: Path) -> None:
    shop = '2026-01-10 * "Shop"\n  Expenses:Food  5.00 USD\n  Liabilities:Card\n'
    ledger = _books(tmp_path, AUTO + BANK + shop)

    details = _refused(ledger, _command("Liabilities:Card", "50.00 USD"))

    assert details == [
        "Proposed append (not written): Balance failed for 'Liabilities:Card': expected 50.00 USD != accumulated "
        "-5.00 USD (55.00 too little)",
        "Liabilities balances are negative in Beancount, so an amount owed of 50.00 USD is asserted as -50.00 USD.",
        "Balance assertions run at the start of the day, before that day's transactions. For a statement closing "
        "balance, use the following day's date. Review missing or duplicate transactions and record known fees as "
        "transactions before adjusting.",
    ]


@pytest.mark.parametrize("stamp", ["first-use", "line"])
def test_the_users_own_plugin_can_open_accounts_the_same_way(tmp_path: Path, stamp: str) -> None:
    """One that stamps its open with the entry's own line cited the proposed assertion as the open to move."""
    (tmp_path / "opener.py").write_text(OPENER)
    plugin = f'option "insert_pythonpath" "TRUE"\nplugin "opener" "{stamp}"\n'
    ledger = _books(tmp_path, USD + plugin + BANK_OPENS + BANK)

    details = _refused(ledger, _command("Liabilities:Card", "50.00 USD"))

    assert _follow(ledger, details, "Equity:Opening")["liabilities"] == {"USD": "-50.00"}


def test_an_open_a_plugin_dates_later_is_the_plugins_to_change(tmp_path: Path) -> None:
    (tmp_path / "opener.py").write_text(OPENER)
    plugin = 'option "insert_pythonpath" "TRUE"\nplugin "opener" "june"\n'
    ledger = _books(tmp_path, USD + plugin + BANK_OPENS + BANK)

    details = _refused(ledger, _command("Liabilities:Card", "50.00 USD"))

    assert details[1] == (
        "Review the assertion date: Liabilities:Card opens 2026-06-01 by plugin opener, not by a line in the ledger, "
        "and not before this 2026-02-05 assertion. Change the ledger lines that plugin reads, or use a later --date. "
        "Balance assertions run at the start of the day."
    )
    # Unlike a plugin that opens an account on its first use, a later --date does get past this one.
    later = _refused(ledger, _command("Liabilities:Card", "50.00 USD", "2026-06-02"))
    assert _follow(ledger, later, "Equity:Opening")["liabilities"] == {"USD": "-50.00"}


def test_an_imported_balance_and_one_bea_ask_proposes_are_told_the_same(tmp_path: Path) -> None:
    ledger = _books(tmp_path, AUTO + BANK)
    details = _refused(ledger, _command("Liabilities:Card", "50.00 USD"))
    advice = " ".join(details[1:]).replace("--file main.bean", f"--file {ledger}")

    with pytest.raises(protocol.LedgerError) as asked:
        appending.answer(ledger, "2026-02-05 balance Liabilities:Card 50.00 USD\n", dry_run=True)
    assert " ".join(asked.value.details) == f"{PROPOSED.format('Liabilities:Card')} {advice}"

    (tmp_path / "statement.csv").write_text("2026-02-05,Liabilities:Card,50.00\n")
    (tmp_path / "importers.py").write_text(IMPORTER)
    with pytest.raises(protocol.LedgerError) as refused:
        importing.answer(ledger, tmp_path / "statement.csv", config=tmp_path / "importers.py", apply=True)
    assert refused.value.details == [f"Row 1: {FAILED.format('Liabilities:Card')} {advice}"]
    assert ledger.read_text() == AUTO + BANK
    assert _follow(ledger, refused.value.details, "Equity:Opening")["liabilities"] == {"USD": "-50.00"}
