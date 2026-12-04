"""A zero divisor whose result feeds more arithmetic is named as one (w1/489).

A bare zero divisor (`30/0`) crashes Beancount's parser, and bea names its
line (w1/354). `(30/0)*2` does not crash: the parser records CPython's
`SystemError: <class 'decimal.Decimal'> returned a result with an exception
set` at the line and drops the entry. Upstream's bean-check prints exactly
that, and so did `bea check`, `--json check`, every read and the `add`
refusal, while `bea format` already named the same line a division by zero.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

from bea_engine.query import format_error

ROOT = Path(__file__).resolve().parents[1]
HEADER = (
    'option "operating_currency" "USD"\n'
    "2026-01-01 open Assets:Cash USD\n"
    "2026-01-01 open Assets:Brokerage\n"
    "2026-01-01 open Expenses:Food USD\n"
    "\n"
)
# Each shape's text after the header, and its zero divisor's line in the file.
SHAPES = {
    "posting": ('2026-01-05 * "Split lunch"\n  Expenses:Food  (30/0)*2 USD\n  Assets:Cash\n', 7),
    "balance": ("2026-01-05 balance Assets:Cash  (5/0)*1 USD\n", 6),
    "price": ("2026-01-05 price HOOL  (5/0)*1 USD\n", 6),
    "cost": ('2026-01-05 * "Buy"\n  Assets:Brokerage  1 HOOL {(5/0)*1 USD}\n  Assets:Cash\n', 7),
    "annotation": ('2026-01-05 * "Buy"\n  Assets:Brokerage  1 HOOL @ (5/0)*1 USD\n  Assets:Cash\n', 7),
}
LEAK = "SystemError"


def _bea(cwd: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(cwd / "config"),
        XDG_CACHE_HOME=str(cwd / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=cwd,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=180,
    )


def _ledger(tmp_path: Path, body: str) -> Path:
    (tmp_path / ".git").mkdir()
    ledger = tmp_path / "main.bean"
    ledger.write_text(HEADER + body)
    return ledger


@pytest.mark.parametrize("shape", list(SHAPES))
def test_check_and_json_check_name_the_division(tmp_path: Path, shape: str) -> None:
    body, line = SHAPES[shape]
    ledger = _ledger(tmp_path, body)
    before = ledger.read_bytes()
    named = f"{ledger}:{line}: Division by zero in an amount expression"

    checked = _bea(tmp_path, "--file", str(ledger), "check")
    assert checked.returncode == 1, checked.stderr
    assert named in checked.stderr, checked.stderr
    assert LEAK not in checked.stdout + checked.stderr

    as_json = _bea(tmp_path, "--json", "--file", str(ledger), "check")
    assert as_json.returncode == 1, as_json.stderr
    error = json.loads(as_json.stderr)["error"]
    assert error["category"] == "validation"
    assert [detail for detail in error["details"] if detail.startswith(named)], error
    assert LEAK not in as_json.stdout + as_json.stderr
    assert ledger.read_bytes() == before


@pytest.mark.parametrize(
    "args",
    [
        ("balance",),
        ("balance", "--allow-errors"),
        ("list", "transaction"),
        ("add", "transaction", "Deli", "--date", "2026-01-06", "-p", "Expenses:Food 5 USD", "-p", "Assets:Cash"),
    ],
    ids=["balance", "balance-allow-errors", "list", "add"],
)
def test_reads_and_the_write_refusal_name_the_division(tmp_path: Path, args: tuple[str, ...]) -> None:
    body, line = SHAPES["posting"]
    ledger = _ledger(tmp_path, body)
    before = ledger.read_bytes()

    result = _bea(tmp_path, "--file", str(ledger), *args)

    assert result.returncode == (0 if "--allow-errors" in args else 1), result.stderr
    assert f"{ledger}:{line}: Division by zero in an amount expression" in result.stderr, result.stderr
    assert LEAK not in result.stdout + result.stderr
    assert ledger.read_bytes() == before


@pytest.mark.parametrize("amount", ["30/(2-2)*2", "(1/0)+1", "(0/0)*1", "30/0*2"])
def test_every_spelling_that_does_not_crash_is_named(tmp_path: Path, amount: str) -> None:
    ledger = _ledger(tmp_path, f'2026-01-05 * "Split"\n  Expenses:Food  {amount} USD\n  Assets:Cash\n')

    checked = _bea(tmp_path, "--file", str(ledger), "check")

    assert checked.returncode == 1, checked.stderr
    assert f"{ledger}:7: Division by zero in an amount expression" in checked.stderr, checked.stderr
    assert LEAK not in checked.stderr


def test_bean_check_options_keep_upstream_words(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, SHAPES["posting"][0])

    checked = _bea(tmp_path, "--file", str(ledger), "check", "-v")

    assert checked.returncode == 1, checked.stderr
    assert f"{ledger}:7: {LEAK}" in checked.stderr, checked.stderr


MESSAGE = "SystemError: <class 'decimal.Decimal'> returned a result with an exception set"


def _system_error(filename: str, lineno: int) -> SimpleNamespace:
    return SimpleNamespace(source={"filename": filename, "lineno": lineno}, message=MESSAGE, entry=None)


def test_another_system_error_keeps_its_text(tmp_path: Path) -> None:
    # Slashes in a string and a comment divide nothing; line 2 divides by two.
    ledger = tmp_path / "main.bean"
    ledger.write_text('2026-01-05 * "Split 30/0"  ; 1/0\n  Expenses:Food  (30/2)*2 USD\n  Assets:Cash\n')

    for lineno in (1, 2, 3, 9):
        assert format_error(_system_error(str(ledger), lineno)) == f"{ledger}:{lineno}: {MESSAGE}"
    assert format_error(_system_error(str(tmp_path / "gone.bean"), 1)).endswith(MESSAGE)
    assert format_error(_system_error("<string>", 1)).endswith(MESSAGE)
