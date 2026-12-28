"""A title line above a `;`, tab or `|` header row no longer hides that row from the refusal (w1/747).

The separator was settled on before the header was looked for. A title of one
cell has none to agree on, so the file was searched as one column: the refusal
listed the title as the file's columns, or said the header row "lacks" `Date`,
where the same file with commas was told the line and `--csv skip=1`. Each test
reads the command out of the refusal and runs it.
"""

from __future__ import annotations

import json
import re
import shlex
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from cli.main import app

runner = CliRunner()

ACCOUNT = "Assets:Checking"
LEDGER = f'option "operating_currency" "EUR"\n2025-01-01 open {ACCOUNT} EUR\n2025-01-01 open Expenses:Uncategorized\n'
WHOLE = "date=Date,amount=Amount,narration=Description"
TABLE = "Date;Description;Amount\n2025-04-14;Greengrocer;-20,00\n2025-04-15;Rent;-900,00\n"
COMMAS = TABLE.replace(",", ".").replace(";", ",")
TABS = TABLE.replace(";", "\t")
ROWS = [("Greengrocer", "-20.00 EUR"), ("Rent", "-900.00 EUR")]


class Book:
    def __init__(self, folder: Path) -> None:
        self.folder, self.ledger = folder, folder / "main.bean"
        self.ledger.write_text(LEDGER)

    def write(self, text: str, encoding: str = "utf-8") -> None:
        (self.folder / "bank.csv").write_bytes(text.encode(encoding))

    def run(self, *args: str) -> Any:
        source = str(self.folder / "bank.csv")
        command = ["--json", "--no-input", "--file", str(self.ledger), "import", source, "--account", ACCOUNT, *args]
        return runner.invoke(app, command)

    def refusal(self, *args: str) -> str:
        result = self.run(*args)
        assert result.exit_code == 2, result.output
        assert self.ledger.read_text() == LEDGER
        return str(json.loads(result.stderr)["error"]["message"])

    def rows(self, *args: str) -> list[tuple[str, str]]:
        result = self.run(*args)
        assert result.exit_code == 0, result.output
        return [(row["narration"], row["amount"]) for row in json.loads(result.stdout)["data"]["rows"]]


@pytest.fixture
def book(tmp_path: Path) -> Book:
    return Book(tmp_path)


def printed(message: str, **columns: str) -> str:
    """The last `--csv` value in the refusal as a shell passes it, each `role=COLUMN` filled in."""
    word = re.findall(r"--csv ((?:'[^']*'|[^\s'])+)", message)[-1]
    lexer = shlex.shlex(word.rstrip("."), posix=True, punctuation_chars=True)
    lexer.whitespace_split = True
    (value,) = list(lexer)  # A `;` or `|` outside quotes would end the command there.
    for role, column in columns.items():
        value = value.replace(f"{role}=COLUMN", f"{role}={column}")
    assert "COLUMN" not in value, message
    return value


@pytest.mark.parametrize(
    ("text", "line", "skip"),
    [
        (f"Statement April\n{TABLE}", 2, 1),
        (f"Statement April\n{TABS}", 2, 1),
        (f"Statement April\n{TABLE.replace(';', '|')}", 2, 1),
        (f"Statement April\n{TABLE.replace(',', '.')}", 2, 1),
        (f"Statement, April\n{TABLE}", 2, 1),
        (f'"Statement; April"\n{TABLE}', 2, 1),
        (f"Account;DE00\nStatement April\n{TABS}", 3, 2),
        (f"Account;DE00\n{COMMAS}", 2, 1),
        (f"Savings account\nStatement April\nPrinted 30.04.2025\n{TABLE}", 4, 3),
        (f"Statement April\n\n{TABLE}", 3, 2),
        ("Statement April\n" + re.sub(r"[^;\n]+", r'"\g<0>"', TABLE), 2, 1),
        # As they were.
        (f"Statement April\n{COMMAS}", 2, 1),
        (f"Statement April;\n{TABLE}", 2, 1),
    ],
    ids=[
        "semicolon",
        "tab",
        "pipe",
        "decimal-point",
        "title-with-a-comma",
        "quoted-title",
        "two-mixed-titles",
        "semicolon-title-over-commas",
        "three-titles",
        "blank-line-between",
        "quoted-cells",
        "comma",
        "two-cell-title",
    ],
)
def test_the_header_row_under_a_title_is_named_with_the_skip_that_imports_it(
    book: Book, text: str, line: int, skip: int
) -> None:
    book.write(text)

    assert book.refusal("--csv", "auto") == (
        f"Cannot read a column mapping from line 1 of bank.csv: line {line} looks like the header row. "
        f"Pass --csv skip={skip} to start there."
    )
    assert book.refusal().endswith(
        f"Line {line} of bank.csv looks like the header row. Pass --csv skip={skip} to start there."
    )
    assert book.refusal("--csv", WHOLE) == (
        "The mapping names column 'Date' for date, which bank.csv's header lacks — but bank.csv has 'Date' on line "
        f"{line}. Pass --csv skip={skip} to start the header there."
    )
    assert book.rows("--csv", f"{WHOLE},skip={skip}") == ROWS
    assert book.rows("--csv", f"skip={skip}") == ROWS


def test_a_header_only_the_transaction_below_it_shows_is_listed_with_its_columns(book: Book) -> None:
    book.write("Umsatzanzeige\nBuchung;Verwendungszweck;Betrag\n14.04.2025;Miete;-900,00\n")
    columns = "Its columns are: Buchung, Verwendungszweck, Betrag"
    name_them = f"Name them with --csv date=COLUMN,amount=Betrag,narration=Verwendungszweck,skip=1 --account {ACCOUNT}."

    auto = book.refusal("--csv", "auto")
    assert auto.endswith(f"line 2 looks like the header row. {columns} (delimiter ';'). {name_them}")
    assert book.refusal().endswith(f"Line 2 of bank.csv looks like the header row. {columns}. {name_them}")
    assert book.rows("--csv", printed(auto, date="Buchung")) == [("Miete", "-900.00 EUR")]


def test_the_typed_keys_stay_beside_the_skip(book: Book) -> None:
    book.write(f"Kontoauszug für April\n{TABLE}", "cp1252")

    line = printed(book.refusal("--csv", "encoding=cp1252,sign=ledger"))
    assert line == "encoding=cp1252,sign=ledger,skip=1"
    owed = [(name, amount.replace("-", "")) for name, amount in ROWS]
    assert book.rows("--csv", line) == owed
    whole = printed(book.refusal("--csv", f"{WHOLE},encoding=cp1252,sign=ledger"))
    assert "date=Date" in whole and "skip=1" in whole
    assert book.rows("--csv", whole) == owed


def test_a_whole_mapping_is_not_printed_with_the_separator_of_the_title(book: Book) -> None:
    """The title splits on `;` and the table on `,`: naming the title's would read the table as one column."""
    book.write(f"Account;DE00\n{COMMAS}")

    line = printed(book.refusal("--csv", f"{WHOLE},decimal=point"))

    assert "delimiter=" not in line
    assert book.rows("--csv", line) == ROWS


@pytest.mark.parametrize("title", ["", "Statement April\n"], ids=["no-title", "title"])
def test_the_separator_is_named_when_the_skip_alone_would_read_another(book: Book, title: str) -> None:
    """Each line holds one comma and only the rows end in `;`, so detection takes the comma."""
    book.write(
        f"{title}Date;Description;Amount;Balance, EUR\n"
        "2025-04-14;Greengrocer;-20,00;100;\n2025-04-15;Rent;-900,00;-800;\n"
    )
    line, keys = (2, "delimiter=';',skip=1") if title else (1, "delimiter=';'")

    auto = book.refusal("--csv", "auto")
    assert auto == (
        f"Cannot read a column mapping from line 1 of bank.csv: read as semicolon-separated, line {line} looks like "
        f"the header row. Pass --csv {keys} to start there."
    )
    assert book.refusal().endswith(
        f"Read as semicolon-separated, line {line} of bank.csv looks like the header row. Pass --csv {keys} to start "
        "there."
    )
    mapping = book.refusal("--csv", WHOLE)
    assert f"but bank.csv has 'Date' on line {line}, read as semicolon-separated. Pass --csv " in mapping
    assert book.rows("--csv", printed(auto)) == ROWS
    assert book.rows("--csv", f"{WHOLE},{printed(mapping)}") == ROWS


def test_the_line_naming_every_mapped_column_goes_before_a_title_naming_one(book: Book) -> None:
    book.write(f"Bank;DE00\nDate;2025-04-30\n{TABLE}")

    assert "has 'Date' on line 3. Pass --csv skip=2 to start the header there." in book.refusal("--csv", WHOLE)


def test_a_misspelled_column_does_not_hide_the_header_row(book: Book) -> None:
    book.write(f"Statement April\n{TABLE}")

    message = book.refusal("--csv", WHOLE.replace("=Amount", "=Amuont"))
    assert "has 'Date' on line 2. Pass --csv skip=1 to start the header there." in message


@pytest.mark.parametrize(
    ("text", "args", "message"),
    [
        (
            "Statement April\nDate;2025-04-30\n2025-04-14;Rent;-900,00\n",
            ("--csv", WHOLE),
            "which bank.csv's header row (line 1) lacks.",
        ),
        (
            "Statement April\n2025-04-14;Rent;-900,00\n",
            ("--csv", "auto"),
            "Its columns are: Statement April. Name them with",
        ),
        (
            '2025-04-14,"Rent; flat 2; April","-900,00"\n2025-04-15,"Shop; Bar; Inn","-20,00"\n',
            ("--csv", "auto"),
            "looks like it has no header row, since line 1 ",
        ),
        ("Notes\none\ntwo\n", ("--csv", "auto"), "Its columns are: Notes. Name them with"),
        ("Dear customer, hello.\n\nThanks; bye.\n", (), "Its columns are: Dear customer, hello.. Name them with"),
        # A typed separator is the only one tried.
        (
            f"Statement April\n{TABLE}",
            ("--csv", "delimiter=comma"),
            "Its columns are: Statement April. Name them with",
        ),
        (
            f"Statement April\n{TABLE}",
            ("--csv", WHOLE, "--delimiter", ","),
            "which bank.csv's header row (line 1) lacks.",
        ),
    ],
    ids=["title-naming-a-column", "title-only", "no-header-row", "one-column", "letter", "typed-key", "typed-flag"],
)
def test_no_header_row_is_claimed_where_none_was_found(
    book: Book, text: str, args: tuple[str, ...], message: str
) -> None:
    book.write(text)

    refused = book.refusal(*args)
    assert message in refused
    assert "skip=" not in refused


def test_the_first_of_two_tables_is_named(book: Book) -> None:
    book.write(f"Statement April\n{TABLE.replace(';', '|')}\nDetails\n{TABLE}")

    assert book.refusal("--csv", "auto").endswith("line 2 looks like the header row. Pass --csv skip=1 to start there.")
    assert "has 'Date' on line 2. Pass --csv skip=1 to start the header there." in book.refusal("--csv", WHOLE)


def test_a_table_bea_reads_is_named_before_one_it_does_not(book: Book) -> None:
    """`skip=` alone imports the second table; the first one's `Buchung` is no date name."""
    book.write(f"Statement April\nBuchung|Verwendungszweck|Betrag\n14.04.2025|Miete|-900,00\nDetails\n{TABLE}")

    auto = book.refusal("--csv", "auto")
    assert auto.endswith("line 5 looks like the header row. Pass --csv skip=4 to start there.")
    assert book.rows("--csv", printed(auto)) == ROWS


def test_rows_that_hold_a_column_name_do_not_each_read_the_file_again(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from cli import csv_mapper

    source = tmp_path / "memo.csv"
    source.write_text("Statement April\nWhen;What;HowMuch\n" + "2025-04-14;Memo;-20,00\n" * 200)
    reads: list[int] = []
    whole = csv_mapper.direction_word_columns
    monkeypatch.setattr(
        csv_mapper, "direction_word_columns", lambda *args, **kwargs: (reads.append(1), whole(*args, **kwargs))[1]
    )

    found = csv_mapper.find_header_record(source, delimiter=None, encoding="utf-8")
    assert found is not None and (found.skip, found.reads) == (1, False)
    assert reads == []
