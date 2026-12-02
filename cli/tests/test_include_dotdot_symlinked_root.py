"""An include whose `..` leaves a symlinked root folder names where it looked and an include that loads (w1/429).

Reached through `link`, whose target sits at another depth, the root's
`include "../x.bean"` is globbed with `..` taken through the link, so it
looks beside the target, and only a match there is read back beside the
link. With `x.bean` only beside the link, bea blamed a glob pattern and
advised the very line that missed. The folder holding the link is itself
reached through another (as `/tmp` is `/private/tmp`), so the folder the
glob looks in is named from there, not through `far/away`.
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path
from types import ModuleType

import pytest

from bea_engine import include_glob as engine_glob
from cli import include_glob as frontend_glob
from tests.report_helpers import run_env

OPENED = "2026-01-01 open Assets:Cash USD\n2026-01-01 open Expenses:Food USD\n"
BESIDE = '2026-02-01 * "Beside the link"\n  Expenses:Food 3 USD\n  Assets:Cash\n'

pytestmark = pytest.mark.skipif(os.name != "posix", reason="symlinked directory")


@pytest.fixture(params=[frontend_glob, engine_glob], ids=["frontend", "engine"])
def twin(request: pytest.FixtureRequest) -> ModuleType:
    module: ModuleType = request.param
    return module


@pytest.fixture
def books(tmp_path: Path) -> Path:
    """The folder the user reaches: `top/link`, where `link` is `deep/er/books` and `top` is `far/away/top`.

    `x.bean` sits beside the link only, where `include "../x.bean"` reads.
    """
    top = tmp_path / "far" / "away" / "top"
    real = top / "deep" / "er" / "books"
    real.mkdir(parents=True)
    (real / "main.bean").write_text(f'option "operating_currency" "USD"\ninclude "../x.bean"\n{OPENED}')
    (top / "x.bean").write_text(BESIDE)
    (top / "link").symlink_to("deep/er/books")
    (tmp_path / "top").symlink_to("far/away/top")
    return tmp_path / "top" / "link"


def _bea(books: Path, *args: str) -> subprocess.CompletedProcess[str]:
    tmp_path = books.parent.parent
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "--no-input", *args],
        env={**run_env(tmp_path), "COLUMNS": "400"},
        cwd=tmp_path,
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


def _flat(text: str) -> str:
    return " ".join(text.split())


def _told(books: Path, beside: str) -> str:
    """The cause as both twins word it for `books/main.bean`, with paths as the user reached them."""
    top = books.parent
    return (
        f'Beancount follows ".." through the link {books}, so it looks in {top / "deep" / "er"}, '
        f'not in {top} {beside}. Write the include as include "{top / "x.bean"}" to load that file.'
    )


def test_the_cause_names_the_link_where_it_looked_and_an_absolute_include(twin: ModuleType, books: Path) -> None:
    cause = twin.unmatchable_include_cause
    top = books.parent
    includer = str(books / "main.bean")
    (top / "y.bean").touch()

    assert cause(includer, "../x.bean") == _told(books, f"where {top / 'x.bean'} is")
    globbed = cause(includer, "../?.bean")
    assert globbed is not None
    assert f"where it matches {top / 'x.bean'} and 1 more. " in globbed
    assert f'include "{top}/?.bean" to load those files.' in globbed
    # Nothing beside the link to load: the miss keeps its own wording.
    assert cause(includer, "../absent.bean") is None
    # Reached by its real path, the `..` leaves no link, and the miss is plain.
    assert cause(str(books.resolve() / "main.bean"), "../x.bean") is None


def test_check_names_where_dotdot_leads_and_its_advice_loads(books: Path) -> None:
    root = books / "main.bean"

    result = _bea(books, "--file", str(root), "check")

    assert result.returncode == 1
    text = _flat(result.stderr)
    told = _told(books, f"where {books.parent / 'x.bean'} is")
    assert f'main.bean:2: include "../x.bean" cannot match: {told}' in text
    assert "glob pattern" not in text
    assert 'Write the include as include "../x.bean"' not in text
    # Faithful, not forgiving: stock bean-check refuses the same ledger.
    assert _stock_check(root).returncode == 1

    advised = re.search(r'Write the include as (include "[^"]*")', text)
    assert advised is not None
    root.write_text(root.read_text().replace('include "../x.bean"', advised[1]))

    assert _bea(books, "--file", str(root), "check").returncode == 0
    assert _stock_check(root).returncode == 0
    query = _bea(
        books, "--file", str(root), "query", "SELECT account, sum(position) WHERE account ~ 'Food' GROUP BY account"
    )
    assert query.returncode == 0, query.stderr
    assert "Expenses:Food" in query.stdout
    assert "3 USD" in query.stdout


def test_format_names_the_same_cause(books: Path) -> None:
    result = _bea(books, "format", "--check", str(books / "main.bean"))

    assert result.returncode == 1
    text = _flat(result.stdout + result.stderr)
    assert f'unmatchable include: "../x.bean" (included by {books / "main.bean"}): ' in text
    assert _told(books, f"where {books.parent / 'x.bean'} is") in text
