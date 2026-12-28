"""`tags` and `links` on `#notes` and `#documents` group, deduplicate and read as sets (w1/649, w1/650).

Upstream types them `frozenset[str]`, so `GROUP BY tags` was refused with
`joinstr(tags)` recipes that no function matched there, and `DISTINCT tags`
listed one combination twice when two entries wrote it in another order.
`findfirst` and `length`, registered for `set`, matched nothing there either.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]

# `car` and `bike` land in either order in a set, by the order they are written
# in, under some hash seeds; 3 is one.
SEED = "3"
LEDGER = """\
2026-01-01 open Assets:Bank EUR
2026-01-02 note Assets:Bank "a" #car #bike ^inv-1
2026-01-03 note Assets:Bank "b" #bike #car
2026-01-04 note Assets:Bank "c"
2026-01-02 document Assets:Bank "a.pdf" #car #bike ^inv-1
2026-01-03 document Assets:Bank "b.pdf" #bike #car
2026-01-04 document Assets:Bank "c.pdf"
2026-01-05 * "Txn" #car #bike ^inv-1
  Assets:Bank   1 EUR
  Assets:Bank  -1 EUR
"""

#: Each combination and its count, whichever way it is asked for.
COUNTS = {"tags": [["", 1], ["bike,car", 2]], "links": [["", 2], ["inv-1", 1]]}

pytestmark = pytest.mark.parametrize("table", ["#notes", "#documents"])
both_columns = pytest.mark.parametrize("column", ["tags", "links"])


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    for name in "abc":
        (tmp_path / f"{name}.pdf").touch()
    (tmp_path / "main.bean").write_text(LEDGER)
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        PYTHONHASHSEED=SEED,
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=tmp_path,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=60,
    )


def _rows(tmp_path: Path, query: str) -> list[list[object]]:
    """The rows, a set written as its sorted members joined, in sorted order."""
    result = _bea(tmp_path, "--json", "--file", "main.bean", "query", query)
    assert result.returncode == 0, f"{query}\n{result.stderr}"
    rows = json.loads(result.stdout)["data"]["rows"]
    return sorted([",".join(sorted(cell)) if isinstance(cell, list) else cell for cell in row] for row in rows)


@both_columns
def test_group_by_counts_each_combination_once(tmp_path: Path, table: str, column: str) -> None:
    for query in (
        f"SELECT {column}, count(*) FROM {table} GROUP BY {column}",
        f"SELECT {column} AS c, count(*) FROM {table} GROUP BY 1",
        f"SELECT joinstr({column}), count(*) FROM {table} GROUP BY joinstr({column})",
    ):
        assert _rows(tmp_path, query) == COUNTS[column], query


@both_columns
def test_distinct_lists_each_combination_once(tmp_path: Path, table: str, column: str) -> None:
    combinations = [[text] for text, _ in COUNTS[column]]
    for selected in (column, f"joinstr({column})"):
        query = f"SELECT DISTINCT {selected} FROM {table}"
        assert _rows(tmp_path, query) == combinations, query


@both_columns
def test_source_runs_the_same_queries(tmp_path: Path, table: str, column: str) -> None:
    for query in (
        f"SELECT {column}, count(*) FROM {table} GROUP BY {column}",
        f"SELECT DISTINCT {column} FROM {table}",
        f"SELECT DISTINCT joinstr({column}) FROM {table}",
    ):
        result = _bea(tmp_path, "query", "--source", "main.bean", query)
        assert result.returncode == 0, f"{query}\n{result.stderr}"
        assert len(result.stdout.splitlines()) == 2 + len(COUNTS[column]), result.stdout


@pytest.mark.parametrize(
    ("column", "pattern", "cells"),
    [
        ("tags", "car", [["car", 2], ["car", 2], [None, 0]]),
        # Both members match, so the first in sorted order is the answer.
        ("tags", ".", [["bike", 2], ["bike", 2], [None, 0]]),
        ("links", "inv", [["inv-1", 1], [None, 0], [None, 0]]),
    ],
)
def test_findfirst_and_length_read_the_members(
    tmp_path: Path, table: str, column: str, pattern: str, cells: list[list[object]]
) -> None:
    query = f"SELECT findfirst('{pattern}', {column}) AS f, length({column}) AS n FROM {table} ORDER BY date"
    result = _bea(tmp_path, "--json", "--file", "main.bean", "query", query)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["data"]["rows"] == cells

    source = _bea(tmp_path, "query", "--source", "main.bean", query)
    assert source.returncode == 0, source.stderr
    assert [line.split() for line in source.stdout.splitlines()[2:]] == [
        [str(cell) for cell in row if cell is not None] for row in cells
    ]


@both_columns
def test_the_missing_column_remedies_run(tmp_path: Path, table: str, column: str) -> None:
    refused = _bea(
        tmp_path,
        "--json",
        "--file",
        "main.bean",
        "query",
        f"SELECT account, {column}, count(*) FROM {table} GROUP BY account",
    )
    assert refused.returncode == 2, refused.stdout
    assert json.loads(refused.stderr)["error"]["details"][1:] == [
        f"Group by it as well: GROUP BY account, {column}",
        f"Or select an aggregate of it instead: max({column})",
    ]
    assert _rows(tmp_path, f"SELECT account, {column}, count(*) FROM {table} GROUP BY account, {column}") == [
        ["Assets:Bank", *row] for row in COUNTS[column]
    ]
    assert len(_rows(tmp_path, f"SELECT account, max({column}), count(*) FROM {table} GROUP BY account")) == 1


def test_any_reads_the_members_as_text_under_an_alias(tmp_path: Path, table: str) -> None:
    query = f"SELECT date FROM (SELECT date, tags AS t FROM {table}) WHERE 'car' = ANY(t)"
    assert _rows(tmp_path, query) == [["2026-01-02"], ["2026-01-03"]]
