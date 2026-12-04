"""`bea treeify` refuses a row that comes after a row under it (w1/514).

Upstream draws its tree depth first and expects that order to be the input's.
A parent account after its child — a ranked `ORDER BY total DESC` or a
`GROUP BY` with no `ORDER BY` — printed the child flat outside the tree with
exit 0 (and `-o` saved it), or died on a bare `AssertionError` when any row
followed. A `-F` listing with each folder after its files is put in tree
order instead (w1/516).
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

from tests.test_treeify_unicode_accounts import _bea

LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Food:Dining USD
2026-01-01 open Expenses:Rent USD

2026-01-05 * "Grocer"
  Expenses:Food  80.00 USD
  Assets:Checking
2026-01-06 * "Bistro"
  Expenses:Food:Dining  120.00 USD
  Assets:Checking
2026-01-07 * "Landlord"
  Expenses:Rent  900.00 USD
  Assets:Checking
"""
RANKED = (
    "      account         total \n"
    "--------------------  ------\n"
    "Expenses:Rent         900.00\n"
    "Expenses:Food:Dining  120.00\n"
    "Expenses:Food          80.00\n"
)
RANKED_REFUSAL = "line 5 'Expenses:Food' comes after line 4 'Expenses:Food:Dining', which belongs under it"
FIRST_USE = """option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Food:Dining USD
2026-01-01 open Expenses:Food:Snacks USD

2026-01-04 * "Bistro"
  Expenses:Food:Dining  120.00 USD
  Assets:Checking
2026-01-05 * "Grocer"
  Expenses:Food  80.00 USD
  Assets:Checking
2026-01-06 * "Kiosk"
  Expenses:Food:Snacks  3.00 USD
  Assets:Checking
"""
CHILD_FIRST = "Expenses:Food:Dining   120\nExpenses:Food          80\nExpenses:Food:Snacks   3\n"
SORT_BY_ACCOUNT = "Sort the rows by that column first, as ORDER BY account does in a bea query."
REPEATED = "Assets:Bank           1\nAssets:Bank:Checking  2\nAssets:Bank           3\n"
# `du -a .` with its tabs expanded, as upstream needs a left-aligned column.
DU = (
    "8       ./docs/2026/jan.pdf\n"
    "4       ./docs/2026/feb.pdf\n"
    "12      ./docs/2026\n"
    "2       ./docs/readme.txt\n"
    "14      ./docs\n"
)


def _refused(result: subprocess.CompletedProcess[str], names: str) -> None:
    assert result.returncode == 2, result.stderr
    assert result.stdout == ""
    assert names in result.stderr, result.stderr
    assert SORT_BY_ACCOUNT in result.stderr, result.stderr
    assert "AssertionError" not in result.stderr
    assert "Traceback" not in result.stderr


def test_the_ranked_query_pipeline_is_refused(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER)
    select = "SELECT account, sum(number) AS total WHERE account ~ '^Expenses' GROUP BY account ORDER BY total DESC"
    queried = _bea(tmp_path, "--file", "main.bean", "query", select)
    assert queried.returncode == 0, queried.stderr
    assert [row.rstrip() for row in queried.stdout.splitlines()[2:]] == RANKED.splitlines()[2:], queried.stdout

    _refused(_bea(tmp_path, "treeify", stdin=queried.stdout), RANKED_REFUSAL)


@pytest.mark.parametrize(
    "form",
    [["ranked.txt"], [], ["-"], ["ranked.txt", "-o", "tree.txt"], ["-o", "tree.txt"]],
    ids=["file", "stdin", "dash", "file-output", "stdin-output"],
)
def test_every_input_form_refuses_and_writes_nothing(tmp_path: Path, form: list[str]) -> None:
    (tmp_path / "ranked.txt").write_text(RANKED)

    result = _bea(tmp_path, "treeify", *form, stdin=RANKED)

    _refused(result, RANKED_REFUSAL)
    assert not (tmp_path / "tree.txt").exists()


def test_a_parent_between_its_children_is_refused_not_an_assertion(tmp_path: Path) -> None:
    (tmp_path / "t.txt").write_text(CHILD_FIRST)

    result = _bea(tmp_path, "treeify", "t.txt")

    _refused(result, "line 2 'Expenses:Food' comes after line 1 'Expenses:Food:Dining'")


def test_an_unordered_group_by_is_refused_not_an_assertion(tmp_path: Path) -> None:
    """Rows of a `GROUP BY` without `ORDER BY` come in order of first use: Dining, Food, Snacks."""
    (tmp_path / "main.bean").write_text(FIRST_USE)
    select = "SELECT account, sum(position) WHERE account ~ '^Expenses' GROUP BY account"
    queried = _bea(tmp_path, "--file", "main.bean", "query", select)
    assert queried.returncode == 0, queried.stderr

    result = _bea(tmp_path, "treeify", stdin=queried.stdout)

    _refused(result, "line 4 'Expenses:Food' comes after line 3 'Expenses:Food:Dining'")


def test_the_same_account_again_after_its_child_is_refused(tmp_path: Path) -> None:
    result = _bea(tmp_path, "treeify", stdin=REPEATED)

    _refused(result, "line 3 'Assets:Bank' comes after line 2 'Assets:Bank:Checking'")


def test_a_folder_after_its_files_is_drawn_above_them(tmp_path: Path) -> None:
    """`-F` paths are put in tree order, keeping files in the order they first appear (w1/516)."""
    result = _bea(tmp_path, "treeify", "-F", stdin=DU)

    assert result.returncode == 0, result.stderr
    assert result.stdout == (
        "        `-- .\n"
        "14          `-- docs\n"
        "12              |-- 2026\n"
        "8               |   |-- jan.pdf\n"
        "4               |   `-- feb.pdf\n"
        "2               `-- readme.txt\n"
    )


def test_the_sorted_listing_draws_every_row_in_the_tree(tmp_path: Path) -> None:
    listing = "".join(sorted(DU.splitlines(keepends=True), key=lambda line: line.split()[1]))

    result = _bea(tmp_path, "treeify", "-F", stdin=listing)

    assert result.returncode == 0, result.stderr
    assert result.stdout == (
        "        `-- .\n"
        "14          `-- docs\n"
        "12              |-- 2026\n"
        "4               |   |-- feb.pdf\n"
        "8               |   `-- jan.pdf\n"
        "2               `-- readme.txt\n"
    )


@pytest.mark.parametrize(
    ("args", "rows", "names"),
    [
        (["-A"], "x:y    1\nx:y:z  2\nx:y    3\n", "line 3 'x:y' comes after line 2 'x:y:z'"),
        (
            ["-r", r"[a-z]+(\.[a-z]+)*", "-s", r"\."],
            "x.y    1\nx.y.z  2\nx.y    3\n",
            "line 3 'x.y' comes after line 2 'x.y.z'",
        ),
    ],
    ids=["loose-accounts", "own-pattern"],
)
def test_loose_and_own_patterns_are_checked_with_their_own_grammar(
    tmp_path: Path, args: list[str], rows: str, names: str
) -> None:
    _refused(_bea(tmp_path, "treeify", *args, stdin=rows), names)


def test_wide_names_are_quoted_as_written(tmp_path: Path) -> None:
    """The display-column stand-ins (w5/939) never reach the message."""
    table = "Expenses:F餐饮:L午餐  30.00\nExpenses:F餐饮       10.00\n"

    result = _bea(tmp_path, "treeify", stdin=table)

    _refused(result, "line 2 'Expenses:F餐饮' comes after line 1 'Expenses:F餐饮:L午餐'")


def test_rows_in_account_order_render_as_before(tmp_path: Path) -> None:
    table = (
        "      account         sum(position)\n"
        "--------------------  -------------\n"
        "Assets:Checking       -1103.00 USD\n"
        "Expenses:Food            80.00 USD\n"
        "Expenses:Food:Dining    120.00 USD\n"
        "Expenses:Food:Snacks      3.00 USD\n"
        "Expenses:Rent           900.00 USD\n"
    )

    result = _bea(tmp_path, "treeify", stdin=table)

    assert result.returncode == 0, result.stderr
    assert result.stdout == (
        "      account         sum(position)\n"
        "--------------------  -------------\n"
        "|-- Assets\n"
        "|   `-- Checking      -1103.00 USD\n"
        "`-- Expenses\n"
        "    |-- Food             80.00 USD\n"
        "    |   |-- Dining      120.00 USD\n"
        "    |   `-- Snacks        3.00 USD\n"
        "    `-- Rent            900.00 USD\n"
    )


def test_unsorted_roots_still_draw_a_root_twice(tmp_path: Path) -> None:
    """The w5/624 shape: another root between a child and its parent starts a new branch, inside the tree."""
    table = (
        "Expenses:Food:Dining    120.00 USD\n"
        "Assets:Checking       -1103.00 USD\n"
        "Expenses:Food            80.00 USD\n"
        "Expenses:Rent           900.00 USD\n"
    )

    result = _bea(tmp_path, "treeify", stdin=table)

    assert result.returncode == 0, result.stderr
    assert result.stdout == (
        "|-- Expenses\n"
        "|   `-- Food\n"
        "|       `-- Dining      120.00 USD\n"
        "|-- Assets\n"
        "|   `-- Checking      -1103.00 USD\n"
        "`-- Expenses\n"
        "    |-- Food             80.00 USD\n"
        "    `-- Rent            900.00 USD\n"
    )


def test_the_pinned_upstream_still_needs_the_check() -> None:
    """Retire `_check_row_order` once the engine pins a Beancount that draws these rows itself.

    beancount#1075 (merged after 3.2.3) draws a row naming a branch that
    already has rows under it as a new occurrence of that branch, in input
    order. When this fails, upstream does that: drop bea's refusal so ranked
    rows render as upstream draws them, and update USAGE's treeify paragraph.
    """
    result = subprocess.run(
        [sys.executable, "-m", "beancount.tools.treeify"],
        input=CHILD_FIRST,
        capture_output=True,
        text=True,
        timeout=60,
    )

    assert result.returncode == 1, (result.stdout, result.stderr)
    assert "AssertionError" in result.stderr
