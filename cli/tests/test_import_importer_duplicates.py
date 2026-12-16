"""A row the importer's own duplicate rule marks is reviewed, never booked silently (w1/611).

Beangulp's importer carries its duplicate rule as `cmp()` and `deduplicate()`,
which mark a row with `__duplicate__`, and `extract()` may call
`self.deduplicate` itself. `bea ingest extract -e` comments such a row out;
`bea import --config` called neither hook and dropped the mark as loader
bookkeeping, so a pending charge the posted export reworded ("PENDING GROCER"
then "Grocer Inc") was written twice with exit 0. All names and amounts below
are invented.
"""

from __future__ import annotations

import json
import textwrap
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from cli.main import app

runner = CliRunner()

LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Groceries USD
2026-01-01 open Income:Salary USD
2026-01-02 * "Employer" "Salary"
  Assets:Checking  1000.00 USD
  Income:Salary
"""
PENDING = "Date,Payee,Amount,Txid\n2026-03-15,PENDING GROCER,-20.00,T1\n"
POSTED = "Date,Payee,Amount,Txid\n2026-03-15,Grocer Inc,-20.00,T1\n2026-03-16,Deli,-7.00,T3\n"

ROWS = """
    def rows(self, filepath):
        out = []
        with open(filepath, encoding="utf-8") as f:
            for n, row in enumerate(csv.DictReader(f), start=2):
                meta = data.new_metadata(filepath, n)
                meta["txid"] = row["Txid"]
                units = Amount(Decimal(row["Amount"]), "USD")
                out.append(data.Transaction(meta, datetime.date.fromisoformat(row["Date"]), "*", row["Payee"], "",
                    frozenset(), frozenset(), [
                        data.Posting("Assets:Checking", units, None, None, None, None),
                        data.Posting("Expenses:Groceries", -units, None, None, None, None)]))
        return out
"""
HEADER = """import csv, datetime
from decimal import Decimal
from beancount.core import data
from beancount.core.amount import Amount
"""
BEANGULP = (
    HEADER
    + """import beangulp


class Bank(beangulp.Importer):
    name = "bank"

    def identify(self, filepath):
        return filepath.endswith(".csv")

    def account(self, filepath):
        return "Assets:Checking"
"""
    + ROWS
)
# The bank's reference identifies a transaction; its description changes from
# the pending to the posted export.
CMP = """
    def cmp(self, a, b):
        return a.meta.get("txid") is not None and a.meta.get("txid") == b.meta.get("txid")

    def extract(self, filepath, existing):
        return self.rows(filepath)
"""
# Beangulp's default comparator, run by the importer itself.
SELF_DEDUPLICATE = """
    def extract(self, filepath, existing):
        out = self.rows(filepath)
        self.deduplicate(out, existing)
        return out
"""
NEITHER = """
    def extract(self, filepath, existing):
        return self.rows(filepath)
"""
# No beangulp at all: an importer that only has a `deduplicate` of its own.
DUCK = (
    HEADER
    + """

class Bank:
    name = "bank"

    def identify(self, filepath):
        return filepath.endswith(".csv")

    def account(self, filepath):
        return "Assets:Checking"
"""
    + ROWS
    + """
    def extract(self, filepath, existing):
        return self.rows(filepath)

    def deduplicate(self, entries, existing):
{body}
"""
)
MARKS_KNOWN_TXIDS = """\
        known = {e.meta.get("txid") for e in existing if e.meta.get("txid")}
        for entry in entries:
            if entry.meta["txid"] in known:
                entry.meta["__duplicate__"] = True"""


def _book(tmp_path: Path, importer: str) -> Path:
    (tmp_path / "main.bean").write_text(LEDGER)
    (tmp_path / "a").mkdir()
    (tmp_path / "a" / "a.csv").write_text(PENDING)
    (tmp_path / "b").mkdir()
    (tmp_path / "b" / "b.csv").write_text(POSTED)
    (tmp_path / "bank.py").write_text(f"{importer}\nCONFIG = [Bank()]\n")
    return tmp_path / "main.bean"


def _import(book: Path, export: str, *args: str, json_output: bool = False) -> Any:
    return runner.invoke(
        app,
        [*(["--json"] if json_output else []), "--no-input", "--file", str(book), "import"]
        + [str(book.parent / export), "--config", str(book.parent / "bank.py"), *args],
    )


def _posted_preview(book: Path) -> dict[str, Any]:
    """The pending export booked, then the posted one previewed as JSON."""
    first = _import(book, "a/a.csv", "--apply")
    assert first.exit_code == 0, first.output
    assert "PENDING GROCER" in book.read_text()
    preview = _import(book, "b/b.csv", json_output=True)
    assert preview.exit_code == 0, preview.output
    return json.loads(preview.stdout)["data"]


@pytest.fixture
def beangulp(beangulp_engine: str, monkeypatch: pytest.MonkeyPatch, bea_config_dir: Path) -> None:
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    monkeypatch.delenv("BEA_ENGINE_DIR", raising=False)


def _assert_marked_row_waits(book: Path, data: dict[str, Any]) -> None:
    """Row 1 is a possible duplicate of `main.bean:9`, and only `skip` or `include` writes."""
    assert (data["ready"], data["duplicates"], data["possible_duplicates"]) == (1, 0, 1)
    marked, deli = data["rows"]
    assert (marked["status"], marked["payee"], marked["include"]) == ("possible_duplicate", "Grocer Inc", False)
    match = marked["match"]
    assert (Path(match["filename"]).name, match["lineno"], match["row"]) == ("main.bean", 9, None)
    assert marked["reason"] == f"The duplicate rule of importer bank matches the entry at {match['filename']}:9."
    assert '"PENDING GROCER"' in match["entry"]
    assert (deli["status"], deli["payee"]) == ("new", "Deli")

    before = book.read_bytes()
    refused = _import(book, "b/b.csv", "--apply")
    assert refused.exit_code == 4, refused.output
    assert "Choose --duplicates skip/include for possible duplicates." in refused.stderr
    assert book.read_bytes() == before

    skipped = _import(book, "b/b.csv", "--apply", "--duplicates", "skip")
    assert skipped.exit_code == 0, skipped.output
    text = book.read_text()
    assert "Grocer Inc" not in text and '"Deli"' in text
    assert "__duplicate__" not in text
    balance = runner.invoke(app, ["--no-input", "--file", str(book), "balance", "Checking"])
    assert balance.exit_code == 0, balance.output
    assert "973.00 USD" in balance.stdout
    assert runner.invoke(app, ["--no-input", "--file", str(book), "check"]).exit_code == 0


def test_a_row_the_importers_cmp_matches_is_a_possible_duplicate(tmp_path: Path, beangulp: None) -> None:
    book = _book(tmp_path, BEANGULP + CMP)

    _assert_marked_row_waits(book, _posted_preview(book))


def test_the_text_preview_names_the_importers_rule_and_the_entry(tmp_path: Path, beangulp: None) -> None:
    book = _book(tmp_path, BEANGULP + CMP)
    _posted_preview(book)

    preview = _import(book, "b/b.csv")

    assert preview.exit_code == 0, preview.output
    assert "bank → Assets:Checking: 1 ready, 0 exact duplicates, 1 possible duplicates" in preview.stdout
    assert "Row 1: The duplicate rule of importer bank matches the entry at " in preview.stdout
    assert "main.bean:9.\nExisting entry at " in preview.stdout


def test_include_books_the_marked_row_without_its_mark(tmp_path: Path, beangulp: None) -> None:
    book = _book(tmp_path, BEANGULP + CMP)
    _posted_preview(book)

    included = _import(book, "b/b.csv", "--apply", "--duplicates", "include")

    assert included.exit_code == 0, included.output
    text = book.read_text()
    assert "Grocer Inc" in text and '"Deli"' in text
    assert "__duplicate__" not in text


def test_an_exact_import_id_match_still_wins_over_the_importers_rule(tmp_path: Path, beangulp: None) -> None:
    """The same export again matches its own content hash: an exact duplicate, skipped."""
    book = _book(tmp_path, BEANGULP + CMP)
    _posted_preview(book)

    again = _import(book, "a/a.csv", json_output=True)

    assert again.exit_code == 0, again.output
    [row] = json.loads(again.stdout)["data"]["rows"]
    assert row["status"] == "duplicate"
    assert row["reason"].startswith("import-id csv:sha256:")


def test_an_extract_that_calls_self_deduplicate_is_honored(tmp_path: Path, beangulp: None) -> None:
    book = _book(tmp_path, BEANGULP + SELF_DEDUPLICATE)

    _assert_marked_row_waits(book, _posted_preview(book))


def test_an_importer_with_neither_hook_previews_as_before(tmp_path: Path, beangulp: None) -> None:
    """Beangulp's default comparator would match "Grocer Inc" to "PENDING GROCER"; bea does not run it."""
    book = _book(tmp_path, BEANGULP + NEITHER)

    data = _posted_preview(book)

    assert (data["ready"], data["duplicates"], data["possible_duplicates"]) == (2, 0, 0)
    assert [(row["status"], row["reason"], row["match"]) for row in data["rows"]] == [("new", None, None)] * 2


def test_a_mark_naming_no_entry_is_reviewed_with_its_reason(tmp_path: Path, bea_config_dir: Path) -> None:
    """Any importer with a `deduplicate` of its own, Beangulp or not; `True` names no entry."""
    book = _book(tmp_path, DUCK.format(body=MARKS_KNOWN_TXIDS))
    data = _posted_preview(book)

    marked = data["rows"][0]
    assert (marked["status"], marked["match"]) == ("possible_duplicate", None)
    reason = "The duplicate rule of importer bank marks this row as already in the ledger, naming no entry."
    assert marked["reason"] == reason
    preview = _import(book, "b/b.csv")
    assert f"Row 1: {reason}" in preview.stdout
    before = book.read_bytes()
    assert _import(book, "b/b.csv", "--apply").exit_code == 4
    assert book.read_bytes() == before


@pytest.mark.parametrize(
    ("body", "said"),
    [
        ('        raise ValueError("boom")', "Importer bank deduplicate() raised ValueError: boom."),
        ("        raise SystemExit(3)", "Importer bank deduplicate() called sys.exit (3);"),
    ],
    ids=["raises", "exits"],
)
def test_a_failing_deduplicate_is_named(tmp_path: Path, bea_config_dir: Path, body: str, said: str) -> None:
    book = _book(tmp_path, DUCK.format(body=textwrap.indent(f'print("checking")\n{body.strip()}', " " * 8)))
    before = book.read_bytes()

    result = _import(book, "b/b.csv", "--apply")

    assert result.exit_code == 1, result.output
    assert said in " ".join(result.stderr.split())
    assert "checking" in result.stderr
    assert book.read_bytes() == before
