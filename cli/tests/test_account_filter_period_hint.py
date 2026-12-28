"""An account filter that reads as a period points at `-t` (w5/445, w1/475).

`bea balance 2026-01` matched no account and said only "No accounts match
2026-01." with exit 0, to a user used to another tool's period argument.
`bea balance -t 2026-01 - 2026-03`, the range unquoted, reported January alone
filtered by `-` and `2026-03`, exit 0, where `bea report` refuses the same
words with exit 2.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """option "operating_currency" "USD"
2026-01-01 open Assets:Cash USD
2026-01-01 open Expenses:Food USD
2026-01-05 * "Lunch"
  Expenses:Food 10 USD
  Assets:Cash
"""


def _bea(tmp_path: Path, *args: str, ledger: str = LEDGER) -> subprocess.CompletedProcess[str]:
    (tmp_path / "main.bean").write_text(ledger)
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
        [sys.executable, "-m", "cli.main", "-f", str(tmp_path / "main.bean"), *args],
        env=env,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=120,
        stdin=subprocess.DEVNULL,
    )


@pytest.mark.parametrize(
    ("args", "note"),
    [
        (["balance", "2026-01"], "No accounts match 2026-01. For the period 2026-01, pass -t 2026-01.\n"),
        (["balance", "FY2026"], "No accounts match FY2026. For the period FY2026, pass -t FY2026.\n"),
        (
            ["balance", "2026-01 - 2026-03"],
            "No accounts match 2026-01 - 2026-03. For the period 2026-01 - 2026-03, pass -t '2026-01 - 2026-03'.\n",
        ),
        (["report", "balance-sheet", "-a", "2026"], "No accounts match 2026. For the period 2026, pass -t 2026.\n"),
        (["balance", "Nope"], "No accounts match Nope.\n"),
        (["report", "balance-sheet", "-a", "Nope"], "No accounts match Nope.\n"),
    ],
)
def test_a_period_shaped_filter_suggests_time(tmp_path: Path, args: list[str], note: str) -> None:
    result = _bea(tmp_path, *args)
    assert result.returncode == 0, result.stderr
    assert note in result.stdout + result.stderr


@pytest.mark.parametrize(("terms", "periods"), [(["2026-01"], ["2026-01"]), (["Nope"], []), (["Food", "2026"], [])])
def test_json_names_the_period_terms_only_when_nothing_matched(
    tmp_path: Path, terms: list[str], periods: list[str]
) -> None:
    result = _bea(tmp_path, "--json", "balance", *terms)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["data"]["account_filter_periods"] == periods


def _quarter(equity: str) -> str:
    """Lunches of 10, 20 and 40 USD in January to March, opened against `equity`."""
    lunches = "".join(
        f'2026-{month}-10 * "Lunch"\n  Expenses:Food {amount} USD\n  Assets:Checking\n'
        for month, amount in (("01", "10.00"), ("02", "20.00"), ("03", "40.00"))
    )
    return (
        'option "operating_currency" "USD"\n'
        f"2026-01-01 open Assets:Checking USD\n2026-01-01 open Assets:Stock\n2026-01-01 open {equity}\n"
        "2026-01-01 open Expenses:Food USD\n"
        f'2026-01-02 * "Fund"\n  Assets:Checking 1000.00 USD\n  {equity}\n' + lunches
    )


SPLIT_RANGES = [
    (["balance", "food", "-t", "2026-01", "-", "2026-03"], "-t '2026-01 - 2026-03'"),
    (["balance", "-t", "2026-01", "-", "2026-03"], "-t '2026-01 - 2026-03'"),
    (["balance", "-t", "2026-01", "to", "2026-03"], "-t '2026-01 to 2026-03'"),
    (["balance", "--time", "2026-01", "TO", "2026-03", "food"], "-t '2026-01 TO 2026-03'"),
    (["balance", "2026-01", "-", "2026-03"], "-t '2026-01 - 2026-03'"),
    (["balance", "-t", "FY2026", "-", "(month)"], "-t 'FY2026 - (month)'"),
]


# `-` is a substring of `Opening-Balances`, and `to` of `Assets:Stock`: the
# refusal must not depend on what the ledger's accounts happen to contain.
@pytest.mark.parametrize("equity", ["Equity:Opening", "Equity:Opening-Balances"])
@pytest.mark.parametrize(("args", "quoted"), SPLIT_RANGES)
def test_an_unquoted_range_is_refused_with_its_quoted_form(
    tmp_path: Path, equity: str, args: list[str], quoted: str
) -> None:
    result = _bea(tmp_path, *args, ledger=_quarter(equity))
    assert result.returncode == 2, result.stdout
    assert result.stdout == ""
    assert f"split by the shell into separate words; quote the range: {quoted}" in result.stderr

    result = _bea(tmp_path, "--json", *args, ledger=_quarter(equity))
    assert result.returncode == 2, result.stdout
    assert result.stdout == ""
    error = json.loads(result.stderr)["error"]
    assert (error["category"], error["exit_code"]) == ("usage", 2)
    assert error["message"].endswith(f"quote the range: {quoted}")


EN, EM, MINUS = "\u2013", "\u2014", "\u2212"


# A range pasted from a document or a chat reply reaches the shell with the
# dash smart punctuation typed: the same split range, which `--time` reads
# only with a hyphen, so the range to pass is spelled with one (w1/635).
@pytest.mark.parametrize(
    ("args", "period", "quoted"),
    [
        (["balance", "food", "-t", "2026-01", EN, "2026-03"], f"2026-01 {EN} 2026-03", "'2026-01 - 2026-03'"),
        (["balance", "food", "-t", "2026-01", EM, "2026-03"], f"2026-01 {EM} 2026-03", "'2026-01 - 2026-03'"),
        (["balance", "food", "2026-01", EN, "2026-03"], f"2026-01 {EN} 2026-03", "'2026-01 - 2026-03'"),
        (["balance", "2026-01", EM, "2026-03"], f"2026-01 {EM} 2026-03", "'2026-01 - 2026-03'"),
        (["balance", "-t", "FY2026", MINUS, "(month)"], f"FY2026 {MINUS} (month)", "'FY2026 - (month)'"),
    ],
)
def test_an_unquoted_range_with_a_typeset_dash_is_refused_with_a_hyphen(
    tmp_path: Path, args: list[str], period: str, quoted: str
) -> None:
    message = (
        f"{period} is one --time range, split by the shell into separate words; "
        f"quote the range with a plain hyphen: -t {quoted}"
    )
    result = _bea(tmp_path, *args, ledger=_quarter("Equity:Opening"))
    assert result.returncode == 2, result.stdout
    assert result.stdout == ""
    assert message in result.stderr

    result = _bea(tmp_path, "--json", *args, ledger=_quarter("Equity:Opening"))
    assert result.returncode == 2, result.stdout
    assert result.stdout == ""
    error = json.loads(result.stderr)["error"]
    assert (error["category"], error["exit_code"]) == ("usage", 2)
    assert error["message"] == message


def _leaves(data: dict[str, Any]) -> dict[str, str | None]:
    """Each printed account without children, with its USD balance (None when it holds none)."""
    leaves: dict[str, str | None] = {}
    nodes = [data[section] for section in ("assets", "liabilities", "equity", "income", "expenses") if data[section]]
    while nodes:
        node = nodes.pop()
        nodes += node["children"]
        if not node["children"]:
            leaves[node["account"]] = node["balance"].get("USD")
    return leaves


@pytest.mark.parametrize(
    ("args", "leaves"),
    [
        # The control: the quoted range is the quarter.
        (["balance", "food", "-t", "2026-01 - 2026-03"], {"Expenses:Food": "70.00"}),
        (["balance", "food", "cash"], {"Expenses:Food": "70.00"}),
        # A lone separator with no period on both sides is still a substring.
        (["balance", "to"], {"Assets:Stock": None}),
        (["balance", "auto", "to", "stock"], {"Assets:Stock": None}),
        (["balance", "--", "-"], {"Equity:Opening-Balances": "-1000.00"}),
        (["balance", "-t", "2026-01", "--", "-"], {"Equity:Opening-Balances": "-1000.00"}),
        (["balance", EN], {}),
        (["balance", "-t", "2026-01", EM], {}),
    ],
)
def test_terms_that_are_not_a_split_range_filter_as_before(
    tmp_path: Path, args: list[str], leaves: dict[str, str | None]
) -> None:
    result = _bea(tmp_path, "--json", *args, ledger=_quarter("Equity:Opening-Balances"))
    assert result.returncode == 0, result.stderr
    assert _leaves(json.loads(result.stdout)["data"]) == leaves
