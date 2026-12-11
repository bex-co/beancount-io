"""A Windows-written `option "documents"`, `--filename` or `--into` with `\\` is told its `/` spelling (w1/591).

w1/589 taught every read that a `\\` in an `include` or `document` line is a
folder separator only on Windows. The documents option never got that rule:
`option "documents" "docs\\\\2026"` was answered with `mkdir -p '…/docs\\2026'`,
which creates one folder with a backslash in its name beside the real
`docs/2026`. `check` then passed and every statement under `docs/2026` went
missing without a word. Plain `check` printed bean-check's bare line for a
backslashed `document`, `add document --filename 'statements\\jan.pdf'` was
refused without the `/` spelling, and `--into 'txns\\2026.bean'` advised
`include "txns\\\\2026.bean"`, the line w1/589 refuses.
"""

from __future__ import annotations

import json
import shlex
import subprocess
import sys
from pathlib import Path
from types import ModuleType

import pytest

from bea_engine import include_glob as engine_glob
from cli import include_glob as frontend_glob
from tests.report_helpers import run_env

SEPARATOR = '"\\" is a folder separator only on Windows'
STATEMENT = "docs/2026/Assets/Checking/2026-02-01.statement.pdf"


def _main(documents: str) -> str:
    """The fixture's root ledger, its `option "documents"` value as the line writes it."""
    return (
        'option "operating_currency" "USD"\n'
        f'option "documents" "{documents}"\n'
        "\n"
        'include "txns/2026.bean"\n'
        "\n"
        "2026-01-01 open Assets:Checking USD\n"
        "2026-01-01 open Equity:OpeningBalances\n"
    )


def _bea(tmp_path: Path, cwd: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "--no-input", *args],
        env=run_env(tmp_path),
        cwd=cwd,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _books(tmp_path: Path, documents: str = "docs\\\\2026") -> Path:
    books = tmp_path / "books"
    (books / "docs" / "2026" / "Assets" / "Checking").mkdir(parents=True)
    (books / STATEMENT).write_bytes(b"")
    (books / "statements").mkdir()
    (books / "statements" / "jan.pdf").write_bytes(b"")
    (books / "txns").mkdir()
    (books / "txns" / "2026.bean").write_text(
        '2026-01-02 * "Opening"\n  Assets:Checking  100 USD\n  Equity:OpeningBalances\n'
    )
    (books / "main.bean").write_text(_main(documents))
    return books


def _found(books: Path) -> str:
    return (
        f"{books}/main.bean:2: Document root '{books}/docs\\2026' does not exist. This option writes "
        f'"docs\\\\2026": {SEPARATOR}. Write it as option "documents" "docs/2026" to search {books}/docs/2026 '
        "on every system."
    )


def test_check_names_the_folder_the_option_meant_and_never_advises_the_backslashed_one(tmp_path: Path) -> None:
    books = _books(tmp_path)

    text = _bea(tmp_path, books, "--file", "main.bean", "check")
    as_json = _bea(tmp_path, books, "--json", "--file", "main.bean", "check")
    listed = _bea(tmp_path, books, "--file", "main.bean", "list", "document")

    assert text.returncode == 1
    assert text.stderr.splitlines() == [f"Error: {books}/main.bean: 1 error(s).", f"  {_found(books)}"]
    assert as_json.returncode == 1
    assert json.loads(as_json.stderr)["error"]["details"] == [_found(books)]
    # Every read carries it, as it carries the rest of check's findings.
    assert listed.returncode == 1
    assert f"  {_found(books)}" in listed.stderr.splitlines()
    assert "mkdir" not in text.stderr + as_json.stderr + listed.stderr


def test_doctor_directories_gives_the_same_advice(tmp_path: Path) -> None:
    books = _books(tmp_path)

    result = _bea(tmp_path, books, "doctor", "directories", "main.bean")

    assert result.returncode == 1
    assert result.stderr.splitlines() == [
        f'Error: option "documents" "docs\\\\2026" in main.bean names {books}/docs\\2026, which does not exist: '
        f'{SEPARATOR}. Write it as option "documents" "docs/2026" to search {books}/docs/2026 on every system.'
    ]


def test_the_slashed_option_lists_the_statement_the_backslashed_one_lost(tmp_path: Path) -> None:
    books = _books(tmp_path, "docs/2026")

    checked = _bea(tmp_path, books, "--file", "main.bean", "check")
    listed = _bea(tmp_path, books, "--json", "--file", "main.bean", "list", "document")

    assert checked.returncode == 0, checked.stderr
    assert listed.returncode == 0, listed.stderr
    assert [(row["filename"], row["generated"]) for row in json.loads(listed.stdout)["data"]] == [(STATEMENT, True)]


def test_a_missing_slashed_folder_is_the_one_to_create(tmp_path: Path) -> None:
    books = _books(tmp_path, "archive\\\\2026")

    text = _bea(tmp_path, books, "--file", "main.bean", "check")
    doctor = _bea(tmp_path, books, "doctor", "directories", "main.bean")

    advice = (
        f'{SEPARATOR}. Write it as option "documents" "archive/2026" and create that folder '
        f"(mkdir -p {shlex.quote(f'{books}/archive/2026')}), or remove the option."
    )
    assert text.returncode == 1
    assert (
        f"  {books}/main.bean:2: Document root '{books}/archive\\2026' does not exist. This option writes "
        f'"archive\\\\2026": {advice}'
    ) in text.stderr.splitlines()
    assert doctor.returncode == 1
    assert doctor.stderr.startswith('Error: option "documents" "archive\\\\2026" in main.bean names ')
    assert doctor.stderr.rstrip("\n").endswith(f"which does not exist: {advice}")


def test_a_single_backslash_is_located_at_its_option_and_quoted_as_written(tmp_path: Path) -> None:
    books = _books(tmp_path, "docs\\2026")

    result = _bea(tmp_path, books, "--file", "main.bean", "check")

    assert result.returncode == 1
    assert (
        f"  {books}/main.bean:2: Document root '{books}/docs2026' does not exist. This option writes "
        f'"docs\\2026": {SEPARATOR}, and Beancount reads "\\2" in it as "2". Write it as option "documents" '
        f'"docs/2026" to search {books}/docs/2026 on every system.'
    ) in result.stderr.splitlines()


def test_plain_check_carries_the_document_lines_slashed_spelling(tmp_path: Path) -> None:
    books = _books(tmp_path, "docs/2026")
    with (books / "main.bean").open("a") as main:
        main.write('\n2026-03-01 document Assets:Checking "statements\\\\jan.pdf"\n')

    text = _bea(tmp_path, books, "--file", "main.bean", "check")
    as_json = _bea(tmp_path, books, "--json", "--file", "main.bean", "check")

    expected = (
        f'{books}/main.bean:9: File does not exist: "{books}/statements\\jan.pdf". This line writes '
        f'"statements\\\\jan.pdf": {SEPARATOR}. Write it as "statements/jan.pdf" to name {books}/statements/jan.pdf '
        "on every system."
    )
    assert text.returncode == 1
    assert text.stderr.splitlines() == [f"Error: {books}/main.bean: 1 error(s).", f"  {expected}"]
    assert json.loads(as_json.stderr)["error"]["details"] == [expected]


def test_add_document_is_told_the_slashed_filename_and_writes_nothing(tmp_path: Path) -> None:
    books = _books(tmp_path, "docs/2026")
    before = (books / "main.bean").read_bytes()
    add = ("--file", "main.bean", "add", "document", "--date", "2026-03-01", "-a", "Assets:Checking", "--filename")

    refused = _bea(tmp_path, books, *add, "statements\\jan.pdf")

    assert refused.returncode == 2
    assert refused.stderr.splitlines() == [
        f"Error: Document path 'statements\\jan.pdf' names no file here: {SEPARATOR}. Pass --filename "
        f"statements/jan.pdf, which names {books}/statements/jan.pdf on every system. Nothing was written."
    ]
    assert (books / "main.bean").read_bytes() == before
    written = _bea(tmp_path, books, *add, "statements/jan.pdf")
    assert written.returncode == 0, written.stderr
    assert (books / "main.bean").read_text().endswith('2026-03-01 document Assets:Checking "statements/jan.pdf"\n')


def test_into_is_told_the_slashed_path_and_never_a_backslashed_include(tmp_path: Path) -> None:
    books = _books(tmp_path, "docs/2026")
    before = {path: path.read_bytes() for path in (books / "main.bean", books / "txns" / "2026.bean")}
    note = ("--file", "main.bean", "add", "note", "--date", "2026-03-01", "-a", "Assets:Checking", "--comment", "x")
    root = f"{books}/main.bean"

    included = _bea(tmp_path, books, *note, "--into", "txns\\2026.bean")
    new = _bea(tmp_path, books, *note, "--into", "txns\\2027.bean")

    assert included.returncode == 2
    assert included.stderr.splitlines() == [
        f"Error: Write destination {books}/txns\\2026.bean is not included by {root}: {SEPARATOR}. "
        "Pass --into txns/2026.bean, which the root includes. Nothing was written."
    ]
    assert new.returncode == 2
    assert new.stderr.splitlines() == [
        f"Error: Write destination {books}/txns\\2027.bean is not included by {root}: {SEPARATOR}. "
        'Pass --into txns/2027.bean, and create it and add include "txns/2027.bean" to the root '
        '(or a glob such as include "txns/*.bean"). Nothing was written.'
    ]
    assert "\\\\" not in included.stderr + new.stderr
    assert {path: path.read_bytes() for path in before} == before
    assert sorted(path.name for path in (books / "txns").iterdir()) == ["2026.bean"]


@pytest.fixture(params=[frontend_glob, engine_glob], ids=["frontend", "engine"])
def twin(request: pytest.FixtureRequest) -> ModuleType:
    module: ModuleType = request.param
    return module


def test_both_twins_read_a_documents_value_alike(twin: ModuleType, tmp_path: Path) -> None:
    (tmp_path / "docs" / "2026").mkdir(parents=True)
    folder = str(tmp_path)

    assert twin.backslash_documents_cause(folder, "docs/2026") is None
    assert twin.backslash_documents_cause(folder, "docs\\\\2026") == (
        f'{SEPARATOR}. Write it as option "documents" "docs/2026" to search {tmp_path}/docs/2026 on every system.'
    )
    assert twin.backslash_documents_cause(folder, "C:\\\\Users\\\\me\\\\docs") == (
        f'{SEPARATOR}. Its drive "C:" exists only on Windows: correct or remove the option.'
    )
    assert twin.typed_backslash("txns\\2026.bean") == (SEPARATOR, "txns/2026.bean")
    assert twin.typed_backslash("txns/2026.bean") is None


def test_on_windows_a_doubled_backslash_is_a_folder(twin: ModuleType, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(twin.os, "sep", "\\")

    assert twin.backslash_documents_cause("/books", "docs\\\\2026") is None
    assert twin.typed_backslash("txns\\2026.bean") is None
