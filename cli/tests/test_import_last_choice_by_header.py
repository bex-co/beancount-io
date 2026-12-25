"""A run without flags reads a CSV with whatever read it last, `--csv` or `--config` (w1/745).

A column mapping saved for a header row went before the importer just chosen
with `--config`: the `--apply` after a preview wrote other entries than it
showed, and a checking statement was booked to the card whose export shares
its header row.
"""

from __future__ import annotations

import json
import re
import shlex
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner, Result

from cli.main import app

runner = CliRunner()

CHECKING = "Assets:Checking"
CARD = "Liabilities:Crédit"
LEDGER = (
    'option "operating_currency" "USD"\n'
    f"2025-01-01 open {CHECKING} USD\n"
    f"2025-01-01 open {CARD} USD\n"
    "2025-01-01 open Assets:Bank:Main USD\n"
    "2025-01-01 open Expenses:Groceries\n"
    "2025-01-01 open Expenses:Uncategorized\n"
)
IMPORTER = """
import csv
import datetime
import os
from decimal import Decimal

from beancount.core.amount import Amount
from beancount.core.data import Posting, Transaction, new_metadata


class Statement:
    name = "statement"

    def identify(self, filepath):
        return "unknown" not in os.path.basename(filepath)

    def account(self, filepath):
        return {account!r}

    def extract(self, filepath, existing):
        if "broken" in os.path.basename(filepath):
            raise ValueError("cannot read this statement")
        with open(filepath, "rb") as stream:
            lines = stream.read().decode("utf-8", "replace").replace(";", ",").splitlines()
        rows = [row for row in csv.reader(lines) if len(row) > 2 and row[0].startswith("2025-")]
        return [self.entry(filepath, row) for row in rows]

    def entry(self, filepath, row):
        number = Decimal(row[2])
        postings = [
            Posting({posted!r}, Amount(number, "USD"), None, None, None, None),
            Posting("Expenses:Groceries", Amount(-number, "USD"), None, None, None, None),
        ]
        date = datetime.date.fromisoformat(row[0])
        return Transaction(
            new_metadata(filepath, 0), date, "*", None, row[1], frozenset(), frozenset(), postings
        )


CONFIG = [Statement()]
"""
HEADER = "Date,Description,Amount\n"


class Book:
    """A ledger folder whose path needs quoting, and the commands run on it."""

    def __init__(self, folder: Path, config_dir: Path) -> None:
        self.folder, self.memory = folder, config_dir / "importers"
        self.ledger = folder / "main.bean"
        self.ledger.write_text(LEDGER)
        self.importer = self.write_importer("last_choice_importers.py")
        self.months = {
            name: self.write(f"{name}.csv", f"{HEADER}2025-0{month}-14,Shop {name},-{month}0.00\n")
            for month, name in enumerate(("january", "february", "march", "card"), start=1)
        }

    def write(self, name: str, text: str | bytes) -> Path:
        path = self.folder / name
        path.write_bytes(text if isinstance(text, bytes) else text.encode())
        return path

    def write_importer(self, name: str, account: str = CHECKING, posted: str | None = None) -> Path:
        text = IMPORTER.replace("{account!r}", repr(account)).replace("{posted!r}", repr(posted or account))
        return self.write(name, text)

    def run(self, source: str | Path, *args: str) -> Result:
        path = self.months[source] if isinstance(source, str) else source
        return runner.invoke(app, ["--no-input", "--file", str(self.ledger), "import", str(path), *args])

    def ok(self, source: str | Path, *args: str) -> Result:
        result = self.run(source, *args)
        assert result.exit_code == 0, result.output
        return result

    def json(self, source: str | Path, *args: str) -> dict[str, Any]:
        path = self.months[source] if isinstance(source, str) else source
        result = runner.invoke(app, ["--json", "--no-input", "--file", str(self.ledger), "import", str(path), *args])
        assert result.exit_code == 0, result.output
        data: dict[str, Any] = json.loads(result.stdout)["data"]
        return data

    def reader(self, source: str | Path) -> tuple[str, str]:
        """What a run without flags reads a file with, and the account it books to."""
        data = self.json(source)
        return data["config_source"], data["account"]

    def entry(self, name: str) -> str:
        """What the ledger holds of a file, or "" when none of it was written."""
        found = re.search(rf'^.* "Shop {name}"\n(?:  .*\n)+', self.ledger.read_text(), re.MULTILINE)
        return found[0] if found else ""

    def config(self) -> tuple[str, str]:
        return ("--config", str(self.importer))

    def record(self, kind: str) -> Path:
        (found,) = [path for path in self.memory.glob("*.json") if path.name.startswith("csv-") is (kind == "csv")]
        return found


@pytest.fixture
def book(tmp_path: Path, bea_config_dir: Path) -> Book:
    folder = tmp_path / "my books"
    folder.mkdir()
    return Book(folder, bea_config_dir)


IMPORTED = ("remembered", CHECKING)
MAPPED = ("remembered --csv", CHECKING)
CSV = ("--csv", "auto", "--account", CHECKING)
CSV_CARD = ("--csv", "auto", "--account", CARD)


def test_apply_after_a_config_preview_writes_what_it_showed(book: Book) -> None:
    book.ok("january", *CSV, "--apply")

    preview = book.ok("february", *book.config())
    book.ok("february", "--apply")

    assert '* "Shop february"' in book.entry("february")
    assert "Expenses:Groceries" in book.entry("february")
    assert "Without flags, bea now reads this header row for Assets:Checking with these importers" in preview.stderr
    # The following months too, and the way back it names works.
    assert book.reader("march") == IMPORTED
    back = re.search(r"To go back to that, pass (.*)\.\n", preview.stderr)
    assert back is not None
    book.ok("march", *shlex.split(back[1]))
    assert book.reader("card") == MAPPED


def test_a_header_row_of_two_accounts_is_refused_and_each_way_on_works_as_printed(book: Book) -> None:
    book.ok("january", *book.config(), "--apply")
    book.ok("card", *CSV_CARD, "--apply")
    before = book.ledger.read_text()

    refused = book.run("february", "--apply")

    assert refused.exit_code == 2, refused.output
    assert book.ledger.read_text() == before
    message = refused.stderr.replace("\n", " ")
    assert f"matches multiple source accounts: {CHECKING}, {CARD}." in message
    ways = re.search(
        r"Pass (--config .*) to use the importer that read Assets:Checking, or (--account .*) to use", message
    )
    assert ways is not None, message
    assert shlex.split(ways[1]) == ["--config", str(book.importer)]
    assert shlex.split(ways[2]) == ["--account", CARD]
    book.ok("february", *shlex.split(ways[1]), "--apply")
    assert CHECKING in book.entry("february") and CARD not in book.entry("february")
    book.ok("march", *shlex.split(ways[2]), "--apply")
    assert CARD in book.entry("march")


def test_the_same_refusal_when_the_mapping_came_first(book: Book) -> None:
    book.ok("card", *CSV_CARD, "--apply")
    book.ok("january", *book.config(), "--apply")

    for source in ("february", "january", "card"):
        assert book.run(source, "--apply").exit_code == 2
    assert book.entry("february") == ""


def test_an_explicit_mapping_takes_the_header_row_back(book: Book) -> None:
    book.ok("january", *book.config())
    assert book.reader("february") == IMPORTED

    taken = book.ok("february", *CSV)

    assert book.reader("march") == MAPPED
    # Nothing was replaced: the importer had left no mapping behind.
    book.ok("march", *book.config())
    back = book.ok("march", *CSV)
    assert f"with this column mapping, not with the importers in {book.importer}." in back.stderr
    assert f"not with the importers in {book.importer}." in taken.stderr


@pytest.mark.parametrize("order", [("january", "february"), ("february", "january")])
@pytest.mark.parametrize("importer_first", [True, False])
def test_two_previews_read_two_ways_apply_in_either_order(
    book: Book, order: tuple[str, str], importer_first: bool
) -> None:
    previews = [("january", book.config()), ("february", CSV)]
    for source, flags in previews if importer_first else previews[::-1]:
        book.ok(source, *flags)

    for source in order:
        book.ok(source, "--apply")

    assert "Expenses:Groceries" in book.entry("january")
    assert "Expenses:Uncategorized" in book.entry("february")
    # Neither apply was a choice: a new file follows the last one that was.
    assert book.reader("march") == (MAPPED if importer_first else IMPORTED)


def test_a_flag_free_preview_is_remembered_as_well(book: Book) -> None:
    book.ok("january", *CSV)
    book.ok("february")
    book.ok("march", *book.config())

    book.ok("february", "--apply")

    assert "Expenses:Uncategorized" in book.entry("february")


def test_two_importers_each_keep_the_file_they_previewed(book: Book) -> None:
    other = book.write_importer("last_choice_other.py", posted=None, account="Assets:Bank:Main")
    book.ok("january", *book.config())
    book.ok("february", "--config", str(other))

    refused = book.run("january", "--apply")

    # One header row, two importers, two accounts: neither is guessed.
    assert refused.exit_code == 2
    assert shlex.quote(str(book.importer)) in refused.stderr and shlex.quote(str(other)) in refused.stderr


def _as_saved_before(book: Book, *, confirmed: bool) -> None:
    """Both records as releases through 0.5.0 leave them: a bare path, and mappings that know no importer.

    `confirmed` is what `main` saved between that release and w1/745.
    """
    config = {"config": json.loads(book.record("config").read_text())["config"]}
    book.record("config").write_text(json.dumps({**config, "explicitly_selected": True} if confirmed else config))
    sources = json.loads(book.record("csv").read_text())["sources"]
    kept = [
        {k: v for k, v in entry.items() if k not in ("importer", "files")} for entry in sources if "mapping" in entry
    ]
    book.record("csv").write_text(json.dumps({"sources": kept}))


@pytest.mark.parametrize("confirmed", [False, True])
@pytest.mark.parametrize("settled_by", ["--csv", "--config"])
def test_an_older_record_keeps_the_mapping_and_says_so_until_it_is_settled(
    book: Book, settled_by: str, confirmed: bool
) -> None:
    other = book.write("broker.csv", "When,What,Cash\n2025-01-20,Shop broker,-5.00\n")
    book.ok("january", *CSV)
    book.ok(other, *book.config())
    _as_saved_before(book, confirmed=confirmed)

    for _ in range(2):
        data = book.json("february")
        assert (data["config_source"], data["account"]) == MAPPED
        (note,) = [note for note in data["notes"] if "did not record which header rows" in note]
        assert f"--config {shlex.quote(str(book.importer))}" in note
        if confirmed:
            assert book.reader(other) == IMPORTED

    book.ok("february", *(CSV if settled_by == "--csv" else book.config()))

    data = book.json("march")
    assert (data["config_source"], data["account"]) == (MAPPED if settled_by == "--csv" else IMPORTED)
    assert "did not record" not in json.dumps(data)


def test_a_mapping_and_an_importer_for_other_files_run_as_before(book: Book) -> None:
    other = book.write("broker.csv", "When,What,Cash\n2025-01-20,Shop broker,-5.00\n")
    book.ok("january", *CSV)
    book.ok(other, *book.config())

    data = book.json("february")

    assert (data["config_source"], data["account"]) == MAPPED
    assert not [note for note in data["notes"] if "importer" in note]
    assert "source_account" not in data
    assert book.reader(other) == IMPORTED


@pytest.mark.parametrize("name", ["broken.csv", "unknown.csv", "twice.csv"])
def test_a_config_run_that_failed_takes_nothing_over(book: Book, name: str) -> None:
    book.ok("january", *CSV, "--apply")
    # The last one is refused for review: its row may be the one entered by hand.
    by_hand = f'2025-01-20 * "Shop twice"\n  {CHECKING}  -5.00 USD\n  Expenses:Groceries\n'
    book.ledger.write_text(f"{book.ledger.read_text()}\n{by_hand}")
    source = book.write(name, f"{HEADER}2025-01-20,Shop twice,-5.00\n")

    refused = book.run(source, *book.config(), "--apply")

    assert refused.exit_code == {"broken.csv": 1, "unknown.csv": 2, "twice.csv": 4}[name], refused.output
    assert "Without flags" not in refused.stderr
    assert "source_account" not in refused.output
    assert book.reader("february") == MAPPED


def test_a_missing_importer_leaves_its_account_to_the_mapping_but_never_to_another_account(book: Book) -> None:
    book.ok("january", *CSV)
    book.ok("january", *book.config())
    book.importer.rename(book.folder / "moved.py")

    data = book.json("february")
    assert (data["config_source"], data["account"]) == MAPPED
    assert [note for note in data["notes"] if note.startswith(f"The remembered importer {book.importer} is missing")]

    book.record("csv").unlink()
    (book.folder / "moved.py").rename(book.importer)
    book.ok("january", *book.config())
    book.ok("card", *CSV_CARD)
    book.importer.unlink()
    refused = book.run("february", "--apply")
    assert refused.exit_code == 2, refused.output
    assert "--config FILE to use the importer that read Assets:Checking" in refused.stderr


def test_deleting_the_importer_record_forgets_the_importer(book: Book) -> None:
    book.ok("january", *CSV)
    book.ok("january", *book.config())
    book.record("config").unlink()

    assert book.reader("january") == MAPPED


@pytest.mark.parametrize(
    "content",
    [
        b"",
        b"\n\n",
        b"one column\n2025-01-20\n",
        "Date,Description,Amount\n2025-01-20,Shop odd,-5.00\n".encode("utf-16"),
        b'Date,Description,Amount\n"2025-01-20,Shop odd,-5.00\n',
        b"\x89\x00\x81\xff\x9d,\x00\n\x8d\x8f\x90",
        b"%PDF-1.7\n1 0 obj\n",
    ],
    ids=["empty", "blank", "one-column", "utf-16", "open-quote", "binary", "pdf"],
)
def test_a_file_with_no_readable_header_row_still_imports(book: Book, content: bytes) -> None:
    source = book.write("odd.csv", content)

    first = book.ok(source, *book.config())
    again = book.ok(source)

    assert "(remembered)" in again.stderr
    assert "Could not remember" not in first.stderr
    assert first.stdout == again.stdout


@pytest.mark.parametrize(
    ("text", "mapping"),
    [
        ("Name;Text;Betrag\n2025-0{m}-14;Shop {m};-1.00\n", "date=Name,narration=Text,amount=Betrag"),
        ('"Date","Description","Amount"\n"2025-0{m}-14","Shop {m}","-1.00"\n', "auto"),
        (
            "Account statement\nPrinted in month {m}\nDate,Description,Amount\n2025-0{m}-14,Shop {m},-1.00\n",
            "date=Date,narration=Description,amount=Amount,skip=2",
        ),
        ("2025-0{m}-14,Shop {m},-1.00\n", "header=none,date=1,narration=2,amount=3"),
        ("Date,Description,Amount,Café\n2025-0{m}-14,Shop {m},-1.00,x\n", "auto"),
        # Titles that are not split as the header row is (w1/747).
        ("Account statement\nDate;Description;Amount\n2025-0{m}-14;Shop {m};-1.00\n", "skip=1"),
        ("Statement, month {m}\nDate;Description;Amount\n2025-0{m}-14;Shop {m};-1.00\n", "skip=1"),
    ],
    ids=["semicolon", "quoted", "preamble", "no-header", "cp1252", "title", "title-with-a-comma"],
)
@pytest.mark.parametrize("importer_first", [True, False])
def test_the_header_row_is_known_however_the_file_is_written(
    book: Book, text: str, mapping: str, importer_first: bool
) -> None:
    january, february, march = (
        book.write(f"m{month}.csv", text.replace("{m}", str(month)).encode("cp1252")) for month in (1, 2, 3)
    )
    if "Café" in text and mapping == "auto":
        mapping = "encoding=cp1252"
    runs = [(january, book.config()), (february, ("--csv", mapping, "--account", CARD))]
    for source, flags in runs if importer_first else runs[::-1]:
        book.ok(source, *flags)

    refused = book.run(march, "--apply")

    assert refused.exit_code == 2, refused.output
    assert "matches multiple source accounts" in refused.stderr


@pytest.fixture
def titled(book: Book) -> Book:
    """Exports under `Girokonto, EUR`, and January's entry as saved before w1/747: that title for a header row."""
    for month, name in enumerate(("january", "february", "march", "card"), start=1):
        book.write(
            f"{name}.csv", f"Girokonto, EUR\nDate;Description;Amount\n2025-0{month}-14;Shop {name};-{month}0.00\n"
        )
    book.ok("january", *book.config())
    record = book.record("csv")
    stored = json.loads(record.read_text())
    assert [entry["headers"] for entry in stored["sources"]] == [["Date", "Description", "Amount"]]
    stored["sources"][0]["headers"] = ["Girokonto", "EUR"]
    record.write_text(json.dumps(stored))
    return book


def test_an_entry_that_names_the_title_still_knows_the_header_row(titled: Book) -> None:
    titled.ok("card", "--csv", "skip=1", "--account", CARD)

    refused = titled.run("february", "--apply")

    assert refused.exit_code == 2, refused.output
    assert f"matches multiple source accounts: {CHECKING}, {CARD}." in refused.stderr.replace("\n", " ")


def test_the_choice_after_an_entry_that_names_the_title_is_kept(titled: Book) -> None:
    titled.ok("january", "--csv", "skip=1", "--account", CHECKING)
    assert titled.reader("february") == MAPPED

    titled.ok("february", *titled.config())
    titled.ok("february", "--apply")

    assert "Expenses:Groceries" in titled.entry("february")
    assert titled.reader("march") == IMPORTED


def test_an_importer_naming_a_parent_account_is_known_by_the_account_it_posts_to(book: Book) -> None:
    book.importer = book.write_importer("last_choice_parent.py", account="Assets:Bank", posted="Assets:Bank:Main")
    book.ok("january", "--csv", "auto", "--account", "Assets:Bank:Main")
    book.ok("january", *book.config())

    assert book.reader("february") == ("remembered", "Assets:Bank")


def test_an_importer_that_reads_several_accounts_tells_them_apart_itself(book: Book) -> None:
    text = book.importer.read_text()
    book.importer.write_text(
        text.replace(
            f"return {CHECKING!r}", f"return {CHECKING!r} if 'january' in filepath else 'Assets:Bank:Main'"
        ).replace(f"Posting({CHECKING!r}", "Posting(self.account(filepath)")
    )
    book.ok("january", *book.config())
    book.ok("february", *book.config())

    assert book.reader("january") == IMPORTED
    assert book.reader("march") == ("remembered", "Assets:Bank:Main")


def test_a_corrected_importer_leaves_no_second_account_behind(book: Book) -> None:
    book.write_importer(book.importer.name, account="Assets:Bank:Main")
    book.ok("january", *book.config())
    book.write_importer(book.importer.name)
    book.ok("january", *book.config())

    book.ok("january", *CSV)

    assert book.reader("february") == MAPPED


def test_an_account_typed_alone_never_puts_the_mapping_before_the_importer(book: Book) -> None:
    book.ok("january", *CSV)
    book.ok("january", *book.config())
    book.ok("card", *CSV_CARD)

    refused = book.run("january", "--account", CHECKING, "--apply")

    assert refused.exit_code == 2, refused.output
    message = refused.stderr.replace("\n", " ")
    ways = re.search(r"Pass (--config .*) in place of it to use the importer, or add (--csv .*) to read", message)
    assert ways is not None, message
    book.ok("january", *shlex.split(ways[1]), "--apply")
    assert "Expenses:Groceries" in book.entry("january")
    back = book.ok("february", *shlex.split(ways[2]))
    # The card shares the header row, so nothing reads it without flags.
    assert "Without flags" not in back.stderr
    assert book.run("february").exit_code == 2


def test_an_importer_that_cannot_read_the_next_file_leaves_a_way_on(book: Book) -> None:
    book.ok("january", *CSV)
    book.ok("january", *book.config())
    unknown = book.write("unknown.csv", f"{HEADER}2025-01-20,Shop unknown,-5.00\n")

    refused = book.run(unknown, "--apply")

    assert refused.exit_code == 2, refused.output
    way = re.search(r"by its columns instead, pass (--csv .*)\.", refused.stderr)
    assert way is not None, refused.stderr
    book.ok(unknown, *shlex.split(way[1]))


def test_keys_typed_over_the_mapping_choose_it_for_its_account_only(book: Book) -> None:
    book.ok("january", *book.config())
    book.ok("card", *CSV_CARD)

    refused = book.run("february", "--csv", "sign=ledger", "--apply")
    assert refused.exit_code == 2, refused.output
    assert "Pass --account ACCOUNT to select" in refused.stderr

    book.ok("february", "--csv", "sign=ledger", "--account", CARD)
    book.ok("february", "--account", CARD, "--apply")
    assert re.search(rf"{CARD}\s+20\.00 USD", book.entry("february"))


def test_releases_through_050_find_their_mapping_as_they_left_it(book: Book) -> None:
    """They match an entry by its `mapping`, and rewrite the ones without as they are."""
    book.ok("january", *CSV)
    (before,) = json.loads(book.record("csv").read_text())["sources"]
    book.ok("january", *book.config())
    book.ok("card", *CSV_CARD)
    book.importer = book.write_importer("last_choice_parent.py", account="Assets:Bank:Main")
    book.ok("february", *book.config())

    sources = json.loads(book.record("csv").read_text())["sources"]

    mapped = {entry["account"]: entry for entry in sources if "mapping" in entry}
    assert set(mapped) == {CHECKING, CARD}
    known = {key: value for key, value in before.items() if key not in ("importer", "files")}
    assert {key: mapped[CHECKING][key] for key in known} == known
    assert all(isinstance(entry["headers"], list) and isinstance(entry["account"], str) for entry in sources)
    config = json.loads(book.record("config").read_text())
    assert (config["config"], config["explicitly_selected"]) == (str(book.importer), True)
