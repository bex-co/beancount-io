"""An update's `--into` or `file:line` id typed with `\\` is told its `/` spelling, as `add --into` is (w1/594).

w1/591 taught `add` and `import` that a `\\` typed in `--into` is a folder
separator only on Windows. `bea update transaction` and `update transactions`
take the same `--into` and a `file:line` id, and neither got the rule. On
macOS and Linux `--into '2026\\jan.bean'` was told the entry in `2026/jan.bean`
"does not match" it, two paths apart only in the separator, and
`--id '2026\\jan.bean:2'` was "not a file", quoted back through `repr` as
`'2026\\\\jan.bean'`. Nothing was written, and nothing said how to go on.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from bea_engine import include_glob
from bea_engine.ledger import updating
from tests.report_helpers import bea

SEPARATOR = '"\\" is a folder separator only on Windows'
ROOT = """\
option "operating_currency" "USD"
2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Uncategorized USD
2026-01-01 open Expenses:Dining USD
include "2026/*.bean"
"""
LEAF = """\
2026-01-05 ! "ACME MARKET" "Card purchase"
  import-id: "imp-001"
  Expenses:Uncategorized   42.10 USD
  Assets:Checking
"""
FLAGGED = '+2026-01-05 * "ACME MARKET" "Card purchase"'


@pytest.fixture
def leaf(tmp_path: Path) -> Path:
    (tmp_path / "books" / "2026").mkdir(parents=True)
    (tmp_path / "books" / "main.bean").write_text(ROOT)
    file = tmp_path / "books" / "2026" / "jan.bean"
    file.write_text(LEAF)
    return file


def _update(tmp_path: Path, *args: str, json_output: bool = False) -> tuple[int, str, str]:
    flags = ["--json"] if json_output else []
    completed = bea([*flags, "--no-input", "--offline", "--file", "books/main.bean", "update", *args], tmp_path)
    return completed.returncode, completed.stdout, completed.stderr


def _batch(tmp_path: Path, row: str, *args: str) -> list[dict[str, object]]:
    (tmp_path / "map.csv").write_text(f"id,flag\n{row},*\n")
    code, out, err = _update(tmp_path, "transactions", "--from", "map.csv", *args, json_output=True)
    assert code == 0, err
    rows: list[dict[str, object]] = json.loads(out)["data"]["rows"]
    return rows


def _no_file(tmp_path: Path, leaf: Path, typed: str) -> str:
    """The refusal's clause for a `file:line` id whose file is in neither place it is looked for."""
    return f"'{typed}' is not a file under {tmp_path.resolve()} or {leaf.parent.parent.resolve()}"


def test_into_with_a_backslash_is_told_the_slashed_spelling_of_the_entry_file(tmp_path: Path, leaf: Path) -> None:
    before = leaf.read_bytes()
    into = f"--into {leaf.parent.parent}/2026\\jan.bean is not {leaf}, the transaction's file: {SEPARATOR}."

    code, _, err = _update(tmp_path, "transaction", "--id", "imp-001", "--flag", "*", "--into", "2026\\jan.bean")
    rows = _batch(tmp_path, "imp-001", "--into", "2026\\jan.bean")
    control, out, control_err = _update(
        tmp_path, "transaction", "--id", "imp-001", "--flag", "*", "--into", "2026/jan.bean"
    )

    assert code == 2
    assert err.splitlines() == [f"Error: {into} Pass --into 2026/jan.bean, which names it. Nothing was written."]
    assert [(row["status"], row["reason"]) for row in rows] == [
        ("rejected", f"Row 1: {into} Pass --into 2026/jan.bean, which names it.")
    ]
    assert control == 0, control_err
    assert FLAGGED in out
    assert leaf.read_bytes() == before


@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
def test_a_location_id_with_a_backslash_is_told_the_slashed_id(tmp_path: Path, leaf: Path, json_output: bool) -> None:
    before = leaf.read_bytes()
    expected = (
        "No transaction with import-id, ref, or bank ID '2026\\jan.bean:2' in this ledger, and "
        f"{_no_file(tmp_path, leaf, '2026\\jan.bean')}: {SEPARATOR}. Use '2026/jan.bean:2' as the id."
    )

    code, out, err = _update(
        tmp_path, "transaction", "--id", "2026\\jan.bean:2", "--flag", "*", json_output=json_output
    )
    control, control_out, control_err = _update(tmp_path, "transaction", "--id", "2026/jan.bean:2", "--flag", "*")

    assert code == 2
    message = json.loads(err)["error"]["message"] if json_output else err.removeprefix("Error: ").rstrip("\n")
    assert message == f"{expected} Nothing was written."
    assert control == 0, control_err
    assert FLAGGED in control_out
    assert leaf.read_bytes() == before


def test_a_batch_row_whose_location_has_a_backslash_is_told_the_slashed_id(tmp_path: Path, leaf: Path) -> None:
    before = leaf.read_bytes()

    rejected = _batch(tmp_path, "2026\\jan.bean:2")
    slashed = _batch(tmp_path, "2026/jan.bean:2")

    assert [(row["status"], row["reason"]) for row in rejected] == [
        (
            "rejected",
            "Row 1: No transaction with import-id, ref, or bank ID '2026\\jan.bean:2' in this ledger, and "
            f"{_no_file(tmp_path, leaf, '2026\\jan.bean')}: {SEPARATOR}. Use '2026/jan.bean:2' as the id.",
        )
    ]
    assert [row["status"] for row in slashed] == ["ok"]
    assert leaf.read_bytes() == before


def test_a_backslash_whose_slashed_spelling_is_not_the_entry_file_keeps_the_plain_refusal(
    tmp_path: Path, leaf: Path
) -> None:
    (leaf.parent / "feb.bean").write_text("")
    books = leaf.parent.parent

    into, _, into_err = _update(tmp_path, "transaction", "--id", "imp-001", "--flag", "*", "--into", "2026\\feb.bean")
    missing, _, missing_err = _update(tmp_path, "transaction", "--id", "2026\\mar.bean:2", "--flag", "*")

    assert into == 2
    assert into_err.splitlines() == [
        f"Error: Transaction in {leaf} does not match --into {books}/2026\\feb.bean. Select the entry's existing "
        "file; updates never move entries. Nothing was written."
    ]
    assert missing == 2
    assert missing_err.splitlines() == [
        "Error: No transaction with import-id, ref, or bank ID '2026\\mar.bean:2' in this ledger, and "
        f"{_no_file(tmp_path, leaf, '2026\\mar.bean')}. Nothing was written."
    ]


def test_on_windows_a_backslash_is_a_folder_and_gets_no_hint(leaf: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    root = leaf.parent.parent / "main.bean"
    typed = Path("2026\\jan.bean")
    monkeypatch.setattr(include_glob.os, "sep", "\\")

    refusal = updating._no_file_named("2026\\jan.bean:2", root)
    with pytest.raises(updating.protocol.UsageError) as into:
        updating._require_into(leaf, updating._Into(root, typed, root.parent / typed))

    assert refusal.startswith(", and '2026\\jan.bean' is not a file under ")
    assert "folder separator" not in refusal
    assert str(into.value).startswith(f"Transaction in {leaf} does not match --into ")
