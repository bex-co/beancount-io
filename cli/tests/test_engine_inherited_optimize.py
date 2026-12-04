"""bea's engine children ignore an inherited `PYTHONOPTIMIZE` (w1/502).

Under `PYTHONOPTIMIZE=2` (`-OO`, docstrings dropped) the helper could not
import Fava's filter, whose PLY grammar lives in docstrings, so `balance` and
every report failed with "IndexError: list index out of range"; upstream
`treeify` died on `__doc__.strip()` the same way.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Equity:Opening USD
2026-01-02 * "Opening"
  Assets:Bank  1000.00 USD
  Equity:Opening
2026-01-15 * "Grocer" "Lunch"
  Expenses:Food  12.00 USD
  Assets:Bank
"""


def _bea(tmp_path: Path, *args: str, stdin: str = "") -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        PYTHONOPTIMIZE="2",
        PYTHONDONTWRITEBYTECODE="1",
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=tmp_path,
        input=stdin,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=120,
        check=False,
    )


@pytest.mark.parametrize("value", ["1", "2"])
def test_child_environments_drop_python_optimize(monkeypatch: pytest.MonkeyPatch, value: str) -> None:
    from cli.engine.launch import _helper_env, _native_env

    monkeypatch.setenv("PYTHONOPTIMIZE", value)

    helper = _helper_env(ROOT / "src")

    # `.get`, not `in`: a failing `in` would print the whole environment.
    assert helper is not None
    assert helper.get("PYTHONOPTIMIZE") is None
    assert _native_env().get("PYTHONOPTIMIZE") is None


@pytest.mark.parametrize(
    ("args", "heading"),
    [
        (["balance"], "Trial Balance"),
        (["report", "overview"], "Financial Overview"),
        (["report", "income-statement"], "Income Statement"),
    ],
)
def test_reports_answer_under_inherited_optimize(tmp_path: Path, args: list[str], heading: str) -> None:
    (tmp_path / "main.bean").write_text(LEDGER)

    result = _bea(tmp_path, "--file", "main.bean", *args)

    assert result.returncode == 0, result.stderr
    assert result.stdout.startswith(heading)
    assert "988.00 USD" in result.stdout or "12.00 USD" in result.stdout


def test_json_balance_answers_under_inherited_optimize(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(LEDGER)

    result = _bea(tmp_path, "--json", "--file", "main.bean", "balance")

    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["data"]["conversion"] == "USD"


def test_treeify_answers_under_inherited_optimize(tmp_path: Path) -> None:
    table = "account        balance\nAssets:Bank    988.00 USD\nExpenses:Food   12.00 USD\n"

    result = _bea(tmp_path, "treeify", stdin=table)

    assert result.returncode == 0, result.stderr
    assert "`-- Bank" in result.stdout
    assert "`-- Food" in result.stdout
