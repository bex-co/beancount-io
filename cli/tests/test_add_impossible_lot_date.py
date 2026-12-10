"""An impossible lot date in `--posting` or a bulk `amount` names itself (w1/546).

Beancount's lexer relays Python's `ValueError: day is out of range for month`
for a lot date such as `{100.00 USD, 2025-02-30}`. It quotes no date, though
every other date bea reads names itself (w5/330), and the bulk shorthand then
advised 'NUMBER CURRENCY' for a fragment whose shape was fine. A ledger file
holding such a lot keeps upstream's text, because `bea check` mirrors
`bean-check`.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from datetime import date
from pathlib import Path

import pytest

from bea_engine.query import impossible_date_message

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """option "operating_currency" "USD"
2024-01-01 open Assets:Checking USD
2024-01-01 open Assets:Broker
2024-01-02 * "Opening"
  Assets:Checking  1000.00 USD
  Assets:Broker  -1000.00 USD
"""
#: Each impossible date as typed, and the nearest calendar date the refusal offers.
DATES = [("2025-02-30", "2025-02-28"), ("2025-13-01", "2025-12-01"), ("0000-01-01", "0001-01-01")]
FRAGMENT_HELP = "Use 'NUMBER CURRENCY'"


def _reason(typed: str) -> str:
    """Python's own words for the date, which differ between Python versions."""
    try:
        date(*(int(part) for part in typed.split("-")))
    except ValueError as err:
        return str(err)
    raise AssertionError(f"{typed} is a calendar date")


def _expected(typed: str, nearest: str) -> str:
    return (
        f"the lot date '{typed}' in {{100.00 USD, {typed}}} is not a calendar date ({_reason(typed)}); "
        f"write it as YYYY-MM-DD, such as {nearest}."
    )


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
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
        cwd=tmp_path,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )


def _details(result: subprocess.CompletedProcess[str], as_json: bool, category: str) -> list[str]:
    if not as_json:
        return [line.strip() for line in result.stderr.splitlines()[1:]]
    error = json.loads(result.stderr)["error"]
    assert error["category"] == category
    return error["details"]


@pytest.mark.parametrize("as_json", [False, True], ids=["text", "json"])
@pytest.mark.parametrize(("typed", "nearest"), DATES)
def test_a_posting_flag_names_the_impossible_lot_date(tmp_path: Path, typed: str, nearest: str, as_json: bool) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)
    posting = f"Assets:Broker 1 HOOL {{100.00 USD, {typed}}}"
    mode = ["--json"] if as_json else []

    result = _bea(
        tmp_path,
        *mode,
        *("-f", str(ledger), "add", "transaction", "Buy", "--date", "2024-09-02"),
        *("-p", posting, "-p", "Assets:Checking -100.00 USD"),
    )

    assert result.returncode == 2, result.stdout + result.stderr
    assert _details(result, as_json, "usage") == [f"--posting 1: {_expected(typed, nearest)}"]
    assert "ValueError" not in result.stderr
    assert ledger.read_text() == LEDGER


@pytest.mark.parametrize("as_json", [False, True], ids=["text", "json"])
@pytest.mark.parametrize(("typed", "nearest"), DATES)
def test_a_bulk_amount_names_the_impossible_lot_date(tmp_path: Path, typed: str, nearest: str, as_json: bool) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)
    rows = tmp_path / "rows.json"
    postings = [
        {"account": "Assets:Broker", "amount": f"1 HOOL {{100.00 USD, {typed}}}"},
        {"account": "Assets:Checking", "amount": "-100.00 USD"},
    ]
    rows.write_text(json.dumps([{"date": "2024-09-03", "narration": "Buy", "postings": postings}]))
    mode = ["--json"] if as_json else []

    result = _bea(tmp_path, *mode, "-f", str(ledger), "add", "transactions", "--from", str(rows))

    assert result.returncode == 1, result.stdout + result.stderr
    details = _details(result, as_json, "validation")
    assert details[0] == f"Row 1, postings.0: Value error, {_expected(typed, nearest)}"
    assert "ValueError" not in result.stderr
    assert FRAGMENT_HELP not in result.stderr
    assert ledger.read_text() == LEDGER


def test_partial_still_writes_the_other_rows(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)
    rows = tmp_path / "rows.json"
    bad = [
        {"account": "Assets:Broker", "amount": "1 HOOL {100.00 USD, 2025-02-30}"},
        {"account": "Assets:Checking", "amount": "-100.00 USD"},
    ]
    good = [{"account": "Assets:Broker", "amount": "1 USD"}, {"account": "Assets:Checking", "amount": "-1 USD"}]
    rows.write_text(
        json.dumps(
            [
                {"date": "2024-09-03", "narration": "Buy", "postings": bad},
                {"date": "2024-09-04", "narration": "Kept", "postings": good},
            ]
        )
    )

    result = _bea(tmp_path, "-f", str(ledger), "add", "transactions", "--from", str(rows), "--partial")

    assert result.returncode == 1, result.stdout + result.stderr
    assert "the lot date '2025-02-30'" in result.stderr
    assert '2024-09-04 * "Kept"' in ledger.read_text()


def test_a_ledger_file_keeps_upstreams_text(tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    lot = '2024-09-05 * "Buy"\n  Assets:Broker  1 HOOL {100.00 USD, 2025-02-30}\n  Assets:Checking  -100.00 USD\n'
    ledger.write_text(LEDGER + lot)

    result = _bea(tmp_path, "-f", str(ledger), "check")

    assert result.returncode == 1
    assert f"main.bean:8: ValueError: {_reason('2025-02-30')}" in result.stdout + result.stderr


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        # A cost label is a string, not a date the lexer read.
        (
            '1 HOOL {100 USD, "2025-02-30", 2025-02-30}',
            "the lot date '2025-02-30' in {100 USD, \"2025-02-30\", 2025-02-30} is not a calendar date",
        ),
        ("1 HOOL {{100 USD, 2025/4/31}}", "the lot date '2025/4/31' in {{100 USD, 2025/4/31}} is not"),
        ("2025-02-30 USD", "the date '2025-02-30' is not a calendar date"),
        ("1 HOOL {100 USD, 2025-02-28}", None),
        ("Assets:Broker:2025-02-30 1 USD", None),
    ],
)
def test_the_refused_date_is_the_one_the_lexer_read(text: str, expected: str | None) -> None:
    message = impossible_date_message(f"ValueError: {_reason('2025-02-30')}", text)

    if expected is None:
        assert message is None
    else:
        assert message is not None and message.startswith(expected)


def test_another_value_error_is_not_blamed_on_a_date() -> None:
    assert impossible_date_message("ValueError: month must be in 1..12", "1 HOOL {100 USD, 2025-02-30}") is None
