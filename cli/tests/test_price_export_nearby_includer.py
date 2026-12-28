"""`price export` from an included file refuses a destination its root would read back (w1/688).

The guard knew only the includes of the file it was given, going down. A leaf
under the root's `include "books/**/*.bean"` exported to its default
`books/invest-export/` with exit 0, and the root then counted every holding
twice while `check` still passed. Every case runs the real `bea`.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
MAIN = """option "operating_currency" "USD"
2026-01-01 open Assets:Cash
2026-01-01 open Assets:Broker
"""
LEAF = '2026-01-05 * "Buy"\n  Assets:Broker  1 ACME {100 USD}\n  Assets:Cash\n'


def _books(tmp_path: Path, files: dict[str, str]) -> Path:
    """`qa/books/` holding `files`; `qa/.git` bounds the search."""
    (tmp_path / "qa" / ".git").mkdir(parents=True)
    books = tmp_path / "qa" / "books"
    for name, text in files.items():
        (books / name).parent.mkdir(parents=True, exist_ok=True)
        (books / name).write_text(text)
    return books


def _bea(books: Path, *args: str) -> subprocess.CompletedProcess[str]:
    state = books.parents[1] / "state"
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
        cwd=books,
        capture_output=True,
        text=True,
        timeout=120,
        stdin=subprocess.DEVNULL,
    )


def _tree(directory: Path) -> dict[str, bytes | None]:
    """Every path below `directory`: a file's bytes, or None for a directory."""
    return {
        str(path.relative_to(directory)): path.read_bytes() if path.is_file() else None for path in directory.rglob("*")
    }


LAYOUTS = {
    "default-destination": ("books/**/*.bean", "books/invest.bean", [], "invest-export/invest.bean"),
    "output-under-the-glob": ("books/*/*.bean", "books/a/invest.bean", ["-o", "books/snap"], "books/snap/invest.bean"),
    "created-directory": ("books/*.bean", "books/invest.bean", ["-o", "books/p.bean"], "the directory books/p.bean"),
}


@pytest.mark.parametrize("mode", ["plain", "force", "json"])
@pytest.mark.parametrize("layout", list(LAYOUTS))
def test_an_export_the_root_would_include_is_refused(tmp_path: Path, layout: str, mode: str) -> None:
    include, leaf, output, named = LAYOUTS[layout]
    books = _books(tmp_path, {"main.bean": f'{MAIN}include "{include}"\n', leaf: LEAF})
    before = _tree(books)
    globals_ = ["--json"] if mode == "json" else []

    result = _bea(
        books, *globals_, "--file", leaf, "price", "export", *output, *(["--force"] if mode == "force" else [])
    )

    assert result.returncode == 2, result.stdout + result.stderr
    message = json.loads(result.stderr)["error"]["message"] if mode == "json" else " ".join(result.stderr.split())
    assert f"{named} would become part of a ledger that includes" in message
    assert f'include "{include}" in {books / "main.bean"} matches that path' in message
    assert "Nothing was written" in message
    assert _tree(books) == before


def test_a_root_reached_through_another_includer_is_checked(tmp_path: Path) -> None:
    """The leaf's own folder holds an index; only the root above the search's reach claims the copy."""
    deep = "a/b/c/d"
    books = _books(
        tmp_path,
        {
            "main.bean": f'{MAIN}include "a/b/index.bean"\ninclude "a/b/c/d/*/invest.bean"\n',
            "a/b/index.bean": 'include "c/d/invest.bean"\n',
            f"{deep}/invest.bean": LEAF,
        },
    )
    # The root's glob matches nothing yet, which the loader reports; the claim is on what the export adds.
    before = _tree(books)

    result = _bea(books, "--file", f"{deep}/invest.bean", "price", "export")

    assert result.returncode == 2, result.stdout + result.stderr
    assert f'include "a/b/c/d/*/invest.bean" in {books / "main.bean"}' in " ".join(result.stderr.split())
    assert _tree(books) == before


@pytest.mark.parametrize("output", ["../snap", "books/snap.d"])
def test_an_export_no_include_reaches_is_still_written(tmp_path: Path, output: str) -> None:
    books = _books(tmp_path, {"main.bean": f'{MAIN}include "books/*.bean"\n', "books/invest.bean": LEAF})

    result = _bea(books, "--file", "books/invest.bean", "price", "export", "-o", output)

    assert result.returncode == 0, result.stdout + result.stderr
    assert (books / output / "invest.bean").is_file()
    total = _bea(books, "query", "SELECT sum(number) AS n WHERE account = 'Assets:Broker'")
    assert total.returncode == 0, total.stderr
    assert total.stdout.split()[-1] == "1"
