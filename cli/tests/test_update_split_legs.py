"""A split receipt's review legs, each retargeted by its own posting line (w1/476).

An entry that posts to the holding account twice refused a bare `--account`
and advised `OLD=NEW`, which with OLD the holding account moved both legs even
when `--id` named one posting's line, so one leg's money was booked to the
other leg's category. A batch with one row per leg wrote the first row's
account to both legs and rejected the second row as already targeted, so no
mapping could split the receipt. The repro tests drive the real `bea` command;
the rest call the engine in-process.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from bea_engine import managed_load, protocol
from bea_engine.ledger import updating
from tests.report_helpers import bea

LEDGER = """\
option "operating_currency" "USD"
2024-01-01 open Assets:Bank USD
2024-01-01 open Expenses:Uncategorized USD
2024-01-01 open Expenses:Food USD
2024-01-01 open Expenses:Dining USD

2024-01-06 ! "Costco" "Split receipt"
  import-id: "c1"
  Expenses:Uncategorized   6.00 USD
  Expenses:Uncategorized   7.00 USD
  Assets:Bank
"""
HEADER, META, FIRST, SECOND, BANK = 7, 8, 9, 10, 11
SPLIT = [("Expenses:Food", "6.00 USD"), ("Expenses:Dining", "7.00 USD"), ("Assets:Bank", "-13.00 USD")]


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    file = tmp_path / "main.bean"
    file.write_text(LEDGER)
    return file


def _entry(file: Path) -> Any:
    entries, errors, _ = managed_load.load_file(file)
    assert not errors, errors
    [entry] = [entry for entry in entries if type(entry).__name__ == "Transaction"]
    return entry


def _postings(file: Path) -> list[tuple[str, str]]:
    return [(posting.account, str(posting.units)) for posting in _entry(file).postings]


def _bea(tmp_path: Path, *args: str) -> tuple[int, dict[str, Any], str]:
    completed = bea(["--json", "--no-input", "--offline", "--file", "main.bean", "update", *args], tmp_path)
    return completed.returncode, json.loads(completed.stdout or "{}"), completed.stderr


def _rows(rows: list[tuple[str, str, str]]) -> dict[str, Any]:
    return {"form": "csv", "rows": [{"id": i, "account": a, "flag": f} for i, a, f in rows]}


@pytest.mark.parametrize("account", ["Expenses:Dining", "Expenses:Uncategorized=Expenses:Dining"])
def test_a_posting_line_id_retargets_only_that_leg(tmp_path: Path, ledger: Path, account: str) -> None:
    code, _, err = _bea(tmp_path, "transaction", "--id", f"main.bean:{SECOND}", "--account", account, "--apply")

    assert code == 0, err
    assert _postings(ledger) == [
        ("Expenses:Uncategorized", "6.00 USD"),
        ("Expenses:Dining", "7.00 USD"),
        ("Assets:Bank", "-13.00 USD"),
    ]


@pytest.mark.parametrize(
    "accounts",
    [
        ("Expenses:Food", "Expenses:Dining"),
        ("Expenses:Uncategorized=Expenses:Food", "Expenses:Uncategorized=Expenses:Dining"),
    ],
    ids=["bare", "old=new"],
)
def test_one_batch_row_per_leg_splits_the_entry(tmp_path: Path, ledger: Path, accounts: tuple[str, str]) -> None:
    (tmp_path / "map.csv").write_text(
        f"id,account,flag\nmain.bean:{FIRST},{accounts[0]},*\nmain.bean:{SECOND},{accounts[1]},*\n"
    )

    code, out, err = _bea(tmp_path, "transactions", "--from", "map.csv", "--apply")

    assert code == 0, err
    assert [row["status"] for row in out["data"]["rows"]] == ["ok", "ok"]
    assert _postings(ledger) == SPLIT
    assert _entry(ledger).flag == "*"
    # Rerunning the applied mapping reports both rows unchanged (w1/244).
    code, out, err = _bea(tmp_path, "transactions", "--from", "map.csv", "--apply")
    assert code == 0, err
    assert [row["status"] for row in out["data"]["rows"]] == ["unchanged", "unchanged"]


LEG_ROWS = f"id,account,flag\nmain.bean:{FIRST},Expenses:Food,*\nmain.bean:{SECOND},Expenses:Dining,*\n"


@pytest.mark.parametrize(
    ("applied", "summary"),
    [
        ("", "Updated 2 of 2 rows (1 transaction) in {ledger}."),
        # Row 1's leg already moved: one row writes, but both rows name the
        # one entry, so neither count may read as two transactions.
        (
            f"main.bean:{FIRST},Expenses:Food,*",
            "Updated 1 of 2 rows (1 transaction) in {ledger}. 1 already up to date.",
        ),
    ],
    ids=["both-legs", "one-leg-applied"],
)
def test_the_summary_counts_rows_on_one_entry_as_rows_and_one_transaction(
    tmp_path: Path, ledger: Path, applied: str, summary: str
) -> None:
    # Two rows on one entry printed "Updated 2 of 2 transactions" though one
    # transaction changed (w1/477); `written` still counts rows.
    argv = ["--no-input", "--offline", "--file", "main.bean", "update", "transactions", "--from", "map.csv", "--apply"]
    if applied:
        (tmp_path / "map.csv").write_text(f"id,account,flag\n{applied}\n")
        assert bea(argv, tmp_path).returncode == 0
    (tmp_path / "map.csv").write_text(LEG_ROWS)

    text = bea(argv, tmp_path)

    assert text.returncode == 0, text.stderr
    assert summary.format(ledger=ledger) in text.stdout
    assert _postings(ledger) == SPLIT


def test_a_partial_apply_names_rows_when_two_share_an_entry(tmp_path: Path, ledger: Path) -> None:
    (tmp_path / "map.csv").write_text(f"{LEG_ROWS}nope,Expenses:Food,*\n")

    code, _, err = _bea(tmp_path, "transactions", "--from", "map.csv", "--apply")

    assert code == 1, err
    error = json.loads(err)["error"]
    assert error["message"] == "Updated 2 of 3 rows (1 transaction); 1 row was rejected."
    assert error["result"]["written"] == 2
    assert error["result"]["written_rows"] == [0, 1]
    assert _postings(ledger) == SPLIT


# A plain entry after the split receipt, its header on line 13.
CAFE = '\n2024-01-07 ! "Cafe" "Coffee"\n  import-id: "c2"\n  Expenses:Uncategorized   4.00 USD\n  Assets:Bank\n'


@pytest.mark.parametrize(
    ("mapping", "summary"),
    [
        ("c2,Expenses:Food,*\nc2,Expenses:Dining,*", "Updated 0 of 2 rows (0 transactions); 2 rows were rejected."),
        ("c1,Expenses:Food,*\nc1,Expenses:Dining,*", "Updated 0 of 2 rows (0 transactions); 2 rows were rejected."),
        (
            f"main.bean:{FIRST},Expenses:Food,*\nc1,Expenses:Dining,*",
            "Updated 1 of 2 rows (1 transaction); 1 row was rejected.",
        ),
    ],
    ids=["plain-entry-twice", "split-entry-twice", "leg-and-entry"],
)
@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
def test_a_row_refused_on_an_entry_another_row_names_counts_as_a_row(
    tmp_path: Path, ledger: Path, mapping: str, summary: str, json_output: bool
) -> None:
    # Only planned rows were compared, so one planned row beside one refused
    # as already targeted, or two refused by the split, read as transactions
    # though the ledger held one (w1/478).
    ledger.write_text(LEDGER + CAFE)
    (tmp_path / "map.csv").write_text(f"id,account,flag\n{mapping}\n")
    argv = ["--no-input", "--offline", "--file", "main.bean", "update", "transactions", "--from", "map.csv", "--apply"]

    completed = bea(["--json", *argv] if json_output else argv, tmp_path)

    assert completed.returncode == 1, completed.stdout + completed.stderr
    if json_output:
        assert json.loads(completed.stderr)["error"]["message"] == summary
    else:
        assert f"Error: {summary}" in completed.stderr


@pytest.mark.parametrize(
    ("leg", "whole", "account"),
    [
        (FIRST, "c1", "Expenses:Dining"),
        (SECOND, "c1", "Expenses:Dining"),
        (FIRST, HEADER, "Expenses:Dining"),
        (FIRST, META, "Expenses:Dining"),
        (FIRST, BANK, "Expenses:Dining"),
        (FIRST, "c1", "Expenses:Uncategorized=Expenses:Dining"),
    ],
    ids=["import-id", "import-id-after-second-leg", "header", "metadata", "bank-leg", "old=new"],
)
def test_a_row_naming_the_entry_beside_a_leg_row_is_told_the_leg_left(
    ledger: Path, leg: int, whole: int | str, account: str
) -> None:
    # It was told to "merge them into one row", which no row can do for a
    # split; the bank leg's line listed the leg row 1 already names (w1/478).
    left = SECOND if leg == FIRST else FIRST
    whole_id = whole if isinstance(whole, str) else f"{ledger}:{whole}"
    rows = _rows([(f"{ledger}:{leg}", "Expenses:Food", "*"), (whole_id, account, "*")])

    answer = updating.answer(ledger, "transactions", rows)

    assert [row["status"] for row in answer["rows"]] == ["ok", "rejected"]
    assert answer["rows"][1]["reason"] == (
        f"Row 2: The entry at {ledger}:{HEADER} posts to the holding account Expenses:Uncategorized twice and row 1 "
        f"already names {ledger}:{leg}; name the leg to retarget by its own line as the id ({ledger}:{left} for "
        f"{'7.00' if left == SECOND else '6.00'} USD), since Expenses:Uncategorized=NEW moves every posting to "
        "Expenses:Uncategorized. Row 1 of the same entry is written without it: correct this row and run the same "
        "mapping again."
    )


@pytest.mark.parametrize("line", ["import-id", HEADER, META, BANK])
def test_an_id_naming_no_review_leg_lists_each_legs_line(ledger: Path, line: int | str) -> None:
    before = ledger.read_bytes()
    entry_id = "c1" if line == "import-id" else f"{ledger}:{line}"

    with pytest.raises(protocol.UsageError) as caught:
        updating.answer(ledger, "transaction", {"id": entry_id, "account": "Expenses:Dining"}, apply=True)

    message = str(caught.value)
    assert "posts to the holding account Expenses:Uncategorized twice" in message
    assert f"{ledger}:{FIRST} for 6.00 USD, {ledger}:{SECOND} for 7.00 USD" in message
    assert "Expenses:Uncategorized=NEW moves every posting to Expenses:Uncategorized" in message
    assert ledger.read_bytes() == before


def test_old_new_on_the_entry_says_it_moves_every_leg(ledger: Path) -> None:
    request = {"id": "c1", "account": "Expenses:Uncategorized=Expenses:Food"}

    single = updating.answer(ledger, "transaction", request)
    batch = updating.answer(ledger, "transactions", {"rows": [request]})

    assert single["diff"].count("+  Expenses:Food") == 2
    assert single["warnings"] == [
        f"Expenses:Uncategorized=Expenses:Food retargets all 2 postings to Expenses:Uncategorized in the entry at "
        f"{ledger}:{HEADER}; to retarget one alone, name its own line as the id: {ledger}:{FIRST}, {ledger}:{SECOND}."
    ]
    assert batch["rows"][0]["changes"] == ["account: Expenses:Uncategorized → Expenses:Food (2 postings)"]


def test_a_posting_line_id_counts_one_posting(ledger: Path) -> None:
    request = {"id": f"{ledger}:{FIRST}", "account": "Expenses:Uncategorized=Expenses:Food"}

    single = updating.answer(ledger, "transaction", request)
    batch = updating.answer(ledger, "transactions", {"rows": [request]})

    assert single["warnings"] == []
    assert batch["rows"][0]["changes"] == ["account: Expenses:Uncategorized → Expenses:Food"]


def test_a_rerun_after_a_partial_apply_moves_only_the_unapplied_leg(ledger: Path) -> None:
    # Dining is not open yet, so the first apply writes row 1 alone; a comment
    # holds its line so the posting lines keep their numbers.
    ledger.write_text(LEDGER.replace("2024-01-01 open Expenses:Dining USD\n", "; Dining opens later\n"))
    rows = _rows([(f"{ledger}:{FIRST}", "Expenses:Food", "*"), (f"{ledger}:{SECOND}", "Expenses:Dining", "*")])
    with pytest.raises(protocol.LedgerError) as caught:
        updating.answer(ledger, "transactions", rows, apply=True)
    assert caught.value.result is not None
    assert caught.value.result["written_rows"] == [0]
    assert caught.value.result["rejected_rows"] == [1]
    # The refused row names the same entry, which counts once (w1/477).
    assert str(caught.value) == "Updated 1 of 2 rows (1 transaction); 1 row was rejected."
    ledger.write_text(ledger.read_text() + "2024-01-01 open Expenses:Dining USD\n")

    answer = updating.answer(ledger, "transactions", rows, apply=True)

    # Row 1's id now names a posting already at Food: the Uncategorized leg
    # left at line 10 is row 2's, and must not join Food.
    assert [row["status"] for row in answer["rows"]] == ["unchanged", "ok"]
    assert _postings(ledger) == SPLIT


def test_a_single_update_naming_a_retargeted_leg_moves_nothing_and_says_where_the_queue_leg_is(
    ledger: Path,
) -> None:
    updating.answer(ledger, "transaction", {"id": f"{ledger}:{FIRST}", "account": "Expenses:Food"}, apply=True)
    after = ledger.read_bytes()

    answer = updating.answer(ledger, "transaction", {"id": f"{ledger}:{FIRST}", "account": "Expenses:Food"})

    assert answer["noop"] is True
    assert answer["warnings"] == [
        f"{ledger}:{FIRST} already posts to Expenses:Food, so nothing moves; the entry still posts to "
        f"Expenses:Uncategorized at {ledger}:{SECOND}: name that line as the id to retarget it."
    ]
    assert ledger.read_bytes() == after


def test_rows_on_two_legs_must_ask_the_same_of_the_header(ledger: Path) -> None:
    # Row 2's `!` is the entry's flag already, so it plans no header edit;
    # row 1's `*` would have taken the uncertain leg out of the queue unseen.
    rows = _rows([(f"{ledger}:{FIRST}", "Expenses:Food", "*"), (f"{ledger}:{SECOND}", "Expenses:Dining", "!")])

    answer = updating.answer(ledger, "transactions", rows)

    # Nothing tells which of them is right, so neither gives the entry its half (w1/808).
    for number, row in enumerate(answer["rows"], start=1):
        assert row["status"] == "rejected"
        assert row["reason"] == (
            f"Row {number} changes the header of the entry at {ledger}:{HEADER} differently than row {3 - number}; "
            "give the flag, tags and narration on one of the two rows, or the same on both."
        )


def test_one_header_request_beside_a_bare_leg_row_writes_both(ledger: Path) -> None:
    rows = [
        {"id": f"{ledger}:{FIRST}", "account": "Expenses:Food", "flag": "*"},
        {"id": f"{ledger}:{SECOND}", "account": "Expenses:Dining"},
    ]

    answer = updating.answer(ledger, "transactions", {"rows": rows}, apply=True)

    assert [row["status"] for row in answer["rows"]] == ["ok", "ok"]
    assert _postings(ledger) == SPLIT
    assert _entry(ledger).flag == "*"


def test_two_rows_retargeting_one_posting_are_refused(tmp_path: Path) -> None:
    file = tmp_path / "main.bean"
    file.write_text(
        'option "operating_currency" "USD"\n'
        "2024-01-01 open Assets:Bank USD\n"
        "2024-01-01 open Expenses:Uncategorized USD\n"
        "2024-01-01 open Expenses:Food USD\n"
        "2024-01-01 open Expenses:Dining USD\n"
        '\n2024-01-06 ! "Shop"\n'
        "  Expenses:Uncategorized   6.00 USD\n"
        "  Assets:Bank\n"
    )
    # Line 9 is the bank leg: as an id it names the entry, whose one queue leg is line 8.
    rows = _rows([(f"{file}:8", "Expenses:Food", "*"), (f"{file}:9", "Expenses:Dining", "*")])

    answer = updating.answer(file, "transactions", rows)

    assert [row["status"] for row in answer["rows"]] == ["rejected", "rejected"]
    assert answer["rows"][1]["reason"] == (
        f"Row 2 moves Expenses:Uncategorized in the entry at {file}:7 to Expenses:Dining, and row 1 to Expenses:Food; "
        "keep one of them, or write the one for another account of the entry as OLD=NEW."
    )


def test_two_rows_naming_one_leg_are_told_to_keep_one(ledger: Path) -> None:
    accounts = ("Expenses:Uncategorized=Expenses:Food", "Expenses:Uncategorized=Expenses:Dining")
    rows = _rows([(f"{ledger}:{FIRST}", account, "*") for account in accounts])

    answer = updating.answer(ledger, "transactions", rows)

    assert [row["reason"] for row in answer["rows"]] == [
        f"Row 1 moves Expenses:Uncategorized in the entry at {ledger}:{HEADER} to Expenses:Food, and row 2 to "
        "Expenses:Dining; keep one of them.",
        f"Row 2 moves Expenses:Uncategorized in the entry at {ledger}:{HEADER} to Expenses:Dining, and row 1 to "
        "Expenses:Food; keep one of them.",
    ]


@pytest.mark.parametrize("whole", [0, 1])
def test_a_row_moving_every_leg_beside_a_row_for_one_is_told_the_leg_left(ledger: Path, whole: int) -> None:
    """Whichever comes first: the row for the one leg is written, as beside a bare row for the entry (w1/808)."""
    pair = [("c1", "Expenses:Uncategorized=Expenses:Food", "*"), (f"{ledger}:{SECOND}", "Expenses:Dining", "*")]
    rows = _rows(pair if whole == 0 else pair[::-1])

    answer = updating.answer(ledger, "transactions", rows, apply=False)

    assert [row["status"] for row in answer["rows"]] == (["rejected", "ok"] if whole == 0 else ["ok", "rejected"])
    assert f"name the leg to retarget by its own line as the id ({ledger}:{FIRST} for 6.00 USD)" in str(
        answer["rows"][whole]["reason"]
    )


def test_a_second_run_moves_no_leg_that_the_first_left(ledger: Path) -> None:
    """With the other leg gone from the holding account, `c1` would say which one it is for (w1/808)."""
    rows = _rows([(f"{ledger}:{FIRST}", "Expenses:Food", "*"), ("c1", "Expenses:Dining", "*")])
    with pytest.raises(protocol.LedgerError):
        updating.answer(ledger, "transactions", rows, apply=True)
    half = ledger.read_bytes()

    with pytest.raises(protocol.LedgerError) as caught:
        updating.answer(ledger, "transactions", rows, apply=True)

    assert ledger.read_bytes() == half
    assert caught.value.details[0].startswith(
        f"Row 2: The entry at {ledger}:{HEADER} posts to the holding account Expenses:Uncategorized once and row 1 "
        f"already names {ledger}:{FIRST}; name the leg to retarget by its own line as the id ({ledger}:{SECOND} for "
        "7.00 USD), since "
    )
    rows["rows"][1]["id"] = f"{ledger}:{SECOND}"
    answer = updating.answer(ledger, "transactions", rows, apply=True)
    assert [row["status"] for row in answer["rows"]] == ["unchanged", "ok"]
    assert _postings(ledger) == SPLIT
