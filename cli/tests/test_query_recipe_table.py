"""The recipes in BQL refusals read the table the refused query reads (w1/651).

They were written for postings whatever the query named: the `GROUP BY tags`
recipe, refused on `#transactions`, ran without the table and counted each
transaction once per posting, and the `IN` and `ANY` examples named `number`
and `tags` on tables that have neither. Each test takes the recipes out of a
refusal and runs them.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]

LEDGER = """\
2026-01-01 open Assets:Bank EUR
2026-01-01 open Expenses:Food EUR
2026-01-02 price USD 0.90 EUR
2026-01-02 event "location" "Paris"
2026-01-05 * "Shop" "Bread" #grocery ^inv-1
  Expenses:Food  3.00 EUR
  Assets:Bank
2026-01-05 note Assets:Bank "hi" #car #bike ^inv-2
2026-01-06 balance Assets:Bank -3.00 EUR
"""

#: Each combination and its count, by table and column; the other directives in `#entries` have none.
COUNTS = {
    ("#transactions", "tags"): [["grocery", 1]],
    ("#transactions", "links"): [["inv-1", 1]],
    ("#entries", "tags"): [["bike,car", 1], ["grocery", 1]],
    ("#entries", "links"): [["inv-1", 1], ["inv-2", 1]],
}


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    (tmp_path / "main.bean").write_text(LEDGER)
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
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
        cwd=tmp_path,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _rows(tmp_path: Path, query: str) -> list[list[object]]:
    result = _bea(tmp_path, "--json", "--file", "main.bean", "query", query)
    assert result.returncode == 0, f"{query}\n{result.stderr}"
    return json.loads(result.stdout)["data"]["rows"]


def _advice(tmp_path: Path, query: str) -> list[str]:
    """The refusal's details, without the query and caret it repeats."""
    result = _bea(tmp_path, "--json", "--file", "main.bean", "query", query)
    assert result.returncode == 2, result.stdout + result.stderr
    return [line for line in json.loads(result.stderr)["error"].get("details", []) if not line.startswith("  ")]


def _recipe(advice: list[str], lead: str) -> str:
    """The query after this lead, without the note that follows a dash."""
    (line,) = [line for line in advice if line.startswith(lead)]
    return line.removeprefix(lead).split(" — ")[0]


def _labelled(rows: list[list[object]]) -> list[list[object]]:
    """The rows that name a combination, in sorted order."""
    return sorted(row for row in rows if row[0])


@pytest.mark.parametrize("form", ["SELECT {0}, count(*) FROM {1} GROUP BY {0}", "SELECT DISTINCT {0} FROM {1}"])
@pytest.mark.parametrize(("table", "column"), COUNTS)
def test_the_set_recipes_read_the_table_in_the_query(tmp_path: Path, table: str, column: str, form: str) -> None:
    advice = _advice(tmp_path, form.format(column, table))
    counts = COUNTS[table, column]
    assert _labelled(_rows(tmp_path, _recipe(advice, "Counts per combination: "))) == counts
    distinct = _rows(tmp_path, _recipe(advice, "Distinct combinations: "))
    assert _labelled(distinct) == [[text] for text, _ in counts]
    one = _recipe(advice, f"One {column[:-1]} at a time: ").replace("'inv-1'", "'inv-2'").replace("grocery", "car")
    # The note is an entry and not a transaction.
    assert len(_rows(tmp_path, one)) == (table == "#entries")


def test_a_subquery_is_named_by_its_text(tmp_path: Path) -> None:
    tagged = "(SELECT tags FROM #transactions WHERE payee = 'Shop')"
    advice = _advice(tmp_path, f"SELECT tags, count(*) FROM {tagged} GROUP BY tags")
    for lead, rows in {
        "Counts per combination: ": [["grocery", 1]],
        "Distinct combinations: ": [["grocery"]],
        "One tag at a time: ": [[["grocery"]]],
    }.items():
        recipe = _recipe(advice, lead)
        assert f"FROM {tagged}" in recipe
        assert _rows(tmp_path, recipe) == rows

    # DISTINCT names the column under the alias, so its recipes read the table under the subquery.
    advice = _advice(tmp_path, "SELECT DISTINCT t FROM (SELECT tags AS t FROM #transactions)")
    assert _rows(tmp_path, _recipe(advice, "Counts per combination: ")) == [["grocery", 1]]


@pytest.mark.parametrize(
    ("query", "recipe"),
    [
        (
            "SELECT meta, count(*) FROM #entries GROUP BY meta",
            "Group by its text instead: SELECT str(meta), ... FROM #entries GROUP BY str(meta)",
        ),
        (
            "SELECT meta, count(*) FROM #entries",
            "Group by its text instead: SELECT str(meta), ... FROM #entries GROUP BY str(meta)",
        ),
        (
            "SELECT date, tags, count(*) FROM #transactions GROUP BY date",
            "Group by its text as well: SELECT joinstr(tags), ... FROM #transactions GROUP BY date, joinstr(tags)",
        ),
        (
            "SELECT type, date, count(*) FROM #entries GROUP BY type ORDER BY date",
            "Or select an aggregate of it instead: SELECT max(date), ... FROM #entries ORDER BY max(date)",
        ),
        (
            "SELECT t, count(*) FROM (SELECT tags AS t FROM #transactions) GROUP BY t",
            "Group by its text instead: SELECT joinstr(t), ... FROM (SELECT tags AS t FROM #transactions) "
            "GROUP BY joinstr(t)",
        ),
    ],
)
def test_the_grouping_recipes_name_the_table(tmp_path: Path, query: str, recipe: str) -> None:
    assert recipe in _advice(tmp_path, query)


def test_the_distinct_text_recipe_names_the_table(tmp_path: Path) -> None:
    result = _bea(tmp_path, "query", "--source", "main.bean", "SELECT DISTINCT meta FROM #entries")
    assert result.returncode == 2, result.stdout
    assert "Select its text instead: SELECT DISTINCT str(meta) FROM #entries\n" in result.stderr


#: A text column and a date to misuse, by table, and whether the table has `account` and `tags`.
MEMBERSHIP = {
    "#balances": ("account", "date", True, False),
    "#accounts": ("account", "open.date", True, False),
    "#prices": ("currency", "date", False, False),
    "#events": ("type", "date", False, False),
    "#entries": ("type", "date", False, True),
    "#notes": ("account", "date", True, True),
    # A nested SELECT with no FROM reads the outer table, here a subquery's columns.
    "(SELECT account, date)": ("account", "date", True, False),
}


@pytest.mark.parametrize("table", MEMBERSHIP)
def test_the_membership_recipes_run_on_the_table(tmp_path: Path, table: str) -> None:
    text, date, has_account, has_tags = MEMBERSHIP[table]
    for keyword, condition in {
        "IN": f"{text} IN {date}",
        "NOT IN": f"{text} NOT IN {date}",
        "ANY": f"{text} = ANY({date})",
        "ALL": f"{text} = ALL({date})",
    }.items():
        advice = _advice(tmp_path, f"SELECT 1 AS one FROM {table} WHERE {condition}")
        tests = [found for line in advice for found in re.findall(r": ('grocery' .*|account .*)$", line)]
        assert any(test.startswith("account ") for test in tests) == has_account, advice
        assert any(test.startswith("'grocery' ") for test in tests) == (has_tags and keyword != "ALL"), advice
        assert not advice or not advice[0].startswith("Or "), advice
        for test in tests:
            _rows(tmp_path, f"SELECT 1 AS one FROM {table} WHERE {test}")


def test_a_nested_select_is_advised_for_its_own_table(tmp_path: Path) -> None:
    query = "SELECT account WHERE date IN (SELECT date FROM #balances WHERE account IN date)"
    assert _advice(tmp_path, query) == [
        "Test each row of a subquery: account IN (SELECT account FROM #postings WHERE number > 0)"
    ]


def test_a_query_on_postings_keeps_its_recipes(tmp_path: Path) -> None:
    for source in ("", " FROM #postings", " FROM year = 2026"):
        assert _advice(tmp_path, f"SELECT tags, count(*){source} GROUP BY tags")[1:4] == [
            "Distinct combinations: SELECT DISTINCT joinstr(tags) — one row per combination, its tags in sorted order.",
            "Counts per combination: SELECT joinstr(tags), count(*) GROUP BY joinstr(tags)",
            "One tag at a time: SELECT date, narration WHERE 'grocery' IN tags",
        ]
    assert _advice(tmp_path, "SELECT date WHERE account = ANY(number)") == [
        "Compare with each row of a subquery instead: account = ANY(SELECT account WHERE number > 0)",
        "Or test whether a set such as tags holds a value with IN: 'grocery' IN tags",
    ]
