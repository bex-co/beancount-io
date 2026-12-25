"""An import whose remembered account the ledger has since renamed or closed (w1/748).

The next monthly `bea import` printed `bea add open` for the old name, and
following it booked January's rent twice, on two accounts, exit 0. With the new
name typed instead, the rules saved for the old one were dropped without a word
and every later import without flags was refused as "multiple source accounts".
"""

from __future__ import annotations

import json
import re
import shlex
import unicodedata
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from cli.engine import launch
from cli.main import app
from tests.conftest import write_ofx

runner = CliRunner()

OLD, NEW, SAVINGS = "Assets:Checking", "Assets:Chase:Checking", "Assets:Savings"
LEDGER = (
    'option "operating_currency" "USD"\n'
    f"2026-01-01 open {OLD} USD\n"
    f"2026-01-01 open {SAVINGS} USD\n"
    "2026-01-01 open Income:Salary USD\n"
    "2026-01-01 open Expenses:Rent USD\n"
    "2026-01-01 open Expenses:Misc USD\n"
    "2026-01-01 open Expenses:Uncategorized USD\n"
)
RULES = (
    '[[rule]]\nmatch = "payroll"\naccount = "Income:Salary"\n\n[[rule]]\nmatch = "rent"\naccount = "Expenses:Rent"\n'
)
HEADER = "Date,Description,Amount\n"
JANUARY = f"{HEADER}2026-01-02,ACME PAYROLL,2500.00\n2026-01-30,RENT ELM ST,-1200.00\n"
#: Starts with January's last row, as overlapping downloads do.
FEBRUARY = f"{HEADER}2026-01-30,RENT ELM ST,-1200.00\n2026-02-27,ACME PAYROLL,2500.00\n"
MARCH = f"{HEADER}2026-03-13,ACME PAYROLL,2500.00\n2026-03-30,RENT ELM ST,-1200.00\n"


class Book:
    """A ledger, its import memory, and three months of one bank's exports."""

    def __init__(self, folder: Path, config_dir: Path) -> None:
        self.folder, self.memory = folder, config_dir / "importers"
        self.ledger, self.rules = folder / "main.bean", folder / "rules.toml"
        self.ledger.write_text(LEDGER)
        self.rules.write_text(RULES)
        for name, content in (("jan", JANUARY), ("feb", FEBRUARY), ("mar", MARCH)):
            self.write(name, content)

    def write(self, name: str, content: str) -> None:
        (self.folder / f"{name}.csv").write_text(content)

    def run(self, name: str, *args: str, json_output: bool = False) -> Any:
        source = self.folder / (name if "." in name else f"{name}.csv")
        flags = ["--json"] if json_output else []
        return runner.invoke(app, [*flags, "--no-input", "--file", str(self.ledger), "import", str(source), *args])

    def ok(self, name: str, *args: str) -> dict[str, Any]:
        result = self.run(name, *args, json_output=True)
        assert result.exit_code == 0, result.output
        data: dict[str, Any] = json.loads(result.stdout)["data"]
        return data

    def refused(self, name: str, *args: str, exit_code: int = 2) -> str:
        """The refusal as a person reads it, after checking that it wrote nothing and offers no old name to open."""
        before = self.ledger.read_text()
        result = self.run(name, *args)
        assert result.exit_code == exit_code, result.output
        assert self.ledger.read_text() == before
        assert "add open" not in result.output, result.output
        return " ".join(result.stderr.split())

    def january(self, *args: str, account: str = OLD) -> None:
        self.ok("jan", "--account", account, "--rules", str(self.rules), "--apply", *args)

    def rename(self, old: str = OLD, new: str = NEW) -> None:
        """What an editor's find and replace does to the ledger."""
        self.ledger.write_text(self.ledger.read_text().replace(old, new))

    def add(self, text: str) -> None:
        self.ledger.write_text(self.ledger.read_text() + text)

    def balances(self) -> dict[str, Decimal]:
        totals: dict[str, Decimal] = {}
        for account, number in re.findall(r"^  (\S+) +(-?[\d.]+) USD", self.ledger.read_text(), re.MULTILINE):
            totals[account] = totals.get(account, Decimal(0)) + Decimal(number)
        return totals

    def record(self) -> Path:
        (found,) = self.memory.glob("csv-*.json")
        return found

    def entries(self) -> dict[str, dict[str, Any]]:
        return {entry["account"]: entry for entry in json.loads(self.record().read_text())["sources"]}

    def forget(self, account: str, *keys: str) -> None:
        """Take facts out of an entry that bea 0.5.0 did not write."""
        data = json.loads(self.record().read_text())
        for entry in data["sources"]:
            if entry["account"] == account:
                for key in keys:
                    entry.pop(key, None)
        self.record().write_text(json.dumps(data))


@pytest.fixture
def book(tmp_path: Path, bea_config_dir: Path) -> Book:
    return Book(tmp_path, bea_config_dir)


@pytest.fixture
def asked(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """The engine commands a run starts, each of which but `root` loads the ledger."""
    seen: list[str] = []
    real = launch.helper_json

    def counting(args: Any, **kwargs: Any) -> dict[str, Any]:
        seen.append(args[0])
        return real(args, **kwargs)

    monkeypatch.setattr(launch, "helper_json", counting)
    return seen


def typed(message: str) -> list[str]:
    """The `--account` a refusal prints, as a person pastes it."""
    found = re.search(r"pass (--account [^\s,.]+)", message)
    assert found is not None, message
    return shlex.split(found[1])


def test_the_import_after_a_rename_asks_for_the_new_name_and_goes_on_with_it(book: Book) -> None:
    book.january()
    book.rename()
    remembered = book.record().read_text()

    message = book.refused("feb", "--apply")

    assert f"The settings remembered from jan.csv are for {OLD}, which is not open in this ledger." in message
    assert book.refused("feb") == message, "the preview says the same"
    assert book.record().read_text() == remembered
    # Following it: February's first row is January's last, and March needs no flags.
    assert typed(message) == ["--account", NEW]
    book.ok("feb", *typed(message), "--duplicates", "skip", "--apply")
    march = book.ok("mar", "--apply")
    assert march["account"] == NEW
    assert book.balances() == {
        NEW: Decimal("5100.00"),
        "Income:Salary": Decimal("-7500.00"),
        "Expenses:Rent": Decimal("2400.00"),
    }


def test_the_new_name_takes_the_settings_over_and_says_so(book: Book) -> None:
    book.january("--default-account", "Expenses:Misc")
    before = book.entries()[OLD]
    book.rename()

    data = book.ok("feb", "--account", NEW)

    settings, taken = data["notes"][:2]
    assert settings.startswith("Using settings remembered from jan.csv for feb.csv: ")
    assert f"--account {NEW} --rules {book.rules} --default-account Expenses:Misc" in settings
    assert taken == (
        f"{OLD} is not open in this ledger, so {NEW} takes over the settings remembered for it. "
        f"To read feb.csv without them, pass --csv auto --account {NEW}."
    )
    assert data["remembered"]["account"] == NEW
    entries = book.entries()
    # w1/749 looks for entries imported under the former name.
    assert entries[NEW]["replaces"] == [OLD]
    assert entries[NEW]["rules"] == str(book.rules)
    assert entries[OLD] == before, "nothing is lost if the old name comes back"


def test_the_former_names_of_an_account_renamed_twice_are_kept(book: Book) -> None:
    book.january()
    book.rename()
    book.ok("feb", "--account", NEW, "--duplicates", "skip", "--apply")
    book.rename(NEW, "Assets:JPM:Checking")

    assert typed(book.refused("mar")) == ["--account", "Assets:JPM:Checking"]
    book.ok("mar", "--account", "Assets:JPM:Checking")

    assert book.entries()["Assets:JPM:Checking"]["replaces"] == [NEW, OLD]
    assert book.ok("mar", "--apply")["account"] == "Assets:JPM:Checking"


def test_a_fresh_start_leaves_the_old_settings_out(book: Book) -> None:
    book.january()
    book.rename()

    data = book.ok("feb", "--csv", "auto", "--account", NEW, "--duplicates", "skip", "--apply")

    assert not any("takes over" in note for note in data["notes"])
    assert "Expenses:Uncategorized" in book.balances()
    assert book.entries()[NEW]["rules"] is None
    assert book.ok("mar")["account"] == NEW, "and the next import needs no flags"


def test_one_ledger_load_is_enough_without_flags(book: Book, asked: list[str]) -> None:
    book.january()
    book.rename()
    book.ok("feb", "--account", NEW, "--duplicates", "skip", "--apply")
    asked.clear()

    book.ok("mar")

    assert asked == ["root", "import"]


def test_a_record_of_an_earlier_release_settles_itself_once(book: Book, asked: list[str]) -> None:
    """bea 0.5.0 saved the new name beside the old one, and refused every import after that."""
    book.january()
    book.rename()
    book.ok("feb", "--account", NEW, "--rules", str(book.rules), "--duplicates", "skip", "--apply")
    for account in (OLD, NEW):
        book.forget(account, "replaces", "unopened", "files", "importer")
    asked.clear()

    # January's entries carry ids made for the old name and sit on the new one.
    assert book.ok("mar")["account"] == NEW
    assert asked == ["root", "remembered-accounts", "import"]
    assert book.entries()[NEW]["replaces"] == [OLD]
    asked.clear()
    assert book.ok("mar")["account"] == NEW
    assert asked == ["root", "import"]


def test_a_record_with_nothing_to_show_the_rename_is_refused(book: Book) -> None:
    """Without those ids the other account may be another one altogether."""
    book.january()
    book.rename()
    book.ok("feb", "--account", NEW, "--duplicates", "skip", "--apply")
    book.forget(NEW, "replaces")
    book.ledger.write_text(re.sub(r' "[^"]*"\n', ' "Tidied"\n', book.ledger.read_text()))

    message = book.refused("mar", "--apply")

    assert f"matches multiple source accounts: {NEW}, {OLD} (not open in this ledger)." in message
    assert f"If {OLD} was renamed and this is its export, pass --account with its new name" in message


def test_the_other_account_of_the_header_row_is_not_taken_for_the_new_name(book: Book) -> None:
    """Checking and savings share a header row, and checking is renamed: its export must not go to savings."""
    book.january()
    book.write("sav", f"{HEADER}2026-01-31,INTEREST,1.00\n")
    book.ok("sav", "--account", SAVINGS, "--apply")
    book.rename()

    message = book.refused("feb", "--apply")

    assert f"matches multiple source accounts: {OLD} (not open in this ledger), {SAVINGS}." in message
    assert typed(message) == ["--account", NEW]
    data = book.ok("feb", *typed(message), "--duplicates", "skip", "--apply")
    assert data["remembered"]["rules"] == str(book.rules)
    # Two open accounts are left, and the old name is not one of them.
    message = book.refused("mar", "--apply")
    assert f"matches multiple source accounts: {NEW}, {SAVINGS}." in message
    assert OLD not in message


def test_a_second_account_does_not_take_over_what_a_renamed_one_left(book: Book) -> None:
    book.january()
    book.rename()
    book.write("sav", f"{HEADER}2026-02-02,PAYROLL SHARE,1.00\n")

    data = book.ok("sav", "--account", SAVINGS, "--apply")

    assert "replaces" not in book.entries()[SAVINGS]
    assert book.entries()[SAVINGS]["rules"] is None
    assert any(f"the entries imported into it are on {NEW} now, so {SAVINGS} does not" in n for n in data["notes"])
    assert typed(book.refused("feb")) == ["--account", NEW]


def test_a_third_account_does_not_take_over_what_the_new_name_has(book: Book) -> None:
    book.january()
    book.rename()
    # Nothing in the ledger says any more where January's entries came from.
    book.ledger.write_text(re.sub(r' "[^"]*"\n', ' "Tidied"\n', book.ledger.read_text()))
    book.ok("feb", "--account", NEW)

    data = book.ok("mar", "--account", SAVINGS)

    assert data["remembered"] is None
    assert not any("takes over" in note for note in data["notes"])


def test_two_open_accounts_are_still_refused(book: Book) -> None:
    for account in (OLD, SAVINGS):
        book.ok("jan", "--account", account)

    message = book.refused("feb", "--apply")

    assert f"matches multiple source accounts: {OLD}, {SAVINGS}. Pass --account ACCOUNT to select" in message


def test_the_old_name_back_in_the_ledger_is_a_second_account_again(book: Book) -> None:
    """Another branch of the ledger's repository still has the old name."""
    book.january()
    on_the_other_branch = book.ledger.read_text()
    book.rename()
    book.ok("feb", "--account", NEW)
    book.ledger.write_text(f"{on_the_other_branch}2026-01-01 open {NEW} USD\n")

    message = book.refused("feb", "--apply")
    assert f"matches multiple source accounts: {NEW}, {OLD}." in message

    assert book.ok("feb", "--account", OLD, "--apply")["duplicates"] == 1
    assert "replaces" not in book.entries()[NEW]
    assert f"{NEW}, {OLD}." in book.refused("mar")


def test_a_renamed_back_account_is_asked_for(book: Book) -> None:
    book.january()
    book.rename()
    book.ok("feb", "--account", NEW)
    book.rename(NEW, OLD)

    message = book.refused("feb")

    assert f"The settings remembered from jan.csv are for {NEW}, which is not open" in message
    assert typed(message) == ["--account", OLD]
    book.ok("feb", "--account", OLD)
    assert book.ok("mar")["account"] == OLD


def test_a_mistyped_account_reads_as_it_did(book: Book) -> None:
    book.january()
    book.rename()
    remembered = book.record().read_text()

    for account in ("Assets:Chase:Chekcing", OLD):
        result = book.run("mar", "--account", account, "--rules", str(book.rules), "--apply")
        assert result.exit_code == 4, result.output
        assert re.search(
            rf"Account '{account}' is not open\. Run: bea \S+ \S+ add open --account {account}", result.stderr
        )
        assert "renamed" not in result.stderr

    assert book.record().read_text() == remembered


def test_a_renamed_default_account_is_asked_for(book: Book) -> None:
    book.january("--default-account", "Expenses:Misc")
    book.rename("Expenses:Misc", "Expenses:Other")
    book.write("feb", f"{HEADER}2026-02-02,BOOKSHOP,-20.00\n2026-02-27,ACME PAYROLL,2500.00\n")

    message = book.refused("feb", "--apply", exit_code=4)

    assert (
        "Row 1 (blocked): Account 'Expenses:Misc' is not open. The settings remembered from jan.csv name it: "
        "if it was renamed, pass --default-account with its new name." in message
    )
    assert "Row 2" not in message
    book.ok("feb", "--default-account", "Expenses:Other", "--apply")
    assert book.balances()["Expenses:Other"] == Decimal("20.00")
    book.write("mar", f"{HEADER}2026-03-02,BOOKSHOP,-30.00\n")
    book.ok("mar", "--apply")
    assert book.balances()["Expenses:Other"] == Decimal("50.00")


def test_a_renamed_category_of_the_remembered_rules_is_named(book: Book) -> None:
    book.january()
    book.rename("Expenses:Rent", "Expenses:Housing")

    result = book.run("mar", "--apply")

    assert result.exit_code == 4, result.output
    message = " ".join(result.stderr.split())
    assert (
        f"Account 'Expenses:Rent' is not open. If it was renamed, change it in the remembered rules {book.rules}. "
        "If it is a new account, run: bea " in message
    )
    assert "add open --account Expenses:Rent --date 2026-03-30 -c USD." in message
    book.rules.write_text(RULES.replace("Expenses:Rent", "Expenses:Housing"))
    book.ok("mar", "--apply")
    assert book.balances()["Expenses:Housing"] == Decimal("2400.00")


def test_a_closed_card_gives_way_to_the_one_that_replaced_it(book: Book, asked: list[str]) -> None:
    card, successor = "Liabilities:Card", "Liabilities:Card2"
    book.add(f"2026-01-01 open {card} USD\n2026-02-05 open {successor} USD\n")
    book.january(account=card)
    # The new card is used while the old one is still open, and read with settings of its own.
    book.write("new", f"{HEADER}2026-02-06,RENT DESK,-10.00\n")
    book.ok("new", "--account", successor, "--rules", str(book.rules), "--apply")
    book.add(f"2026-02-10 close {card}\n")
    asked.clear()

    assert book.ok("mar", "--apply")["account"] == successor
    assert asked == ["root", "remembered-accounts", "import"]

    # A file with rows from before the close may be from either.
    message = book.refused("feb")
    assert f"matches multiple source accounts: {card}, {successor}." in message
    assert book.ok("feb", "--account", card)["account"] == card


def test_the_card_that_stays_does_not_stand_for_the_one_that_was_replaced(book: Book, asked: list[str]) -> None:
    """Two cards of one bank: an import for the first must not claim the second, closed, from its successor."""
    book.ok("jan", "--account", OLD, "--apply")
    book.write("sav", f"{HEADER}2026-01-31,RENT ELM ST,-1.00\n")
    book.ok("sav", "--account", SAVINGS, "--rules", str(book.rules), "--apply")
    book.add(f"2026-02-10 close {SAVINGS}\n2026-02-10 open Assets:Savings:New USD\n")

    assert book.ok("mar", "--apply")["account"] == OLD
    assert "replaces" not in book.entries()[OLD]
    asked.clear()
    assert book.ok("mar", "--duplicates", "skip")["account"] == OLD
    assert asked == ["root", "import"]

    book.write("new", f"{HEADER}2026-03-31,RENT ELM ST,-2.00\n")
    data = book.ok("new", "--account", "Assets:Savings:New")
    assert data["remembered"]["rules"] == str(book.rules)
    assert book.entries()["Assets:Savings:New"]["replaces"] == [SAVINGS]
    # Now two of them are in use.
    assert f"matches multiple source accounts: {OLD}, {SAVINGS} (closed 2026-02-10), Assets:Savings:New." in (
        book.refused("mar")
    )


def _two_accounts_renamed_at_once(book: Book) -> dict[str, str]:
    """Every account of a bank moved under the bank's name, each with rules of its own."""
    book.january()
    other = book.folder / "savings.toml"
    other.write_text(RULES)
    book.write("sav", f"{HEADER}2026-01-31,RENT ELM ST,-1.00\n")
    book.ok("sav", "--account", SAVINGS, "--rules", str(other), "--apply")
    book.rename()
    book.rename(SAVINGS, "Assets:Chase:Savings")
    return {NEW: str(book.rules), "Assets:Chase:Savings": str(other)}


def test_two_accounts_renamed_at_once_each_keep_their_own_settings(book: Book) -> None:
    rules = _two_accounts_renamed_at_once(book)
    book.write("sav", f"{HEADER}2026-02-28,RENT ELM ST,-2.00\n")

    assert f"--account {NEW}," in book.refused("feb") and "--account Assets:Chase:Savings," in book.refused("feb")
    assert book.ok("sav", "--account", "Assets:Chase:Savings")["remembered"]["rules"] == rules["Assets:Chase:Savings"]
    assert book.ok("feb", "--account", NEW)["remembered"]["rules"] == rules[NEW]

    entries = book.entries()
    assert (entries[NEW]["replaces"], entries["Assets:Chase:Savings"]["replaces"]) == ([OLD], [SAVINGS])


def test_the_one_of_two_renamed_accounts_that_the_ledger_explains_leaves_the_other(book: Book) -> None:
    rules = _two_accounts_renamed_at_once(book)
    # The savings entry was edited since, so its id no longer says where it came from; checking's still do.
    book.ledger.write_text(re.sub(r'(2026-01-31 \* )"[^"]*"', r'\1"Tidied"', book.ledger.read_text()))

    data = book.ok("feb", "--account", "Assets:Chase:Savings")

    assert data["remembered"]["rules"] == rules["Assets:Chase:Savings"]
    assert book.entries()["Assets:Chase:Savings"]["replaces"] == [SAVINGS]


def test_two_renamed_accounts_that_nothing_tells_apart_are_both_named(book: Book) -> None:
    rules = _two_accounts_renamed_at_once(book)
    book.ledger.write_text(re.sub(r' "[^"]*"\n', ' "Tidied"\n', book.ledger.read_text()))

    data = book.ok("feb", "--account", NEW)

    named = f"{OLD} (--rules {rules[NEW]}) and {SAVINGS} (--rules {rules['Assets:Chase:Savings']})"
    assert any(f"settings for {named}, which this ledger no longer opens" in note for note in data["notes"])
    assert "replaces" not in book.entries()[NEW], "neither is known to be its former name"


def test_a_card_closed_before_the_file_asks_for_its_successor(book: Book) -> None:
    card, successor = "Liabilities:Card", "Liabilities:Card2"
    book.add(f"2026-01-01 open {card} USD\n2026-02-05 open {successor} USD\n2026-02-10 close {card}\n")
    book.january(account=card)

    message = book.refused("mar", "--apply")

    assert (
        f"The settings remembered from jan.csv are for {card}, which was closed 2026-02-10, before the first row of "
        "mar.csv (2026-03-13). Pass --account with the account that replaced it" in message
    )
    data = book.ok("mar", "--account", successor, "--apply")
    assert f"{card} was closed 2026-02-10, so {successor} takes over the settings remembered for it." in (
        " ".join(data["notes"])
    )
    assert data["remembered"]["rules"] == str(book.rules)
    book.write("apr", f"{HEADER}2026-04-30,RENT ELM ST,-1200.00\n")
    assert book.ok("apr")["account"] == successor


def test_a_card_closed_inside_the_file_keeps_its_own_reasons(book: Book) -> None:
    card = "Liabilities:Card"
    book.add(f"2026-01-01 open {card} USD\n2026-02-10 close {card}\n")
    book.january(account=card)

    result = book.run("feb", "--apply")

    assert result.exit_code == 4, result.output
    assert f"Account '{card}' was closed 2026-02-10" in result.stderr
    assert "Row 1" not in result.stderr


def test_a_row_on_the_day_a_card_closes_is_still_that_cards(book: Book) -> None:
    card = "Liabilities:Card"
    book.add(f"2026-01-01 open {card} USD\n2026-03-13 close {card}\n")
    book.january(account=card)
    book.write("last", f"{HEADER}2026-03-13,RENT ELM ST,-5.00\n")

    assert book.ok("last", "--apply")["account"] == card


def test_a_file_with_no_header_row_and_keys_typed_alone(book: Book) -> None:
    bare = JANUARY.removeprefix(HEADER)
    book.write("jan", bare)
    book.write("feb", FEBRUARY.removeprefix(HEADER).replace(",", ";"))
    book.write("mar", MARCH.removeprefix(HEADER))
    positions = "header=none,date=1,narration=2,amount=3"
    book.january("--csv", positions)
    book.rename()

    assert typed(book.refused("feb")) == ["--account", NEW]
    data = book.ok("feb", "--account", NEW, "--csv", "delimiter=semicolon", "--duplicates", "skip", "--apply")

    # `--csv auto` cannot read such a file, so the way to start afresh names the positions.
    assert f"To read feb.csv without them, pass --csv {positions} --account {NEW}." in " ".join(data["notes"])
    assert data["remembered"]["rules"] == str(book.rules)
    book.ok("mar", "--apply")
    assert book.balances()[NEW] == Decimal("5100.00")


def test_the_sign_chosen_for_a_file_stays_with_it(book: Book) -> None:
    book.write("jan", JANUARY.replace("-1200", "1200").replace(",2500", ",-2500"))
    book.january("--csv", "date=Date,narration=Description,amount=Amount,sign=ledger")
    held = book.balances()
    book.rename()

    data = book.ok("jan", "--account", NEW, "--duplicates", "skip", "--apply")

    assert any(note.startswith("Re-applied sign=ledger: jan.csv") for note in data["notes"])
    assert data["written"] == 0
    assert book.balances()[NEW] == held[OLD]


def test_auto_accounts_does_not_open_the_old_name_again(book: Book) -> None:
    book.ledger.write_text('option "operating_currency" "USD"\nplugin "beancount.plugins.auto_accounts"\n')
    # Nothing opens the account yet, and the apply writes what the preview showed.
    book.ok("jan", "--account", OLD, "--rules", str(book.rules))
    assert book.ok("jan", "--apply")["written"] == 2
    book.rename()

    assert typed(book.refused("feb", "--apply")) == ["--account", NEW]
    book.ok("feb", "--account", NEW, "--duplicates", "skip", "--apply")
    assert book.ok("mar", "--apply")["account"] == NEW
    assert set(book.balances()) == {NEW, "Income:Salary", "Expenses:Rent"}


def test_a_preview_alone_does_not_make_an_account_a_former_one(book: Book) -> None:
    """With `auto_accounts`, two accounts that were only previewed may both be opened yet."""
    book.ledger.write_text('option "operating_currency" "USD"\nplugin "beancount.plugins.auto_accounts"\n')
    for account in (OLD, SAVINGS):
        book.ok("jan", "--account", account)

    assert f"matches multiple source accounts: {OLD}" in book.refused("feb", "--apply")


def test_a_ledger_that_was_not_read_whole_makes_no_account_look_renamed(book: Book) -> None:
    accounts = book.folder / "accounts.bean"
    accounts.write_text(book.ledger.read_text())
    book.ledger.write_text(f'option "operating_currency" "USD"\ninclude "accounts.bean"\n2026-01-01 open {NEW} USD\n')
    book.january()
    remembered = book.record().read_text()
    accounts.rename(book.folder / "moved.bean")

    refused = book.refused("feb", "--apply", exit_code=1)
    assert "renamed" not in refused and "takes" not in refused
    message = book.refused("feb", "--allow-errors")
    assert f"are for {OLD}, which is not open in the part of this ledger that could be read. Fix this first" in message
    assert "accounts.bean" in message and "renamed" not in message
    data = book.ok("feb", "--account", NEW, "--allow-errors")
    assert any("did not load completely, so bea cannot tell whether" in note for note in data["notes"])
    assert data["remembered"] is None

    (book.folder / "moved.bean").rename(accounts)
    entries = book.entries()
    assert entries[OLD] == json.loads(remembered)["sources"][0]
    assert "replaces" not in entries[NEW]
    assert "matches multiple source accounts" in book.refused("mar")


def test_accounts_that_an_encrypted_root_opens_are_not_called_renamed(book: Book) -> None:
    """The opens of `2026.bean` moved to `main.bean.gpg`, which includes it and which bea does not decrypt here."""
    book.ledger = book.ledger.rename(book.folder / "2026.bean")
    book.january()
    book.ledger.write_text(re.sub(r"(?m)^\S+ open .*\n", "", book.ledger.read_text()))
    (book.folder / "main.bean.gpg").write_bytes(b"\x85\x01\x0c\x03\x00\x00\xff\xfe binary ciphertext\x00")

    message = book.refused("feb", "--allow-errors", "--apply")

    assert f"are for {OLD}, which is not open in this ledger. main.bean.gpg beside 2026.bean is encrypted" in message
    assert "renamed" not in message
    data = book.ok("feb", "--account", NEW, "--allow-errors")
    assert not any("takes over" in note for note in data["notes"])


def test_names_match_in_either_unicode_form(book: Book) -> None:
    old, new = "Assets:Crédit", "Assets:Banque:Crédit"
    book.rename(OLD, old)
    book.january(account=unicodedata.normalize("NFD", old))
    book.rename(old, unicodedata.normalize("NFD", new))

    assert typed(book.refused("feb")) == ["--account", new]
    book.ok("feb", "--account", unicodedata.normalize("NFD", new), "--duplicates", "skip", "--apply")

    assert book.entries()[new]["replaces"] == [old]
    assert book.ok("mar")["account"] == new


def test_a_ledger_that_renames_its_roots(book: Book) -> None:
    book.january("--default-account", "Expenses:Misc")
    text = book.ledger.read_text().replace("Assets:", "Activos:").replace("Expenses:", "Gastos:")
    book.ledger.write_text(f'option "name_assets" "Activos"\noption "name_expenses" "Gastos"\n{text}')

    assert typed(book.refused("feb")) == ["--account", "Activos:Checking"]
    message = book.refused("feb", "--account", "Activos:Checking")
    assert "Account 'Expenses:Misc' has root 'Expenses', which this ledger does not use" in message
    assert "if it was renamed, pass --default-account with its new name" in message


IMPORTER = """\
import csv
import datetime
from decimal import Decimal

from beancount.core.amount import Amount
from beancount.core.data import Posting, Transaction, new_metadata

ACCOUNT = "Assets:Checking"


class Bank:
    name = "bank"

    def identify(self, filepath):
        return filepath.endswith(".csv")

    def account(self, filepath):
        return ACCOUNT

    def extract(self, filepath, existing):
        with open(filepath, newline="") as stream:
            return [self.entry(filepath, row) for row in csv.DictReader(stream)]

    def entry(self, filepath, row):
        number = Decimal(row["Amount"])
        counter = "Income:Salary" if number > 0 else "Expenses:Rent"
        postings = [
            Posting(ACCOUNT, Amount(number, "USD"), None, None, None, None),
            Posting(counter, Amount(-number, "USD"), None, None, None, None),
        ]
        date = datetime.date.fromisoformat(row["Date"])
        return Transaction(new_metadata(filepath, 0), date, "*", None, row["Description"], set(), set(), postings)


CONFIG = [Bank()]
"""


@pytest.mark.parametrize("plugin", ["", 'plugin "beancount.plugins.auto_accounts"\n'])
def test_a_python_importer_that_still_posts_to_the_old_name(book: Book, plugin: str) -> None:
    importer = book.folder / "renamed_account_importers.py"
    importer.write_text(IMPORTER)
    if plugin:
        book.ledger.write_text(f'option "operating_currency" "USD"\n{plugin}')
    book.ok("jan", "--config", str(importer))
    book.ok("jan", "--apply")
    book.rename()

    # A preview of the blocked rows does not make the name look like one that never was open.
    assert book.ok("feb")["ready"] == 0
    message = book.refused("feb", "--apply", exit_code=4)

    assert f"Account '{OLD}' is not open. {importer} posts to it" in message
    assert "if it was renamed, change the name there" in message
    # When the importer cannot read a file, the way past it does not offer the old name either.
    importer.write_text(IMPORTER.replace('endswith(".csv")', 'endswith(".tsv")'))
    assert "pass --csv auto --account ACCOUNT." in book.refused("mar")
    importer.write_text(IMPORTER.replace(OLD, NEW))
    book.ok("feb", "--duplicates", "skip", "--apply")
    assert book.ok("mar", "--apply")["config_source"] == "remembered"
    assert book.balances()[NEW] == Decimal("5100.00")
    importer.write_text(IMPORTER.replace(OLD, NEW).replace('endswith(".csv")', 'endswith(".tsv")'))
    message = book.refused("mar")
    assert f"pass --csv auto --account {NEW}." in message


def test_an_importer_first_used_where_the_account_is_not_open_reads_as_it_did(book: Book) -> None:
    importer = book.folder / "unopened_account_importers.py"
    importer.write_text(IMPORTER.replace(OLD, "Assets:Fresh"))

    for args in (("--config", str(importer)), ()):
        result = book.run("jan", *args)
        assert result.exit_code == 0, result.output
        assert "Account 'Assets:Fresh' is not open. Run: bea " in result.stdout
        assert "renamed" not in result.output


@pytest.fixture
def statements(book: Book, monkeypatch: pytest.MonkeyPatch, beangulp_engine: str) -> Book:
    """The three months as OFX statements of one bank account, January's imported with its rules."""
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    for name, day in (("jan", "20260130"), ("feb", "20260227"), ("mar", "20260330")):
        write_ofx(book.folder / f"{name}.ofx", [("DEBIT", day, "-1200.00", f"T-{name}", "RENT ELM ST", None)])
    book.ok("jan.ofx", "--account", OLD, "--rules", str(book.rules), "--apply")
    return book


def _statement_entry(book: Book) -> dict[str, Any]:
    (record,) = book.memory.glob("ofx-*.json")
    (entry,) = json.loads(record.read_text())["accounts"]
    return dict(entry)


def test_ofx_asks_for_the_new_name_and_keeps_the_rules(statements: Book) -> None:
    book = statements
    book.rename()

    message = book.refused("feb.ofx", "--apply")
    assert f"The settings remembered from jan.ofx are for {OLD}, which is not open" in message

    data = book.ok("feb.ofx", "--account", NEW, "--apply")
    assert any(note.endswith(f"pass --ofx --account {NEW}.") for note in data["notes"])
    assert not any("Discarded" in note for note in data["notes"])
    assert book.ok("mar.ofx", "--apply")["account"] == NEW
    assert book.balances() == {NEW: Decimal("-3600.00"), "Expenses:Rent": Decimal("3600.00")}
    entry = _statement_entry(book)
    assert (entry["account"], entry["replaces"]) == (NEW, [OLD])


def test_ofx_read_afresh_under_the_new_name_still_knows_the_former_one(statements: Book) -> None:
    statements.rename()

    data = statements.ok("feb.ofx", "--ofx", "--account", NEW)

    assert not any("takes over" in note for note in data["notes"])
    entry = _statement_entry(statements)
    assert (entry["account"], entry["replaces"], entry.get("rules")) == (NEW, [OLD], None)


def test_ofx_settings_stay_with_an_account_that_is_open(statements: Book) -> None:
    data = statements.ok("feb.ofx", "--account", SAVINGS)

    assert not any("takes over" in note or "is not open" in note for note in data["notes"])
    assert not any(str(statements.rules) in note for note in data["notes"] if note.startswith("Using settings"))
