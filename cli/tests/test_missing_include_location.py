"""An include that matches no file is reported at its own line, with the path searched (w1/269).

Beancount reports the miss as `<load>:0: File glob "PATTERN" does not match
any files`: no file, no line, and a pattern relative to a directory it does
not name. A nested `include "accounts.bean"` in `sub/a.bean` is matched in
`sub/`, so creating `accounts.bean` beside the root left the same error.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=tmp_path / "books",
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _books(tmp_path: Path) -> Path:
    books = tmp_path / "books"
    (books / "sub").mkdir(parents=True)
    (books / "main.bean").write_text('include "sub/a.bean"\ninclude "sub/b.bean"\n2024-01-01 open Assets:Cash USD\n')
    (books / "sub" / "a.bean").write_text('include "accounts.bean"\n')
    (books / "sub" / "b.bean").write_text("2024-01-01 open Expenses:X USD\n")
    return books.resolve()


def _located(books: Path) -> str:
    return (
        f'{books / "sub" / "a.bean"}:1: include "accounts.bean" matches no file '
        f"(looked for {books / 'sub' / 'accounts.bean'})"
    )


def test_json_check_names_the_nested_include_line(tmp_path: Path) -> None:
    books = _books(tmp_path)

    result = _bea(tmp_path, "--json", "check")

    assert result.returncode == 1, result.stderr
    assert json.loads(result.stderr)["error"]["details"] == [_located(books)]


def test_plain_check_names_it_too(tmp_path: Path) -> None:
    books = _books(tmp_path)

    result = _bea(tmp_path, "check")

    assert result.returncode == 1
    assert result.stderr.splitlines() == [f"Error: {books / 'main.bean'}: 1 error(s).", f"  {_located(books)}"]


def test_a_file_beside_the_root_does_not_satisfy_it(tmp_path: Path) -> None:
    books = _books(tmp_path)
    (books / "accounts.bean").touch()

    result = _bea(tmp_path, "check")

    assert result.returncode == 1
    assert f"  {_located(books)}" in result.stderr.splitlines()


def test_reads_and_the_write_refusal_carry_the_location(tmp_path: Path) -> None:
    books = _books(tmp_path)
    before = (books / "main.bean").read_bytes()

    listed = _bea(tmp_path, "list", "open")
    added = _bea(tmp_path, "add", "open", "-a", "Assets:Y", "--date", "2024-01-01")

    assert listed.returncode == 1
    assert f"  {_located(books)}" in listed.stderr.splitlines()
    assert added.returncode == 1
    assert "nothing was written" in added.stderr
    assert f"  {_located(books)}" in added.stderr.splitlines()
    assert (books / "main.bean").read_bytes() == before


def test_each_include_of_one_pattern_is_named_at_its_own_line(tmp_path: Path) -> None:
    """Beancount reports one miss per include, all with one text: each is named once, at its own (w1/395)."""
    books = _books(tmp_path)
    (books / "main.bean").write_text('include "sub/a.bean"\ninclude "accounts.bean"\n')
    expected = [
        f'{books / "main.bean"}:2: include "accounts.bean" matches no file (looked for {books / "accounts.bean"})',
        _located(books),
    ]

    as_json = _bea(tmp_path, "--json", "check")
    plain = _bea(tmp_path, "check")

    assert as_json.returncode == 1, as_json.stderr
    assert json.loads(as_json.stderr)["error"]["details"] == expected
    assert plain.returncode == 1
    assert plain.stderr.splitlines() == [
        f"Error: {books / 'main.bean'}: 2 error(s).",
        *(f"  {line}" for line in expected),
    ]


def test_two_year_files_missing_one_include_are_two_lines(tmp_path: Path) -> None:
    books = tmp_path / "books"
    books.mkdir()
    (books / "main.bean").write_text('include "2025.bean"\ninclude "2026.bean"\n')
    for year in (2025, 2026):
        (books / f"{year}.bean").write_text('include "prices.bean"\n')
    books = books.resolve()

    result = _bea(tmp_path, "--json", "check")

    assert result.returncode == 1, result.stderr
    assert json.loads(result.stderr)["error"]["details"] == [
        f'{books / f"{year}.bean"}:1: include "prices.bean" matches no file (looked for {books / "prices.bean"})'
        for year in (2025, 2026)
    ]


def test_native_options_keep_bean_check_output(tmp_path: Path) -> None:
    _books(tmp_path)

    result = _bea(tmp_path, "check", "--json")

    assert result.returncode == 1
    assert json.loads(result.stdout)["errors"][0]["filename"] == "<load>"
