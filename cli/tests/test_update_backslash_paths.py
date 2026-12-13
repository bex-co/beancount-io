"""`bea update`'s `--into` and `file:line` id typed with `\\` are told their `/` spelling (w1/594).

w1/591 taught `add` and `import` that a `\\` typed in `--into` is a folder
separator only on Windows. `update transaction` and `update transactions`
take the same `--into` and a `file:line` id, and neither got that rule:
`--into '2026\\jan.bean'` was refused as not matching the entry's own
`2026/jan.bean`, two paths that differ only in the separator, and
`--id '2026\\jan.bean:2'` was quoted back through `repr` as
`'2026\\\\jan.bean'` with no way forward.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from bea_engine.ledger import updating
from tests.report_helpers import run_env

SEPARATOR = '"\\" is a folder separator only on Windows'
MAIN = (
    'option "operating_currency" "USD"\n'
    "2026-01-01 open Assets:Checking USD\n"
    "2026-01-01 open Expenses:Uncategorized USD\n"
    "2026-01-01 open Expenses:Dining USD\n"
    'include "2026/*.bean"\n'
)
JAN = (
    '2026-01-05 ! "ACME MARKET" "Card purchase"\n'
    '  import-id: "imp-001"\n'
    "  Expenses:Uncategorized   42.10 USD\n"
    "  Assets:Checking\n"
)


def _books(tmp_path: Path) -> Path:
    books = tmp_path / "books"
    (books / "2026").mkdir(parents=True)
    (books / "main.bean").write_text(MAIN)
    (books / "2026" / "jan.bean").write_text(JAN)
    (books / "2026" / "feb.bean").write_text("")
    return books


def _bea(tmp_path: Path, books: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "--no-input", "--file", "main.bean", *args],
        env=run_env(tmp_path),
        cwd=books,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _snapshot(books: Path) -> dict[Path, bytes]:
    return {path: path.read_bytes() for path in sorted(books.rglob("*")) if path.is_file()}


def test_into_typed_with_a_backslash_is_told_the_slashed_spelling(tmp_path: Path) -> None:
    books = _books(tmp_path)
    before = _snapshot(books)
    update = ("update", "transaction", "--id", "imp-001", "--flag", "*")

    typed = _bea(tmp_path, books, *update, "--into", "2026\\jan.bean")
    other = _bea(tmp_path, books, *update, "--into", "2026\\feb.bean")
    control = _bea(tmp_path, books, *update, "--into", "2026/jan.bean")

    assert typed.returncode == 2
    assert typed.stderr.splitlines() == [
        f"Error: --into {books}/2026\\jan.bean is not the file that holds the transaction: {SEPARATOR}. "
        f"Pass --into 2026/jan.bean, which names {books}/2026/jan.bean. Nothing was written."
    ]
    assert "does not match" not in typed.stderr
    assert other.returncode == 2
    assert other.stderr.splitlines() == [
        f"Error: Transaction in {books}/2026/jan.bean does not match --into {books}/2026\\feb.bean: {SEPARATOR}, "
        f"and its / spelling {books}/2026/feb.bean does not hold it either. "
        "Select the entry's existing file; updates never move entries. Nothing was written."
    ]
    assert control.returncode == 0, control.stderr
    assert '+2026-01-05 * "ACME MARKET"' in control.stdout
    assert _snapshot(books) == before


def test_location_id_typed_with_a_backslash_is_told_the_slashed_id(tmp_path: Path) -> None:
    books = _books(tmp_path)
    before = _snapshot(books)

    typed = _bea(tmp_path, books, "update", "transaction", "--id", "2026\\jan.bean:2", "--flag", "*")
    as_json = _bea(tmp_path, books, "--json", "update", "transaction", "--id", "2026\\jan.bean:2", "--flag", "*")
    control = _bea(tmp_path, books, "update", "transaction", "--id", "2026/jan.bean:2", "--flag", "*")

    message = (
        "No transaction with import-id, ref, or bank ID '2026\\jan.bean:2' in this ledger, and '2026\\jan.bean' "
        f"is not a file under {books}: {SEPARATOR}. Use the id 2026/jan.bean:2. Nothing was written."
    )
    assert typed.returncode == 2
    assert typed.stderr.splitlines() == [f"Error: {message}"]
    assert "\\\\" not in typed.stderr
    assert as_json.returncode == 2
    assert json.loads(as_json.stderr)["error"]["message"] == message
    assert control.returncode == 0, control.stderr
    assert '+2026-01-05 * "ACME MARKET"' in control.stdout
    assert _snapshot(books) == before


def test_a_batch_row_with_a_backslashed_location_is_rejected_with_the_slashed_id(tmp_path: Path) -> None:
    books = _books(tmp_path)
    (books / "q.csv").write_text("id,account,flag\n2026\\jan.bean:2,,*\n2026/jan.bean:2,,*\n")
    before = _snapshot(books)

    preview = _bea(tmp_path, books, "--json", "update", "transactions", "--from", "q.csv")

    assert preview.returncode == 0, preview.stderr
    rows = json.loads(preview.stdout)["data"]["rows"]
    assert [row["status"] for row in rows] == ["rejected", "ok"]
    assert rows[0]["reason"] == (
        "Row 1: No transaction with import-id, ref, or bank ID '2026\\jan.bean:2' in this ledger, and "
        f"'2026\\jan.bean' is not a file under {books}: {SEPARATOR}. Use the id 2026/jan.bean:2."
    )
    assert _snapshot(books) == before


def test_a_backslashed_path_whose_slashed_spelling_names_nothing_keeps_the_plain_refusal(tmp_path: Path) -> None:
    books = _books(tmp_path)

    typed = _bea(tmp_path, books, "update", "transaction", "--id", "2026\\mar.bean:2", "--flag", "*")

    assert typed.returncode == 2
    assert typed.stderr.splitlines() == [
        "Error: No transaction with import-id, ref, or bank ID '2026\\mar.bean:2' in this ledger, and "
        f"'2026\\mar.bean' is not a file under {books}. Nothing was written."
    ]


def test_an_id_is_quoted_as_typed_unless_it_needs_escapes() -> None:
    assert updating._as_typed("2026\\jan.bean:2") == "'2026\\jan.bean:2'"
    assert updating._as_typed("it's") == repr("it's")
    assert updating._as_typed("tab\there") == repr("tab\there")


def test_on_windows_a_typed_backslash_is_a_folder(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from bea_engine import include_glob

    monkeypatch.setattr(include_glob.os, "sep", "\\")
    books = _books(tmp_path)

    assert updating._respelled_into(books / "main.bean", Path("2026\\jan.bean")) is None
    assert ": " + SEPARATOR not in updating._no_file_named("2026\\jan.bean:2", books / "main.bean")
    assert os.sep == "\\"
