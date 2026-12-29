"""A mistake in the remembered rules file stops the import; it never costs the rules (w1/785).

A flag-free import took a missing quote for a lost file: it imported the month
without any rule, exit 0, and forgot the path, so the runs after the quote was
put in had no rules either.
"""

from __future__ import annotations

import json
import os
import re
import shlex
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from click.testing import Result
from typer.testing import CliRunner

from cli.main import app
from tests.conftest import write_ofx

runner = CliRunner()

CHECKING, SAVINGS = "Assets:Checking", "Assets:Savings"
LEDGER = 'option "operating_currency" "USD"\n' + "".join(
    f"2025-01-01 open {name}\n"
    for name in (
        CHECKING,
        SAVINGS,
        "Expenses:Fees",
        "Expenses:Food",
        "Expenses:Transport",
        "Expenses:Uncategorized",
        "Expenses:Utilities",
    )
)
RULES = (
    '[[rule]]\nmatch = "grocer"\naccount = "Expenses:Food"\n\n'
    '[[rule]]\nmatch = "shell"\naccount = "Expenses:Transport"\n'
)
WATER = '\n[[rule]]\nmatch = "city water"\naccount = "Expenses:Utilities"\n'
FEBRUARY = "2026-02-03,Grocer,-32.00\n2026-02-14,SHELL 44,-41.00\n2026-02-15,CITY WATER,-15.00\n"
SORTED = ["Expenses:Food", "Expenses:Transport", "Expenses:Utilities"]


@pytest.fixture
def book(tmp_path: Path, bea_config_dir: Path) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)
    (tmp_path / "jan.csv").write_text("Date,Description,Amount\n2026-01-14,SHELL 44,-40.00\n")
    (tmp_path / "feb.csv").write_text("Date,Description,Amount\n" + FEBRUARY)
    (tmp_path / "rules.toml").write_text(RULES)
    return ledger


def _run(book: Path, export: str, *args: str, structured: bool = False) -> Result:
    flags = ["--json"] if structured else []
    return runner.invoke(app, [*flags, "--no-input", "--file", str(book), "import", str(book.parent / export), *args])


def _data(result: Result) -> dict[str, Any]:
    assert result.exit_code == 0, result.output
    return json.loads(result.stdout)["data"]


def _error(result: Result) -> str:
    assert result.exit_code == 2, result.output
    assert result.stdout == ""
    error = json.loads(result.stderr)["error"]
    assert error["category"] == "usage"
    return error["message"]


def _seed(book: Path, *args: str, account: str = CHECKING) -> None:
    """The first import, which chooses the rules file."""
    _data(
        _run(book, "jan.csv", "--account", account, "--rules", str(book.parent / "rules.toml"), *args, structured=True)
    )


def _memory(config: Path) -> dict[str, bytes]:
    return {str(file): file.read_bytes() for file in sorted(config.rglob("importers/*.json"))}


def _entries(config: Path) -> dict[str, dict[str, Any]]:
    """The remembered settings per account."""
    (record,) = config.glob("importers/csv-*.json")
    return {entry["account"]: entry for entry in json.loads(record.read_text())["sources"]}


def _counters(data: dict[str, Any]) -> list[str]:
    return [name for row in data["rows"] for name in row["accounts"] if name.startswith("Expenses:")]


def _way_on(message: str) -> list[str]:
    printed = re.search(r"To import without rules, pass (.*?); bea then forgets the file", message)
    assert printed is not None, message
    return shlex.split(printed[1])


def _text(text: str) -> Callable[[Path], object]:
    return lambda rules: rules.write_text(text, encoding="utf-8")


MISTAKES: dict[str, tuple[Callable[[Path], object], str]] = {
    "quote": (_text(RULES + WATER.replace('Utilities"', "Utilities")), "(at line 11, column 30)"),
    "regex": (_text(RULES + WATER.replace("city water", "costco (")), "Rule 3 has an invalid regex 'costco ('"),
    "unknown key": (_text(RULES + WATER + 'field = "payee"\n'), "rule 3 has unknown key 'field'"),
    "unknown table": (_text(RULES + WATER.replace("[[rule]]", "[[rules]]")), "did you mean [[rule]]?"),
    "key twice": (_text(RULES + WATER + 'account = "Expenses:Food"\n'), "Cannot overwrite a value (at line 12"),
    "no match": (_text(RULES + '\n[[rule]]\naccount = "Expenses:Food"\n'), "Rule 3 must be { match ="),
    "account name": (_text(RULES + WATER.replace("Utilities", "utilities")), "Rule 3: Invalid account"),
    "empty": (_text(""), "must hold a [[rule]] list"),
    "Latin-1": (
        lambda rules: rules.write_bytes((RULES + WATER + "# café\n").encode("latin-1")),
        "as UTF-8: invalid continuation byte at byte",
    ),
}


@pytest.mark.parametrize("name", MISTAKES)
def test_a_mistake_stops_the_import_until_it_is_corrected(book: Path, bea_config_dir: Path, name: str) -> None:
    mistake, told = MISTAKES[name]
    rules = book.parent / "rules.toml"
    _seed(book, "--apply")
    books, memory = book.read_bytes(), _memory(bea_config_dir)
    mistake(rules)

    preview = _error(_run(book, "feb.csv", structured=True))
    applied = _run(book, "feb.csv", "--account", CHECKING, "--apply")
    typed = _error(
        _run(book, "feb.csv", "--csv", "auto", "--account", CHECKING, "--rules", str(rules), structured=True)
    )

    # Where the mistake is, as a typed file is told it, and then what a typed file needs no word on.
    assert str(rules) in preview and told in preview
    cause, _, way_on = preview.partition(" The settings remembered from jan.csv name this rules file. ")
    assert cause == typed
    assert "Fix it, then run the same command again: bea still remembers it." in way_on
    assert way_on.endswith("Nothing was written.")
    assert applied.exit_code == 2, applied.output
    assert applied.stdout == ""
    assert f"Error: {preview}" in applied.stderr
    assert "importing without rules" not in applied.stderr
    assert book.read_bytes() == books
    assert _memory(bea_config_dir) == memory

    rules.write_text(RULES + WATER)
    assert _counters(_data(_run(book, "feb.csv", "--apply", structured=True))) == SORTED


@pytest.mark.skipif(os.name == "nt" or os.geteuid() == 0, reason="needs a mode that keeps this user out")
@pytest.mark.parametrize("closed", ["file", "folder"])
def test_a_file_without_permission_stops_the_import_too(book: Path, bea_config_dir: Path, closed: str) -> None:
    folder = book.parent / "rules"
    folder.mkdir()
    rules = (book.parent / "rules.toml").rename(folder / "rules.toml")
    _data(_run(book, "jan.csv", "--account", CHECKING, "--rules", str(rules), structured=True))
    memory = _memory(bea_config_dir)
    barred = rules if closed == "file" else folder
    barred.chmod(0)
    try:
        message = _error(_run(book, "feb.csv", structured=True))
    finally:
        barred.chmod(0o755)

    assert f"Cannot read rules file {rules}: [Errno 13] Permission denied" in message
    assert "bea still remembers it" in message
    assert _memory(bea_config_dir) == memory
    assert _counters(_data(_run(book, "feb.csv", structured=True)))[:2] == SORTED[:2]


def _folder(rules: Path) -> None:
    rules.unlink()
    rules.mkdir()


def _dangling(rules: Path) -> None:
    rules.unlink()
    rules.symlink_to(rules.with_name("elsewhere.toml"))


@pytest.mark.parametrize(
    ("lose", "told"),
    [(Path.unlink, "does not exist"), (_folder, "is a directory"), (_dangling, "is a broken symbolic link")],
    ids=["missing", "folder", "dangling"],
)
def test_a_path_with_no_file_is_a_note_and_is_forgotten(
    book: Path, bea_config_dir: Path, lose: Callable[[Path], None], told: str
) -> None:
    rules = book.parent / "rules.toml"
    _seed(book)
    lose(rules)

    data = _data(_run(book, "feb.csv", structured=True))

    (note,) = [note for note in data["notes"] if note.startswith("Remembered --rules")]
    assert note.startswith(f"Remembered --rules {rules} cannot be used ({rules} {told}")
    assert note.endswith("importing without rules. Re-pass --rules to restore it.")
    assert set(_counters(data)) == {"Expenses:Uncategorized"}
    assert _entries(bea_config_dir)[CHECKING]["rules"] is None


def test_a_damaged_path_in_the_record_is_a_note(book: Path, bea_config_dir: Path) -> None:
    _seed(book)
    (record,) = bea_config_dir.glob("importers/csv-*.json")
    stored = json.loads(record.read_text())
    stored["sources"][0]["rules"] = "/rules\0.toml"
    record.write_text(json.dumps(stored))

    assert "importing without rules" in " ".join(_data(_run(book, "feb.csv", structured=True))["notes"])


def test_the_way_on_drops_the_rules_and_no_other_setting(book: Path, bea_config_dir: Path) -> None:
    """The mapping is one `--csv auto` would not read: two date columns, and a semicolon typed by hand."""
    header = "Booked on;Valued on;Text;Sum\n"
    (book.parent / "jan.csv").write_text(header + "01/02/2026;02/02/2026;SHELL 44;-40.00\n")
    (book.parent / "feb.csv").write_text(header + "03/02/2026;04/02/2026;Grocer's;-32.00\n")
    _seed(
        book,
        "--csv",
        "date=Valued on,amount=Sum,narration=Text",
        "--date-format",
        "%d/%m/%Y",
        "--default-account",
        "Expenses:Fees",
        "--delimiter",
        ";",
    )
    _seed_savings(book)
    before = _entries(bea_config_dir)
    (book.parent / "rules.toml").write_text(RULES + "[[rule")

    flags = _way_on(_error(_run(book, "feb.csv", "--account", CHECKING, structured=True)))
    data = _data(_run(book, "feb.csv", *flags, structured=True))

    assert [(row["date"], row["rule"]) for row in data["rows"]] == [("2026-02-04", "unmatched")]
    assert _counters(data) == ["Expenses:Fees"]
    after = _entries(bea_config_dir)
    changed = {key for key, value in after[CHECKING].items() if value != before[CHECKING].get(key)}
    assert changed <= {"rules", "source", "proven_date_source", "files"}
    assert after[CHECKING]["rules"] is None
    # The file is another account's too, whose path stays: only its own way on forgets it.
    assert after[SAVINGS] == before[SAVINGS]
    assert "bea still remembers it" in _error(_run(book, "feb.csv", "--account", SAVINGS, structured=True))


def _seed_savings(book: Path) -> None:
    rules = str(book.parent / "rules.toml")
    mapping = "date=Booked on,amount=Sum,narration=Text"
    _data(
        _run(
            book,
            "jan.csv",
            *("--csv", mapping, "--account", SAVINGS, "--rules", rules, "--date-format", "%d/%m/%Y"),
            structured=True,
        )
    )


@pytest.mark.parametrize("state", ["broken", "missing"])
def test_rules_typed_in_place_of_the_remembered_file_are_used(book: Path, bea_config_dir: Path, state: str) -> None:
    rules, other = book.parent / "rules.toml", book.parent / "other.toml"
    _seed(book)
    if state == "broken":
        rules.write_text(RULES + "[[rule")
    else:
        rules.unlink()
    other.write_text(RULES + WATER)

    data = _data(_run(book, "feb.csv", "--rules", str(other), structured=True))

    assert _counters(data) == SORTED
    notes = " ".join(data["notes"])
    assert f"Updated remembered settings for feb.csv: --rules {other} (was {rules})" in notes
    assert "without rules" not in notes
    assert _entries(bea_config_dir)[CHECKING]["rules"] == str(other)


def test_a_mistake_in_typed_rules_says_nothing_of_the_remembered_ones(book: Path, bea_config_dir: Path) -> None:
    other = book.parent / "other.toml"
    _seed(book)
    memory = _memory(bea_config_dir)
    other.write_text("[[rule")

    message = _error(_run(book, "feb.csv", "--rules", str(other), structured=True))

    assert str(other) in message
    assert "remember" not in message
    assert _memory(bea_config_dir) == memory


def test_csv_keys_alone_read_with_the_remembered_rules_and_stop_as_well(book: Path) -> None:
    _seed(book)
    rules = book.parent / "rules.toml"
    rules.write_text(RULES + "[[rule")

    message = _error(_run(book, "feb.csv", "--csv", "sign=ledger", structured=True))
    rules.write_text(RULES + WATER)
    fixed = _data(_run(book, "feb.csv", "--csv", "sign=ledger", structured=True))

    # The sign typed on this run is part of what the pasted line has to repeat.
    assert "sign=ledger" in _way_on(message)[1]
    assert _counters(fixed) == SORTED
    assert [row["amount"] for row in fixed["rows"]] == ["32.00 USD", "41.00 USD", "15.00 USD"]


def test_an_ofx_import_stops_and_goes_on_the_same_way(
    book: Path, bea_config_dir: Path, beangulp_engine: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    monkeypatch.delenv("BEA_ENGINE_DIR", raising=False)
    write_ofx(book.parent / "bank.ofx")
    rules = book.parent / "rules.toml"
    rules.write_text('[[rule]]\nmatch = "PEETS"\naccount = "Expenses:Food"\n')
    default = ("--default-account", "Expenses:Fees")
    first = _data(_run(book, "bank.ofx", "--account", CHECKING, "--rules", str(rules), *default, structured=True))
    assert "Expenses:Food" in _counters(first)
    books, memory = book.read_bytes(), _memory(bea_config_dir)
    good = rules.read_text()
    rules.write_text(good.replace('Food"', "Food"))

    message = _error(_run(book, "bank.ofx", "--apply", structured=True))
    # With the other settings typed as well, the rules alone come from memory, and are still told as remembered.
    assert _error(_run(book, "bank.ofx", "--account", CHECKING, *default, structured=True)) == message

    assert f"Cannot parse rules file {rules} as TOML: Illegal character" in message
    assert "The settings remembered from bank.ofx name this rules file. Fix it" in message
    assert book.read_bytes() == books
    assert _memory(bea_config_dir) == memory
    flags = _way_on(message)
    assert flags == ["--ofx", "--account", CHECKING, *default]

    rules.write_text(good)
    assert _counters(_data(_run(book, "bank.ofx", structured=True))) == _counters(first)
    # Typed rules are used, and nothing is said of the remembered file, which they replace.
    rules.unlink()
    other = book.parent / "other.toml"
    other.write_text(good)
    replaced = _data(_run(book, "bank.ofx", "--rules", str(other), structured=True))
    assert _counters(replaced) == _counters(first)
    assert "without rules" not in " ".join(replaced["notes"])

    other.write_text("[[rule")
    assert set(_counters(_data(_run(book, "bank.ofx", *flags, structured=True)))) == {"Expenses:Fees"}
    (record,) = bea_config_dir.glob("importers/ofx-*.json")
    (entry,) = json.loads(record.read_text())["accounts"]
    assert (entry["rules"], entry["default_account"]) == (None, "Expenses:Fees")
