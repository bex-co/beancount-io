"""`doctor missing-open` counts Beancount's inactive references, not paths or other errors with those words (w1/663).

A file or folder named "inactive accounts" put the words in the location of
every error, so an unrelated error died with `list index out of range` or
was reported as a posting to an inactive account.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]

OPENS = """\
2026-01-01 open Assets:Checking USD
2026-01-01 open Equity:Opening
2026-01-02 * "Opening"
  Assets:Checking  100.00 USD
  Equity:Opening
"""
FAILING_BALANCE = "2026-02-01 balance Assets:Checking 90.00 USD\n"
UNOPENED = '2026-02-01 * "Fee"\n  Expenses:Fees  5.00 USD\n  Assets:Checking\n'
UNBALANCED = '2026-02-01 * "Off"\n  Assets:Checking  -5.00 USD\n  Equity:Opening  4.00 USD\n'
EARLY = '2025-12-31 * "Early"\n  Assets:Checking  1.00 USD\n  Equity:Opening\n'
PLUGIN = """\
from collections import namedtuple

ReviewError = namedtuple("ReviewError", "source message entry")
__plugins__ = ["review"]


def review(entries, options):
    text = "Posting to an inactive account can't be reviewed"
    return entries, [ReviewError({"filename": options["filename"], "lineno": 1}, text, None)]
"""


def _missing_open(folder: Path, ledger: Path) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(folder / "config"),
        XDG_CACHE_HOME=str(folder / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=os.pathsep.join([str(ROOT / "src"), str(folder)]),
        NO_COLOR="1",
        COLUMNS="1000",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "doctor", "missing-open", str(ledger)],
        cwd=folder,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=60,
    )


def _ledger(tmp_path: Path, named: str, body: str) -> Path:
    """`body` in an include, or in a folder, whose name holds the words."""
    if named == "include":
        (tmp_path / "inactive accounts.bean").write_text(body)
        ledger = tmp_path / "main.bean"
        ledger.write_text(f'include "inactive accounts.bean"\n{OPENS}')
    else:
        ledger = tmp_path / "inactive accounts" / "main.bean"
        ledger.parent.mkdir()
        ledger.write_text(OPENS + body)
    return ledger


@pytest.mark.parametrize("named", ["include", "folder"])
@pytest.mark.parametrize(
    ("body", "opens"),
    [(FAILING_BALANCE, []), (UNOPENED, ["2026-02-01 open Expenses:Fees"]), (UNBALANCED, [])],
    ids=["failing-balance", "unopened", "unbalanced"],
)
def test_a_path_with_the_words_is_no_reference(tmp_path: Path, named: str, body: str, opens: list[str]) -> None:
    result = _missing_open(tmp_path, _ledger(tmp_path, named, body))

    assert result.returncode == 0, result.stderr
    assert [line for line in result.stdout.splitlines() if line.strip()] == opens
    assert result.stderr == ""


@pytest.mark.parametrize("named", ["include", "folder"])
def test_a_real_reference_is_reported_beside_another_error(tmp_path: Path, named: str) -> None:
    ledger = _ledger(tmp_path, named, EARLY + FAILING_BALANCE)
    result = _missing_open(tmp_path, ledger)

    assert result.returncode == 1, result.stderr
    assert "found 2 reference(s) to 2 inactive account(s)" in result.stderr
    where = f"{ledger.parent / 'inactive accounts.bean'}:1" if named == "include" else f"{ledger}:6"
    for account in ("Assets:Checking", "Equity:Opening"):
        assert f"{where}: Invalid reference to inactive account '{account}'" in result.stderr
    assert "Balance failed" not in result.stderr


def test_a_plugin_error_with_the_words_is_no_reference(tmp_path: Path) -> None:
    (tmp_path / "review_w1_663.py").write_text(PLUGIN)
    ledger = tmp_path / "main.bean"
    ledger.write_text(f'plugin "review_w1_663"\n{OPENS}')
    result = _missing_open(tmp_path, ledger)

    assert result.returncode == 0, result.stderr
    assert "inactive" not in result.stdout + result.stderr
