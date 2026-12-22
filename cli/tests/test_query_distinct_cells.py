"""DISTINCT compares a set, a list, metadata or a NULL in any column (w1/652).

Beanquery unpacks a set or a dictionary into the row's hash, so
`SELECT DISTINCT date, tags FROM #entries` stopped with a raw TypeError at the
first `open`, whose tags are NULL, and one set column alone did not compile.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
from beanquery.sources.beancount import _TABLES

ROOT = Path(__file__).resolve().parents[1]

# `car` and `bike` land in either order in a set, by the order they are written
# in, under some hash seeds; 3 is one.
SEED = "3"
LEDGER = """\
2026-01-01 open Assets:Bank EUR
2026-01-01 open Expenses:Food EUR
2026-01-05 * "Shop" "Bread" #car #bike ^inv-1 ^inv-2
  Expenses:Food  3.00 EUR
  Assets:Bank
2026-01-05 * "Shop" "Rolls" #bike #car ^inv-2 ^inv-1
  Expenses:Food  3.00 EUR
  Assets:Bank
2026-01-05 * "Shop" "Untagged"
  Expenses:Food  3.00 EUR
  Assets:Bank
"""


def _bea(tmp_path: Path, *args: str, ledger: str = LEDGER) -> subprocess.CompletedProcess[str]:
    (tmp_path / "main.bean").write_text(ledger)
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
        timeout=120,
    )


def _rows(tmp_path: Path, query: str, ledger: str = LEDGER) -> list[list[Any]]:
    result = _bea(tmp_path, "--json", "--file", "main.bean", "query", query, ledger=ledger)
    assert result.returncode == 0, f"{query}\n{result.stderr}"
    rows = json.loads(result.stdout)["data"]["rows"]
    return [[sorted(cell) if isinstance(cell, list) else cell for cell in row] for row in rows]


def _source_lines(tmp_path: Path, query: str, ledger: str = LEDGER) -> list[str]:
    result = _bea(tmp_path, "query", "--source", "main.bean", query, ledger=ledger)
    assert result.returncode == 0, f"{query}\n{result.stderr}"
    return result.stdout.splitlines()[2:]


@pytest.mark.parametrize(("column", "members"), [("tags", ["bike", "car"]), ("links", ["inv-1", "inv-2"])])
def test_a_null_set_is_one_value_apart_from_the_empty_set(tmp_path: Path, column: str, members: list[str]) -> None:
    beside = f"SELECT DISTINCT date, {column} FROM #entries"
    assert _rows(tmp_path, beside) == [["2026-01-01", None], ["2026-01-05", members], ["2026-01-05", []]]
    assert len(_source_lines(tmp_path, beside)) == 3

    alone = f"SELECT DISTINCT {column} FROM #entries"
    assert _rows(tmp_path, alone) == [[None], [members], [[]]]
    assert len(_source_lines(tmp_path, alone)) == 3


def test_metadata_beside_a_null_set(tmp_path: Path) -> None:
    query = "SELECT DISTINCT meta, tags FROM #entries"
    assert _rows(tmp_path, query) == [[{}, None], [{}, ["bike", "car"]], [{}, []]]
    # The loader's keys, which --source compares, differ on every directive.
    assert len(_source_lines(tmp_path, query)) == 5


def test_other_accounts_and_accounts_answer_alone(tmp_path: Path) -> None:
    assert sorted(_rows(tmp_path, "SELECT DISTINCT other_accounts")) == [[["Assets:Bank"]], [["Expenses:Food"]]]
    assert _rows(tmp_path, "SELECT DISTINCT accounts") == [[["Assets:Bank", "Expenses:Food"]]]


def test_source_reads_null_metadata_a_function_returns(tmp_path: Path) -> None:
    for call in ("open_meta('Assets:Nope')", "commodity_meta('NOPE')"):
        assert len(_source_lines(tmp_path, f"SELECT DISTINCT 1 AS one, {call}")) == 1


#: One directive for each table the ledger above leaves empty; Assets:Old alone has a `close`.
OTHER_DIRECTIVES = """\
2026-01-01 open Assets:Old
2026-01-02 commodity EUR
2026-01-02 price USD 0.90 EUR
2026-01-02 event "location" "Paris"
2026-01-06 note Assets:Bank "hi" #car
2026-01-06 document Assets:Bank "main.bean"
2026-01-07 balance Assets:Bank -9.00 EUR
2026-01-08 close Assets:Old
"""


@pytest.mark.parametrize("table", [table.name for table in _TABLES])
def test_every_column_of_a_table_answers(tmp_path: Path, table: str) -> None:
    ledger = LEDGER + OTHER_DIRECTIVES
    (columns,) = [known.columns for known in _TABLES if known.name == table]
    query = f"SELECT DISTINCT {', '.join(columns)} FROM #{table}"
    assert _rows(tmp_path, query, ledger)
    assert _source_lines(tmp_path, query, ledger)
