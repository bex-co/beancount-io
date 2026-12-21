"""`bea update` on an entry with no postings says it has none to retarget (w1/642).

Beancount accepts a transaction with no postings, which people keep as a
dated reminder, and `bea update transaction` finds and edits its header.
`--account` answered that it "posts to , so Expenses:Food alone does not say
which leg to retarget; name it as OLD=NEW", and the OLD=NEW form then found
no OLD in an entry that "posts to ."; a batch row was rejected the same way.
The tests drive the real `bea` command.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest

from tests.report_helpers import bea

LEDGER = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Checking
2026-01-01 open Expenses:Food
2026-01-02 * "Landlord" "Lease renewal reminder"
  ref: "R1"
"""
HEADER = 4
FORMS = ["Expenses:Food", "Expenses:Uncategorized=Expenses:Food"]


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    file = tmp_path / "main.bean"
    file.write_text(LEDGER)
    return file


def _bea(tmp_path: Path, *args: str, json_output: bool = False) -> subprocess.CompletedProcess[str]:
    flags = ["--json"] if json_output else []
    return bea([*flags, "--no-input", "--offline", "--file", "main.bean", *args], tmp_path)


def _reason(ledger: Path) -> str:
    return (
        f"The entry at {ledger}:{HEADER} has no postings, so an account change has no leg to retarget. "
        "Add its postings by editing the file; its flag, tags and narration can still be updated."
    )


def _assert_no_empty_advice(text: str) -> None:
    for stale in ("posts to ,", "posts to .", "OLD=NEW"):
        assert stale not in text


@pytest.mark.parametrize("account", FORMS)
def test_either_account_form_says_the_entry_has_no_postings(tmp_path: Path, ledger: Path, account: str) -> None:
    completed = _bea(tmp_path, "update", "transaction", "--id", "R1", "--account", account)

    assert completed.returncode == 2, completed.stdout
    assert f"Error: {_reason(ledger)} Nothing was written." in completed.stderr
    _assert_no_empty_advice(completed.stderr)
    assert ledger.read_text() == LEDGER


@pytest.mark.parametrize("account", FORMS)
def test_the_json_refusal_says_the_same(tmp_path: Path, ledger: Path, account: str) -> None:
    completed = _bea(tmp_path, "update", "transaction", "--id", "R1", "--account", account, json_output=True)

    assert completed.returncode == 2, completed.stdout
    error = json.loads(completed.stderr)["error"]
    assert error["message"] == f"{_reason(ledger)} Nothing was written."
    assert ledger.read_text() == LEDGER


def test_a_batch_row_is_rejected_for_the_same_reason(tmp_path: Path, ledger: Path) -> None:
    (tmp_path / "map.csv").write_text("id,account\nR1,Expenses:Food\n")

    completed = _bea(tmp_path, "update", "transactions", "--from", "map.csv")
    assert completed.returncode == 0, completed.stderr
    assert f"Row 1: {_reason(ledger)}\n" in completed.stdout
    _assert_no_empty_advice(completed.stdout)

    completed = _bea(tmp_path, "update", "transactions", "--from", "map.csv", json_output=True)
    assert completed.returncode == 0, completed.stderr
    [row] = json.loads(completed.stdout)["data"]["rows"]
    assert row["status"] == "rejected"
    assert row["reason"] == f"Row 1: {_reason(ledger)}"
    assert ledger.read_text() == LEDGER


def test_its_header_still_updates(tmp_path: Path, ledger: Path) -> None:
    completed = _bea(tmp_path, "update", "transaction", "--id", "R1", "--narration", "Lease renewed", "--apply")

    assert completed.returncode == 0, completed.stderr
    assert ledger.read_text() == LEDGER.replace("Lease renewal reminder", "Lease renewed")


def test_an_entry_with_postings_still_lists_them(tmp_path: Path, ledger: Path) -> None:
    ledger.write_text(
        LEDGER.replace("2026-01-02", "2026-01-01 open Expenses:Dining\n2026-01-02")
        + "  Expenses:Dining  5.00 USD\n  Assets:Checking\n"
    )

    completed = _bea(tmp_path, "update", "transaction", "--id", "R1", "--account", "Expenses:Food")

    assert completed.returncode == 2, completed.stdout
    assert (
        f"Error: The entry at {ledger}:{HEADER + 1} posts to Expenses:Dining, Assets:Checking, so Expenses:Food "
        "alone does not say which leg to retarget; name it as OLD=NEW. Nothing was written."
    ) in completed.stderr
