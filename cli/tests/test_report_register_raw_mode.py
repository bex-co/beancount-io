"""A register under raw plugin mode does not call an unchecked assertion a passing one (w1/641).

Beancount's `diff_amount`, which tells a failed assertion from a passing one
(w1/289), is set only by `beancount.ops.balance`, and
`option "plugin_processing_mode" "raw"` runs it only when the ledger lists it.
The register read every such assertion as `Balance check: 900.00 USD`, with
`difference: null`, beside a 988.00 USD balance. Its row now says the
assertion was not checked (`checked: false`, CSV `checked` false); a ledger
whose assertions are checked keeps the passing and failed rows.
"""

from __future__ import annotations

import csv
import io
import json
from pathlib import Path
from typing import Any

import pytest

from tests.report_helpers import bea, write_ledger

RAW = 'option "plugin_processing_mode" "raw"\n'
BALANCE_PLUGIN = 'plugin "beancount.ops.balance"\n'


def _ledger(header: str, asserted: str) -> str:
    return f"""option "operating_currency" "USD"
{header}
2026-01-01 open Assets:Checking USD
2026-01-01 open Equity:Opening USD
2026-01-01 open Expenses:Food USD

2026-01-02 * "Opening"
  Assets:Checking  1000.00 USD
  Equity:Opening

2026-01-08 * "Lunch"
  Expenses:Food  12.00 USD
  Assets:Checking

2026-01-10 balance Assets:Checking {asserted} USD
"""


def _register(tmp_path: Path, text: str, *args: str) -> str:
    ledger = write_ledger(tmp_path, text)
    proc = bea(["--file", str(ledger), "report", "register", "Assets:Checking", "--allow-errors", *args], tmp_path)
    assert proc.returncode == 0, proc.stderr
    return proc.stdout


def _check_line(stdout: str) -> str:
    (line,) = [line for line in stdout.splitlines() if line.startswith("2026-01-10")]
    return line


def _check_row(tmp_path: Path, text: str) -> dict[str, Any]:
    ledger = write_ledger(tmp_path, text)
    proc = bea(["--file", str(ledger), "--json", "report", "register", "Assets:Checking", "--allow-errors"], tmp_path)
    assert proc.returncode == 0, proc.stderr
    rows = json.loads(proc.stdout)["data"]["rows"]
    assert all(row["checked"] is None for row in rows if row["entry"] != "balance")
    (check,) = [row for row in rows if row["entry"] == "balance"]
    return check


def _csv_check_row(tmp_path: Path, text: str) -> dict[str, str]:
    rows = list(csv.DictReader(io.StringIO(_register(tmp_path, text, "--format", "csv"))))
    assert all(row["checked"] == "" for row in rows if row["entry"] != "balance")
    (check,) = [row for row in rows if row["entry"] == "balance"]
    return check


def test_raw_mode_text_row_says_the_assertion_was_not_checked(tmp_path: Path) -> None:
    line = _check_line(_register(tmp_path, _ledger(RAW, "900.00")))

    assert "Balance assertion (not checked): 900.00 USD" in line
    assert "Balance check" not in line
    assert line.split("900.00 USD", 1)[1].split() == ["988.00", "USD"]


def test_raw_mode_json_row_is_not_checked_with_no_difference(tmp_path: Path) -> None:
    check = _check_row(tmp_path, _ledger(RAW, "900.00"))

    assert check["asserted"] == {"number": "900.00", "currency": "USD"}
    assert check["checked"] is False
    # Beancount computed no difference, so none is reported.
    assert check["difference"] is None
    assert check["balance"] == {"USD": "988.00"}


def test_raw_mode_csv_row_is_not_checked(tmp_path: Path) -> None:
    check = _csv_check_row(tmp_path, _ledger(RAW, "900.00"))

    assert (check["asserted"], check["difference"], check["checked"]) == ("900.00", "", "false")


def test_raw_mode_says_not_checked_even_when_the_book_meets_it(tmp_path: Path) -> None:
    line = _check_line(_register(tmp_path, _ledger(RAW, "988.00")))

    assert "Balance assertion (not checked): 988.00 USD" in line


CHECKED = pytest.mark.parametrize("header", [RAW + BALANCE_PLUGIN, ""], ids=["raw-with-balance-plugin", "default"])


@CHECKED
def test_a_checked_ledger_marks_a_failed_assertion(tmp_path: Path, header: str) -> None:
    text = _ledger(header, "900.00")

    assert "Balance check failed: 900.00 USD asserted" in _check_line(_register(tmp_path, text))
    check = _check_row(tmp_path, text)
    assert check["difference"] == {"number": "88.00", "currency": "USD"}
    assert check["checked"] is True
    csv_check = _csv_check_row(tmp_path, text)
    assert (csv_check["difference"], csv_check["checked"]) == ("88.00", "true")


@CHECKED
def test_a_checked_ledger_passes_an_assertion_the_book_meets(tmp_path: Path, header: str) -> None:
    text = _ledger(header, "988.00")

    assert "Balance check: 988.00 USD" in _check_line(_register(tmp_path, text))
    check = _check_row(tmp_path, text)
    assert (check["difference"], check["checked"]) == (None, True)
