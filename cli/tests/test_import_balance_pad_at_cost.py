"""An imported balance a pad would fill beside lots at cost gets `add balance`'s remedy (w1/592).

w1/590 taught `bea add balance` to refuse that assertion naming the pad and
giving the `add transaction` that records the shares at cost. `bea import
--apply` kept its own used-pad message, which offered `--pad-from`: that
flag only led to the same explanation one run later. With a staged pad and
`--allow-errors`, the import relayed Beancount's bare "Attempt to pad an
entry with cost for balance". Both now block the row with the lines `add
balance` gives for the same ledger; cash beside the lots keeps its advice.
"""

from __future__ import annotations

import json
import re
import shlex
import subprocess
import textwrap
from pathlib import Path
from typing import Any

from tests.test_add_balance_covering_pad_at_cost import STAGED, USED, _bea, _ledger

IMPORTER = textwrap.dedent("""
    import datetime
    from decimal import Decimal as D
    from beancount.core import amount, data

    ROWS = {rows!r}

    class Statement:
        name = "statement"

        def identify(self, filepath):
            return True

        def account(self, filepath):
            return "Assets:Brokerage"

        def extract(self, filepath, existing):
            return [
                data.Balance(data.new_metadata(filepath, line), datetime.date.fromisoformat(day),
                             "Assets:Brokerage", amount.Amount(D(number), currency), None, None)
                for line, (day, number, currency) in enumerate(ROWS, 1)
            ]

    CONFIG = [Statement()]
""")
COSTED = "1 row is blocked by a pad that cannot fill lots held at cost; resolve it first."


def _import(ledger: Path, *rows: tuple[str, str, str], flags: tuple[str, ...] = ()) -> subprocess.CompletedProcess[str]:
    (ledger.parent / "statement.txt").write_text("x\n")
    (ledger.parent / "imp.py").write_text(IMPORTER.replace("{rows!r}", repr(list(rows))))
    return _bea(
        ledger, "--json", "import", str(ledger.parent / "statement.txt"), "--config", str(ledger.parent / "imp.py"),
        "--apply", *flags,
    )  # fmt: skip


def _error(result: subprocess.CompletedProcess[str]) -> dict[str, Any]:
    error: dict[str, Any] = json.loads(result.stderr)["error"]
    return error


def _reason(error: dict[str, Any], row: int) -> str:
    (found,) = [item["reason"] for item in error["result"]["rows"] if item["row"] == row]
    return str(found)


def _add_balance_says(ledger: Path, date: str, amount: str) -> str:
    """What `bea add balance` answers for the same assertion, as one line without its "Nothing was written."."""
    result = _bea(ledger, "--json", "add", "balance", "--date", date, "-a", "Assets:Brokerage", "--amount", amount)
    assert result.returncode == 1, result.stderr
    error = json.loads(result.stdout or result.stderr)["error"]
    return " ".join([error["message"].removesuffix(" Nothing was written."), *error["details"]])


def test_a_used_pad_beside_a_lot_blocks_the_row_with_add_balances_remedy(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, USED)

    result = _import(ledger, ("2025-08-01", "12", "VTI"))

    assert result.returncode == 4, result.stderr
    error = _error(result)
    assert error["message"] == f"Import needs review; nothing was written. {COSTED}"
    reason = _reason(error, 1)
    assert reason == _add_balance_says(ledger, "2025-08-01", "12 VTI")
    assert "would add the 2 VTI missing from the books with no cost beside those lots" in reason
    assert "--pad-from" not in reason and "silently" not in reason and "First delete" not in reason
    assert error["details"] == [f"Row 1 (blocked): {reason}"]
    assert ledger.read_text() == USED


def test_a_staged_pad_beside_a_lot_says_to_delete_it_first(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, STAGED)

    result = _import(ledger, ("2025-07-01", "12", "VTI"), flags=("--allow-errors",))

    assert result.returncode == 4, result.stderr
    error = _error(result)
    assert error["message"] == f"Import needs review; nothing was written. {COSTED}"
    reason = _reason(error, 1)
    assert reason == _add_balance_says(ledger, "2025-07-01", "12 VTI")
    assert f"First delete the pad at {ledger}:15" in reason
    assert "Attempt to pad" not in result.stderr
    assert ledger.read_text() == STAGED


def test_a_pad_a_later_row_of_the_import_needs_is_not_to_be_deleted(tmp_path: Path) -> None:
    """The staged pad fills this import's own cash row, so recording the shares leaves it used."""
    ledger = _ledger(tmp_path, STAGED)

    result = _import(ledger, ("2025-07-01", "12", "VTI"), ("2025-07-05", "50.00", "USD"), flags=("--allow-errors",))

    assert result.returncode == 4, result.stderr
    error = _error(result)
    assert error["message"] == f"Import needs review; nothing was written. {COSTED}"
    assert "would add the 2 VTI missing from the books" in _reason(error, 1)
    assert "First delete" not in _reason(error, 1)
    assert [row["status"] for row in error["result"]["rows"]] == ["blocked", "new"]
    assert ledger.read_text() == STAGED


def test_cash_beside_the_lots_keeps_the_used_pad_advice(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, USED)

    result = _import(ledger, ("2025-08-01", "25.00", "CAD"))

    assert result.returncode == 4, result.stderr
    error = _error(result)
    assert "1 row is blocked by a pad that would silently fill the gap; resolve it first." in error["message"]
    reason = _reason(error, 1)
    assert "would silently insert the 25.00 CAD difference" in reason
    assert "--pad-from Equity:OpeningBalances pads it explicitly." in reason
    assert "lots at cost" not in reason
    assert ledger.read_text() == USED


def test_the_printed_commands_name_the_ledger_and_clear_the_import(tmp_path: Path) -> None:
    """A ledger cwd discovery would not find is named with --file, and the remedy lets the import write the row."""
    ledger = tmp_path / "books.bean"
    ledger.write_text(USED)
    refused = _import(ledger, ("2025-08-01", "12", "VTI"))
    reason = _reason(_error(refused), 1)
    commands = re.findall(r": bea --file books\.bean (add .*?)(?= Then |$)", reason)
    assert len(commands) == 2, reason
    record, assertion = (shlex.split(command) for command in commands)
    assert record[:2] == ["add", "transaction"]
    assert assertion == ["add", "balance", "--date", "2025-08-01", "-a", "Assets:Brokerage", "--amount", "12 VTI"]

    filled = [part.replace("{COST USD, YYYY-MM-DD}", "{90.00 USD, 2025-03-01}") for part in record]
    recorded = _bea(ledger, *filled)
    applied = _import(ledger, ("2025-08-01", "12", "VTI"))

    assert recorded.returncode == 0, recorded.stderr
    assert applied.returncode == 0, applied.stderr
    assert re.search(r"2025-08-01 balance Assets:Brokerage +12 VTI", ledger.read_text())
    assert _bea(ledger, "check").returncode == 0


def test_a_book_that_already_holds_the_shares_writes_the_row(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, USED)

    result = _import(ledger, ("2025-08-01", "10", "VTI"))

    assert result.returncode == 0, result.stderr
    assert re.search(r"2025-08-01 balance Assets:Brokerage +10 VTI", ledger.read_text())


def test_the_blocked_summary_names_lots_at_cost() -> None:
    from bea_engine.importing import _blocked_summary

    assert _blocked_summary(1, 0, 1) == f" {COSTED}"
    assert (
        _blocked_summary(2, 0, 2)
        == " 2 rows are blocked by pads that cannot fill lots held at cost; resolve them first."
    )
    assert _blocked_summary(3, 1, 1) == (
        " 3 rows are blocked by an unopened account or a currency mismatch, a pad that would silently fill the gap"
        " and a pad that cannot fill lots held at cost; resolve them first."
    )
