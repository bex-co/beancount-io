"""A mapping of `OLD=NEW` rows runs again with exit 0, and no row that is wrong hides among the finished ones (w1/806).

Each row that had moved its posting was rejected on the next run, "No posting
to OLD", so a rerun never exited 0, though the guide promises it. A finished
row and one with the wrong id or OLD read alike, so the finished ones say what
they found, and what the move cannot have left is still refused.
"""

from __future__ import annotations

import json
import signal
from pathlib import Path
from typing import Any

import pytest

from bea_engine import protocol, stopping
from bea_engine.ledger import updating
from tests.report_helpers import bea

ACCOUNTS = ["Assets:Checking", "Assets:Savings", "Liabilities:Card", "Equity:Opening"]
ACCOUNTS += [f"Expenses:{name}" for name in ("Dining", "Gifts", "Groceries", "Uncategorized")]
OPENS = 'option "operating_currency" "USD"\n' + "".join(f"2026-01-01 open {account}\n" for account in ACCOUNTS)
#: The line of the first entry's header.
HEADER = len(ACCOUNTS) + 3


def _entry(ref: str, *legs: str, flag: str = "*", key: str = "ref") -> str:
    return f'\n2026-01-06 {flag} "Shop {ref}"\n  {key}: "{ref}"\n' + "".join(f"  {leg}\n" for leg in legs)


def _purchase(ref: str, account: str = "Expenses:Dining", **more: str) -> str:
    return _entry(ref, "Assets:Checking  -40.00 USD", f"{account}  40.00 USD", **more)


def _write(tmp_path: Path, text: str, name: str = "main.bean") -> Path:
    """A ledger at a path of its own: one process can read a rewritten path as it was before."""
    ledger = tmp_path / name
    ledger.write_text(text)
    return ledger


def _batch(ledger: Path, *rows: dict[str, Any], apply: bool = True, allow_errors: bool = False) -> dict[str, Any]:
    return updating.answer(ledger, "transactions", {"rows": list(rows)}, apply=apply, allow_errors=allow_errors)


def _row(ref: str, account: str, **more: Any) -> dict[str, Any]:
    return {"id": ref, "account": account, **more}


def _reason(ledger: Path, *rows: dict[str, Any]) -> str:
    """Why the last of `rows` is rejected, in a preview."""
    row = _batch(ledger, *rows, apply=False)["rows"][-1]
    assert row["status"] == "rejected", row
    return str(row["reason"])


MAPPING = (
    "id,account\n"
    "T-2,Expenses:Dining=Expenses:Groceries\nT-3,Expenses:Dining=Expenses:Groceries\nT-44,Expenses:Dining=Expenses:Gifts\n"
)
MOVED = "no posting to Expenses:Dining; already posts to Expenses:Groceries"


def _bea(tmp_path: Path, *args: str) -> tuple[int, str]:
    done = bea(["--no-input", "--offline", "--file", "main.bean", "update", *args], tmp_path)
    return done.returncode, done.stdout + done.stderr


def _bea_json(tmp_path: Path, *args: str) -> tuple[int, dict[str, Any]]:
    done = bea(["--json", "--no-input", "--offline", "--file", "main.bean", "update", *args], tmp_path)
    return done.returncode, json.loads(done.stdout or done.stderr)


def test_a_corrected_mapping_runs_again_with_exit_0(tmp_path: Path) -> None:
    ledger = _write(tmp_path, OPENS + _purchase("T-2") + _purchase("T-3") + _purchase("T-4"))
    (tmp_path / "fix.csv").write_text(MAPPING)
    batch = ("transactions", "--from", "fix.csv")
    code, text = _bea(tmp_path, *batch, "--apply")
    assert code == 1
    assert "Updated 2 of 3 transactions; 1 row was rejected." in text

    # Still wrong: the message holds no table, so the finished rows say beside it what they found.
    code, text = _bea(tmp_path, *batch, "--apply")
    assert code == 1
    assert "Updated 0 of 3 transactions; 1 row was rejected. 2 were already up to date." in text
    assert f"Rows 1, 2: {MOVED}." in text

    (tmp_path / "fix.csv").write_text(MAPPING.replace("T-44", "T-4"))
    code, text = _bea(tmp_path, *batch)
    assert code == 0
    assert [
        line.split(None, 3)[1:] for line in map(str.rstrip, text.splitlines()) if line[:2] in ("1 ", "2 ", "3 ")
    ] == [
        ["unchanged", "T-2", MOVED],
        ["unchanged", "T-3", MOVED],
        ["ok", "T-4", "account: Expenses:Dining → Expenses:Gifts"],
    ]
    code, text = _bea(tmp_path, *batch, "--apply")
    assert code == 0
    assert "Updated 1 of 3 transactions" in text
    assert "2 already up to date." in text

    after = ledger.read_bytes()
    code, text = _bea(tmp_path, *batch, "--apply")
    assert code == 0
    assert "No changes; every row is already up to date." in text
    code, out = _bea_json(tmp_path, *batch, "--apply")
    assert code == 0
    assert out["data"]["written"] == 0
    assert out["data"]["unchanged"] == 3
    assert [(row["status"], row["changes"], row["note"]) for row in out["data"]["rows"]] == [
        ("unchanged", [], MOVED),
        ("unchanged", [], MOVED),
        ("unchanged", [], MOVED.replace("Groceries", "Gifts")),
    ]
    assert ledger.read_bytes() == after


@pytest.mark.parametrize("flags", [(), ("--apply",)], ids=["preview", "apply"])
def test_one_update_repeated_exits_0_and_says_what_it_found(tmp_path: Path, flags: tuple[str, ...]) -> None:
    ledger = _write(tmp_path, OPENS + _purchase("T-2", "Expenses:Groceries"))
    command = ("transaction", "--id", "T-2", "--account", "Expenses:Dining=Expenses:Groceries", *flags)
    said = f"Nothing to move in the entry at {ledger}:{HEADER}: {MOVED}."

    code, text = _bea(tmp_path, *command)
    assert code == 0
    assert said in text
    assert "the entry already matches." in text

    code, out = _bea_json(tmp_path, *command)
    assert code == 0
    assert out["data"]["noop"] is True
    assert out["data"]["warnings"] == [said]
    assert ledger.read_text() == OPENS + _purchase("T-2", "Expenses:Groceries")


@pytest.mark.parametrize("line", ["id", "header", "metadata", "moved leg", "other leg"])
@pytest.mark.parametrize("key", ["import-id", "ref", "bank_id"])
def test_every_id_that_moved_a_posting_finds_it_moved(tmp_path: Path, line: str, key: str) -> None:
    ledger = _write(tmp_path, OPENS + _purchase("T-2", key=key) + _purchase("T-3"))
    at = {"header": HEADER, "metadata": HEADER + 1, "other leg": HEADER + 2, "moved leg": HEADER + 3}
    row = _row("T-2" if line == "id" else f"{ledger}:{at[line]}", "Expenses:Dining=Expenses:Groceries")
    assert _batch(ledger, row)["written"] == 1
    after = ledger.read_bytes()

    for apply in (False, True):
        [again] = _batch(ledger, row, apply=apply)["rows"]
        assert (again["status"], again["note"]) == ("unchanged", MOVED)
    assert ledger.read_bytes() == after


def test_two_postings_moved_onto_a_third_are_finished(tmp_path: Path) -> None:
    legs = ("Expenses:Dining  5.00 USD", "Expenses:Dining  7.00 USD", "Expenses:Groceries  3.00 USD")
    ledger = _write(tmp_path, OPENS + _entry("T-2", *legs, "Assets:Checking"))
    row = _row("T-2", "Expenses:Dining=Expenses:Groceries")

    # Both accounts are there, so the row moves; afterwards three postings are at NEW.
    assert _batch(ledger, row)["rows"][0]["changes"] == ["account: Expenses:Dining → Expenses:Groceries (2 postings)"]
    assert _batch(ledger, row)["rows"][0]["status"] == "unchanged"

    # Nor do they have to stay three.
    merged = _entry("T-2", "Expenses:Groceries  15.00 USD", "Assets:Checking")
    ledger = _write(tmp_path, OPENS + merged, "merged.bean")
    assert _batch(ledger, row)["rows"][0]["status"] == "unchanged"


def test_a_finished_row_still_applies_its_other_fields(tmp_path: Path) -> None:
    ledger = _write(tmp_path, OPENS + _purchase("T-2", "Expenses:Groceries", flag="!"))
    row = _row("T-2", "Expenses:Dining=Expenses:Groceries", flag="*", tags=["food"], narration="Market")

    preview = _batch(ledger, row, apply=False)
    answer = _batch(ledger, row)

    assert preview["rows"] == answer["rows"]
    assert answer["written"] == 1
    assert answer["rows"][0]["status"] == "ok"
    assert answer["rows"][0]["changes"] == ["flag: ! → *", "tags: +food", "narration: 'Shop T-2' → 'Market'"]
    assert answer["rows"][0]["note"] == MOVED
    assert '2026-01-06 * "Market" #food\n' in ledger.read_text()
    assert _batch(ledger, row)["rows"][0]["status"] == "unchanged"

    single = updating.answer(ledger, "transaction", {**row, "flag": "!"}, apply=True)
    assert single["written"] == 1
    assert single["warnings"] == [f"Nothing to move in the entry at {ledger}:{HEADER}: {MOVED}."]


def test_a_wrong_row_among_the_finished_ones_is_told_what_it_found(tmp_path: Path) -> None:
    """The id of another purchase: its bank account is the row's NEW, which alone would read as finished."""
    ledger = _write(tmp_path, OPENS + _purchase("T-2", "Expenses:Groceries"))

    [row] = _batch(ledger, _row("T-2", "Expenses:Dining=Assets:Checking"))["rows"]

    assert row["status"] == "unchanged"
    assert row["note"] == "no posting to Expenses:Dining; already posts to Assets:Checking"


SPLIT = _entry("T-2", "Assets:Checking  -40.00 USD", "Expenses:Dining  10.00 USD", "Expenses:Groceries  30.00 USD")


@pytest.mark.parametrize("typed", ["Expenses:Dinning", "Expenses:Dinig", "Expenses:Dinnig", "Expenses:Dnining"])
def test_a_typing_mistake_in_old_is_rejected_beside_the_account_it_means(tmp_path: Path, typed: str) -> None:
    ledger = _write(tmp_path, OPENS + SPLIT)

    reason = _reason(ledger, _row("T-2", f"{typed}=Expenses:Groceries"))

    assert reason == (
        f"Row 1: No posting to {typed} in the entry at {ledger}:{HEADER}, and the ledger has no such account; it posts "
        "to Assets:Checking, Expenses:Dining, Expenses:Groceries. Did you mean Expenses:Dining=Expenses:Groceries? "
        "If the row was applied before, leave it out."
    )
    with pytest.raises(protocol.UsageError, match="Did you mean Expenses:Dining=Expenses:Groceries"):
        updating.answer(ledger, "transaction", _row("T-2", f"{typed}=Expenses:Groceries"), apply=True)


def test_an_entry_with_neither_account_is_rejected(tmp_path: Path) -> None:
    ledger = _write(tmp_path, OPENS + _purchase("T-2"))

    assert _reason(ledger, _row("T-2", "Expenses:Gifts=Expenses:Groceries")) == (
        f"Row 1: No posting to Expenses:Gifts in the entry at {ledger}:{HEADER}; it posts to Assets:Checking, "
        "Expenses:Dining."
    )


@pytest.mark.parametrize(
    "legs",
    [
        ("Assets:Checking  -40.00 USD", "Expenses:Dinning  40.00 USD"),
        # Another name of the same parent is no spelling of it.
        ("Assets:Checking  -50.00 USD", "Expenses:Dinning  40.00 USD", "Expenses:Gifts  10.00 USD"),
    ],
    ids=["purchase", "split"],
)
def test_a_misspelt_account_that_the_move_emptied_is_finished(tmp_path: Path, legs: tuple[str, ...]) -> None:
    """Nothing opens it and nothing posts to it any more, so OLD is no account of the ledger."""
    ledger = _write(tmp_path, OPENS + _entry("T-2", *legs))
    row = _row("T-2", "Expenses:Dinning=Expenses:Dining")
    assert _batch(ledger, row, allow_errors=True)["written"] == 1

    [again] = _batch(ledger, row)["rows"]

    assert again["status"] == "unchanged"
    assert again["note"] == (
        "no posting to Expenses:Dinning, which is no account of the ledger; already posts to Expenses:Dining"
    )


@pytest.mark.parametrize(
    ("account", "other", "opened"),
    [
        # An account of the ledger is no typing mistake, however near it is to the other one.
        pytest.param(
            "Expenses:Dinning=Expenses:Groceries", "Expenses:Dining", ("Expenses:Dinning",), id="open-account"
        ),
        # As near to NEW as to the other one: the books had it misspelt.
        pytest.param(
            "Expenses:Trip-2062=Expenses:Trip-2026",
            "Expenses:Trip-2025",
            ("Expenses:Trip-2025", "Expenses:Trip-2026"),
            id="as-near-to-new",
        ),
        # Only the parents are the same.
        pytest.param(
            "Expenses:Food:Lunch=Expenses:Dining", "Expenses:Food:Fruit", ("Expenses:Food:Fruit",), id="same-parents"
        ),
    ],
)
def test_a_finished_row_beside_a_like_account_is_no_typing_mistake(
    tmp_path: Path, account: str, other: str, opened: tuple[str, ...]
) -> None:
    opens = "".join(f"2026-01-01 open {name}\n" for name in opened)
    new = account.partition("=")[2]
    legs = ("Assets:Checking  -40.00 USD", f"{new}  30.00 USD", f"{other}  10.00 USD")
    ledger = _write(tmp_path, OPENS + opens + _entry("T-2", *legs))

    assert _batch(ledger, _row("T-2", account))["rows"][0]["status"] == "unchanged"


@pytest.mark.parametrize("retired", ["closed", "open removed", "opened by a plugin"])
def test_an_account_retired_after_the_move_is_finished(tmp_path: Path, retired: str) -> None:
    text = OPENS + _purchase("T-2")
    if retired == "opened by a plugin":
        text = 'plugin "beancount.plugins.auto_accounts"\n' + _purchase("T-2")
    ledger = _write(tmp_path, text)
    row = _row("T-2", "Expenses:Dining=Expenses:Groceries")
    assert _batch(ledger, row)["written"] == 1
    after = ledger.read_text()
    if retired == "closed":
        after += "\n2026-02-01 close Expenses:Dining\n"
    elif retired == "open removed":
        after = after.replace("2026-01-01 open Expenses:Dining\n", "")

    [again] = _batch(_write(tmp_path, after, "retired.bean"), row)["rows"]

    assert again["status"] == "unchanged"
    known = "" if retired == "closed" else ", which is no account of the ledger"
    assert again["note"] == f"no posting to Expenses:Dining{known}; already posts to Expenses:Groceries"


PLUGIN = """\
__plugins__ = ["gifts_to_dining"]


def gifts_to_dining(entries, options_map, config=None):
    out = []
    for entry in entries:
        if getattr(entry, "postings", None):
            renamed = [p._replace(account=p.account.replace("Gifts", "Dining")) for p in entry.postings]
            entry = entry._replace(postings=renamed)
        out.append(entry)
    return out, []
"""


def test_an_old_that_a_plugin_still_reads_there_is_rejected(tmp_path: Path) -> None:
    (tmp_path / "rerun_gifts_to_dining.py").write_text(PLUGIN)
    head = 'option "insert_pythonpath" "TRUE"\nplugin "rerun_gifts_to_dining"\n'
    ledger = _write(tmp_path, head + OPENS + SPLIT.replace("Expenses:Dining", "Expenses:Gifts"))

    # Reports show the 10.00 at Dining, so the row means that posting, and its line has another name for it.
    reason = _reason(ledger, _row("T-2", "Expenses:Dining=Expenses:Groceries"))
    assert "writes Expenses:Gifts, which plugin rerun_gifts_to_dining reads as Expenses:Dining" in reason
    assert "name that account: Expenses:Gifts=Expenses:Groceries." in reason

    # A posting moved to Gifts reads as Dining again, and is where the row wants it.
    row = _row("T-2", "Expenses:Dining=Expenses:Gifts")
    ledger = _write(tmp_path, head + OPENS + _purchase("T-2"), "moved.bean")
    assert _batch(ledger, row)["written"] == 1
    assert _batch(ledger, row)["rows"][0]["status"] == "unchanged"


def test_updated_unchanged_and_rejected_rows_are_counted(tmp_path: Path) -> None:
    ledger = _write(
        tmp_path, OPENS + _purchase("T-2", "Expenses:Groceries") + _purchase("T-3") + SPLIT.replace("2", "4")
    )
    rows = [
        _row("T-2", "Expenses:Dining=Expenses:Groceries"),
        _row("T-3", "Expenses:Dining=Expenses:Groceries"),
        _row("T-4", "Expenses:Dinning=Expenses:Groceries"),
    ]

    preview = _batch(ledger, *rows, apply=False)
    assert (preview["ready"], preview["unchanged"], preview["rejected"]) == (1, 1, 1)
    with pytest.raises(protocol.LedgerError) as caught:
        _batch(ledger, *rows)

    assert str(caught.value) == "Updated 1 of 3 transactions; 1 row was rejected. 1 was already up to date."
    assert caught.value.result is not None
    assert caught.value.result["rows"] == preview["rows"]
    assert caught.value.result["written_rows"] == [1]
    assert caught.value.result["unchanged_rows"] == [0]
    assert caught.value.result["rejected_rows"] == [2]
    # Without the wrong row, the same mapping ends clean.
    assert [row["status"] for row in _batch(ledger, *rows[:2])["rows"]] == ["unchanged", "unchanged"]


def test_a_batch_stopped_between_two_files_finishes_on_the_next_run(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    root = _write(tmp_path, OPENS + 'include "a.bean"\ninclude "b.bean"\n')
    (tmp_path / "a.bean").write_text(_purchase("T-2"))
    (tmp_path / "b.bean").write_text(_purchase("T-3"))
    rows = [_row(ref, "Expenses:Dining=Expenses:Groceries") for ref in ("T-2", "T-3")]
    with (
        monkeypatch.context() as patched,
        pytest.raises(protocol.LedgerError, match="Run the same mapping again") as stop,
    ):
        patched.setattr(stopping, "requested", lambda: signal.SIGTERM)
        _batch(root, *rows)
    assert stop.value.result is not None
    assert stop.value.result["written_rows"] == [0]

    answer = _batch(root, *rows)

    assert [row["status"] for row in answer["rows"]] == ["unchanged", "ok"]
    assert [row["status"] for row in _batch(root, *rows)["rows"]] == ["unchanged", "unchanged"]


def test_a_finished_row_leaves_its_entry_to_the_row_for_its_other_account(tmp_path: Path) -> None:
    """An entry that was paid from another account and is of another category, its first half moved before."""
    half = _entry("T-2", "Liabilities:Card  -40.00 USD", "Expenses:Dining  40.00 USD", flag="!")
    ledger = _write(tmp_path, OPENS + half)
    rows = [
        _row("T-2", "Assets:Checking=Liabilities:Card", flag="*"),
        _row("T-2", "Expenses:Dining=Expenses:Groceries", flag="*"),
    ]

    answer = _batch(ledger, *rows)

    assert [row["changes"] for row in answer["rows"]] == [
        ["flag: ! → *"],
        ["account: Expenses:Dining → Expenses:Groceries", "flag: ! → *"],
    ]
    assert "  Liabilities:Card  -40.00 USD\n  Expenses:Groceries" in ledger.read_text()
    assert [row["status"] for row in _batch(ledger, *rows)["rows"]] == ["unchanged", "unchanged"]


@pytest.mark.parametrize(
    "second",
    [
        pytest.param("Expenses:Groceries=Expenses:Gifts", id="moves-it-on"),
        pytest.param("Assets:Checking=Expenses:Dining", id="fills-old-again"),
    ],
)
def test_a_row_against_a_finished_one_is_rejected(tmp_path: Path, second: str) -> None:
    """Written, the next run of the mapping would move the posting a second time."""
    ledger = _write(tmp_path, OPENS + _purchase("T-2", "Expenses:Groceries"))
    line = HEADER + (3 if second.startswith("Expenses") else 2)

    reason = _reason(ledger, _row("T-2", "Expenses:Dining=Expenses:Groceries"), _row("T-2", second))

    assert reason == (
        f"Row 2 retargets the posting at {ledger}:{line} in the entry at {ledger}:{HEADER} against row 1 "
        "(Expenses:Dining=Expenses:Groceries); keep one of the two rows."
    )


def test_rows_for_two_legs_are_not_against_each_other(tmp_path: Path) -> None:
    """Row 1's leg is at Groceries already, and row 2 moves the other posting there is on."""
    legs = ("Expenses:Groceries  5.00 USD", "Expenses:Groceries  7.00 USD", "Assets:Checking")
    ledger = _write(tmp_path, OPENS + _entry("T-2", *legs))
    rows = [
        _row(f"{ledger}:{HEADER + 2}", "Expenses:Dining=Expenses:Groceries"),
        _row(f"{ledger}:{HEADER + 3}", "Expenses:Groceries=Expenses:Gifts"),
    ]

    assert [row["status"] for row in _batch(ledger, *rows)["rows"]] == ["unchanged", "ok"]
    assert [row["status"] for row in _batch(ledger, *rows)["rows"]] == ["unchanged", "unchanged"]
    assert "  Expenses:Groceries  5.00 USD\n  Expenses:Gifts" in ledger.read_text()
