"""Ask says what a result row is only where it holds, and refuses PRINT as described (w1/530).

Every result over the postings table began "one row per posting, so a
transaction with two postings is two rows", whatever the query did to its rows:
a `GROUP BY` over six accounts was "6 row(s) … one row per posting", and so were
`DISTINCT`, `count(*)` and `BALANCES`. The tool's description, the system prompt
and USAGE.md said PRINT is not run, yet it ran and answered one `ROW(*)` cell
per entry under that same sentence. The hosted MCP tool had the same false grain
and was fixed in w6/014.

The model's side is a **simulation**: the stub server answers the OpenAI
protocol from localhost with scripted tool calls; the queries run against the
real engine on the note's own fixture.
"""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from pydantic_ai import ModelRetry
from typer.testing import CliRunner

from cli.ask.agent import BqlDeps, make_agent
from cli.ask.results import format_result
from cli.engine import launch
from cli.main import app
from tests.conftest import StubModel, model_answer, model_tool_call

POSTING = "one row per posting, so a transaction with two postings is two rows"

#: Cells are not under test here: one text column, three rows.
THREE = {"columns": [{"name": "x", "type": "str"}], "rows": [["a"], ["b"], ["c"]]}


@pytest.mark.parametrize(
    ("query", "grain"),
    [
        (
            "SELECT account, sum(position) AS total GROUP BY account ORDER BY account",
            "(one row per group, not per posting: each row aggregates the postings it groups).",
        ),
        (
            "SELECT year, sum(position) WHERE account ~ '^Income' GROUP BY year",
            "(one row per group, not per posting: each row aggregates the postings it groups).",
        ),
        (
            # An aggregate beside a plain column groups by it with no GROUP BY.
            "SELECT account, sum(position)",
            "(one row per group, not per posting: each row aggregates the postings it groups).",
        ),
        ("SELECT DISTINCT payee", "(one row per distinct value of the selected columns, not per posting)."),
        ("BALANCES", "(one row per account, not per posting: each row sums that account's postings)."),
        (
            "balances where account ~ '^Assets'",
            "(one row per account, not per posting: each row sums that account's postings).",
        ),
        (
            "SELECT type, count(*) FROM #entries GROUP BY type",
            "(one row per group, not per entry: each row aggregates the entries it groups).",
        ),
        ("JOURNAL 'Assets:Bank'", f"({POSTING})."),
        ("SELECT date, narration WHERE account = 'Assets:Bank'", f"({POSTING})."),
        # Words in a literal or a comment are not clauses.
        ("SELECT date, narration WHERE narration ~ 'group by sum(x)' -- DISTINCT count(", f"({POSTING})."),
    ],
    ids=[
        "group-by",
        "yearly-sum",
        "implicit-group",
        "distinct",
        "balances",
        "balances-lowercase",
        "entries-grouped",
        "journal",
        "plain-select",
        "literal-and-comment",
    ],
)
def test_the_header_says_what_a_row_is(query: str, grain: str) -> None:
    header = format_result(query, THREE).splitlines()[0]

    assert header.endswith(grain), header
    if POSTING not in grain:
        assert "one row per posting" not in header


def test_an_empty_grouped_result_keeps_its_grain() -> None:
    """A HAVING that drops every group returns no rows; they would have been groups."""
    answer = format_result(
        "SELECT account, count(*) GROUP BY account HAVING count(*) > 100", {"columns": [], "rows": []}
    )

    assert answer.startswith("0 row(s) from the postings table (one row per group, not per posting")
    assert "one row per posting" not in answer


def test_a_posting_count_is_one_group_and_keeps_its_footnote() -> None:
    answer = format_result("SELECT count(*)", {"columns": [{"name": "count(*)", "type": "int"}], "rows": [[10]]})

    assert answer.startswith("1 row(s) from the postings table (one row per group, not per posting")
    assert "count(*) counts postings, not transactions" in answer


def test_a_count_over_a_subquery_counts_its_rows_not_postings() -> None:
    """The prompt's own advice for `count(DISTINCT x)`: the count is of payees here."""
    answer = format_result(
        "SELECT count(*) FROM (SELECT DISTINCT payee)",
        {"columns": [{"name": "count(*)", "type": "int"}], "rows": [[3]]},
    )

    assert answer.startswith("1 row(s) from a subquery.\n")
    assert "counts postings" not in answer
    assert "one row per posting" not in answer


# ── PRINT is refused, as the tool's description says ───────────────────────


def _tool(file: Path) -> Any:
    agent = make_agent("gpt-4o", "http://unused", "test")
    function = agent._function_toolset.tools["run_bql_query"].function
    ctx = SimpleNamespace(deps=BqlDeps(file=file))
    return lambda query: function(ctx, query)


@pytest.mark.parametrize(
    "query",
    [
        "PRINT",
        "PRINT FROM narration = 'Opening'",
        "print from year = 2026",
        "/* the entry */ PRINT",
        "\n  -- all\nPrint",
    ],
)
def test_print_is_refused_before_the_engine_runs(query: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    def no_engine(*args: object, **kwargs: object) -> dict[str, object]:
        raise AssertionError("PRINT reached the engine")

    monkeypatch.setattr(launch, "helper_json", no_engine)

    with pytest.raises(ModelRetry) as refused:
        _tool(tmp_path / "main.bean")(query)

    assert "PRINT is not run" in str(refused.value)
    assert "FROM #entries" in str(refused.value)


def test_a_select_naming_print_in_a_literal_still_runs(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[list[str]] = []

    def engine(argv: list[str], **kwargs: object) -> dict[str, object]:
        seen.append(argv)
        return {"columns": [{"name": "narration", "type": "str"}], "rows": [["PRINT me"]]}

    monkeypatch.setattr(launch, "helper_json", engine)

    answer = _tool(tmp_path / "main.bean")("SELECT narration WHERE narration ~ 'PRINT'")

    assert seen, "the engine was not asked"
    assert answer.startswith(f"1 row(s) from the postings table ({POSTING}).")


# ── End to end: the note's repro, through `bea ask --print` ─────────────────

LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD,EUR
2026-01-01 open Assets:Broker:Cash USD
2026-01-01 open Assets:Broker:HOOL HOOL
2026-01-01 open Income:Salary USD
2026-01-01 open Expenses:Food USD,EUR
2026-01-01 open Equity:Opening USD,EUR
2026-01-02 * "Opening"
  Assets:Bank  12345.67 USD
  Equity:Opening
2026-01-03 * "Euro opening"
  Assets:Bank  2000.00 EUR
  Equity:Opening
2026-01-05 * "Employer" "Salary"
  Assets:Bank  5000.00 USD
  Income:Salary
2026-01-06 * "Cafe" "Lunch"
  Expenses:Food  12.50 EUR
  Assets:Bank
2026-01-07 * "Buy"
  Assets:Broker:HOOL  10 HOOL {100 USD}
  Assets:Broker:Cash -1000 USD
"""

QUERIES = [
    "SELECT account, sum(position) AS total GROUP BY account ORDER BY account",
    "BALANCES",
    "PRINT FROM narration = 'Opening'",
    "JOURNAL 'Assets:Bank'",
]


def test_the_model_is_told_what_each_row_is(
    tmp_path: Path, stub_model: StubModel, monkeypatch: pytest.MonkeyPatch, logged_in: None
) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER, encoding="utf-8")
    monkeypatch.setenv("BEA_API_URL", stub_model.url)
    stub_model.reply = lambda n: (
        model_tool_call("run_bql_query", {"query": QUERIES[n - 1]}, call_id=f"call_{n}")
        if n <= len(QUERIES)
        else model_answer("done")
    )

    result = CliRunner().invoke(app, ["--file", str(ledger), "ask", "probe", "--print"])

    assert result.exit_code == 0, result.output
    told = [
        str(message.get("content"))
        for message in stub_model.requests[len(QUERIES)]["messages"]  # type: ignore[union-attr]
        if message.get("role") == "tool"  # type: ignore[union-attr]
    ]
    grouped, balances, printed, journal = told
    assert grouped.startswith("6 row(s) from the postings table (one row per group, not per posting"), grouped
    assert balances.startswith("6 row(s) from the postings table (one row per account, not per posting"), balances
    assert "PRINT is not run" in printed and "ROW(*)" not in printed, printed
    assert journal.startswith(f"4 row(s) from the postings table ({POSTING})."), journal
