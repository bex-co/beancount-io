"""`bea update --allow-errors` refuses an error the rewrite puts on the entry it edits (w1/446).

`--allow-errors` excuses an after-error that is the same kind of error on the
same directive as one the ledger already had, since an append never alters an
existing line (w5/150). An update does alter the directive it rewrites, so
moving a leg off a closed account onto a typo traded one invalid reference for
another on the same line, and the typo was written with exit 0 as the old
error, while the same typo on an entry with no error was refused.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from click.testing import Result
from typer.testing import CliRunner

from cli.main import app

runner = CliRunner()

LEDGER = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD
2026-01-01 open Expenses:Dining USD
2026-01-01 open Expenses:Groceries USD
2025-01-01 open Expenses:OldFood USD
2025-12-31 close Expenses:OldFood

2026-01-02 * "Market" "weekly shop"
  import-id: "t1"
  Expenses:OldFood   42.00 USD
  Assets:Bank

2026-01-03 * "Market" "second shop"
  import-id: "t2"
  Expenses:Dining   10.00 USD
  Assets:Bank
"""

# An entry that fails on a USD-only account's EUR leg.
CURRENCY_LEDGER = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Bank
2026-01-01 open Expenses:Food USD
2025-01-01 open Expenses:OldFood
2025-12-31 close Expenses:OldFood

2026-01-02 * "Market" "euro shop"
  import-id: "t1"
  Expenses:Food   10.00 EUR
  Assets:Bank
"""

# A sale that fails for want of lots, and a purchase booked to another account.
SALE_LEDGER = """\
option "operating_currency" "USD"
2024-01-01 open Assets:Cash USD
2024-01-01 open Assets:Broker "FIFO"
2024-01-01 open Assets:Other "FIFO"
2024-01-01 open Income:Gains

2024-02-01 * "buy"
  import-id: "buy"
  Assets:Other  10 ACME {100 USD}
  Assets:Cash

2024-03-01 * "sell"
  Assets:Broker  -30 ACME {} @ 150 USD
  Assets:Cash  4500 USD
  Income:Gains
"""

INTRODUCED = "The change would introduce 1 new ledger error(s); nothing was written."
TYPO = "Invalid reference to unknown account 'Expenses:Grocries'"


def _ledger(tmp_path: Path, text: str = LEDGER) -> Path:
    file = tmp_path / "main.bean"
    file.write_text(text)
    return file


def _invoke(ledger: Path, *args: str, json_output: bool = False, stdin: str | None = None) -> Result:
    flags = ["--json"] if json_output else []
    return runner.invoke(app, [*flags, "--file", str(ledger), *args], input=stdin)


def _update(ledger: Path, entry: str, account: str, *, json_output: bool = False) -> Result:
    return _invoke(
        ledger,
        "update",
        "transaction",
        "--id",
        entry,
        "--account",
        account,
        "--allow-errors",
        "--apply",
        json_output=json_output,
    )


class TestTheFailingEntryTakesNoNewError:
    def test_a_typo_on_the_failing_entry_is_refused_as_on_a_clean_one(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        before = ledger.read_bytes()

        for entry, account, line in [
            ("t2", "Expenses:Dining=Expenses:Grocries", 13),
            ("t1", "Expenses:OldFood=Expenses:Grocries", 8),
        ]:
            result = _update(ledger, entry, account)

            assert result.exit_code == 1, result.output
            lines = result.stderr.splitlines()
            assert lines[0] == f"Error: {INTRODUCED}"
            assert lines[1].startswith(f"  {ledger}:{line}: {TYPO} Did you mean Expenses:Groceries")
            assert ledger.read_bytes() == before

    def test_json_refuses_it_too(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        before = ledger.read_bytes()

        result = _update(ledger, "t1", "Expenses:OldFood=Expenses:Grocries", json_output=True)

        assert result.exit_code == 1, result.output
        error = json.loads(result.stderr)["error"]
        assert error["message"] == INTRODUCED
        assert error["category"] == "validation"
        assert len(error["details"]) == 1
        assert error["details"][0].startswith(f"{ledger}:8: {TYPO} Did you mean Expenses:Groceries")
        assert ledger.read_bytes() == before

    def test_a_batch_rejects_the_row_and_writes_the_rest(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        rows = json.dumps(
            [
                {"id": "t1", "account": "Expenses:OldFood=Expenses:Grocries"},
                {"id": "t2", "account": "Expenses:Dining=Expenses:Groceries"},
            ]
        )

        result = _invoke(
            ledger,
            "update",
            "transactions",
            "--from",
            "-",
            "--allow-errors",
            "--apply",
            json_output=True,
            stdin=rows,
        )

        assert result.exit_code == 1, result.output
        error = json.loads(result.stderr)["error"]
        assert error["message"] == "Updated 1 of 2 transactions; 1 row was rejected."
        assert error["result"]["rejected_rows"] == [0]
        assert error["result"]["written_rows"] == [1]
        assert TYPO in error["result"]["rows"][0]["details"][0]
        assert ledger.read_text() == LEDGER.replace("Expenses:Dining   10.00", "Expenses:Groceries  10.00")

    def test_a_lone_batch_row_writes_nothing(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        before = ledger.read_bytes()
        rows = json.dumps([{"id": "t1", "account": "Expenses:OldFood=Expenses:Grocries"}])

        result = _invoke(ledger, "update", "transactions", "--from", "-", "--allow-errors", "--apply", stdin=rows)

        assert result.exit_code == 1, result.output
        assert TYPO in result.stderr
        assert ledger.read_bytes() == before

    @pytest.mark.parametrize(
        ("account", "error"),
        [
            ("Expenses:Food=Expenses:Nope", "Invalid reference to unknown account 'Expenses:Nope'"),
            ("Expenses:Food=Expenses:OldFood", "Invalid reference to inactive account 'Expenses:OldFood'"),
        ],
        ids=["unknown", "closed"],
    )
    def test_a_currency_failure_retargeted_to_a_bad_account_is_refused(
        self, tmp_path: Path, account: str, error: str
    ) -> None:
        ledger = _ledger(tmp_path, CURRENCY_LEDGER)
        before = ledger.read_bytes()

        result = _update(ledger, "t1", account)

        assert result.exit_code == 1, result.output
        lines = result.stderr.splitlines()
        assert lines[0] == f"Error: {INTRODUCED}"
        assert lines[1].startswith(f"  {ledger}:7: {error}")
        assert ledger.read_bytes() == before


class TestWhatAllowErrorsStillWrites:
    def test_the_update_that_fixes_the_entry(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)

        result = _update(ledger, "t1", "Expenses:OldFood=Expenses:Groceries")

        assert result.exit_code == 0, result.output
        assert "Expenses:Groceries  42.00 USD" in ledger.read_text()
        assert _invoke(ledger, "check").exit_code == 0

    @pytest.mark.parametrize(
        ("entry", "account"),
        [("t2", "Expenses:Dining=Expenses:Groceries"), ("t1", "Assets:Bank=Expenses:Dining")],
        ids=["another-entry", "another-leg"],
    )
    def test_an_update_that_leaves_the_error_word_for_word(self, tmp_path: Path, entry: str, account: str) -> None:
        ledger = _ledger(tmp_path)
        before = ledger.read_bytes()

        result = _update(ledger, entry, account)

        assert result.exit_code == 0, result.output
        assert ledger.read_bytes() != before
        check = _invoke(ledger, "check")
        assert check.exit_code == 1
        assert "Invalid reference to inactive account 'Expenses:OldFood'" in check.output

    def test_an_update_elsewhere_that_only_rewords_the_error(self, tmp_path: Path) -> None:
        # The purchase moves onto the broker account, so the failing sale
        # finds a lot too few instead of none: another message, the same
        # booking failure, on a sale the update left untouched (w5/150).
        ledger = _ledger(tmp_path, SALE_LEDGER)
        assert f"{ledger}:13: Too many missing numbers" in _invoke(ledger, "check").output

        result = _invoke(
            ledger,
            "update",
            "transaction",
            "--id",
            "buy",
            "--account",
            "Assets:Other=Assets:Broker",
            "--allow-errors",
            "--apply",
        )

        assert result.exit_code == 0, result.output
        assert ledger.read_text() == SALE_LEDGER.replace("Assets:Other  10", "Assets:Broker    10")
        assert f"{ledger}:12: Not enough lots to reduce" in _invoke(ledger, "check").output
