"""An explicit `GROUP BY` on a column BQL cannot hash is refused as the implicit form is (w1/520).

`GROUP BY entry.meta` printed Beanquery's syntax tree (`"Attribute(operand=
Column(name='entry'), name='meta')"`, `"1"` for a position) and only a
`.tables` hint, while `SELECT entry.meta, count(*)` named the column, its type
and the `str(...)` recipe. A directive column (`entry`, `open`) compiles as a
hashable tuple and fails on its metadata, and was named in neither form.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from tests.conftest import StubModel, model_answer, model_tool_call
from tests.test_into_glob_create import _env

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """2026-01-01 open Assets:Cash USD
2026-01-01 open Expenses:Food USD
2026-01-02 * "Shop" "Bread"
  category: "groceries"
  Expenses:Food  3.00 USD
  Assets:Cash
2026-01-03 * "Shop" "Milk"
  category: "groceries"
  Expenses:Food  2.00 USD
  Assets:Cash
2026-01-04 query "by-meta" "SELECT entry.meta, count(*) GROUP BY entry.meta"
2026-01-04 query "by-entry" "SELECT entry, count(*) GROUP BY entry"
"""

#: Each explicit shape, with the column as the refusal must spell it and its type.
#: `#accounts` names the table under `--source` too, where a bare `accounts` is the column.
EXPLICIT = [
    ("SELECT entry.meta, count(*) GROUP BY entry.meta", "entry.meta", "dict"),
    ("SELECT entry.meta, count(*) GROUP BY 1", "entry.meta", "dict"),
    ("SELECT meta AS m, count(*) GROUP BY m", "meta", "dict"),
    ("SELECT count(*) GROUP BY meta", "meta", "dict"),
    ("SELECT balance, count(*) GROUP BY balance", "balance", "Inventory"),
    ("SELECT balance AS b, count(*) GROUP BY 1", "balance", "Inventory"),
    ("SELECT open.meta, count(*) FROM #accounts GROUP BY open.meta", "open.meta", "dict"),
    # A list `joinstr` does not take, unlike `other_accounts` (w1/647).
    ("SELECT open.currencies, count(*) FROM #accounts GROUP BY 1", "open.currencies", "list"),
]

#: What the old refusal leaked: the syntax tree, and a remedy for a missing column.
LEAKS = ("Column(name=", "Attribute(", '"1"', "non-hashable", ".tables", "Traceback", "TypeError")


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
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
        capture_output=True,
        text=True,
        timeout=120,
        stdin=subprocess.DEVNULL,
    )


def _ledger(tmp_path: Path) -> str:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER, encoding="utf-8")
    return str(ledger)


def _refusal(tmp_path: Path, mode: str, query: str) -> tuple[str, list[str]]:
    """The refusal's message and detail lines, from one surface."""
    ledger = _ledger(tmp_path)
    if mode == "json":
        result = _bea(tmp_path, "--json", "--file", ledger, "query", query)
        assert result.returncode == 2, result.stdout + result.stderr
        error = json.loads(result.stderr)["error"]
        assert error["category"] == "usage"
        return error["message"], error["details"]
    args = ["query", "--source", ledger, query] if mode == "source" else ["--file", ledger, "query", query]
    result = _bea(tmp_path, *args)
    assert result.returncode == 2, result.stdout + result.stderr
    assert result.stdout == ""
    first, *details = result.stderr.splitlines()
    return first.split(": ", 1)[1], [line.strip() for line in details]


@pytest.mark.parametrize("mode", ["text", "json", "source"])
@pytest.mark.parametrize(("query", "column", "kind"), EXPLICIT)
def test_an_explicit_group_by_names_the_column_its_type_and_the_recipe(
    tmp_path: Path, mode: str, query: str, column: str, kind: str
) -> None:
    message, details = _refusal(tmp_path, mode, query)

    assert message == f"Cannot run this BQL query: BQL cannot group by {column} ({kind}), which it cannot hash."
    # The recipe reads the query's table: postings need no FROM (w1/651).
    table = " FROM #accounts" if "#accounts" in query else ""
    assert details == [
        f"Group by its text instead: SELECT str({column}), ...{table} GROUP BY str({column})",
        "Or select it without GROUP BY or an aggregate.",
    ]
    for leak in LEAKS:
        assert leak not in message + "\n".join(details), leak


@pytest.mark.parametrize("mode", ["text", "json", "source"])
@pytest.mark.parametrize(
    ("query", "column", "kind", "implicit"),
    [
        ("SELECT entry, count(*) GROUP BY entry", "entry", "Transaction", False),
        ("SELECT count(*) GROUP BY entry", "entry", "Transaction", False),
        ("SELECT date, entry, count(*) GROUP BY 2, 1", "entry", "Transaction", False),
        ("SELECT open, count(*) FROM #accounts GROUP BY open", "open", "Open", False),
        ("SELECT entry, count(*)", "entry", "Transaction", True),
        ("SELECT open, count(*) FROM #accounts", "open", "Open", True),
    ],
)
def test_a_directive_column_is_named_in_both_forms(
    tmp_path: Path, mode: str, query: str, column: str, kind: str, implicit: bool
) -> None:
    message, details = _refusal(tmp_path, mode, query)

    assert message == f"Cannot run this BQL query: BQL cannot group by {column} ({kind}), which it cannot hash."
    # The "as if listed" line explains only a GROUP BY the query did not write.
    listed = "A column selected beside an aggregate is grouped by, as if it were listed in GROUP BY."
    assert (listed in details) is implicit
    # A directive's text carries the ledger's path and line numbers: no recipe.
    assert not any(detail.startswith("Group by its text") for detail in details), details


def test_the_implicit_form_spells_an_alias_by_its_column_so_the_recipe_runs(tmp_path: Path) -> None:
    message, details = _refusal(tmp_path, "text", "SELECT meta AS m, count(*)")

    assert message == "Cannot run this BQL query: BQL cannot group by meta (dict), which it cannot hash."
    assert "Group by its text instead: SELECT str(meta), ... GROUP BY str(meta)" in details
    assert "as if it were listed in GROUP BY" in details[0]


@pytest.mark.parametrize(
    "query",
    [
        "SELECT str(entry.meta) AS m, count(*) AS n WHERE account = 'Expenses:Food' GROUP BY str(entry.meta)",
        "SELECT str(meta) AS m, count(*) AS n WHERE account = 'Expenses:Food' GROUP BY m",
    ],
)
def test_the_recipe_it_names_groups(tmp_path: Path, query: str) -> None:
    result = _bea(tmp_path, "--json", "--file", _ledger(tmp_path), "query", query)

    assert result.returncode == 0, result.stderr
    rows = json.loads(result.stdout)["data"]["rows"]
    assert len(rows) == 1 and rows[0][1] == 2, rows


@pytest.mark.parametrize(
    ("name", "direct"), [("by-meta", EXPLICIT[0][0]), ("by-entry", "SELECT entry, count(*) GROUP BY entry")]
)
def test_a_stored_query_is_explained_like_its_direct_form(tmp_path: Path, name: str, direct: str) -> None:
    ledger = _ledger(tmp_path)
    stored = _bea(tmp_path, "--file", ledger, "query", f".run {name}")
    typed = _bea(tmp_path, "--file", ledger, "query", direct)

    assert stored.returncode == typed.returncode == 2
    assert stored.stderr == typed.stderr
    assert "BQL cannot group by entry" in stored.stderr


def test_a_set_column_keeps_its_recipes_under_the_same_headline(tmp_path: Path) -> None:
    message, details = _refusal(tmp_path, "text", "SELECT tags, count(*) GROUP BY tags")

    assert message == "Cannot run this BQL query: BQL cannot group by tags (set), which it cannot hash."
    assert "Counts per combination: SELECT joinstr(tags), count(*) GROUP BY joinstr(tags)" in details
    assert not any("Column(name=" in detail or ".tables" in detail for detail in details)


def test_the_list_column_is_named_as_a_list_in_both_forms(tmp_path: Path) -> None:
    recipe = "Group by its text instead: SELECT joinstr(other_accounts), ... GROUP BY joinstr(other_accounts)"
    for query in ("SELECT other_accounts, count(*) GROUP BY other_accounts", "SELECT other_accounts, count(*)"):
        message, details = _refusal(tmp_path, "text", query)
        assert message == "Cannot run this BQL query: BQL cannot group by other_accounts (list), which it cannot hash."
        assert recipe in details


def test_the_ask_bql_tool_gets_the_same_refusal(tmp_path: Path, stub_model: StubModel) -> None:
    ledger = _ledger(tmp_path)
    stub_model.reply = lambda n: (
        model_tool_call("run_bql_query", {"query": EXPLICIT[1][0]}, "c1") if n == 1 else model_answer("ok")
    )
    env = _env(tmp_path)
    env.update(BEA_TOKEN="stub-token", BEA_API_URL=stub_model.url, NO_PROXY="127.0.0.1,localhost")
    result = subprocess.run(
        [sys.executable, "-m", "cli.main", "--file", ledger, "ask", "--print", "q"],
        env=env,
        cwd=tmp_path,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )

    assert result.returncode == 0, result.stderr
    messages = stub_model.requests[1].get("messages") or []
    (tool,) = [str(message.get("content")) for message in messages if message.get("role") == "tool"]  # type: ignore[union-attr]
    assert "BQL cannot group by entry.meta (dict), which it cannot hash" in tool, tool
    assert "GROUP BY str(entry.meta)" in tool, tool
    assert '"1"' not in tool and "non-hashable" not in tool, tool
