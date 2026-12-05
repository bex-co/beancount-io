"""`= ANY(tags)` and its kin compare each tag, link or account as text (w1/524).

Beanquery types `tags`, `links`, `other_accounts` and an Open's `currencies`
as a bare set or list, so a member's type was `object` and no comparison
matched it: `'food' = ANY(tags)` was refused `operator "equal(str, object)"
not supported` (exit 2) while `'food' IN tags` answered, and a note's tags,
a `frozenset[str]`, were refused as not a set at all.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

from tests.conftest import StubModel, model_answer, model_tool_call
from tests.test_into_glob_create import _env

#: One query over all three columns, and the one posting it keeps: the dinner's food posting.
DINNER = (
    "SELECT date, account WHERE 'food' = ANY(tags) AND 'trip-1' = ANY(links) AND 'Assets:Bank' = ANY(other_accounts)"
)
DINNER_ROWS = [["2026-01-04", "Expenses:Food"]]

LEDGER = f"""option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD,EUR
2026-01-01 open Assets:Cash USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Travel USD

2026-01-02 * "Lunch" #food
  Expenses:Food  5.00 USD
  Assets:Cash

2026-01-03 * "Train" #travel ^trip-1
  trip: "trip-1"
  Expenses:Travel  40.00 USD
  Assets:Bank

2026-01-04 * "Dinner on the trip" #food #travel ^trip-1
  Expenses:Food  30.00 USD
  Assets:Bank

2026-01-05 note Assets:Bank "Statement" #travel

2026-01-06 query "dinner" "{DINNER}"
"""


#: Each ANY or ALL comparison, and the IN test that asks the same question.
SAME_AS_IN = {
    "tags": ("SELECT date, account WHERE 'food' = ANY(tags)", "SELECT date, account WHERE 'food' IN tags"),
    "links": ("SELECT date, account WHERE 'trip-1' = ANY(links)", "SELECT date, account WHERE 'trip-1' IN links"),
    "other_accounts": (
        "SELECT date, account WHERE 'Assets:Bank' = ANY(other_accounts)",
        "SELECT date, account WHERE 'Assets:Bank' IN other_accounts",
    ),
    "all-tags": ("SELECT date, account WHERE 'food' != ALL(tags)", "SELECT date, account WHERE 'food' NOT IN tags"),
    "all-other_accounts": (
        "SELECT date, account WHERE 'Assets:Bank' != ALL(other_accounts)",
        "SELECT date, account WHERE 'Assets:Bank' NOT IN other_accounts",
    ),
    "entry.tags": (
        "SELECT date, account WHERE 'travel' = ANY(entry.tags)",
        "SELECT date, account WHERE 'travel' IN entry.tags",
    ),
    "entries": (
        "SELECT date, type FROM entries WHERE 'travel' = ANY(tags)",
        "SELECT date, type FROM entries WHERE 'travel' IN tags",
    ),
    "transactions": (
        "SELECT date, narration FROM transactions WHERE 'trip-1' = ANY(links)",
        "SELECT date, narration FROM transactions WHERE 'trip-1' IN links",
    ),
    # A note's tags are a `frozenset[str]`, which upstream refused as not a set.
    "notes": ("SELECT date FROM notes WHERE 'travel' = ANY(tags)", "SELECT date FROM notes WHERE 'travel' IN tags"),
    "currencies": (
        "SELECT account FROM accounts WHERE 'EUR' = ANY(open.currencies)",
        "SELECT account FROM accounts WHERE 'EUR' IN open.currencies",
    ),
    # An untyped left operand is read as text, as upstream reads it beside a text column.
    "untyped-left": (
        "SELECT date, account WHERE entry_meta('trip') = ANY(links)",
        "SELECT date, account WHERE str(entry_meta('trip')) IN links",
    ),
}

#: The other comparison operators, with the postings each keeps.
OPERATORS = {
    # Every posting whose other side sorts after `Assets:Z`: the Assets postings.
    "less-any": (
        "SELECT date, account WHERE 'Assets:Z' < ANY(other_accounts)",
        [["2026-01-02", "Assets:Cash"], ["2026-01-03", "Assets:Bank"], ["2026-01-04", "Assets:Bank"]],
    ),
    # Every posting whose other sides all sort before it: the Expenses postings.
    "greater-all": (
        "SELECT date, account WHERE 'Assets:Z' > ALL(other_accounts)",
        [["2026-01-02", "Expenses:Food"], ["2026-01-03", "Expenses:Travel"], ["2026-01-04", "Expenses:Food"]],
    ),
    "not-equal-any": (
        "SELECT date, account WHERE 'travel' != ANY(tags) AND account ~ '^Expenses'",
        [["2026-01-02", "Expenses:Food"], ["2026-01-04", "Expenses:Food"]],
    ),
    "pattern-any": (
        "SELECT date, account WHERE '^tr' ?~ ANY(links) AND account ~ '^Expenses'",
        [["2026-01-03", "Expenses:Travel"], ["2026-01-04", "Expenses:Food"]],
    ),
}

#: What the old refusal leaked.
LEAKS = ("object", "not a list or set", "<class", "Traceback")


def _ledger(tmp_path: Path) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER, encoding="utf-8")
    return ledger


def _rows(ledger: Path, query_string: str) -> list[Any]:
    from bea_engine import query

    rows: list[Any] = query.rows_answer(ledger, query_string)["rows"]
    return rows


@pytest.mark.parametrize(("compared", "tested"), SAME_AS_IN.values(), ids=SAME_AS_IN.keys())
def test_an_any_or_all_comparison_answers_as_in_does(tmp_path: Path, compared: str, tested: str) -> None:
    ledger = _ledger(tmp_path)

    rows = _rows(ledger, compared)

    assert rows
    assert rows == _rows(ledger, tested)


@pytest.mark.parametrize(("query_string", "expected"), OPERATORS.values(), ids=OPERATORS.keys())
def test_the_other_comparisons_answer(tmp_path: Path, query_string: str, expected: list[list[str]]) -> None:
    assert _rows(_ledger(tmp_path), query_string) == expected


@pytest.mark.parametrize(
    ("query_string", "signature"),
    [
        ("SELECT date WHERE 5 = ANY(tags)", "equal(int, str)"),
        ("SELECT date WHERE number < ALL(other_accounts)", "less(decimal, str)"),
    ],
)
def test_a_value_of_another_type_is_refused_as_a_comparison_is(
    tmp_path: Path, query_string: str, signature: str
) -> None:
    """Worded as `number = account` is: each side's type, with no member typed `object`."""
    from bea_engine import protocol, query

    with pytest.raises(protocol.UsageError) as refused:
        query.rows_answer(_ledger(tmp_path), query_string)

    assert str(refused.value) == f'Cannot run this BQL query: operator "{signature}" not supported.'
    assert "object" not in str(refused.value) + "\n".join(refused.value.details)


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = _env(tmp_path)
    env.pop("CI", None)
    env["HOME"] = str(tmp_path / "home")
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=120,
        stdin=subprocess.DEVNULL,
    )


@pytest.mark.parametrize("mode", ["text", "json", "source"])
def test_every_query_surface_answers(tmp_path: Path, mode: str) -> None:
    ledger = str(_ledger(tmp_path))
    if mode == "json":
        result = _bea(tmp_path, "--json", "--file", ledger, "query", DINNER)
        assert result.returncode == 0, result.stderr
        assert json.loads(result.stdout)["data"]["rows"] == DINNER_ROWS
        return
    args = ["query", "--source", ledger, DINNER] if mode == "source" else ["--file", ledger, "query", DINNER]
    result = _bea(tmp_path, *args)

    assert result.returncode == 0, result.stderr
    assert result.stdout.splitlines()[2:] == ["2026-01-04  Expenses:Food"]
    for leak in LEAKS:
        assert leak not in result.stderr, leak


def test_a_stored_query_answers_like_its_direct_form(tmp_path: Path) -> None:
    ledger = str(_ledger(tmp_path))
    stored = _bea(tmp_path, "--file", ledger, "query", ".run dinner")
    typed = _bea(tmp_path, "--file", ledger, "query", DINNER)

    assert stored.returncode == typed.returncode == 0, stored.stderr
    assert stored.stdout == typed.stdout
    assert "Expenses:Food" in stored.stdout


def test_the_ask_bql_tool_gets_the_rows(tmp_path: Path, stub_model: StubModel) -> None:
    ledger = str(_ledger(tmp_path))
    stub_model.reply = lambda n: (
        model_tool_call("run_bql_query", {"query": DINNER}, "c1") if n == 1 else model_answer("ok")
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
    assert "Expenses:Food" in tool, tool
    for leak in LEAKS:
        assert leak not in tool, leak
