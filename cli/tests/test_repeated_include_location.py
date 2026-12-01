"""A file loaded twice, or an include cycle, is reported at the include line (w1/273).

Beancount reports both as `<load>:0: Duplicate filename parsed: "PATH"`: no
file and no line, so nothing says which `include` to remove. The include that
loaded the file again is named, with where it was first included, and an
include leading back to a file still being loaded is called a cycle.

Several includes behind one path get one such error each, all with the same
text. Each is named at its own include, once: they were each worded as the
first include plus `; also` the rest, so every line sat at the first (w1/395).
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

from bea_engine.query import format_error, include_error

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


def _books(tmp_path: Path, b: str = '\n\ninclude "a.bean"\n') -> Path:
    books = tmp_path / "books"
    (books / "sub").mkdir(parents=True)
    (books / "main.bean").write_text('option "operating_currency" "USD"\ninclude "sub/a.bean"\ninclude "sub/b.bean"\n')
    (books / "sub" / "a.bean").write_text("2024-01-01 open Assets:Cash USD\n")
    (books / "sub" / "b.bean").write_text(b)
    return books.resolve()


def _repeated(books: Path) -> str:
    return (
        f'{books / "sub" / "b.bean"}:3: include "a.bean" loads {books / "sub" / "a.bean"}, '
        f"already included at {books / 'main.bean'}:2"
    )


def test_json_check_names_the_second_include_and_the_first(tmp_path: Path) -> None:
    books = _books(tmp_path)

    result = _bea(tmp_path, "--json", "check")

    assert result.returncode == 1, result.stderr
    assert json.loads(result.stderr)["error"]["details"] == [_repeated(books)]


def test_plain_check_names_it_too(tmp_path: Path) -> None:
    books = _books(tmp_path)

    result = _bea(tmp_path, "check")

    assert result.returncode == 1
    assert result.stderr.splitlines() == [f"Error: {books / 'main.bean'}: 1 error(s).", f"  {_repeated(books)}"]


def test_reads_and_the_write_refusal_carry_the_location(tmp_path: Path) -> None:
    books = _books(tmp_path)
    before = (books / "main.bean").read_bytes()

    listed = _bea(tmp_path, "list", "open")
    added = _bea(tmp_path, "add", "open", "-a", "Assets:Bank", "-c", "USD", "--date", "2024-01-01")

    assert listed.returncode == 1
    assert f"  {_repeated(books)}" in listed.stderr.splitlines()
    assert added.returncode == 1
    assert "nothing was written" in added.stderr
    assert f"  {_repeated(books)}" in added.stderr.splitlines()
    assert (books / "main.bean").read_bytes() == before


def test_an_include_back_to_the_root_is_a_cycle(tmp_path: Path) -> None:
    books = _books(tmp_path, b='include "../main.bean"\n')

    result = _bea(tmp_path, "--json", "check")

    assert result.returncode == 1, result.stderr
    assert json.loads(result.stderr)["error"]["details"] == [
        f'{books / "sub" / "b.bean"}:1: include "../main.bean" leads back to {books / "main.bean"}, '
        "which includes this file (an include cycle)"
    ]


def test_a_file_including_itself_is_a_cycle(tmp_path: Path) -> None:
    books = _books(tmp_path, b='include "b.bean"\n')

    result = _bea(tmp_path, "--json", "check")

    assert result.returncode == 1, result.stderr
    assert json.loads(result.stderr)["error"]["details"] == [
        f'{books / "sub" / "b.bean"}:1: include "b.bean" includes this file itself (an include cycle)'
    ]


def test_native_options_keep_bean_check_output(tmp_path: Path) -> None:
    _books(tmp_path)

    result = _bea(tmp_path, "check", "--json")

    assert result.returncode == 1
    errors = json.loads(result.stdout)["errors"]
    assert errors[0]["filename"] == "<load>"
    assert errors[0]["message"].startswith("Duplicate filename parsed:")


def _years(tmp_path: Path, *years: int) -> Path:
    """A split ledger whose year files each include the shared accounts file, as the root does."""
    books = tmp_path / "books"
    books.mkdir()
    includes = "".join(f'include "{year}.bean"\n' for year in years)
    (books / "main.bean").write_text(f'option "operating_currency" "USD"\ninclude "accounts.bean"\n{includes}')
    (books / "accounts.bean").write_text("2025-01-01 open Assets:Cash USD\n2025-01-01 open Expenses:Food USD\n")
    for year in years:
        (books / f"{year}.bean").write_text(
            f'include "accounts.bean"\n\n{year}-02-01 * "Lunch"\n  Expenses:Food  5.00 USD\n  Assets:Cash\n'
        )
    return books.resolve()


def _again(books: Path, year: int) -> str:
    return (
        f'{books / f"{year}.bean"}:1: include "accounts.bean" loads {books / "accounts.bean"}, '
        f"already included at {books / 'main.bean'}:2"
    )


def test_each_year_file_is_named_at_its_own_include(tmp_path: Path) -> None:
    books = _years(tmp_path, 2025, 2026)

    as_json = _bea(tmp_path, "--json", "check")
    plain = _bea(tmp_path, "check")

    assert as_json.returncode == 1, as_json.stderr
    assert json.loads(as_json.stderr)["error"]["details"] == [_again(books, 2025), _again(books, 2026)]
    assert plain.returncode == 1
    assert plain.stderr.splitlines() == [
        f"Error: {books / 'main.bean'}: 2 error(s).",
        f"  {_again(books, 2025)}",
        f"  {_again(books, 2026)}",
    ]


def test_three_year_files_are_three_lines(tmp_path: Path) -> None:
    books = _years(tmp_path, 2025, 2026, 2027)

    result = _bea(tmp_path, "--json", "check")

    assert result.returncode == 1, result.stderr
    error = json.loads(result.stderr)["error"]
    assert error["message"] == f"{books / 'main.bean'}: 3 error(s)."
    assert error["details"] == [_again(books, year) for year in (2025, 2026, 2027)]


def test_reads_and_write_refusals_name_each_year_file_once(tmp_path: Path) -> None:
    books = _years(tmp_path, 2025, 2026)
    before = {path.name: path.read_bytes() for path in books.iterdir()}
    expected = [f"  {_again(books, 2025)}", f"  {_again(books, 2026)}"]

    listed = _bea(tmp_path, "list", "open")
    added = _bea(tmp_path, "add", "open", "-a", "Assets:Bank", "-c", "USD", "--date", "2025-01-01")
    spent = _bea(tmp_path, "add", "transaction", "Lunch", "-p", "Expenses:Food 1 USD", "-p", "Assets:Cash")

    for result in (listed, added, spent):
        assert result.returncode == 1
        assert [line for line in result.stderr.splitlines() if "accounts.bean" in line] == expected
    assert "nothing was written" in added.stderr and "nothing was written" in spent.stderr
    assert {path.name: path.read_bytes() for path in books.iterdir()} == before


def test_an_allowed_write_warns_of_each_year_file_once(tmp_path: Path) -> None:
    books = _years(tmp_path, 2025, 2026)

    result = _bea(tmp_path, "add", "open", "-a", "Assets:Bank", "-c", "USD", "--date", "2025-01-01", "--allow-errors")

    assert result.returncode == 0, result.stderr
    output = (result.stdout + result.stderr).splitlines()
    assert [line.strip() for line in output if "accounts.bean" in line] == [_again(books, 2025), _again(books, 2026)]


def test_a_cycle_reached_two_ways_is_named_at_both_includes(tmp_path: Path) -> None:
    books = tmp_path / "books"
    books.mkdir()
    (books / "main.bean").write_text('include "main.bean"\ninclude "a.bean"\n')
    (books / "a.bean").write_text('include "main.bean"\n2025-01-01 open Assets:Cash USD\n')
    books = books.resolve()

    result = _bea(tmp_path, "--json", "check")

    assert result.returncode == 1, result.stderr
    assert json.loads(result.stderr)["error"]["details"] == [
        f'{books / "main.bean"}:1: include "main.bean" includes this file itself (an include cycle)',
        f'{books / "a.bean"}:1: include "main.bean" leads back to {books / "main.bean"}, '
        "which includes this file (an include cycle)",
    ]


def test_init_existing_lists_each_year_file_once(tmp_path: Path) -> None:
    books = _years(tmp_path, 2025, 2026)
    reason = 'include "accounts.bean" loads accounts.bean, already included at main.bean:2'

    plain = _bea(tmp_path, "--no-input", "init", "--existing", str(books))
    as_json = _bea(tmp_path, "--no-input", "--json", "init", "--existing", str(books))

    assert plain.returncode == 0, plain.stderr
    assert [line for line in plain.stdout.splitlines() if "accounts.bean" in line] == [
        f"  2025.bean:1: {reason}",
        f"  2026.bean:1: {reason}",
    ]
    assert as_json.returncode == 0, as_json.stderr
    data = json.loads(as_json.stdout)["data"]
    assert [(error["file"], error["line"], error["message"]) for error in data["errors"]] == [
        (str(books / "2025.bean"), 1, reason),
        (str(books / "2026.bean"), 1, reason),
    ]
    assert [(item["location"], item["message"]) for item in data["attention"]] == [
        ("2025.bean:1", reason),
        ("2026.bean:1", reason),
    ]


def test_includes_beyond_the_reported_errors_stay_named(tmp_path: Path) -> None:
    """Should the walk find more includes than the loader reported, the last error names the rest."""
    books = _years(tmp_path, 2025, 2026)
    error = SimpleNamespace(
        source={"filename": "<load>", "lineno": 0}, message=f'Duplicate filename parsed: "{books / "accounts.bean"}"'
    )

    alone = include_error(error, books / "main.bean", occurrence=(0, 1))

    assert alone is not None
    assert f"{alone[0]}:{alone[1]}: {alone[2]}" == (
        f"{_again(books, 2025)}; also {books / '2026.bean'}:1 loads {books / 'accounts.bean'}, "
        f"already included at {books / 'main.bean'}:2"
    )
    # An error the walk has no include for keeps the loader's own wording.
    assert include_error(error, books / "main.bean", occurrence=(2, 3)) is None
    assert format_error(error, books / "main.bean", (2, 3)).startswith("<load>:0: Duplicate filename parsed:")
