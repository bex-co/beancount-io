"""`bea update transactions --from`: batch mapping, per-row results, partial writes."""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from bea_engine import protocol
from bea_engine.ledger import updating
from cli.main import app

runner = CliRunner()
CLI_ROOT = Path(__file__).parent.parent
SOURCE_ROOT = CLI_ROOT / "src"

LEDGER = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Checking
2026-01-01 open Expenses:Dining
2026-01-01 open Expenses:Groceries
2026-01-01 open Expenses:Uncategorized

2026-01-02 ! "Mystery Shop"
  import-id: "aaa"
  Expenses:Uncategorized 9.99 USD
  Assets:Checking

2026-01-03 ! "Corner Store"
  import-id: "bbb"
  Expenses:Uncategorized 5.00 USD
  Assets:Checking
"""

ROWS = [
    {"id": "aaa", "account": "Expenses:Groceries", "flag": "*"},
    {"id": "bbb", "account": "Expenses:Dining", "flag": "*"},
]


def _ledger(tmp_path: Path) -> Path:
    file = tmp_path / "main.bean"
    file.write_text(LEDGER)
    return file


def run_engine(*args: str, stdin: str | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "bea_engine", *args],
        input=stdin,
        capture_output=True,
        text=True,
        check=False,
        env={**os.environ, "PYTHONPATH": str(SOURCE_ROOT)},
    )


def batch(ledger: Path, rows: Any, *flags: str) -> subprocess.CompletedProcess[str]:
    return run_engine(
        "update", "--file", str(ledger), "--type", "transactions", "--request", json.dumps({"rows": rows}), *flags
    )


class TestEngineBatch:
    def test_preview_answers_per_row_results_and_writes_nothing(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        completed = batch(ledger, ROWS)
        assert completed.returncode == 0, completed.stdout
        data = json.loads(completed.stdout)["data"]
        assert data["written"] == 0
        assert data["ready"] == 2
        assert [row["status"] for row in data["rows"]] == ["ok", "ok"]
        assert data["rows"][0]["changes"] == [
            "account: Expenses:Uncategorized → Expenses:Groceries",
            "flag: ! → *",
        ]
        assert data["rows"][0]["lineno"] == 7
        assert "-  Expenses:Uncategorized 9.99 USD" in data["rows"][0]["diff"]
        assert "-  Expenses:Uncategorized 5.00 USD" in data["diff"]
        assert ledger.read_text() == LEDGER

    def test_apply_writes_every_valid_row(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        completed = batch(ledger, ROWS, "--apply")
        assert completed.returncode == 0, completed.stdout
        assert json.loads(completed.stdout)["data"]["written"] == 2
        assert "Expenses:Groceries      9.99 USD" in ledger.read_text()
        assert "Expenses:Dining         5.00 USD" in ledger.read_text()
        check = run_engine("check", "--file", str(ledger))
        assert check.returncode == 0

    def test_preview_with_a_reject_still_exits_0(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        completed = batch(ledger, [*ROWS, {"id": "nope", "flag": "*"}])
        assert completed.returncode == 0, completed.stdout
        data = json.loads(completed.stdout)["data"]
        assert [row["status"] for row in data["rows"]] == ["ok", "ok", "rejected"]
        assert data["rows"][2]["reason"] == (
            "Row 3: No transaction with import-id, ref, or bank ID 'nope' in this ledger."
        )
        assert ledger.read_text() == LEDGER

    def test_apply_with_a_reject_writes_the_valid_rows_and_exits_1(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        completed = batch(ledger, [{"id": "nope", "flag": "*"}, ROWS[0]], "--apply")
        assert completed.returncode == 1, completed.stdout
        error = json.loads(completed.stdout)["error"]
        assert error["category"] == "validation"
        assert error["message"] == "Updated 1 of 2 transactions; 1 row was rejected."
        assert error["details"] == ["Row 1: No transaction with import-id, ref, or bank ID 'nope' in this ledger."]
        assert error["result"]["written"] == 1
        assert error["result"]["written_rows"] == [1]
        assert error["result"]["rejected_rows"] == [0]
        assert [row["status"] for row in error["result"]["rows"]] == ["rejected", "ok"]
        assert "Expenses:Groceries      9.99 USD" in ledger.read_text()

    def test_noop_plus_reject_message(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        completed = batch(ledger, [{"id": "bbb", "flag": "!"}, {"id": "nope", "flag": "*"}], "--apply")
        assert completed.returncode == 1, completed.stdout
        error = json.loads(completed.stdout)["error"]
        assert error["message"] == "Updated 0 of 2 transactions; 1 row was rejected. 1 was already up to date."
        assert error["result"]["unchanged_rows"] == [0]
        assert ledger.read_text() == LEDGER

    def test_schema_reject_appends_an_example(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        completed = batch(ledger, [{"id": "aaa"}], "--apply")
        assert completed.returncode == 1, completed.stdout
        details = json.loads(completed.stdout)["error"]["details"]
        assert details[0] == "Row 1: Nothing to change: pass 'account', 'flag', 'tags', or 'narration' alongside 'id'."
        assert any(line.startswith("Example row:") for line in details)
        assert ledger.read_text() == LEDGER

    def test_in_loop_revalidation_rejects_late(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        from bea_engine.ledger import checks

        root = tmp_path / "main.bean"
        root.write_text(
            'option "operating_currency" "USD"\ninclude "a.bean"\ninclude "b.bean"\n'
            "2026-02-01 balance Assets:Nowhere 0 USD\n"
        )
        first = tmp_path / "a.bean"
        first.write_text(
            "2026-01-01 open Assets:Checking\n"
            "2026-01-01 open Expenses:Groceries\n"
            "2026-01-01 open Expenses:Uncategorized\n"
            '\n2026-01-02 ! "Shop"\n'
            '  import-id: "aaa"\n'
            "  Expenses:Uncategorized 9.99 USD\n"
            "  Assets:Checking\n"
        )
        second = tmp_path / "b.bean"
        second.write_text(
            "2026-01-01 open Expenses:Dining\n"
            '\n2026-01-03 ! "Store"\n'
            '  import-id: "bbb"\n'
            "  Expenses:Uncategorized 5.00 USD\n"
            "  Assets:Checking\n"
        )
        real_validate = checks.validate_candidate
        calls = 0

        def fail_fourth(candidate: Path, target: Path, **kwargs: Any) -> list[str]:
            # An error the ledger already had is judged again against the ledger each write finds. So: one
            # judgment per file, the second beside the first (2), then the write loop: its second file is the 4th.
            nonlocal calls
            calls += 1
            if calls == 4:
                raise protocol.LedgerError("the second file no longer validates")
            return real_validate(candidate, target, **kwargs)

        monkeypatch.setattr(checks, "validate_candidate", fail_fourth)
        with pytest.raises(protocol.LedgerError, match="Updated 1 of 2 transactions"):
            updating.answer(root, "transactions", {"rows": ROWS}, apply=True, allow_errors=True)
        assert "Expenses:Groceries  9.99 USD" in first.read_text()
        assert "Expenses:Uncategorized 5.00 USD" in second.read_text()

    def test_in_loop_conflict_reports_written_rows(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        from bea_engine.ledger import write as ledger_write

        ledger = _ledger(tmp_path)

        def fail_once(target: Path, candidate: Path, original: bytes, original_stat: Any) -> None:
            raise protocol.ConflictError("The ledger changed during the operation.")

        monkeypatch.setattr(ledger_write, "replace_checked", fail_once)
        with pytest.raises(protocol.ConflictError, match="changed during the operation") as caught:
            updating.answer(ledger, "transactions", {"rows": ROWS}, apply=True)
        assert caught.value.result == {"written": 0, "written_rows": [], "rejected_rows": []}
        assert ledger.read_text() == LEDGER

    def test_a_row_repeated_for_one_entry_is_rejected(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        completed = batch(ledger, [ROWS[0], ROWS[0]], "--apply")
        assert completed.returncode == 1, completed.stdout
        error = json.loads(completed.stdout)["error"]
        assert error["details"][0].startswith(
            f"Row 2 repeats row 1 for the entry at {ledger}:7; leave it out, or correct its id."
        )
        assert "Expenses:Groceries      9.99 USD" in ledger.read_text()

    def test_validation_failure_names_its_row(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        completed = batch(ledger, [ROWS[0], {"id": "bbb", "account": "Expenses:Nope"}], "--apply")
        assert completed.returncode == 1, completed.stdout
        error = json.loads(completed.stdout)["error"]
        assert error["message"] == "Updated 1 of 2 transactions; 1 row was rejected."
        assert error["details"][0].startswith("Row 2:")
        assert any("Expenses:Nope" in detail for detail in error["details"])
        assert "Expenses:Groceries      9.99 USD" in ledger.read_text()
        assert "Expenses:Uncategorized 5.00 USD" in ledger.read_text()

    def test_rows_span_files(self, tmp_path: Path) -> None:
        root = tmp_path / "main.bean"
        root.write_text('option "operating_currency" "USD"\ninclude "a.bean"\ninclude "b.bean"\n')
        first = tmp_path / "a.bean"
        first.write_text(
            "2026-01-01 open Assets:Checking\n"
            "2026-01-01 open Expenses:Groceries\n"
            "2026-01-01 open Expenses:Uncategorized\n"
            '\n2026-01-02 ! "Shop"\n'
            '  import-id: "aaa"\n'
            "  Expenses:Uncategorized 9.99 USD\n"
            "  Assets:Checking\n"
        )
        second = tmp_path / "b.bean"
        second.write_text(
            "2026-01-01 open Expenses:Dining\n"
            '\n2026-01-03 ! "Store"\n'
            '  import-id: "bbb"\n'
            "  Expenses:Uncategorized 5.00 USD\n"
            "  Assets:Checking\n"
        )
        completed = batch(root, ROWS, "--apply")
        assert completed.returncode == 0, completed.stdout
        assert json.loads(completed.stdout)["data"]["written"] == 2
        assert "Expenses:Groceries  9.99 USD" in first.read_text()
        assert "Expenses:Dining  5.00 USD" in second.read_text()
        assert root.read_text() == 'option "operating_currency" "USD"\ninclude "a.bean"\ninclude "b.bean"\n'

    def test_unchanged_rows_are_not_rejected(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        completed = batch(ledger, [ROWS[0], {"id": "bbb", "flag": "!"}], "--apply")
        assert completed.returncode == 0, completed.stdout
        data = json.loads(completed.stdout)["data"]
        assert data["written"] == 1
        assert [row["status"] for row in data["rows"]] == ["ok", "unchanged"]

    def test_rerunning_an_applied_mapping_reports_its_rows_unchanged(self, tmp_path: Path) -> None:
        # w1/244: the recovery from a partial apply is to fix the rejected
        # rows and rerun the same mapping; rows it already applied have no
        # holding leg left, and must resolve to no-ops instead of rejects.
        ledger = _ledger(tmp_path)
        typo = [ROWS[0], {**ROWS[1], "account": "Expenses:Dinning"}]
        first = batch(ledger, typo, "--apply")
        assert first.returncode == 1, first.stdout
        assert json.loads(first.stdout)["error"]["result"]["written_rows"] == [0]
        completed = batch(ledger, ROWS, "--apply")
        assert completed.returncode == 0, completed.stdout
        data = json.loads(completed.stdout)["data"]
        assert [row["status"] for row in data["rows"]] == ["unchanged", "ok"]
        assert data["written"] == 1
        applied = ledger.read_bytes()
        again = batch(ledger, ROWS, "--apply")
        assert again.returncode == 0, again.stdout
        assert [row["status"] for row in json.loads(again.stdout)["data"]["rows"]] == ["unchanged", "unchanged"]
        assert ledger.read_bytes() == applied

    def test_empty_and_misshapen_batches_are_usage_errors(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        for rows in ([], {"id": "aaa"}):
            completed = batch(ledger, rows, "--apply")
            assert completed.returncode == 2, completed.stdout
            assert json.loads(completed.stdout)["error"]["category"] == "usage"
        assert ledger.read_text() == LEDGER

    def test_rows_failing_together_write_the_first_and_refuse_the_second(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # w1/388: both rows were refused, so a pair that conflicts wrote neither.
        ledger = _ledger(tmp_path)
        real_validate = updating._validate_text

        def failing_together(target: Path, snapshot: Any, new_text: str, **kwargs: Any) -> list[str]:
            if "Groceries      9.99" in new_text and "Dining         5.00" in new_text:
                raise protocol.LedgerError("the pair never loads together")
            return real_validate(target, snapshot, new_text, **kwargs)

        monkeypatch.setattr(updating, "_validate_text", failing_together)
        with pytest.raises(protocol.LedgerError, match="Updated 1 of 2 transactions") as caught:
            updating.answer(ledger, "transactions", {"rows": ROWS}, apply=True)
        assert caught.value.result is not None
        assert (caught.value.result["written_rows"], caught.value.result["rejected_rows"]) == ([0], [1])
        assert "Expenses:Groceries      9.99 USD" in ledger.read_text()
        assert "Expenses:Uncategorized 5.00 USD" in ledger.read_text()

    def test_a_ledger_rejected_row_says_why_on_preview_and_apply(self, tmp_path: Path) -> None:
        # w1/258: the row carried only "would leave the ledger invalid; nothing
        # was written", so the review queue could not be fixed from the preview.
        ledger = _ledger(tmp_path)
        rows = [{"id": "bbb", "account": "Expenses:Nope", "flag": "*"}]
        cause = "Invalid reference to unknown account 'Expenses:Nope'"
        preview = batch(ledger, rows)
        assert preview.returncode == 0, preview.stdout
        applied = batch(ledger, rows, "--apply")
        assert applied.returncode == 1, applied.stdout
        error = json.loads(applied.stdout)["error"]
        for row in (json.loads(preview.stdout)["data"]["rows"][0], error["result"]["rows"][0]):
            assert row["status"] == "rejected"
            assert row["reason"] == "Row 1: The change would leave the ledger invalid."
            assert len(row["details"]) == 1
            assert cause in row["details"][0]
            assert row["details"][0].startswith(f"{ledger}:")
        assert not any("nothing was written" in line.lower() for line in error["details"])
        assert ledger.read_text() == LEDGER

    def test_rows_failing_together_carry_the_combined_errors(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        ledger = _ledger(tmp_path)
        real_validate = updating._validate_text

        def failing_together(target: Path, snapshot: Any, new_text: str, **kwargs: Any) -> list[str]:
            if "Groceries      9.99" in new_text and "Dining         5.00" in new_text:
                raise protocol.LedgerError(
                    "The change would leave the ledger invalid; nothing was written.",
                    details=[f"{target}:7: the pair never loads together"],
                )
            return real_validate(target, snapshot, new_text, **kwargs)

        monkeypatch.setattr(updating, "_validate_text", failing_together)
        data = updating.answer(ledger, "transactions", {"rows": ROWS}, apply=False)
        assert [row["status"] for row in data["rows"]] == ["ok", "rejected"]
        assert data["rows"][1]["reason"] == (
            "Row 2: valid alone, but fails together with row 1, which is kept: "
            "The change would leave the ledger invalid."
        )
        assert data["rows"][1]["details"] == [f"{ledger}:7: the pair never loads together"]

    @pytest.mark.parametrize(
        ("message", "expected"),
        [
            (
                "No transaction with import-id, ref, or bank ID 'x' in this ledger. Nothing was written.",
                "No transaction with import-id, ref, or bank ID 'x' in this ledger.",
            ),
            (
                "The change would leave the ledger invalid; nothing was written.",
                "The change would leave the ledger invalid.",
            ),
            (
                "The ledger already has 2 error(s); nothing was written. Pass --allow-errors to write anyway.",
                "The ledger already has 2 error(s). Pass --allow-errors to write anyway.",
            ),
        ],
    )
    def test_batch_reasons_never_claim_nothing_was_written(self, message: str, expected: str) -> None:
        assert updating._row_reason(0, protocol.LedgerError(message)) == f"Row 1: {expected}"


class TestBatchCommand:
    def test_json_preview_renders_table_and_diff(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        mapping = tmp_path / "map.json"
        mapping.write_text(json.dumps(ROWS))
        result = runner.invoke(app, ["--file", str(ledger), "update", "transactions", "--from", str(mapping)])
        assert result.exit_code == 0, result.output
        assert "ROW" in result.output and "STATUS" in result.output
        assert "Expenses:Uncategorized → Expenses:Groceries" in result.output
        assert "-  Expenses:Uncategorized 9.99 USD" in result.output
        assert "Preview only. Review the diff, then repeat with --apply to write." in result.output
        assert ledger.read_text() == LEDGER

    def test_json_apply_reports(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        mapping = tmp_path / "map.json"
        mapping.write_text(json.dumps(ROWS))
        result = runner.invoke(
            app, ["--file", str(ledger), "update", "transactions", "--from", str(mapping), "--apply"]
        )
        assert result.exit_code == 0, result.output
        assert f"Updated 2 of 2 transactions in {ledger}." in result.output
        assert "Expenses:Groceries      9.99 USD" in ledger.read_text()

    def test_csv_apply_is_partial_and_exits_1(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        mapping = tmp_path / "map.csv"
        mapping.write_text("id,account,flag\naaa,Expenses:Groceries,*\nnope,,*\nbbb,Expenses:Dining,*\n")
        result = runner.invoke(
            app, ["--file", str(ledger), "update", "transactions", "--from", str(mapping), "--apply"]
        )
        assert result.exit_code == 1, result.output
        assert "Updated 2 of 3 transactions; 1 row was rejected." in result.output
        assert "Row 2: No transaction with import-id, ref, or bank ID 'nope' in this ledger." in result.output
        assert "Expenses:Groceries      9.99 USD" in ledger.read_text()
        assert "Expenses:Dining         5.00 USD" in ledger.read_text()

    def test_csv_preview_flags_rejects(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        mapping = tmp_path / "map.csv"
        mapping.write_text("id,account,flag\nnope,Expenses:Dining,*\n")
        result = runner.invoke(app, ["--file", str(ledger), "update", "transactions", "--from", str(mapping)])
        assert result.exit_code == 0, result.output
        assert "rejected" in result.output
        assert "Preview only. Fix the 1 rejected row, then preview again." in result.output
        assert ledger.read_text() == LEDGER

    def test_csv_preview_names_what_rejected_a_row(self, tmp_path: Path) -> None:
        # w1/258: the preview named the row but not the ledger error behind it.
        ledger = _ledger(tmp_path)
        mapping = tmp_path / "map.csv"
        mapping.write_text("id,account,flag\nbbb,Expenses:Nope,*\n")
        result = runner.invoke(app, ["--file", str(ledger), "update", "transactions", "--from", str(mapping)])
        assert result.exit_code == 0, result.output
        assert "Row 1: The change would leave the ledger invalid.\n" in result.output
        assert "Invalid reference to unknown account 'Expenses:Nope'" in result.output
        assert "nothing was written" not in result.output.lower()
        assert ledger.read_text() == LEDGER

    def test_stdin_reads_json_and_csv(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        as_json = runner.invoke(
            app, ["--file", str(ledger), "update", "transactions", "--from", "-", "--apply"], input=json.dumps(ROWS)
        )
        assert as_json.exit_code == 0, as_json.output
        assert "Expenses:Groceries      9.99 USD" in ledger.read_text()
        ledger.write_text(LEDGER)
        as_csv = runner.invoke(
            app,
            ["--file", str(ledger), "update", "transactions", "--from", "-", "--apply"],
            input="id,account,flag\naaa,Expenses:Groceries,*\n",
        )
        assert as_csv.exit_code == 0, as_csv.output
        assert "Expenses:Groceries      9.99 USD" in ledger.read_text()

    def test_json_envelope_carries_per_row_results(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        mapping = tmp_path / "map.json"
        mapping.write_text(json.dumps([*ROWS, {"id": "nope", "flag": "*"}]))
        result = runner.invoke(app, ["--json", "--file", str(ledger), "update", "transactions", "--from", str(mapping)])
        assert result.exit_code == 0, result.output
        payload = json.loads(result.output)
        assert [row["status"] for row in payload["data"]["rows"]] == ["ok", "ok", "rejected"]
        assert payload["target"]["file"] == str(ledger)

    def test_bad_mappings_are_usage_errors(self, tmp_path: Path) -> None:
        ledger = _ledger(tmp_path)
        cases = {
            "empty.json": "",
            "object.json": '{"id": "aaa"}',
            "broken.json": "[{",
            "headers.csv": "account,flag\naaa,*\n",
            "columns.csv": "id,narration\naaa,x\n",
            "ragged.csv": "id,account\naaa,Expenses:Dining,extra\n",
        }
        for name, body in cases.items():
            mapping = tmp_path / name
            mapping.write_text(body)
            result = runner.invoke(app, ["--file", str(ledger), "update", "transactions", "--from", str(mapping)])
            assert result.exit_code == 2, (name, result.output)
        missing = runner.invoke(
            app, ["--file", str(ledger), "update", "transactions", "--from", str(tmp_path / "nx.json")]
        )
        assert missing.exit_code == 2
        assert "No mappings file" in missing.output
        assert ledger.read_text() == LEDGER
