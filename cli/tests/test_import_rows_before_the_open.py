"""A row that is older than the `open` of its own account gets a way in, whatever accounts came before (w1/756).

A card was replaced twice, or two cards by one, and the new one was used before its `open`. Its first rows were blocked
with "Record it on the one it was made on", which names the old cards alone. Whoever did so changed a balance that was
right. Beside that advice the text now says what to do with a row that the account made itself.

The first part has the shop of the note, whose providers and bank are in use. Its texts are right since w1/755.
"""

from __future__ import annotations

import itertools
import random
import re
from datetime import date, timedelta
from decimal import Decimal

import pytest

from tests.test_import_accounts_in_use import CHECKING, PAYPAL, SAVINGS, STRIPE, set_up, total
from tests.test_import_accounts_in_use import preview as take
from tests.test_import_replaced_account import (
    BLOCKED,
    CARD,
    CLOSE,
    FEBRUARY,
    FIRST,
    FOOD,
    HELD,
    IMPORTER,
    JANUARY,
    LAST,
    LEDGER,
    NEW,
    OPEN,
    SECOND,
    Book,
    bought,
    entry,
    moved,
)
from tests.test_import_replaced_account import book as book
from tests.test_import_second_account import obey, preview, statuses

# --- accounts in use, whose bank is imported last (what w1/755 made right)


#: What each bank lists, in the order of the note: Stripe, PayPal, and the bank account that both pay into.
SHOP = {
    STRIPE: [
        "2026-01-05,ORDER 1001,48.25",
        "2026-01-07,STRIPE PAYOUT,-48.25",
        "2026-01-12,ORDER 1003,77.38",
        "2026-01-14,STRIPE PAYOUT,-77.38",
    ],
    PAYPAL: [
        "2026-01-04,ORDER 1002,33.55",
        "2026-01-08,GENERAL WITHDRAWAL,-33.55",
        "2026-01-15,ORDER 1004,57.72",
        "2026-01-19,GENERAL WITHDRAWAL,-57.72",
    ],
    CHECKING: [
        "2026-01-06,OWNER DEPOSIT,500.00",
        "2026-01-09,STRIPE TRANSFER,48.25",
        "2026-01-10,PAYPAL TRANSFER,33.55",
        "2026-01-15,STRIPE TRANSFER,77.38",
        "2026-01-21,PAYPAL TRANSFER,57.72",
    ],
}
SAVED = {
    SAVINGS: ["2026-01-03,GIFT,900.00", "2026-01-08,TO CHECKING,-900.00"],
    STRIPE: SHOP[STRIPE],
    CHECKING: [
        "2026-01-02,OWNER DEPOSIT,500.00",
        "2026-01-08,FROM SAVINGS,900.00",
        "2026-01-09,STRIPE TRANSFER,48.25",
        "2026-01-15,STRIPE TRANSFER,77.38",
    ],
}
THEIR_RULES = {
    "stripe payout": CHECKING,
    "general withdrawal": CHECKING,
    "to checking": CHECKING,
    "from savings": SAVINGS,
    "stripe transfer": STRIPE,
    "paypal transfer": PAYPAL,
}
WAYS = re.compile(r"(?:--date|open to|\) to) (\d{4}-\d\d-\d\d)")


@pytest.mark.parametrize("banks", [SHOP, SAVED], ids=["two providers", "a provider and savings"])
@pytest.mark.parametrize("order", itertools.permutations(range(3)))
@pytest.mark.parametrize("kept", ["Assets", CHECKING, STRIPE, "an included file"])
def test_three_accounts_in_use_in_any_order(
    book: Book, banks: dict[str, list[str]], order: tuple[int, ...], kept: str
) -> None:
    """Each gets the `open` that a blocked row prints, and nothing else is said. One can be kept as `Liabilities`."""
    names = {account: account.replace("Assets", "Liabilities") if account == kept else account for account in banks}
    set_up(book, rules={text: names.get(account, account) for text, account in THEIR_RULES.items()})
    if kept == "an included file":
        (book.folder / "opens.bean").write_text(f"2026-01-08 open {CHECKING} USD\n")
        book.ledger.write_text(f'{book.ledger.read_text()}include "opens.bean"\n')
    for account in (list(banks)[at] for at in order):
        for _ in range(5):
            data = take(book, names[account], banks[account])
            blocked = [row for row in data["rows"] if row["status"] == BLOCKED]
            for row in blocked:
                assert all(day <= row["date"] for day in WAYS.findall(row["reason"]))
                assert not re.search(r"moved here|came before|delete the row|Record it", row["reason"])
            if not blocked:
                break
            reason = blocked[-1]["reason"]
            for name, day in re.findall(r"bea add open --account (\S+) --date (\S+) -c USD", reason):
                book.ledger.write_text(f"{book.ledger.read_text()}{day} open {name} USD\n")
            if later := re.match(r"Account '(\S+)' opens ", reason):
                obey(book, reason, later[1])
        take(book, names[account], banks[account], "skip", apply=True)
    assert {account: book.owed(names[account]) for account in banks} == {
        account: total(rows) for account, rows in banks.items()
    }


def in_use(book: Book, *more: str) -> str:
    """Checking has the rent and a fee, and PayPal began with 50.00 from it. PayPal's file lists checking's rows."""
    book.write(
        LEDGER.replace(f"2026-01-01 open {CHECKING}", f"2026-01-05 open {CHECKING}")
        + f"2026-01-30 open {PAYPAL} USD\n"
        + bought("2026-01-10", "RENT", "600.00", CHECKING)
        + bought("2026-01-28", "FEE", "5.00", CHECKING)
        + entry("2026-01-30", "To PayPal", f"{CHECKING}  -50.00 USD", f"{PAYPAL}  50.00 USD")
        + "".join(more)
    )
    return book.export(
        "2026-01-03,BOOKS,-9.00", "2026-01-10,RENT,-600.00", "2026-01-12,GYM,-25.00", "2026-01-28,FEE,-5.00"
    )


def test_no_balance_counts_a_row_from_before_an_account_in_use(book: Book) -> None:
    """Checking is no old account, so 50.00 from it cannot count what was bought before checking was open."""
    source = in_use(book)

    books, rent, gym, _ = preview(book, source, PAYPAL)["rows"]

    assert (books["status"], rent["status"], gym["status"]) == (BLOCKED, HELD, BLOCKED)
    assert books["reason"].endswith("after this row's 2026-01-03. Re-date that open to 2026-01-03 or earlier.")
    assert gym["reason"].endswith(f" If it was made on {PAYPAL}, re-date that open to 2026-01-03 or earlier.")


def test_a_row_that_may_be_on_two_accounts_in_use(book: Book) -> None:
    """Both gave PayPal money. Neither came before it."""
    savings = (
        f"2026-01-06 open {SAVINGS} USD\n",
        bought("2026-01-15", "WATER", "7.00", SAVINGS),
        bought("2026-01-16", "GAS", "8.00", SAVINGS),
        entry("2026-01-30", "To PayPal", f"{SAVINGS}  -40.00 USD", f"{PAYPAL}  40.00 USD"),
    )
    source = in_use(book, *savings)
    rows = (book.folder / source).read_text().splitlines()[1:]
    source = book.export(*rows, "2026-01-15,WATER,-7.00", "2026-01-16,GAS,-8.00")

    gym = preview(book, source, PAYPAL)["rows"][2]

    assert gym["reason"].endswith(
        f"after this row's 2026-01-12. feb.csv repeats rows of {CHECKING} and {SAVINGS}, and no entry there is this "
        "row. If it was made on one of them, record it there with bea add transaction. If it was made on "
        f"{PAYPAL}, re-date that open to 2026-01-03 or earlier."
    )


# --- two old cards, and a purchase on the new one before its `open`


OWN = "2026-01-30,GYM,-30.00"
OPEN_THEN = f"Re-date that open to {OWN[:10]} or earlier"
GROCERIES, LUNCH = bought("2026-01-05", "WHOLE FOODS", "82.10"), bought("2026-01-20", "CHIPOTLE", "14.75", SECOND)
SECOND_OPEN, SECOND_CLOSE = f"2026-01-01 open {SECOND} USD\n", f"2026-02-02 close {SECOND}\n"
#: The first card's balance went over the second one, or both came here on one day.
TWICE = GROCERIES + moved("82.10", new=SECOND, date="2026-01-10") + LUNCH + moved("96.85", old=SECOND)
MERGED = GROCERIES + LUNCH + moved("82.10") + moved("14.75", old=SECOND)
ENDS = {"both": CLOSE + SECOND_CLOSE, "first": CLOSE, "second": SECOND_CLOSE, "none": ""}


def last_step(day: str, before: str = "") -> str:
    """What a row is told that the new card made itself."""
    return f" If it was made on {NEW}, re-date that open to {day} or earlier{before}."


def told(book: Book, source: str, index: int, duplicates: str = "review") -> str:
    """What a blocked row is told after "Account … opens …"."""
    row = preview(book, source, NEW, duplicates)["rows"][index]
    assert row["status"] == BLOCKED
    reason: str = row["reason"]
    return reason.split(". ", 1)[1]


def close_and_re_date(book: Book, reason: str) -> None:
    """Close the cards that a text names, then date the `open` as it says."""
    if named := re.search(r" closing (\S+)(?: and (\S+))? with bea add close", reason):
        for card in filter(None, named.groups()):
            if f"close {card}" not in book.ledger.read_text():
                book.ledger.write_text(f"{book.ledger.read_text()}2026-03-31 close {card}\n")
    obey(book, reason, NEW)


def recount(book: Book, old: str, new: str, by: str) -> None:
    """Change the transaction that moved a balance."""
    legs = re.compile(rf"  {old}  (\S+) USD\n  {new}  -\1 USD")
    text = book.ledger.read_text()
    assert len(legs.findall(text)) == 1
    more = legs.sub(lambda leg: leg[0].replace(leg[1], str(Decimal(leg[1]) + Decimal(by))), text)
    book.ledger.write_text(more)


@pytest.mark.parametrize("listed", [[FIRST, LAST], [LAST], []], ids=["both", "last", "neither"])
@pytest.mark.parametrize("closed", ENDS)
@pytest.mark.parametrize("old", [TWICE, MERGED], ids=["twice", "merged"])
def test_a_row_of_the_new_card_beside_two_old_ones(book: Book, old: str, closed: str, listed: list[str]) -> None:
    """Both cards ended, closed or not, and the file may list their rows."""
    book.write(LEDGER + SECOND_OPEN + OPEN + old + ENDS[closed])
    source = book.export(*listed, OWN, FEBRUARY)

    reason = told(book, source, len(listed))

    # One row alike is no list of that card, so only a `close` still says that it is old.
    asked = listed == [LAST] and closed in ("first", "none")
    before = f", after closing {SECOND} with bea add close" if asked else ""
    if old == TWICE and closed in ("second", "none") and len(listed) < 2:
        # Of the first card the ledger says no more than that the second one took its place.
        assert "came before" not in reason
        assert reason.endswith(
            f"does not count it: {SECOND} is left at 0 without it. {OPEN_THEN}{before}, and the import adds the row to "
            "the balance here."
            if listed
            else f"If that balance counts this row already, delete the row from feb.csv. If not, r{OPEN_THEN[1:]}."
        )
    else:
        cards, moves = (f"{SECOND} or {CARD}", "each") if old == TWICE else (f"{CARD} or {SECOND}", "the")
        assert reason == (
            f"No entry on {cards} is this row, and they came before {NEW}. Record it on the one it was made on, with "
            "bea add transaction. If the balance that moved from there leaves the row out, change "
            f"{moves} transaction that moved it by the same amount.{last_step('2026-01-30', before)}"
        )

    close_and_re_date(book, reason)
    assert statuses(preview(book, source, NEW)) == [*[HELD] * len(listed), "new", "new"]
    preview(book, source, NEW, "skip", apply=True)
    assert book.amounts(NEW)[0] == "2026-01-30 -30.00"
    assert [book.owed(card) for card in (CARD, SECOND, NEW)] == [0, 0, Decimal("-188.25")]


@pytest.mark.parametrize("old", [TWICE, MERGED], ids=["twice", "merged"])
def test_a_row_of_an_old_card_beside_another_is_recorded_there(book: Book, old: str) -> None:
    """The first step of that text is as before. A balance that moved twice is changed twice."""
    book.write(LEDGER + SECOND_OPEN + OPEN + old + CLOSE + SECOND_CLOSE)
    source = book.export(FIRST, "2026-01-08,TEA,-9.00", LAST, FEBRUARY)

    assert ("change each transaction that moved it" in told(book, source, 1)) == (old == TWICE)

    book.ledger.write_text(book.ledger.read_text() + bought("2026-01-08", "TEA", "9.00"))
    for card, to in ((CARD, SECOND), (SECOND, NEW)) if old == TWICE else ((CARD, NEW),):
        recount(book, card, to, "9.00")
    assert statuses(preview(book, source, NEW)) == [HELD, HELD, HELD, "new"]
    preview(book, source, NEW, "skip", apply=True)
    assert [book.owed(card) for card in (CARD, SECOND, NEW)] == [0, 0, Decimal("-167.25")]


def paid_off(card: str, amount: str, close: str) -> str:
    """The bank was paid what was owed, and no balance moved."""
    return entry("2026-01-31", "PAYMENT", f"{CHECKING}  -{amount} USD", f"{card}  {amount} USD") + close


@pytest.mark.parametrize("closed", [CLOSE, ""], ids=["closed", "emptied"])
@pytest.mark.parametrize("listed", [[FIRST, LAST], [LAST], []], ids=["both", "last", "neither"])
def test_a_row_beside_a_card_that_moved_and_one_that_was_paid_off(book: Book, closed: str, listed: list[str]) -> None:
    """No balance came from the second card, so no text says that it counts the row."""
    paid = bought("2026-01-22", "TEA", "3.00", SECOND)
    paid += paid_off(SECOND, "17.75", SECOND_CLOSE)
    book.write(LEDGER + SECOND_OPEN + OPEN + GROCERIES + LUNCH + paid + moved("82.10") + closed)
    source = book.export(*listed, OWN, FEBRUARY)

    reason = told(book, source, len(listed))

    assert SECOND not in reason
    if len(listed) == 2:
        before = "" if closed else f", after closing {CARD} with bea add close"
        assert reason.endswith(f"{OPEN_THEN}{before}, and the import adds the row to the balance here.")
    else:
        assert reason.endswith(f"delete the row from feb.csv. If not, r{OPEN_THEN[1:]}.")
    close_and_re_date(book, reason)
    assert statuses(preview(book, source, NEW)) == [*[HELD] * len(listed), "new", "new"]
    preview(book, source, NEW, "skip", apply=True)
    assert [book.owed(card) for card in (CARD, SECOND, NEW)] == [0, 0, Decimal("-173.50")]


LATER = bought("2026-02-10", "GAS", "8.00", SECOND) + bought("2026-02-12", "GAS", "9.00", SECOND)
#: What became of the two cards, and what the text then says of them.
MOVED = moved("99.10") + CLOSE
TOGETHER = {
    "one was paid off": (MOVED + paid_off(SECOND, "17.75", SECOND_CLOSE), f", and they came before {NEW}. Record"),
    "one is in use": (MOVED + moved("5.00", old=SECOND) + LATER, ". Record"),
    "both were paid off": (paid_off(CARD, "99.10", CLOSE) + paid_off(SECOND, "17.75", SECOND_CLOSE), ""),
}


@pytest.mark.parametrize("became", TOGETHER)
def test_a_file_with_the_rows_of_two_cards_that_went_different_ways(book: Book, became: str) -> None:
    """Of an account in use it is not said that it came before, and of two that were paid off no balance moved."""
    ends, before = TOGETHER[became]
    more = bought("2026-01-21", "PHONE", "17.00") + bought("2026-01-22", "TEA", "3.00", SECOND)
    book.write(LEDGER + SECOND_OPEN + OPEN + GROCERIES + LUNCH + more + ends)
    theirs = [FIRST, LAST, "2026-01-21,PHONE,-17.00", "2026-01-22,TEA,-3.00"]
    source = book.export(*theirs, OWN, FEBRUARY)

    reason = told(book, source, 4)

    if before:
        assert reason == (
            f"No entry on {CARD} or {SECOND} is this row{before} it on the one it was made on, with bea add "
            "transaction. If the balance that moved from there leaves the row out, change the transaction that moved "
            f"it by the same amount.{last_step('2026-01-30')}"
        )
    else:
        assert reason == (
            f"feb.csv repeats rows of {CARD} and {SECOND}, and no entry there is this row. If it was made on one of "
            f"them, record it there with bea add transaction.{last_step('2026-01-30')}"
        )
    close_and_re_date(book, reason)
    assert statuses(preview(book, source, NEW)) == [*[HELD] * 4, "new", "new"]


def test_a_row_from_before_either_card_was_open_is_not_to_be_recorded_there(book: Book) -> None:
    opens = (LEDGER + SECOND_OPEN).replace(f"2026-01-01 open {CARD}", f"2026-01-04 open {CARD}")
    book.write(opens.replace(SECOND_OPEN, SECOND_OPEN.replace("01-01", "01-04")) + OPEN + MERGED + CLOSE + SECOND_CLOSE)
    source = book.export("2026-01-03,BOOKS,-9.00", FIRST, LAST, FEBRUARY)

    reason = told(book, source, 0)

    assert "Record it" not in reason
    assert reason.endswith("delete the row from feb.csv. If not, re-date that open to 2026-01-03 or earlier.")
    close_and_re_date(book, reason)
    assert statuses(preview(book, source, NEW)) == ["new", HELD, HELD, "new"]


# --- one old card


PAD = f"\n2026-01-06 pad {CARD} Equity:Opening-Balances\n2026-01-31 balance {CARD}  -126.85 USD\n"


@pytest.mark.parametrize(
    ("moves", "pad", "says"),
    [
        ("126.85", "", f"counts it already: without it, {CARD} is left at 30.00 USD. Record it there"),
        ("126.85", PAD, "makes up for it. Record it there"),
        ("140.00", "", "If the balance that moved leaves the row out, change that transaction by the same amount."),
    ],
    ids=["counted", "pad", "unclear"],
)
def test_a_row_of_the_new_card_beside_a_balance_that_may_count_it(book: Book, moves: str, pad: str, says: str) -> None:
    """The figures only make it likely that the row was made on the old card, and only the user knows."""
    book.write(LEDGER + OPEN + JANUARY + pad + moved(moves) + CLOSE)
    source = book.export(FIRST, LAST, OWN, FEBRUARY)

    reason = told(book, source, 2)

    assert says in reason and reason.endswith(last_step("2026-01-30"))
    close_and_re_date(book, reason)
    assert statuses(preview(book, source, NEW)) == [HELD, HELD, "new", "new"]
    preview(book, source, NEW, "skip", apply=True)
    assert book.amounts(NEW) == ["2026-01-30 -30.00", f"2026-02-01 -{moves}", "2026-02-06 -61.40"]


COFFEE = bought("2026-01-30", "COFFEE", "4.50")


@pytest.mark.parametrize("closed", [CLOSE, ""], ids=["closed", "emptied"])
def test_a_coffee_on_each_card_on_one_day(book: Book, closed: str) -> None:
    """The row of the new card is held for the old card's entry, and `include` is what its user would choose."""
    book.write(LEDGER + OPEN + COFFEE + moved("4.50") + closed)
    source = book.export("2026-01-30,COFFEE,-4.50", FEBRUARY)
    # Without `include` no way is offered: before the `open`, the ledger says that only the old card was in use.
    held = preview(book, source, NEW)["rows"][0]
    assert held["status"] == HELD and held["reason"].endswith("leave the row out with --duplicates skip.")

    reason = told(book, source, 0, "include")

    before = "" if closed else f", after closing {CARD} with bea add close,"
    assert reason.endswith(
        f"leave the row out with --duplicates skip. If it is another transaction, made on {NEW}, re-date the open of "
        f"that account ({book.at('open ' + NEW)}) to 2026-01-30 or earlier{before} and record it with bea add "
        "transaction."
    )
    close_and_re_date(book, reason)
    book.ledger.write_text(book.ledger.read_text() + bought("2026-01-30", "COFFEE", "4.50", NEW))
    assert statuses(preview(book, source, NEW)) == [HELD, "new"]
    preview(book, source, NEW, "skip", apply=True)
    assert book.amounts(NEW) == ["2026-01-30 -4.50", "2026-02-01 -4.50", "2026-02-06 -61.40"]


# --- an old card that was never closed


@pytest.mark.parametrize(
    ("ends", "listed", "asked"),
    [("", [LAST], True), (CLOSE, [LAST], False), ("", [FIRST, LAST], False)],
    ids=["one row alike", "closed", "a list of its rows"],
)
def test_a_card_is_to_be_closed_when_only_the_open_says_it_ended(
    book: Book, ends: str, listed: list[str], asked: bool
) -> None:
    """With the day of a row, the `open` says no more than the file does, and the old card's rows would be new."""
    book.write(LEDGER + OPEN + JANUARY + moved("96.85") + ends)
    source = book.export(*listed, OWN, FEBRUARY)

    reason = told(book, source, len(listed))

    assert (f"{OPEN_THEN}, after closing {CARD} with bea add close, and the import" in reason) == asked
    assert (" close" in reason) == asked
    close_and_re_date(book, reason)
    assert statuses(preview(book, source, NEW)) == [*[HELD] * len(listed), "new", "new"]


@pytest.mark.parametrize(("row", "card"), [(FIRST, CARD), (LAST, SECOND)])
def test_either_card_of_two_is_to_be_closed_when_the_file_has_one_row_of_it(book: Book, row: str, card: str) -> None:
    """The rows of the second one were imported, so the ledger knows when that one began. It does not of the last."""
    book.write(LEDGER + SECOND_OPEN + OPEN + GROCERIES + moved("82.10", new=SECOND, date="2026-01-10"))
    preview(book, book.export(LAST, name="second.csv"), SECOND, apply=True)
    book.ledger.write_text(book.ledger.read_text() + moved("96.85", old=SECOND))
    source = book.export(row, OWN, FEBRUARY)

    reason = told(book, source, 1)

    assert reason.endswith(last_step("2026-01-30", f", after closing {card} with bea add close"))
    close_and_re_date(book, reason)
    assert statuses(preview(book, source, NEW)) == [HELD, "new", "new"]


DELETE = f", after deleting the rows that {SECOND} has already from feb.csv"


@pytest.mark.parametrize(
    ("ends", "books", "before"),
    [
        (CLOSE + SECOND_CLOSE, "2026-01-24", DELETE),
        (SECOND_CLOSE, "2026-01-07", f"{DELETE} and closing {CARD} with bea add close"),
    ],
    ids=["both closed", "the first emptied"],
)
def test_rows_to_delete_and_a_card_to_close(book: Book, ends: str, books: str, before: str) -> None:
    """The file has one row of each card. The first one's is the coffee, which is not to be deleted."""
    theirs = GROCERIES + bought(books, "BOOKS", "9.00") + COFFEE + LUNCH
    theirs += bought("2026-01-22", "TEA", "3.00", SECOND) + bought("2026-01-21", "PHONE", "17.00", SECOND)
    book.write(LEDGER + SECOND_OPEN + OPEN + theirs + moved("95.60") + moved("34.75", old=SECOND) + ends)
    coffee = "2026-01-30,COFFEE,-4.50"

    reason = told(book, book.export(LAST, coffee, FEBRUARY), 1, "include")

    assert reason.endswith(f" to 2026-01-30 or earlier{before}, and record it with bea add transaction.")
    close_and_re_date(book, reason)
    book.ledger.write_text(book.ledger.read_text() + bought("2026-01-30", "COFFEE", "4.50", NEW))
    assert statuses(preview(book, book.export(coffee, FEBRUARY), NEW)) == [HELD, "new"]


def test_rows_that_are_to_be_deleted_ask_for_no_close(book: Book) -> None:
    """One row of the second card beside two that no card has is no list of its rows."""
    book.write(LEDGER + SECOND_OPEN + OPEN + MERGED)
    tea = "2026-01-29,TEA,-3.00"

    reason = told(book, book.export(LAST, tea, OWN, FEBRUARY), 1)

    assert reason.endswith(last_step("2026-01-29", DELETE))
    close_and_re_date(book, reason)
    assert statuses(preview(book, book.export(tea, OWN, FEBRUARY), NEW)) == ["new"] * 3


def test_a_card_that_another_account_of_the_import_replaced_is_not_named(book: Book) -> None:
    """One importer posts to two cards under one name, and each of them replaced another card."""
    first, second = f"{NEW}:First", f"{NEW}:Second"
    importer = IMPORTER.format(account=NEW).replace(
        f'data.Posting("{NEW}"', f'data.Posting("{second}" if row["Description"] == "CHIPOTLE" else "{first}"'
    )
    (book.folder / "two_cards_importers.py").write_text(importer)
    opens = OPEN.replace(NEW, first) + OPEN.replace(NEW, second)
    theirs = GROCERIES + LUNCH + moved("82.10", new=first) + moved("14.75", old=SECOND, new=second)
    book.write(LEDGER + SECOND_OPEN + opens + theirs)

    data = book.bea("import", book.export(LAST, OWN, FEBRUARY), "--config", str(book.folder / "two_cards_importers.py"))

    chipotle, gym, _ = data["data"]["rows"]
    assert (chipotle["status"], gym["status"]) == (HELD, BLOCKED)
    assert SECOND in chipotle["reason"] and f"The balance of {CARD} moved here" in gym["reason"]
    assert gym["reason"].endswith(f"If not, r{OPEN_THEN[1:]}.")


def test_no_card_is_to_be_closed_once_the_new_ones_rows_were_imported(book: Book) -> None:
    """They say when it began, whatever day its `open` has."""
    book.write(LEDGER + OPEN + JANUARY + moved("96.85"))
    preview(book, book.export(FEBRUARY, name="new.csv"), NEW, apply=True)
    source = book.export(LAST, OWN)

    reason = told(book, source, 1)

    assert f"{OPEN_THEN}, and the import" in reason
    close_and_re_date(book, reason)
    assert statuses(preview(book, source, NEW)) == [HELD, "new"]


# --- any of these ledgers


class Cards:
    """Up to three cards of one bank, what it lists of each, and a ledger that lacks some of it."""

    def __init__(self, book: Book, seed: int) -> None:
        self.book, self.draw = book, random.Random(seed)
        draw, self.prices = self.draw, iter(range(1000))
        self.kind = ("one", "twice", "merged")[seed % 3]
        middle, end = date(2026, 1, 13), date(2026, 2, 1)
        times = {CARD: (date(2026, 1, 3), middle if self.kind == "twice" else end)}
        if self.kind != "one":
            times[SECOND] = (middle if self.kind == "twice" else date(2026, 1, 3), end)
        self.rows = {card: self.some(*time, draw.randint(1, 4)) for card, time in times.items()}
        self.rows[NEW] = [*self.some(end - timedelta(6), end, draw.randint(1, 2)), *self.some(end, date(2026, 3, 1), 2)]
        self.missing = [row for card in times for row in self.rows[card][1:] if draw.random() < 0.35]
        # A card that was closed can have moved the bank's figure, which counts what the ledger lacks.
        closed = [card for card in times if draw.random() < 0.5]
        self.counted = [card for card in closed if draw.random() < 0.5]
        text = LEDGER + SECOND_OPEN
        for card in times:
            text += "".join(self.bought(row, card) for row in self.rows[card] if row not in self.missing)
        owed = {}
        for card in times:
            known = [row for row in self.rows[card] if card in self.counted or row not in self.missing]
            owed[card] = -sum(map(worth, known), Decimal(0))
        if self.kind == "twice":
            owed[SECOND] += owed[CARD]
            text += moved(str(owed[CARD]), new=SECOND, date=middle.isoformat())
        else:
            text += moved(str(owed[CARD]))
        text += moved(str(owed[SECOND]), old=SECOND) if SECOND in times else ""
        text += "".join(f"2026-02-03 close {card}\n" for card in closed)
        if draw.random() < 0.3:
            (book.folder / "opens.bean").write_text(OPEN)
            text += 'include "opens.bean"\n'
        else:
            text += OPEN
        book.write(text)
        self.listed = [card for card in times if draw.random() < 0.8]
        self.file = sorted(row for card in (*self.listed, NEW) for row in self.rows[card])
        if draw.random() < 0.5:
            self.file.reverse()

    def some(self, first: date, end: date, count: int) -> list[str]:
        """That many purchases before `end`, each of another amount."""
        days = sorted(first + timedelta(self.draw.randrange((end - first).days)) for _ in range(count))
        shops = ("WHOLE FOODS", "CHIPOTLE", "PHONE", "BOOKS", "TEA")
        return [f"{day},{self.draw.choice(shops)},-{self.draw.randint(2, 90)}.{next(self.prices) + 10}" for day in days]

    @staticmethod
    def bought(row: str, card: str) -> str:
        day, shop, amount = row.split(",")
        return bought(day, shop, amount[1:], card)

    def card(self, row: str) -> str:
        return next(card for card, rows in self.rows.items() if row in rows)

    def record(self, row: str, reason: str) -> None:
        """On the old card that made it, and in the balance that moved from there when that leaves it out."""
        card = self.card(row)
        if command := re.search(r"--posting '(\S+) (\S+) USD'", reason):
            assert (command[1], command[2]) == (card, row.rsplit(",", 1)[1])
        self.book.ledger.write_text(self.book.ledger.read_text() + self.bought(row, card))
        self.missing.remove(row)
        if card in self.counted:
            return
        assert "leaves the row out, change" in reason
        ways = ((CARD, SECOND), (SECOND, NEW)) if self.kind == "twice" and card == CARD else ((card, NEW),)
        assert ("each transaction" in reason or "those transactions" in reason) == (len(ways) == 2) or card == SECOND
        for old, new in ways:
            recount(self.book, old, new, row.rsplit(",-", 1)[1])


def worth(row: str) -> Decimal:
    return Decimal(row.rsplit(",", 1)[1])


@pytest.mark.parametrize("seed", range(45))
def test_the_books_are_the_banks_for_whoever_does_what_each_text_says(book: Book, seed: int) -> None:
    cards, met = Cards(book, seed), set()
    while True:
        data = preview(book, book.export(*cards.file), NEW)
        found = dict(zip(cards.file, data["rows"], strict=True))
        blocked = [row for row, said in found.items() if said["status"] == BLOCKED]
        if not blocked:
            break
        for row in cards.draw.sample(blocked, len(blocked)):
            why, card = found[row]["reason"], cards.card(row)
            assert all(day <= row[:10] for day in WAYS.findall(why))
            assert (row, reason := re.sub(r"\(at \S+\)", "", why)) not in met, (
                "it is blocked for the reason it was before"
            )
            met.add((row, reason))
            if card != NEW and "bea add transaction" in reason:
                cards.record(row, reason)
            elif card in cards.counted and "delete the row from" in reason:
                cards.file.remove(row)
            else:
                assert card not in cards.counted
                if names := re.search(r"after deleting the rows that (.+?) ha(?:s|ve) already from feb\.csv", reason):
                    there = {at for at, said in found.items() if said["status"] == HELD and cards.card(at) in names[1]}
                    cards.file = [at for at in cards.file if at not in there]
                close_and_re_date(book, why)
    # What is new here although the ledger has it, or the balance that moved counts it, is named by a note.
    twice = [
        row
        for row, said in found.items()
        if said["status"] == "new" and (cards.card(row) in cards.counted or row not in cards.missing)
        if cards.card(row) != NEW
    ]
    said = " ".join(re.findall(r"Rows? ([\d, ]+) (?:is|are) new", " ".join(data["notes"])))
    assert {str(cards.file.index(row) + 1) for row in twice} <= set(re.findall(r"\d+", said))
    cards.file = [row for row in cards.file if row not in twice]

    preview(book, book.export(*cards.file), NEW, "skip", apply=True)

    text = book.ledger.read_text()
    for row in cards.file:
        assert len(re.findall(rf"  \S+ +{re.escape(row.rsplit(',', 1)[1])} USD\n  {FOOD} ", text)) == 1
    unknown = [row for row in cards.missing if cards.card(row) not in (*cards.listed, *cards.counted)]
    assert book.owed(NEW) == sum(worth(row) for rows in cards.rows.values() for row in rows if row not in unknown)
