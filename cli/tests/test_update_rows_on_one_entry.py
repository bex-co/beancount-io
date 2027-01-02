"""Two rows of a mapping change two accounts of one entry, by the one id that the statement gives (w1/808).

The second row was told to "merge them into one row", which no row can do. Rows
of one entry are now one change to it, read against the entry as it was before
the run: their order decides nothing, the same mapping run again changes
nothing, and two that go against each other are both refused with what to do.
"""

from __future__ import annotations

import itertools
import json
from pathlib import Path
from typing import Any

import pytest

from bea_engine import protocol
from bea_engine.ledger import updating
from tests.report_helpers import bea

ACCOUNTS = ["Assets:Checking USD", "Assets:Savings USD", "Liabilities:Card USD", "Equity:Opening"]
ACCOUNTS += [f"Expenses:{name}" for name in ("Dining", "Gifts", "Groceries", "Uncategorized")]
OPENS = 'option "operating_currency" "USD"\n' + "".join(f"2026-01-01 open {account}\n" for account in ACCOUNTS)
#: The line of the entry's header; its id is on the next one, its first posting on the one after.
HEADER = len(ACCOUNTS) + 3
FIRST, SECOND = HEADER + 2, HEADER + 3
CARD, GROCERIES = "Assets:Checking=Liabilities:Card", "Expenses:Dining=Expenses:Groceries"


def _entry(*legs: str, flag: str = "*", key: str = "ref") -> str:
    return f'\n2026-01-06 {flag} "Market"\n  {key}: "T-2"\n' + "".join(f"  {leg}\n" for leg in legs)


MARKET = _entry("Assets:Checking  -40.00 USD", "Expenses:Dining   40.00 USD", flag="!")


def _write(tmp_path: Path, text: str, name: str = "main.bean") -> Path:
    """A ledger at a path of its own: one process can read a rewritten path as it was before."""
    ledger = tmp_path / name
    ledger.write_text(text)
    return ledger


def _row(account: str, line: int | None = None, **more: Any) -> dict[str, Any]:
    """A row for the entry, or for one of its lines; `_run` puts the ledger's name before the line."""
    return {"id": "T-2" if line is None else f":{line}", "account": account, **more}


def _run(ledger: Path, *rows: dict[str, Any], apply: bool = True, at: Path | None = None) -> dict[str, Any]:
    """What the mapping answers, its refusal included."""
    named = [{**row, "id": f"{at or ledger}{row['id']}" if row["id"].startswith(":") else row["id"]} for row in rows]
    try:
        return updating.answer(ledger, "transactions", {"rows": named}, apply=apply)
    except protocol.LedgerError as exc:
        assert exc.result is not None
        return {**exc.result, "message": str(exc)}


def _statuses(answer: dict[str, Any]) -> list[str]:
    return [row["status"] for row in answer["rows"]]


def _accounts(ledger: Path) -> list[str]:
    return [line.split()[0] for line in ledger.read_text().split("\n")[FIRST - 1 :] if line.startswith("  ")]


def _bea(tmp_path: Path, *args: str) -> tuple[int, str]:
    done = bea(["--no-input", "--offline", "--file", "main.bean", *args], tmp_path)
    return done.returncode, done.stdout + done.stderr


def test_both_accounts_are_corrected_by_the_id_of_the_statement(tmp_path: Path) -> None:
    ledger = _write(tmp_path, OPENS + MARKET)
    (tmp_path / "fix.csv").write_text(f"id,account\nT-2,{CARD}\nT-2,{GROCERIES}\n")
    batch = ("update", "transactions", "--from", "fix.csv")

    code, text = _bea(tmp_path, *batch)
    assert code == 0
    assert [line.split(None, 3)[1:] for line in map(str.rstrip, text.splitlines()) if line[:2] in ("1 ", "2 ")] == [
        ["ok", "T-2", "account: Assets:Checking → Liabilities:Card"],
        ["ok", "T-2", "account: Expenses:Dining → Expenses:Groceries"],
    ]
    diff = text[text.index("+++ ") : text.index("Preview only.")]
    assert diff.count("@@ ") == 1
    code, out = _bea(tmp_path, "--json", *batch)
    preview = json.loads(out)["data"]
    assert ledger.read_text() == OPENS + MARKET

    code, text = _bea(tmp_path, *batch, "--apply")
    assert code == 0
    assert "Updated 2 of 2 rows (1 transaction)" in text
    assert diff in text
    # Aligned together: each row alone would put its amount where the other's account does not reach.
    after = ledger.read_text()
    assert after == OPENS + MARKET.replace(
        "  Assets:Checking  -40.00 USD\n  Expenses:Dining   40.00 USD\n",
        "  Liabilities:Card    -40.00 USD\n  Expenses:Groceries   40.00 USD\n",
    )
    assert [(row["status"], row["changes"]) for row in preview["rows"]] == [
        ("ok", ["account: Assets:Checking → Liabilities:Card"]),
        ("ok", ["account: Expenses:Dining → Expenses:Groceries"]),
    ]
    # Each row's own diff has its own line, as the batch writes it.
    assert [line for row in preview["rows"] for line in row["diff"].split("\n") if line.startswith("+  ")] == [
        "+  Liabilities:Card    -40.00 USD",
        "+  Expenses:Groceries   40.00 USD",
    ]

    code, text = _bea(tmp_path, *batch, "--apply")
    assert code == 0
    assert "No changes; every row is already up to date." in text
    code, out = _bea(tmp_path, "--json", *batch, "--apply")
    assert code == 0
    assert _statuses(json.loads(out)["data"]) == ["unchanged", "unchanged"]
    assert ledger.read_text() == after


@pytest.mark.parametrize("reverse", [False, True], ids=["in order", "reversed"])
@pytest.mark.parametrize("second", ["id", "header", "metadata", "own line", "other line"])
@pytest.mark.parametrize("key", ["import-id", "ref", "bank_id"])
def test_the_ids_of_the_two_rows_may_differ(tmp_path: Path, key: str, second: str, reverse: bool) -> None:
    ledger = _write(tmp_path, OPENS + MARKET.replace("ref:", f"{key}:"))
    lines = {"id": None, "header": HEADER, "metadata": HEADER + 1, "own line": SECOND, "other line": FIRST}
    rows = [_row(CARD), _row(GROCERIES, lines[second])][:: -1 if reverse else 1]

    preview = _run(ledger, *rows, apply=False)
    answer = _run(ledger, *rows)

    assert _statuses(answer) == ["ok", "ok"]
    assert (answer["rows"], answer["diff"]) == (preview["rows"], preview["diff"])
    assert _accounts(ledger) == ["Liabilities:Card", "Expenses:Groceries"]
    assert _statuses(_run(ledger, *rows)) == ["unchanged", "unchanged"]


@pytest.mark.parametrize("line", [None, SECOND])
def test_a_bare_account_moves_the_review_leg_beside_a_row_for_the_other_one(tmp_path: Path, line: int | None) -> None:
    review = _entry("Assets:Checking  -40.00 USD", "Expenses:Uncategorized", flag="!")
    ledger = _write(tmp_path, OPENS + 'include "sub/part.bean"\n')
    part = tmp_path / "sub" / "part.bean"
    part.parent.mkdir()
    part.write_text("\n" * (HEADER - 2) + review)
    rows = [_row("Expenses:Groceries", line, flag="*"), _row(CARD)]

    assert _statuses(_run(ledger, *rows, at=part)) == ["ok", "ok"]
    assert part.read_text().split("\n")[HEADER - 1 :] == [
        '2026-01-06 * "Market"',
        '  ref: "T-2"',
        "  Liabilities:Card  -40.00 USD",
        "  Expenses:Groceries",
        "",
    ]
    assert _statuses(_run(ledger, *rows, at=part)) == ["unchanged", "unchanged"]


@pytest.mark.parametrize(
    "fields",
    [
        pytest.param([{"flag": "*", "tags": ["food"], "narration": "Shop"}, {}], id="on one"),
        pytest.param([{"flag": "*", "tags": ["food"], "narration": "Shop"}] * 2, id="the same on both"),
    ],
)
def test_the_header_is_changed_once(tmp_path: Path, fields: list[dict[str, Any]]) -> None:
    ledger = _write(tmp_path, OPENS + MARKET)
    rows = [_row(CARD, **fields[0]), _row(GROCERIES, **fields[1])]

    answer = _run(ledger, *rows)

    assert _statuses(answer) == ["ok", "ok"]
    header = ["flag: ! → *", "tags: +food", "narration: 'Market' → 'Shop'"]
    assert [row["changes"][1:] for row in answer["rows"]] == [header, header if fields[1] else []]
    assert '\n2026-01-06 * "Shop" #food\n' in ledger.read_text()
    assert _accounts(ledger) == ["Liabilities:Card", "Expenses:Groceries"]
    assert _statuses(_run(ledger, *rows)) == ["unchanged", "unchanged"]


def test_a_row_for_the_flag_alone_stands_beside_one_for_the_account(tmp_path: Path) -> None:
    ledger = _write(tmp_path, OPENS + MARKET)
    rows = [_row(GROCERIES), {"id": "T-2", "flag": "*"}]

    assert _statuses(_run(ledger, *rows)) == ["ok", "ok"]
    assert '\n2026-01-06 * "Market"\n' in ledger.read_text()
    assert _statuses(_run(ledger, *rows)) == ["unchanged", "unchanged"]


@pytest.mark.parametrize(
    "fields",
    [
        pytest.param([{"flag": "*"}, {"flag": "!"}], id="flags"),
        pytest.param([{"tags": ["food"]}, {"tags": ["trip"]}], id="tags"),
        pytest.param([{"narration": "One"}, {"flag": "*"}], id="narration and flag"),
    ],
)
def test_two_headers_leave_the_entry_as_it_is(tmp_path: Path, fields: list[dict[str, Any]]) -> None:
    ledger = _write(tmp_path, OPENS + MARKET)
    rows = [_row(CARD, **fields[0]), _row(GROCERIES, **fields[1])]

    answer = _run(ledger, *rows)

    assert answer["message"] == "Updated 0 of 2 rows (0 transactions); 2 rows were rejected."
    assert [row["reason"] for row in answer["rows"]] == [
        f"Row {me} changes the header of the entry at {ledger}:{HEADER} differently than row {other}; give the flag, "
        "tags and narration on one of the two rows, or the same on both."
        for me, other in ((1, 2), (2, 1))
    ]
    assert ledger.read_text() == OPENS + MARKET


def test_two_headers_are_refused_though_one_row_is_wrong_by_itself(tmp_path: Path) -> None:
    """Once the first is corrected they would contradict each other, with the entry changed by then."""
    ledger = _write(tmp_path, OPENS + MARKET)

    answer = _run(ledger, _row("Expenses:Gifts=Assets:Savings", flag="!"), _row(GROCERIES, flag="*"))

    assert _statuses(answer) == ["rejected", "rejected"]
    assert answer["rows"][0]["reason"].startswith("Row 1: No posting to Expenses:Gifts in the entry at ")
    assert "differently than row 1" in answer["rows"][1]["reason"]


DOUBLED = _entry("Expenses:Dining  6.00 USD", "Expenses:Dining  7.00 USD", "Assets:Checking  -13.00 USD")


@pytest.mark.parametrize(
    ("entry", "accounts", "remedy"),
    [
        pytest.param(MARKET, (GROCERIES, "Expenses:Dining=Expenses:Gifts"), "keep one of them.", id="old=new"),
        pytest.param(
            MARKET.replace("Dining", "Uncategorized"),
            ("Expenses:Groceries", "Liabilities:Card"),
            "keep one of them, or write the one for another account of the entry as OLD=NEW.",
            id="bare",
        ),
        pytest.param(
            DOUBLED,
            (GROCERIES, "Expenses:Dining=Expenses:Gifts"),
            "keep one of them, or name each posting by its own line as the id ({ledger}:{first} for 6.00 USD, "
            "{ledger}:{second} for 7.00 USD).",
            id="two postings",
        ),
    ],
)
def test_one_posting_to_two_accounts_goes_to_neither(
    tmp_path: Path, entry: str, accounts: tuple[str, str], remedy: str
) -> None:
    ledger = _write(tmp_path, OPENS + entry)

    answer = _run(ledger, *map(_row, accounts))

    assert _statuses(answer) == ["rejected", "rejected"]
    old = "Expenses:Uncategorized" if "Uncategorized" in entry else "Expenses:Dining"
    new = [account.rpartition("=")[2] for account in accounts]
    remedy = remedy.format(ledger=ledger, first=FIRST, second=SECOND)
    for me, other in ((0, 1), (1, 0)):
        assert answer["rows"][me]["reason"] == (
            f"Row {me + 1} moves {old} in the entry at {ledger}:{HEADER} to {new[me]}, and row {other + 1} to "
            f"{new[other]}; {remedy}"
        )
    assert ledger.read_text() == OPENS + entry
    assert _statuses(_run(ledger, _row(accounts[1]))) == ["ok"]


def test_a_row_written_twice_is_told_so(tmp_path: Path) -> None:
    """Every row of one category reads alike but for its id, so the second one was probably meant for another entry."""
    ledger = _write(tmp_path, OPENS + MARKET)
    rows = [_row(GROCERIES, flag="*")] * 2
    for done in ("ok", "unchanged"):
        answer = _run(ledger, *rows)
        assert _statuses(answer) == [done, "rejected"]
        assert answer["rows"][1]["reason"].startswith(
            f"Row 2 repeats row 1 for the entry at {ledger}:{HEADER}; leave it out, or correct its id."
        )

    # Two rows that say the same of the posting, and not of the flag, do not repeat each other.
    ledger = _write(tmp_path, OPENS + MARKET, "agree.bean")
    rows = [_row(GROCERIES), _row(GROCERIES, flag="*"), _row(GROCERIES, SECOND)]
    assert _statuses(_run(ledger, *rows)) == ["ok", "ok", "ok"]
    assert _accounts(ledger) == ["Assets:Checking", "Expenses:Groceries"]
    assert _statuses(_run(ledger, *rows)) == ["unchanged"] * 3


@pytest.mark.parametrize("reverse", [False, True], ids=["in order", "reversed"])
@pytest.mark.parametrize(
    ("rows", "left"),
    [
        pytest.param(
            ["Assets:Checking=Expenses:Dining", "Expenses:Dining=Assets:Checking"],
            ["Expenses:Dining", "Assets:Checking"],
            id="swap",
        ),
        pytest.param(
            ["Assets:Checking=Expenses:Dining", "Expenses:Dining=Expenses:Groceries"],
            ["Expenses:Dining", "Expenses:Groceries"],
            id="chain",
        ),
        pytest.param(
            ["Assets:Checking=Liabilities:Card", "Expenses:Dining=Assets:Checking"],
            ["Liabilities:Card", "Assets:Checking"],
            id="chain backwards",
        ),
    ],
)
def test_rows_that_follow_one_another_are_refused_by_the_entrys_id_and_written_by_the_postings_lines(
    tmp_path: Path, rows: list[str], left: list[str], reverse: bool
) -> None:
    """Written by the entry's id, the same mapping run again would move a posting a second time."""
    ledger = _write(tmp_path, OPENS + MARKET)
    order = [1, 0] if reverse else [0, 1]
    answer = _run(ledger, *(_row(rows[place]) for place in order))

    assert _statuses(answer) == ["rejected", "rejected"]
    numbers = {place: order.index(place) + 1 for place in (0, 1)}
    told = {
        numbers[0]: f"{ledger}:{FIRST} for -40.00 USD in row {numbers[0]}",
        numbers[1]: f"{ledger}:{SECOND} for 40.00 USD in row {numbers[1]}",
    }
    for place in (0, 1):
        assert answer["rows"][numbers[place] - 1]["reason"] == (
            f"Row {numbers[place]} ({rows[place]}) goes against row {numbers[1 - place]} ({rows[1 - place]}) on the "
            f"entry at {ledger}:{HEADER}: the same mapping run again would move a posting once more. Name each posting "
            f"by its own line as the id: {told[1]}, {told[2]}."
        )
    assert ledger.read_text() == OPENS + MARKET

    # Alone, the first two would put the entry on one account, where it cancels out (w1/801).
    lines = [_row(rows[place], FIRST + place) for place in order]
    assert _statuses(_run(ledger, *lines)) == ["ok", "ok"]
    assert _accounts(ledger) == left
    assert _statuses(_run(ledger, *lines)) == ["unchanged", "unchanged"]
    assert _accounts(ledger) == left


@pytest.mark.parametrize("reverse", [False, True], ids=["in order", "reversed"])
def test_a_row_for_an_account_that_only_the_other_row_brings_is_no_second_step(tmp_path: Path, reverse: bool) -> None:
    """The first run would leave the posting at Groceries and the second one would take it on to Gifts."""
    ledger = _write(tmp_path, OPENS + MARKET)
    rows = [_row(GROCERIES), _row("Expenses:Groceries=Expenses:Gifts")][:: -1 if reverse else 1]
    first, second = (2, 1) if reverse else (1, 2)

    answer = _run(ledger, *rows)

    assert _statuses(answer) == ["rejected", "rejected"]
    assert answer["rows"][first - 1]["reason"] == (
        f"Row {first} moves Expenses:Dining in the entry at {ledger}:{HEADER} to Expenses:Groceries, and row {second} "
        "(Expenses:Groceries=Expenses:Gifts) would move it on when the same mapping runs again; write one row with the "
        "account it ends at: Expenses:Dining=Expenses:Gifts."
    )
    assert answer["rows"][second - 1]["reason"].startswith(
        f"Row {second}: No posting to Expenses:Groceries in the entry at {ledger}:{HEADER}; it posts to "
    )
    assert ledger.read_text() == OPENS + MARKET


@pytest.mark.parametrize("reverse", [False, True], ids=["in order", "reversed"])
def test_a_finished_row_stays_finished_whichever_comes_first(tmp_path: Path, reverse: bool) -> None:
    moved = MARKET.replace("Dining  ", "Groceries")
    ledger = _write(tmp_path, OPENS + moved)
    rows = [_row(GROCERIES), _row("Expenses:Groceries=Expenses:Gifts")][:: -1 if reverse else 1]

    answer = _run(ledger, *rows)

    assert _statuses(answer) == (["rejected", "unchanged"] if reverse else ["unchanged", "rejected"])
    assert "; keep one of the two rows." in answer["rows"][0 if reverse else 1]["reason"]
    assert ledger.read_text() == OPENS + moved


def test_a_finished_row_that_another_row_keeps_so_is_no_hindrance(tmp_path: Path) -> None:
    """The posting at Groceries moves on, and another one takes its place there: a second run finds all three done."""
    legs = ("Assets:Checking  -41.00 USD", "Expenses:Dining  40.00 USD", "Expenses:Groceries  1.00 USD")
    ledger = _write(tmp_path, OPENS + _entry(*legs))
    rows = [
        _row("Assets:Savings=Expenses:Groceries"),
        _row(GROCERIES, SECOND),
        _row("Expenses:Groceries=Expenses:Gifts", SECOND + 1),
    ]

    for apply, expected in ((False, ["unchanged", "ok", "ok"]), (True, ["unchanged", "ok", "ok"])):
        assert _statuses(_run(ledger, *rows, apply=apply)) == expected
    assert _accounts(ledger) == ["Assets:Checking", "Expenses:Groceries", "Expenses:Gifts"]
    assert _statuses(_run(ledger, *rows)) == ["unchanged"] * 3


def test_a_third_row_waits_where_it_would_change_what_two_refused_ones_do(tmp_path: Path) -> None:
    """With the card's posting in the review account too, the row by its line would no longer contradict the other."""
    legs = ("Expenses:Uncategorized  6.00 USD", "Liabilities:Card  -50.00 USD", "Assets:Savings  44.00 USD")
    ledger = _write(tmp_path, OPENS + _entry(*legs))
    before = ledger.read_bytes()
    rows = [
        _row("Assets:Checking", SECOND),
        _row("Assets:Savings"),
        _row("Liabilities:Card=Expenses:Uncategorized", SECOND),
    ]

    for order in itertools.permutations(rows):
        answer = _run(ledger, *order)
        assert _statuses(answer) == ["rejected"] * 3
        assert ledger.read_bytes() == before
        assert answer["rows"][order.index(rows[2])]["reason"].endswith(
            "which are rejected: the same mapping run again would move a posting once more. Correct the rejected rows "
            "first."
        )


@pytest.mark.parametrize("apply", [False, True], ids=["preview", "apply"])
def test_half_a_correction_says_so_and_is_finished_by_the_corrected_mapping(tmp_path: Path, apply: bool) -> None:
    ledger = _write(tmp_path, OPENS + MARKET)
    rows = [_row("Expenses:Dining=Expenses:Nope", flag="*"), _row(CARD, flag="*")]

    answer = _run(ledger, *rows, apply=apply)

    assert _statuses(answer) == ["rejected", "ok"]
    assert answer["rows"][0]["reason"] == (
        "Row 1: The change would leave the ledger invalid. Row 2 of the same entry is written without it: correct this "
        "row and run the same mapping again."
    )
    assert "Expenses:Nope" in answer["rows"][0]["details"][0]
    if not apply:
        return
    assert answer["message"] == "Updated 1 of 2 rows (1 transaction); 1 row was rejected."
    assert _accounts(ledger) == ["Liabilities:Card", "Expenses:Dining"]

    rows[0]["account"] = GROCERIES
    assert _statuses(_run(ledger, *rows)) == ["ok", "unchanged"]
    assert _accounts(ledger) == ["Liabilities:Card", "Expenses:Groceries"]
    assert _statuses(_run(ledger, *rows)) == ["unchanged", "unchanged"]


#: The assertion on Assets:Checking holds before the two rows and after them, and not after one alone.
ASSERTED = _entry("Assets:Checking  -40.00 USD", "Assets:Savings  -40.00 USD", "Expenses:Dining  80.00 USD")
ASSERTION = "\n2026-02-01 balance Assets:Checking  -40.00 USD\n"


@pytest.mark.parametrize("bad", ["Expenses:Dining=Expenses:Nope", "Assets:Checking=Assets:Savings"])
@pytest.mark.parametrize("reverse", [False, True], ids=["in order", "reversed"])
def test_rows_that_hold_only_as_a_pair_are_written_as_one(tmp_path: Path, bad: str, reverse: bool) -> None:
    """Each alone breaks the assertion on Assets:Checking; a wrong row between them does not split them."""
    other = _entry("Assets:Checking  -7.00 USD", "Expenses:Dining  7.00 USD").replace("T-2", "T-3")
    ledger = _write(tmp_path, OPENS + ASSERTED + other + ASSERTION.replace("-40.00", "-47.00"))
    pair = [_row(CARD, FIRST), _row("Assets:Savings=Assets:Checking", SECOND)][:: -1 if reverse else 1]
    for row in pair:
        assert _statuses(_run(ledger, row, apply=False)) == ["rejected"]

    answer = _run(ledger, pair[0], {"id": "T-3", "account": bad}, pair[1])

    assert _statuses(answer) == ["ok", "rejected", "ok"]
    assert answer["message"] == "Updated 2 of 3 rows (1 transaction); 1 row was rejected."
    assert _accounts(ledger)[:3] == ["Liabilities:Card", "Assets:Checking", "Expenses:Dining"]


def test_a_row_that_needs_a_wrong_partner_says_which(tmp_path: Path) -> None:
    ledger = _write(tmp_path, OPENS + ASSERTED + ASSERTION)
    rows = [_row("Assets:Checking=Liabilities:Crad", FIRST), _row("Assets:Savings=Assets:Checking", SECOND)]

    answer = _run(ledger, *rows)

    assert _statuses(answer) == ["rejected", "rejected"]
    # The assertion fails for the second row only as long as the first one is wrong.
    assert answer["rows"][0]["reason"] == "Row 1: The change would leave the ledger invalid."
    assert any("Liabilities:Crad" in line for line in answer["rows"][0]["details"])
    assert answer["rows"][1]["reason"] == (
        "Row 2: not valid without row 1, which is rejected: The change would leave the ledger invalid."
    )
    assert any("Balance failed for 'Assets:Checking'" in line for line in answer["rows"][1]["details"])
    assert ledger.read_text() == OPENS + ASSERTED + ASSERTION

    rows[0] = _row(CARD, FIRST)
    assert _statuses(_run(ledger, *rows)) == ["ok", "ok"]


def test_a_move_that_cancels_out_without_a_wrong_partner_says_which(tmp_path: Path) -> None:
    ledger = _write(tmp_path, OPENS + MARKET)
    rows = [_row("Assets:Checking=Expenses:Dining", FIRST), _row("Expenses:Dinig=Expenses:Groceries", SECOND)]

    answer = _run(ledger, *rows)

    assert _statuses(answer) == ["rejected", "rejected"]
    assert answer["rows"][0]["reason"].startswith(
        f"Row 1: not valid without row 2, which is rejected: The entry at {ledger}:{HEADER} already posts to "
        "Expenses:Dining; moving Assets:Checking there leaves every posting on Expenses:Dining"
    )
    assert ledger.read_text() == OPENS + MARKET


def test_a_third_row_is_at_fault_and_the_pair_beside_it_is_written(tmp_path: Path) -> None:
    """Leaving one out tells which: the two that hold only as a pair are not tried one by one."""
    ledger = _write(tmp_path, OPENS + ASSERTED + ASSERTION)
    rows = [
        _row("Expenses:Dining=Expenses:Nope"),
        _row(CARD, FIRST),
        _row("Assets:Savings=Assets:Checking", SECOND),
    ]

    answer = _run(ledger, *rows)

    assert _statuses(answer) == ["rejected", "ok", "ok"]
    assert answer["rows"][0]["reason"].endswith(
        " Row 2 and row 3 of the same entry are written without it: correct this row and run the same mapping again."
    )
    assert _accounts(ledger) == ["Liabilities:Card", "Assets:Checking", "Expenses:Dining"]


def test_rows_that_the_ledger_refuses_only_together_are_both_refused(tmp_path: Path) -> None:
    """Each is fine alone, and its place in the mapping does not say that the first is the right one."""
    legs = ("Expenses:Dining  10.00 USD", "Expenses:Gifts  10.00 EUR @ 1.00 USD", "Equity:Opening  -20.00 USD")
    plugin = 'plugin "beancount.plugins.onecommodity" "^Expenses:Groceries$"\n'
    ledger = _write(tmp_path, OPENS + _entry(*legs) + plugin)
    rows = [_row(GROCERIES), _row("Expenses:Gifts=Expenses:Groceries")]

    answer = _run(ledger, *rows)

    assert _statuses(answer) == ["rejected", "rejected"]
    for me, other in ((1, 2), (2, 1)):
        assert answer["rows"][me - 1]["reason"] == (
            f"Row {me}: fails together with row {other}, so neither is written: The change would leave the ledger "
            "invalid."
        )
        assert answer["rows"][me - 1]["details"]
    assert ledger.read_text() == OPENS + _entry(*legs) + plugin
    assert _statuses(_run(ledger, rows[1])) == ["ok"]


def test_a_pair_that_fails_beside_another_entry_names_that_one(tmp_path: Path) -> None:
    """Each alone breaks the assertion on Assets:Checking, which is not what stops the pair here."""
    other = _entry("Expenses:Gifts  -20.00 USD", "Expenses:Groceries  20.00 USD").replace("T-2", "T-3")
    limit = "2026-02-01 balance Liabilities:Card  0.00 ~ 45 USD\n"
    ledger = _write(tmp_path, OPENS + ASSERTED + other + ASSERTION + limit)
    pair = [_row(CARD, FIRST), _row("Assets:Savings=Assets:Checking", SECOND)]
    assert _statuses(_run(ledger, *pair, apply=False)) == ["ok", "ok"]

    answer = _run(ledger, {"id": "T-3", "account": "Expenses:Gifts=Liabilities:Card"}, *pair)

    assert _statuses(answer) == ["ok", "rejected", "rejected"]
    for me, other in ((2, 3), (3, 2)):
        assert answer["rows"][me - 1]["reason"] == (
            f"Row {me}: valid together with row {other}, but fails together with row 1, which is kept: "
            "The change would leave the ledger invalid."
        )


LOTS = (
    OPENS
    + "2026-01-01 open Assets:Alpha\n2026-01-01 open Assets:Beta\n2026-01-01 open Assets:Gamma\n"
    + '2026-01-02 * "Opening"\n  Assets:Alpha  100 ACME {60.00 USD, 2025-03-03}\n'
    + "  Assets:Beta  100 ACME {60.00 USD, 2025-03-03}\n  Equity:Opening\n"
)


@pytest.mark.parametrize(
    ("legs", "rows", "written"),
    [
        pytest.param(
            ("Assets:Beta  10 VTI {250.00 USD}", "Assets:Checking  -2500.00 USD"),
            ("Assets:Beta=Assets:Alpha", "Assets:Checking=Assets:Savings"),
            True,
            id="a purchase and its cash",
        ),
        pytest.param(
            ("Assets:Beta  -100 ACME {60.00 USD, 2025-03-03}", "Assets:Gamma  200 ACME {30.00 USD, 2025-03-03}"),
            ("Assets:Beta=Assets:Alpha", "Assets:Gamma=Assets:Alpha"),
            True,
            id="a split, which leaves something",
        ),
        pytest.param(
            ("Assets:Beta  -100 ACME {60.00 USD, 2025-03-03}", "Assets:Gamma  100 ACME {60.00 USD, 2025-03-03}"),
            ("Assets:Beta=Assets:Alpha", "Assets:Gamma=Assets:Alpha"),
            False,
            id="a transfer, which cancels out",
        ),
        pytest.param(
            ("Assets:Beta  -100 ACME {60.00 USD}", "Assets:Gamma  100 ACME {60.00 USD, 2025-03-03}"),
            ("Assets:Beta=Assets:Alpha", "Assets:Gamma=Assets:Alpha"),
            False,
            id="a transfer whose lot only the load finds",
        ),
    ],
)
def test_two_legs_with_lots(tmp_path: Path, legs: tuple[str, str], rows: tuple[str, str], written: bool) -> None:
    ledger = _write(tmp_path, LOTS + _entry(*legs))

    answer = _run(ledger, *map(_row, rows))

    moved = [line.split()[0] for line in ledger.read_text().split("\n")[-3:-1]]
    if written:
        assert _statuses(answer) == ["ok", "ok"]
        assert moved == [row.rpartition("=")[2] for row in rows]
        assert _statuses(_run(ledger, *map(_row, rows))) == ["unchanged", "unchanged"]
        return
    assert moved == [row.partition("=")[0] for row in rows]
    for me, other in ((1, 2), (2, 1)):
        reason = answer["rows"][me - 1]["reason"]
        assert reason.startswith(f"Row {me}: fails together with row {other}, so neither is written: The entry at ")
        assert "moved from Assets:Beta and Assets:Gamma to Assets:Alpha leaves every posting on Assets:Alpha" in reason
