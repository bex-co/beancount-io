"""An entry re-dated before its bank's export gained a payee column (w1/752).

The rent of 30 January is for February, so its entry was dated 1 February. Then
the bank added a Merchant column. The hash the entry holds has no payee, which
found the entry and was ignored, because the entry's date was not the row's: the
rent of the overlap was booked again, exit 0. An entry that kept its date was
an exact duplicate all along, and still is.
"""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

import pytest
from typer.testing import CliRunner

from cli.main import app
from tests.test_import_bank_adds_ids import write_entry
from tests.test_import_moved_entry import (
    CHECKING,
    FEBRUARY_RENT,
    IMPORTER,
    OWN_IDS,
    RENAMED,
    RENT,
    ROW,
    SAVINGS,
    TIDY,
    Book,
    digest,
    held_from,
    rename,
)
from tests.test_import_moved_entry import book as book

runner = CliRunner()

MERCHANT = "Date,Merchant,Description,Amount"
MERCHANT_IDS = f"{MERCHANT},Transaction ID"
ELM = RENT.replace("RENT", "Elm Street LLC,RENT")
FEBRUARY_ELM = FEBRUARY_RENT.replace("RENT", "Elm Street LLC,RENT")
HASH = f"csv:sha256:{digest(*ROW, CHECKING)}"
EXACT = f"import-id {HASH} is already in the ledger."

#: One purchase as the old export has it, and three merchants' rows of it in the new one, the last without a name.
CARD = "2026-01-30,CARD PURCHASE,-5.00"
PEETS, STARBUCKS, NOBODY = (f"2026-01-30,{shop},CARD PURCHASE,-5.00" for shop in ("PEETS", "STARBUCKS", ""))
BOUGHT = ("2026-01-30", "-5 USD", "CARD PURCHASE")
FIRST, SECOND = (f"csv:sha256:{digest(*BOUGHT, CHECKING, *number)}" for number in ((), ("2",)))


def held(row: dict[str, object], day: str | None = "2026-02-01") -> bool:
    """Whether a row is held back as an entry imported from an equal row, which is dated `day` now, if any other."""
    since = f", and is dated {day} now" if day else ""
    said = f"was first imported from a row with this date, description and amount{since}, so it may be this row."
    return row["status"] == "possible_duplicate" and said in str(row["reason"])


def matched(row: dict[str, object]) -> str:
    """The first line of the entry a row is held back or skipped as."""
    match = row["match"]
    assert isinstance(match, dict)
    return str(match["entry"]).splitlines()[0]


def purchases(book: Book, *lines: str) -> None:
    """Equal purchases imported from the old export, each with its own first line since; "" leaves one as it was."""
    book.book(book.export("jan.csv", *[CARD] * len(lines)), CHECKING, "--duplicates", "include")
    assert book.ids() == [FIRST, SECOND][: len(lines)]
    written = '2026-01-30 ! "CARD PURCHASE"'
    first, *rest = book.ledger.read_text().split(written)
    book.ledger.write_text(first + "".join((line or written) + part for line, part in zip(lines, rest, strict=True)))


def as_read(book: Book, *rows: str, header: str = MERCHANT) -> dict[str, dict[str, object]]:
    """What the new export's rows are, by merchant. No entry is named for two of them."""
    found = book.rows(book.export("feb.csv", *rows, header=header), "--account", CHECKING)
    lines = [row["match"]["lineno"] for row in found if row["match"]]
    assert len(lines) == len(set(lines)), found
    return {line.split(",")[1]: row for line, row in zip(rows, found, strict=True)}


@pytest.mark.parametrize("mapping", [(), ("--csv", "date=Date,payee=Merchant,narration=Description,amount=Amount")])
@pytest.mark.parametrize("tidied", ["date", "all"])
def test_a_re_dated_entry_holds_its_row_back(book: Book, tidied: str, mapping: tuple[str, ...]) -> None:
    book.book(book.export("jan.csv", RENT), CHECKING)
    book.edit(TIDY[tidied])
    february = book.export("feb.csv", ELM, FEBRUARY_ELM, header=MERCHANT)
    before = book.ledger.read_text()

    refused = book.bea("import", february, "--account", CHECKING, *mapping, "--apply", exit_code=4)["error"]

    assert book.ledger.read_text() == before
    row, new = refused["result"]["rows"]
    line = book.line(" ! ")
    assert row["status"] == "possible_duplicate"
    assert row["reason"] == (
        f"The entry at {book.ledger}:{line} was first imported from a row with this date, description and amount, "
        f"and is dated {'2026-02-01' if tidied == 'date' else '2026-02-20'} now, so it may be this row."
    )
    assert (row["match"]["lineno"], row["match"]["row"], row["id_source"]) == (line, None, "hash")
    assert new["status"] == "new"

    data = book.book(february, CHECKING, *mapping, "--duplicates", "skip")
    assert (data["written"], data["possible_duplicates"]) == (1, 1)
    assert book.balance(CHECKING) == Decimal("-2400.00")


@pytest.mark.parametrize("tidied", ["nothing", "narration", "payee"])
def test_an_entry_that_kept_its_date_stays_an_exact_duplicate(book: Book, tidied: str) -> None:
    book.book(book.export("jan.csv", RENT), CHECKING)
    book.edit(TIDY[tidied])

    row, new = book.rows(book.export("feb.csv", ELM, FEBRUARY_ELM, header=MERCHANT), "--account", CHECKING)

    assert (row["status"], row["reason"], new["status"]) == ("duplicate", EXACT, "new")


@pytest.mark.parametrize("day", ["2026-01-30", "2026-02-01"])
def test_an_edited_amount_keeps_its_answer(book: Book, day: str) -> None:
    """Older ids held a rounded amount, so one names an entry only while the amounts agree."""
    book.book(book.export("jan.csv", RENT), CHECKING)
    book.edit(lambda text: TIDY["amount"](text).replace("2026-01-30", day))

    assert book.statuses(book.export("feb.csv", ELM, header=MERCHANT), "--account", CHECKING) == ["new"]


def test_an_entry_with_an_edited_amount_takes_no_row(book: Book) -> None:
    """It names one of the merchants, and is still not found: the row's own entry stays that row's."""
    purchases(book, '2026-01-30 ! "Starbucks" "Latte"', "")
    book.edit(lambda text: text.replace("5.00", "6.00", 2))

    rows = as_read(book, PEETS, STARBUCKS)

    assert (rows["STARBUCKS"]["status"], rows["PEETS"]["status"]) == ("duplicate", "new")


def test_the_words_of_the_report(book: Book) -> None:
    book.book(book.export("jan.csv", RENT), CHECKING)
    book.edit(TIDY["date"])
    february = book.export("feb.csv", ELM, header=MERCHANT)

    result = runner.invoke(app, ["--no-input", "--file", str(book.ledger), "import", february, "--account", CHECKING])

    line = book.line("RENT ELM ST")
    assert result.exit_code == 0, result.output
    assert f"Row 1: The entry at {book.ledger}:{line} was first imported from a row with this date," in result.stdout
    assert f"Existing entry at {book.ledger}:{line}:\n2026-02-01 ! " in result.stdout


def test_the_month_after(book: Book) -> None:
    """The question comes back while the exports reach the entry, and nothing is booked twice."""
    book.book(book.export("jan.csv", RENT), CHECKING)
    book.edit(TIDY["all"])
    book.book(book.export("feb.csv", ELM, FEBRUARY_ELM, header=MERCHANT), CHECKING, "--duplicates", "skip")
    book.edit(lambda text: text.replace("2026-02-27 !", "2026-03-01 !"))
    march = book.export("mar.csv", ELM, FEBRUARY_ELM, "2026-03-30,Elm Street LLC,RENT ELM ST,-1200.00", header=MERCHANT)

    january, february, new = book.rows(march)

    assert held(january, "2026-02-20")
    assert (february["status"], new["status"]) == ("duplicate", "new")
    book.book(march, CHECKING, "--duplicates", "skip")
    assert book.balance(CHECKING) == Decimal("-3600.00")


def test_include_books_the_row_beside_the_entry(book: Book) -> None:
    book.book(book.export("jan.csv", RENT), CHECKING)
    book.edit(TIDY["date"])
    february = book.export("feb.csv", ELM, header=MERCHANT)

    assert book.book(february, CHECKING, "--duplicates", "include")["written"] == 1

    assert book.balance(CHECKING) == Decimal("-2400.00")
    assert book.statuses(february) == ["duplicate"]


@pytest.mark.parametrize("both", [True, False])
def test_a_real_payment_on_the_new_date_is_new(book: Book, both: bool) -> None:
    """The entry is the row of 30 January, so it is not the one of 1 February too."""
    book.book(book.export("jan.csv", CARD), CHECKING)
    book.edit(lambda text: text.replace("2026-01-30 !", "2026-02-01 !"))
    later = PEETS.replace("2026-01-30", "2026-02-01")
    february = book.export("feb.csv", *([PEETS] if both else []), later, header=MERCHANT)

    rows = book.rows(february, "--account", CHECKING)

    if both:
        assert held(rows[0]) and rows[1]["status"] == "new"
        book.book(february, CHECKING, "--duplicates", "skip")
        assert book.balance(CHECKING) == Decimal("-10.00")
        assert book.statuses(february) == ["possible_duplicate", "duplicate"]
    else:
        # Alone it looks like the entry as it stands, and is asked about as any such row is.
        assert rows[0]["reason"] == "Date, narration and source amount match; neither has a bank ID."


# --- merchants that share a description


@pytest.mark.parametrize("order", [1, -1])
@pytest.mark.parametrize("re_dated", [(True, True), (True, False), (False, True)])
def test_two_merchants_are_each_one_entry(book: Book, re_dated: tuple[bool, bool], order: int) -> None:
    purchases(book, *('2026-02-01 ! "CARD PURCHASE"' if late else "" for late in re_dated))

    rows = list(as_read(book, *[PEETS, STARBUCKS][::order]).values())

    # The numbers of the old export say which row is which: nothing else does.
    assert [held(row) for row in rows] == list(re_dated)
    assert [row["status"] == "duplicate" for row in rows] == [not late for late in re_dated]


@pytest.mark.parametrize("order", [1, -1])
def test_an_entry_answers_for_the_row_of_its_payee(book: Book, order: int) -> None:
    """One of the two was booked, and its entry says whose it is. The other is another purchase."""
    purchases(book, '2026-02-01 ! "Starbucks" "Latte"')

    rows = as_read(book, *[PEETS, STARBUCKS][::order])
    assert held(rows["STARBUCKS"]) and rows["PEETS"]["status"] == "new"

    book.book(str(book.folder / "feb.csv"), CHECKING, "--duplicates", "skip")
    assert '2026-01-30 ! "PEETS" "CARD PURCHASE"' in book.ledger.read_text()
    assert book.balance(CHECKING) == Decimal("-10.00")
    rows = as_read(book, *[PEETS, STARBUCKS][::-order])
    assert held(rows["STARBUCKS"]) and rows["PEETS"]["status"] == "duplicate"


@pytest.mark.parametrize("order", [1, -1])
def test_a_payee_leaves_the_entry_without_one_to_the_other_row(book: Book, order: int) -> None:
    purchases(book, '2026-02-01 ! "Starbucks" "Latte"', "")

    rows = as_read(book, *[PEETS, STARBUCKS][::order])

    assert held(rows["STARBUCKS"]) and "Latte" in matched(rows["STARBUCKS"])
    assert (rows["PEETS"]["status"], matched(rows["PEETS"])) == ("duplicate", '2026-01-30 ! "CARD PURCHASE"')


@pytest.mark.parametrize("order", [1, -1])
def test_the_entry_of_the_rows_day_goes_first(book: Book, order: int) -> None:
    """Both entries were given the merchant's name. The one that kept its date is that row, as it always was."""
    purchases(book, '2026-02-01 ! "Starbucks" "Latte"', '2026-01-30 ! "Starbucks" "Beans"')

    rows = as_read(book, *[PEETS, STARBUCKS][::order])

    assert (rows["STARBUCKS"]["status"], matched(rows["STARBUCKS"])) == (
        "duplicate",
        '2026-01-30 ! "Starbucks" "Beans"',
    )
    assert held(rows["PEETS"]) and "Latte" in matched(rows["PEETS"])


@pytest.mark.parametrize("day", ["2026-01-30", "2026-02-02"])
@pytest.mark.parametrize("order", [1, -1])
def test_a_row_without_a_merchant_beside_one_with_it(book: Book, order: int, day: str) -> None:
    """A blank cell keeps the old kind of id, which is on the entry of the other row here."""
    purchases(book, '2026-02-01 ! "Peets" "Beans"', f'{day} ! "CARD PURCHASE"')

    rows = as_read(book, *[PEETS, NOBODY][::order])

    assert held(rows["PEETS"]) and "Beans" in matched(rows["PEETS"])
    assert matched(rows[""]) == f'{day} ! "CARD PURCHASE"'
    assert rows[""]["status"] == "duplicate" if day == "2026-01-30" else held(rows[""], day)


@pytest.mark.parametrize("order", [1, -1])
def test_a_row_without_a_merchant_whose_own_entry_was_re_dated(book: Book, order: int) -> None:
    purchases(book, '2026-01-30 ! "Peets" "Beans"', '2026-02-01 ! "CARD PURCHASE"')

    rows = as_read(book, *[PEETS, NOBODY][::order])

    assert rows["PEETS"]["status"] == "duplicate" and "Beans" in matched(rows["PEETS"])
    assert rows[""]["status"] != "new" and matched(rows[""]).startswith("2026-02-01")


def test_a_row_without_a_merchant_is_the_entry_that_its_own_id_names(book: Book) -> None:
    """The other entry kept its date and names no merchant either, so it is the other row."""
    purchases(book, '2026-02-01 ! "CARD PURCHASE"', "")

    rows = as_read(book, NOBODY, PEETS)

    assert [row["status"] for row in rows.values()] == ["duplicate", "duplicate"]
    assert matched(rows[""]).startswith("2026-02-01") and matched(rows["PEETS"]).startswith("2026-01-30")


def test_a_row_without_a_merchant_keeps_the_entry_of_its_day(book: Book) -> None:
    """The re-dated entry names no merchant, so it takes the row that is left."""
    purchases(book, "", '2026-02-01 ! "CARD PURCHASE"')
    book.edit(lambda text: text.replace('2026-01-30 ! "CARD PURCHASE"', '2026-01-30 ! "Tidied" "Beans"'))

    rows = as_read(book, NOBODY, PEETS)

    assert rows[""]["status"] == "duplicate" and "Tidied" in matched(rows[""])
    assert held(rows["PEETS"])


def test_an_export_that_starts_inside_the_day(book: Book) -> None:
    """The file has only one of the two rows, and numbers it 1. The payee and the day say more than that number."""
    purchases(book, '2026-02-01 ! "Starbucks" "Latte"', '2026-02-02 ! "Peets" "Beans"')
    assert held(as_read(book, PEETS)["PEETS"], "2026-02-02")
    assert held(as_read(book, STARBUCKS)["STARBUCKS"])

    book.edit(lambda text: text.replace("2026-02-02 !", "2026-01-30 !"))
    assert as_read(book, PEETS)["PEETS"]["reason"] == "Date, payee and source amount match; neither has a bank ID."


def test_the_payee_says_more_than_the_day(book: Book) -> None:
    purchases(book, '2026-02-01 ! "Peets" "Beans"', '2026-01-30 ! "Corner shop" "Latte"')

    row = as_read(book, PEETS)["PEETS"]

    assert held(row) and "Beans" in matched(row)


@pytest.mark.parametrize("day", ["2026-01-30", "2026-02-01"])
def test_a_later_export_in_another_order(book: Book, day: str) -> None:
    """STARBUCKS was booked under its own id in February, so the old entry is still the other row's."""
    purchases(book, f'{day} ! "CARD PURCHASE"')
    book.book(
        book.export("feb.csv", PEETS, STARBUCKS, header=MERCHANT),
        CHECKING,
        *(("--duplicates", "skip") if day != "2026-01-30" else ()),
    )
    assert book.balance(CHECKING) == Decimal("-10.00")

    rows = as_read(book, STARBUCKS, PEETS)

    assert rows["STARBUCKS"]["status"] == "duplicate" and "STARBUCKS" in matched(rows["STARBUCKS"])
    assert held(rows["PEETS"]) if day != "2026-01-30" else rows["PEETS"]["status"] == "duplicate"


def test_a_row_takes_the_entry_of_its_number_first(book: Book) -> None:
    """PEETS was booked beside its old entry, which is free then. STARBUCKS is still the second purchase."""
    purchases(book, '2026-02-01 ! "CARD PURCHASE"', '2026-02-02 ! "CARD PURCHASE"')
    book.book(book.export("feb.csv", PEETS, header=MERCHANT), CHECKING, "--duplicates", "include")

    rows = as_read(book, PEETS, STARBUCKS)

    assert rows["PEETS"]["status"] == "duplicate" and "PEETS" in matched(rows["PEETS"])
    assert held(rows["STARBUCKS"], "2026-02-02")


def test_the_time_of_day(book: Book) -> None:
    morning, evening = "2026-01-30 09:15,{}CARD PURCHASE,-5.00", "2026-01-30 17:30,{}CARD PURCHASE,-5.00"
    book.book(book.export("jan.csv", morning.format("")), CHECKING)
    book.edit(lambda text: text.replace("2026-01-30 !", "2026-02-01 !"))

    rows = as_read(book, evening.format("PEETS,"), morning.format("STARBUCKS,"))
    assert held(rows["STARBUCKS"]) and rows["PEETS"]["status"] == "new"

    row = as_read(book, evening.format("PEETS,"))["PEETS"]
    assert held(row)
    assert str(row["reason"]).endswith(
        "It is timed 09:15:00 and this row 17:30:00, so this row may also be a separate transaction."
    )


def test_a_row_that_is_asked_about_for_its_time_leaves_the_entry_to_another(book: Book) -> None:
    """The row without a merchant has the id of an entry of another hour, which is what it is asked about."""
    hours = ("17", "11", "08")
    old = [f"2026-01-30 {hour}:00,CARD PURCHASE,-5.00" for hour in hours]
    book.book(book.export("jan.csv", *old), CHECKING, "--duplicates", "include")
    book.edit(lambda text: text.replace("2026-01-30 !", "2026-02-01 !").replace("2026-02-01 !", "2026-01-30 !", 2))
    rows = [
        f"2026-01-30 {hour}:00,{shop},CARD PURCHASE,-5.00"
        for hour, shop in (("08", "PEETS"), ("11", ""), ("17", "ZOOT"))
    ]

    found = book.rows(book.export("feb.csv", *rows, header=MERCHANT), "--account", CHECKING)

    assert "new" not in [row["status"] for row in found]
    assert held(found[2])


def test_the_time_says_which_row_a_re_dated_entry_is(book: Book) -> None:
    """No column has changed. The purchase of 17:00, new in this export, has the number that the one of 11:00 had."""
    old, middle, new = (f"2026-01-30 {hour}:00,CARD PURCHASE,-5.00" for hour in ("08", "11", "17"))
    book.book(book.export("jan.csv", old, middle), CHECKING, "--duplicates", "include")
    book.edit(lambda text: text.replace("2026-01-30 !", "2026-02-01 !"))

    first, bought, known = book.rows(book.export("feb.csv", old, new, middle), "--account", CHECKING)

    assert (first["status"], bought["status"]) == ("duplicate", "new")
    assert held(known)


def test_a_row_with_an_entry_of_another_hour_and_one_moved_to_the_account(book: Book) -> None:
    morning, evening = "2026-01-30 09:15,CARD PURCHASE,-5.00", "2026-01-30 17:30,CARD PURCHASE,-5.00"
    book.book(book.export("savings.csv", evening), SAVINGS)
    book.edit(lambda text: text.replace(f"  {SAVINGS} ", f"  {CHECKING} ").replace('"CARD PURCHASE"', '"Latte"'))
    book.book(book.export("jan.csv", morning), CHECKING, "--duplicates", "include")

    (row,) = book.rows(book.export("feb.csv", evening), "--account", CHECKING)

    assert held_from(row, SAVINGS)


# --- the payee read from another column (`payer=`)

PAID = "Date,From,To,Text,Amount"
PAYEE_ONLY = "date=Date,payee=To,narration=Text,amount=Amount"
ACME, BETA = (f"2026-01-30,{who},Erika,SALARY,2500.00" for who in ("Acme", "Beta"))


@pytest.mark.parametrize("line", ['2026-02-01 ! "Erika" "SALARY"', '2026-02-01 * "Acme" "January pay"'])
def test_a_payer_column_added_beside_the_payee(book: Book, line: str) -> None:
    book.book(book.export("jan.csv", ACME, header=PAID), CHECKING, "--csv", PAYEE_ONLY)
    book.edit(lambda text: text.replace('2026-01-30 ! "Erika" "SALARY"', line))
    february = book.export("feb.csv", ACME, BETA, header=PAID)

    row, other = book.rows(february, "--account", CHECKING, "--csv", f"{PAYEE_ONLY},payer=From")

    assert held(row) and matched(row) == line
    assert other["status"] == "new"


def test_a_payer_column_and_an_entry_moved_to_the_account(book: Book) -> None:
    book.book(book.export("jan.csv", ACME, header=PAID), SAVINGS, "--csv", PAYEE_ONLY)
    book.edit(
        lambda text: text.replace(f"  {SAVINGS} ", f"  {CHECKING} ").replace(
            '2026-01-30 ! "Erika" "SALARY"', '2026-02-01 ! "Pay"'
        )
    )

    (row,) = book.rows(
        book.export("feb.csv", ACME, header=PAID), "--account", CHECKING, "--csv", f"{PAYEE_ONLY},payer=From"
    )

    assert held_from(row, SAVINGS)


# --- other changes at the same time


def test_an_entry_moved_to_the_account_and_one_of_its_own(book: Book) -> None:
    """Two entries with the old hash of one purchase, under two accounts' names, are two of the three rows."""
    book.book(book.export("savings.csv", CARD), SAVINGS)
    book.edit(lambda text: text.replace(f"  {SAVINGS} ", f"  {CHECKING} ").replace("2026-01-30 !", "2026-02-03 !"))
    write_entry(book, "Own", "-5.00", f'import-id: "{FIRST}"', day="2026-02-01")

    rows = list(as_read(book, PEETS, STARBUCKS, PEETS.replace("PEETS", "ZOOT")).values())

    assert [row["status"] for row in rows] == ["possible_duplicate", "possible_duplicate", "new"]
    assert sorted((held(row), held_from(row, SAVINGS)) for row in rows[:2]) == [(False, True), (True, False)]


def test_an_account_renamed_before_the_column_came(book: Book) -> None:
    book.book(book.export("jan.csv", RENT), CHECKING)
    rename(book)
    book.edit(TIDY["all"])

    row, new = book.rows(book.export("feb.csv", ELM, FEBRUARY_ELM, header=MERCHANT), "--account", RENAMED)

    assert held_from(row, CHECKING) and new["status"] == "new"


@pytest.mark.parametrize(
    ("name", "ids"), [("Peets", ("T1", "")), ("Peets", ("", "T2")), ("Starbucks", ("", "T2")), ("Cup", ("", "T2"))]
)
def test_an_id_column_that_not_every_row_fills(book: Book, name: str, ids: tuple[str, str]) -> None:
    """The entry answers for the row of its payee, with an ID or without. Else the row with one keeps its answer."""
    purchases(book, f'2026-02-01 ! "{name}" "Beans"')

    rows = as_read(
        book, *(f"{row},{own}" for row, own in zip((PEETS, STARBUCKS), ids, strict=True)), header=MERCHANT_IDS
    )

    asked, new = ("PEETS", "STARBUCKS") if name == "Peets" else ("STARBUCKS", "PEETS")
    assert (rows[asked]["status"], rows[new]["status"]) == ("possible_duplicate", "new")
    assert held(rows[asked]) == (rows[asked]["id_source"] == "hash")
    assert ("but no bank ID" in str(rows[asked]["reason"])) == (rows[asked]["id_source"] == "bank")


def test_a_replaced_cards_rows_and_the_new_cards_own(book: Book) -> None:
    """The new card has a re-dated entry of its own, and its download repeats an equal row of the old card."""
    old, new = "Liabilities:Card", "Liabilities:New"
    book.edit(lambda text: text + f"2026-01-10 open {new}\n")
    book.book(book.export("old.csv", CARD), old)
    book.edit(
        lambda text: (
            text.replace("2026-01-30 !", "2026-01-31 !")
            + f'\n2026-02-10 * "Card replaced"\n  {old}  5.00 USD\n  {new}  -5.00 USD\n2026-02-11 close {old}\n'
        )
    )
    own = f'import-id: "csv:sha256:{digest(*BOUGHT, new)}"'
    write_entry(book, "Own", "-5.00", own, account=new, day="2026-02-01")
    february = book.export("feb.csv", PEETS, STARBUCKS, "2026-02-12,PEETS,CARD PURCHASE,-7.00", header=MERCHANT)

    first, second, third = book.rows(february, "--account", new)

    assert held(first)
    assert second["status"] == "possible_duplicate" and f"on {old} was imported from a row" in str(second["reason"])
    assert third["status"] == "new"


def test_one_listed_row_with_an_id_is_the_entry_of_its_number(book: Book) -> None:
    """As before: with a bank ID the number goes first, whether the entry was re-dated or not."""
    purchases(book, '2026-02-01 ! "Latte"', '2026-01-30 ! "Beans"')

    row = as_read(book, f"{NOBODY},T1", header=MERCHANT_IDS)[""]

    assert "but no bank ID" in str(row["reason"]) and "Latte" in matched(row)


def test_no_column_changed_and_the_first_of_two_equal_rows_is_not_in_the_ledger(book: Book) -> None:
    """Its entry was deleted. The other one has the second row's own id, so the first is `new`, as before."""
    purchases(book, "", '2026-02-01 ! "Beans"')
    book.edit(lambda text: text.replace(text[text.index("2026-01-30 !") : text.index("2026-02-01 !")], ""))

    assert book.statuses(book.export("feb.csv", CARD), "--account", CHECKING) == ["new"]


# --- other ids that name no payee


def test_an_id_of_an_older_release(book: Book) -> None:
    """Releases before 0.3.1 wrote the amount with two decimals and no commodity. No column has to be added for it."""
    older = digest("2026-01-30", "-1200.00", "RENT ELM ST", CHECKING)
    write_entry(book, "Rent", "-1200.00", f'import-id: "csv:sha256:{older}"', day="2026-02-01")

    assert held(book.rows(book.export("feb.csv", RENT), "--account", CHECKING)[0])
    assert held(book.rows(book.export("mar.csv", ELM, header=MERCHANT), "--account", CHECKING)[0])
    near = book.export("near.csv", ELM.replace("-1200.00", "-1200.001"), header=MERCHANT)
    assert book.statuses(near, "--account", CHECKING) == ["new"]


@pytest.mark.parametrize("day", ["2026-01-30", "2026-02-01"])
def test_a_python_importer_that_starts_to_give_payees(book: Book, day: str) -> None:
    """One that writes its ids by bea's rule: their hash has the payee now, and the one on the entry has none."""
    importer = book.folder / "merchant_column_importers.py"
    before = IMPORTER.format(filed=CHECKING, account=CHECKING, own=OWN_IDS["convention"])
    importer.write_text(before)
    book.bea("import", book.export("jan.csv", RENT), "--config", str(importer), "--apply")
    book.edit(lambda text: TIDY["narration"](text).replace("2026-01-30 *", f"{day} *"))
    after = before.replace('"*", None,', '"*", row["Merchant"],').replace(
        'row["Description"], "', 'row["Merchant"].upper(), row["Description"], "'
    )
    importer.write_text(after)
    assert after.count('row["Merchant"]') == 2

    row, new = book.rows(book.export("feb.csv", ELM, FEBRUARY_ELM, header=MERCHANT), "--config", str(importer))

    assert held(row, day if day != "2026-01-30" else None) and row["id_source"] == "importer"
    assert new["status"] == "new"


def test_a_description_with_the_character_that_separates_the_fields(book: Book) -> None:
    book.book(book.export("jan.csv", "2026-01-30,RENT|ELM,-1200.00"), CHECKING)
    book.edit(lambda text: text.replace('2026-01-30 ! "RENT|ELM"', '2026-02-01 ! "January rent"'))

    (row,) = book.rows(
        book.export("feb.csv", "2026-01-30,Elm,RENT|ELM,-1200.00", header=MERCHANT), "--account", CHECKING
    )

    assert held(row)


def test_only_the_rows_of_one_payee_column_are_looked_up_twice(book: Book, monkeypatch: pytest.MonkeyPatch) -> None:
    """The search has no cost of its own: no row is hashed again for it."""
    from bea_engine import importing

    book.book(book.export("jan.csv", RENT), CHECKING)
    book.edit(TIDY["date"])
    source = Path(book.export("feb.csv", ELM, FEBRUARY_ELM, header=MERCHANT))
    real, hashed = importing._hash_import_ids, []

    def counting(*args: object, **kwargs: object) -> object:
        hashed.append(args[0])
        return real(*args, **kwargs)  # type: ignore[arg-type]

    monkeypatch.setattr(importing, "_hash_import_ids", counting)
    mapping = "date=Date,payee=Merchant,narration=Description,amount=Amount"
    data = importing.answer(book.ledger, source, csv_mapping=mapping, csv_account=CHECKING)

    assert (data["ready"], data["possible_duplicates"], len(hashed)) == (1, 1, 2)
