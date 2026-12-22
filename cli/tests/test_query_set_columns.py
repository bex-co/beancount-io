"""DISTINCT/GROUP BY on tags and links explains itself and offers a recipe (w3-routine/353)."""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """option "operating_currency" "USD"
2020-01-01 open Assets:Cash USD
2020-01-01 open Expenses:Food USD

2020-01-02 * "a" #grocery
  Expenses:Food   1.00 USD
  Assets:Cash    -1.00 USD

2020-01-03 * "b" #grocery #travel ^trip-1
  Expenses:Food   2.00 USD
  Assets:Cash    -2.00 USD
"""


def _bea(tmp_path: Path, *args: str, hash_seed: str | None = None) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    if hash_seed is not None:
        env["PYTHONHASHSEED"] = hash_seed
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=60,
    )


def _ledger(tmp_path: Path) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)
    return ledger


@pytest.mark.parametrize("column", ["tags", "links"])
def test_distinct_on_a_set_column_names_the_problem(tmp_path: Path, column: str) -> None:
    result = _bea(tmp_path, "--file", str(_ledger(tmp_path)), "query", f"SELECT DISTINCT {column}")
    assert result.returncode == 2, result.stdout + result.stderr
    assert f"cannot use DISTINCT or GROUP BY on {column}" in result.stderr
    assert f"joinstr({column})" in result.stderr
    # The leaked Python compile error is gone.
    assert "starred expression" not in result.stderr


def test_group_by_a_set_column_carries_the_same_recipes(tmp_path: Path) -> None:
    result = _bea(tmp_path, "--file", str(_ledger(tmp_path)), "query", "SELECT tags, count(*) GROUP BY tags")
    assert result.returncode == 2, result.stdout + result.stderr
    assert "joinstr(tags)" in result.stderr
    assert "'grocery' IN tags" in result.stderr


@pytest.mark.parametrize(
    ("query", "columns"),
    [
        ("SELECT DISTINCT links", ["links"]),
        ("SELECT links, count(*) GROUP BY links", ["links"]),
        ("SELECT DISTINCT tags", ["tags"]),
        ("SELECT tags, links, count(*) GROUP BY tags, links", ["tags", "links"]),
        ("SELECT tags AS t, links AS k, count(*) GROUP BY t, 2", ["tags", "links"]),
    ],
)
def test_each_recipe_names_the_column_the_query_uses_and_runs(tmp_path: Path, query: str, columns: list[str]) -> None:
    """The recipes for `links` were written for `tags`, and printed one blank row (w1/647)."""
    refused = _bea(tmp_path, "--json", "--file", str(_ledger(tmp_path)), "query", query)
    assert refused.returncode == 2, refused.stdout + refused.stderr
    details = json.loads(refused.stderr)["error"]["details"]
    recipes = [re.sub(r" — .*", "", detail.split(": ", 1)[1]) for detail in details if ": SELECT " in detail]

    members = {"tags": "grocery", "links": "inv-1"}
    assert recipes == [
        recipe
        for column in columns
        for recipe in (
            f"SELECT DISTINCT joinstr({column})",
            f"SELECT joinstr({column}), count(*) GROUP BY joinstr({column})",
            f"SELECT date, narration WHERE '{members[column]}' IN {column}",
        )
    ]
    for recipe in recipes:
        result = _bea(tmp_path, "--json", "--file", str(_ledger(tmp_path)), "query", recipe)
        assert result.returncode == 0, result.stderr


def test_json_callers_get_the_recipes_in_details(tmp_path: Path) -> None:
    result = _bea(tmp_path, "--json", "--file", str(_ledger(tmp_path)), "query", "SELECT DISTINCT tags")
    assert result.returncode == 2
    error = json.loads(result.stderr)["error"]
    assert error["category"] == "usage"
    assert any("joinstr(tags)" in detail for detail in error["details"])


#: One tag set and one link set, each written in both orders.
SAME_SET_LEDGER = """2026-01-01 open Assets:Cash USD
2026-01-01 open Expenses:Food USD

2026-01-05 * "Bakery" "Bread" #car #bike ^car ^bike
  Expenses:Food  4.00 USD
  Assets:Cash

2026-01-06 * "Bakery" "Rolls" #bike #car ^bike ^car
  Expenses:Food  3.00 USD
  Assets:Cash
"""


# Under seeds 1 and 3, `car` and `bike` share a hash slot, so upstream's
# joinstr read each set in its written order and split the combination in two;
# seed 2 is the control that never split (w1/501).
@pytest.mark.parametrize("seed", ["1", "2", "3"])
def test_the_recommended_recipes_actually_work(tmp_path: Path, seed: str) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(SAME_SET_LEDGER)

    def rows(query: str) -> list[list[object]]:
        result = _bea(tmp_path, "--json", "--file", str(ledger), "query", query, hash_seed=seed)
        assert result.returncode == 0, result.stderr
        return json.loads(result.stdout)["data"]["rows"]

    assert rows("SELECT DISTINCT joinstr(tags)") == [["bike,car"]]
    assert rows("SELECT DISTINCT joinstr(links)") == [["bike,car"]]
    assert rows(
        "SELECT joinstr(tags) AS combo, count(*) AS n, sum(number) AS total "
        "WHERE account = 'Expenses:Food' GROUP BY combo"
    ) == [["bike,car", 2, "7.00"]]
    assert rows("SELECT count(*) WHERE 'car' IN tags") == [[4]]


# `str()` of a set was Python's, which lists the members in hash order: under
# seeds 1 and 3 `GROUP BY str(tags)` split the combination in two, and the
# text of one set changed from run to run (w1/519).
@pytest.mark.parametrize("seed", ["1", "2", "3"])
@pytest.mark.parametrize("column", ["tags", "links"])
def test_str_of_a_set_is_one_text_in_every_run(tmp_path: Path, seed: str, column: str) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(SAME_SET_LEDGER)
    grouped = f"SELECT str({column}) AS t, count(*) AS n WHERE account = 'Expenses:Food' GROUP BY t"

    result = _bea(tmp_path, "--json", "--file", str(ledger), "query", grouped, hash_seed=seed)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["data"]["rows"] == [["frozenset({'bike', 'car'})", 2]]
    native = _bea(tmp_path, "query", "--source", str(ledger), "-f", "csv", grouped, hash_seed=seed)
    assert native.returncode == 0, native.stderr
    assert native.stdout.splitlines()[1:] == ["\"frozenset({'bike', 'car'})\",2"]


def test_str_of_an_empty_set_keeps_upstreams_text(tmp_path: Path) -> None:
    result = _bea(
        tmp_path, "--json", "--file", str(_ledger(tmp_path)), "query", "SELECT DISTINCT str(tags), str(links)"
    )
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["data"]["rows"] == [
        ["frozenset({'grocery'})", "frozenset()"],
        ["frozenset({'grocery', 'travel'})", "frozenset({'trip-1'})"],
    ]


def test_distinct_on_an_ordinary_column_is_unchanged(tmp_path: Path) -> None:
    result = _bea(tmp_path, "--json", "--file", str(_ledger(tmp_path)), "query", "SELECT DISTINCT account")
    assert result.returncode == 0, result.stderr
    rows = {row[0] for row in json.loads(result.stdout)["data"]["rows"]}
    assert rows == {"Assets:Cash", "Expenses:Food"}


def test_group_by_accounts_names_the_set_problem(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)
    result = _bea(
        tmp_path, "--file", str(ledger), "query", "SELECT accounts, count(*) FROM transactions GROUP BY accounts"
    )
    assert result.returncode == 2, result.stderr
    assert "accounts" in result.stderr
    assert "issubclass" not in result.stderr
    assert "Traceback" not in result.stderr


def test_group_by_accounts_without_target_still_names_it(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)
    result = _bea(tmp_path, "--file", str(ledger), "query", "SELECT count(*) FROM transactions GROUP BY accounts")
    assert result.returncode == 2, result.stderr
    assert "accounts" in result.stderr
    assert "issubclass" not in result.stderr


def test_distinct_on_other_accounts_names_it_and_its_own_recipe(tmp_path: Path) -> None:
    """A list per posting, with advice about itself rather than about tags (w5/563)."""
    result = _bea(tmp_path, "--json", "--file", str(_ledger(tmp_path)), "query", "SELECT DISTINCT other_accounts")

    assert result.returncode == 2, result.stdout + result.stderr
    error = json.loads(result.stderr)["error"]
    assert error["message"] == (
        "BQL cannot use DISTINCT or GROUP BY on other_accounts: a list is not a value it can compare."
    )
    assert "starred expression" not in result.stderr and "tags" not in result.stderr
    assert "Distinct combinations: SELECT DISTINCT joinstr(other_accounts)" in error["details"]
    recipe = _bea(
        tmp_path, "--json", "--file", str(_ledger(tmp_path)), "query", "SELECT DISTINCT joinstr(other_accounts)"
    )
    assert recipe.returncode == 0, recipe.stderr
    assert sorted(row[0] for row in json.loads(recipe.stdout)["data"]["rows"]) == ["Assets:Cash", "Expenses:Food"]
