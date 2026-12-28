"""A new account's first download that also lists the rows of the account it replaced (w1/751).

A card was replaced: its balance moved to a new account in February, and the new
card's download starts in January. The January rows were blocked with "Re-date
that open to 2026-01-05 or earlier", and doing that booked them a second time
beside the balance that had brought them over, exit 0.
"""

from __future__ import annotations

import json
import re
import shlex
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from cli.main import app
from tests.conftest import write_ofx

runner = CliRunner()

CARD, SECOND, NEW = "Liabilities:Card", "Liabilities:Second", "Liabilities:NewCard"
CHECKING, FOOD = "Assets:Checking", "Expenses:Uncategorized"
LEDGER = f"""option "operating_currency" "USD"
2026-01-01 open {CARD} USD
2026-01-01 open {CHECKING} USD
2026-01-01 open {FOOD}
2026-01-01 open Equity:Opening-Balances
"""
OPEN = f"2026-02-01 open {NEW} USD\n"
CLOSE = f"2026-02-02 close {CARD}\n"
HEADER = "Date,Description,Amount"
#: The two rows of the old card, and the first of the new one.
FIRST, LAST, FEBRUARY = "2026-01-05,WHOLE FOODS,-82.10", "2026-01-20,CHIPOTLE,-14.75", "2026-02-06,WHOLE FOODS,-61.40"


def entry(date: str, text: str, *legs: str, meta: str = "") -> str:
    lines = [f'{date} * "{text}"', *([meta] if meta else []), *legs]
    return "\n" + "\n  ".join(lines) + "\n"


def bought(date: str, text: str, amount: str, on: str = CARD, meta: str = "") -> str:
    return entry(date, text, f"{on}  -{amount} USD", f"{FOOD}  {amount} USD", meta=meta)


def moved(amount: str, old: str = CARD, new: str = NEW, date: str = "2026-02-01") -> str:
    """What is owed on `old` goes to `new`."""
    return entry(date, "Card replaced", f"{old}  {amount} USD", f"{new}  -{amount} USD")


JANUARY = bought("2026-01-05", "WHOLE FOODS", "82.10") + bought("2026-01-20", "CHIPOTLE", "14.75")
REPLACED = LEDGER + OPEN + JANUARY + moved("96.85") + CLOSE
#: Or the old card was paid off, and no balance moved.
PAID = entry("2026-01-31", "PAYMENT", f"{CHECKING}  -96.85 USD", f"{CARD}  96.85 USD")


class Book:
    """A ledger, and what `bea` does to it."""

    def __init__(self, folder: Path) -> None:
        self.folder, self.ledger = folder, folder / "main.bean"

    def write(self, text: str) -> Book:
        self.ledger.write_text(text)
        return self

    def edit(self, *changes: tuple[str, str]) -> None:
        """What a person does in an editor."""
        text = self.ledger.read_text()
        for old, new in changes:
            assert old in text, old
            text = text.replace(old, new)
        self.ledger.write_text(text)

    def bea(self, *args: str, exit_code: int = 0) -> Any:
        result = runner.invoke(app, ["--json", "--no-input", *args])
        assert result.exit_code == exit_code, result.output
        return json.loads(result.stdout if exit_code == 0 else result.stderr)

    def export(self, *rows: str, name: str = "feb.csv", header: str = HEADER) -> str:
        (self.folder / name).write_text("\n".join([header, *rows]) + "\n")
        return name

    def rows(self, source: str, *args: str, account: str = NEW) -> list[dict[str, Any]]:
        """What an import without `--apply` says of each row."""
        found: list[dict[str, Any]] = self.bea("import", source, "--account", account, *args)["data"]["rows"]
        return found

    def statuses(self, source: str, *args: str, account: str = NEW) -> list[str]:
        return [row["status"] for row in self.rows(source, *args, account=account)]

    def apply(self, source: str, *args: str, account: str = NEW) -> dict[str, Any]:
        """An import that has to go through."""
        data: dict[str, Any] = self.bea("import", source, "--account", account, *args, "--apply")["data"]
        return data

    def paste(self, reason: str) -> None:
        """Run the one command an advice prints, as printed."""
        (command,) = re.findall(r"bea add transaction --date .* --posting [A-Z]\S+(?=\.(?: |$))", reason)
        self.bea(*shlex.split(command)[1:])

    def at(self, text: str) -> str:
        """`main.bean:9`, the line that has `text`, as the reasons name it."""
        lines = self.ledger.read_text().splitlines()
        return f"at {self.ledger}:{next(number for number, line in enumerate(lines, 1) if text in line)}"

    def amounts(self, account: str) -> list[str]:
        """What the ledger posts to an account, in order of the dates, pads left out, once `bea check` has no error."""
        from beancount import loader
        from beancount.core.data import Transaction

        entries, errors, _ = loader.load_file(str(self.ledger))
        assert errors == []
        return [
            f"{found.date} {posting.units.number}"
            for found in entries
            if isinstance(found, Transaction) and found.flag != "P"
            for posting in found.postings
            if posting.account == account and posting.units is not None
        ]

    def owed(self, *accounts: str) -> Decimal:
        return sum((Decimal(line.split()[1]) for name in accounts for line in self.amounts(name)), Decimal(0))


@pytest.fixture
def book(tmp_path: Path, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch) -> Book:
    monkeypatch.chdir(tmp_path)
    return Book(tmp_path)


HELD, BLOCKED = "possible_duplicate", "blocked"
#: What the old account and the new one have once the file is in, whoever wrote which entry.
OLD_ROWS = ["2026-01-05 -82.10", "2026-01-20 -14.75", "2026-02-01 96.85"]
NEW_ROWS = ["2026-02-01 -96.85", "2026-02-06 -61.40"]


# --- the replaced card


TIDY: dict[str, tuple[tuple[str, str], ...]] = {
    "nothing": (("import-id", "import-id"),),
    "payee": (('! "WHOLE FOODS"', '* "Whole Foods" "Groceries"'), ('! "CHIPOTLE"', '* "Chipotle" "Lunch"')),
    "narration": (('"WHOLE FOODS"', '"Groceries"'), ('"CHIPOTLE"', '"Lunch"')),
    "date": (("2026-01-05 !", "2026-01-07 !"), ("2026-01-20 !", "2026-01-22 !")),
    "all": (('2026-01-05 ! "WHOLE FOODS"', '2026-01-08 * "Groceries"'), ('"CHIPOTLE"', '"Lunch"')),
}


@pytest.mark.parametrize("tidied", TIDY)
def test_the_first_download_of_a_replaced_card(book: Book, tidied: str) -> None:
    book.write(LEDGER).apply(book.export(FIRST, LAST, name="jan.csv"), account=CARD)
    book.edit(*TIDY[tidied])
    old_card = book.ledger.read_text().removeprefix(LEDGER)
    book.write(LEDGER + OPEN + old_card + moved("96.85") + CLOSE)
    source, before = book.export(FIRST, LAST, FEBRUARY), book.ledger.read_text()

    refused = book.bea("import", source, "--account", NEW, "--apply", exit_code=4)["error"]

    assert book.ledger.read_text() == before
    first, last, new = refused["result"]["rows"]
    there = book.at(re.findall(r"^2026-01-.. [!*] .*", before, re.MULTILINE)[0])
    assert first["reason"] == (
        f"The entry {there} on {CARD} was imported from a row with this date, description and amount, so it may be "
        f"this row. The balance of {CARD} moved here on 2026-02-01 ({book.at('Card replaced')}) and counts that "
        "entry already: leave the row out with --duplicates skip."
    )
    assert (first["status"], first["id_source"], first["match"]["lineno"]) == (
        HELD,
        "hash",
        int(there.rsplit(":", 1)[1]),
    )
    assert (last["status"], new["status"]) == (HELD, "new")
    assert refused["result"]["possible_duplicates"] == 2 and refused["result"]["blocked"] == 0
    assert refused["message"] == (
        "Import needs review; nothing was written. Choose --duplicates skip/include for possible duplicates."
    )

    data = book.apply(source, "--duplicates", "skip")

    assert (data["written"], data["possible_duplicates"]) == (1, 2)
    assert book.amounts(NEW) == NEW_ROWS
    assert len(book.amounts(CARD)) == 3 and book.owed(CARD) == 0
    # The next download still begins in January.
    march = book.export(FIRST, LAST, FEBRUARY, "2026-03-02,GYM,-30.00", name="mar.csv")
    assert book.statuses(march) == [HELD, HELD, "duplicate", "new"]


@pytest.mark.parametrize(
    ("first", "last", "says"),
    [
        (("2026-01-05", "WHOLE FOODS"), ("2026-01-20", "CHIPOTLE"), "has this row's date, amount and text"),
        (("2026-01-05", "Groceries"), ("2026-01-20", "Lunch"), "has this row's date and amount, with another text"),
        (("2026-01-04", "Groceries"), ("2026-01-18", "Lunch"), "has this row's amount and is dated 2026-01-04"),
    ],
)
@pytest.mark.parametrize("opened", ["2026-02-01", "2026-01-05"])
def test_entries_typed_by_hand(
    book: Book, first: tuple[str, str], last: tuple[str, str], says: str, opened: str
) -> None:
    """They have no `import-id`. The balance that moved is what says that they are rows of this file."""
    typed = bought(first[0], first[1], "82.10") + bought(last[0], last[1], "14.75")
    book.write(LEDGER + OPEN.replace("2026-02-01", opened) + typed + moved("96.85") + CLOSE)
    source = book.export(FIRST, LAST, FEBRUARY)

    rows = book.rows(source)

    assert [row["status"] for row in rows] == [HELD, HELD, "new"]
    assert f"The entry {book.at(first[0] + ' *')} on {CARD} {says}, so it may be this row." in rows[0]["reason"]
    book.apply(source, "--duplicates", "skip")
    assert book.amounts(NEW) == NEW_ROWS


def test_an_entry_of_a_near_day_after_the_open_was_re_dated(book: Book) -> None:
    """One of them can be chance, so the row is new, and a note asks."""
    book.write(LEDGER + OPEN.replace("2026-02-01", "2026-01-01") + bought("2026-01-04", "Groceries", "82.10"))
    book.ledger.write_text(book.ledger.read_text() + moved("82.10") + CLOSE)

    data = book.bea("import", book.export(FIRST, FEBRUARY), "--account", NEW)["data"]

    assert [row["status"] for row in data["rows"]] == ["new", "new"]
    assert (
        f"Row 1 is new. The entry {book.at('Groceries')} on {CARD} has this row's amount and is dated 2026-01-04. The "
        f"balance of {CARD} moved here on 2026-02-01 ({book.at('Card replaced')}). If the two are one transaction, "
        "delete the row from feb.csv, or its entry once it is written."
    ) in data["notes"]


def test_an_equal_amount_of_another_week_is_another_purchase(book: Book) -> None:
    book.write(LEDGER + OPEN + bought("2026-01-02", "GYM", "10.00") + moved("10.00") + CLOSE)

    # Within a week in the time of the file, and within three days before it.
    assert book.statuses(book.export("2026-01-01,TEA,-1.00", "2026-01-08,POOL,-10.00")) == [BLOCKED, HELD]
    assert book.statuses(book.export("2026-01-01,TEA,-1.00", "2026-01-10,POOL,-10.00")) == [BLOCKED, BLOCKED]
    assert book.statuses(book.export("2026-01-05,POOL,-10.00")) == [HELD]
    assert book.statuses(book.export("2026-01-06,POOL,-10.00")) == [BLOCKED]


def test_one_old_row_that_the_balance_alone_says_is_old(book: Book) -> None:
    """The ledger has four entries there of the days in the file, and the file one of them: no list of old rows."""
    tea = "".join(bought(f"2026-01-{day}", "TEA", "3.00") for day in (21, 22, 23))
    book.write(LEDGER + OPEN + bought("2026-01-20", "Lunch", "14.75") + tea + moved("23.75") + CLOSE)

    row = book.rows(book.export(LAST, FEBRUARY))[0]

    assert row["status"] == HELD
    assert "has this row's date and amount, with another text, so it may be this row. The balance of" in row["reason"]


def test_the_entries_were_imported_to_another_account_and_moved(book: Book) -> None:
    """Their import-id is of the account they were first on. Text, category and day were edited since."""
    old = LEDGER + f"2026-01-01 open {SECOND} USD\n"
    book.write(old).apply(book.export(FIRST, LAST, name="jan.csv"), account=SECOND)
    book.edit((f"  {SECOND}  ", f"  {CARD}  "), *TIDY["payee"], ("2026-01-05 *", "2026-01-08 *"))
    book.ledger.write_text(book.ledger.read_text().replace(old, old + OPEN) + moved("96.85") + CLOSE)

    rows = book.rows(book.export(FIRST, LAST, FEBRUARY))

    assert [row["status"] for row in rows] == [HELD, HELD, "new"]
    assert f"on {CARD} was imported from a row with this date, description and amount" in rows[0]["reason"]


def test_the_old_card_was_renamed_before(book: Book) -> None:
    """The ids are of a name that only import memory still has."""
    book.write(LEDGER).apply(book.export(FIRST, LAST, name="jan.csv"), account=CARD)
    book.edit(*TIDY["payee"], ("2026-01-05 *", "2026-01-15 *"), ("2026-01-20 *", "2026-01-30 *"))
    book.ledger.write_text(book.ledger.read_text() + OPEN + moved("96.85") + CLOSE)
    book.edit((CARD, "Liabilities:Visa"))

    rows = book.rows(book.export(FIRST, LAST, FEBRUARY))

    assert [row["status"] for row in rows] == [HELD, HELD, "new"]
    assert "on Liabilities:Visa was imported from a row with this date, description and amount" in rows[0]["reason"]


def test_a_checking_account_with_a_new_number(book: Book) -> None:
    """Money the user has, not owes: every sign is the other way round."""
    new = "Assets:NewChecking"
    pay = entry("2026-01-05", "PAYROLL", f"{CHECKING}  2500.00 USD", f"{FOOD}  -2500.00 USD")
    rent = entry("2026-01-20", "RENT", f"{CHECKING}  -1200.00 USD", f"{FOOD}  1200.00 USD")
    book.write(
        LEDGER
        + f"2026-02-01 open {new} USD\n"
        + pay
        + rent
        + entry("2026-02-01", "New number", f"{CHECKING}  -1300.00 USD", f"{new}  1300.00 USD")
        + f"2026-02-01 balance {CHECKING}  1300.00 USD\n2026-02-02 balance {CHECKING}  0.00 USD\n"
    )
    source = book.export("2026-01-05,PAYROLL,2500.00", "2026-01-20,RENT,-1200.00", "2026-02-06,PAYROLL,2500.00")

    assert book.statuses(source, account=new) == [HELD, HELD, "new"]
    book.apply(source, "--duplicates", "skip", account=new)

    assert book.amounts(new) == ["2026-02-01 1300.00", "2026-02-06 2500.00"]
    assert book.owed(CHECKING, new) == Decimal("3800.00")


def test_both_sides_of_the_transfer_are_listed(book: Book) -> None:
    """The side of the new account is found as any transfer is. The other one was new, and took the balance off."""
    book.write(REPLACED)
    left, came = "2026-02-01,TO THE NEW CARD,96.85", "2026-02-01,FROM THE OLD CARD,-96.85"
    source = book.export(FIRST, LAST, left, came, FEBRUARY)

    rows = book.rows(source)

    assert [row["status"] for row in rows] == [HELD, HELD, HELD, HELD, "new"]
    assert rows[2]["reason"] == (
        f"The balance of {CARD} moved here on 2026-02-01 ({book.at('Card replaced')}), and this row has the amount "
        f"that left {CARD}, so it may be that side of the transfer: leave the row out with --duplicates skip. If it "
        f"is another transaction, made on {NEW}, record it with bea add transaction."
    )
    assert rows[3]["reason"] == (
        f"A transfer from {CARD} dated the same day already posts -96.85 USD to {NEW}; this row may be its other side, "
        "worded by this bank."
    )
    book.apply(source, "--duplicates", "skip")
    assert book.amounts(NEW) == NEW_ROWS

    # A download that begins on that day has the two sides alone, and one that begins earlier may have one of them.
    assert book.statuses(book.export(left, came)) == [HELD, HELD]
    assert book.statuses(book.export(FIRST, LAST, left)) == [HELD, HELD, HELD]
    # The bank did it the day before the ledger says.
    early = [line.replace("2026-02-01", "2026-01-31") for line in (left, came)]
    assert book.statuses(book.export(*early)) == [HELD, HELD]
    assert book.statuses(book.export(early[0])) == [HELD]


def test_a_transfer_that_names_the_new_card_first(book: Book) -> None:
    """The side that came is no transfer to look for then, as the entry begins with this account."""
    book.write(LEDGER + OPEN + JANUARY)
    legs = f"{NEW}  -96.85 USD", f"{CARD}  96.85 USD"
    book.ledger.write_text(book.ledger.read_text() + entry("2026-02-01", "Card replaced", *legs) + CLOSE)
    left, came = "2026-02-01,TO THE NEW CARD,96.85", "2026-02-01,FROM THE OLD CARD,-96.85"

    rows = book.rows(book.export(FIRST, LAST, left, came, FEBRUARY))

    assert [row["status"] for row in rows] == [HELD, HELD, HELD, HELD, "new"]
    assert rows[3]["reason"].startswith(
        f"The balance of {CARD} moved here on 2026-02-01 ({book.at('Card replaced')}), and this row has the amount "
        "that came, so it may be that side of the transfer: "
    )
    assert book.statuses(book.export(FIRST, LAST, came, FEBRUARY)) == [HELD, HELD, HELD, "new"]


def test_a_wallet_emptied_into_checking_is_a_transfer(book: Book) -> None:
    """Its balance came here, but the row is the deposit, not an old row of the wallet."""
    wallet, cash = "Assets:Wallet", entry("2026-01-25", "TIPS", "Assets:Wallet  40.00 USD", f"{FOOD}  -40.00 USD")
    book.write(
        LEDGER.replace(f"open {CHECKING}", f"open {wallet} USD\n2026-01-01 open {CHECKING}")
        + entry("2026-01-02", "PAYROLL", f"{CHECKING}  900.00 USD", f"{FOOD}  -900.00 USD")
        + cash
        + entry("2026-01-25", "Deposit", f"{wallet}  -40.00 USD", f"{CHECKING}  40.00 USD")
    )

    row = book.rows(book.export("2026-01-25,ATM DEPOSIT,40.00"), account=CHECKING)[0]

    assert (row["status"], row["match"]["lineno"]) == (HELD, int(book.at("Deposit").rsplit(":", 1)[1]))
    assert "moved here" not in row["reason"]
    assert row["reason"].startswith(f"A transfer from {wallet} dated the same day already posts 40.00 USD")


def test_a_payment_of_what_was_owed_is_new(book: Book) -> None:
    book.write(REPLACED)
    came, payment = "2026-02-01,FROM THE OLD CARD,-96.85", "2026-02-05,PAYMENT THANK YOU,96.85"

    assert book.statuses(book.export(FIRST, LAST, came, payment)) == [HELD, HELD, HELD, "new"]
    assert book.statuses(book.export("2026-02-01,PAYMENT THANK YOU,96.85")) == ["new"]


# --- the choices, and the open re-dated


def test_include_does_not_write_a_row_before_the_open(book: Book) -> None:
    book.write(REPLACED)
    source, before = book.export(FIRST, LAST, FEBRUARY), book.ledger.read_text()

    refused = book.bea("import", source, "--account", NEW, "--duplicates", "include", "--apply", exit_code=4)["error"]

    assert book.ledger.read_text() == before
    assert [row["status"] for row in refused["result"]["rows"]] == [BLOCKED, BLOCKED, "new"]
    assert (refused["result"]["blocked"], refused["result"]["possible_duplicates"]) == (2, 0)
    assert refused["result"]["rows"][0]["reason"] == (
        f"Account '{NEW}' opens 2026-02-01 ({book.at('open ' + NEW)}), after this row's 2026-01-05. The entry "
        f"{book.at('WHOLE FOODS')} on {CARD} has this row's date, amount and text, so it may be this row. The balance "
        f"of {CARD} moved here on 2026-02-01 ({book.at('Card replaced')}) and counts that entry already: leave the "
        f"row out with --duplicates skip. If it is another transaction, made on {NEW}, re-date the open of that "
        f"account ({book.at('open ' + NEW)}) to 2026-01-05 or earlier and record it with bea add transaction."
    )
    assert refused["message"] == (
        "Import needs review; nothing was written. 2 rows are blocked by an account that opens after them; resolve "
        "them first."
    )


@pytest.mark.parametrize("closed", [CLOSE, ""])
def test_the_open_was_re_dated_as_the_old_advice_said(book: Book, closed: str) -> None:
    book.write(LEDGER + OPEN.replace("2026-02-01", "2026-01-05") + JANUARY + moved("96.85") + closed)
    source, before = book.export(FIRST, LAST, FEBRUARY), book.ledger.read_text()

    refused = book.bea("import", source, "--account", NEW, "--apply", exit_code=4)["error"]

    assert book.ledger.read_text() == before
    assert [row["status"] for row in refused["result"]["rows"]] == [HELD, HELD, "new"]
    assert refused["result"]["rows"][1]["reason"] == (
        f"The entry {book.at('CHIPOTLE')} on {CARD} has this row's date, amount and text, so it may be this row. The "
        f"balance of {CARD} moved here on 2026-02-01 ({book.at('Card replaced')}) and counts that entry already: "
        f"leave the row out with --duplicates skip. If it is another transaction, made on {NEW}, record it with bea "
        "add transaction."
    )
    book.apply(source, "--duplicates", "skip")
    assert (book.amounts(CARD), book.amounts(NEW)) == (OLD_ROWS, NEW_ROWS)


def test_a_card_with_one_purchase_and_the_open_re_dated(book: Book) -> None:
    """One row alike is enough here: it is all that the old card has, and its whole balance came over."""
    book.write(LEDGER + OPEN.replace("2026-02-01", "2026-01-05") + bought("2026-01-05", "WHOLE FOODS", "82.10"))
    book.ledger.write_text(book.ledger.read_text() + moved("82.10") + CLOSE)

    assert book.statuses(book.export(FIRST, FEBRUARY)) == [HELD, "new"]


def test_the_order_of_the_entries_of_one_day_does_not_matter(book: Book) -> None:
    """The last purchase on the old card is written below the transfer that counts it."""
    book.write(LEDGER + OPEN + JANUARY + moved("101.85") + bought("2026-02-01", "TEA", "5.00"))
    assert book.rows(book.export(FIRST, LAST))[0]["reason"].count(f". The balance of {CARD} moved here on ") == 1

    # Or the balance that moved leaves that purchase, and the old card is in use still.
    book.edit(("101.85", "96.85"))
    assert book.rows(book.export(FIRST, LAST))[0]["reason"].count(f". Part of the balance of {CARD} moved here") == 1


def test_include_still_books_a_row_that_the_ledger_can_take(book: Book) -> None:
    book.write(LEDGER + OPEN.replace("2026-02-01", "2026-01-05") + JANUARY + moved("96.85"))
    source = book.export(FIRST, LAST, FEBRUARY)

    assert book.apply(source, "--duplicates", "include")["written"] == 3

    assert book.owed(NEW) == Decimal("-255.10")
    # Each of them has its own id now.
    assert book.statuses(source) == ["duplicate", "duplicate", "duplicate"]


def test_the_note_on_the_settings_and_the_reasons_read_together(book: Book) -> None:
    """Without flags, as the second month is imported: the new card takes over what was remembered for the old one."""
    book.write(LEDGER).apply(book.export(FIRST, LAST, name="jan.csv"), account=CARD)
    book.edit((LEDGER, LEDGER + OPEN))
    book.ledger.write_text(book.ledger.read_text() + moved("96.85") + CLOSE)

    data = book.bea("import", book.export(FIRST, LAST, FEBRUARY), "--account", NEW)["data"]

    assert [row["status"] for row in data["rows"]] == [HELD, HELD, "new"]
    assert any(
        note.startswith(f"{CARD} was closed 2026-02-02, so {NEW} takes over the settings remembered for it.")
        for note in data["notes"]
    )
    assert not any("moved here" in note for note in data["notes"])


# --- a row the ledger has nowhere


BOOKS = "2026-01-12,BOOKS,-9.00"
BOOKED = "2026-01-12 -9.00"


def lacking(book: Book, source: str) -> str:
    """What the file's third row, the one that is nowhere, is told."""
    rows = book.rows(source)
    assert [row["status"] for row in rows] == [HELD, HELD, BLOCKED, "new"]
    reason: str = rows[2]["reason"]
    start = f"Account '{NEW}' opens 2026-02-01 ({book.at('open ' + NEW)}), after this row's 2026-01-12. "
    assert reason.startswith(start)
    return reason.removeprefix(start)


def test_a_row_that_the_balance_counts_goes_to_the_old_card(book: Book) -> None:
    """The bank's figure moved: without the row, the old card is left at what it is short of."""
    book.write(LEDGER + OPEN + JANUARY + moved("105.85") + CLOSE)
    source = book.export(FIRST, LAST, BOOKS, FEBRUARY)

    reason = lacking(book, source)

    assert reason == (
        f"No entry on {CARD} is this row. The balance of {CARD} moved here on 2026-02-01 "
        f"({book.at('Card replaced')}) and counts it already: without it, {CARD} is left at 9.00 USD. Record it "
        "there: bea add transaction --date 2026-01-12 --flag '!' --narration BOOKS "
        f"--posting '{CARD} -9.00 USD' --posting {FOOD}. If it was made on {NEW}, re-date that open to 2026-01-12 or "
        "earlier."
    )
    book.paste(reason)
    assert book.statuses(source) == [HELD, HELD, HELD, "new"]
    book.apply(source, "--duplicates", "skip")
    assert book.owed(CARD) == 0
    assert (BOOKED in book.amounts(CARD), book.owed(NEW)) == (True, Decimal("-167.25"))


def test_two_rows_that_the_balance_counts_together(book: Book) -> None:
    book.write(LEDGER + OPEN + JANUARY + moved("104.85") + CLOSE)
    source = book.export(FIRST, LAST, "2026-01-12,BOOKS,-8.00", "2026-01-13,TEA,-3.00", FEBRUARY)
    books, tea = (row["reason"] for row in book.rows(source)[2:4])
    assert "counts it already" in books and "counts it already" not in tea

    book.edit(("104.85", "107.85"))
    reasons = [row["reason"] for row in book.rows(source)[2:4]]

    assert all(f"counts it already: without it, {CARD} is left at 11.00 USD. Record it there: " in it for it in reasons)
    for reason in reasons:
        book.paste(reason)
    book.apply(source, "--duplicates", "skip")
    assert (book.owed(CARD), book.owed(NEW)) == (0, Decimal("-169.25"))


def test_what_the_old_card_did_after_its_balance_moved_is_not_looked_at(book: Book) -> None:
    book.write(LEDGER + OPEN + JANUARY + moved("96.85") + bought("2026-02-10", "LATE FEE", "3.00"))

    reason = lacking(book, book.export(FIRST, LAST, BOOKS, FEBRUARY))

    assert f"does not count it: {CARD} is left at 0 without it." in reason


def test_a_row_that_the_balance_leaves_out_comes_in_here(book: Book) -> None:
    """The ledger's own figure moved, so what the ledger lacked is not in it."""
    book.write(REPLACED)
    source = book.export(FIRST, LAST, BOOKS, FEBRUARY)

    assert lacking(book, source) == (
        f"No entry on {CARD} is this row. The balance of {CARD} moved here on 2026-02-01 "
        f"({book.at('Card replaced')}) and does not count it: {CARD} is left at 0 without it. Re-date that open to "
        "2026-01-12 or earlier, and the import adds the row to the balance here."
    )
    # On the very day, or as early as the file begins: the rows of the old card stay out.
    for day in ("2026-01-12", "2026-01-01"):
        book.write(REPLACED.replace(OPEN, OPEN.replace("2026-02-01", day)))
        assert book.statuses(source) == [HELD, HELD, "new", "new"]
        book.apply(source, "--duplicates", "skip")
        assert book.amounts(NEW) == [BOOKED, *NEW_ROWS]
        assert book.owed(CARD, NEW) == Decimal("-167.25")


@pytest.mark.parametrize("counted", [True, False])
def test_a_row_the_figures_say_nothing_about(book: Book, counted: bool) -> None:
    """Another entry is missing or wrong too, so it is for the user to say, and both ways are told."""
    book.write(LEDGER + OPEN + JANUARY + moved("110.00") + CLOSE)
    source = book.export(FIRST, LAST, BOOKS, FEBRUARY)

    reason = lacking(book, source)

    assert reason.endswith(
        "If the balance that moved leaves the row out, change that transaction by the same amount. If it was made on "
        f"{NEW}, re-date that open to 2026-01-12 or earlier."
    )
    assert "counts it" not in reason
    book.paste(reason)
    if not counted:
        book.edit((f"{CARD}  110.00", f"{CARD}  119.00"), (f"{NEW}  -110.00", f"{NEW}  -119.00"))
    left = book.owed(CARD)
    book.apply(source, "--duplicates", "skip")
    assert book.owed(NEW) == Decimal("-171.40") - (0 if counted else 9)
    assert (BOOKED in book.amounts(CARD), book.owed(CARD)) == (True, left)


def test_a_pad_that_takes_up_the_row(book: Book) -> None:
    pad = f"\n2026-01-06 pad {CARD} Equity:Opening-Balances\n2026-01-31 balance {CARD}  -105.85 USD\n"
    book.write(LEDGER + OPEN + JANUARY + pad + moved("105.85") + CLOSE)
    source = book.export(FIRST, LAST, BOOKS, FEBRUARY)

    reason = lacking(book, source)

    assert (
        f"and counts it already: the pad {book.at('pad ' + CARD)} makes up for it. Record it there once you have "
        "deleted that pad, which then has nothing to fill: bea add transaction --date 2026-01-12"
    ) in reason
    book.edit((pad.splitlines()[1] + "\n", ""))
    book.paste(reason)
    assert book.statuses(source) == [HELD, HELD, HELD, "new"]
    book.apply(source, "--duplicates", "skip")
    assert (BOOKED in book.amounts(CARD), book.owed(NEW)) == (True, Decimal("-167.25"))


def test_a_pad_that_makes_up_for_more_than_the_row(book: Book) -> None:
    """The pad stays, and fills the less for it."""
    pad = f"\n2026-01-01 pad {CARD} Equity:Opening-Balances\n2026-01-31 balance {CARD}  -505.85 USD\n"
    book.write(LEDGER + OPEN + JANUARY + pad + moved("505.85") + CLOSE)
    source = book.export(FIRST, LAST, BOOKS, FEBRUARY)

    reason = lacking(book, source)

    assert f"the pad {book.at('pad ' + CARD)} makes up for it. Record it there: bea add transaction" in reason
    book.paste(reason)
    book.apply(source, "--duplicates", "skip")
    assert (BOOKED in book.amounts(CARD), book.owed(NEW)) == (True, Decimal("-567.25"))


@pytest.mark.parametrize(("moves", "check"), [("105.85", "-96.85"), ("110.00", "-96.85")])
def test_a_balance_check_that_the_row_would_break_is_named(book: Book, moves: str, check: str) -> None:
    book.write(LEDGER + OPEN + JANUARY + f"\n2026-01-31 balance {CARD}  {check} USD\n" + moved(moves) + CLOSE)

    reason = lacking(book, book.export(FIRST, LAST, BOOKS, FEBRUARY))

    assert (
        f"Record it there with bea add transaction, and add it to the balance check {book.at('balance ' + CARD)} first."
    ) in reason
    book.edit((f"balance {CARD}  -96.85", f"balance {CARD}  -105.85"))
    book.bea("add", "transaction", "BOOKS", "--date", "2026-01-12", "--posting", f"{CARD} -9.00 USD", "--posting", FOOD)
    assert BOOKED in book.amounts(CARD)


def test_a_pad_and_a_check_before_the_row_do_not_matter(book: Book) -> None:
    """The pad filled the balance of January 10, and the row is of January 12."""
    pad = f"\n2026-01-06 pad {CARD} Equity:Opening-Balances\n2026-01-10 balance {CARD}  -92.10 USD\n"
    check = f"2026-01-31 balance {CARD}  -106.85 USD\n"
    book.write(LEDGER + OPEN + JANUARY + pad + check + moved("115.85") + CLOSE)
    source = book.export(FIRST, LAST, BOOKS, FEBRUARY)

    assert f"and add it to the balance check {book.at('2026-01-31 balance')} first." in lacking(book, source)

    book.edit((check, ""))
    reason = lacking(book, source)
    assert f"counts it already: without it, {CARD} is left at 9.00 USD. Record it there: bea add" in reason
    book.paste(reason)
    assert book.owed(CARD) == Decimal("10.00")


@pytest.mark.parametrize(("moves", "noted"), [("105.85", True), ("96.85", False)])
def test_a_missing_row_after_the_open_was_re_dated(book: Book, moves: str, noted: bool) -> None:
    """The row is new here, which is right only when the balance does not count it."""
    book.write(LEDGER + OPEN.replace("2026-02-01", "2026-01-05") + JANUARY + moved(moves) + CLOSE)

    data = book.bea("import", book.export(FIRST, LAST, BOOKS, FEBRUARY), "--account", NEW)["data"]

    assert [row["status"] for row in data["rows"]] == [HELD, HELD, "new", "new"]
    note = (
        f"Row 3 is new and on no entry of {CARD}. The balance of {CARD} moved here on 2026-02-01 "
        f"({book.at('Card replaced')}) and may count it already, as {CARD} is left at 9.00 USD. If so, delete the row "
        f"from feb.csv, or what was written for it, and record it on {CARD}."
    )
    assert (note in data["notes"]) is noted
    assert any("may count it already" in said for said in data["notes"]) is noted


def test_a_row_of_the_day_the_balance_moved_is_the_new_cards(book: Book) -> None:
    """What the old card is left at says nothing about it."""
    book.write(LEDGER + OPEN + JANUARY + moved("110.00") + CLOSE)

    data = book.bea("import", book.export(FIRST, LAST, "2026-02-01,GYM,-30.00", FEBRUARY), "--account", NEW)["data"]

    assert [row["status"] for row in data["rows"]] == [HELD, HELD, "new", "new"]
    assert not any("on no entry of" in note for note in data["notes"])


def test_the_side_of_the_transfer_is_no_missing_row(book: Book) -> None:
    """One old row, one that is missing, and the transfer the day before: the file repeats the old card's rows."""
    book.write(LEDGER + OPEN + bought("2026-01-05", "WHOLE FOODS", "82.10") + moved("82.10") + CLOSE)
    source = book.export(FIRST, BOOKS, "2026-01-31,FROM THE OLD CARD,-82.10", FEBRUARY)

    rows = book.rows(source)

    assert [row["status"] for row in rows] == [HELD, BLOCKED, HELD, "new"]
    assert f"No entry on {CARD} is this row." in rows[1]["reason"]


def test_a_row_between_the_two_cards(book: Book) -> None:
    """The old card was paid off and closed a week before the new one opened: the row is on neither."""
    book.write(
        LEDGER + OPEN + JANUARY + PAID.replace("2026-01-31", "2026-01-24") + CLOSE.replace("2026-02-02", "2026-01-25")
    )
    source = book.export(FIRST, LAST, "2026-01-28,BOOKS,-9.00", FEBRUARY)

    rows = book.rows(source)

    assert [row["status"] for row in rows] == [HELD, HELD, BLOCKED, "new"]
    # Not to the first old row's day, though the file begins there.
    assert rows[2]["reason"].endswith("after this row's 2026-01-28. Re-date that open to 2026-01-28 or earlier.")
    book.edit((OPEN, OPEN.replace("2026-02-01", "2026-01-28")))
    book.apply(source, "--duplicates", "skip")
    assert book.amounts(NEW) == ["2026-01-28 -9.00", "2026-02-06 -61.40"]


def test_what_the_old_card_holds_in_another_currency_says_nothing(book: Book) -> None:
    """A purchase in euros stays on it. The row is one in dollars."""
    euros = bought("2026-01-21", "BISTRO", "5.00").replace("USD", "EUR")
    book.write((LEDGER + OPEN).replace(" USD\n", "\n") + JANUARY + euros + moved("105.85"))
    source = book.export(FIRST, LAST, BOOKS, FEBRUARY)

    assert f"counts it already: without it, {CARD} is left at 9.00 USD. Record it there: " in lacking(book, source)

    book.edit(("105.85", "96.85"))
    assert f"does not count it: {CARD} is left at 0 without it." in lacking(book, source)
    book.edit((OPEN.replace(" USD", ""), OPEN.replace("2026-02-01", "2026-01-05")))
    data = book.bea("import", source, "--account", NEW)["data"]
    assert [row["status"] for row in data["rows"]] == [HELD, HELD, "new", "new"]
    assert not any("on no entry of" in note for note in data["notes"])


def test_a_missing_row_of_a_closed_card_after_the_open_was_re_dated(book: Book) -> None:
    """No balance moved here, but what is left on the old card is the row."""
    book.write(LEDGER + OPEN.replace("2026-02-01", "2026-01-05") + JANUARY + PAID.replace("96.85", "105.85") + CLOSE)

    data = book.bea("import", book.export(FIRST, LAST, BOOKS, FEBRUARY), "--account", NEW)["data"]

    assert [row["status"] for row in data["rows"]] == [HELD, HELD, "new", "new"]
    assert (
        f"Row 3 is new and on no entry of {CARD}. {CARD} was closed 2026-02-02 ({book.at('close ' + CARD)}) and may "
        f"lack it, as {CARD} is left at 9.00 USD. If so, delete the row from feb.csv, or what was written for it, and "
        f"record it on {CARD}."
    ) in data["notes"]


# --- several accounts


@pytest.mark.parametrize("name", ["Daily", "Bills"])
def test_one_account_split_in_two(book: Book, name: str) -> None:
    daily, bills = f"{CHECKING}:Daily", f"{CHECKING}:Bills"
    book.write(
        LEDGER
        + f"2026-02-01 open {daily} USD\n2026-02-01 open {bills} USD\n"
        + entry("2026-01-05", "PAYROLL", f"{CHECKING}  2500.00 USD", f"{FOOD}  -2500.00 USD")
        + entry("2026-01-20", "RENT", f"{CHECKING}  -1200.00 USD", f"{FOOD}  1200.00 USD")
        + entry("2026-02-01", "Split", f"{CHECKING}  -1300.00 USD", f"{daily}  1000.00 USD", f"{bills}  300.00 USD")
    )
    account, came = (daily, "1000.00") if name == "Daily" else (bills, "300.00")
    old = ["2026-01-05,PAYROLL,2500.00", "2026-01-20,RENT,-1200.00"]
    sides = ["2026-02-01,SPLIT OUT,-1300.00", f"2026-02-01,SPLIT IN,{came}"]
    source = book.export(*old, *sides, "2026-02-06,FEE,-1.00")

    assert book.statuses(source, account=account) == [HELD, HELD, HELD, HELD, "new"]
    book.apply(source, "--duplicates", "skip", account=account)

    assert book.amounts(account) == [f"2026-02-01 {came}", "2026-02-06 -1.00"]
    assert book.owed(CHECKING) == 0


def test_an_account_that_gives_a_part_away_and_stays(book: Book) -> None:
    """Its rows are the old account's still, and what is missing there may be counted or not."""
    new = "Assets:Daily"
    book.write(
        LEDGER
        + f"2026-02-01 open {new} USD\n"
        + entry("2026-01-05", "PAYROLL", f"{CHECKING}  2500.00 USD", f"{FOOD}  -2500.00 USD")
        + entry("2026-01-20", "RENT", f"{CHECKING}  -1200.00 USD", f"{FOOD}  1200.00 USD")
        + entry("2026-02-01", "Split", f"{CHECKING}  -500.00 USD", f"{new}  500.00 USD")
        + entry("2026-02-10", "GYM", f"{CHECKING}  -30.00 USD", f"{FOOD}  30.00 USD")
    )
    rows = book.rows(
        book.export(
            "2026-01-05,PAYROLL,2500.00", "2026-01-20,RENT,-1200.00", "2026-01-22,BOOKS,-3.00", "2026-02-10,GYM,-30.00"
        ),
        account=new,
    )

    # The gym after the split is a payment from the new account: both are in use.
    assert [row["status"] for row in rows] == [HELD, HELD, BLOCKED, "new"]
    assert (
        f"Part of the balance of {CHECKING} moved here on 2026-02-01 ({book.at('Split')}). Record it there: "
        f"bea add transaction --date 2026-01-22 --flag '!' --narration BOOKS --posting '{CHECKING} -3.00 USD' "
        f"--posting {FOOD}. If the balance that moved leaves the row out, change that transaction by the same amount."
    ) in rows[2]["reason"]


def test_two_cards_replaced_by_one(book: Book) -> None:
    book.write(
        LEDGER
        + f"2026-01-01 open {SECOND} USD\n"
        + OPEN
        + bought("2026-01-05", "WHOLE FOODS", "82.10")
        + bought("2026-01-20", "CHIPOTLE", "14.75", SECOND)
        + entry("2026-02-01", "Card replaced", f"{CARD}  82.10 USD", f"{SECOND}  14.75 USD", f"{NEW}  -96.85 USD")
    )
    source = book.export(FIRST, LAST, "2026-02-01,OLD CARD,82.10", "2026-02-01,SECOND CARD,14.75", FEBRUARY)

    rows = book.rows(source)

    assert [row["status"] for row in rows] == [HELD, HELD, HELD, HELD, "new"]
    assert [name in row["reason"] for row in rows[:4] for name in (CARD, SECOND)] == [True, False, False, True] * 2
    book.apply(source, "--duplicates", "skip")
    assert book.amounts(NEW) == NEW_ROWS

    # A row that is on neither: which one it was made on is not in the ledger.
    missing = book.export(FIRST, LAST, BOOKS, "2026-03-06,GYM,-30.00", name="mar.csv")
    reason = lacking(book, missing)
    assert reason == (
        f"No entry on {CARD} or {SECOND} is this row, and they came before {NEW}. Record it on the one it was made "
        "on, with bea add transaction. If the balance that moved from there leaves the row out, change the "
        f"transaction that moved it by the same amount. If it was made on {NEW}, re-date that open to 2026-01-12 or "
        "earlier."
    )

    # What the second card is left at says that it is a row of that one.
    left = (f"{SECOND}  14.75 USD\n  {NEW}  -96.85", f"{SECOND}  23.75 USD\n  {NEW}  -105.85")
    book.edit(left)
    reason = lacking(book, missing)
    assert f"No entry on {SECOND} is this row." in reason and f"--posting '{SECOND} -9.00 USD'" in reason
    assert f"counts it already: without it, {SECOND} is left at 9.00 USD." in reason
    # The same once the open is re-dated.
    book.edit((OPEN, OPEN.replace("2026-02-01", "2026-01-05")))
    data = book.bea("import", missing, "--account", NEW)["data"]
    assert data["rows"][2]["status"] == "new"
    assert any(note.startswith(f"Row 3 is new and on no entry of {SECOND}. ") for note in data["notes"])
    # Two rows, and what both cards are left at counts them.
    book.edit((f"{CARD}  82.10 USD", f"{CARD}  84.10 USD"), (f"{NEW}  -105.85", f"{NEW}  -107.85"))
    pair = book.export(FIRST, LAST, "2026-01-12,BOOKS,-8.00", "2026-01-13,TEA,-3.00", name="apr.csv")
    data = book.bea("import", pair, "--account", NEW)["data"]
    assert [row["status"] for row in data["rows"]] == [HELD, HELD, "new", "new"]
    said = next(note for note in data["notes"] if "on no entry of" in note)
    assert said.startswith(f"Rows 3, 4 are new and on no entry of {CARD} or {SECOND}. Part of the balance ")
    assert said.endswith(
        f"They may count them already, as {CARD} is left at 2.00 USD and {SECOND} is left at 9.00 USD. If so, delete "
        "the rows from apr.csv, or what was written for them, and record them on the account they were made on."
    )


def test_two_accounts_merged_one_of_them_overdrawn(book: Book) -> None:
    """In that one transaction the credit has the sign of the new account, and it came here all the same."""
    book.write(
        LEDGER
        + f"2026-01-01 open {SECOND} USD\n"
        + OPEN
        + bought("2026-01-05", "WHOLE FOODS", "82.10")
        + bought("2026-01-20", "REFUND", "-14.75", SECOND).replace("--", "")
        + entry("2026-02-01", "Card replaced", f"{CARD}  82.10 USD", f"{SECOND}  -14.75 USD", f"{NEW}  -67.35 USD")
    )
    refund, out, back = "2026-01-20,REFUND,14.75", "2026-02-01,OLD CARD,82.10", "2026-02-01,SECOND CARD,-14.75"

    rows = book.rows(book.export(FIRST, refund, out, back, FEBRUARY))

    assert [row["status"] for row in rows] == [HELD, HELD, HELD, HELD, "new"]
    assert f"The balance of {SECOND} moved here on 2026-02-01 ({book.at('Card replaced')}) and" in rows[1]["reason"]


def test_the_file_lists_the_rows_of_every_card_it_replaced(book: Book) -> None:
    """The open was re-dated. One row alike on the second card proves nothing, but the first card's two do."""
    book.write(
        LEDGER
        + f"2026-01-01 open {SECOND} USD\n"
        + OPEN.replace("2026-02-01", "2026-01-01")
        + bought("2026-01-04", "Groceries", "82.10")
        + bought("2026-01-18", "Lunch", "14.75")
        + bought("2026-01-22", "GYM", "30.00", SECOND)
        + entry("2026-02-01", "Card replaced", f"{CARD}  96.85 USD", f"{SECOND}  30.00 USD", f"{NEW}  -126.85 USD")
    )
    gym = "2026-01-22,GYM,-30.00"

    assert book.statuses(book.export(FIRST, LAST, gym, BOOKS, "2026-01-13,TEA,-3.00", FEBRUARY)) == [
        *[HELD] * 3,
        *["new"] * 3,
    ]


GROCERIES = bought("2026-01-05", "WHOLE FOODS", "82.10")


@pytest.mark.parametrize("opened", ["2026-02-01", "2026-01-05"])
def test_a_card_replaced_twice(book: Book, opened: str) -> None:
    book.write(
        LEDGER
        + f"2026-01-10 open {SECOND} USD\n"
        + OPEN.replace("2026-02-01", opened)
        + GROCERIES
        + moved("82.10", new=SECOND, date="2026-01-10")
        + bought("2026-01-20", "CHIPOTLE", "14.75", SECOND)
        + moved("96.85", old=SECOND)
    )
    source = book.export(FIRST, "2026-01-10,OUT,82.10", "2026-01-10,IN,-82.10", LAST, FEBRUARY)

    rows = book.rows(source)

    assert [row["status"] for row in rows] == [HELD, HELD, HELD, HELD, "new"]
    assert (
        f"The balance of {CARD} moved to {SECOND} on 2026-01-10 ({book.at('2026-01-10 *')}) and then here on "
        f"2026-02-01 ({book.at('2026-02-01 *')}) and counts that entry already"
    ) in rows[0]["reason"]
    assert f"The balance of {SECOND} moved here on 2026-02-01" in rows[3]["reason"]
    # The bank need not list the transfers: that each card has one more entry then says nothing.
    book.edit((GROCERIES, GROCERIES.replace("82.10", "72.10") + bought("2026-01-06", "TEA", "10.00")))
    short = book.export(FIRST.replace("82.10", "72.10"), "2026-01-06,TEA,-10.00", LAST, FEBRUARY, name="short.csv")
    rows = book.rows(short)
    assert [row["status"] for row in rows] == [HELD, HELD, HELD, "new"]
    assert [f" on {card} " in row["reason"] for row, card in zip(rows, (CARD, CARD, SECOND), strict=False)] == [
        True
    ] * 3
    book.edit((GROCERIES.replace("82.10", "72.10") + bought("2026-01-06", "TEA", "10.00"), GROCERIES))
    if opened == "2026-02-01":
        # A row of the first card that is nowhere. The second one was not open that day.
        reason = book.rows(book.export(FIRST, "2026-01-07,BOOKS,-9.00", name="more.csv"))[1]["reason"]
        assert f"No entry on {CARD} is this row." in reason and "does not count it" in reason
        # The same while other figures moved: it went through two transactions.
        book.edit((f"{CARD}  82.10 USD", f"{CARD}  90.00 USD"), (f"{SECOND}  -82.10 USD", f"{SECOND}  -90.00 USD"))
        reason = book.rows(book.export(FIRST, "2026-01-07,BOOKS,-9.00", name="more.csv"))[1]["reason"]
        assert "change those transactions by the same amount." in reason
        book.edit((f"{CARD}  90.00 USD", f"{CARD}  82.10 USD"), (f"{SECOND}  -90.00 USD", f"{SECOND}  -82.10 USD"))
    book.apply(source, "--duplicates", "skip")
    assert book.amounts(NEW) == NEW_ROWS


# --- a balance that did not move, and an account that is not open


THANKS = "2026-01-31,PAYMENT THANK YOU,96.85"


@pytest.mark.parametrize("opened", ["2026-02-01", "2026-01-01"])
@pytest.mark.parametrize("closed", [CLOSE, ""])
def test_a_card_paid_off_before_it_was_replaced(book: Book, opened: str, closed: str) -> None:
    """No transfer says what came before. The card that was closed does, or else the day the new one opened."""
    book.write(LEDGER + OPEN.replace("2026-02-01", opened) + JANUARY + PAID + closed)
    source = book.export(FIRST, LAST, THANKS, FEBRUARY)

    rows = book.rows(source)

    if not closed and opened == "2026-01-01":
        # Two cards in use since January, and nothing in the ledger that joins them.
        assert [row["status"] for row in rows] == ["new"] * 4
        return
    assert [row["status"] for row in rows] == [HELD, HELD, HELD, "new"]
    ended = f", which was closed 2026-02-02 ({book.at('close ' + CARD)})" if closed else ""
    assert f"feb.csv repeats rows of {CARD}{ended}: leave them out with --duplicates skip." in rows[0]["reason"]
    book.apply(source, "--duplicates", "skip")
    assert book.amounts(NEW) == ["2026-02-06 -61.40"]
    assert book.owed(CARD) == 0


def test_a_card_paid_off_on_the_day_the_new_one_opened(book: Book) -> None:
    book.write(LEDGER + OPEN + JANUARY + PAID.replace("2026-01-31", "2026-02-01"))

    source = book.export(FIRST, LAST, THANKS.replace("2026-01-31", "2026-02-01"), FEBRUARY)

    assert book.statuses(source) == [HELD, HELD, HELD, "new"]


def test_a_row_that_a_card_paid_off_lacks(book: Book) -> None:
    book.write(LEDGER + OPEN + JANUARY + PAID)
    source = book.export(FIRST, LAST, BOOKS, FEBRUARY)

    reason = lacking(book, source)

    assert reason == (
        f"feb.csv repeats rows of {CARD}, and no entry there is this row. If it was made on that account, record it "
        "there: bea add transaction --date 2026-01-12 --flag '!' --narration BOOKS "
        f"--posting '{CARD} -9.00 USD' --posting {FOOD}. If it was made on {NEW}, re-date that open to 2026-01-12 or "
        f"earlier, after deleting the rows that {CARD} has already from feb.csv."
    )
    # Two rows on their very days say whose rows the file lists, however many others are missing.
    more = [f"2026-01-{day},SHOP {day},-{day}.30" for day in range(21, 25)]
    for row in book.rows(book.export(FIRST, LAST, *more, name="more.csv"))[2:]:
        assert f"more.csv repeats rows of {CARD}, and no entry there is this row." in row["reason"]
    before = book.ledger.read_text()
    book.paste(reason)
    assert book.statuses(source) == [HELD, HELD, HELD, "new"]
    # The other way.
    book.write(before.replace(OPEN, OPEN.replace("2026-02-01", "2026-01-12")))
    book.apply(book.export(BOOKS, FEBRUARY))
    assert book.amounts(NEW) == [BOOKED, "2026-02-06 -61.40"]


@pytest.mark.parametrize("rest", [[FEBRUARY], ["2026-01-02,BOOKS,-9.00", FEBRUARY]])
def test_a_new_account_that_is_not_open_yet(book: Book, rest: list[str]) -> None:
    """The `open` the import asks for has the day of the first row that is not held. The old card's rows stay out."""
    book.write(LEDGER + JANUARY)
    source = book.export(FIRST, LAST, *rest)

    rows = book.rows(source)

    assert [row["status"] for row in rows] == [HELD, HELD, *[BLOCKED] * len(rest)]
    command = f"bea add open --account {NEW} --date {rest[0][:10]} -c USD"
    assert [row["reason"] for row in rows[2:]] == [f"Account '{NEW}' is not open. Run: {command}."] * len(rest)
    book.bea(*shlex.split(command)[1:])
    assert book.statuses(source) == [HELD, HELD, *["new"] * len(rest)]
    book.apply(source, "--duplicates", "skip")
    assert book.amounts(NEW) == [f"{row[:10]} {row.rsplit(',', 1)[1]}" for row in rest]


def test_no_open_is_asked_for_when_every_row_is_on_the_old_card(book: Book) -> None:
    book.write(LEDGER + JANUARY)

    data = book.apply(book.export(FIRST, LAST), "--duplicates", "skip")

    assert (data["written"], data["possible_duplicates"], data["blocked"]) == (0, 2, 0)


def test_an_account_that_a_plugin_opens(book: Book) -> None:
    """The plugin opens it on the day of its first row, so `include` can write what `skip` leaves out."""
    book.write(
        'plugin "beancount.plugins.auto_accounts"\noption "operating_currency" "USD"\n' + JANUARY + moved("96.85")
    )
    source = book.export(FIRST, LAST, FEBRUARY)

    assert book.statuses(source) == [HELD, HELD, "new"]
    assert book.statuses(source, "--duplicates", "include") == [HELD, HELD, "new"]
    book.apply(source, "--duplicates", "skip")
    assert book.amounts(NEW) == NEW_ROWS


#: Opens the new card on the day of its first entry, and nothing else.
OPENS_THE_CARD = """from beancount.core import data

__plugins__ = ["run"]


def run(entries, options):
    uses = (entry for entry in entries if any(leg.account == "{}" for leg in getattr(entry, "postings", ())))
    first = next(uses, None)
    if first is None:
        return entries, []
    opened = data.Open(data.new_metadata("<opens>", 0), first.date, "{}", None, None)
    return sorted([opened, *entries], key=data.entry_sortkey), []
"""


def test_the_category_is_to_be_open_for_the_rows_that_include_writes(book: Book) -> None:
    (book.folder / "opens_the_card.py").write_text(OPENS_THE_CARD.format(NEW, NEW))
    plugin = 'option "insert_pythonpath" "TRUE"\nplugin "opens_the_card"\n'
    book.write(LEDGER + plugin + JANUARY + moved("96.85"))
    options = "--default-account", "Expenses:Dining", "--duplicates", "include"

    reason = book.rows(book.export(FIRST, LAST, FEBRUARY), *options)[2]["reason"]

    assert reason == (
        "Account 'Expenses:Dining' is not open. Run: bea add open --account Expenses:Dining --date 2026-01-05 -c USD."
    )
    book.bea(*shlex.split(reason.removesuffix(".").split("Run: bea ")[1]))
    assert book.apply("feb.csv", *options)["written"] == 3


def test_a_row_like_one_on_another_account_when_a_plugin_opens_this_one(book: Book) -> None:
    """The plugin opens it earlier for an older row, so nothing is to be re-dated."""
    coffees = "".join(bought(f"2026-01-0{day}", "COFFEE", f"{day}.00") for day in (5, 6, 7))
    auto = 'plugin "beancount.plugins.auto_accounts"\noption "operating_currency" "USD"\n'
    book.write(auto + coffees + bought("2026-02-06", "WHOLE FOODS", "61.40", NEW))
    source = book.export("2026-01-05,COFFEE,-5.00", "2026-01-09,BOOKS,-9.00")

    row, books = book.rows(source)

    assert books["status"] == "new"
    assert (row["status"], row["reason"]) == (
        HELD,
        f"The entry {book.at('2026-01-05 *')} on {CARD} has this row's date, amount and text, so it may be this row: "
        f"--duplicates skip leaves it out. If it is a separate transaction of {NEW}, --duplicates include writes it.",
    )
    assert book.apply(source, "--duplicates", "include")["written"] == 2


def test_a_plugin_opens_it_and_no_balance_moved(book: Book) -> None:
    """The first card is in use still, so what it owes says nothing about a row that it lacks."""
    book.write('plugin "beancount.plugins.auto_accounts"\noption "operating_currency" "USD"\n' + JANUARY)

    data = book.bea("import", book.export(FIRST, LAST, FEBRUARY), "--account", NEW)["data"]

    assert [row["status"] for row in data["rows"]] == [HELD, HELD, "new"]
    assert not any(CARD in note for note in data["notes"])


# --- rows that only look alike


COFFEE = "2026-02-05,COFFEE,-5.00"


@pytest.mark.parametrize("closed", ["", "2026-03-01 close Liabilities:Card\n"])
def test_two_family_cards(book: Book, closed: str) -> None:
    """One coffee on each card on one day: the new card's is new, whatever was closed since."""
    there = "".join(
        bought(f"2026-02-{day:02d}", text, "5.00") for day, text in enumerate(["COFFEE"] * 3 + ["LUNCH"] * 5, 3)
    )
    book.write(LEDGER + OPEN + there + closed)

    data = book.apply(book.export(COFFEE, FEBRUARY))

    assert (data["written"], data["possible_duplicates"]) == (2, 0)
    assert book.amounts(NEW) == ["2026-02-05 -5.00", "2026-02-06 -61.40"]

    # Nor is it when the coffee is all that the old card bought in those days.
    book.write(LEDGER + OPEN + bought("2026-02-05", "COFFEE", "5.00") + closed)
    assert book.statuses(book.export(COFFEE)) == ["new"]


def test_a_coffee_on_each_card_before_the_old_ones_balance_moved(book: Book) -> None:
    """Both were in use for some days. The file lists one of the old card's five rows of them, so it is no old row."""
    there = "".join(bought(f"2026-02-0{day}", text, "5.00") for day, text in enumerate(["COFFEE"] * 3 + ["TEA"] * 2, 4))
    book.write(LEDGER + OPEN + there + moved("25.00", date="2026-02-10") + "2026-02-11 close Liabilities:Card\n")
    source = book.export("2026-02-04,GYM,-30.00", COFFEE, "2026-02-09,BOOKS,-9.00", "2026-02-12,TEA,-3.00")

    data = book.bea("import", source, "--account", NEW)["data"]

    assert [row["status"] for row in data["rows"]] == ["new"] * 4
    # It is said all the same: the balance that came here would count it.
    assert (
        f"Row 2 is new. The entry {book.at('2026-02-05')} on {CARD} has this row's date, amount and text. The balance "
        f"of {CARD} moved here on 2026-02-10 ({book.at('Card replaced')}). If the two are one transaction, delete the "
        "row from feb.csv, or its entry once it is written."
    ) in data["notes"]


def test_the_one_coffee_the_old_card_bought_in_those_days(book: Book) -> None:
    """It is all that the old card has there, but the file has two other rows of those days that the ledger has not."""
    coffee = bought("2026-02-05", "COFFEE", "5.00")
    book.write(LEDGER + OPEN + coffee + moved("5.00", date="2026-02-10") + "2026-02-11 close Liabilities:Card\n")

    data = book.bea("import", book.export("2026-02-04,GYM,-30.00", COFFEE, "2026-02-09,BOOKS,-9.00"), "--account", NEW)

    assert [row["status"] for row in data["data"]["rows"]] == ["new"] * 3
    assert any(note.startswith("Row 2 is new. The entry ") for note in data["data"]["notes"])


def test_half_of_the_old_cards_rows_are_no_list_of_them(book: Book) -> None:
    there = bought("2026-02-05", "COFFEE", "5.00") + bought("2026-02-07", "TEA", "3.00")
    book.write(LEDGER + OPEN + there + moved("8.00", date="2026-02-10") + "2026-02-11 close Liabilities:Card\n")

    data = book.bea("import", book.export(COFFEE, "2026-02-12,TEA,-3.00"), "--account", NEW)["data"]

    assert [row["status"] for row in data["rows"]] == ["new", "new"]
    assert any(note.startswith("Row 1 is new. The entry ") for note in data["notes"])


SAVINGS = "Assets:Savings"


@pytest.mark.parametrize(
    "transfer",
    [
        entry("2026-02-10", "To savings", f"{CHECKING}  -100.00 USD", f"{SAVINGS}  100.00 USD"),
        entry("2026-02-01", "PAYROLL", f"{CHECKING}  900.00 USD", f"{SAVINGS}  100.00 USD", f"{FOOD}  -1000.00 USD"),
    ],
)
def test_two_accounts_in_use_with_money_moving_between_them(book: Book, transfer: str) -> None:
    """A transfer that is not the first entry here, or pay that goes to both, moves nobody's balance."""
    fee = [entry("2026-02-01", "FEE", f"{on}  -5.00 USD", f"{FOOD}  5.00 USD") for on in (CHECKING, SAVINGS)]
    book.write(
        LEDGER
        + f"2026-01-20 open {SAVINGS} USD\n"
        + entry("2026-01-25", "FEE", f"{CHECKING}  -5.00 USD", f"{FOOD}  5.00 USD")
        + entry("2026-01-26", "TAX", f"{CHECKING}  -7.00 USD", f"{FOOD}  7.00 USD")
        + (fee[1] if "To savings" in transfer else "")
        + transfer
    )

    assert book.statuses(book.export("2026-01-25,FEE,-5.00", "2026-01-26,TAX,-7.00"), account=SAVINGS) == ["new"] * 2


def test_the_old_cards_rows_beside_many_of_the_new_one(book: Book) -> None:
    """The new card was in use for days before the balance moved. The file has all that the old one had then, or not."""
    book.write(LEDGER + OPEN.replace("2026-02-01", "2026-01-01") + JANUARY + moved("96.85") + CLOSE)
    source = book.export(FIRST, LAST, *(f"2026-01-{day},SHOP {day},-{day}.30" for day in range(21, 29)))

    assert book.statuses(source) == [HELD, HELD, *["new"] * 8]

    there = "".join(bought(f"2026-01-{day}", "TEA", "3.00") for day in range(21, 24))
    book.edit((JANUARY, JANUARY + there), ("96.85", "105.85"))
    data = book.bea("import", source, "--account", NEW)["data"]

    # Two of five are no proof, so they are new, and a note asks.
    assert [row["status"] for row in data["rows"]] == ["new"] * 10
    first, last = book.at("WHOLE FOODS"), book.at("CHIPOTLE")
    assert (
        f"Rows 1, 2 are new, and are like entries on {CARD} ({first}, {last}). The balance of {CARD} moved here on "
        f"2026-02-01 ({book.at('Card replaced')}). If they are the same transactions, delete the rows from feb.csv, or "
        "their entries once they are written."
    ) in data["notes"]


def test_a_second_card_that_opened_later(book: Book) -> None:
    """Nothing moved, and the file has a row equal to one of the first card's three."""
    book.write(LEDGER + OPEN + "".join(bought(f"2026-01-0{day}", "COFFEE", f"{day}.00") for day in (5, 6, 7)))
    source = book.export("2026-01-05,COFFEE,-5.00", "2026-01-09,BOOKS,-9.00")

    coffee, books = book.rows(source)

    assert (coffee["status"], books["status"]) == (HELD, BLOCKED)
    assert coffee["reason"] == (
        f"The entry {book.at('2026-01-05 *')} on {CARD} has this row's date, amount and text, so it may be this row: "
        f"--duplicates skip leaves it out. If it is a separate transaction of {NEW}, re-date the open of that account "
        f"({book.at('open ' + NEW)}) to 2026-01-05 or earlier."
    )
    assert books["reason"].endswith("after this row's 2026-01-09. Re-date that open to 2026-01-09 or earlier.")
    book.edit((OPEN, OPEN.replace("2026-02-01", "2026-01-05")))
    assert book.apply(source)["written"] == 2


def test_a_row_like_one_of_an_unrelated_account_is_not_held_for_the_amount_alone(book: Book) -> None:
    """Nothing came from the first card, and the file has one of its four amounts, in other words or on another day."""
    book.write(LEDGER + OPEN + "".join(bought(f"2026-01-0{day}", "COFFEE", f"{day}.00") for day in (5, 6, 7, 8)))

    for row in ("2026-01-05,PARKING,-5.00", "2026-01-06,COFFEE,-5.00"):
        assert book.statuses(book.export(row)) == [BLOCKED]


def test_one_old_entry_is_one_row(book: Book) -> None:
    """The file has the coffee twice, and the ledger once: the other one is missing there."""
    book.write(REPLACED)
    source = book.export(FIRST, FIRST, LAST, FEBRUARY)

    first, second, last, new = book.rows(source)

    assert [row["status"] for row in (first, second, last, new)] == [HELD, BLOCKED, HELD, "new"]
    assert f"No entry on {CARD} is this row." in second["reason"]

    # The entry is the first one's after the open is re-dated too, so no note says that it is the second as well.
    book.edit((OPEN, OPEN.replace("2026-02-01", "2026-01-05")))
    data = book.bea("import", source, "--account", NEW)["data"]
    assert [row["status"] for row in data["rows"]] == [HELD, "new", HELD, "new"]
    assert not any("If the two are one transaction" in note for note in data["notes"])


def test_the_entry_with_the_rows_text_is_a_better_one(book: Book) -> None:
    """Even on a card that was only closed, beside one of that amount and day on the card whose balance came here."""
    book.write(
        LEDGER
        + f"2026-01-01 open {SECOND} USD\n"
        + OPEN
        + bought("2026-01-05", "Groceries", "82.10")
        + bought("2026-01-05", "WHOLE FOODS", "82.10", SECOND)
        + moved("82.10")
        + f"2026-02-02 close {SECOND}\n"
    )

    first, market = book.rows(book.export(FIRST, "2026-01-05,MARKET,-82.10"))

    assert (first["status"], market["status"]) == (HELD, HELD)
    assert f"on {SECOND} has this row's date, amount and text" in first["reason"]
    assert f"on {CARD} has this row's date and amount, with another text" in market["reason"]


def test_a_row_of_the_new_card_is_found_there_first(book: Book) -> None:
    """The same purchase is on both, and the new card's entry answers."""
    book.write(REPLACED.replace(OPEN, OPEN.replace("2026-02-01", "2026-01-05")))
    book.ledger.write_text(book.ledger.read_text() + bought("2026-01-05", "WHOLE FOODS", "82.10", NEW))

    row = book.rows(book.export(FIRST, LAST, FEBRUARY))[0]

    assert row["reason"] == "Date, narration and source amount match; neither has a bank ID."


def test_the_transfer_goes_to_the_row_that_is_no_old_one(book: Book) -> None:
    """The old card's one purchase has the amount of the transfer, on its very day. The bank lists that a day later."""
    book.write(LEDGER + OPEN + bought("2026-02-01", "WHOLE FOODS", "82.10") + moved("82.10") + CLOSE)
    source = book.export("2026-02-01,WHOLE FOODS,-82.10", "2026-02-02,FROM THE OLD CARD,-82.10", FEBRUARY)

    old, came, new = book.rows(source)

    assert [row["status"] for row in (old, came, new)] == [HELD, HELD, "new"]
    assert f"The entry {book.at('WHOLE FOODS')} on {CARD} has this row's date, amount and text" in old["reason"]
    assert came["reason"].startswith(f"A transfer from {CARD} dated 1 day earlier already posts -82.10 USD to {NEW}; ")


# --- what stays as it was


OPENING = entry("2026-02-01", "Opening balance", f"{NEW}  -96.85 USD", "Equity:Opening-Balances  96.85 USD")
PAD = f"2026-02-01 pad {NEW} Equity:Opening-Balances\n2026-02-02 balance {NEW}  -96.85 USD\n"


@pytest.mark.parametrize("opening", ["", OPENING, PAD])
def test_the_openings_of_the_new_account_keep_their_text(book: Book, opening: str) -> None:
    """There is no older account here: the rows are the account's own, and its opening is to be restated."""
    book.write(LEDGER + OPEN + opening)

    first, last, _ = book.rows(book.export(FIRST, LAST, FEBRUARY))

    assert (first["status"], last["status"]) == (BLOCKED, BLOCKED)
    said = (
        f"Account '{NEW}' opens 2026-02-01 ({book.at('open ' + NEW)}), after this row's 2026-01-05. Re-date that open "
        "to 2026-01-05 or earlier."
    )
    review = {
        "": "",
        OPENING: (
            f" Review the 'Opening balance' transaction dated 2026-02-01 (at {book.ledger}:8): move or restate it to "
            "describe the balance before the imported history and avoid counting that history twice."
        ),
        PAD: "",
    }[opening]
    assert first["reason"] == said + review


def test_the_new_accounts_opening_beside_the_old_cards_rows(book: Book) -> None:
    """What was owed did not come from the old card in the ledger, but from `Equity:Opening-Balances`."""
    source = book.export(FIRST, LAST, BOOKS, FEBRUARY)
    book.write(LEDGER + OPEN + JANUARY + OPENING)
    review = f"Review the 'Opening balance' transaction dated 2026-02-01 ({book.at('Opening balance')}): "

    first, _, books, _ = book.rows(source)

    assert (first["status"], books["status"]) == (HELD, BLOCKED)
    assert review not in first["reason"] and books["reason"].count(review) == 1

    # That opening counts the rows once the open is older than they are.
    book.edit((OPEN, OPEN.replace("2026-02-01", "2026-01-05")))
    book.ledger.write_text(book.ledger.read_text() + CLOSE)
    said = f"The opening balance of {NEW} dated 2026-02-01 ({book.at('Opening balance')}) already counts this row."
    assert [row["reason"].startswith(said) for row in book.rows(source)[:3]] == [True] * 3


def test_the_opening_balance_of_the_old_card_counts_a_row(book: Book) -> None:
    """The ledger began on January 10, with what the first purchase made up."""
    opening = entry("2026-01-10", "Opening balance", f"{CARD}  -82.10 USD", "Equity:Opening-Balances  82.10 USD")
    book.write(
        (LEDGER + OPEN).replace(f"2026-01-01 open {CARD}", f"2026-01-10 open {CARD}")
        + opening
        + bought("2026-01-20", "CHIPOTLE", "14.75")
        + moved("96.85")
        + CLOSE
    )
    source = book.export(FIRST, LAST, FEBRUARY)

    first, last, new = book.rows(source)

    assert [row["status"] for row in (first, last, new)] == [HELD, HELD, "new"]
    assert first["reason"] == (
        f"The opening balance of {CARD} dated 2026-01-10 ({book.at('Opening balance')}) counts this row. The balance "
        f"of {CARD} moved here on 2026-02-01 ({book.at('Card replaced')}) and counts it already: leave the row out "
        "with --duplicates skip."
    )
    book.apply(source, "--duplicates", "skip")
    assert book.amounts(NEW) == NEW_ROWS


def test_a_row_from_before_the_old_card_was_open(book: Book) -> None:
    book.write(
        (LEDGER + OPEN).replace(f"2026-01-01 open {CARD}", f"2026-01-10 open {CARD}")
        + bought("2026-01-20", "CHIPOTLE", "14.75")
        + moved("14.75")
    )

    first, last, _ = book.rows(book.export(FIRST, LAST, FEBRUARY))

    assert (first["status"], last["status"]) == (BLOCKED, HELD)
    assert first["reason"].endswith(
        f"The balance of {CARD} moved here on 2026-02-01 ({book.at('Card replaced')}). If that balance counts this row "
        "already, delete the row from feb.csv. If not, re-date that open to 2026-01-05 or earlier, after closing "
        f"{CARD} with bea add close."
    )


# --- the other readers


IDS = "Date,Description,Amount,Transaction ID"


@pytest.mark.parametrize(
    ("ids", "says"),
    [(("T1", "T2"), "bank ID and amount"), (("T8", "T9"), "with another text"), (("T2", "T1"), "with another text")],
)
def test_rows_with_the_banks_ids(book: Book, ids: tuple[str, str], says: str) -> None:
    """The bank keeps its IDs under the new number, gives new ones, or gives them once more."""
    january = bought("2026-01-05", "Groceries", "82.10", meta=f'bank_id: "{ids[0]}"')
    january += bought("2026-01-20", "Lunch", "14.75", meta=f'bank_id: "{ids[1]}"')
    book.write(LEDGER + OPEN + january + moved("96.85") + CLOSE)
    source = book.export(f"{FIRST},T1", f"{LAST},T2", f"{FEBRUARY},T3", header=IDS)

    rows = book.rows(source)

    assert [row["status"] for row in rows] == [HELD, HELD, "new"]
    assert says in rows[0]["reason"]
    book.apply(source, "--duplicates", "skip")
    assert book.amounts(NEW) == NEW_ROWS


def test_an_id_of_another_amount_is_another_row(book: Book) -> None:
    """The bank numbers the rows of each download from one."""
    january = bought("2026-01-05", "Groceries", "82.10", meta='bank_id: "2"')
    book.write(LEDGER + OPEN + january + bought("2026-01-07", "Lunch", "14.75", meta='bank_id: "1"') + moved("96.85"))

    first, last = book.rows(book.export(f"{FIRST},1", "2026-01-07,CHIPOTLE,-14.75,2", header=IDS))

    assert (first["match"]["lineno"], last["match"]["lineno"]) == tuple(
        int(book.at(text).rsplit(":", 1)[1]) for text in ("Groceries", "Lunch")
    )


def test_a_payment_to_the_old_card_is_no_purchase_on_it(book: Book) -> None:
    """It was imported to checking from a row like this one, and has the opposite sign on the old card."""
    advance = "2026-01-10,ADVANCE,-50.00"
    book.write(LEDGER).apply(book.export(advance, name="jan.csv"), account=CHECKING)
    book.edit((FOOD + " ", CARD + " "), (LEDGER, LEDGER + OPEN.replace("2026-02-01", "2026-01-05")))
    book.ledger.write_text(book.ledger.read_text() + JANUARY + moved("46.85") + CLOSE)

    assert book.statuses(book.export(FIRST, advance, LAST, FEBRUARY)) == [HELD, "new", HELD, "new"]


def test_ofx_with_the_same_ids_under_the_new_number(
    book: Book, monkeypatch: pytest.MonkeyPatch, beangulp_engine: str
) -> None:
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    old = [("DEBIT", "20260105", "-82.10", "F1", "WHOLE FOODS", None), ("DEBIT", "20260120", "-14.75", "F2", "X", None)]
    write_ofx(book.folder / "jan.qfx", [*old], acctid="CARD-1")
    book.write(LEDGER).apply("jan.qfx", account=CARD)
    book.edit((LEDGER, LEDGER + OPEN), ('"WHOLE FOODS"', '"Groceries"'))
    book.ledger.write_text(book.ledger.read_text() + moved("96.85") + CLOSE)
    write_ofx(
        book.folder / "feb.qfx", [*old, ("DEBIT", "20260206", "-61.40", "F3", "WHOLE FOODS", None)], acctid="CARD-2"
    )

    rows = book.rows("feb.qfx")

    assert [(row["status"], row["id_source"]) for row in rows] == [(HELD, "bank"), (HELD, "bank"), ("new", "bank")]
    assert "has this row's bank ID and amount" in rows[0]["reason"]
    book.apply("feb.qfx", "--duplicates", "skip")
    assert book.amounts(NEW) == NEW_ROWS


IMPORTER = """
import csv, datetime
from beancount.core import amount, data, number

class Bank:
    name = "bank"
    def identify(self, path): return path.endswith(".csv")
    def account(self, path): return "{account}"
    def extract(self, path, existing):
        found = []
        with open(path) as lines:
            for line, row in enumerate(csv.DictReader(lines), 2):
                units = amount.Amount(number.D(row["Amount"]), "USD")
                legs = [data.Posting("{account}", units, None, None, None, None)]
                legs.append(data.Posting("Expenses:Uncategorized", -units, None, None, None, None))
                day = datetime.date.fromisoformat(row["Date"])
                meta = data.new_metadata(path, line)
                found.append(data.Transaction(meta, day, "*", None, row["Description"], frozenset(), frozenset(), legs))
        return found

CONFIG = [Bank()]
"""


def test_a_python_importer(book: Book) -> None:
    importer = book.folder / "replaced_account_importers.py"
    importer.write_text(IMPORTER.format(account=CARD))
    book.write(LEDGER)
    book.bea("import", book.export(FIRST, LAST, name="jan.csv"), "--config", str(importer), "--apply")
    book.edit((LEDGER, LEDGER + OPEN), ('"WHOLE FOODS"', '"Groceries"'), ('"CHIPOTLE"', '"Lunch"'))
    book.ledger.write_text(book.ledger.read_text() + moved("96.85") + CLOSE)
    importer.write_text(IMPORTER.format(account=NEW))
    source = book.export(FIRST, LAST, FEBRUARY)

    rows = book.bea("import", source, "--config", str(importer))["data"]["rows"]

    assert [row["status"] for row in rows] == [HELD, HELD, "new"]
    assert "was imported from a row with this date, description and amount" in rows[0]["reason"]
    book.bea("import", source, "--config", str(importer), "--duplicates", "skip", "--apply")
    assert book.amounts(NEW) == NEW_ROWS


@pytest.mark.parametrize("change", ["currency", "root"])
def test_what_no_row_is_compared_with(book: Book, change: str, monkeypatch: pytest.MonkeyPatch) -> None:
    """Another currency is another row, and an account that did not come before is not searched after the `open`."""
    if change == "currency":
        book.write(
            (LEDGER + OPEN).replace(" USD\n", "\n")
            + JANUARY.replace(" USD", " EUR")
            + moved("96.85").replace(" USD", " EUR")
        )
        rows = book.rows(book.export(FIRST, LAST, FEBRUARY))
        assert [row["status"] for row in rows] == [BLOCKED, BLOCKED, "new"]
        return
    from bea_engine import importing, replaced

    def fails(*args: Any, **kwargs: Any) -> None:
        raise AssertionError("most imports are spared the search")

    monkeypatch.setattr(replaced, "find", fails)
    book.write(LEDGER + OPEN + JANUARY)
    mapping = "date=Date,narration=Description,amount=Amount"
    source = book.folder / book.export(FEBRUARY)
    data = importing.answer(book.ledger, source, csv_mapping=mapping, csv_account=NEW)
    assert [row["status"] for row in data["rows"]] == ["new"]


def test_a_flag_and_words_that_need_quotes_reach_the_printed_command(book: Book) -> None:
    """The command writes the row as the import would have, whatever a bank puts in a description."""
    book.write(LEDGER + OPEN + JANUARY + moved("105.85") + CLOSE)
    odd = '2026-01-12,"JOE\'S $5 ""BOOKS"" & MORE",-9.00'
    source = book.export(FIRST, LAST, odd, FEBRUARY)

    book.paste(lacking(book, source))

    assert 'JOE\'S $5 \\"BOOKS\\" & MORE' in book.ledger.read_text()
    assert book.statuses(source) == [HELD, HELD, HELD, "new"]
