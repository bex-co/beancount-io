"""A batch update stopped by an include it cannot write reports what it already wrote (w5/1040).

Files are written one at a time; when a later include was read-only the
refusal said "nothing was written" and carried no result, although the first
include had already been rewritten. A hard-linked include and a failed staged
copy, refused later in the same write, still did (w1/659).
"""

from __future__ import annotations

import json
import os
import stat
import sys
from pathlib import Path

import pytest

from bea_engine import protocol
from bea_engine.ledger import updating
from bea_engine.ledger import write as ledger_write
from tests.test_update_batch import batch

ROOT = 'option "operating_currency" "USD"\ninclude "a.bean"\ninclude "b.bean"\ninclude "c.bean"\n'


def _include(name: str, ref: str) -> str:
    opens = (
        "2026-01-01 open Assets:Cash USD\n2026-01-01 open Expenses:Travel USD\n"
        "2026-01-01 open Expenses:Uncategorized USD\n"
        if name == "a"
        else ""
    )
    return (
        opens
        + f'\n2026-01-0{ord(name) - 96} ! "{name}"\n  ref: "{ref}"\n  Expenses:Uncategorized 10 USD\n  Assets:Cash\n'
    )


@pytest.mark.skipif(sys.platform == "win32" or os.geteuid() == 0, reason="needs POSIX modes a non-root user obeys")
@pytest.mark.parametrize("order", ["forward", "reverse"])
def test_the_written_rows_are_reported_beside_the_refusal(tmp_path: Path, order: str) -> None:
    root = tmp_path / "main.bean"
    root.write_text(ROOT)
    for name, ref in (("a", "R1"), ("b", "R2"), ("c", "R3")):
        (tmp_path / f"{name}.bean").write_text(_include(name, ref))
    rows = [{"id": ref, "account": "Expenses:Uncategorized=Expenses:Travel", "flag": "*"} for ref in ("R1", "R2", "R3")]
    if order == "reverse":
        rows.reverse()
    readonly = tmp_path / "b.bean"
    readonly.chmod(stat.S_IRUSR)
    try:
        completed = batch(root, rows, "--apply")
    finally:
        readonly.chmod(stat.S_IRUSR | stat.S_IWUSR)

    assert completed.returncode == 3, completed.stdout
    error = json.loads(completed.stdout)["error"]
    assert "nothing was written" not in error["message"]
    first = 0 if order == "forward" else 2
    assert error["result"]["written"] == 1
    assert error["result"]["written_rows"] == [first]
    assert error["result"]["unwritten_rows"] == sorted({0, 1, 2} - {first})
    assert "Expenses:Travel  10 USD" in (tmp_path / "a.bean").read_text()
    assert "Expenses:Travel" not in (tmp_path / "b.bean").read_text().split("open")[-1]
    assert "Expenses:Uncategorized 10 USD" in (tmp_path / "c.bean").read_text()


def _three_includes(tmp_path: Path) -> tuple[Path, list[dict[str, str]]]:
    root = tmp_path / "main.bean"
    root.write_text(ROOT)
    for name, ref in (("a", "R1"), ("b", "R2"), ("c", "R3")):
        (tmp_path / f"{name}.bean").write_text(_include(name, ref))
    return root, [{"id": ref, "flag": "*"} for ref in ("R1", "R2", "R3")]


def test_a_hard_linked_include_names_the_rows_written_before_it(tmp_path: Path) -> None:
    root, rows = _three_includes(tmp_path)
    linked = tmp_path / "b.bean"
    try:
        os.link(linked, tmp_path / "backup")
    except OSError:
        pytest.skip("filesystem cannot create a hard link")

    completed = batch(root, rows, "--apply")

    assert completed.returncode == 3, completed.stdout
    error = json.loads(completed.stdout)["error"]
    assert "nothing was written" not in error["message"].lower()
    assert "1 other hard link" in error["message"]
    assert "1 of 3 rows were already written (rows 1); rows 2, 3 were not." in error["message"]
    assert error["message"].endswith("or remove it, then retry them.")
    assert error["result"] == {"written": 1, "written_rows": [0], "unwritten_rows": [1, 2], "rejected_rows": []}
    assert [' * "' in (tmp_path / f"{name}.bean").read_text() for name in "abc"] == [True, False, False]


@pytest.mark.parametrize("failing", ["a", "b"], ids=["first-file", "later-file"])
def test_a_failed_staged_copy_claims_nothing_was_written_only_when_true(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, failing: str
) -> None:
    root, rows = _three_includes(tmp_path)
    # Already up to date, so neither written nor left unwritten.
    flagged = tmp_path / "c.bean"
    flagged.write_text(flagged.read_text().replace(" ! ", " * "))
    real = ledger_write.replace_checked

    def full(file: Path, *args: object) -> None:
        if file.stem == failing:
            raise protocol.StagingFailed(f"Cannot write a staged copy of {file.name}; nothing was written.")
        real(file, *args)  # type: ignore[arg-type]

    monkeypatch.setattr(ledger_write, "replace_checked", full)
    with pytest.raises(protocol.StagingFailed) as caught:
        updating.answer(root, "transactions", {"rows": rows}, apply=True)

    if failing == "a":
        assert str(caught.value) == "Cannot write a staged copy of a.bean; nothing was written."
        assert caught.value.result is None
        return
    assert str(caught.value) == (
        "Cannot write a staged copy of b.bean. 1 of 3 rows were already written (rows 1); rows 2 were not."
    )
    assert caught.value.result == {"written": 1, "written_rows": [0], "unwritten_rows": [1], "rejected_rows": []}
