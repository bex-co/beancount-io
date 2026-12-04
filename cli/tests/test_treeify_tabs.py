"""`bea treeify` lines up tab-separated rows before drawing them (w1/515).

`du` writes `<size>\\t<path>`. Upstream finds its column by character offset,
and a tab is one character however far it moves, so a `392` row and an `8` row
began their paths at different offsets: `du -a . | sort -k2 | bea treeify -F`,
the remedy w1/514's refusal names, exited 0 with every row outside the column
upstream chose printed flat between the tree lines, and `-o` saved that.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from tests.test_treeify_unicode_accounts import _bea, _env

# `du -a . | sort -k2` from the note: sizes of one and three digits.
DU = "408\t.\n400\t./docs\n400\t./docs/2026\n8\t./docs/2026/a.txt\n392\t./docs/2026/big.bin\n8\t./note.txt\n"
DU_TREE = (
    "408     .\n"
    "        `-- .\n"
    "400         |-- docs\n"
    "400         |   `-- 2026\n"
    "8           |       |-- a.txt\n"
    "392         |       `-- big.bin\n"
    "8           `-- note.txt\n"
)
OUT_OF_LINE = "400\t./docs\n8\tnew\t./docs/a.txt\n8\t./docs/b.txt\n"
OUT_OF_LINE_REFUSAL = (
    "treeify input line 2 './docs/a.txt' does not start in the column the tree is drawn from (line 1 './docs')"
)


@pytest.mark.parametrize(
    "form",
    [[], ["du.txt"], ["-"], ["du.txt", "-o", "tree.txt"], ["-o", "tree.txt"]],
    ids=["stdin", "file", "dash", "file-output", "stdin-output"],
)
def test_the_sorted_du_listing_draws_every_path_in_the_tree(tmp_path: Path, form: list[str]) -> None:
    (tmp_path / "du.txt").write_text(DU)

    result = _bea(tmp_path, "treeify", "-F", *form, stdin=DU)

    assert result.returncode == 0, result.stderr
    if "-o" in form:
        assert result.stdout == ""
        assert (tmp_path / "tree.txt").read_text() == DU_TREE
    else:
        assert result.stdout == DU_TREE


def test_a_size_wider_than_a_tab_stop_still_lines_up(tmp_path: Path) -> None:
    """An 8-digit size moves its tab to column 16, so every tab moves there."""
    listing = "12345678\t.\n12345670\t./docs\n8\t./docs/a.txt\n392\t./docs/big.bin\n"

    result = _bea(tmp_path, "treeify", "-F", stdin=listing)

    assert result.returncode == 0, result.stderr
    assert result.stdout == (
        "12345678        .\n"
        "                `-- .\n"
        "12345670            `-- docs\n"
        "8                       |-- a.txt\n"
        "392                     `-- big.bin\n"
    )


def test_tab_separated_accounts_line_up(tmp_path: Path) -> None:
    result = _bea(tmp_path, "treeify", stdin="100.00\tAssets:Bank\n5.00\tAssets:Cash\n12.50\tExpenses:Food\n")

    assert result.returncode == 0, result.stderr
    assert result.stdout == (
        "        |-- Assets\n100.00  |   |-- Bank\n5.00    |   `-- Cash\n        `-- Expenses\n12.50       `-- Food\n"
    )


def test_sizes_of_one_width_put_the_branch_line_where_the_rows_show(tmp_path: Path) -> None:
    """Upstream pads a branch no row names to the column's character offset, short of where the tab shows the rows."""
    result = _bea(tmp_path, "treeify", "-F", stdin="8\t./a\n8\t./a/b\n8\t./a/c\n")

    assert result.returncode == 0, result.stderr
    assert result.stdout == ("        `-- .\n8           `-- a\n8               |-- b\n8               `-- c\n")


def test_tabbed_rows_that_already_line_up_reach_upstream_unchanged(tmp_path: Path) -> None:
    rows = "100\tAssets\n150\tAssets:Bank\n150\tAssets:Bank:Cash\n"
    upstream = subprocess.run(
        [sys.executable, "-m", "beancount.tools.treeify"],
        input=rows,
        capture_output=True,
        text=True,
        timeout=60,
    )

    result = _bea(tmp_path, "treeify", stdin=rows)

    assert result.returncode == 0, result.stderr
    assert result.stdout == upstream.stdout == "100\t`-- Assets\n150\t    `-- Bank\n150\t        `-- Cash\n"


@pytest.mark.parametrize(
    "form", [[], ["rows.txt", "-o", "tree.txt"], ["-o", "tree.txt"]], ids=["stdin", "file-output", "stdin-output"]
)
def test_a_tabbed_row_still_out_of_line_is_refused_and_nothing_is_written(tmp_path: Path, form: list[str]) -> None:
    (tmp_path / "rows.txt").write_text(OUT_OF_LINE)

    result = _bea(tmp_path, "treeify", "-F", *form, stdin=OUT_OF_LINE)

    assert result.returncode == 2, result.stderr
    assert result.stdout == ""
    assert OUT_OF_LINE_REFUSAL in result.stderr, result.stderr
    assert "Give every row the same tab-separated fields before that column." in result.stderr
    assert not (tmp_path / "tree.txt").exists()


def test_an_unsorted_tabbed_listing_is_refused_with_the_sort_that_fixes_it(tmp_path: Path) -> None:
    """`du -a .` lists each folder after its files; the refusal still names the rows as written."""
    unsorted = "8\t./docs/2026/a.txt\n392\t./docs/2026/big.bin\n400\t./docs/2026\n400\t./docs\n8\t./note.txt\n408\t.\n"

    result = _bea(tmp_path, "treeify", "-F", stdin=unsorted)

    assert result.returncode == 2, result.stderr
    assert "line 3 './docs/2026' comes after line 1 './docs/2026/a.txt'" in result.stderr, result.stderr
    assert "as 'sort -k2' does for du output" in result.stderr


@pytest.mark.skipif(shutil.which("du") is None or shutil.which("sort") is None, reason="needs du and sort")
def test_real_du_output_sorted_as_documented_draws_every_path_in_the_tree(tmp_path: Path) -> None:
    tree = tmp_path / "d"
    (tree / "docs" / "2026").mkdir(parents=True)
    (tree / "docs" / "2026" / "big.bin").write_bytes(os.urandom(200_000))
    (tree / "docs" / "2026" / "a.txt").write_text("hi\n")
    (tree / "note.txt").write_text("x\n")
    env = {**_env(tmp_path), "LC_ALL": "C"}
    listed = subprocess.run(["du", "-a", "."], cwd=tree, env=env, capture_output=True, text=True, timeout=60)
    assert listed.returncode == 0, listed.stderr
    ordered = subprocess.run(
        ["sort", "-k2"], input=listed.stdout, env=env, capture_output=True, text=True, timeout=60
    ).stdout
    sizes = [line.split("\t")[0] for line in ordered.splitlines()]
    assert len({len(size) for size in sizes}) > 1, ordered  # The widths differ, as in the note.

    result = _bea(tmp_path, "treeify", "-F", stdin=ordered)

    assert result.returncode == 0, result.stderr
    lines = result.stdout.splitlines()
    assert [line.split()[-1] for line in lines] == [".", ".", "docs", "2026", "a.txt", "big.bin", "note.txt"]
    assert "./" not in result.stdout
    assert all("-- " in line for line in lines[1:]), result.stdout
    # The bare `.` branch line sits where the rows under it show, one level left of `docs`.
    assert lines[1].index("`-- .") == lines[2].index("|-- docs") - 4, result.stdout
