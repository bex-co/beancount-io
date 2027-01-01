"""Without flags, an OFX file goes the way its bank account was last chosen to be read (w1/802).

An importer that a ledger remembers went before the settings of every bank
account. One written for a broker's trades refused the bank's statement each
month, with words about a `--config` that nobody had typed, while bea
remembered the account and the rules for that statement.
"""

from __future__ import annotations

import json
import os
import re
import shlex
import sys
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner, Result

from cli.engine import launch
from cli.main import app

runner = CliRunner()

CHECKING, SAVINGS, CARD, MAIN = "Assets:Checking", "Assets:Savings", "Liabilities:Card", "Assets:Bank:Main"
LEDGER = (
    'option "operating_currency" "USD"\n'
    + "".join(f"2026-01-01 open {name} USD\n" for name in (CHECKING, SAVINGS, MAIN, CARD, "Assets:Broker"))
    + "2026-01-01 open Expenses:Groceries\n2026-01-01 open Expenses:Other\n2026-01-01 open Expenses:Uncategorized\n"
)
RULES = '[[rule]]\nmatch = "market"\naccount = "Expenses:Groceries"\n'
IMPORTER = """
import datetime
import os
import re
from decimal import Decimal

from beancount.core.amount import Amount
from beancount.core.data import Posting, Transaction, new_metadata


class Reader:
    name = {name!r}

    def identify(self, filepath):
        {before}
        return os.path.basename(filepath).startswith({reads!r})

    def account(self, filepath):
        return "Assets:Broker" if os.path.basename(filepath).startswith(("trades", "broker")) else {account!r}

    def extract(self, filepath, existing):
        text = open(filepath).read()
        found = re.findall(r"<DTPOSTED>(\\d+).*?<TRNAMT>([-.\\d]+).*?<NAME>([^<\\n]*)", text, re.DOTALL)
        found = found or [line.split(",") for line in text.splitlines()[1:]]
        return [self.entry(filepath, *row) for row in found]

    def entry(self, filepath, day, number, words):
        number = Decimal(number)
        postings = [
            Posting(self.account(filepath), Amount(number, "USD"), None, None, None, None),
            Posting("Expenses:Other", Amount(-number, "USD"), None, None, None, None),
        ]
        date = datetime.datetime.strptime(day, "%Y%m%d").date()
        return Transaction(new_metadata(filepath, 0), date, "*", None, words, frozenset(), frozenset(), postings)


CONFIG = [Reader()]
"""
TRADES = ("trades", "broker")
#: Each bank account: its bank id, None for a card, and its number. `twin` is another bank's with the same number.
ACCOUNTS = {
    "checking": ("111000025", "000111222"),
    "savings": ("111000025", "000111333"),
    "twin": ("222000118", "000111222"),
    "card": (None, "4111"),
}


def _row(name: str, month: int, words: str = "CITY MARKET") -> str:
    return (
        f"<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>2026{month:02}10<TRNAMT>-{month}.50<FITID>{name}{month}"
        f"<NAME>{words}</STMTTRN>"
    )


def _statement(name: str, rows: str) -> str:
    bankid, number = ACCOUNTS[name]
    if bankid is None:
        return (
            "<CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CURDEF>USD<CCACCTFROM><ACCTID>"
            f"{number}</CCACCTFROM><BANKTRANLIST>{rows}</BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1>"
        )
    return (
        f"<BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD<BANKACCTFROM><BANKID>{bankid}<ACCTID>{number}<ACCTTYPE>CHECKING"
        f"</BANKACCTFROM><BANKTRANLIST>{rows}</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1>"
    )


def _sgml(*statements: str) -> str:
    return f"OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\n\n<OFX>{''.join(statements)}</OFX>\n"


def _xml(text: str) -> str:
    """The same statement as OFX 2.x writes it, with every tag closed."""
    body = re.sub(r"<([A-Z0-9]+)>([^<\n]+)", r"<\1>\2</\1>", text.split("\n\n", 1)[1])
    return f'<?xml version="1.0" encoding="UTF-8"?>\n<?OFX OFXHEADER="200" VERSION="211"?>\n{body}'


class Book:
    """A ledger folder whose path needs quoting, and the commands run on it."""

    def __init__(self, folder: Path, config_dir: Path) -> None:
        self.folder, self.memory = folder, config_dir / "importers"
        self.ledger = self.write("main.bean", LEDGER)
        self.write("rules.toml", RULES)
        for month in range(2, 6):
            for name in ACCOUNTS:
                self.write(f"{name}-{month}.ofx", _sgml(_statement(name, _row(name, month))))
            both = [_statement(name, _row(name, month)) for name in ("checking", "savings")]
            self.write(f"both-{month}.ofx", _sgml(*both))
            self.write(f"trades-{month}.csv", f"Date,Amount,Words\n2026{month:02}12,-10.00,BUY\n")
            trades = f"<INVSTMTMSGSRSV1><INVSTMTRS><INVACCTFROM><BROKERID>b<ACCTID>B-1</INVACCTFROM>{_row('b', month)}"
            self.write(f"broker-{month}.ofx", _sgml(f"{trades}</INVSTMTRS></INVSTMTMSGSRSV1>"))
        # An importer for the broker's files only, two that read any file, and one that stumbles over OFX.
        self.importer("trades.py", TRADES)
        self.importer("all.py", "")
        self.importer("others.py", "", account=CHECKING)
        self.importer("raises.py", TRADES, before='assert not filepath.endswith(".ofx"), "no OFX here"')

    def write(self, name: str, text: str) -> Path:
        path = self.folder / name
        path.write_text(text)
        return path

    def importer(self, name: str, reads: object, *, account: str = MAIN, before: str = "pass") -> None:
        text = IMPORTER.format(name=name.removesuffix(".py"), reads=reads, account=account, before=before)
        self.write(name, text)

    def run(self, command: str, *, js: bool = False) -> Result:
        """`bea import`, given as it is typed in the ledger's folder."""
        argv = ["--no-input", "--file", str(self.ledger), "import", *shlex.split(command)]
        return runner.invoke(app, ["--json", *argv] if js else argv)

    def ok(self, command: str) -> dict[str, Any]:
        result = self.run(command, js=True)
        assert result.exit_code == 0, (command, result.output)
        data: dict[str, Any] = json.loads(result.stdout)["data"]
        return data

    def refused(self, command: str) -> dict[str, Any]:
        result = self.run(command, js=True)
        assert result.exit_code != 0, (command, result.output)
        error: dict[str, Any] = json.loads(result.stderr)["error"]
        return error

    def reads(self, command: str) -> tuple[str, str]:
        """Who reads a file, bea or an importer, and the account it books to; ("refused", why) when none does."""
        result = self.run(command, js=True)
        if result.exit_code != 0:
            return "refused", json.loads(result.stderr)["error"]["message"]
        data = json.loads(result.stdout)["data"]
        return "bea" if data["importer"] == "OfxImporter" else data["importer"], data["account"]

    def written(self, source: str) -> list[str]:
        """The account and the category of each entry that the ledger holds of one month's file."""
        number = source.split("-")[1].split(".")[0]
        found = re.findall(rf"^ +(\S+) +-{number}\.50 USD\n +(\S+)", self.ledger.read_text(), re.MULTILINE)
        return [" ".join(pair) for pair in found]

    def accounts(self) -> list[dict[str, Any]]:
        (record,) = self.memory.glob("ofx-*.json")
        entries: list[dict[str, Any]] = json.loads(record.read_text())["accounts"]
        return entries

    def forget_choices(self) -> None:
        """Leave the record as releases through 0.6.0 write it, with no word of who read what."""
        (record,) = self.memory.glob("ofx-*.json")
        kept = [
            {key: value for key, value in entry.items() if key not in ("importer", "files")}
            for entry in self.accounts()
            if "account" in entry
        ]
        record.write_text(json.dumps({"accounts": kept}))


@pytest.fixture
def book(tmp_path: Path, bea_config_dir: Path, beangulp_engine: str, monkeypatch: pytest.MonkeyPatch) -> Book:
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    monkeypatch.delenv("BEA_ENGINE_DIR", raising=False)
    folder = tmp_path / "Ann's books"
    folder.mkdir()
    monkeypatch.chdir(folder)
    return Book(folder, bea_config_dir)


def _flags(text: str, start: str) -> str:
    """The flags that a message prints after `start`, up to the full stop that ends them."""
    found = re.search(rf"{re.escape(start)} (--.+?)(?:\.(?: [A-Z]|$)| to import it|, or )", text)
    assert found, text
    return found[1]


FEBRUARY = f"checking-2.ofx --account {CHECKING} --rules rules.toml --apply"


def test_the_bank_file_is_read_as_in_the_first_month_beside_a_brokers_importer(book: Book) -> None:
    book.ok(FEBRUARY)
    book.ok("trades-2.csv --config trades.py --apply")

    march = book.run("checking-3.ofx --apply")
    assert march.exit_code == 0, march.output
    assert "Using settings remembered from checking-2.ofx" in " ".join(march.stderr.split())
    assert book.written("checking-3.ofx") == [f"{CHECKING} Expenses:Groceries"]

    preview = book.ok("checking-4.ofx")
    applied = book.ok("checking-4.ofx --apply")
    for data in (preview, applied):
        assert (data["importer"], data["account"]) == ("OfxImporter", CHECKING)
        assert data["remembered"]["account"] == CHECKING
        assert data["remembered"]["rules"] == str(book.folder / "rules.toml")
    assert book.written("checking-4.ofx") == [f"{CHECKING} Expenses:Groceries"]
    # The importer stays the one for its own files.
    assert book.reads("trades-3.csv") == ("trades", "Assets:Broker")


OFX, ALL = f"--ofx --account {CHECKING}", "--config all.py"


@pytest.mark.parametrize(
    ("typed", "file", "reader"),
    [
        # Who was last typed for the bank account.
        ([f"checking-2.ofx {OFX}", f"checking-3.ofx {ALL}"], "checking-4.ofx", ("all", MAIN)),
        ([f"checking-2.ofx {ALL}", f"checking-3.ofx {OFX}"], "checking-4.ofx", ("bea", CHECKING)),
        ([f"checking-2.ofx {ALL}", "trades-2.csv --config trades.py"], "checking-4.ofx", ("all", MAIN)),
        ([f"checking-2.ofx {OFX}", f"trades-2.csv {ALL}"], "checking-4.ofx", ("bea", CHECKING)),
        # Nothing was: an importer that reads the file goes first, as it always did.
        ([f"checking-2.ofx --account {CHECKING}", f"trades-2.csv {ALL}"], "checking-4.ofx", ("all", MAIN)),
        ([f"trades-2.csv {ALL}"], "checking-4.ofx", ("all", MAIN)),
        # Each of two banks, and of two kinds of file, is a choice of its own.
        (
            [f"twin-2.ofx {ALL}", "trades-2.csv --config trades.py", f"checking-2.ofx --account {CHECKING}"],
            "twin-3.ofx",
            ("all", MAIN),
        ),
        (
            [f"card-2.ofx --account {CARD}", "broker-2.ofx --config trades.py"],
            "card-3.ofx",
            ("bea", CARD),
        ),
        (
            ["broker-2.ofx --config trades.py", f"checking-2.ofx --account {CHECKING}"],
            "broker-3.ofx",
            ("trades", "Assets:Broker"),
        ),
        # Only an importer reads a file of two accounts: the one chosen for either.
        (
            [f"both-2.ofx {ALL}", f"savings-2.ofx --ofx --account {SAVINGS}", "trades-2.csv --config trades.py"],
            "both-3.ofx",
            ("all", MAIN),
        ),
        (
            [f"both-2.ofx {ALL}", f"savings-2.ofx --ofx --account {SAVINGS}", "trades-2.csv --config trades.py"],
            "savings-3.ofx",
            ("bea", SAVINGS),
        ),
    ],
    ids=[
        "config-after-ofx",
        "ofx-after-config",
        "another-importer-for-a-csv",
        "importer-of-all-files-for-a-csv-after-ofx",
        "importer-of-all-files-for-a-csv",
        "importer-only",
        "same-number-at-two-banks",
        "card-beside-a-broker",
        "broker-beside-a-bank",
        "two-accounts-in-one-file",
        "one-of-those-accounts",
    ],
)
def test_who_reads_a_file_without_flags(book: Book, typed: list[str], file: str, reader: tuple[str, str]) -> None:
    for command in typed:
        book.ok(command)
    assert book.reads(file) == reader
    assert book.reads(file) == reader, "a run without flags settles nothing else"


@pytest.mark.parametrize("name", ["april.qfx", "april.txt", "april-2x.ofx"])
def test_the_account_is_known_however_its_file_is_written(book: Book, name: str) -> None:
    book.ok(FEBRUARY)
    book.ok("trades-2.csv --config trades.py")
    text = (book.folder / "checking-4.ofx").read_text()
    book.write(name, _xml(text) if "2x" in name else text)
    assert book.reads(name) == ("bea", CHECKING)


def test_each_change_of_reader_is_said_and_taken_back_as_printed(book: Book) -> None:
    book.ok(f"checking-2.ofx {ALL} --apply")
    taken = " ".join(book.ok(f"checking-3.ofx {OFX} --rules rules.toml")["notes"])
    assert (
        "Without flags, bea now reads account 000111222 at bank 111000025 like this, not with the importers in" in taken
    )
    assert "Rows that were imported the other way can show as new" in taken
    assert book.reads("checking-4.ofx") == ("bea", CHECKING)

    back = " ".join(book.ok(f"checking-4.ofx {_flags(taken, 'To go back to them, pass')}")["notes"])
    assert "bea now reads account 000111222 at bank 111000025 with these importers, not with the settings" in back
    assert book.reads("checking-5.ofx") == ("all", MAIN)

    flags = _flags(back, "To go back to those, pass")
    assert shlex.split(flags) == [*shlex.split(OFX), "--rules", str(book.folder / "rules.toml")]
    book.ok(f"checking-5.ofx {flags} --apply")
    assert book.written("checking-5.ofx") == [f"{CHECKING} Expenses:Groceries"]
    # Nothing changes hands again, so nothing is said.
    assert "Without flags" not in " ".join(book.ok(f"checking-5.ofx {flags}")["notes"])


def test_an_account_of_a_file_of_two_is_taken_back_with_a_file_of_its_own(book: Book) -> None:
    book.ok(FEBRUARY)
    (note,) = [line for line in book.ok(f"both-3.ofx {ALL}")["notes"] if "Without flags" in line]
    assert book.reads("checking-4.ofx") == ("all", MAIN)
    book.ok(f"checking-4.ofx {_flags(note, 'import a file of that account alone with')}")
    assert book.reads("checking-5.ofx") == ("bea", CHECKING)


def test_the_flags_leave_out_an_account_that_the_ledger_renamed(book: Book) -> None:
    book.ok(FEBRUARY)
    book.ok(f"trades-2.csv {ALL}")
    book.ledger.write_text(book.ledger.read_text().replace(CHECKING, "Assets:Giro"))
    (note,) = [line for line in book.ok("checking-3.ofx")["notes"] if "without an importer" in line]
    flags = _flags(note, "without an importer:")
    assert flags.startswith("--ofx --account ACCOUNT --rules")
    assert flags in " ".join(book.ok(f"checking-3.ofx {ALL}")["notes"])
    assert book.reads(f"checking-4.ofx {flags.replace('ACCOUNT', 'Assets:Giro')}") == ("bea", "Assets:Giro")


def test_nothing_is_taken_from_an_importer_that_does_not_read_the_file(book: Book) -> None:
    book.ok("trades-2.csv --config trades.py")
    assert "Without flags" not in " ".join(book.ok(f"checking-3.ofx {OFX}")["notes"])


@pytest.mark.parametrize("way", ["--ofx", "--config"])
def test_a_record_of_an_older_release_keeps_its_importer_and_names_both_ways(book: Book, way: str) -> None:
    book.ok(FEBRUARY)
    book.ok(f"trades-2.csv {ALL}")
    book.forget_choices()

    data = book.ok("checking-3.ofx")
    assert (data["importer"], data["config_source"]) == ("all", "remembered")
    (note,) = [line for line in data["notes"] if "without an importer" in line]
    assert "To choose, import once with those flags, or with --config" in note
    flags = _flags(note, "without an importer:") if way == "--ofx" else _flags(note, "or with")
    book.ok(f"checking-3.ofx {flags}")
    settled = book.ok("checking-4.ofx")
    assert settled["importer"] == ("OfxImporter" if way == "--ofx" else "all")
    assert not [line for line in settled["notes"] if "without an importer" in line]


def test_a_record_of_an_older_release_reads_the_bank_file_its_importer_does_not_know(book: Book) -> None:
    book.ok(FEBRUARY)
    book.ok("trades-2.csv --config trades.py")
    book.forget_choices()
    assert book.ok("checking-3.ofx")["rows"][0]["entry"].count("Expenses:Groceries") == 1


def test_the_same_file_is_read_again_as_it_was(book: Book) -> None:
    """An `--apply` writes what the preview showed, whatever was chosen for another file in between."""
    book.ok(f"checking-3.ofx {ALL}")
    book.ok(f"checking-4.ofx {OFX}")
    assert book.reads("checking-3.ofx --apply") == ("all", MAIN)
    assert book.written("checking-3.ofx") == [f"{MAIN} Expenses:Other"]
    assert book.reads("checking-4.ofx --apply") == ("bea", CHECKING)
    assert book.reads("checking-5.ofx") == ("bea", CHECKING)


def test_a_refusal_says_the_importer_is_remembered_and_gives_the_way_out(book: Book) -> None:
    book.ok("trades-2.csv --config trades.py")
    refused = book.refused("checking-3.ofx")
    config = book.folder / "trades.py"
    assert refused["message"] == (
        f"No importer in {config} recognizes checking-3.ofx. bea remembers that configuration for this ledger; pass "
        "--config FILE to use another one."
    )
    assert refused["hint"] == "To read checking-3.ofx without an importer, pass --ofx --account ACCOUNT."
    assert refused["hint"] in refused["details"]
    assert refused["result"]["config_source"] == "remembered"
    text = " ".join(book.run("checking-3.ofx").stderr.split())
    assert refused["hint"] in text and "Check --config" not in text

    flags = _flags(refused["hint"], "without an importer, pass").replace("ACCOUNT", CHECKING)
    book.ok(f"checking-3.ofx {flags}")
    assert book.reads("checking-4.ofx") == ("bea", CHECKING)
    # Typed, the option is what to check.
    assert "Check --config and the export format." in book.refused("checking-3.ofx --config trades.py")["message"]
    assert "hint" not in book.refused("checking-3.ofx --config raises.py")


def test_a_refusal_of_a_csv_gives_its_way_out_too(book: Book) -> None:
    book.ok("trades-2.csv --config trades.py")
    book.write("savings.csv", "Date,Description,Amount\n2026-03-11,CITY MARKET,-3.50\n")
    refused = book.refused("savings.csv")
    assert refused["hint"] == "To read savings.csv without an importer, pass --csv auto --account ACCOUNT."
    book.ok(f"savings.csv --csv auto --account {SAVINGS}")
    book.write("notes.csv", "Nothing,That,A,Statement,Has\n1,2,3,4,5\n")
    assert "--csv" not in json.dumps(book.refused("notes.csv"))


def test_a_refusal_offers_no_reading_that_bea_refuses_too(book: Book) -> None:
    book.importer("csv-only.py", "trades")
    book.ok("trades-2.csv --config csv-only.py")
    book.write("empty.ofx", _sgml(_statement("checking", "")))
    book.write("renamed.ofx", "Date,Amount,Words\n20260312,-3.00,TEA\n")
    for name in ("broker-3.ofx", "both-3.ofx", "empty.ofx", "renamed.ofx"):
        refused = book.refused(name)
        assert refused["message"].startswith(f"No importer in {book.folder / 'csv-only.py'} recognizes {name}.")
        assert "--ofx" not in json.dumps(refused), name
        typed = book.refused(f"{name} --account {CHECKING}")
        assert "--ofx" not in typed["message"] or "is not an OFX file" in typed["message"], name


def test_importers_that_cannot_answer_leave_the_way_out(book: Book) -> None:
    """Whether they know the file cannot be told, so bea does not decide for them."""
    book.ok(FEBRUARY)
    book.ok("trades-2.csv --config raises.py")
    refused = book.refused("checking-3.ofx")
    assert "no OFX here" in refused["message"]
    flags = _flags(refused["hint"], "To read checking-3.ofx without an importer, pass")
    assert shlex.split(flags) == [*shlex.split(OFX), "--rules", str(book.folder / "rules.toml")]
    book.ok(f"checking-3.ofx {flags}")
    assert book.reads("checking-4.ofx") == ("bea", CHECKING)


@pytest.mark.parametrize(
    ("known", "options", "account", "category"),
    [
        (True, f"--account {CHECKING}", CHECKING, "Expenses:Groceries"),
        (True, f"--account {SAVINGS}", SAVINGS, "Expenses:Uncategorized"),
        (True, "--rules other.toml", CHECKING, "Expenses:Other"),
        (True, f"--account {SAVINGS} --rules other.toml", SAVINGS, "Expenses:Other"),
        (False, f"--account {SAVINGS}", SAVINGS, "Expenses:Uncategorized"),
        (False, f"--account {SAVINGS} --rules other.toml", SAVINGS, "Expenses:Other"),
        (False, "--rules other.toml", None, None),
    ],
)
def test_typed_options_go_over_the_memory_beside_an_importer_that_does_not_know_the_file(
    book: Book, known: bool, options: str, account: str | None, category: str | None
) -> None:
    book.write("other.toml", RULES.replace("Expenses:Groceries", "Expenses:Other"))
    if known:
        book.ok(FEBRUARY)
    book.ok("trades-2.csv --config trades.py")
    if account is None:
        assert "not which account the export belongs to" in book.refused(f"checking-3.ofx {options}")["message"]
        return
    assert book.reads(f"checking-3.ofx {options} --apply") == ("bea", account)
    assert book.written("checking-3.ofx") == [f"{account} {category}"]


def test_typed_options_are_refused_where_the_importer_reads_the_file(book: Book) -> None:
    book.ok(f"checking-2.ofx {ALL}")
    refused = book.refused(f"checking-3.ofx --rules rules.toml --account {SAVINGS}")["message"]
    assert "--account, --rules apply only to --csv or --ofx rows, but this import uses the Python importers" in refused
    assert book.reads("checking-3.ofx") == ("all", MAIN)
    # Added to the options that were typed.
    flags = _flags(refused, "or pass")
    assert book.reads(f"checking-3.ofx --rules rules.toml --account {SAVINGS} {flags}") == ("bea", SAVINGS)
    alone = _flags(
        book.refused("checking-5.ofx --rules rules.toml --config all.py")["message"], "replace --config with"
    )
    assert alone == f"--ofx --account {SAVINGS}"


def test_a_named_importer_reads_the_file_after_ofx_too(book: Book) -> None:
    book.ok(f"trades-2.csv {ALL}")
    book.ok(f"checking-2.ofx {OFX}")
    assert book.reads("checking-3.ofx --importer all") == ("all", MAIN)
    assert book.reads("checking-4.ofx") == ("bea", CHECKING)


def test_an_importer_that_is_gone_or_forgotten_leaves_the_file_to_bea(book: Book) -> None:
    book.ok(FEBRUARY)
    book.ok(f"checking-3.ofx {ALL}")
    assert book.reads("checking-4.ofx") == ("all", MAIN)

    moved = (book.folder / "all.py").rename(book.folder / "moved.py")
    data = book.ok("checking-4.ofx")
    assert (data["importer"], data["account"]) == ("OfxImporter", CHECKING)
    assert f"{book.folder / 'all.py'} is missing" in " ".join(data["notes"])

    moved.rename(book.folder / "all.py")
    (record,) = [path for path in book.memory.glob("*.json") if not path.name.startswith("ofx-")]
    record.unlink()
    assert book.reads("checking-5.ofx") == ("bea", CHECKING)


def test_a_missing_importer_that_was_chosen_for_the_account_is_named(book: Book) -> None:
    """The ledger remembers another one by then, which is still there."""
    book.ok(FEBRUARY)
    book.ok(f"checking-3.ofx {ALL}")
    book.ok("trades-2.csv --config trades.py")
    (book.folder / "all.py").unlink()
    data = book.ok("checking-4.ofx")
    assert (data["importer"], data["account"]) == ("OfxImporter", CHECKING)
    assert f"{book.folder / 'all.py'} is missing" in " ".join(data["notes"])


def test_the_same_choice_typed_again_says_nothing(book: Book) -> None:
    book.ok(FEBRUARY)
    assert "Without flags" in " ".join(book.ok(f"checking-3.ofx {ALL}")["notes"])
    assert "Without flags" not in " ".join(book.ok(f"checking-4.ofx {ALL}")["notes"])


def test_an_importer_of_one_account_stays_out_of_the_others(book: Book) -> None:
    book.ok(f"checking-2.ofx {ALL}")
    book.ok("trades-2.csv --config trades.py")
    assert book.reads("checking-3.ofx") == ("all", MAIN)
    assert book.refused("savings-3.ofx")["result"]["config"] == str(book.folder / "trades.py")


def test_a_file_of_two_accounts_with_an_importer_each_goes_to_the_ledgers(book: Book) -> None:
    book.ok(f"checking-2.ofx {ALL}")
    book.ok("savings-2.ofx --config others.py")
    book.ok("trades-2.csv --config trades.py")
    assert book.refused("both-3.ofx")["message"].startswith(f"No importer in {book.folder / 'trades.py'} recognizes")


def test_a_preview_with_a_mistyped_account_chooses_nothing_for_its_file(book: Book) -> None:
    book.ok(FEBRUARY)
    book.ok(f"trades-2.csv {ALL}")
    book.ok(f"checking-3.ofx --ofx --account {CHECKING[:-1]}")
    assert book.reads("checking-3.ofx") == ("all", MAIN)


def test_a_run_that_cannot_be_written_chooses_nothing(book: Book) -> None:
    book.ok(FEBRUARY)
    book.refused("checking-3.ofx --config trades.py")
    book.ok(f"checking-3.ofx --ofx --account {CHECKING[:-1]}")
    book.refused(f"checking-3.ofx --ofx --account {CHECKING[:-1]} --apply")
    assert book.reads("checking-3.ofx") == ("bea", CHECKING)
    assert [entry.get("importer", "none") for entry in book.accounts()] == ["none"]


def test_the_record_stays_one_that_older_releases_read(book: Book) -> None:
    """Through 0.6.0 a run skips an entry with no `account`, and reads its own keys in the others."""
    book.ok(FEBRUARY)
    book.ok(f"both-2.ofx {ALL}")
    book.ok(f"card-2.ofx --ofx --account {CARD}")
    settings = {entry["acctid"]: entry for entry in book.accounts() if "account" in entry}
    assert settings.keys() == {"000111222", "4111"}
    checking = settings["000111222"]
    assert (checking["bankid"], checking["account"]) == ("111000025", CHECKING)
    assert (checking["rules"], checking["default_account"]) == (str(book.folder / "rules.toml"), None)
    assert [entry["acctid"] for entry in book.accounts() if "account" not in entry] == ["000111333"]


@pytest.mark.skipif(sys.platform == "win32" or getattr(os, "geteuid", lambda: 1)() == 0, reason="needs file modes")
def test_a_memory_that_cannot_be_written_says_so_for_a_choice_and_stops_nothing(book: Book) -> None:
    book.ok(FEBRUARY)
    book.ok("trades-2.csv --config trades.py")
    book.memory.chmod(0o500)
    try:
        assert not [line for line in book.ok("checking-3.ofx")["notes"] if "Could not" in line]
        data = book.ok(f"checking-3.ofx {ALL}")
    finally:
        book.memory.chmod(0o700)
    assert data["importer"] == "all" and "Without flags" not in " ".join(data["notes"])
    assert len([line for line in data["notes"] if line.startswith("Could not remember the importer path")]) == 1
    assert book.reads("checking-4.ofx") == ("bea", CHECKING)


def test_a_download_that_overlaps_after_the_reader_changed(book: Book) -> None:
    """The same words are told as a duplicate; the run says that other words are not."""
    book.ok("checking-2.ofx --config others.py --apply")
    rows = _row("checking", 2) + _row("checking", 3)
    book.write("overlap.ofx", _sgml(_statement("checking", rows)))
    data = book.ok(f"overlap.ofx {OFX}")
    assert [row["status"] for row in data["rows"]] == ["possible_duplicate", "new"]
    assert "Rows that were imported the other way can show as new" in " ".join(data["notes"])


def test_the_engine_is_asked_only_where_two_ways_are_open(book: Book, monkeypatch: pytest.MonkeyPatch) -> None:
    asked: list[str] = []
    run = launch._run_helper

    def spy(command: list[str], env: dict[str, str] | None, stdin: str | None, **more: Any) -> Any:
        asked.extend(re.findall("importer-recognizes", f"{command} {stdin}"))
        return run(command, env, stdin, **more)

    monkeypatch.setattr(launch, "_run_helper", spy)
    book.ok(FEBRUARY)
    book.ok(f"trades-2.csv {ALL}")
    book.ok("savings-2.ofx")
    assert asked == [], "no settings, or no importer: one way only"
    book.ok("trades-2.csv --config trades.py")
    book.ok("checking-3.ofx")
    assert asked == ["importer-recognizes"]
    book.ok("checking-3.ofx --apply")
    assert asked == ["importer-recognizes"], "the preview settled this file"
