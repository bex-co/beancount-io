"""`--csv` keys typed alone are remembered as a whole mapping's are (w1/746).

`--csv decimal=comma` over a remembered mapping previewed `-1234 EUR`, and the
flag-free `--apply` that followed wrote `-1.234 EUR`, exit 0: the key was read
and never saved. `skip=` was lost the same way, and saving it must not cost the
exports without those lines, nor book one account's export to another.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from cli.main import app

runner = CliRunner()

CHECKING, SAVINGS = "Assets:Checking", "Assets:Savings"
LEDGER = (
    'option "operating_currency" "EUR"\n'
    f"2025-01-01 open {CHECKING} EUR\n"
    f"2025-01-01 open {SAVINGS} EUR\n"
    "2025-01-01 open Expenses:Rent\n"
    "2025-01-01 open Expenses:Food\n"
    "2025-01-01 open Expenses:Uncategorized\n"
)
COLUMNS = "date=Date,amount=Amount,narration=Description"
POSITIONS = "header=none,date=1,narration=2,amount=3"
HEADER = "Date;Description;Amount\n"
JANUARY = f"{HEADER}2025-01-14;Greengrocer;-12,50\n"
#: One thousand two hundred thirty-four, or one and a bit: only `decimal=` says which.
FEBRUARY = f"{HEADER}2025-02-14;Rent;-1.234\n"
MARCH = f"{HEADER}2025-03-14;Rent;-2.345\n"
TITLED = f"Bank export\n{HEADER}2025-04-14;Bakery;-20,00\n"
TITLED_MAY = f"Bank export\n{HEADER}2025-05-14;Bakery;-21,00\n"
JUNE = f"{HEADER}2025-06-14;Bakery;-22,00\n"
BARE = "2025-07-14;Bakery;-31,00\n2025-07-15;Butcher;-32,00\n"
BARE_AUGUST = "2025-08-14;Bakery;-33,00\n2025-08-15;Butcher;-34,00\n"


class Book:
    """A ledger, its import memory, and imports run on it."""

    def __init__(self, folder: Path, config_dir: Path) -> None:
        self.folder, self.memory = folder, config_dir / "importers"
        self.ledger = folder / "main.bean"
        self.ledger.write_text(LEDGER)

    def write(self, name: str, content: str | bytes) -> str:
        (self.folder / name).write_bytes(content if isinstance(content, bytes) else content.encode())
        return name

    def run(self, name: str, *args: str, json_output: bool = True) -> Any:
        flags = ["--json"] if json_output else []
        return runner.invoke(
            app, [*flags, "--no-input", "--file", str(self.ledger), "import", str(self.folder / name), *args]
        )

    def ok(self, name: str, *args: str) -> dict[str, Any]:
        result = self.run(name, *args)
        assert result.exit_code == 0, result.output
        data: dict[str, Any] = json.loads(result.stdout)["data"]
        return data

    def refused(self, name: str, *args: str) -> str:
        result = self.run(name, *args)
        assert result.exit_code == 2, result.output
        return str(json.loads(result.stderr)["error"]["message"])

    def choose(self, content: str, *args: str, account: str = CHECKING, spec: str = COLUMNS) -> None:
        """Remember a mapping for an account by previewing one file."""
        name = self.write(f"{account.rpartition(':')[2]}-{len(spec)}-{len(content)}.csv", content)
        self.ok(name, "--csv", spec, "--account", account, *args)

    def record(self) -> Path:
        (found,) = self.memory.glob("csv-*.json")
        return found

    def entries(self) -> list[dict[str, Any]]:
        sources: list[dict[str, Any]] = json.loads(self.record().read_text())["sources"]
        return sources

    def entry(self, account: str = CHECKING) -> dict[str, Any]:
        (found,) = [entry for entry in self.entries() if entry["account"] == account]
        return found


def rows(data: dict[str, Any]) -> list[tuple[str, str, str, str]]:
    return [(data["account"], row["date"], row["narration"], row["amount"]) for row in data["rows"]]


def updates(data: dict[str, Any]) -> list[str]:
    return [note for note in data["notes"] if note.startswith("Updated remembered settings")]


@pytest.fixture
def book(tmp_path: Path, bea_config_dir: Path) -> Book:
    return Book(tmp_path, bea_config_dir)


def test_apply_writes_what_the_preview_with_decimal_comma_showed(book: Book) -> None:
    book.write("january.csv", JANUARY)
    book.write("february.csv", FEBRUARY)
    assert book.run("january.csv", "--csv", "auto", "--account", CHECKING, "--apply").exit_code == 0

    preview = book.run("february.csv", "--csv", "decimal=comma", json_output=False)
    applied = book.run("february.csv", "--apply", json_output=False)

    assert re.search(rf"^\+  {CHECKING} +-1234 EUR$", preview.stdout, re.MULTILINE), preview.output
    assert applied.exit_code == 0, applied.output
    assert re.search(rf"^  {CHECKING} +-1234 EUR$", book.ledger.read_text(), re.MULTILINE), applied.output
    assert (
        "Updated remembered settings for february.csv: --csv decimal=comma. A flag-free run of this header now uses "
        "them." in preview.stderr
    )
    assert "decimal=comma" in applied.stderr


@pytest.mark.parametrize(
    ("remembered", "content", "typed", "stored", "said"),
    [
        ("", FEBRUARY, "decimal=comma", "decimal=comma", "--csv decimal=comma"),
        (",decimal=comma", FEBRUARY, "decimal=point", "decimal=point", "--csv decimal=point (was decimal=comma)"),
        ("", TITLED, "skip=1", "skip=1", "--csv skip=1"),
        (",skip=1", JUNE, "skip=0", "skip=0", "--csv skip=0 (was skip=1)"),
        ("", f"{HEADER}2025-02-14;Café;-1,00\n".encode("cp1252"), "encoding=cp1252", "encoding=cp1252", None),
        (",encoding=cp1252", f"{HEADER}2025-02-14;Café;-1,00\n", "encoding=utf-8", "encoding=utf-8", None),
        (
            ",decimal=point",
            f"Bank export\n{FEBRUARY}",
            "skip=1,decimal=comma",
            "decimal=comma,skip=1",
            "--csv decimal=comma,skip=1 (was decimal=point)",
        ),
        ("", FEBRUARY, "decimal=comma,sign=ledger", "decimal=comma", "--csv decimal=comma"),
        ("", FEBRUARY, "delimiter=semicolon", None, "--delimiter ';'"),
        ("", FEBRUARY, "delimiter=semicolon,decimal=comma", "decimal=comma", "--csv decimal=comma, --delimiter ';'"),
    ],
    ids=lambda value: value if isinstance(value, str) and "\n" not in value else "",
)
def test_keys_typed_alone_are_what_a_run_without_flags_replays(
    book: Book, remembered: str, content: str | bytes, typed: str, stored: str | None, said: str | None
) -> None:
    rules = book.folder / "rules.toml"
    rules.write_text('[[rule]]\nmatch = "rent"\naccount = "Expenses:Rent"\n')
    kept = ("--rules", str(rules), "--default-account", "Expenses:Food", "--date-format", "%Y-%m-%d")
    first = f"Bank export\n{JANUARY}" if "skip=1" in remembered else JANUARY
    book.choose(
        first if "point" not in remembered else first.replace("12,50", "12.50"), *kept, spec=COLUMNS + remembered
    )
    before = book.entry()
    book.write("next.csv", content)

    preview = book.ok("next.csv", "--csv", typed)
    again = book.ok("next.csv")
    applied = book.ok("next.csv", "--apply")

    assert rows(preview) == rows(again) == rows(applied)
    assert applied["written"] == 1
    note = f"Updated remembered settings for next.csv: {said or f'--csv {typed}'}"
    assert [text.startswith(note) for text in updates(preview)] == [True], preview["notes"]
    assert not updates(again) and not updates(applied)
    after = book.entry()
    assert after["mapping"] == (f"{COLUMNS},{stored}" if stored else COLUMNS + remembered)
    assert after["delimiter"] == (";" if "delimiter" in typed else None)
    for setting in ("rules", "default_account", "date_format"):
        assert after[setting] == before[setting] is not None
    for run in (preview, again, applied):
        for key in ("decimal", "encoding", "skip"):
            value = dict(part.split("=") for part in (stored or "").split(",") if part).get(key)
            assert run["remembered"][key] == (
                int(value) if key == "skip" and value else value or run["remembered"][key]
            )


def test_the_next_month_uses_the_key_and_its_refusal_names_the_way_back(book: Book) -> None:
    book.choose(JANUARY)
    book.write("february.csv", FEBRUARY)
    book.write("march.csv", MARCH)
    book.write("point.csv", f"{HEADER}2025-06-14;Cinema;-40.10\n")
    book.ok("february.csv", "--csv", "decimal=comma,sign=ledger")

    assert rows(book.ok("march.csv")) == [(CHECKING, "2025-03-14", "Rent", "-2345 EUR")], "sign is the file's own"
    assert rows(book.ok("february.csv")) == [(CHECKING, "2025-02-14", "Rent", "1234 EUR")]
    refusal = book.refused("point.csv")
    assert refusal == (
        "Row 1 (line 2): cannot parse amount '-40.10' in column 'Amount' with a decimal comma, as --csv decimal=comma "
        "says to. Pass --csv decimal=point if this file writes a decimal point."
    )
    back = book.ok("point.csv", "--csv", "decimal=point")
    assert "--csv decimal=point (was decimal=comma)" in updates(back)[0]
    assert rows(book.ok("point.csv", "--apply")) == rows(back) == [(CHECKING, "2025-06-14", "Cinema", "-40.10 EUR")]


def test_a_refused_decimal_keeps_what_was_typed_beside_it(book: Book) -> None:
    book.choose(JANUARY)
    book.write("point.csv", f"Bank export\n{HEADER}2025-06-14;Cinema;-40.10\n")

    typed = book.refused("point.csv", "--csv", "decimal=comma,sign=ledger,skip=1")
    whole = book.refused("point.csv", "--csv", f"{COLUMNS},decimal=comma,skip=1", "--account", SAVINGS)

    assert typed.endswith("Pass --csv decimal=point,sign=ledger,skip=1 if this file writes a decimal point.")
    assert whole.endswith("Write decimal=point in its place, or leave it out so bea reads the column.")
    followed = book.ok("point.csv", "--csv", "decimal=point,sign=ledger,skip=1")
    assert rows(followed) == [(CHECKING, "2025-06-14", "Cinema", "40.10 EUR")]


@pytest.mark.parametrize(
    "args",
    [
        ("--csv", "decimal=comma"),
        ("--csv", "decimal=comma,encoding=ebcdic"),
        ("--csv", "skip=9"),
        ("--csv", "decimal=point,skip=0", "--default-account", "Expenses:Typo", "--apply"),
    ],
    ids=["refused rows", "bad key", "no header there", "refused write"],
)
def test_keys_typed_on_a_run_that_failed_change_nothing(book: Book, args: tuple[str, ...]) -> None:
    book.choose(JANUARY)
    book.write("point.csv", f"{HEADER}2025-06-14;Cinema;-40.10\n")
    before = book.record().read_bytes(), book.ledger.read_bytes()

    failed = book.run("point.csv", *args)

    assert failed.exit_code != 0
    assert (book.record().read_bytes(), book.ledger.read_bytes()) == before
    assert "Updated remembered settings" not in failed.output


def test_an_apply_rejected_for_review_leaves_the_keys_unsaved(book: Book) -> None:
    book.choose(FEBRUARY)
    book.ledger.write_text(
        f'{LEDGER}2025-02-14 * "Rent"\n  {CHECKING}  -1234 EUR\n  Expenses:Rent  1234 EUR\n', encoding="utf-8"
    )
    book.write("february.csv", FEBRUARY)
    before = book.record().read_bytes()

    result = book.run("february.csv", "--csv", "decimal=comma", "--apply")

    assert result.exit_code == 4, result.output
    assert book.record().read_bytes() == before


def test_a_detected_convention_and_a_repeated_key_are_not_saved(book: Book) -> None:
    book.choose(JANUARY, spec=f"{COLUMNS},decimal=comma")
    book.write("february.csv", FEBRUARY)
    same = book.ok("february.csv", "--csv", "decimal=comma")
    assert not updates(same) and book.entry()["mapping"] == f"{COLUMNS},decimal=comma"

    book.choose(JANUARY)
    book.write("june.csv", JUNE)
    assert rows(book.ok("june.csv", "--csv", "sign=bank")) == [(CHECKING, "2025-06-14", "Bakery", "-22.00 EUR")]
    assert book.entry()["mapping"] == COLUMNS


def test_a_skip_typed_for_one_export_keeps_the_others_readable(book: Book) -> None:
    book.choose(JANUARY)
    book.write("june.csv", JUNE)
    book.write("titled.csv", TITLED)
    book.write("may.csv", TITLED_MAY)
    plain = rows(book.ok("june.csv"))

    titled = book.ok("titled.csv", "--csv", "skip=1")
    assert rows(book.ok("may.csv")) == [(CHECKING, "2025-05-14", "Bakery", "-21.00 EUR")], "the next month has it too"
    june = book.ok("june.csv")

    assert rows(june) == plain == [(CHECKING, "2025-06-14", "Bakery", "-22.00 EUR")]
    assert (
        "The remembered --csv skip=1 does not fit june.csv; read it with skip=0, as an earlier export was."
        in (june["notes"])
    )
    assert june["remembered"]["skip"] == 0
    assert book.entry()["mapping"] == f"{COLUMNS},skip=1", "one entry, and fitting a file changes no setting"
    # The way back is remembered too, and leaves the titled export readable in turn.
    assert "(was skip=1)" in updates(book.ok("june.csv", "--csv", "skip=0"))[0]
    assert rows(book.ok("titled.csv", "--apply")) == rows(titled)
    assert rows(book.ok("june.csv", "--apply")) == plain


def test_a_skip_never_replaced_is_not_tried_at_the_first_line(book: Book) -> None:
    """Two banks that write one header row are told apart by the lines above it, as before (w5/758)."""
    book.choose(TITLED, spec=f"{COLUMNS},skip=1", account=SAVINGS)
    book.choose(JANUARY)
    book.write("june.csv", JUNE)
    book.write("may.csv", TITLED_MAY)

    assert rows(book.ok("june.csv")) == [(CHECKING, "2025-06-14", "Bakery", "-22.00 EUR")]
    assert rows(book.ok("may.csv")) == [(SAVINGS, "2025-05-14", "Bakery", "-21.00 EUR")]


def test_a_skip_typed_for_one_account_claims_no_export_of_another(book: Book) -> None:
    book.choose(JANUARY)
    book.choose(JANUARY, account=SAVINGS)
    book.write("titled.csv", TITLED)
    book.write("may.csv", TITLED_MAY)
    book.write("june.csv", JUNE)
    several = f"This CSV header matches multiple source accounts: {CHECKING}, {SAVINGS}."
    assert book.refused("titled.csv", "--csv", "skip=1").startswith(several)
    savings = book.entry(SAVINGS)

    typed = book.ok("titled.csv", "--csv", "skip=1,decimal=comma", "--account", CHECKING)

    assert book.entry(SAVINGS) == savings, "only the entry of the account in use changes"
    assert book.entry()["mapping"] == f"{COLUMNS},decimal=comma,skip=1"
    # Before, each of these was refused. With the skip saved, one entry alone fits them.
    for name in ("titled.csv", "may.csv", "june.csv"):
        assert book.refused(name).startswith(several)
    assert rows(book.ok("titled.csv", "--account", CHECKING)) == rows(typed)
    assert rows(book.ok("june.csv", "--account", CHECKING)) == [(CHECKING, "2025-06-14", "Bakery", "-22.00 EUR")]
    assert book.refused("may.csv", "--account", SAVINGS).endswith("Pass --csv skip=1 to start there.")
    assert rows(book.ok("may.csv", "--csv", "skip=1", "--account", SAVINGS))[0][0] == SAVINGS


def test_a_skip_past_the_header_row_leaves_one_reading_for_the_account(book: Book) -> None:
    """Mapped by name and by position, one account's two entries were refused as "multiple source accounts"."""
    book.write("january.csv", JANUARY)
    book.ok("january.csv", "--csv", COLUMNS, "--account", CHECKING)
    book.choose(BARE, spec=POSITIONS)
    book.write("june.csv", JUNE)
    book.write("other.csv", MARCH)
    book.write("august.csv", BARE_AUGUST)

    by_position = book.ok("june.csv", "--csv", "skip=1")

    assert POSITIONS in by_position["remembered"]["mapping"]
    assert "header=none" not in book.ok("january.csv")["remembered"]["mapping"], "the way it was last read"
    assert "header=none" in book.ok("other.csv")["remembered"]["mapping"], "a run without flags chooses nothing"
    assert rows(book.ok("june.csv")) == rows(by_position) == [(CHECKING, "2025-06-14", "Bakery", "-22.00 EUR")]
    assert rows(book.ok("june.csv", "--account", CHECKING)) == rows(by_position)
    book.ok("june.csv", "--csv", COLUMNS, "--account", CHECKING)
    assert "header=none" not in book.ok("june.csv")["remembered"]["mapping"]
    # No header row says how much to skip here, so the run says what the skip leaves out.
    august = book.ok("august.csv")
    assert [row[2] for row in rows(august)] == ["Butcher"]
    assert (
        "The remembered --csv skip=1 leaves out line 1 of august.csv (2025-08-14, Bakery, -33,00), which reads as a "
        "transaction. Pass --csv skip=0 to import it." in august["notes"]
    )
    typed = book.ok("august.csv", "--csv", "skip=1")
    assert rows(typed) == rows(august) and not any("leaves out" in note for note in typed["notes"])
    assert [row[2] for row in rows(book.ok("august.csv", "--csv", "skip=0"))] == ["Bakery", "Butcher"]
    assert [row[2] for row in rows(book.ok("august.csv", "--apply"))] == ["Bakery", "Butcher"]


def test_header_none_typed_alone_keeps_the_positions(book: Book) -> None:
    book.choose(BARE, spec=POSITIONS)
    book.write("august.csv", BARE_AUGUST)
    book.write("titled.csv", f"Bank export\n{BARE_AUGUST}")

    alone = book.ok("august.csv", "--csv", "header=none")
    assert not updates(alone) and rows(book.ok("august.csv")) == rows(alone)
    beside = book.ok("titled.csv", "--csv", "header=none,skip=1")

    assert len(rows(beside)) == 2
    assert rows(book.ok("titled.csv", "--apply")) == rows(beside)
    assert [entry["mapping"] for entry in book.entries()] == [f"{POSITIONS},skip=1"]


IMPORTER = """
import csv
import datetime
from decimal import Decimal

from beancount.core.amount import Amount
from beancount.core.data import Posting, Transaction, new_metadata


class Statement:
    name = "statement"

    def identify(self, filepath):
        return True

    def account(self, filepath):
        return "Assets:Checking"

    def extract(self, filepath, existing):
        with open(filepath, newline="") as stream:
            rows = [row for row in csv.reader(stream, delimiter=";") if row[0].startswith("2025-")]
        return [self.entry(filepath, row) for row in rows]

    def entry(self, filepath, row):
        number = Decimal(row[2].replace(",", "."))
        postings = [
            Posting("Assets:Checking", Amount(number, "EUR"), None, None, None, None),
            Posting("Expenses:Rent", Amount(-number, "EUR"), None, None, None, None),
        ]
        date = datetime.date.fromisoformat(row[0])
        return Transaction(new_metadata(filepath, 0), date, "*", None, row[1], frozenset(), frozenset(), postings)


CONFIG = [Statement()]
"""


def test_keys_typed_over_an_importers_header_row_are_saved_with_the_mapping(book: Book) -> None:
    importer = book.folder / book.write("typed_keys_importers.py", IMPORTER)
    book.choose(JANUARY)
    book.write("february.csv", FEBRUARY)
    book.write("march.csv", MARCH)
    book.ok("february.csv", "--config", str(importer))
    assert book.ok("march.csv")["config_source"] == "remembered"

    typed = book.ok("february.csv", "--csv", "decimal=comma")

    assert rows(typed) == rows(book.ok("february.csv")) == [(CHECKING, "2025-02-14", "Rent", "-1234 EUR")]
    assert any("now reads this header row" in note and "with this column mapping" in note for note in typed["notes"])
    assert updates(typed)
    assert book.ok("march.csv")["config_source"] == "remembered", "the way march.csv was last read"
    back = book.ok("march.csv", "--config", str(importer))
    assert f"--csv {COLUMNS},decimal=comma --account {CHECKING}" in " ".join(back["notes"])


def test_a_record_of_an_earlier_release_takes_a_key_and_keeps_its_shape(book: Book) -> None:
    """Releases through 0.5.0 read `mapping`, `delimiter` and the options, and ignore what else an entry holds."""
    book.choose(JANUARY)
    older = {key: value for key, value in book.entry().items() if key not in ("files", "importer", "skips")}
    older["mapping"] = f"{COLUMNS},delimiter=';'"  # As a record from before w5/077 has it.
    book.record().write_text(json.dumps({"sources": [older]}))
    book.write("february.csv", FEBRUARY)
    book.write("titled.csv", TITLED)

    assert rows(book.ok("february.csv", "--csv", "decimal=comma")) == rows(book.ok("february.csv"))
    book.ok("titled.csv", "--csv", "skip=1")

    entry = book.entry()
    assert set(older) <= set(entry) and set(entry) - set(older) == {"files", "importer", "skips"}
    assert entry["mapping"] == f"{COLUMNS},delimiter=';',decimal=comma,skip=1"
    entry["skips"] = ["1", None, -2, True, 0]
    book.record().write_text(json.dumps({"sources": [entry]}))
    book.write("june.csv", JUNE)
    assert rows(book.ok("june.csv")) == [(CHECKING, "2025-06-14", "Bakery", "-22.00 EUR")]
