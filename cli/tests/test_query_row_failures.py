"""A BQL function or `IN` that fails on a row's value is a usage error naming the expression (w1/522).

`splitcomp(account, ':', 2)` over `Assets:Bank` failed the whole query with
`IndexError: list index out of range`, `'USD' IN number` with `TypeError:
argument of type 'decimal.Decimal' is not iterable`, and `maxwidth(account,
0)` and a bad `parse_date` format with a bare `ValueError`: exit 1, category
`validation`, and advice to pass `--debug`, though the query asked for each.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path

import pytest

from tests.conftest import StubModel, model_answer, model_tool_call
from tests.test_into_glob_create import _env

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD
2026-01-01 open Expenses:Food:Groceries USD
2026-01-01 open Equity:Opening USD

2026-01-02 * "Opening"
  Assets:Bank  500.00 USD
  Equity:Opening

2026-01-05 * "Market" #grocery
  Expenses:Food:Groceries  42.10 USD
  Assets:Bank

2026-01-06 query "subaccounts" "SELECT splitcomp(account, ':', 2) AS sub, sum(position) GROUP BY sub"
"""

SPLITCOMP = "SELECT splitcomp(account, ':', 2) AS sub, sum(position) GROUP BY sub"
NARROWED = "Narrow the rows to values with a component 2 first: WHERE account ~ '^([^:]*:){2}'"
IN_SET = "Test whether a set such as tags holds a value: 'grocery' IN tags"
IN_SUBQUERY = "Or each row of a subquery: account IN (SELECT account WHERE number > 0)"
STRPTIME = "parse_date's format takes strptime codes such as %Y, %m and %d: parse_date('05/01/2026', '%d/%m/%Y')"

#: Each refusal: the query, its message after "Cannot run this BQL query: ", and its advice.
REFUSALS = {
    "splitcomp-past-the-end": (
        SPLITCOMP,
        "splitcomp(account, ':', 2) asks for component 2, but 'Assets:Bank' has components 0 to 1.",
        [NARROWED],
    ),
    "in-a-number": (
        "SELECT account WHERE 'USD' IN number",
        "IN needs a set, a list, a subquery or text on its right, not number (Decimal).",
        [IN_SET, IN_SUBQUERY],
    ),
    "in-an-integer": (
        "SELECT account WHERE 2026 IN year",
        "IN needs a set, a list, a subquery or text on its right, not year (int).",
        [IN_SET, IN_SUBQUERY, "Or compare one value with =: year = 2026"],
    ),
    "not-in-a-number": (
        "SELECT 'USD' NOT IN number",
        "NOT IN needs a set, a list, a subquery or text on its right, not number (Decimal).",
        [
            "Test whether a set such as tags holds a value: 'grocery' NOT IN tags",
            "Or each row of a subquery: account NOT IN (SELECT account WHERE number > 0)",
        ],
    ),
    "maxwidth-zero": (
        "SELECT maxwidth(account, 0)",
        "maxwidth(account, 0) needs a width of 5 or more, not 0.",
        ["maxwidth cuts text at a word boundary to fit that width, ending it with [...]: maxwidth(account, 20)"],
    ),
    "parse-date-bad-directive": (
        "SELECT parse_date('05/01/2026', '%d/%m/%Q')",
        "in parse_date('05/01/2026', '%d/%m/%Q'), 'Q' is a bad directive in format '%d/%m/%Q'.",
        [STRPTIME],
    ),
}

#: What the old failures printed: a Python class, a traceback offer, or the ledger-error category.
LEAKS = ("IndexError", "TypeError", "ValueError", "AttributeError", "Traceback", "--debug", "decimal.Decimal")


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
        return error["message"], [detail.strip() for detail in error["details"]]
    args = ["query", "--source", ledger, query] if mode == "source" else ["--file", ledger, "query", query]
    result = _bea(tmp_path, *args)
    assert result.returncode == 2, result.stdout + result.stderr
    assert result.stdout == ""
    first, *details = result.stderr.splitlines()
    return first.split(": ", 1)[1], [line.strip() for line in details]


def _rows(tmp_path: Path, query: str) -> list[list[object]]:
    result = _bea(tmp_path, "--json", "--file", _ledger(tmp_path), "query", query)
    assert result.returncode == 0, f"{query}\n{result.stderr}"
    rows: list[list[object]] = json.loads(result.stdout)["data"]["rows"]
    return rows


@pytest.mark.parametrize("mode", ["text", "json", "source"])
@pytest.mark.parametrize(("query", "message", "advice"), REFUSALS.values(), ids=REFUSALS.keys())
def test_a_row_failure_names_the_expression(
    tmp_path: Path, mode: str, query: str, message: str, advice: list[str]
) -> None:
    said, details = _refusal(tmp_path, mode, query)

    assert said == f"Cannot run this BQL query: {message}"
    assert details == [query, *advice]
    for leak in LEAKS:
        assert leak not in said + "\n".join(details), leak


def test_the_narrowed_splitcomp_query_answers_groceries(tmp_path: Path) -> None:
    clause = NARROWED.split(": ", 1)[1]
    narrowed = SPLITCOMP.replace(" GROUP BY", f" {clause} GROUP BY")

    assert [row[0] for row in _rows(tmp_path, narrowed)] == ["Groceries"]


def test_the_in_recipes_run(tmp_path: Path) -> None:
    for recipe in (IN_SET, IN_SUBQUERY, "Or compare one value with =: year = 2026"):
        assert _rows(tmp_path, f"SELECT account WHERE {recipe.split(': ', 1)[1]}")
    assert _rows(tmp_path, f"SELECT {STRPTIME.split(': ', 1)[1]}") == [["2026-01-05"]] * 4


@pytest.mark.parametrize(
    ("query", "message", "advice"),
    [
        # A row's text in the wrong format names the text it could not read.
        (
            "SELECT parse_date(narration, '%Y')",
            "parse_date(narration, '%Y') cannot read 'Opening' with the format '%Y'.",
            ["Narrow the rows to text in that format first, or change the format to match it.", STRPTIME],
        ),
        # Literal operands: there are no rows to narrow.
        (
            "SELECT splitcomp('a:b', ':', 5)",
            "splitcomp('a:b', ':', 5) asks for component 5, but 'a:b' has components 0 to 1.",
            [],
        ),
        (
            "SELECT SPLITCOMP(narration, ' ', -3)",
            "SPLITCOMP(narration, ' ', -3) asks for component -3, but 'Opening' has only component -1.",
            ["Narrow the rows to values with a component -3 first: WHERE narration ~ '^([^ ]* ){2}'"],
        ),
        (
            "SELECT date_bin('0 days', date, 2026-01-01)",
            "date_bin('0 days', date, 2026-01-01) needs a stride longer than zero.",
            ["Bin by a stride such as '7 days' or '1 month'."],
        ),
        # Any other value error from a function or operator is named the same way.
        (
            "SELECT date + interval('99999 years')",
            "date + interval('99999 years') failed on 2026-01-02: year 102025 is out of range.",
            ["Date arithmetic must stay between 0001-01-01 and 9999-12-31."],
        ),
        (
            "SELECT splitcomp(account, '', 1)",
            "splitcomp(account, '', 1) failed on 'Assets:Bank': empty separator.",
            ["Narrow the rows with WHERE so splitcomp sees only values it can read."],
        ),
        # The second of two calls is the one named.
        (
            "SELECT splitcomp(account, ':', 1), splitcomp(account, ':', 2)",
            "splitcomp(account, ':', 2) asks for component 2, but 'Assets:Bank' has components 0 to 1.",
            [NARROWED],
        ),
        (
            "SELECT 'x' IN position",
            "IN needs a set, a list, a subquery or text on its right, not position.",
            [IN_SET, IN_SUBQUERY],
        ),
    ],
)
def test_other_row_failures_read_as_written(tmp_path: Path, query: str, message: str, advice: list[str]) -> None:
    said, details = _refusal(tmp_path, "text", query)

    assert said == f"Cannot run this BQL query: {message}"
    assert details == [query, *advice]
    for leak in LEAKS:
        assert leak not in said + "\n".join(details), leak


def test_parse_date_without_a_format_keeps_its_refusal(tmp_path: Path) -> None:
    said, details = _refusal(tmp_path, "text", "SELECT parse_date('x')")

    assert said == "Cannot run this BQL query: cannot read a date: Unknown string format: x."
    assert details == ["SELECT parse_date('x')", "parse_date reads text such as '2026-01-05'."]


def test_a_stored_query_is_explained_like_its_direct_form(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    stored = _bea(tmp_path, "--file", ledger, "query", ".run subaccounts")
    typed = _bea(tmp_path, "--file", ledger, "query", SPLITCOMP)

    assert stored.returncode == typed.returncode == 2
    assert stored.stderr == typed.stderr
    assert "splitcomp(account, ':', 2) asks for component 2" in stored.stderr


def test_the_ask_bql_tool_gets_the_same_refusal(tmp_path: Path, stub_model: StubModel) -> None:
    ledger = _ledger(tmp_path)
    stub_model.reply = lambda n: (
        model_tool_call("run_bql_query", {"query": SPLITCOMP}, "c1") if n == 1 else model_answer("ok")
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
    assert "splitcomp(account, ':', 2) asks for component 2, but 'Assets:Bank' has components 0 to 1" in tool, tool
    assert "WHERE account ~ '^([^:]*:){2}'" in tool, tool
    assert "IndexError" not in tool, tool


@pytest.fixture
def raising_function() -> Iterator[list[Exception]]:
    """A BQL function `boom(text)` that raises whatever the test puts in the list."""
    from beanquery import query_compile, query_env

    raised: list[Exception] = []
    saved = query_compile.FUNCTIONS.get("boom")

    @query_env.function([str], str, name="boom")
    def boom(text: str) -> str:
        raise raised[0]

    try:
        yield raised
    finally:
        if saved is None:
            query_compile.FUNCTIONS.pop("boom", None)
        else:
            query_compile.FUNCTIONS["boom"] = saved


def test_a_function_defect_keeps_the_generic_path(tmp_path: Path, raising_function: list[Exception]) -> None:
    """A `TypeError` inside a function is not recognizably the query's: it still propagates as itself."""
    from bea_engine import protocol, query

    ledger = Path(_ledger(tmp_path))
    raising_function.append(TypeError("unsupported operand"))
    with pytest.raises(TypeError, match="unsupported operand"):
        query.rows_answer(ledger, "SELECT boom(account)")

    raising_function[0] = ValueError("not a value boom reads")
    with pytest.raises(protocol.UsageError) as refused:
        query.rows_answer(ledger, "SELECT boom(account)")
    assert (
        str(refused.value)
        == "Cannot run this BQL query: boom(account) failed on 'Assets:Bank': not a value boom reads."
    )
