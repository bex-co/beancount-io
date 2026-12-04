"""`bea treeify -F` draws a path listing as one tree (w1/516).

`du -a . | sort -k2 | bea treeify -F`, the pipeline w1/514 and w1/515 named,
still exited 0 with a muddled tree: upstream's filename pattern needs a `/`, so
the `.` row printed raw above the tree beside a second, bare `.` root, and
`sort -k2` puts `./docs-old` and `./docs.zip` between `./docs` and
`./docs/2026` (`-` and `.` sort before `/`), so `docs` was drawn twice.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from tests.test_treeify_unicode_accounts import _bea, _env

# `du -a . | LC_ALL=C sort -k2` of the note's folder, with a `docs.zip` beside `docs`.
SORTED = (
    "424\t.\n"
    "400\t./docs\n"
    "8\t./docs-old\n"
    "8\t./docs-old/z.txt\n"
    "8\t./docs.zip\n"
    "400\t./docs/2026\n"
    "8\t./docs/2026/a.txt\n"
    "392\t./docs/2026/big.bin\n"
    "8\t./note.txt\n"
)
SORTED_TREE = (
    "424     `-- .\n"
    "400         |-- docs\n"
    "400         |   `-- 2026\n"
    "8           |       |-- a.txt\n"
    "392         |       `-- big.bin\n"
    "8           |-- docs-old\n"
    "8           |   `-- z.txt\n"
    "8           |-- docs.zip\n"
    "8           `-- note.txt\n"
)


@pytest.mark.parametrize(
    "form",
    [[], ["du.txt"], ["-"], ["du.txt", "-o", "tree.txt"], ["-o", "tree.txt"]],
    ids=["stdin", "file", "dash", "file-output", "stdin-output"],
)
def test_the_sorted_listing_draws_each_folder_once_under_its_root_row(tmp_path: Path, form: list[str]) -> None:
    (tmp_path / "du.txt").write_text(SORTED)

    result = _bea(tmp_path, "treeify", "-F", *form, stdin=SORTED)

    assert result.returncode == 0, result.stderr
    if "-o" in form:
        assert result.stdout == ""
        assert (tmp_path / "tree.txt").read_text() == SORTED_TREE
    else:
        assert result.stdout == SORTED_TREE


def test_a_listing_in_du_order_draws_the_same_folders(tmp_path: Path) -> None:
    """`du -a .` lists each folder after its files and `.` last; siblings keep the order they first appear."""
    listing = (
        "8\t./docs-old/z.txt\n8\t./docs-old\n8\t./docs/2026/a.txt\n392\t./docs/2026/big.bin\n"
        "400\t./docs/2026\n400\t./docs\n8\t./docs.zip\n8\t./note.txt\n424\t.\n"
    )

    result = _bea(tmp_path, "treeify", "-F", stdin=listing)

    assert result.returncode == 0, result.stderr
    assert result.stdout == (
        "424     `-- .\n"
        "8           |-- docs-old\n"
        "8           |   `-- z.txt\n"
        "400         |-- docs\n"
        "400         |   `-- 2026\n"
        "8           |       |-- a.txt\n"
        "392         |       `-- big.bin\n"
        "8           |-- docs.zip\n"
        "8           `-- note.txt\n"
    )


def test_a_listing_ranked_by_size_lists_each_folders_entries_largest_first(tmp_path: Path) -> None:
    ranked = (
        "424\t.\n400\t./docs\n400\t./docs/2026\n392\t./docs/2026/big.bin\n16\t./docs-old\n"
        "16\t./docs-old/z.txt\n8\t./docs/2026/a.txt\n8\t./docs.zip\n8\t./note.txt\n"
    )

    result = _bea(tmp_path, "treeify", "-F", stdin=ranked)

    assert result.returncode == 0, result.stderr
    assert result.stdout == (
        "424     `-- .\n"
        "400         |-- docs\n"
        "400         |   `-- 2026\n"
        "392         |       |-- big.bin\n"
        "8           |       `-- a.txt\n"
        "16          |-- docs-old\n"
        "16          |   `-- z.txt\n"
        "8           |-- docs.zip\n"
        "8           `-- note.txt\n"
    )


def test_a_named_folders_own_row_is_its_root(tmp_path: Path) -> None:
    """`du -a docs | sort -k2`: the root row names the folder rather than `.`."""
    listing = "400\tdocs\n400\tdocs/2026\n8\tdocs/2026/a.txt\n392\tdocs/2026/big.bin\n"

    result = _bea(tmp_path, "treeify", "-F", stdin=listing)

    assert result.returncode == 0, result.stderr
    assert result.stdout == (
        "400     `-- docs\n400         `-- 2026\n8               |-- a.txt\n392             `-- big.bin\n"
    )


def test_a_find_listing_starts_from_its_dot_row(tmp_path: Path) -> None:
    result = _bea(tmp_path, "treeify", "-F", stdin=".\n./docs\n./docs/a.txt\n./note.txt\n")

    assert result.returncode == 0, result.stderr
    assert result.stdout == "`-- .\n    |-- docs\n    |   `-- a.txt\n    `-- note.txt\n"


@pytest.mark.parametrize(
    "listing",
    [
        "14      ./docs\n12      ./docs/2026\n4       ./docs/2026/feb.pdf\n2       ./docs/readme.txt\n",
        "./b\n./b/x\n./a\n",
        "header\n10  ./a/b  x\n20  ./a/c  y\nfooter\n",
        "   12 ./a/x.py\n   30 ./b/y.py\n   42 total\n",
    ],
    ids=["no-root-row", "tree-order-unsorted", "lines-around", "a-total-line"],
)
def test_a_listing_upstream_draws_as_one_tree_reaches_it_unchanged(tmp_path: Path, listing: str) -> None:
    upstream = subprocess.run(
        [sys.executable, "-m", "beancount.tools.treeify", "-F"],
        input=listing,
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert upstream.returncode == 0, upstream.stderr

    result = _bea(tmp_path, "treeify", "-F", stdin=listing)

    assert result.returncode == 0, result.stderr
    assert result.stdout == upstream.stdout


@pytest.mark.skipif(shutil.which("du") is None or shutil.which("sort") is None, reason="needs du and sort")
@pytest.mark.parametrize("sort", [["sort", "-k2"], None], ids=["sort-k2", "du-order"])
def test_real_du_output_draws_each_folder_once(tmp_path: Path, sort: list[str] | None) -> None:
    tree = tmp_path / "d"
    (tree / "docs" / "2026").mkdir(parents=True)
    (tree / "docs-old").mkdir()
    (tree / "docs" / "2026" / "big.bin").write_bytes(os.urandom(200_000))
    (tree / "docs" / "2026" / "a.txt").write_text("hi\n")
    (tree / "docs-old" / "z.txt").write_text("y\n")
    (tree / "docs.zip").write_text("z\n")
    (tree / "note.txt").write_text("x\n")
    env = {**_env(tmp_path), "LC_ALL": "C"}
    listed = subprocess.run(["du", "-a", "."], cwd=tree, env=env, capture_output=True, text=True, timeout=60)
    assert listed.returncode == 0, listed.stderr
    listing = listed.stdout
    if sort is not None:
        listing = subprocess.run(sort, input=listing, env=env, capture_output=True, text=True, timeout=60).stdout
        paths = [line.split("\t")[1] for line in listing.splitlines()]
        assert paths.index("./docs-old") < paths.index("./docs/2026"), listing  # The note's interleaving.

    result = _bea(tmp_path, "treeify", "-F", stdin=listing)

    assert result.returncode == 0, result.stderr
    lines = result.stdout.splitlines()
    names = [line.split()[-1] for line in lines]
    assert sorted(names) == sorted(
        [".", "docs", "2026", "a.txt", "big.bin", "docs-old", "z.txt", "docs.zip", "note.txt"]
    )
    assert "./" not in result.stdout
    assert all("-- " in line for line in lines), result.stdout
    # The `.` row is the root and carries the total, written first by `sort -k2` and last by `du`.
    total = next(line.split("\t")[0] for line in listing.splitlines() if line.endswith("\t."))
    assert lines[0].split() == [total, "`--", "."], result.stdout
    # Each folder's entries follow it, one level deeper.
    docs, old = names.index("docs"), names.index("docs-old")
    assert names[docs + 1] == "2026", result.stdout
    assert sorted(names[docs + 2 : docs + 4]) == ["a.txt", "big.bin"], result.stdout
    assert names[old + 1] == "z.txt", result.stdout
