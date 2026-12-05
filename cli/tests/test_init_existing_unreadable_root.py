"""A root ledger bea cannot read is refused in one line, exit 2, wherever it was found (w1/528).

`bea --file main.bean init --existing` said so, but the root `init --existing`
found in a folder (named, or the working directory) reached the engine, whose
argument parser printed a 21-line traceback, exit 1, `validation`. `bea doctor
directories LEDGER` with no DIRS said that same ledger "sets no option
"documents"" and told the user to add the option it already had. Under a
folder without search permission, both commands, and every other `doctor` op,
failed as a bare `[Errno 13] Permission denied`, exit 1.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path

import pytest

from tests.report_helpers import _run, run_env

pytestmark = pytest.mark.skipif(
    sys.platform == "win32" or os.geteuid() == 0, reason="POSIX permissions that root ignores"
)

LEDGER = """\
option "operating_currency" "USD"
option "documents" "docs"
2026-01-01 open Assets:Cash USD
2026-01-01 open Expenses:Food USD
"""


@pytest.fixture
def locked() -> Iterator[list[Path]]:
    """Paths a test made mode 000; their modes come back whatever the test did."""
    paths: list[Path] = []
    yield paths
    for path in paths:
        path.chmod(0o755 if path.is_dir() else 0o644)


def _lock(locked: list[Path], path: Path) -> None:
    path.chmod(0o000)
    locked.append(path)


def _books(folder: Path, name: str = "main.bean") -> Path:
    books = folder / "books"
    (books / "docs" / "Assets" / "Cahs").mkdir(parents=True)
    (books / name).write_text(LEDGER, encoding="utf-8")
    return books


def _bea(cwd: Path, tmp_path: Path, *argv: str) -> subprocess.CompletedProcess[str]:
    return _run([sys.executable, "-m", "cli.main", "--no-input", *argv], run_env(tmp_path), cwd)


def _refused(run: subprocess.CompletedProcess[str], path: Path, source: str) -> None:
    assert run.returncode == 2, run.stdout + run.stderr
    assert run.stdout == ""
    assert run.stderr == f"Error: Ledger path '{path}' (from {source}) is not readable. Nothing was written.\n"


@pytest.mark.parametrize(
    ("name", "named", "source"),
    [
        ("main.bean", True, "the init argument"),
        ("main.bean", False, "the working directory"),
        ("household.beancount", True, "the init argument"),
    ],
    ids=["named-folder", "working-directory", "lone-root"],
)
def test_init_existing_refuses_the_unreadable_root_of_a_folder(
    tmp_path: Path, locked: list[Path], name: str, named: bool, source: str
) -> None:
    books = _books(tmp_path, name)
    _lock(locked, books / name)
    cwd, argv = (tmp_path, ["books"]) if named else (books, [])

    run = _bea(cwd, tmp_path, "init", "--existing", *argv)

    _refused(run, books / name, source)
    assert sorted(path.name for path in books.iterdir()) == ["docs", name]


def test_the_json_refusal_is_usage(tmp_path: Path, locked: list[Path]) -> None:
    books = _books(tmp_path)
    _lock(locked, books / "main.bean")

    run = _bea(tmp_path, tmp_path, "--json", "init", "--existing", "books")

    assert run.returncode == 2, run.stdout + run.stderr
    assert run.stdout == ""
    error = json.loads(run.stderr)["error"]
    assert error["category"] == "usage"
    assert error["message"].endswith("(from the init argument) is not readable. Nothing was written.")
    assert "details" not in error


@pytest.mark.parametrize("form", ["folder", "file", "--file"])
def test_init_existing_refuses_a_root_under_an_unsearchable_folder(
    tmp_path: Path, locked: list[Path], form: str
) -> None:
    books = _books(tmp_path / "locked")
    _lock(locked, tmp_path / "locked")
    root = books / "main.bean"
    argv, path, source = {
        "folder": (["init", "--existing", "locked/books"], books, "the init argument"),
        "file": (["init", "--existing", "locked/books/main.bean"], root, "the init argument"),
        "--file": (["--file", "locked/books/main.bean", "init", "--existing"], root, "--file"),
    }[form]

    run = _bea(tmp_path, tmp_path, *argv)

    _refused(run, path, source)


def test_doctor_directories_says_an_unreadable_ledger_cannot_be_read(tmp_path: Path, locked: list[Path]) -> None:
    books = _books(tmp_path)
    _lock(locked, books / "main.bean")

    run = _bea(tmp_path, tmp_path, "doctor", "directories", "books/main.bean")

    assert run.returncode == 2, run.stdout + run.stderr
    assert "Path 'books/main.bean' is not readable." in run.stderr
    assert "documents" not in run.stderr


@pytest.mark.parametrize("op", ["directories", "lex", "guidance"])
def test_doctor_refuses_a_ledger_under_an_unsearchable_folder(tmp_path: Path, locked: list[Path], op: str) -> None:
    _books(tmp_path)
    _lock(locked, tmp_path / "books")

    run = _bea(tmp_path, tmp_path, "doctor", op, "books/main.bean")

    assert run.returncode == 2, run.stdout + run.stderr
    assert run.stderr == "Error: Ledger path 'books/main.bean' is not readable.\n"


def test_a_readable_ledger_is_still_described_and_checked(tmp_path: Path) -> None:
    books = _books(tmp_path)

    described = _bea(books, tmp_path, "init", "--existing")
    checked = _bea(tmp_path, tmp_path, "doctor", "directories", "books/main.bean")

    assert described.returncode == 0, described.stdout + described.stderr
    assert (books / "AGENTS.md").is_file()
    assert checked.returncode == 1, checked.stdout + checked.stderr
    assert "no corresponding account 'Assets:Cahs'" in checked.stdout
