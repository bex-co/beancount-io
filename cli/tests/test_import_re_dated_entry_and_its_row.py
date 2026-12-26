"""An entry dated onto the day of another equal row answers for its own row alone (w1/754).

The bus fare of 30 January was dated 2 February, and 2 February has an equal
fare of its own. The next export lists both. The first is the entry, by its own
id, which leaves the second as a payment the ledger lacks. It was a possible
duplicate of that entry, and `--duplicates skip` left it out.
"""

from __future__ import annotations

from decimal import Decimal

import pytest

from tests.test_import_bank_adds_ids import write_entry
from tests.test_import_merchant_column_added import MERCHANT
from tests.test_import_moved_entry import CHECKING, RENAMED, SAVINGS, Book, digest, held_from, rename
from tests.test_import_moved_entry import book as book

JANUARY, FEBRUARY = "2026-01-30,BUS FARE,-2.75", "2026-02-02,BUS FARE,-2.75"
IDS = "Date,Description,Amount,Transaction ID"
LOOKS_ALIKE = "Date, narration and source amount match; neither has a bank ID."
TO_SAVINGS = '[[rule]]\nmatch = "transfer"\naccount = "Assets:Savings"\n'


def re_date(book: Book, count: int = 1, *, day: str = "2026-02-02") -> None:
    """The first `count` entries of 30 January get another date."""
    book.edit(lambda text: text.replace("2026-01-30 !", f"{day} !", count))


def statuses(rows: list[dict[str, object]]) -> list[object]:
    return [row["status"] for row in rows]


@pytest.mark.parametrize("order", [1, -1])
@pytest.mark.parametrize("header", ["Date,Description,Amount", MERCHANT, IDS])
def test_an_equal_row_on_the_new_day_is_new(book: Book, header: str, order: int) -> None:
    january, february = JANUARY, FEBRUARY
    if header == MERCHANT:
        january, february = (row.replace(",BUS", ",Metro,BUS") for row in (JANUARY, FEBRUARY))
    elif header == IDS:
        january, february = f"{JANUARY},T1", f"{FEBRUARY},T2"
    book.book(book.export("jan.csv", january, header=header), CHECKING)
    re_date(book)
    both = book.export("feb.csv", *[january, february][::order], header=header)

    assert statuses(book.rows(both, "--account", CHECKING))[::order] == ["duplicate", "new"]

    data = book.book(both, CHECKING, "--duplicates", "skip")
    assert (data["written"], data["possible_duplicates"]) == (1, 0)
    assert book.balance(CHECKING) == Decimal("-5.50")
    assert book.statuses(both) == ["duplicate", "duplicate"]


def test_two_fares_of_the_new_day(book: Book) -> None:
    """The second is a possible duplicate of the first, as two equal rows of one day always are."""
    book.book(book.export("jan.csv", JANUARY), CHECKING)
    re_date(book)

    entry, first, second = book.rows(book.export("feb.csv", JANUARY, FEBRUARY, FEBRUARY), "--account", CHECKING)

    assert statuses([entry, first, second]) == ["duplicate", "new", "possible_duplicate"]
    assert (
        second["reason"] == "Date, narration and source amount match row 2 of this import; neither row has a bank ID."
    )


@pytest.mark.parametrize("re_dated", [1, 2])
@pytest.mark.parametrize("order", [1, -1])
def test_two_fares_of_the_old_day(book: Book, order: int, re_dated: int) -> None:
    book.book(book.export("jan.csv", JANUARY, JANUARY), CHECKING, "--duplicates", "include")
    re_date(book, re_dated)
    february = book.export("feb.csv", *[JANUARY, JANUARY, FEBRUARY][::order])

    assert statuses(book.rows(february, "--account", CHECKING))[::order] == ["duplicate", "duplicate", "new"]


def test_the_fare_of_the_new_day_is_in_the_ledger_too(book: Book) -> None:
    book.book(book.export("jan.csv", JANUARY, FEBRUARY), CHECKING)
    re_date(book)

    rows = book.rows(book.export("feb.csv", JANUARY, FEBRUARY, FEBRUARY), "--account", CHECKING)

    assert statuses(rows) == ["duplicate", "duplicate", "possible_duplicate"]
    assert rows[2]["match"]["lineno"] == rows[1]["match"]["lineno"] != rows[0]["match"]["lineno"]


def test_an_entry_typed_by_hand_is_named_instead(book: Book) -> None:
    """The fare of the new day is in the ledger. With the last day first in the file it met the re-dated one below."""
    book.book(book.export("jan.csv", JANUARY), CHECKING)
    typed = f'2026-02-02 * "Bus fare"\n  {CHECKING}  -2.75 USD\n  Expenses:Rent\n\n'
    book.edit(lambda text: text.replace("2026-01-30 !", f"{typed}2026-02-02 !"))

    fare, entry = book.rows(book.export("feb.csv", FEBRUARY, JANUARY), "--account", CHECKING)

    assert (entry["status"], fare["reason"]) == ("duplicate", LOOKS_ALIKE)
    assert str(fare["match"]["entry"]).startswith('2026-02-02 * "Bus fare"')


def test_a_file_without_the_old_row_still_asks(book: Book) -> None:
    """It looks like the entry as it stands, and nothing in the file says that it is another."""
    book.book(book.export("jan.csv", JANUARY), CHECKING)
    re_date(book)

    (row,) = book.rows(book.export("feb.csv", FEBRUARY), "--account", CHECKING)

    assert (row["status"], row["reason"]) == ("possible_duplicate", LOOKS_ALIKE)


def test_a_file_that_starts_inside_the_old_day_still_asks(book: Book) -> None:
    """Of two equal fares it lists one, as number 1. The re-dated entry is number 2, which no row of the file is."""
    book.book(book.export("jan.csv", JANUARY, JANUARY), CHECKING, "--duplicates", "include")
    book.edit(lambda text: "2026-02-02 !".join(text.rsplit("2026-01-30 !", 1)))

    old, new = book.rows(book.export("feb.csv", JANUARY, FEBRUARY), "--account", CHECKING)

    assert (old["status"], new["reason"]) == ("duplicate", LOOKS_ALIKE)


@pytest.mark.parametrize("day", ["2026-01-30", "2026-01-31"])
def test_an_entry_that_kept_its_date_is_asked_about_as_before(book: Book, day: str) -> None:
    """A second equal row of the entry's day, and a re-dated entry on a day that has no other row."""
    book.book(book.export("jan.csv", JANUARY), CHECKING)
    if day != "2026-01-30":
        re_date(book, day=day)

    rows = book.rows(book.export("feb.csv", JANUARY, JANUARY, FEBRUARY), "--account", CHECKING)

    assert statuses(rows) == ["duplicate", "possible_duplicate" if day == "2026-01-30" else "new", "new"]


def test_the_time_of_day(book: Book) -> None:
    january, february = (row.replace(",", " 08:15,", 1) for row in (JANUARY, FEBRUARY))
    book.book(book.export("jan.csv", january), CHECKING)
    re_date(book)

    assert statuses(book.rows(book.export("feb.csv", january, february), "--account", CHECKING)) == ["duplicate", "new"]
    # At another time the row of January may not be the entry, so nothing is settled about either.
    later = january.replace("08:15", "19:40")
    rows = book.rows(book.export("mar.csv", later, february), "--account", CHECKING)
    assert statuses(rows) == ["possible_duplicate", "possible_duplicate"]


def test_a_row_whose_entry_another_row_takes_by_its_time(book: Book) -> None:
    """The new export lists the fares the other way round, so each number is on the entry of the other hour.

    The first entry has the id of a release before 0.3.1. The second row was
    left without an entry once the first had taken the one of its own hour, and
    was booked again.
    """
    morning, noon = (JANUARY.replace(",", f" {clock},", 1) for clock in ("08:15", "11:40"))
    book.book(book.export("jan.csv", morning, noon), CHECKING, "--duplicates", "include")
    older = digest("2026-01-30", "-2.75", "BUS FARE", CHECKING)
    book.edit(lambda text: text.replace(book.ids()[0], f"csv:sha256:{older}"))
    re_date(book, 2)

    rows = book.rows(book.export("feb.csv", noon, morning), "--account", CHECKING)

    assert statuses(rows) == ["possible_duplicate", "possible_duplicate"]
    assert ["11:40" in row["match"]["entry"] for row in rows] == [True, False]
    # A row of a third hour has neither of the two times, and stays new.
    later = morning.replace("08:15", "19:40")
    assert statuses(book.rows(book.export("mar.csv", noon, later), "--account", CHECKING))[1] == "new"


def test_a_row_whose_entry_no_other_row_takes(book: Book) -> None:
    """It keeps the answer about that entry's time of day, whatever an older id reaches."""
    morning, noon = (JANUARY.replace(",", f" {clock},", 1) for clock in ("08:15", "11:40"))
    book.book(book.export("jan.csv", morning, noon), CHECKING, "--duplicates", "include")
    older = digest("2026-01-30", "-2.75", "BUS FARE", CHECKING)
    book.edit(lambda text: text.replace(book.ids()[1], f"csv:sha256:{older}"))

    (row,) = book.rows(book.export("feb.csv", noon), "--account", CHECKING)

    assert row["status"] == "possible_duplicate" and "timed 08:15:00, but this row is timed 11:40:00" in row["reason"]


def test_an_entry_held_for_a_row_by_its_former_account(book: Book) -> None:
    """The account was renamed, so the row is asked about. The entry is no second row then either."""
    book.book(book.export("jan.csv", JANUARY), CHECKING)
    rename(book)
    re_date(book)

    old, new = book.rows(book.export("feb.csv", JANUARY, FEBRUARY), "--account", RENAMED)

    assert held_from(old, CHECKING) and new["status"] == "new"


def test_a_reference_that_the_bank_uses_again(book: Book) -> None:
    """It names no row for sure, so the entry can still be the equal one of its new day."""
    pay = "2026-01-30,BUS PASS,-60.00,P1"
    book.book(book.export("jan.csv", pay, header=IDS), CHECKING)
    re_date(book, day="2026-02-27")
    later = [pay.replace("2026-01-30", "2026-02-27").replace("P1", ref) for ref in ("P1", "P2")]

    rows = book.rows(book.export("feb.csv", pay, *later, header=IDS), "--account", CHECKING)
    assert statuses(rows) == ["possible_duplicate", "duplicate", "possible_duplicate"]

    rows = book.rows(book.export("feb.csv", pay, later[1], header=IDS), "--account", CHECKING)
    assert statuses(rows) == ["possible_duplicate", "possible_duplicate"]


@pytest.mark.parametrize("dated", ["2026-01-30", "2026-01-31"])
def test_a_transfer_with_the_ids_of_both_accounts(book: Book, dated: str) -> None:
    """Checking books it on 30 January and savings on the 31st. Savings has an equal row on the 30th as well."""
    came = "2026-01-31,TRANSFER,300.00"
    lines = [
        f'{dated} * "Transfer"',
        f'  import-id: "csv:sha256:{digest("2026-01-30", "-300 USD", "TRANSFER", CHECKING)}"',
        f'  import-id-2: "csv:sha256:{digest("2026-01-31", "300 USD", "TRANSFER", SAVINGS)}"',
        f"  {CHECKING}  -300.00 USD",
        f"  {SAVINGS}  300.00 USD",
    ]
    book.edit(lambda text: text + "\n" + "\n".join(lines) + "\n")
    savings = book.export("savings.csv", came.replace("01-31", "01-30"), came)

    assert book.statuses(savings, "--account", SAVINGS) == ["new", "duplicate"]
    # Alone, the row of the 30th may be the transfer as it stands on that day, or its other side.
    alone = book.export("alone.csv", came.replace("01-31", "01-30"))
    assert book.statuses(alone, "--account", SAVINGS) == ["possible_duplicate"]


def test_an_entry_with_the_ids_of_two_rows(book: Book) -> None:
    """A person made one entry of a pending and a posted row: a third is asked about only when it has no ID (w1/760)."""
    write_entry(book, "Bus fare", "-2.75", 'import-id: "bank:T1"', 'import-id-2: "bank:T2"', day="2026-02-02")
    rows = [f"{row},{ref}" for row, ref in [(JANUARY, "T1"), (FEBRUARY, "T2"), (FEBRUARY, "T3"), (FEBRUARY, "")]]

    found = book.rows(book.export("feb.csv", *rows, header=IDS), "--account", CHECKING)

    assert statuses(found) == ["duplicate", "duplicate", "new", "possible_duplicate"]
    assert (found[2]["match"], found[3]["match"]["row"]) == (None, 3)


@pytest.mark.parametrize("day", ["2026-01-30", "2026-02-02"])
@pytest.mark.parametrize("order", [1, -1])
def test_an_entry_with_the_hashes_of_two_rows(book: Book, order: int, day: str) -> None:
    """Each is in the ledger by its own id. The one of the other day was new beside the first, and was booked again."""
    ids = [digest(bought, "-2.75 USD", "BUS FARE", CHECKING) for bought in ("2026-01-30", "2026-02-02")]
    both = [f'import-id: "csv:sha256:{ids[0]}"', f'import-id-2: "csv:sha256:{ids[1]}"']
    write_entry(book, "Bus fare", "-2.75", *both, day=day)

    rows = book.rows(book.export("feb.csv", *[JANUARY, FEBRUARY][::order]), "--account", CHECKING)

    assert statuses(rows) == ["duplicate", "duplicate"]
