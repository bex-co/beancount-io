"""bea's recipe for grouping by metadata groups, and DISTINCT dedupes what it shows (w1/517).

`SELECT meta, count(*)` is refused with the recipe `str(meta) ... GROUP BY
str(meta)`, and `DISTINCT meta FROM entries` with `DISTINCT str(meta)`. BQL's
`str()` of a metadata dictionary was Python's, carrying the loader's
`filename`, `lineno` and `__tolerances__` keys: every posting was its own
group, printing the ledger's absolute path. DISTINCT compared the raw
dictionary too, so `SELECT DISTINCT entry.meta` repeated identical cells.
`str()` then kept the order the keys were written in, so one set of keys
written in two orders was two groups while DISTINCT listed it once (w1/519).

`bea --json query` asks the engine exactly what `bea ask`'s BQL tool asks it
(`query --file F --format json -- Q`), so the JSON cases cover that tool too.
"""

from __future__ import annotations

import csv
import io
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]

LEDGER = """2026-01-01 open Assets:Cash USD
2026-01-01 open Expenses:Food USD
2026-01-02 * "Shop" "Bread"
  category: "groceries"
  Expenses:Food  3.00 USD
    receipt: "yes"
  Assets:Cash
2026-01-03 * "Shop" "Milk"
  category: "groceries"
  Expenses:Food  2.00 USD
    receipt: "yes"
  Assets:Cash
2026-01-04 * "Cafe" "Coffee"
  category: "eating-out"
  Expenses:Food  4.00 USD
  Assets:Cash
"""
FOOD = "WHERE account = 'Expenses:Food'"
GROUPED = f"SELECT str(entry.meta) AS m, count(*) AS n {FOOD} GROUP BY m"
INTERNAL = ("filename", "lineno", "__", "Decimal(")


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        HOME=str(tmp_path / "home"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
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


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    path = tmp_path / "main.bean"
    path.write_text(LEDGER, encoding="utf-8")
    return path


def _answer(tmp_path: Path, *args: str) -> str:
    result = _bea(tmp_path, *args)
    assert result.returncode == 0, result.stdout + result.stderr
    return result.stdout


def _no_internals(text: str, ledger: Path) -> None:
    for leaked in (*INTERNAL, str(ledger)):
        assert leaked not in text


def _text_rows(text: str) -> list[list[str]]:
    """A text table's body, each row split on the two-space column gap."""
    return [[cell.strip() for cell in line.split("  ") if cell.strip()] for line in text.splitlines()[2:]]


def test_the_refusal_names_the_grouping_recipe(tmp_path: Path, ledger: Path) -> None:
    result = _bea(tmp_path, "--file", str(ledger), "query", f"SELECT entry.meta, count(*) {FOOD}")
    assert result.returncode == 2, result.stdout + result.stderr
    assert "SELECT str(entry.meta), ... GROUP BY str(entry.meta)" in result.stderr


def test_the_recipe_groups_by_the_written_keys_in_text_csv_and_json(tmp_path: Path, ledger: Path) -> None:
    text = _answer(tmp_path, "--file", str(ledger), "query", GROUPED)
    table = _answer(tmp_path, "--file", str(ledger), "query", "-f", "csv", GROUPED)
    document = _answer(tmp_path, "--json", "--file", str(ledger), "query", GROUPED)

    expected = [['{"category": "groceries"}', "2"], ['{"category": "eating-out"}', "1"]]
    assert _text_rows(text) == expected
    assert list(csv.reader(io.StringIO(table)))[1:] == expected
    rows = json.loads(document)["data"]["rows"]
    assert rows == [['{"category": "groceries"}', 2], ['{"category": "eating-out"}', 1]]
    _no_internals(text + table + json.dumps(rows), ledger)


def test_posting_metadata_groups_the_same_way(tmp_path: Path, ledger: Path) -> None:
    out = _answer(
        tmp_path, "--file", str(ledger), "query", f"SELECT str(meta), count(*) {FOOD} GROUP BY str(meta)", "-f", "csv"
    )

    assert list(csv.reader(io.StringIO(out)))[1:] == [['{"receipt": "yes"}', "2"], ["{}", "1"]]
    _no_internals(out, ledger)


def test_str_of_metadata_is_its_cell_and_other_values_keep_upstreams_text(tmp_path: Path, ledger: Path) -> None:
    out = _answer(
        tmp_path,
        "--json",
        "--file",
        str(ledger),
        "query",
        f"SELECT entry.meta, str(entry.meta), str(TRUE), str(number), str(date) {FOOD} LIMIT 1",
    )

    (row,) = json.loads(out)["data"]["rows"]
    assert row == [{"category": "groceries"}, '{"category": "groceries"}', "TRUE", "3.00", "2026-01-02"]


def test_distinct_metadata_lists_each_set_of_written_keys_once(tmp_path: Path, ledger: Path) -> None:
    entry_meta = _answer(tmp_path, "--file", str(ledger), "query", "-f", "csv", f"SELECT DISTINCT entry.meta {FOOD}")
    posting_meta = _answer(tmp_path, "--file", str(ledger), "query", "-f", "csv", f"SELECT DISTINCT meta {FOOD}")
    document = _answer(tmp_path, "--json", "--file", str(ledger), "query", f"SELECT DISTINCT entry.meta {FOOD}")

    assert list(csv.reader(io.StringIO(entry_meta)))[1:] == [
        ['{"category": "groceries"}'],
        ['{"category": "eating-out"}'],
    ]
    assert list(csv.reader(io.StringIO(posting_meta)))[1:] == [['{"receipt": "yes"}'], ["{}"]]
    assert json.loads(document)["data"]["rows"] == [[{"category": "groceries"}], [{"category": "eating-out"}]]


def test_distinct_metadata_from_entries_answers_instead_of_failing_to_hash(tmp_path: Path, ledger: Path) -> None:
    # Each transaction's metadata holds the `__tolerances__` dictionary, which
    # upstream's DISTINCT could not hash.
    out = _answer(tmp_path, "--file", str(ledger), "query", "-f", "csv", "SELECT DISTINCT meta FROM entries")

    assert list(csv.reader(io.StringIO(out)))[1:] == [
        ["{}"],
        ['{"category": "groceries"}'],
        ['{"category": "eating-out"}'],
    ]


def test_distinct_metadata_ignores_the_order_keys_were_written_in(tmp_path: Path) -> None:
    ledger = tmp_path / "order.bean"
    ledger.write_text(
        "2026-01-01 open Assets:Cash USD\n"
        "2026-01-01 open Expenses:Food USD\n"
        '2026-01-02 * "a"\n  ref: "1"\n  kind: "x"\n  Expenses:Food  1 USD\n  Assets:Cash\n'
        '2026-01-03 * "b"\n  kind: "x"\n  ref: "1"\n  Expenses:Food  1 USD\n  Assets:Cash\n'
        '2026-01-04 * "c"\n  ref: "1"\n  kind: "y"\n  Expenses:Food  1 USD\n  Assets:Cash\n',
        encoding="utf-8",
    )

    out = _answer(tmp_path, "--file", str(ledger), "query", "-f", "csv", f"SELECT DISTINCT entry.meta {FOOD}")

    assert list(csv.reader(io.StringIO(out)))[1:] == [['{"ref": "1", "kind": "x"}'], ['{"ref": "1", "kind": "y"}']]


#: One set of keys, written in a different order on each transaction (w1/519).
KEY_ORDER_LEDGER = """2026-01-01 open Assets:Cash USD
2026-01-01 open Expenses:Food USD
2026-01-02 * "Shop" "Bread"
  category: "groceries"
  receipt: "yes"
  Expenses:Food  3.00 USD
    note: "a"
    kind: "b"
  Assets:Cash
2026-01-03 * "Shop" "Milk"
  receipt: "yes"
  category: "groceries"
  Expenses:Food  2.00 USD
    kind: "b"
    note: "a"
  Assets:Cash
"""


def test_grouping_by_str_of_metadata_counts_one_set_in_any_key_order(tmp_path: Path) -> None:
    ledger = tmp_path / "order.bean"
    ledger.write_text(KEY_ORDER_LEDGER, encoding="utf-8")
    one_set = '{"category": "groceries", "receipt": "yes"}'

    for source in (("--file", str(ledger), "query"), ("query", "--source", str(ledger))):
        text = _answer(tmp_path, *source, GROUPED)
        table = _answer(tmp_path, *source, "-f", "csv", GROUPED)
        assert _text_rows(text) == [[one_set, "2"]], source
        assert list(csv.reader(io.StringIO(table)))[1:] == [[one_set, "2"]], source
    document = _answer(tmp_path, "--json", "--file", str(ledger), "query", GROUPED)
    assert json.loads(document)["data"]["rows"] == [[one_set, 2]]
    postings = _answer(
        tmp_path, "--file", str(ledger), "query", "-f", "csv", f"SELECT str(meta), count(*) {FOOD} GROUP BY str(meta)"
    )
    assert list(csv.reader(io.StringIO(postings)))[1:] == [['{"kind": "b", "note": "a"}', "2"]]

    # DISTINCT lists the same set once, its cell in the order the first row wrote it.
    distinct = _answer(tmp_path, "--file", str(ledger), "query", "-f", "csv", f"SELECT DISTINCT entry.meta {FOOD}")
    assert list(csv.reader(io.StringIO(distinct)))[1:] == [[one_set]]
    recipe = _answer(tmp_path, "query", "--source", str(ledger), "-f", "csv", "SELECT DISTINCT str(meta) FROM entries")
    assert list(csv.reader(io.StringIO(recipe)))[1:] == [["{}"], [one_set]]


def test_a_stored_query_dedupes_the_same_way(tmp_path: Path, ledger: Path) -> None:
    ledger.write_text(LEDGER + f'2026-01-05 query "kinds" "SELECT DISTINCT entry.meta {FOOD}"\n', encoding="utf-8")

    out = _answer(tmp_path, "--file", str(ledger), "query", "-f", "csv", ".run kinds")

    assert list(csv.reader(io.StringIO(out)))[1:] == [['{"category": "groceries"}'], ['{"category": "eating-out"}']]


def test_the_native_source_recipe_groups_and_its_distinct_stays_upstreams(tmp_path: Path, ledger: Path) -> None:
    grouped = _answer(tmp_path, "query", "--source", str(ledger), "-f", "csv", GROUPED)
    assert list(csv.reader(io.StringIO(grouped)))[1:] == [
        ['{"category": "groceries"}', "2"],
        ['{"category": "eating-out"}', "1"],
    ]

    # A native row prints the loader's keys, so DISTINCT still compares them:
    # one row per posting, and the entries table's refusal with its recipe.
    rows = _answer(tmp_path, "query", "--source", str(ledger), "-f", "csv", f"SELECT DISTINCT meta {FOOD}")
    assert len(list(csv.reader(io.StringIO(rows)))[1:]) == 3
    refused = _bea(tmp_path, "query", "--source", str(ledger), "SELECT DISTINCT meta FROM entries")
    assert refused.returncode == 2, refused.stdout + refused.stderr
    assert "SELECT DISTINCT str(meta)" in refused.stderr
    recipe = _answer(tmp_path, "query", "--source", str(ledger), "-f", "csv", "SELECT DISTINCT str(meta) FROM entries")
    assert list(csv.reader(io.StringIO(recipe)))[1:] == [
        ["{}"],
        ['{"category": "groceries"}'],
        ['{"category": "eating-out"}'],
    ]
