"""A batch update never writes its planned lines into a file an editor saved meanwhile (w1/658).

The rows were planned as line numbers in the ledger read under the lock, then
the write loop re-read every file and put the planned lines at those numbers
in whatever it found. An entry saved above the row's own while the batch was
judged moved the lines down: a `*` meant for one transaction replaced the
header of the one above it, exit 0, and `bea check` passed.

Each edit here is saved from inside a call the batch makes, never by timing.
"""

from __future__ import annotations

import os
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from bea_engine import managed_load, protocol
from bea_engine.ledger import checks, reader, updating
from bea_engine.ledger import write as ledger_write

OPENS = (
    "2026-01-01 open Assets:Checking USD\n"
    "2026-01-01 open Expenses:Uncategorized USD\n"
    "2026-01-01 open Expenses:Food USD\n"
)
FLAG = {"id": "id2", "flag": "*"}
ACCOUNT = {"id": "id2", "account": "Expenses:Food"}


def _entry(day: int, payee: str) -> str:
    return (
        f'2026-02-{day:02d} ! "{payee}" ""\n  import-id: "id{day}"\n'
        f"  Assets:Checking  -{day}.00 USD\n  Expenses:Uncategorized  {day}.00 USD\n\n"
    )


def _ledger(tmp_path: Path, **includes: str) -> Path:
    root = tmp_path / "main.bean"
    root.write_text("".join(f'include "{name}.bean"\n' for name in includes) + OPENS)
    for name, text in includes.items():
        (tmp_path / f"{name}.bean").write_text(text)
    return root


def _save_above(file: Path) -> str:
    """Save `file` with a new entry on top, as an editor does: a new file renamed over it."""
    text = _entry(9, "New") + file.read_text()
    staged = file.with_suffix(".tmp")
    staged.write_text(text)
    os.replace(staged, file)
    return text


def _during_call(monkeypatch: pytest.MonkeyPatch, owner: Any, name: str, nth: int, act: Callable[[], object]) -> None:
    """Run `act` as the `nth` call of `owner.name` starts."""
    real = getattr(owner, name)
    calls = 0

    def wrapped(*args: Any, **kwargs: Any) -> Any:
        nonlocal calls
        calls += 1
        if calls == nth:
            act()
        return real(*args, **kwargs)

    monkeypatch.setattr(owner, name, wrapped)


def _next_run(root: Path, rows: list[dict[str, str]]) -> dict[str, Any]:
    """The same batch again, reading the files afresh as the next `bea` process does."""
    reader.forget_source_lines()
    return updating.answer(root, "transactions", {"rows": rows}, apply=True)


@pytest.mark.parametrize("row", [FLAG, ACCOUNT], ids=["flag", "account"])
@pytest.mark.parametrize(
    ("owner", "name", "nth"),
    [
        pytest.param(managed_load, "load_file", 1, id="planning"),
        pytest.param(checks, "validate_candidate", 1, id="judging"),
        # The write loop's first call past its re-read; it loads nothing the rows' judging already loaded (w1/661).
        pytest.param(ledger_write, "require_writable", 1, id="writing"),
    ],
)
def test_an_edit_saved_during_the_batch_is_a_conflict_and_is_kept(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, owner: Any, name: str, nth: int, row: dict[str, str]
) -> None:
    root = _ledger(tmp_path, inc=_entry(1, "Rent") + _entry(2, "Cafe") + _entry(3, "Fuel"))
    include = tmp_path / "inc.bean"
    saved: list[str] = []
    with monkeypatch.context() as patched:
        _during_call(patched, owner, name, nth, lambda: saved.append(_save_above(include)))
        with pytest.raises(protocol.ConflictError, match="changed during the operation.*Nothing was written") as caught:
            updating.answer(root, "transactions", {"rows": [row]}, apply=True)

    assert "already written" not in str(caught.value)
    assert [include.read_text()] == saved

    again = _next_run(root, [row])

    assert again["written"] == 1
    changed = [
        (old, new)
        for old, new in zip(saved[0].splitlines(), include.read_text().splitlines(), strict=True)
        if old != new
    ]
    assert len(changed) == 1
    assert ('"Cafe"' in changed[0][1]) if row is FLAG else ("Expenses:Food" in changed[0][1])


@pytest.mark.parametrize("edited", ["b", "a"], ids=["a-later-file", "the-file-just-written"])
def test_an_edit_saved_between_two_files_keeps_it_and_names_the_written_rows(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, edited: str
) -> None:
    root = _ledger(tmp_path, a=_entry(1, "Rent"), b=_entry(3, "Fuel") + _entry(2, "Cafe"))
    rows = [FLAG, {"id": "id1", "flag": "*"}]
    include = tmp_path / f"{edited}.bean"
    saved: list[str] = []
    real = ledger_write.replace_checked

    def replace_then_save(*args: Any) -> None:
        real(*args)
        if not saved:
            saved.append(_save_above(include))

    with monkeypatch.context() as patched:
        patched.setattr(ledger_write, "replace_checked", replace_then_save)
        with pytest.raises(protocol.ConflictError) as caught:
            updating.answer(root, "transactions", {"rows": rows}, apply=True)

    assert str(caught.value) == (
        f"The ledger changed during the operation: {include}. 1 of 2 rows were already written (rows 2); "
        "retry to apply the rest."
    )
    assert caught.value.result == {"written": 1, "written_rows": [1], "rejected_rows": []}
    assert [include.read_text()] == saved
    assert '2026-02-01 * "Rent"' in (tmp_path / "a.bean").read_text()
    assert '2026-02-02 ! "Cafe"' in (tmp_path / "b.bean").read_text()

    again = _next_run(root, rows)

    assert (again["written"], again["unchanged"]) == (1, 1)
    assert '2026-02-02 * "Cafe"' in (tmp_path / "b.bean").read_text()


def test_a_later_file_removed_after_the_first_is_written_is_a_conflict(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = _ledger(tmp_path, a=_entry(1, "Rent"), b=_entry(2, "Cafe"))
    later = tmp_path / "b.bean"
    real = ledger_write.replace_checked

    def replace_then_remove(*args: Any) -> None:
        real(*args)
        later.unlink()

    monkeypatch.setattr(ledger_write, "replace_checked", replace_then_remove)
    with pytest.raises(protocol.ConflictError, match=r"already written \(rows 1\)"):
        updating.answer(root, "transactions", {"rows": [{"id": "id1", "flag": "*"}, FLAG]}, apply=True)
    assert not later.exists()


def test_an_unraced_batch_writes_every_include_through_a_link_and_a_byte_order_mark(tmp_path: Path) -> None:
    root = _ledger(tmp_path, a=_entry(1, "Rent"), b=_entry(2, "Cafe"), c=_entry(3, "Fuel"))
    shared = tmp_path / "shared"
    shared.mkdir()
    linked = shared / "real.bean"
    (tmp_path / "a.bean").rename(linked)
    try:
        (tmp_path / "a.bean").symlink_to(linked)
    except OSError:
        pytest.skip("filesystem cannot create a symlink")
    marked = tmp_path / "b.bean"
    marked.write_bytes(b"\xef\xbb\xbf" + marked.read_text().replace("\n", "\r\n").encode())
    before = {name: (tmp_path / f"{name}.bean").read_bytes() for name in "abc"}

    answer = updating.answer(
        root, "transactions", {"rows": [{"id": f"id{day}", "flag": "*"} for day in (1, 2, 3)]}, apply=True
    )

    assert answer["written"] == 3
    assert (tmp_path / "a.bean").is_symlink()
    for name, content in before.items():
        assert (tmp_path / f"{name}.bean").read_bytes() == content.replace(b" ! ", b" * ")
