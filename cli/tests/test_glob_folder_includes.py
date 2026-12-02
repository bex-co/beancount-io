"""A folder whose name Beancount reads as a glob is named as the cause, never a missing file (w1/421).

Beancount matches a relative include by globbing it joined to the including
file's folder, which it does not escape. Under `Books [2026]/` the `[2026]`
is a character class, so `include "accounts.bean"` matches nothing though
the file is there, in bea and stock bean-check alike. bea reported the file
as missing, `price export` wrote such a folder itself (`ledger [2026]-export/`)
with exit 0, and the `--into` refusal advised an include that could not
work, then advised it again over the line. bea does not load what Beancount
refuses; it names the folder instead.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from types import ModuleType

import pytest

from bea_engine import include_glob as engine_glob
from cli import include_glob as frontend_glob
from tests.report_helpers import run_env

ROOT = 'option "operating_currency" "USD"\ninclude "accounts.bean"\n'
ACCOUNTS = "2026-01-01 open Assets:Checking USD\n"
CAUSE = 'Beancount reads "[2026]" in the folder {folder} as a glob pattern'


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


def _stock_check(ledger: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "beancount.scripts.check", str(ledger)],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _books(tmp_path: Path, folder: str) -> Path:
    books = tmp_path / folder
    books.mkdir()
    (books / "main.bean").write_text(ROOT)
    (books / "accounts.bean").write_text(ACCOUNTS)
    return books


def _flat(text: str) -> str:
    return " ".join(text.split())


@pytest.fixture(params=[frontend_glob, engine_glob], ids=["frontend", "engine"])
def twin(request: pytest.FixtureRequest) -> ModuleType:
    module: ModuleType = request.param
    return module


@pytest.mark.parametrize(
    ("directory", "expected"),
    [
        ("/data/Books [2026]", ("/data/Books [2026]", "[2026]")),
        ("/data/Books [2026]/2026/q1", ("/data/Books [2026]", "[2026]")),
        ("/[a]/b [c]", ("/[a]", "[a]")),
        ("/data/[!x]", ("/data/[!x]", "[!x]")),
        ("/data/Books (2026)", None),
        ("/data/Books 2026", None),
        ("/data/a*b/c?d", None),
        ("/data/Books [2026", None),
    ],
)
def test_the_outermost_folder_a_glob_cannot_match_is_named(
    twin: ModuleType, directory: str, expected: tuple[str, str] | None
) -> None:
    assert twin.unmatchable_folder(directory) == expected


def test_the_twins_are_identical() -> None:
    assert Path(frontend_glob.__file__).read_bytes() == Path(engine_glob.__file__).read_bytes()


def test_a_bracketed_target_whose_file_exists_is_told_its_escaped_spelling(twin: ModuleType, tmp_path: Path) -> None:
    cause = twin.unmatchable_include_cause
    (tmp_path / '2024 [old] "q".bean').touch()
    includer = str(tmp_path / "main.bean")

    told = cause(includer, '2024 [old] "q".bean')

    assert told is not None
    assert 'Beancount reads "[old]" in it as a glob pattern' in told
    assert 'Write the include as include "2024 [[]old] \\"q\\".bean"' in told
    assert cause(includer, "absent [x].bean") is None
    assert cause(includer, "accounts.bean") is None


def test_check_names_the_folder_instead_of_a_missing_file(tmp_path: Path) -> None:
    books = _books(tmp_path, "Books [2026]")

    result = _bea(tmp_path, books, "check")
    as_json = _bea(tmp_path, books, "--json", "check")

    assert result.returncode == 1
    text = _flat(result.stderr)
    assert f'main.bean:2: include "accounts.bean" cannot match: {CAUSE.format(folder=books)}' in text
    assert "(stock bean-check fails the same way). Rename that folder without [ and ]." in text
    assert "matches no file" not in text
    assert as_json.returncode == 1
    (detail,) = json.loads(as_json.stderr)["error"]["details"]
    assert detail.startswith(f'{books / "main.bean"}:2: include "accounts.bean" cannot match: ')
    # Faithful, not forgiving: stock bean-check refuses the same ledger.
    assert _stock_check(books / "main.bean").returncode == 1


def test_a_folder_that_matches_its_own_name_still_loads(tmp_path: Path) -> None:
    books = _books(tmp_path, "Books (2026)")

    assert _bea(tmp_path, books, "check").returncode == 0
    assert _stock_check(books / "main.bean").returncode == 0


def test_init_existing_and_format_name_the_folder(tmp_path: Path) -> None:
    books = _books(tmp_path, "Books [2026]")

    init = _bea(tmp_path, books, "init", "--existing")
    formatted = _bea(tmp_path, books, "format", "--check", ".")
    as_json = _bea(tmp_path, books, "--json", "format", "--check", ".")

    assert init.returncode == 0, init.stderr
    assert f'include "accounts.bean" cannot match: {CAUSE.format(folder=books)}' in _flat(init.stdout + init.stderr)
    assert formatted.returncode == 1
    text = _flat(formatted.stderr)
    assert f'unmatchable include: "accounts.bean" (included by {books / "main.bean"}): ' in text
    assert CAUSE.format(folder=books) in text
    assert "1 include(s) cannot match" in text
    assert "missing include" not in text
    (missing,) = json.loads(as_json.stderr)["error"]["result"]["missing"]
    assert missing["include"] == "accounts.bean"
    assert CAUSE.format(folder=books) in missing["cause"]
    assert "reason" not in missing


def test_doctor_names_the_folder_for_a_ledger_named_from_inside_it(tmp_path: Path) -> None:
    """Named `main.bean` from its own folder, the walk once matched `accounts.bean` the loader cannot."""
    books = _books(tmp_path, "Books [2026]")

    result = _bea(tmp_path, books, "doctor", "missing-open", "main.bean")

    assert result.returncode == 1
    text = _flat(result.stderr)
    assert 'unmatchable include "accounts.bean" (included by main.bean): ' in text
    assert "Rename that folder without [ and ]; what it holds would be left out." in text


def test_into_refuses_with_the_folder_instead_of_advising_an_include(tmp_path: Path) -> None:
    created = _bea(tmp_path, tmp_path, "init", "Books [2026]", "--currency", "USD", "--date", "2026-01-01")
    assert created.returncode == 0, created.stderr
    books = tmp_path / "Books [2026]"
    add = ("add", "open", "--date", "2026-01-01", "-a", "Expenses:Books", "-c", "USD", "--into", "2026.bean")
    before = (books / "main.bean").read_bytes()

    refused = _bea(tmp_path, books, *add)

    assert refused.returncode == 2
    text = _flat(refused.stderr)
    assert f"is not included by {books / 'main.bean'}. {CAUSE.format(folder=books)}" in text
    assert "Rename that folder without [ and ]; an include can then take the file in. Nothing was written." in text
    assert 'add include "2026.bean"' not in text
    assert (books / "main.bean").read_bytes() == before
    assert not (books / "2026.bean").exists()


def test_export_default_destination_leaves_the_glob_characters_out(tmp_path: Path) -> None:
    books = tmp_path / "books"
    books.mkdir()
    (books / "ledger [2026].bean").write_text(ROOT)
    (books / "accounts.bean").write_text(ACCOUNTS)
    ledger = books / "ledger [2026].bean"

    result = _bea(tmp_path, books, "--file", str(ledger), "price", "export")

    assert result.returncode == 0, result.stderr
    exported = books / "ledger 2026-export" / "ledger [2026].bean"
    assert exported.is_file()
    assert not (books / "ledger [2026]-export").exists()
    assert _bea(tmp_path, books, "--file", str(exported), "check").returncode == 0
    assert _stock_check(exported).returncode == 0, _stock_check(exported).stderr


def test_export_into_a_bracketed_folder_is_refused_before_writing(tmp_path: Path) -> None:
    books = _books(tmp_path, "books")

    refused = _bea(tmp_path, books, "--file", str(books / "main.bean"), "price", "export", "-o", "snap [dec]")
    control = _bea(tmp_path, books, "--file", str(books / "main.bean"), "price", "export", "-o", "snap-dec")

    assert refused.returncode == 2
    text = _flat(refused.stderr)
    assert f'Beancount reads "[dec]" in the folder {books / "snap [dec]"} as a glob pattern' in text
    assert "Pass --output a folder whose path has no [ or ]. Nothing was written." in text
    assert not (books / "snap [dec]").exists()
    assert control.returncode == 0, control.stderr
    assert _stock_check(books / "snap-dec" / "main.bean").returncode == 0


def test_export_from_a_bracketed_folder_names_the_folder_not_a_missing_file(tmp_path: Path) -> None:
    books = _books(tmp_path, "Books [2026]")

    refused = _bea(tmp_path, books, "price", "export", "-o", str(tmp_path / "out"))

    assert refused.returncode == 2
    text = _flat(refused.stderr)
    assert f'main.bean:2 include "accounts.bean" cannot match: {CAUSE.format(folder=books)}' in text
    assert "no such file" not in text
    assert not (tmp_path / "out").exists()


def test_a_bracketed_include_target_is_told_its_escaped_spelling(tmp_path: Path) -> None:
    books = tmp_path / "books"
    books.mkdir()
    (books / "main.bean").write_text('option "operating_currency" "USD"\ninclude "2024 [old].bean"\n')
    (books / "2024 [old].bean").write_text(ACCOUNTS)

    told = _bea(tmp_path, books, "check")
    (books / "main.bean").write_text('option "operating_currency" "USD"\ninclude "2024 [[]old].bean"\n')
    fixed = _bea(tmp_path, books, "check")

    assert told.returncode == 1
    text = _flat(told.stderr)
    assert 'include "2024 [old].bean" cannot match: Beancount reads "[old]" in it as a glob pattern' in text
    assert 'Write the include as include "2024 [[]old].bean" to name that file.' in text
    assert fixed.returncode == 0, fixed.stderr
