"""BQL's grouping refusals name what the query wrote, not Beanquery's internals (w1/521).

`... GROUP BY account ORDER BY date` was refused for a missing target named
`"None"`, the hidden target Beanquery compiles for an ORDER BY column. An
aggregate in `GROUP BY` was named by its syntax tree (`"Function(fname='sum',
operands=[Column(name='number')])"`), an alias and a position by themselves,
and `= ANY(number)` by `<class 'decimal.Decimal'>`. Each ended with a `.tables`
hint though every name in the query existed, and none said what to write.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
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

2026-01-05 * "Shop" "Market" #grocery ^inv-1
  Expenses:Food:Groceries  42.10 USD
  Assets:Bank

2026-01-06 note Assets:Bank "Called" #phone

2026-01-06 query "newest" "SELECT account, sum(position) GROUP BY account ORDER BY date"
"""

UNGROUPED = "A query that groups or aggregates can select and order by only what it groups by, or an aggregate."
AGGREGATE = "GROUP BY lists the columns rows are grouped on; an aggregate is computed once for each group."
SUBQUERY = "Compare with each row of a subquery instead: account = ANY(SELECT account WHERE number > 0)"
MEMBERSHIP = "Or test whether a set such as tags holds a value with IN: 'grocery' IN tags"

#: Targets `GROUP BY` would read as a position, so its recipe lists them by their own (w1/620): name, text, alias.
DIGIT_LEADING = [
    ("integer", "2", "weight"),
    ("zero", "0", "zero"),
    ("decimal", "1.5", "rate"),
    ("date", "2026-01-01", "day"),
    ("product", "2 * number", "twice"),
]

#: Each refusal: the query, its message after "Cannot run this BQL query: ", and its advice.
REFUSALS = {
    "order-by-ungrouped": (
        "SELECT account, sum(position) GROUP BY account ORDER BY date",
        "it orders by date, which it does not group by.",
        [
            UNGROUPED,
            "Group by it as well: GROUP BY account, date",
            "Or order by an aggregate of it instead: ORDER BY max(date)",
        ],
    ),
    "order-by-in-aggregate": (
        "SELECT count(*) ORDER BY account",
        "it orders by account, which it does not group by.",
        [
            UNGROUPED,
            "Group by it as well: GROUP BY account",
            "Or order by an aggregate of it instead: ORDER BY max(account)",
        ],
    ),
    "group-by-aggregate": (
        "SELECT account, sum(number) GROUP BY account, sum(number)",
        "GROUP BY cannot list sum(number), an aggregate.",
        [AGGREGATE, "Group by the other columns only: GROUP BY account"],
    ),
    "group-by-aggregate-alias": (
        "SELECT account, count(*) AS n GROUP BY account, n",
        "GROUP BY cannot list count(*), an aggregate.",
        [AGGREGATE, "Group by the other columns only: GROUP BY account"],
    ),
    "group-by-aggregate-position": (
        "SELECT account, count(*) GROUP BY account, 2",
        "GROUP BY cannot list count(*), an aggregate.",
        [AGGREGATE, "Group by the other columns only: GROUP BY account"],
    ),
    "any-over-a-number": (
        "SELECT account WHERE 'x' = ANY(number)",
        "ANY needs a set, a list or a subquery, not number (Decimal).",
        [SUBQUERY, MEMBERSHIP],
    ),
    "selected-ungrouped": (
        "SELECT account, date, sum(position) GROUP BY account",
        "it selects date, which it does not group by.",
        [UNGROUPED, "Group by it as well: GROUP BY account, date", "Or select an aggregate of it instead: max(date)"],
    ),
    **{
        f"selected-{name}": (
            f"SELECT account, count(*), {written} AS {alias} GROUP BY account",
            f"it selects {written}, which it does not group by.",
            [
                UNGROUPED,
                "Group by it as well: GROUP BY account, 3",
                f"Or select an aggregate of it instead: max({written})",
            ],
        )
        for name, written, alias in DIGIT_LEADING
    },
    "selected-twice": (
        "SELECT account, 2 AS a, 2 AS b, count(*) GROUP BY account",
        "it selects 2, which it does not group by.",
        [UNGROUPED, "Group by them as well: GROUP BY account, 2, 3", "Or select an aggregate of it instead: max(2)"],
    ),
}

#: What the old refusals leaked: the hidden target's name, syntax trees, Python classes, a remedy for a missing name.
LEAKS = ('"None"', "Function(", "Column(name=", "<class", ".tables", "GROUP-BY", "Traceback")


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


def _rows(tmp_path: Path, query: str) -> list[list[object]]:
    result = _bea(tmp_path, "--json", "--file", _ledger(tmp_path), "query", query)
    assert result.returncode == 0, f"{query}\n{result.stderr}"
    rows: list[list[object]] = json.loads(result.stdout)["data"]["rows"]
    return rows


@pytest.mark.parametrize("mode", ["text", "json", "source"])
@pytest.mark.parametrize(("query", "message", "advice"), REFUSALS.values(), ids=REFUSALS.keys())
def test_a_grouping_refusal_names_what_the_query_wrote(
    tmp_path: Path, mode: str, query: str, message: str, advice: list[str]
) -> None:
    said, details = _refusal(tmp_path, mode, query)

    assert said == f"Cannot run this BQL query: {message}"
    # The ANY refusal keeps its caret under the operand; the advice follows it.
    carets = [detail for detail in details if detail.strip() == "^"]
    assert details[len(details) - len(advice) :] == advice
    assert len(details) == len(advice) + 2 * len(carets)
    for leak in LEAKS:
        assert leak not in said + "\n".join(details), leak


def _with(query: str, recipe: str) -> str:
    """The query with the clause the recipe names replaced by the recipe's."""
    clause = recipe.split(": ", 1)[1]
    if clause.startswith("ORDER BY"):
        return re.sub(r" ORDER BY .*$", "", query) + " " + clause
    rest = re.search(r" ORDER BY .*$", query)
    head = re.sub(r" GROUP BY .*$", "", query[: rest.start()] if rest else query)
    return f"{head} {clause}{rest.group(0) if rest else ''}"


@pytest.mark.parametrize(
    "name",
    [
        "order-by-ungrouped",
        "order-by-in-aggregate",
        "group-by-aggregate",
        "group-by-aggregate-alias",
        "selected-ungrouped",
        "selected-twice",
    ],
)
def test_each_clause_it_recommends_runs(tmp_path: Path, name: str) -> None:
    query, _, advice = REFUSALS[name]
    recipes = [line for line in advice if re.search(r": (GROUP|ORDER) BY ", line)]
    assert recipes

    for recipe in recipes:
        assert _rows(tmp_path, _with(query, recipe))


@pytest.mark.parametrize(("name", "alias"), [(name, alias) for name, _, alias in DIGIT_LEADING])
def test_a_target_that_starts_with_a_digit_is_grouped_by_its_position(tmp_path: Path, name: str, alias: str) -> None:
    """`GROUP BY account, 2` named count(*), `0` no target, and `1.5` or `2026-01-01` did not parse (w1/620)."""
    query, _, advice = REFUSALS[f"selected-{name}"]

    rows = _rows(tmp_path, _with(query, advice[1]))
    assert rows
    assert rows == _rows(tmp_path, f"{query}, {alias}")


#: Columns `GROUP BY` cannot hash, with the text it can group by instead (w1/647).
UNHASHABLE = {
    "other_accounts": "joinstr(other_accounts)",
    "balance": "str(balance)",
    "tags": "joinstr(tags)",
    "links": "joinstr(links)",
    "meta": "str(meta)",
    "entry.links": "joinstr(entry.links)",
}


def _pasted(query: str, recipe: str, columns: tuple[str, ...]) -> str:
    """The query with the recipe followed: its SELECT expressions for these columns, then its clauses."""
    clause = recipe.split(": ", 1)[1]
    if not clause.startswith(("SELECT ", "GROUP BY", "ORDER BY")):
        clause = f"SELECT {clause}, ..."  # `max(date)` alone replaces the column it selects
    found = re.fullmatch(r"(?:SELECT (.*), \.\.\. ?)?(GROUP BY .*?)?( ?ORDER BY .*)?", clause)
    assert found, recipe
    parts = re.fullmatch(r"SELECT (.*?)( FROM \S+)?( GROUP BY .*?)?( ORDER BY .*)?", query)
    assert parts, query
    targets = parts.group(1)
    if found.group(1):
        for column, expression in zip(columns, found.group(1).split(", "), strict=True):
            targets = targets.replace(f", {column}", f", {expression}", 1)
    group_by = found.group(2) or (parts.group(3) or "").strip()
    order_by = (found.group(3) or parts.group(4) or "").strip()
    return f"SELECT {targets}{parts.group(2) or ''} {group_by} {order_by}".strip()


def _run(tmp_path: Path, mode: str, query: str) -> None:
    """Assert the query answers on the same surface the refusal came from."""
    ledger = _ledger(tmp_path)
    args = ["query", "--source", ledger, query] if mode == "source" else ["--file", ledger, "query", query]
    result = _bea(tmp_path, *args)
    assert result.returncode == 0, f"{query}\n{result.stderr}"
    assert result.stdout.strip(), query


@pytest.mark.parametrize("mode", ["text", "source"])
@pytest.mark.parametrize(("column", "text"), UNHASHABLE.items(), ids=UNHASHABLE.keys())
def test_a_selected_column_bql_cannot_hash_is_grouped_by_its_text(
    tmp_path: Path, mode: str, column: str, text: str
) -> None:
    """`GROUP BY payee, other_accounts` was the first remedy, and refused in turn (w1/647)."""
    query = f"SELECT payee, {column}, sum(number) GROUP BY payee"
    said, details = _refusal(tmp_path, mode, query)

    assert said == f"Cannot run this BQL query: it selects {column}, which it does not group by."
    assert details == [
        UNGROUPED,
        f"Group by its text as well: SELECT {text}, ... GROUP BY payee, {text}",
        f"Or select an aggregate of it instead: max({column})",
    ]
    for recipe in details[1:]:
        _run(tmp_path, mode, _pasted(query, recipe, (column,)))


@pytest.mark.parametrize("mode", ["text", "source"])
@pytest.mark.parametrize(("column", "text"), UNHASHABLE.items(), ids=UNHASHABLE.keys())
def test_an_order_by_column_bql_cannot_hash_is_ordered_by_its_text(
    tmp_path: Path, mode: str, column: str, text: str
) -> None:
    query = f"SELECT account, sum(number) GROUP BY account ORDER BY {column} DESC"
    _, details = _refusal(tmp_path, mode, query)

    assert details == [
        UNGROUPED,
        f"Group by its text as well: GROUP BY account, {text} ORDER BY {text} DESC",
        f"Or order by an aggregate of it instead: ORDER BY max({column}) DESC",
    ]
    for recipe in details[1:]:
        _run(tmp_path, mode, _pasted(query, recipe, ()))


@pytest.mark.parametrize(
    ("query", "columns", "advice"),
    [
        pytest.param(
            "SELECT payee, balance, sum(number) GROUP BY payee ORDER BY balance",
            ("balance",),
            [
                "Group by its text as well: SELECT str(balance), ... "
                "GROUP BY payee, str(balance) ORDER BY str(balance)",
                "Or select an aggregate of it instead: SELECT max(balance), ... ORDER BY max(balance)",
            ],
            id="selected-and-ordered",
        ),
        pytest.param(
            "SELECT payee, balance, sum(number) GROUP BY payee ORDER BY 2 DESC",
            ("balance",),
            [
                "Group by its text as well: SELECT str(balance), ... GROUP BY payee, str(balance)",
                "Or select an aggregate of it instead: max(balance)",
            ],
            id="ordered-by-position",
        ),
        pytest.param(
            "SELECT payee, tags, links, sum(number) GROUP BY payee",
            ("tags", "links"),
            [
                "Group by their text as well: SELECT joinstr(tags), joinstr(links), ... "
                "GROUP BY payee, joinstr(tags), joinstr(links)",
                "Or select an aggregate of them instead: max(tags), max(links)",
            ],
            id="two-sets",
        ),
        pytest.param(
            "SELECT payee, entry, sum(number) GROUP BY payee",
            ("entry",),
            ["Select an aggregate of it instead: max(entry)"],
            id="directive",
        ),
        pytest.param(
            "SELECT payee, sum(number) GROUP BY payee ORDER BY entry",
            (),
            ["Order by an aggregate of it instead: ORDER BY max(entry)"],
            id="directive-ordered",
        ),
        pytest.param(
            "SELECT date, tags, count(*) FROM #notes GROUP BY date",
            ("tags",),
            [
                "Group by its text as well: SELECT str(tags), ... GROUP BY date, str(tags)",
                "Or select an aggregate of it instead: max(tags)",
            ],
            id="note-tags",
        ),
    ],
)
def test_each_remedy_for_an_unhashable_column_runs(
    tmp_path: Path, query: str, columns: tuple[str, ...], advice: list[str]
) -> None:
    _, details = _refusal(tmp_path, "json", query)

    assert details == [UNGROUPED, *advice]
    for recipe in advice:
        _run(tmp_path, "text", _pasted(query, recipe, columns))


def test_only_the_columns_bql_cannot_hash_are_grouped_by_their_text(tmp_path: Path) -> None:
    query = "SELECT payee, meta, date, sum(number) GROUP BY payee"
    _, details = _refusal(tmp_path, "text", query)

    assert details[1] == (
        "Group by them as well, meta by its text: SELECT str(meta), ... GROUP BY payee, str(meta), date"
    )
    _run(tmp_path, "text", _pasted(query, details[1], ("meta",)))


def test_a_column_grouped_implicitly_is_listed_by_its_text(tmp_path: Path) -> None:
    query = "SELECT account, tags, count(*) ORDER BY date"
    _, details = _refusal(tmp_path, "text", query)

    assert details[1] == (
        "Group by it as well, tags by its text: SELECT joinstr(tags), ... GROUP BY account, joinstr(tags), date"
    )
    _run(tmp_path, "text", _pasted(query, details[1], ("tags",)))


def test_a_set_no_function_reads_gets_no_recipe_that_fails(tmp_path: Path) -> None:
    """`max(accounts)` and `GROUP BY payee, accounts` are both refused."""
    _, details = _refusal(tmp_path, "text", "SELECT payee, accounts, count(*) GROUP BY payee")

    assert details == [
        UNGROUPED,
        "No BQL function reads the set in accounts: leave it out, or drop the grouping.",
    ]


def test_ordering_groups_by_an_aggregate_answers_newest_first(tmp_path: Path) -> None:
    rows = _rows(tmp_path, "SELECT account, sum(position) GROUP BY account ORDER BY max(date) DESC")

    assert [row[0] for row in rows][:2] == ["Assets:Bank", "Expenses:Food:Groceries"]


def test_the_any_recipes_run(tmp_path: Path) -> None:
    assert _rows(tmp_path, f"SELECT account WHERE {SUBQUERY.split(': ', 1)[1]}")
    assert _rows(tmp_path, f"SELECT account WHERE {MEMBERSHIP.split(': ', 1)[1]}")


@pytest.mark.parametrize(
    ("query", "message"),
    [
        # ORDER BY entries keep their direction; an entry the query groups by stays as written.
        (
            "SELECT account, sum(number) GROUP BY 1 HAVING sum(number) > 0 ORDER BY account, year(date) DESC",
            "it orders by year(date), which it does not group by.",
        ),
        # A subquery's refusal names the subquery's ORDER BY.
        (
            "SELECT * FROM (SELECT account, sum(number) GROUP BY account ORDER BY date)",
            "it orders by date, which it does not group by.",
        ),
        (
            "SELECT account, date, sum(number) GROUP BY account ORDER BY narration",
            "it selects date and orders by narration, which it does not group by.",
        ),
        ("SELECT account WHERE 'x' = ALL(account)", "ALL needs a set, a list or a subquery, not account (str)."),
        ("SELECT account WHERE 'x' = ANY(meta)", "ANY needs a set, a list or a subquery, not meta (dict)."),
        # Any other refusal that formats a syntax tree reads it as the query wrote it.
        (
            "SELECT account, sum(number) GROUP BY account PIVOT BY account, nope",
            "PIVOT BY column nope is not in the targets list.",
        ),
    ],
)
def test_other_shapes_read_as_written(tmp_path: Path, query: str, message: str) -> None:
    said, details = _refusal(tmp_path, "text", query)

    assert said == f"Cannot run this BQL query: {message}"
    for leak in LEAKS:
        assert leak not in said + "\n".join(details), leak


def test_an_order_by_recipe_keeps_the_having_and_the_direction(tmp_path: Path) -> None:
    query = "SELECT account, sum(number) GROUP BY 1 HAVING sum(number) > 0 ORDER BY account, year(date) DESC"
    _, details = _refusal(tmp_path, "text", query)

    assert details[1:] == [
        "Group by it as well: GROUP BY 1, year(date) HAVING sum(number) > 0",
        "Or order by an aggregate of it instead: ORDER BY account, max(year(date)) DESC",
    ]
    for recipe in details[1:]:
        assert _rows(tmp_path, _with(query, recipe))


def test_an_unknown_column_keeps_the_tables_hint(tmp_path: Path) -> None:
    _, details = _refusal(tmp_path, "text", "SELECT account, sum(number) GROUP BY account ORDER BY dat")

    assert details[-1] == "Run bea query .tables to list what you can query."


def test_a_stored_query_is_explained_like_its_direct_form(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    stored = _bea(tmp_path, "--file", ledger, "query", ".run newest")
    typed = _bea(tmp_path, "--file", ledger, "query", REFUSALS["order-by-ungrouped"][0])

    assert stored.returncode == typed.returncode == 2
    assert stored.stderr == typed.stderr
    assert "it orders by date" in stored.stderr


def test_the_ask_bql_tool_gets_the_same_refusal(tmp_path: Path, stub_model: StubModel) -> None:
    ledger = _ledger(tmp_path)
    stub_model.reply = lambda n: (
        model_tool_call("run_bql_query", {"query": REFUSALS["order-by-ungrouped"][0]}, "c1")
        if n == 1
        else model_answer("ok")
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
    assert "it orders by date, which it does not group by" in tool, tool
    assert "ORDER BY max(date)" in tool, tool
    assert '"None"' not in tool, tool
