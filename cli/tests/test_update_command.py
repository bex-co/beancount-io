"""`bea update transaction`: preview/apply flow, JSON envelope, and exit codes."""

from __future__ import annotations

import json
from pathlib import Path

from typer.testing import CliRunner

from cli.main import app

runner = CliRunner()

LEDGER = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Checking
2026-01-01 open Expenses:Groceries
2026-01-01 open Expenses:Uncategorized

2026-01-02 ! "Mystery Shop"
  import-id: "abc123"
  Expenses:Uncategorized 9.99 USD
  Assets:Checking
"""


def _ledger(tmp_path: Path) -> Path:
    file = tmp_path / "main.bean"
    file.write_text(LEDGER)
    return file


def test_preview_prints_a_diff_and_writes_nothing(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    result = runner.invoke(
        app,
        ["--file", str(ledger), "update", "transaction", "--id", "abc123", "--account", "Expenses:Groceries"],
    )
    assert result.exit_code == 0, result.output
    assert "-  Expenses:Uncategorized 9.99 USD" in result.output
    assert "+  Expenses:Groceries  9.99 USD" in result.output
    assert "Preview only. Review the diff, then repeat with --apply to write." in result.output
    assert ledger.read_text() == LEDGER


def test_apply_rewrites_and_reports(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    result = runner.invoke(
        app,
        [
            "--file",
            str(ledger),
            "update",
            "transaction",
            "--id",
            "abc123",
            "--account",
            "Expenses:Groceries",
            "--flag",
            "*",
            "--apply",
        ],
    )
    assert result.exit_code == 0, result.output
    assert "Updated 1 transaction in " in result.output
    assert "Expenses:Groceries  9.99 USD" in ledger.read_text()
    assert '2026-01-02 * "Mystery Shop"' in ledger.read_text()
    check = runner.invoke(app, ["--file", str(ledger), "check"])
    assert check.exit_code == 0, check.output


def test_json_preview_returns_one_envelope(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    result = runner.invoke(
        app,
        ["--json", "--file", str(ledger), "update", "transaction", "--id", "abc123", "--flag", "*"],
    )
    assert result.exit_code == 0, result.output
    payload = json.loads(result.output)
    assert payload["data"]["written"] == 0
    assert payload["data"]["id"] == "abc123"
    assert payload["data"]["lineno"] == 6
    assert "-2026-01-02" in payload["data"]["diff"]
    assert payload["target"]["into"] == str(ledger)
    assert ledger.read_text() == LEDGER


def test_json_apply_reports_the_write(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    result = runner.invoke(
        app,
        ["--json", "--file", str(ledger), "update", "transaction", "--id", "abc123", "--flag", "*", "--apply"],
    )
    assert result.exit_code == 0, result.output
    assert json.loads(result.output)["data"]["written"] == 1


def test_unknown_id_exits_2(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    result = runner.invoke(
        app, ["--file", str(ledger), "update", "transaction", "--id", "nope", "--flag", "*", "--apply"]
    )
    assert result.exit_code == 2
    assert "No transaction with import-id, ref, or bank ID 'nope'" in result.output
    assert ledger.read_text() == LEDGER


def test_no_change_is_a_usage_error(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    result = runner.invoke(app, ["--file", str(ledger), "update", "transaction", "--id", "abc123"])
    assert result.exit_code == 2
    assert "Nothing to change" in result.output
    assert ledger.read_text() == LEDGER


def test_tag_and_narration_pass_through(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    result = runner.invoke(
        app,
        [
            "--file",
            str(ledger),
            "update",
            "transaction",
            "--id",
            "abc123",
            "--tag",
            "trip",
            "--tag",
            "food",
            "--narration",
            "Corner Deli",
            "--apply",
        ],
    )
    assert result.exit_code == 0, result.output
    assert '2026-01-02 ! "Corner Deli" #trip #food' in ledger.read_text()


def test_allow_errors_passes_through(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    with ledger.open("a") as handle:
        handle.write("\n2026-02-01 balance Assets:Checking 999.00 USD\n")
    refused = runner.invoke(
        app, ["--file", str(ledger), "update", "transaction", "--id", "abc123", "--flag", "*", "--apply"]
    )
    assert refused.exit_code == 1
    allowed = runner.invoke(
        app,
        ["--file", str(ledger), "update", "transaction", "--id", "abc123", "--flag", "*", "--apply", "--allow-errors"],
    )
    assert allowed.exit_code == 0, allowed.output
    assert '2026-01-02 * "Mystery Shop"' in ledger.read_text()


def test_repeated_id_is_refused(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    result = runner.invoke(
        app, ["--file", str(ledger), "update", "transaction", "--id", "abc123", "--id", "bbb", "--flag", "*"]
    )
    assert result.exit_code == 2
    assert ledger.read_text() == LEDGER


def test_json_unknown_id_is_a_json_error(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    result = runner.invoke(
        app, ["--json", "--file", str(ledger), "update", "transaction", "--id", "nope", "--flag", "*", "--apply"]
    )
    assert result.exit_code == 2
    payload = json.loads(result.output)
    assert payload["error"]["category"] == "usage"
    assert "nope" in payload["error"]["message"]
    assert ledger.read_text() == LEDGER


def test_noop_apply_succeeds_without_writing(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    result = runner.invoke(
        app, ["--file", str(ledger), "update", "transaction", "--id", "abc123", "--tag", "x", "--tag", "x", "--apply"]
    )
    assert result.exit_code == 0, result.output
    assert "#x" in ledger.read_text()
    again = runner.invoke(
        app, ["--file", str(ledger), "update", "transaction", "--id", "abc123", "--tag", "x", "--apply"]
    )
    assert again.exit_code == 0, again.output
    assert "already matches" in again.output


def test_noop_preview_says_already_matches(tmp_path: Path) -> None:
    # w1/246: a preview that changes nothing reports noop, as --apply does.
    ledger = _ledger(tmp_path)
    before = ledger.read_bytes()
    args = ["--file", str(ledger), "update", "transaction", "--id", "abc123", "--flag", "!"]
    text = runner.invoke(app, args)
    assert text.exit_code == 0, text.output
    assert "already matches" in text.output
    assert "Preview only" not in text.output
    shown = runner.invoke(app, ["--json", *args])
    assert shown.exit_code == 0, shown.output
    data = json.loads(shown.output)["data"]
    assert data["noop"] is True
    assert data["written"] == 0
    assert data["diff"] == ""
    assert ledger.read_bytes() == before


def test_repeating_an_applied_retarget_succeeds_without_writing(tmp_path: Path) -> None:
    # w1/244: once applied, the holding leg is gone; a repeat must be a no-op.
    ledger = _ledger(tmp_path)
    args = ["--file", str(ledger), "update", "transaction", "--id", "abc123"]
    change = ["--account", "Expenses:Groceries", "--flag", "*", "--apply"]
    first = runner.invoke(app, [*args, *change])
    assert first.exit_code == 0, first.output
    applied = ledger.read_bytes()
    assert b"Expenses:Groceries  9.99 USD" in applied
    again = runner.invoke(app, [*args, *change])
    assert again.exit_code == 0, again.output
    assert "already matches" in again.output
    assert ledger.read_bytes() == applied


def test_preview_refuses_an_edit_the_apply_would_refuse(tmp_path: Path) -> None:
    # The preview judged nothing, so it said "repeat with --apply" for an edit
    # the apply then refused; the batch preview already rejected it (w1/259).
    ledger = _ledger(tmp_path)
    result = runner.invoke(
        app,
        ["--file", str(ledger), "update", "transaction", "--id", "abc123", "--account", "Expenses:Nope"],
    )
    assert result.exit_code == 1, result.output
    assert "Invalid reference to unknown account 'Expenses:Nope'" in result.output
    assert "+  Expenses:Nope  9.99 USD" in result.output
    assert "repeat with --apply" not in result.output
    assert ledger.read_text() == LEDGER


def test_json_preview_refusal_carries_the_diff(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    result = runner.invoke(
        app,
        ["--json", "--file", str(ledger), "update", "transaction", "--id", "abc123", "--account", "Expenses:Nope"],
    )
    assert result.exit_code == 1, result.output
    error = json.loads(result.stderr)["error"]
    assert any("Invalid reference to unknown account 'Expenses:Nope'" in line for line in error["details"])
    assert error["result"]["written"] == 0
    assert "+  Expenses:Nope  9.99 USD" in error["result"]["diff"]
    assert ledger.read_text() == LEDGER
