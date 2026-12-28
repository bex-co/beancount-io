"""A new file the books around it would include is refused, with or without a selected ledger (w1/585).

The include guard on `-o` (w5/072, w5/651) only knew the ledger named by
`--file`, `BEA_FILE` or `main.bean` discovery. From a year folder, or beside
a root with its own name (`household.beancount`), there was none: stdin
`format -o` doubled the checking balance, `example -o` added about 3,500
postings, `treeify -o` broke `check`, and `bea init` wrote a second ledger
into the books' include glob (or a `main.bean` that shadowed the root), all
with exit 0. Every case runs the real `bea` on the same synthetic books.
`init` creates its folder, so it is refused with that folder missing too (w1/689).
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]

HOUSEHOLD = (
    'option "operating_currency" "USD"\n'
    'include "2026/*.bean"\n'
    "2026-01-01 open Assets:Checking USD\n"
    "2026-01-01 open Equity:Opening\n"
)
JAN = '2026-01-02 * "Opening"\n  Assets:Checking  500.00 USD\n  Equity:Opening\n'
TREE = "Assets:Checking  5\n"
INIT = ["--no-input", "init", "--currency", "USD", "--date", "2026-01-01"]


@pytest.fixture
def books(tmp_path: Path) -> Path:
    """`qa/books/household.beancount` including `2026/*.bean`; `qa/.git` bounds the search."""
    qa = tmp_path / "qa"
    (qa / ".git").mkdir(parents=True)
    books = qa / "books"
    (books / "2026").mkdir(parents=True)
    (books / "household.beancount").write_text(HOUSEHOLD)
    (books / "2026" / "01.bean").write_text(JAN)
    (tmp_path / "elsewhere").mkdir()
    (tmp_path / "downloads").mkdir()
    (tmp_path / "ingest.py").write_text("from beangulp import Ingest\n\nIngest([])()\n")
    return books


def _bea(cwd: Path, *args: str, stdin: str | None = None) -> subprocess.CompletedProcess[str]:
    """The real `bea` in `cwd`, with its state kept outside the books (under `tmp_path/state`)."""
    state = next(folder for folder in cwd.parents if folder.joinpath("qa").is_dir()) / "state"
    env = {key: value for key, value in os.environ.items() if not key.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(state / "config"),
        XDG_CACHE_HOME=str(state / "cache"),
        XDG_DATA_HOME=str(state / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=cwd,
        input=stdin,
        stdin=subprocess.DEVNULL if stdin is None else None,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _paths(directory: Path) -> list[str]:
    """Every file and folder under `directory`, so an empty folder left behind shows."""
    return sorted(str(path.relative_to(directory)) for path in directory.rglob("*"))


def _tree(directory: Path) -> dict[str, bytes]:
    return {
        str(path.relative_to(directory)): path.read_bytes() for path in sorted(directory.rglob("*")) if path.is_file()
    }


def _flat(result: subprocess.CompletedProcess[str]) -> str:
    return " ".join((result.stdout + result.stderr).split())


def _balance(books: Path) -> list[str]:
    """The checking account's posting count and balance, once `check` passes."""
    root = str(books / "household.beancount")
    assert _bea(books, "--file", root, "check").returncode == 0
    query = "SELECT count(id) AS n, sum(position) AS total WHERE account = 'Assets:Checking'"
    return _bea(books, "--file", root, "query", query).stdout.split()[-3:]


OUTPUTS = {
    "format-stdin-in-year-folder": ("2026", ["format", "-o", "copy.bean"], JAN),
    "example-in-year-folder": ("2026", ["example", "-o", "sample.bean"], None),
    "treeify-in-year-folder": ("2026", ["treeify", "-o", "tree.bean"], TREE),
    "treeify-forced-over-a-member": ("2026", ["treeify", "--force", "-o", "01.bean"], TREE),
    "ingest-extract-in-year-folder": (
        "2026",
        ["ingest", "extract", "--config", "{tmp}/ingest.py", "-o", "out.bean", "{tmp}/downloads"],
        None,
    ),
    "format-stdin-beside-root": (".", ["format", "-o", "2026/copy.bean"], JAN),
    "example-beside-root": (".", ["example", "-o", "2026/sample.bean"], None),
    "example-forced-beside-root": (".", ["example", "--force", "-o", "2026/sample.bean"], None),
    "treeify-beside-root": (".", ["treeify", "-o", "2026/tree.bean"], TREE),
    "selected-ledger": (".", ["--file", "{books}/household.beancount", "example", "-o", "2026/sample.bean"], None),
}


@pytest.mark.parametrize("case", list(OUTPUTS))
def test_an_output_the_books_around_it_would_include_is_refused(books: Path, case: str) -> None:
    where, args, stdin = OUTPUTS[case]
    tmp = books.parents[1]
    argv = [arg.format(tmp=tmp, books=books) for arg in args]
    before = _tree(books)

    result = _bea(books / where, *argv, stdin=stdin)

    assert result.returncode == 2, result.stdout + result.stderr
    flat = _flat(result)
    assert "would become part of the ledger it reads" in flat
    assert f'include "2026/*.bean" in {books / "household.beancount"}' in flat
    assert _tree(books) == before


@pytest.mark.parametrize("main", ["household.beancount", "main.bean"])
@pytest.mark.parametrize(
    ("where", "args"),
    [
        ("2026", ["."]),
        (".", ["2026"]),
        (".", ["2026/feb.bean"]),
        (".", ["--agent-files", "2026"]),
    ],
    ids=["year-folder", "year-directory", "year-file", "agent-files"],
)
def test_init_refuses_a_ledger_the_books_would_include(books: Path, main: str, where: str, args: list[str]) -> None:
    root = books / main
    (books / "household.beancount").rename(root)
    before = _tree(books)

    result = _bea(books / where, *INIT, *args)

    assert result.returncode == 4, result.stdout + result.stderr
    flat = _flat(result)
    assert f'which would become part of an existing ledger: include "2026/*.bean" in {root}' in flat
    assert f"bea init --existing {root}" in flat
    assert "Nothing was created" in flat
    assert _tree(books) == before


def test_init_with_file_refuses_a_ledger_the_books_would_include(books: Path) -> None:
    before = _tree(books)

    result = _bea(books, "--json", "--file", "2026/feb.bean", *INIT)

    assert result.returncode == 4, result.stdout + result.stderr
    error = json.loads(result.stderr)["error"]
    assert error["category"] == "conflict"
    assert 'include "2026/*.bean"' in error["message"]
    assert _tree(books) == before


MISSING_FOLDER = {
    "wildcard-folder": ("20*/*.bean", ["2027"]),
    "any-folder": ("*/*.bean", ["2027"]),
    "any-depth": ("books/**/*.bean", ["books/new"]),
    "any-depth-leaf": ("books/**", ["books/new/deep"]),
    "literal": ("2027/main.bean", ["2027"]),
    "literal-folder": ("2027/*.bean", ["2027"]),
    "file-target": ("20*/*.bean", ["2027/feb.bean"]),
    "file-option": ("20*/*.bean", ["--file", "2027/main.bean"]),
    "below-a-linked-folder": ("*/*/*.bean", ["archive/2027"]),
}


@pytest.mark.parametrize("main", ["household.beancount", "main.bean"])
@pytest.mark.parametrize("case", list(MISSING_FOLDER))
def test_init_refuses_a_folder_it_would_create_inside_an_include(books: Path, main: str, case: str) -> None:
    include, args = MISSING_FOLDER[case]
    root = books / main
    (books / "household.beancount").rename(root)
    root.write_text(f'{HOUSEHOLD}include "{include}"\n')
    (books / "archive").symlink_to(books.parents[1] / "elsewhere")
    before, outside = _paths(books), _paths(books.parents[1] / "elsewhere")
    option = args if args[0] == "--file" else []

    result = _bea(books, *option, *INIT, *(args if not option else []))

    assert result.returncode == 4, result.stdout + result.stderr
    flat = _flat(result)
    assert f'which would become part of an existing ledger: include "{include}" in {root}' in flat
    assert "Nothing was created" in flat
    assert _paths(books) == before
    assert _paths(books.parents[1] / "elsewhere") == outside


@pytest.mark.parametrize(
    ("include", "target"),
    [
        ("20*/*.bean", "documents"),
        ("*/*.bean", ".drafts"),
        ("*/*.bean", "plans/2027"),
        ("**/*.bean", ".drafts/2027"),
        ("2027/*.bean", "2028"),
        ("*/01.bean", "2027"),
    ],
    ids=["other-name", "hidden", "too-deep", "hidden-any-depth", "other-literal", "other-file"],
)
def test_init_creates_a_folder_no_include_reaches(books: Path, include: str, target: str) -> None:
    (books / "household.beancount").write_text(HOUSEHOLD.replace("2026/*.bean", include))
    root = str(books / "household.beancount")
    query = ["--json", "--file", root, "query", "SELECT count(id) AS n"]
    before = _bea(books, *query).stdout

    result = _bea(books, *INIT, target)

    assert result.returncode == 0, result.stdout + result.stderr
    assert (books / target / "main.bean").is_file()
    assert _bea(books, *query).stdout == before


def test_other_destinations_in_a_missing_folder_answer_as_before(books: Path) -> None:
    """Only `init` creates the folder: `-o` still asks for it, and a load cache there is never written."""
    root = books / "household.beancount"
    root.write_text(HOUSEHOLD.replace("2026/*.bean", "20*/*"))
    before = _tree(books)

    output = _bea(books, "example", "-o", "2027/sample.bean")
    cache = _bea(books, "--file", str(root), "check", "--cache-filename", "2027/x.cache")

    assert output.returncode == 2, output.stdout + output.stderr
    assert "parent directory does not exist (2027)" in _flat(output)
    assert cache.returncode == 0, cache.stdout + cache.stderr
    assert _tree(books) == before


@pytest.mark.parametrize(
    ("others", "named"),
    [([], "household.beancount"), (["business.bean"], "business.bean")],
    ids=["one-root", "two-roots"],
)
def test_init_never_shadows_a_root_with_its_own_name(books: Path, others: list[str], named: str) -> None:
    for name in others:
        (books / name).write_text('option "operating_currency" "USD"\n')
    before = _tree(books)

    result = _bea(books, *INIT, ".")

    assert result.returncode == 4, result.stdout + result.stderr
    flat = _flat(result)
    assert f"Already exists: {books / named}" in flat
    assert "init never shadows an existing root ledger" in flat
    assert f"bea init --existing {books / named}" in flat
    assert _tree(books) == before


def test_init_never_shadows_the_root_that_includes_the_folder(books: Path) -> None:
    household = books / "household.beancount"
    household.write_text(HOUSEHOLD.replace('"2026/*.bean"', '"2026/01.bean"'))
    before = _tree(books)

    result = _bea(books / "2026", *INIT, ".")

    assert result.returncode == 4, result.stdout + result.stderr
    flat = _flat(result)
    assert f"part of the ledger whose root is {household}" in flat
    assert "init never shadows an existing root ledger" in flat
    assert _tree(books) == before


@pytest.mark.parametrize(
    ("where", "args", "stdin", "written"),
    [
        ("2026", ["format", "-o", "notes.txt"], JAN, "2026/notes.txt"),
        ("2026", ["treeify", "-o", "notes.txt"], TREE, "2026/notes.txt"),
        ("2026", ["format", "-o", "{tmp}/elsewhere/copy.bean"], JAN, "elsewhere/copy.bean"),
        (".", [*INIT, "documents"], None, "documents/main.bean"),
        (".", ["--file", "other.bean", *INIT], None, "other.bean"),
        (".", [*INIT, "{tmp}/elsewhere/new"], None, "elsewhere/new/main.bean"),
    ],
    ids=["format-text", "treeify-text", "format-outside", "init-documents", "init-other-name", "init-outside"],
)
def test_a_destination_no_include_claims_is_still_written(
    books: Path, where: str, args: list[str], stdin: str | None, written: str
) -> None:
    tmp = books.parents[1]
    (books / "documents").mkdir()
    argv = [arg.format(tmp=tmp) for arg in args]

    result = _bea(books / where, *argv, stdin=stdin)

    assert result.returncode == 0, result.stdout + result.stderr
    target = books / written if (books / written).exists() else tmp / written
    assert target.is_file()
    assert _balance(books) == ["1", "500.00", "USD"]
