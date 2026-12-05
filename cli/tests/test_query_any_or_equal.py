"""`<=` and `>=` before ANY or ALL compare, as `<` and `>` do there (w1/525).

Beanquery 0.2.0's grammar tried `<` before `<=`, so `'a' <= ANY(tags)` was
read as `<=` against a call to a function named `any` and refused `no
function matches "any(set)"`, while `'a' < ANY(tags)` answered. bea carries
upstream's fix, 69ca05df6, until the pinned beanquery has it.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from tests.conftest import StubModel, model_answer, model_tool_call
from tests.test_into_glob_create import _env
from tests.test_query_any_over_text_sets import LEAKS, LEDGER, _bea, _rows

#: One query using both comparisons, and the posting it keeps: the train fare.
TRAIN = "SELECT date, account WHERE 'travel' <= ALL(tags) AND number >= ANY(SELECT number WHERE number > 30)"
TRAIN_ROWS = [["2026-01-03", "Expenses:Travel"]]

#: Each comparison, and the postings it keeps; every case keeps one the strict form drops.
OR_EQUAL = {
    # The lunch's food posting, whose other side is `Assets:Cash` itself.
    "less-equal-any": (
        "SELECT date, account WHERE 'Assets:Cash' <= ANY(other_accounts)",
        [
            ["2026-01-02", "Expenses:Food"],
            ["2026-01-02", "Assets:Cash"],
            ["2026-01-03", "Assets:Bank"],
            ["2026-01-04", "Assets:Bank"],
        ],
    ),
    "greater-equal-all": (
        "SELECT date, account WHERE 'Assets:Cash' >= ALL(other_accounts)",
        [["2026-01-02", "Expenses:Food"], ["2026-01-03", "Expenses:Travel"], ["2026-01-04", "Expenses:Food"]],
    ),
    # Only the train is tagged nothing but `travel`; lowercase and unspaced, as BQL allows.
    "less-equal-all": (
        "SELECT date, account WHERE 'travel' <=all(tags)",
        [["2026-01-03", "Expenses:Travel"], ["2026-01-03", "Assets:Bank"]],
    ),
    "greater-equal-any-subquery": (
        "SELECT date, account WHERE number >= ANY(SELECT number WHERE account ~ 'Travel')",
        [["2026-01-03", "Expenses:Travel"]],
    ),
}


def _ledger(tmp_path: Path) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER + f'\n2026-01-07 query "train" "{TRAIN}"\n', encoding="utf-8")
    return ledger


@pytest.mark.parametrize(("query_string", "expected"), OR_EQUAL.values(), ids=OR_EQUAL.keys())
def test_or_equal_before_any_or_all_answers(tmp_path: Path, query_string: str, expected: list[list[str]]) -> None:
    ledger = _ledger(tmp_path)

    assert _rows(ledger, query_string) == expected
    strict = query_string.replace("<=", "<").replace(">=", ">")
    assert _rows(ledger, strict) != expected


@pytest.mark.parametrize(
    ("query_string", "refusal"),
    [
        # w1/521's refusal, not one naming a function `all`.
        ("SELECT date WHERE 5 >= ALL(number)", "ALL needs a set, a list or a subquery, not number (Decimal)."),
        ("SELECT date WHERE 'a' <= ANY(number)", "ANY needs a set, a list or a subquery, not number (Decimal)."),
        # As w1/524 refuses `number < ALL(other_accounts)`.
        ("SELECT date WHERE number <= ANY(other_accounts)", 'operator "lesseq(decimal, str)" not supported.'),
    ],
)
def test_an_operand_that_cannot_be_compared_is_refused_as_with_less(
    tmp_path: Path, query_string: str, refusal: str
) -> None:
    from bea_engine import protocol, query

    with pytest.raises(protocol.UsageError) as refused:
        query.rows_answer(_ledger(tmp_path), query_string)

    assert str(refused.value) == f"Cannot run this BQL query: {refusal}"
    assert "no function matches" not in str(refused.value)


@pytest.mark.parametrize("mode", ["text", "json", "source"])
def test_every_query_surface_answers(tmp_path: Path, mode: str) -> None:
    ledger = str(_ledger(tmp_path))
    if mode == "json":
        result = _bea(tmp_path, "--json", "--file", ledger, "query", TRAIN)
        assert result.returncode == 0, result.stderr
        assert json.loads(result.stdout)["data"]["rows"] == TRAIN_ROWS
        return
    args = ["query", "--source", ledger, TRAIN] if mode == "source" else ["--file", ledger, "query", TRAIN]
    result = _bea(tmp_path, *args)

    assert result.returncode == 0, result.stderr
    assert result.stdout.splitlines()[2:] == ["2026-01-03  Expenses:Travel"]
    for leak in (*LEAKS, "no function matches"):
        assert leak not in result.stderr, leak


def test_a_stored_query_answers_like_its_direct_form(tmp_path: Path) -> None:
    ledger = str(_ledger(tmp_path))
    stored = _bea(tmp_path, "--file", ledger, "query", ".run train")
    typed = _bea(tmp_path, "--file", ledger, "query", TRAIN)

    assert stored.returncode == typed.returncode == 0, stored.stderr
    assert stored.stdout == typed.stdout
    assert "Expenses:Travel" in stored.stdout


def test_the_ask_bql_tool_gets_the_rows(tmp_path: Path, stub_model: StubModel) -> None:
    ledger = str(_ledger(tmp_path))
    stub_model.reply = lambda n: (
        model_tool_call("run_bql_query", {"query": TRAIN}, "c1") if n == 1 else model_answer("ok")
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
    assert "Expenses:Travel" in tool, tool
    for leak in (*LEAKS, "no function matches"):
        assert leak not in tool, leak


#: Upstream's own parse of each comparison, in a fresh interpreter bea has not patched.
UPSTREAM_PARSE = """
from beanquery.parser import parse
for text in ("SELECT 1 WHERE 'a' <= ANY(tags)", "SELECT 1 WHERE 5 >= ALL(number)"):
    print(type(parse(text).where_clause).__name__)
"""


def test_the_pinned_upstream_still_needs_the_grammar_fix() -> None:
    """Retire `_op_` once the engine pins a beanquery whose grammar has 69ca05df6.

    The checkout's beanquery is `uv.lock`'s pin, the same release as the
    engine lock's. When this fails, upstream reads `<= ANY(...)` and `>=
    ALL(...)` as comparisons itself: drop `_op_` and `_QUANTIFIED_OPERATORS`
    from `bea_engine.query` and the sentence on them in USAGE.
    """
    result = subprocess.run(
        [sys.executable, "-c", UPSTREAM_PARSE],
        capture_output=True,
        text=True,
        timeout=60,
        stdin=subprocess.DEVNULL,
    )

    assert result.returncode == 0, result.stderr
    assert result.stdout.split() == ["LessEq", "GreaterEq"]
