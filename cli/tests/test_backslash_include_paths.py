"""A ledger written on Windows with `\\` folder separators is told the line that loads everywhere (w1/589).

Beancount joins an include or `document` path to its folder with `os.path`,
so `include "txns\\\\2026.bean"` loads `txns/2026.bean` on Windows and
matches no file anywhere else, while a single `\\` is the lexer's escape on
every system: `"txns\\2027.bean"` reads as `txns2027.bean` and
`"txns\\new.bean"` holds a line break. bea said each "matches no file"
beside a file that was plainly there, quoted `"txns2027.bean"`, a line
nobody wrote, and let the line break split its own diagnostic in two.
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

MAIN = r"""option "operating_currency" "USD"
include "txns\\2026.bean"
include "txns\2027.bean"
include "txns\new.bean"
2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
2026-01-31 document Assets:Checking "statements\\jan.pdf"
"""
SEPARATOR = '"\\" is a folder separator only on Windows'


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


def _books(tmp_path: Path, main: str = MAIN) -> Path:
    books = tmp_path / "books"
    (books / "txns").mkdir(parents=True)
    (books / "statements").mkdir()
    (books / "txns" / "2026.bean").write_text('2026-01-05 * "x"\n  Expenses:Food  1 USD\n  Assets:Checking\n')
    (books / "txns" / "2027.bean").write_text('2027-01-05 * "y"\n  Expenses:Food  1 USD\n  Assets:Checking\n')
    (books / "statements" / "jan.pdf").write_text("pdf\n")
    (books / "main.bean").write_text(main)
    return books


def _one_line(text: str) -> str:
    """`text` as text output shows a diagnostic: its line break as `\\x0a`."""
    return text.replace("\n", "\\x0a")


def _expected(books: Path) -> dict[int, str]:
    """Each refused line of MAIN as bea words it, keyed by line, with its line break as it is."""
    main = books / "main.bean"
    return {
        2: f'{main}:2: include "txns\\\\2026.bean" cannot match: {SEPARATOR}. Write the include as '
        f'include "txns/2026.bean" to load {books}/txns/2026.bean on every system.',
        3: f'{main}:3: include "txns\\2027.bean" cannot match: {SEPARATOR}, and Beancount reads "\\2" in it '
        f'as "2". Write the include as include "txns/2027.bean" to load {books}/txns/2027.bean on every system.',
        4: f'{main}:4: include "txns\\new.bean" matches no file (looked for {books}/txns\new.bean): {SEPARATOR}, '
        'and Beancount reads "\\n" in it as a line break; include "txns/new.bean" matches no file either',
        7: f'{main}:7: File does not exist: "{books}/statements\\jan.pdf". This line writes "statements\\\\jan.pdf": '
        f'{SEPARATOR}. Write it as "statements/jan.pdf" to name {books}/statements/jan.pdf on every system.',
    }


@pytest.fixture(params=[frontend_glob, engine_glob], ids=["frontend", "engine"])
def twin(request: pytest.FixtureRequest) -> ModuleType:
    module: ModuleType = request.param
    return module


def test_check_names_the_separator_and_the_line_that_loads_everywhere(tmp_path: Path) -> None:
    books = _books(tmp_path)

    result = _bea(tmp_path, books, "check")

    assert result.returncode == 1
    expected = _expected(books)
    # One line per error: the line break in line 4's path shows as \x0a.
    assert result.stderr.splitlines() == [
        f"Error: {books / 'main.bean'}: 4 error(s).",
        *(f"  {_one_line(expected[line])}" for line in (2, 3, 4, 7)),
    ]
    assert f"{books}/txns\\x0aew.bean" in result.stderr
    assert '"txns2027.bean"' not in result.stderr


def test_json_check_keeps_the_exact_path(tmp_path: Path) -> None:
    books = _books(tmp_path)

    result = _bea(tmp_path, books, "--json", "check")

    assert result.returncode == 1
    details = json.loads(result.stderr)["error"]["details"]
    expected = _expected(books)
    assert details == [expected[line] for line in (2, 3, 4, 7)]
    assert "\\x0a" not in details[2]


def test_format_check_gives_the_cause_beside_the_line_as_written(tmp_path: Path) -> None:
    books = _books(tmp_path)
    main = books / "main.bean"

    text = _bea(tmp_path, books, "format", "--check", "main.bean")
    as_json = _bea(tmp_path, books, "--json", "format", "--check", "main.bean")

    assert text.returncode == 1
    assert text.stderr.splitlines()[:3] == [
        f'unmatchable include: "txns\\\\2026.bean" (included by {main}): {SEPARATOR}. Write the include as '
        f'include "txns/2026.bean" to load {books}/txns/2026.bean on every system.',
        f'unmatchable include: "txns\\2027.bean" (included by {main}): {SEPARATOR}, and Beancount reads "\\2" in '
        f'it as "2". Write the include as include "txns/2027.bean" to load {books}/txns/2027.bean on every system.',
        f'missing include: "txns\\new.bean" (included by {main})',
    ]
    assert "1 include(s) are missing; 2 include(s) cannot match." in text.stderr
    assert as_json.returncode == 1
    missing = json.loads(as_json.stderr)["error"]["result"]["missing"]
    assert [(item["include"], "cause" in item) for item in missing] == [
        ("txns\\\\2026.bean", True),
        ("txns\\2027.bean", True),
        ("txns\\new.bean", False),
    ]
    assert 'include "txns/2027.bean"' in missing[1]["cause"]


def test_init_existing_and_a_tolerant_read_keep_one_line_per_error(tmp_path: Path) -> None:
    books = _books(tmp_path)

    init = _bea(tmp_path, books, "init", "--existing", "main.bean")
    listed = _bea(tmp_path, books, "--file", "main.bean", "list", "open", "--allow-errors")

    assert init.returncode == 0, init.stderr
    assert (
        'main.bean:4: include "txns\\new.bean" matches no file (looked for txns\\x0aew.bean): '
        f"{SEPARATOR}, and Beancount reads"
    ) in init.stdout
    assert 'main.bean:3: include "txns\\2027.bean" cannot match: ' in init.stdout
    assert listed.returncode == 0, listed.stderr
    assert _one_line(_expected(books)[4]) in listed.stderr.splitlines()


def test_the_slashed_ledger_checks_clean(tmp_path: Path) -> None:
    books = _books(
        tmp_path,
        'option "operating_currency" "USD"\ninclude "txns/2026.bean"\n'
        "2026-01-01 open Assets:Checking USD\n2026-01-01 open Expenses:Food USD\n"
        '2026-01-31 document Assets:Checking "statements/jan.pdf"\n',
    )

    result = _bea(tmp_path, books, "check")

    assert result.returncode == 0, result.stderr


def test_a_backslashed_glob_is_told_what_its_slashed_spelling_matches(tmp_path: Path) -> None:
    books = _books(tmp_path, 'include "txns\\\\*.bean"\n2026-01-01 open Assets:Checking USD\n')

    result = _bea(tmp_path, books, "check")

    assert result.returncode == 1
    assert (
        f'main.bean:1: include "txns\\\\*.bean" cannot match: {SEPARATOR}. Write the include as '
        f'include "txns/*.bean" to load {books}/txns/2026.bean and 1 more on every system.'
    ) in result.stderr


@pytest.mark.parametrize(
    ("written", "reading", "portable"),
    [
        ("txns\\\\2026.bean", SEPARATOR, "txns/2026.bean"),
        ("txns\\2027.bean", f'{SEPARATOR}, and Beancount reads "\\2" in it as "2"', "txns/2027.bean"),
        (
            "C:\\Users\\me\\b\\tax.bean",
            f'{SEPARATOR}, and Beancount reads "\\U" in it as "U", "\\m" as "m", "\\b" as a backspace '
            'and "\\t" as a tab',
            "C:/Users/me/b/tax.bean",
        ),
        ('a \\"b\\".bean', None, 'a "b".bean'),
        ("txns/2026.bean", None, "txns/2026.bean"),
    ],
)
def test_a_written_path_is_read_as_the_lexer_reads_it(
    twin: ModuleType, written: str, reading: str | None, portable: str
) -> None:
    assert twin.backslash_reading(written) == reading
    assert twin.portable_path(written) == portable


def test_on_windows_only_the_escapes_are_named(twin: ModuleType, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(twin.os, "sep", "\\")

    assert twin.backslash_reading("txns\\\\2026.bean") is None
    assert twin.backslash_reading("txns\\2027.bean") == 'Beancount reads "\\2" in it as "2"'


def test_the_cause_reads_a_loaded_target_when_the_line_is_not_given(twin: ModuleType, tmp_path: Path) -> None:
    books = _books(tmp_path)
    includer = str(books / "main.bean")

    told = twin.unmatchable_include_cause(includer, "txns\\2026.bean")

    assert told == (
        f'{SEPARATOR}. Write the include as include "txns/2026.bean" to load {books}/txns/2026.bean on every system.'
    )
    assert twin.unmatchable_include_cause(includer, "txns\\absent.bean") is None
    assert twin.unmatchable_include_cause(includer, "txns2027.bean", written="txns\\2027.bean") is not None


def test_a_diagnostic_line_shows_its_line_breaks_and_a_message_keeps_them() -> None:
    from cli.utils import inert_line, inert_text

    assert inert_line("a\nb\rc\x1b") == "a\\x0ab\\x0dc\\x1b"
    assert inert_text("a\nb\x1b") == "a\nb\\x1b"
