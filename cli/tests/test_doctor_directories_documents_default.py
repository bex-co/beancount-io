"""`bea doctor directories LEDGER` with no folder checks the ledger's documents folders (w1/480).

Upstream's `DIRS` is optional, and with none it validated no folder at all and
still exited 0 with empty output, which a gate or an agent reads as a pass.
"""

from __future__ import annotations

from pathlib import Path

from tests.test_init_creates_missing_ledger import _bea

OPENS = "2026-01-01 open Assets:Bank USD\n2026-01-01 open Expenses:Travel USD\n"


def _books(tmp_path: Path, *options: str) -> Path:
    """A ledger one folder below the working directory, so a folder relative to the cwd would miss."""
    books = tmp_path / "books"
    (books / "docs" / "Assets" / "Bank").mkdir(parents=True)
    (books / "docs" / "Expenses" / "Travel").mkdir(parents=True)
    ledger = books / "main.bean"
    lines = "".join(f'option "documents" "{value}"\n' for value in options)
    ledger.write_text(f'option "operating_currency" "USD"\n{lines}\n{OPENS}', encoding="utf-8")
    return ledger


def test_the_bare_form_reports_a_misspelt_account_folder(tmp_path: Path) -> None:
    ledger = _books(tmp_path, "docs")
    (ledger.parent / "docs" / "Assets" / "Bnak").mkdir()

    bare = _bea(tmp_path, "doctor", "directories", str(ledger))

    assert bare.returncode == 1, bare.stdout + bare.stderr
    assert "no corresponding account 'Assets:Bnak'" in bare.stdout
    assert f'option "documents" folder of {ledger}: {ledger.parent / "docs"}' in bare.stderr
    assert "found 1 invalid directory" in bare.stderr

    # Naming the folder behaves exactly as before: no default, no note.
    named = _bea(tmp_path, "doctor", "directories", str(ledger), str(ledger.parent / "docs"))
    assert named.returncode == 1, named.stdout + named.stderr
    assert named.stdout == bare.stdout
    assert "No DIRS given" not in named.stderr


def test_the_bare_form_checks_every_documents_folder_relative_to_the_ledger(tmp_path: Path) -> None:
    ledger = _books(tmp_path, "docs", "../scans", "./docs/")
    scans = tmp_path / "scans"
    (scans / "Expenses" / "Travel").mkdir(parents=True)

    clean = _bea(tmp_path, "doctor", "directories", str(ledger))

    assert clean.returncode == 0, clean.stdout + clean.stderr
    assert clean.stdout == ""
    # One folder named twice is checked once.
    assert f"folders of {ledger}: {ledger.parent / 'docs'}, {scans}\n" in clean.stderr

    (scans / "Expenses" / "Travle").mkdir()
    dirty = _bea(tmp_path, "doctor", "directories", str(ledger))
    assert dirty.returncode == 1, dirty.stdout + dirty.stderr
    assert dirty.stdout.count("ERROR:") == 1 and "'Expenses:Travle'" in dirty.stdout


def test_a_ledger_without_the_option_needs_dirs(tmp_path: Path) -> None:
    ledger = _books(tmp_path)

    result = _bea(tmp_path, "doctor", "directories", str(ledger))

    assert result.returncode == 2, result.stdout + result.stderr
    assert result.stdout == ""
    assert "needs DIRS" in result.stderr
    assert f'{ledger} sets no option "documents"' in result.stderr


def test_an_included_files_option_is_not_the_roots(tmp_path: Path) -> None:
    ledger = _books(tmp_path)
    (ledger.parent / "more.bean").write_text('option "documents" "docs"\n', encoding="utf-8")
    ledger.write_text(ledger.read_text(encoding="utf-8") + 'include "more.bean"\n', encoding="utf-8")

    result = _bea(tmp_path, "doctor", "directories", str(ledger))

    assert result.returncode == 2, result.stdout + result.stderr
    assert "needs DIRS" in result.stderr


def test_a_documents_folder_that_is_not_there_is_named(tmp_path: Path) -> None:
    ledger = _books(tmp_path, "docs", "missing", "main.bean")

    result = _bea(tmp_path, "doctor", "directories", str(ledger))

    assert result.returncode == 1, result.stdout + result.stderr
    assert result.stdout == ""
    assert f'option "documents" "missing" in {ledger} names {ledger.parent / "missing"}, which does not exist' in (
        result.stderr
    )
    assert f'"main.bean" in {ledger} names {ledger}, which is not a folder' in result.stderr


def test_the_bare_form_reads_compatibility_folder_names_as_the_ledger_does(tmp_path: Path) -> None:
    # The default folders reach the same NFC walk named ones get (w5/984).
    (tmp_path / "receipts" / "Assets" / "Ofﬁce").mkdir(parents=True)
    ledger = tmp_path / "auto.bean"
    ledger.write_text('option "documents" "receipts"\n2024-01-01 open Assets:Ofﬁce USD\n', encoding="utf-8")

    result = _bea(tmp_path, "doctor", "directories", str(ledger))

    assert result.returncode == 0, result.stdout + result.stderr
    assert f'option "documents" folder of {ledger}: {tmp_path / "receipts"}' in result.stderr
    assert "ERROR:" not in result.stdout
