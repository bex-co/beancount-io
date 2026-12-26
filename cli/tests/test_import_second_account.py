"""A second account at the same bank, whose first export has a row that the first account has too (w1/753).

Both were charged one monthly fee. The rows before it printed `bea add open … --date` with the day after the fee, which
helped none of them, and the next advice was to delete the fee from the file. An account in use is no account that this
one replaced, whatever one row says. The rows of a card that was replaced (w1/751) are still not booked twice.
"""

from __future__ import annotations

import random
import re
import shlex
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest

from bea_engine import importing
from tests.conftest import write_ofx
from tests.test_import_replaced_account import (
    BLOCKED,
    CARD,
    FEBRUARY,
    FIRST,
    FOOD,
    HELD,
    LAST,
    NEW,
    Book,
    entry,
    moved,
)
from tests.test_import_replaced_account import book as book

CHECKING, SECOND, THIRD = "Assets:Checking", "Assets:Second", "Assets:Third"
#: Every account but the one that a test imports to.
LEDGER = f"""option "operating_currency" "USD"
2026-01-01 open {CHECKING} USD
2026-01-01 open {CARD} USD
2026-01-01 open {FOOD}
"""
FEE = "2026-02-28,MONTHLY FEE,-5.00"
RENT, PHONE, PAYROLL = "2026-02-02,RENT,-600.00", "2026-02-18,PHONE,-30.00", "2026-02-13,PAYROLL,2500.00"
FIRST_ACCOUNT = [RENT, PAYROLL, PHONE, FEE]
DEPOSIT, ELECTRIC, WATER = "2026-02-03,DEPOSIT,300.00", "2026-02-10,ELECTRIC,-80.00", "2026-02-17,WATER,-41.00"
SECOND_ACCOUNT = [DEPOSIT, ELECTRIC, WATER, FEE]


def preview(book: Book, source: str, account: str, duplicates: str = "review", apply: bool = False) -> dict[str, Any]:
    """An import in this process."""
    mapping = "date=Date,narration=Description,amount=Amount"
    return importing.answer(
        book.ledger, book.folder / source, csv_mapping=mapping, csv_account=account, duplicates=duplicates, apply=apply
    )


def obey(book: Book, reason: str, account: str) -> None:
    """Do what a blocked row says, to the letter."""
    if printed := re.search(rf"Run: bea (?:--file \S+ )?add open --account {account} --date (\S+) -c USD\.", reason):
        book.ledger.write_text(f"{book.ledger.read_text()}{printed[1]} open {account} USD\n")
        return
    told = re.search(r"[Rr]e-date (?:that open|the open of that account \(at \S+\)) to (\S+) or earlier", reason)
    assert told is not None, reason
    (holds,) = [path for path in book.folder.glob("*.bean") if f"open {account} USD" in path.read_text()]
    holds.write_text(re.sub(rf"\S+ open {account} USD", f"{told[1]} open {account} USD", holds.read_text()))


def follow(book: Book, source: str, account: str = SECOND, duplicates: str = "review", pick: int = 0) -> dict[str, Any]:
    """Obey one blocked row after the other until none is left, and answer with that preview."""
    met: list[str] = []
    for _ in range(4):
        data = preview(book, source, account, duplicates)
        blocked = [row for row in data["rows"] if row["status"] == BLOCKED]
        for row in blocked:
            days = re.findall(r"(?:--date|open to|\) to) (\d{4}-\d\d-\d\d)", row["reason"])
            assert days and max(days) <= row["date"], row["reason"]
        if not blocked:
            return data
        reason = re.sub(r"\(at \S+\)", "", blocked[pick]["reason"])
        assert reason not in met, "the row is blocked for the reason it was before"
        met.append(reason)
        obey(book, blocked[pick]["reason"], account)
    raise AssertionError(met)


def statuses(data: dict[str, Any]) -> list[str]:
    return [row["status"] for row in data["rows"]]


def posted(*rows: str) -> list[str]:
    """What the rows of an export are on their account, as `Book.amounts` answers."""
    return sorted(f"{row[:10]} {row.rsplit(',', 1)[1]}" for row in rows)


def settled(book: Book, account: str, *rows: str) -> None:
    """Every row of the bank is in the books once, and the balance is the bank's."""
    assert sorted(book.amounts(account)) == posted(*rows)
    assert book.owed(account) == sum(Decimal(row.rsplit(",", 1)[1]) for row in rows)


def set_up(book: Book, *rows: str, account: str = CHECKING, more: str = "") -> None:
    """A ledger with the first account's month."""
    book.write(LEDGER + more)
    preview(book, book.export(*rows, name="first.csv"), account, "include", apply=True)


# --- one row that both accounts have


def test_the_first_import_of_a_second_account(book: Book) -> None:
    """Each command as it is printed, by the program itself."""
    book.write(LEDGER).apply(book.export(*FIRST_ACCOUNT, name="checking.csv"), account=CHECKING)
    source = book.export(*SECOND_ACCOUNT, name="second.csv")

    rows = book.rows(source, account=SECOND)

    assert [row["status"] for row in rows] == [BLOCKED] * 4
    command = f"bea add open --account {SECOND} --date 2026-02-03 -c USD"
    said = f"Account '{SECOND}' is not open. Run: {command}."
    alike = f"The entry {book.at('MONTHLY FEE')} on {CHECKING} was imported from a row with this date, description and"
    assert [row["reason"] for row in rows[:3]] == [said] * 3
    assert rows[3]["reason"] == (
        f"{said} {alike} amount. If {SECOND} replaced {CHECKING}, close {CHECKING} before the import."
    )

    book.bea(*shlex.split(command)[1:])
    data = book.apply(source, account=SECOND)

    assert (data["written"], data["possible_duplicates"]) == (4, 0)
    settled(book, SECOND, *SECOND_ACCOUNT)
    note = (
        f"Row 4 is new. {alike} amount. If {SECOND} replaced {CHECKING}, the two are one transaction: close {CHECKING} "
        "before the import, or delete what was written for this one."
    )
    assert note in data["notes"]
    # It is asked once: the next month has a fee on both again, and a coffee.
    march = ["2026-03-07,COFFEE,-4.50", "2026-03-31,MONTHLY FEE,-5.00"]
    book.apply(book.export(FEE, "2026-03-02,GYM,-25.00", *march, name="checking.csv"), account=CHECKING)
    data = book.apply(book.export(FEE, *march, name="second.csv"), account=SECOND)
    assert data["written"] == 2 and not any(CHECKING in note for note in data["notes"])


INTEREST = ["2026-01-31,INTEREST,0.01", "2026-02-28,INTEREST,0.01", "2026-03-31,INTEREST,0.01"]
#: The first account's file and the second one's. The equal rows are ordinary, and none of them is the first account's.
ORDINARY: dict[str, tuple[list[str], list[str]]] = {
    "a fee": (FIRST_ACCOUNT, SECOND_ACCOUNT),
    "newest first": (FIRST_ACCOUNT, SECOND_ACCOUNT[::-1]),
    "a fee that is all the first account has": ([FEE], ["2026-02-27,DEPOSIT,300.00", FEE]),
    "a fee that is all both have": ([FEE], [FEE]),
    "the fee comes first": (["2026-02-01,FEE,-5.00", PHONE], ["2026-02-01,FEE,-5.00", DEPOSIT, WATER]),
    "two fees of one amount": ([PHONE, FEE, FEE], [DEPOSIT, FEE, FEE]),
    "a fee every month": ([FEE, "2026-03-31,MONTHLY FEE,-5.00"], [FEE, "2026-03-31,MONTHLY FEE,-5.00", DEPOSIT]),
    "interest every month, with the month": (
        ["2026-01-31,INTEREST JAN,0.01", "2026-02-28,INTEREST FEB,0.01"],
        ["2026-01-31,INTEREST JAN,0.01", "2026-02-28,INTEREST FEB,0.01"],
    ),
    "interest is all there is": (INTEREST, INTEREST),
    "rent and a fee beside a purchase of its own": ([RENT, PHONE, FEE], [DEPOSIT, RENT, WATER, FEE]),
    "rent, a fee and interest beside two": (
        [RENT, PHONE, PAYROLL, FEE, INTEREST[1]],
        [RENT, DEPOSIT, FEE, INTEREST[1]],
    ),
    "rent, and a fee on another day": ([RENT, "2026-02-27,MONTHLY FEE,-5.00"], [RENT, DEPOSIT, FEE]),
    "two amounts in other words": ([RENT, FEE], ["2026-02-02,LOAN 77,-600.00", DEPOSIT, "2026-02-28,PARKING,-5.00"]),
}


@pytest.mark.parametrize("case", ORDINARY)
@pytest.mark.parametrize("opened", ["never", "late", "included"])
@pytest.mark.parametrize("first", [CHECKING, CARD])
def test_an_ordinary_row_on_both_accounts(book: Book, case: str, opened: str, first: str) -> None:
    """Whoever does as the rows say has every row of the second account once, whatever the first one is."""
    theirs, ours = ORDINARY[case]
    set_up(book, *theirs, account=first)
    before = book.amounts(first)
    late = f"2026-12-25 open {SECOND} USD\n"
    if opened == "late":
        book.ledger.write_text(book.ledger.read_text() + late)
    elif opened == "included":
        (book.folder / "opens.bean").write_text(late)
        book.ledger.write_text(f'{book.ledger.read_text()}include "opens.bean"\n')
    source = book.export(*ours, name="second.csv")
    if opened != "never":
        for row in preview(book, source, SECOND)["rows"]:
            assert "repeats rows of" not in row["reason"] and "deleting" not in row["reason"]
            if row["status"] == HELD and "on " + first in row["reason"]:
                # The open that somebody dated says that there was no account yet, so this one is asked about.
                obey(book, row["reason"], SECOND)

    data = follow(book, source)

    # Two equal rows of one file are asked about as such, which is nothing new.
    asked = [row["reason"] for row in data["rows"] if row["status"] == HELD]
    assert all("of this import" in reason for reason in asked) and len(asked) == len(ours) - len(set(ours))
    preview(book, source, SECOND, duplicates="include", apply=True)
    settled(book, SECOND, *ours)
    assert book.amounts(first) == before


@pytest.mark.parametrize("duplicates", ["skip", "include"])
def test_the_choices_leave_nothing_out(book: Book, duplicates: str) -> None:
    """`skip` left the fee out: it was in no account, and the balance was off by it."""
    set_up(book, *FIRST_ACCOUNT)
    source = book.export(*SECOND_ACCOUNT, name="second.csv")

    follow(book, source, duplicates=duplicates, pick=-1)

    assert preview(book, source, SECOND, duplicates, apply=True)["written"] == 4
    settled(book, SECOND, *SECOND_ACCOUNT)


def test_three_accounts_with_one_fee_each(book: Book) -> None:
    """The third account's fee is on two others, its rent on one and a coffee on the other."""
    coffee = "2026-02-05,COFFEE,-4.50"
    set_up(book, *FIRST_ACCOUNT)
    for account, rows in ((SECOND, [coffee, *SECOND_ACCOUNT]), (THIRD, [RENT, coffee, WATER, FEE])):
        source = book.export(*rows, name="next.csv")
        assert statuses(follow(book, source, account)) == ["new"] * len(rows)
        preview(book, source, account, apply=True)
        settled(book, account, *rows)


def test_the_open_that_the_wrong_advice_asked_for(book: Book) -> None:
    """It is dated after every row. The fee is asked about, which says nothing about the other rows."""
    set_up(book, *FIRST_ACCOUNT, more=f"2026-03-01 open {SECOND} USD\n")

    rows = preview(book, book.export(*SECOND_ACCOUNT, name="second.csv"), SECOND)["rows"]

    assert [row["status"] for row in rows] == [BLOCKED, BLOCKED, BLOCKED, HELD]
    redate = "Re-date that open to 2026-02-03 or earlier."
    assert all(row["reason"].endswith(f"after this row's {row['date']}. {redate}") for row in rows[:3])
    assert rows[3]["reason"].endswith(
        f"so it may be this row: --duplicates skip leaves it out. If it is a separate transaction of {SECOND}, re-date "
        f"the open of that account ({book.at('open ' + SECOND)}) to 2026-02-03 or earlier."
    )
    assert statuses(follow(book, "second.csv")) == ["new"] * 4


def test_an_older_file_after_the_first_one(book: Book) -> None:
    """The `open` has the day of the first row of March, so it does not say that there was no account in February."""
    set_up(book, *FIRST_ACCOUNT)
    march = "2026-03-04,GYM,-25.00"
    follow(book, book.export(march, name="march.csv"))
    preview(book, "march.csv", SECOND, apply=True)
    source = book.export(*SECOND_ACCOUNT, march, name="second.csv")

    rows = preview(book, source, SECOND)["rows"]

    assert [row["status"] for row in rows] == [*[BLOCKED] * 4, "duplicate"]
    assert rows[3]["reason"].endswith(
        f"Re-date that open to 2026-02-03 or earlier. The entry {book.at('MONTHLY FEE')} on {CHECKING} was imported "
        f"from a row with this date, description and amount. If {SECOND} replaced {CHECKING}, close {CHECKING} before "
        "the import."
    )
    assert statuses(follow(book, source, pick=-1)) == [*["new"] * 4, "duplicate"]
    data = preview(book, source, SECOND, apply=True)
    settled(book, SECOND, *SECOND_ACCOUNT, march)
    assert not any("If" in note for note in data["notes"])


@pytest.mark.parametrize("meta", ['import-id: "x"', ""])
@pytest.mark.parametrize(("sum_", "since"), [("300.00", [PHONE, FEE]), ("2400.00", [PHONE, FEE]), ("300.00", [])])
def test_an_account_that_begins_with_money_from_the_first(book: Book, sum_: str, since: list[str], meta: str) -> None:
    """A part of checking's balance moved, as with an account split in two, but checking kept most or is in use."""
    first = ["2026-02-02,PAYROLL,2500.00", "2026-02-05,FEE,-5.00", *since]
    set_up(book, *first, more=f"2026-02-10 open {SECOND} USD\n")
    legs = f"{CHECKING}  -{sum_} USD", f"{SECOND}  {sum_} USD"
    book.ledger.write_text(book.ledger.read_text() + entry("2026-02-10", "To second", *legs, meta=meta))
    rows = ["2026-02-04,DEPOSIT,50.00", "2026-02-05,FEE,-5.00", WATER, FEE]
    source = book.export(*rows, name="second.csv")

    shown = preview(book, source, SECOND)["rows"]
    for row in shown:
        assert "balance" not in (row["reason"] or "") and "deleting" not in (row["reason"] or "")
    # Typed, it says that somebody opened the account on that day, so the fee before it is a question.
    assert shown[1]["status"] == (BLOCKED if meta else HELD)
    if not meta:
        obey(book, shown[1]["reason"], SECOND)

    data = follow(book, source)
    assert statuses(data) == ["new"] * 4
    assert not any("moved" in note for note in data["notes"])
    preview(book, source, SECOND, apply=True)
    settled(book, SECOND, f"2026-02-10,TO SECOND,{sum_}", *rows)


def test_a_replaced_account_beside_one_that_paid_into_the_new_one(book: Book) -> None:
    """Checking's transfer came on the same day, and says nothing of whose rows the file lists."""
    tea = "2026-01-20,TEA,-3.00"
    set_up(book, FIRST, LAST, account=SECOND, more=f"2026-01-01 open {SECOND} USD\n2026-02-01 open {THIRD} USD\n")
    preview(book, book.export(PAYROLL, FEE, name="checking.csv"), CHECKING, apply=True)
    owed = book.owed(SECOND)
    whole = entry("2026-02-01", "New number", f"{SECOND}  {-owed} USD", f"{THIRD}  {owed} USD")
    part = entry("2026-02-01", "Top up", f"{CHECKING}  -100.00 USD", f"{THIRD}  100.00 USD")
    book.ledger.write_text(book.ledger.read_text() + whole + part)

    rows = preview(book, book.export(FIRST, LAST, tea, name="third.csv"), THIRD)["rows"]

    assert [row["status"] for row in rows] == [HELD, HELD, BLOCKED]
    assert f"No entry on {SECOND} is this row." in rows[2]["reason"] and CHECKING not in rows[2]["reason"]


def test_ofx_numbers_the_rows_of_each_account_alike(
    book: Book, monkeypatch: pytest.MonkeyPatch, beangulp_engine: str
) -> None:
    """A FITID is of one account only: the fee is the first row of its day on both, and has the same one."""
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    fee = ("DEBIT", "20260228", "-5.00", "202602281", "MONTHLY FEE", None)
    mine = [("DEBIT", "20260218", "-30.00", "202602181", "PHONE", None), fee]
    ours = [("DEBIT", "20260217", "-41.00", "202602171", "WATER", None), fee]
    write_ofx(book.folder / "first.qfx", mine, acctid="CHK-1")
    write_ofx(book.folder / "second.qfx", ours, acctid="CHK-2")
    book.write(LEDGER).apply("first.qfx", account=CHECKING)

    water, charged = book.rows("second.qfx", account=SECOND)

    command = f"bea add open --account {SECOND} --date 2026-02-17 -c USD"
    assert water["reason"] == f"Account '{SECOND}' is not open. Run: {command}."
    assert (charged["status"], f"Run: {command}." in charged["reason"]) == (BLOCKED, True)
    book.bea(*shlex.split(command)[1:])
    assert book.apply("second.qfx", account=SECOND)["written"] == 2
    settled(book, SECOND, WATER, FEE)


# --- more than chance: every entry of an account in use, in two amounts


SHARED = [RENT, FEE]


@pytest.mark.parametrize("opened", ["never", "late"])
def test_two_accounts_that_share_the_rent_and_a_fee(book: Book, opened: str) -> None:
    """The first account has nothing else, so it looks like one that was replaced. Both answers are told."""
    set_up(book, *SHARED, more=f"2026-03-05 open {SECOND} USD\n" if opened == "late" else "")
    rows = [RENT, DEPOSIT, WATER, FEE]
    source = book.export(*rows, name="second.csv")

    held = preview(book, source, SECOND)["rows"]

    assert [row["status"] for row in held] == [HELD, BLOCKED, BLOCKED, HELD]
    redate = ""
    if opened == "late":
        redate = f"re-date the open of that account ({book.at('open ' + SECOND)}) to 2026-02-02 or earlier, and "
    for row in (held[0], held[3]):
        assert row["reason"].endswith(
            f"so it may be this row. second.csv repeats rows of {CHECKING}: leave them out with --duplicates skip. If "
            f"they are {SECOND}'s own, {redate}--duplicates include writes them."
        )

    # They are its own: the printed day is the first of all the rows.
    assert statuses(follow(book, source, duplicates="include")) == [HELD, "new", "new", HELD]
    preview(book, source, SECOND, duplicates="include", apply=True)
    settled(book, SECOND, *rows)
    # From then on both accounts are known to have such rows.
    march = [RENT.replace("-02-", "-03-"), FEE.replace("-02-28", "-03-31")]
    preview(book, book.export(*march, name="first.csv"), CHECKING, apply=True)
    assert statuses(preview(book, book.export(*march, name="second.csv"), SECOND)) == ["new"] * 2
    data = preview(book, book.export(*rows, *march, name="second.csv"), SECOND, apply=True)
    assert statuses(data) == ["duplicate"] * 4 + ["new"] * 2


def test_a_row_that_is_on_neither_of_two_such_accounts(book: Book) -> None:
    """Nothing came from either of them, so no text speaks of a balance that moved."""
    gym, books = "2026-02-06,GYM,-25.00", "2026-02-07,BOOKS,-9.00"
    set_up(book, *SHARED, more=f"2026-03-05 open {SECOND} USD\n")
    preview(book, book.export(gym, books, name="card.csv"), CARD, apply=True)

    rows = preview(book, book.export(*SHARED, gym, books, WATER, name="second.csv"), SECOND)["rows"]

    assert [row["status"] for row in rows] == [HELD, HELD, HELD, HELD, BLOCKED]
    assert rows[4]["reason"].endswith(
        f"second.csv repeats rows of {CHECKING} and {CARD}, and no entry there is this row. If it was made on one of "
        f"them, record it there with bea add transaction. If it was made on {SECOND}, re-date that open to 2026-02-17 "
        f"or earlier, after deleting the rows that {CHECKING} and {CARD} have already from second.csv."
    )


# --- a card that was replaced, and has no `open` yet


BEFORE, BETWEEN = "2026-01-02,BOOKS,-9.00", "2026-01-12,GYM,-30.00"
MARCH = "2026-03-02,TEA,-3.00"


@pytest.mark.parametrize("own", [[BEFORE], [BETWEEN], [FEBRUARY], [BEFORE, BETWEEN, FEBRUARY]])
@pytest.mark.parametrize("order", [1, -1])
@pytest.mark.parametrize("old", ["in use", "closed", "typed"])
def test_the_rows_of_a_replaced_card_stay_out(book: Book, own: list[str], order: int, old: str) -> None:
    """Held before the printed `open` and after it, in this download and the next, wherever the new card's rows are."""
    set_up(book, FIRST, LAST, account=CARD)
    if old == "typed":
        book.ledger.write_text(re.sub(r"  import-id: .*\n", "", book.ledger.read_text()))
    elif old == "closed":
        book.ledger.write_text(f"{book.ledger.read_text()}2026-02-02 close {CARD}\n")
    there = book.amounts(CARD)
    source = book.export(*sorted([FIRST, LAST, *own])[::order])
    first = preview(book, source, NEW)

    data = follow(book, source, NEW)

    assert sorted(statuses(data)) == [*["new"] * len(own), HELD, HELD]
    assert statuses(first) == [status.replace("new", BLOCKED) for status in statuses(data)]
    assert f"{min(own)[:10]} open {NEW} USD" in book.ledger.read_text()
    assert preview(book, source, NEW, "skip", apply=True)["written"] == len(own)
    settled(book, NEW, *own)
    # The next download can begin after the first row of the new card.
    data = preview(book, book.export(*[FIRST, LAST, MARCH][::order], name="march.csv"), NEW)
    assert statuses(data)[::order] == [HELD, HELD, "new"]
    later = book.export(*sorted([FIRST, LAST, *own, MARCH])[::order], name="march.csv")
    data = preview(book, later, NEW, "skip", apply=True)
    assert (data["written"], data["possible_duplicates"], data["duplicates"]) == (1, 2, len(own))
    settled(book, NEW, *own, MARCH)
    assert book.amounts(CARD) == there


def test_one_coffee_on_two_cards_before_the_balance_of_one_moved(book: Book) -> None:
    """Both were in use then, so it is new, with a note, also when the `open` has the day the import asked for."""
    set_up(book, FIRST, LAST, account=CARD)
    follow(book, book.export(BEFORE), NEW)
    preview(book, book.export(BEFORE), NEW, apply=True)
    owed = -book.owed(CARD)
    book.ledger.write_text(book.ledger.read_text() + moved(str(owed)))

    data = preview(book, book.export(BEFORE, FIRST, BETWEEN, MARCH), NEW)

    assert statuses(data) == ["duplicate", "new", "new", "new"]
    assert any(note.startswith("Row 2 is new.") and "If the two are one transaction" in note for note in data["notes"])


def test_include_names_a_day_that_is_early_enough_for_every_row(book: Book) -> None:
    """Each row asks for the `open` then, and the first of them is an old one."""
    set_up(book, FIRST, LAST, account=CARD)
    source = book.export(FIRST, LAST, FEBRUARY)

    rows = preview(book, source, NEW, "include")["rows"]

    command = f"Account '{NEW}' is not open. Run: bea add open --account {NEW} --date 2026-01-05 -c USD."
    assert all(row["status"] == BLOCKED and row["reason"].startswith(command) for row in rows)
    assert follow(book, source, NEW, "include")["ready"] == 3
    assert f"2026-01-05 open {NEW} USD" in book.ledger.read_text()
    assert statuses(preview(book, source, NEW)) == [HELD, HELD, "new"]


def test_a_question_beside_the_rows_of_a_replaced_card(book: Book) -> None:
    """The day it names is its own, not that of a row that the balance which moved has counted."""
    coffee = "2026-01-25,COFFEE,-4.50"
    set_up(book, FIRST, LAST, account=CARD, more=f"2026-02-01 open {NEW} USD\n")
    preview(book, book.export(coffee, PHONE, name="checking.csv"), CHECKING, apply=True)
    book.ledger.write_text(book.ledger.read_text() + moved(str(-book.owed(CARD))))

    rows = preview(book, book.export(FIRST, LAST, coffee, FEBRUARY), NEW)["rows"]

    assert [row["status"] for row in rows] == [HELD, HELD, HELD, "new"]
    assert rows[2]["reason"].endswith(
        f"re-date the open of that account ({book.at('open ' + NEW)}) to 2026-01-25 or earlier."
    )


def test_one_purchase_on_the_old_card(book: Book) -> None:
    """It could be a fee on two cards, so it is new. The entry is named each time, and closing the card settles it."""
    set_up(book, FIRST, account=CARD)
    source = book.export(FIRST, FEBRUARY)
    told = f"If {NEW} replaced {CARD}, "

    assert told in preview(book, source, NEW)["rows"][0]["reason"]
    data = follow(book, source, NEW)
    assert statuses(data) == ["new", "new"]
    assert any(told in note for note in data["notes"])

    book.ledger.write_text(f"{book.ledger.read_text()}2026-02-02 close {CARD}\n")
    first, _ = preview(book, source, NEW)["rows"]
    assert first["status"] == HELD
    assert first["reason"] == (
        f"The entry {book.at('WHOLE FOODS')} on {CARD} was imported from a row with this date, description and amount. "
        f"That account was closed 2026-02-02 ({book.at('close ' + CARD)}), so it may be this row: --duplicates skip "
        f"leaves it out. If it is a separate transaction of {NEW}, --duplicates include writes it."
    )
    assert preview(book, source, NEW, "include")["ready"] == 2
    preview(book, source, NEW, "skip", apply=True)
    settled(book, NEW, FEBRUARY)
    # Its next download has it again.
    assert statuses(preview(book, book.export(FIRST, FEBRUARY, MARCH), NEW)) == [HELD, "duplicate", "new"]


def test_a_closed_card_and_an_open_after_its_one_purchase(book: Book) -> None:
    """One row does not say that the file repeats the card's rows, and the rows beside it are told nothing of it."""
    set_up(book, FIRST, account=CARD, more=f"2026-02-20 open {NEW} USD\n")
    book.ledger.write_text(f"{book.ledger.read_text()}2026-02-21 close {CARD}\n")
    source = book.export(BEFORE, FIRST, FEBRUARY)

    before, first, after = preview(book, source, NEW)["rows"]

    assert (before["status"], first["status"], after["status"]) == (BLOCKED, HELD, BLOCKED)
    assert "repeats rows" not in first["reason"]
    assert first["reason"].endswith(
        f"If it is a separate transaction of {NEW}, re-date the open of that account ({book.at('open ' + NEW)}) to "
        "2026-01-02 or earlier, and --duplicates include writes it."
    )
    assert all(row["reason"].endswith("Re-date that open to 2026-01-02 or earlier.") for row in (before, after))
    assert statuses(follow(book, source, NEW)) == ["new", HELD, "new"]
    # An `open` of its own day says that both cards were in use, and a note is left.
    book.edit((f"2026-01-02 open {NEW}", f"2026-01-01 open {NEW}"))
    data = preview(book, source, NEW)
    assert statuses(data) == ["new"] * 3
    assert any(
        f"{CARD} was closed 2026-02-21 ({book.at('close ' + CARD)}). If the two are one transaction" in note
        for note in data["notes"]
    )


def test_the_old_account_is_under_the_other_root(book: Book) -> None:
    set_up(book, FIRST)
    book.ledger.write_text(f"{book.ledger.read_text()}2026-02-02 close {CHECKING}\n")
    source = book.export(BEFORE, FIRST)

    assert statuses(follow(book, source, NEW)) == ["new", HELD]
    preview(book, source, NEW, "skip", apply=True)
    assert statuses(preview(book, book.export(BEFORE, FIRST, FEBRUARY), NEW)) == ["duplicate", HELD, "new"]


def test_a_ledger_whose_plugin_opens_the_accounts(book: Book) -> None:
    """Nothing is blocked there. The rows of the old card are held in each download, and a fee is not."""
    auto = 'plugin "beancount.plugins.auto_accounts"\noption "operating_currency" "USD"\n'
    book.write(auto)
    preview(book, book.export(FIRST, LAST), CARD, apply=True)
    for rows, said in (([BEFORE], [HELD, HELD, "new"]), ([BEFORE, MARCH], [HELD, HELD, "duplicate", "new"])):
        source = book.export(FIRST, LAST, *rows)
        assert statuses(preview(book, source, NEW, "skip", apply=True)) == said
    settled(book, NEW, BEFORE, MARCH)

    book.write(auto)
    preview(book, book.export(*FIRST_ACCOUNT), CHECKING, apply=True)
    assert statuses(preview(book, book.export(*SECOND_ACCOUNT), SECOND)) == ["new"] * 4


# --- generated accounts


def some_rows(random_: random.Random, count: int) -> list[str]:
    """Purchases of February, each of its own amount."""
    shops = ["WHOLE FOODS", "CHIPOTLE", "PHONE", "GYM", "PAYROLL"]
    days = (date(2026, 2, 1) + timedelta(random_.randrange(27)) for _ in range(count))
    return [
        f"{day},{random_.choice(shops)},-{random_.randrange(10, 900)}.{random_.randrange(1, 99):02d}" for day in days
    ]


@pytest.mark.parametrize("seed", range(24))
def test_doing_as_the_rows_say_ends_with_the_banks_balance(book: Book, seed: int) -> None:
    """Two or three accounts in use, each with its own rows, and up to two rows that others have as well."""
    random_ = random.Random(seed)
    names = [f"{random_.choice(['Assets', 'Liabilities'])}:Bank{letter}" for letter in "ABC"[: random_.choice([2, 3])]]
    bank = {name: some_rows(random_, random_.choice([2, 3, 5])) for name in names}
    for shared in random_.sample([FEE, "2026-02-01,RENT,-600.00", INTEREST[1]], random_.choice([1, 1, 2])):
        for name in random_.sample(names, 2):
            bank[name].append(shared)
    book.write(LEDGER + f"2026-01-01 open {names[0]} USD\n")
    for name in names:
        rows = sorted(bank[name], reverse=random_.random() < 0.4)
        if name != names[0] and random_.random() < 0.4:
            book.ledger.write_text(
                f"{book.ledger.read_text()}2026-{random_.choice(['02-20', '12-25'])} open {name} USD\n"
            )
        source = book.export(*rows, name="next.csv")
        for _ in range(3):
            data = follow(book, source, name, pick=random_.choice([0, -1]))
            asked = [row for row in data["rows"] if row["status"] == HELD]
            if not asked:
                break
            assert "repeats rows of" not in asked[0]["reason"]
            obey(book, asked[0]["reason"], name)
        assert statuses(data) == ["new"] * len(rows)
        preview(book, source, name, apply=True)
        settled(book, name, *rows)
        assert set(statuses(preview(book, source, name))) == {"duplicate"}


@pytest.mark.parametrize("seed", range(16))
def test_a_replaced_card_among_generated_rows(book: Book, seed: int) -> None:
    """No `open` yet: the old card's rows are held before and after the printed one, and none is booked twice."""
    random_ = random.Random(100 + seed)
    old, own = some_rows(random_, random_.choice([2, 3, 6])), some_rows(random_, random_.choice([1, 2, 4]))
    set_up(book, *old, account=CARD)
    source = book.export(*sorted([*old, *own], reverse=random_.random() < 0.4))

    held = [row["row"] for row in preview(book, source, NEW)["rows"] if row["status"] == HELD]
    data = follow(book, source, NEW, pick=random_.choice([0, -1]))

    assert len(held) == len(old) and held == [row["row"] for row in data["rows"] if row["status"] == HELD]
    preview(book, source, NEW, "skip", apply=True)
    settled(book, NEW, *own)
    settled(book, CARD, *old)
