"""A BQL statement nested past the parser's stack is a usage error that names the nesting (w3-routine/690).

Parentheses twenty deep, a hundred signs in a row, or a thousand-term chain
of operators printed `Error: RecursionError: maximum recursion depth
exceeded.` and exited 1, as if the engine had failed rather than the query
being written wrong.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from bea_engine import protocol
from bea_engine.query import _compiled, _nesting_error

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
2026-01-05 * "Lunch"
  Expenses:Food  12.50 USD
  Assets:Checking
"""

PARENTHESES = "SELECT " + "(" * 50 + "1" + ")" * 50 + " LIMIT 1"
SIGNS = "SELECT " + "-" * 100 + "1 LIMIT 1"
CHAIN = "SELECT 1" + "+1" * 1000 + " LIMIT 1"


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    (tmp_path / "main.bean").write_text(LEDGER)
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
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


@pytest.mark.parametrize(
    ("statement", "named"),
    [
        (PARENTHESES, "it nests too deeply (parentheses 50 deep)."),
        (SIGNS, "it nests too deeply (100 signs or NOTs in a row)."),
        (CHAIN, "it nests too deeply."),
    ],
    ids=["parentheses", "signs", "chain"],
)
def test_a_statement_nested_too_deep_is_a_named_usage_error(tmp_path: Path, statement: str, named: str) -> None:
    result = _bea(tmp_path, "-f", str(tmp_path / "main.bean"), "query", statement)
    assert result.returncode == 2, result.stderr
    assert f"Cannot run this BQL query: {named}" in result.stderr
    assert "Drop redundant parentheses" in result.stderr
    assert "RecursionError" not in result.stderr


def test_json_reports_category_usage(tmp_path: Path) -> None:
    result = _bea(tmp_path, "--json", "-f", str(tmp_path / "main.bean"), "query", SIGNS)
    assert result.returncode == 2, result.stderr
    error = json.loads(result.stdout or result.stderr)["error"]
    assert error["category"] == "usage"
    assert error["message"] == "Cannot run this BQL query: it nests too deeply (100 signs or NOTs in a row)."


def test_native_source_names_the_nesting_too(tmp_path: Path) -> None:
    result = _bea(tmp_path, "query", "--source", f"beancount:{tmp_path / 'main.bean'}", PARENTHESES)
    assert result.returncode == 2, result.stderr
    assert "it nests too deeply (parentheses 50 deep)" in result.stderr
    assert "RecursionError" not in result.stderr


def test_the_nesting_is_measured_in_code_not_literals_or_comments() -> None:
    statement = "SELECT '((((((((((((' AS a, /* ------------ */ " + "(" * 30 + "1" + ")" * 30
    with pytest.raises(protocol.UsageError, match=r"nests too deeply \(parentheses 30 deep\)\.$"):
        _compiled(lambda: _beanquery_recursion(statement), statement, list)


def test_a_recursion_from_outside_beanquery_is_not_blamed_on_the_query() -> None:
    """Only a recursion Beanquery's own frames fill is the query's nesting (as w5/806 holds for reports)."""
    with pytest.raises(RecursionError):
        _compiled(_runaway, PARENTHESES, list)
    try:
        _runaway()
    except RecursionError as exc:
        assert _nesting_error(exc, PARENTHESES, []) is None


def _beanquery_recursion(statement: str) -> None:
    from beanquery import parser

    parser.parse(statement)
    raise AssertionError(f"expected {statement!r} to overrun the parser's stack")


def _runaway(depth: int = 0) -> int:
    return _runaway(depth + 1) + 1
