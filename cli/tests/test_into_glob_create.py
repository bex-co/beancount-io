"""--into under an include glob may create a new matching file, never one named as a pattern.

w3-routine/228 (new matching file), w1/422 (never a pattern).
"""

from __future__ import annotations

import json
import os
import shlex
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


def _env(tmp_path: Path) -> dict[str, str]:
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
    return env


def test_into_creates_file_covered_by_include_glob(tmp_path: Path) -> None:
    books = tmp_path / "books"
    (books / "txns").mkdir(parents=True)
    (books / "main.bean").write_text(
        'option "operating_currency" "USD"\ninclude "accounts.bean"\ninclude "txns/*.bean"\n'
    )
    (books / "accounts.bean").write_text(
        "2024-01-01 open Assets:Bank:Checking USD\n"
        "2024-01-01 open Expenses:Food USD\n"
        "2024-01-01 open Equity:Opening-Balances USD\n"
        '2024-01-01 * "Opening"\n'
        "  Assets:Bank:Checking  100 USD\n"
        "  Equity:Opening-Balances\n"
    )
    (books / "txns" / "a.bean").write_text('2024-02-01 * "A"\n  Expenses:Food  1 USD\n  Assets:Bank:Checking\n')
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "cli.main",
            "--json",
            "--file",
            str(books / "main.bean"),
            "add",
            "transaction",
            "--date",
            "2024-02-02",
            "--narration",
            "B",
            "--posting",
            "Expenses:Food 2 USD",
            "--posting",
            "Assets:Bank:Checking",
            "--into",
            "txns/b.bean",
        ],
        env=_env(tmp_path),
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["data"]["written"] == 1
    assert "include directive" not in result.stderr
    written = (books / "txns" / "b.bean").read_text()
    assert '2024-02-02 * "B"' in written


def _bea(tmp_path: Path, books: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "--no-input", "--file", str(books / "main.bean"), *args],
        env=_env(tmp_path),
        cwd=books,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _globbed_books(tmp_path: Path) -> Path:
    books = tmp_path / "books"
    (books / "txns").mkdir(parents=True)
    (books / "months").mkdir()
    (books / "main.bean").write_text(
        'option "operating_currency" "USD"\n'
        'include "txns/*.bean"\n'
        'include "months/[0-9][0-9].bean"\n'
        "2026-01-01 open Assets:Checking USD\n"
        "2026-01-01 open Expenses:Food USD\n"
    )
    (books / "txns" / "jan.bean").write_text('2026-02-01 * "A"\n  Expenses:Food  1.00 USD\n  Assets:Checking\n')
    (books / "months" / "01.bean").write_text("")
    return books


def _add(tmp_path: Path, books: Path, into: str, *flags: str) -> subprocess.CompletedProcess[str]:
    return _bea(
        tmp_path,
        books,
        *flags,
        "add",
        "transaction",
        "B",
        "--date",
        "2026-02-02",
        "-p",
        "Expenses:Food 2.00 USD",
        "-p",
        "Assets:Checking",
        "--into",
        into,
    )


def _listing(books: Path) -> list[str]:
    return sorted(str(path.relative_to(books)) for path in books.rglob("*"))


@pytest.mark.parametrize(
    ("into", "include"),
    [
        ("txns/*.bean", "txns/*.bean"),
        ("txns/[ab]?.bean", "txns/*.bean"),
        ("txns/2026-*.bean", "txns/*.bean"),
        ("months/[0-9][0-9].bean", "months/[0-9][0-9].bean"),
    ],
)
def test_into_a_glob_pattern_is_refused_before_anything_is_written(tmp_path: Path, into: str, include: str) -> None:
    """--into the include's own pattern created a file literally named `*.bean` (w1/422)."""
    books = _globbed_books(tmp_path)
    before = _listing(books)

    done = _add(tmp_path, books, into, "--json")

    assert done.returncode == 2, done.stdout + done.stderr
    error = json.loads(done.stdout or done.stderr)["error"]
    assert error["category"] == "usage" and error["exit_code"] == 2
    assert error["message"].startswith(f"--into {shlex.quote(into)} is a pattern, not a file:")
    assert f"literally named {os.path.basename(into)!r}" in error["message"]
    assert f'a new name that include "{include}" takes in' in error["message"]
    assert error["message"].endswith("Nothing was written.")
    assert _listing(books) == before


def test_import_into_a_glob_pattern_is_refused_in_preview_and_apply(tmp_path: Path) -> None:
    books = _globbed_books(tmp_path)
    (tmp_path / "bank.csv").write_text("Date,Amount,Description\n2026-03-05,-4.50,COFFEE\n")
    before = _listing(books)
    command = ["import", str(tmp_path / "bank.csv"), "--csv", "auto", "--account", "Assets:Checking"]
    command += ["--default-account", "Expenses:Food", "--into", "txns/2026-*.bean"]

    for apply in ([], ["--apply"]):
        done = _bea(tmp_path, books, *command, *apply)
        assert done.returncode == 2, done.stdout + done.stderr
        assert "--into 'txns/2026-*.bean' is a pattern, not a file" in done.stderr
        assert "an existing one such as txns/jan.bean" in done.stderr
        assert _listing(books) == before


def test_into_a_wildcard_name_nothing_includes_is_refused_as_a_pattern(tmp_path: Path) -> None:
    books = _globbed_books(tmp_path)
    (books / "other").mkdir()

    done = _add(tmp_path, books, "other/*.bean")

    assert done.returncode == 2, done.stdout + done.stderr
    assert "--into 'other/*.bean' is a pattern, not a file" in done.stderr
    # No include takes the folder in, so none is cited as the way in.
    assert "include" not in done.stderr
    assert not (books / "other" / "*.bean").exists()


def test_an_existing_file_named_like_a_pattern_and_a_bracketed_new_name_stay_writable(tmp_path: Path) -> None:
    books = _globbed_books(tmp_path)
    (books / "txns" / "*.bean").write_text("")

    existing = _add(tmp_path, books, "txns/*.bean")
    assert existing.returncode == 0, existing.stdout + existing.stderr
    assert '"B"' in (books / "txns" / "*.bean").read_text()

    bracketed = _add(tmp_path, books, "txns/new [2].bean")
    assert bracketed.returncode == 0, bracketed.stdout + bracketed.stderr
    assert '"B"' in (books / "txns" / "new [2].bean").read_text()
