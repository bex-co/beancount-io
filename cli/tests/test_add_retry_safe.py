"""A retried note, event, document or custom is reported, not appended again (w1/419).

`add price` and `add balance` answered a repeat with the existing line. The other
single-directive adds appended one more exact copy per retry, exit 0, and `bea
check` accepted every copy, so an agent retrying after a timeout or an exit 4
filled the ledger with duplicates nothing flagged.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """option "operating_currency" "USD"
include "inc/sub.bean"
include "other.bean"
2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
"""
ADDS = {
    "note": ["note", "--date", "2026-03-20", "-a", "Assets:Checking", "-m", "Called bank about fee"],
    "event": ["event", "--date", "2026-03-15", "-t", "location", "-d", "Paris"],
    "document": ["document", "--date", "2026-03-22", "-a", "Assets:Checking", "--path", "receipts/r.pdf"],
    "custom": [
        "custom",
        "--date",
        "2026-04-01",
        "-t",
        "budget",
        "-v",
        "account:Expenses:Food",
        "-v",
        "text:monthly",
        "-v",
        "amount:300.00 USD",
    ],
}


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    books = tmp_path / "books"
    (books / "receipts").mkdir(parents=True)
    (books / "inc").mkdir()
    (books / "receipts" / "r.pdf").write_text("pdf")
    (books / "inc" / "sub.bean").write_text("")
    (books / "other.bean").write_text("")
    file = books / "main.bean"
    file.write_text(LEDGER)
    return file


def _bea(ledger: Path, *args: str) -> subprocess.CompletedProcess[str]:
    tmp_path = ledger.parent.parent
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "--file", str(ledger), *args],
        env=env,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=60,
        stdin=subprocess.DEVNULL,
    )


def _added(ledger: Path, *args: str) -> dict[str, object]:
    result = _bea(ledger, "--json", "add", *args)
    assert result.returncode == 0, result.stderr
    data: dict[str, object] = json.loads(result.stdout)["data"]
    return data


def _line_of(file: Path, text: str) -> int:
    (lineno,) = [number for number, line in enumerate(file.read_text().splitlines(), start=1) if text in line]
    return lineno


@pytest.mark.parametrize("kind", ADDS)
def test_a_repeat_writes_nothing_and_names_the_first_copy(ledger: Path, kind: str) -> None:
    first = _added(ledger, *ADDS[kind])
    assert first["written"] == 1
    assert first["duplicate"] is False
    assert first["source"] is None
    written = ledger.read_bytes()
    lineno = _line_of(ledger, f" {kind} ")

    again = _bea(ledger, "add", *ADDS[kind])
    assert again.returncode == 0, again.stderr
    assert again.stdout.strip() == (f"{kind.capitalize()} already recorded at {ledger}:{lineno}; nothing was written.")
    retried = _added(ledger, *ADDS[kind])
    assert retried["written"] == 0
    assert retried["duplicate"] is True
    assert retried["source"] == {"filename": str(ledger), "lineno": lineno}
    assert retried["directive"] == first["directive"]
    assert ledger.read_bytes() == written


@pytest.mark.parametrize(
    ("kind", "option", "other"),
    [
        ("note", "-m", "Called bank about the fee"),
        ("note", "--date", "2026-03-21"),
        ("event", "-d", "Berlin"),
        ("document", "--path", "receipts/s.pdf"),
        ("custom", "-v", "amount:301 USD"),
    ],
)
def test_a_changed_field_still_writes(ledger: Path, kind: str, option: str, other: str) -> None:
    (ledger.parent / "receipts" / "s.pdf").write_text("pdf")
    assert _added(ledger, *ADDS[kind])["written"] == 1
    args = list(ADDS[kind])
    # The last occurrence: a custom's amount is its last --value.
    position = len(args) - 1 - args[::-1].index(option)
    args[position + 1] = other

    changed = _added(ledger, *args)
    assert changed["written"] == 1
    assert changed["duplicate"] is False
    assert ledger.read_text().count(f" {kind} ") == 2


def test_a_match_in_an_include_is_found_writing_into_another_file(ledger: Path) -> None:
    sub = ledger.parent / "inc" / "sub.bean"
    sub.write_text('2026-03-20 note Assets:Checking "Called bank about fee"\n')

    retried = _added(ledger, *ADDS["note"], "--into", "other.bean")
    assert retried["written"] == 0
    assert retried["source"] == {"filename": str(sub), "lineno": 1}
    assert (ledger.parent / "other.bean").read_text() == ""


def test_a_document_path_resolves_against_its_own_directives_folder(ledger: Path) -> None:
    sub = ledger.parent / "inc" / "sub.bean"
    (ledger.parent / "inc" / "r.pdf").write_text("pdf")
    sub.write_text('2026-03-22 document Assets:Checking "r.pdf"\n')
    root, included = ledger.read_bytes(), sub.read_bytes()
    document = ["document", "--date", "2026-03-22", "-a", "Assets:Checking", "--path"]

    for spelling in (["inc/r.pdf"], ["./inc/../inc/r.pdf"], ["r.pdf", "--into", "inc/sub.bean"]):
        retried = _added(ledger, *document, *spelling)
        assert retried["written"] == 0, spelling
        assert retried["source"] == {"filename": str(sub), "lineno": 1}
    assert (ledger.read_bytes(), sub.read_bytes()) == (root, included)
    # Tags count: the same file with a tag is another document.
    assert _added(ledger, *document, "inc/r.pdf", "--tag", "trip")["written"] == 1


def test_a_document_the_documents_option_finds_is_not_a_match(ledger: Path) -> None:
    folder = ledger.parent / "docs" / "Assets" / "Checking"
    folder.mkdir(parents=True)
    (folder / "2026-03-25.stmt.pdf").write_text("pdf")
    ledger.write_text('option "documents" "docs"\n' + LEDGER)

    added = _added(
        ledger,
        "document",
        "--date",
        "2026-03-25",
        "-a",
        "Assets:Checking",
        "--path",
        "docs/Assets/Checking/2026-03-25.stmt.pdf",
    )
    assert added["written"] == 1


def test_an_escaped_comment_repeats_as_written(ledger: Path) -> None:
    comment = 'quote " back \\ tab\tsplit\nline'
    args = ["note", "--date", "2026-03-23", "-a", "Assets:Checking", "-m", comment]
    assert _added(ledger, *args)["written"] == 1
    assert _added(ledger, *args)["written"] == 0
    assert ledger.read_text().count(" note ") == 1


def test_a_tagged_note_is_not_repeated_by_an_untagged_one(ledger: Path) -> None:
    ledger.write_text(LEDGER + '2026-03-20 note Assets:Checking "Called bank about fee" #call\n')
    assert _added(ledger, *ADDS["note"])["written"] == 1
