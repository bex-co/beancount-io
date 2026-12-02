"""`--into ../x` under a symlinked root folder names the file the include line loads (w1/428).

Reached through `link`, whose target sits at another depth, the root's
`include "../shared/x.bean"` loads `shared/x.bean` beside the link: Beancount
`normpath`s the include it matched. `--into` followed `..` through the link to
the target's parent instead, so the same spelling named another file. Copied
straight from the include line, it was refused as not included, and the
advice named the file beside the target. The folder holding the link is itself
reached through another (as `/tmp` is `/private/tmp`), so the advice must name
the file from there too, not by a climb back in through `far/away`.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
POSTING = ["--date", "2026-02-01", "-p", "Expenses:Food 1 USD", "-p", "Assets:Cash"]
OPENED = "2026-01-01 open Assets:Cash USD\n2026-01-01 open Expenses:Food USD\n"

pytestmark = pytest.mark.skipif(os.name != "posix", reason="symlinked directory")


def _shared_twins(top: Path, name: str) -> None:
    """`shared/<name>` beside the link, which the include loads, and its twin beside the target.

    Stock Beancount checks that an include matches with `..` taken through
    the link, then reads the file beside it: the include loads only with both.
    """
    for shared in (top / "shared", top / "deep" / "er" / "shared"):
        shared.mkdir(parents=True, exist_ok=True)
        (shared / name).write_text("")


@pytest.fixture
def books(tmp_path: Path) -> Path:
    """The folder the user reaches: `top/link`, where `link` is `deep/er/books` and `top` is `far/away/top`."""
    top = tmp_path / "far" / "away" / "top"
    real = top / "deep" / "er" / "books"
    real.mkdir(parents=True)
    (real / "main.bean").write_text(f'option "operating_currency" "USD"\ninclude "../shared/x.bean"\n{OPENED}')
    _shared_twins(top, "x.bean")
    (top / "link").symlink_to("deep/er/books")
    (tmp_path / "top").symlink_to("far/away/top")
    return tmp_path / "top" / "link"


def _bea(books: Path, *args: str, cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(books.parent / "config"),
        XDG_CACHE_HOME=str(books.parent / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
        COLUMNS="400",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "-f", str(books / "main.bean"), *args],
        env=env,
        cwd=cwd or books.parent,
        capture_output=True,
        text=True,
        timeout=120,
        stdin=subprocess.DEVNULL,
    )


def _add(books: Path, into: str, *, cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    return _bea(books, "add", "transaction", "T", *POSTING, "--into", into, cwd=cwd)


def _flat(text: str) -> str:
    return " ".join(text.split())


def test_into_spelled_as_the_include_writes_the_file_it_loads(books: Path) -> None:
    checked = _bea(books, "check")
    assert checked.returncode == 0, checked.stderr

    written = _add(books, "../shared/x.bean")

    assert written.returncode == 0, written.stderr
    assert '2026-02-01 * "T"' in (books.parent / "shared" / "x.bean").read_text()
    assert (books.parent / "deep" / "er" / "shared" / "x.bean").read_text() == ""


def test_the_working_directory_hint_writes_the_file_the_include_loads(books: Path) -> None:
    refused = _add(books, "x.bean", cwd=books.parent / "shared")

    assert refused.returncode == 2, refused.stderr
    assert "Did you mean --into ../shared/x.bean?" in _flat(refused.stderr)

    written = _add(books, "../shared/x.bean", cwd=books.parent / "shared")

    assert written.returncode == 0, written.stderr
    assert '2026-02-01 * "T"' in (books.parent / "shared" / "x.bean").read_text()


def test_the_include_advice_names_the_file_beside_the_link(books: Path) -> None:
    refused = _add(books, "../shared/y.bean")

    assert refused.returncode == 2, refused.stderr
    assert 'Create it and add include "../shared/y.bean" to the root' in _flat(refused.stderr)

    _shared_twins(books.parent, "y.bean")
    with (books / "main.bean").open("a") as root:
        root.write('include "../shared/y.bean"\n')
    written = _add(books, "../shared/y.bean")

    assert written.returncode == 0, written.stderr
    assert '2026-02-01 * "T"' in (books.parent / "shared" / "y.bean").read_text()
    assert (books.parent / "deep" / "er" / "shared" / "y.bean").read_text() == ""
