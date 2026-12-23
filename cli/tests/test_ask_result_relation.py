"""Ask names the relation a query reads from its code, not its literals or comments (w5/892).

`WHERE narration ~ 'from entries'` was taken for `FROM entries`, and a comment
between `FROM` and `#entries` hid the real one, so the result was labelled
with the wrong table and a posting count lost (or wrongly gained) its warning.

A relation the label did not know (`#transactions`, `#notes`, `#events`) read as
postings too, so a correct transaction count came with the warning that it
counts postings (w1/674).
"""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

import pytest

from cli.ask.agent import _SYSTEM_PROMPT
from cli.ask.results import TABLES, format_result, table_named

COUNT = {"columns": [{"name": "count(*)", "type": "int"}], "rows": [[4]]}


@pytest.mark.parametrize(
    ("query", "table"),
    [
        ("SELECT count(*) WHERE narration ~ 'from entries'", "postings"),
        ("SELECT count(*) /* from entries */ WHERE narration ~ '(from) entries'", "postings"),
        ("SELECT count(*) -- from entries\nWHERE account = 'Assets:Cash'", "postings"),
        ("SELECT count(*) FROM /* choose entry source */ #entries WHERE type = 'transaction'", "entries"),
        ("SELECT count(*) FROM #entries WHERE type = 'transaction'", "entries"),
        ('SELECT count(*) FROM "entries"', "entries"),
        ("SELECT 'it''s from entries' FROM #prices", "prices"),
    ],
    ids=["literal", "comment-and-regex", "line-comment", "commented-from", "plain-entries", "quoted", "escaped-quote"],
)
def test_the_relation_comes_from_code(query: str, table: str) -> None:
    assert table_named(query) == table


def test_a_posting_count_keeps_its_warning_and_an_entry_count_does_not() -> None:
    postings = format_result("SELECT count(*) WHERE narration ~ 'from entries'", COUNT)
    entries = format_result("SELECT count(*) FROM /* source */ #entries WHERE type = 'transaction'", COUNT)

    # A count is one group of the rows it counts, not one of them (w1/530).
    assert postings.startswith("1 row(s) from the postings table (one row per group, not per posting")
    assert "count(*) counts postings, not transactions" in postings
    assert entries.startswith("1 row(s) from the entries table (one row per group, not per entry")
    assert "counts postings" not in entries


@pytest.mark.parametrize(
    ("table", "one"), [("transactions", "transaction"), ("notes", "note"), ("events", "event"), ("entries", "entry")]
)
@pytest.mark.parametrize("prefix", ["#", ""])
def test_a_directive_table_is_named_with_its_own_rows(table: str, one: str, prefix: str) -> None:
    dates = {"columns": [{"name": "date", "type": "date"}], "rows": [["2025-01-02"]]}
    listed = format_result(f"SELECT date FROM {prefix}{table}", dates)
    counted = format_result(f"SELECT count(*) FROM {prefix}{table}", COUNT)

    assert listed.startswith(f"1 row(s) from the {table} table (one row per {one}).\n")
    assert counted.startswith(f"1 row(s) from the {table} table (one row per group, not per {one}:")
    assert "posting" not in listed + counted


def test_every_table_the_engine_has_is_known_to_the_label_and_the_prompt(tmp_path: Path) -> None:
    """A table Beanquery adds must not fall back to postings unnoticed."""
    ledger = tmp_path / "main.bean"
    ledger.write_text("2025-01-01 open Assets:Bank\n", encoding="utf-8")
    result = subprocess.run(
        [sys.executable, "-m", "cli.main", "--file", str(ledger), "query", ".tables"],
        capture_output=True,
        text=True,
        stdin=subprocess.DEVNULL,
        timeout=120,
    )

    assert result.returncode == 0, result.stderr
    listed = set(result.stdout.split())
    assert listed == set(TABLES)
    assert listed <= set(re.findall(r"#(\w+)", _SYSTEM_PROMPT))
