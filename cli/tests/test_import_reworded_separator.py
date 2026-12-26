r"""A row with a `|` or `\` in its text, whose entry was reworded (w1/754).

An older id joins a payee and a narration without framing a `|` in either, so
it can name another split of the text and counts only while the texts agree
(w5/900). Card networks write `MERCHANT\CITY\STATE`. When a bank added a
Merchant column, the older id found the entry of such a row, was ignored
because the entry had been reworded, and the row was booked again, exit 0.
"""

from __future__ import annotations

from decimal import Decimal

import pytest

from tests.test_import_bank_adds_ids import write_entry
from tests.test_import_merchant_column_added import MERCHANT, MERCHANT_IDS, PAID, PAYEE_ONLY, matched
from tests.test_import_merchant_column_added import held as held_since
from tests.test_import_moved_entry import CHECKING, RENAMED, SAVINGS, Book, digest, held_from, rename
from tests.test_import_moved_entry import book as book

DINER, PIPED = r"SQ *DINER\OAKLAND\CA", "SQ *DINER|OAKLAND|CA"
JANUARY = ("2026-01-30", "-20 USD")
TWIN = "Date, narration and source amount match; neither has a bank ID."
#: What a person makes of the entry's first line.
WORDED = {"narration": '"Dinner with Ana"', "both": '"Cafe Roma" "Dinner"'}


def held(row: dict[str, object]) -> bool:
    """Whether a row is held back as an entry of its day that has another text."""
    said = (
        "was first imported from a row with this date, description and amount, and has another payee or narration "
        "now, so it may be this row."
    )
    return row["status"] == "possible_duplicate" and said in str(row["reason"])


def line(text: str, *, day: str = "2026-01-30", shop: str | None = None, amount: str = "-20.00") -> str:
    """One row of an export, with a merchant when the export has that column."""
    return ",".join([day, *([] if shop is None else [shop]), text, amount])


def written(text: str) -> str:
    r"""A text as the ledger spells it: `\` is an escape there."""
    return '"' + text.replace("\\", "\\\\") + '"'


def booked(book: Book, text: str, *lines: str, header: str = "Date,Description,Amount") -> None:
    """January's equal rows of one text, each with its own first line since; "" leaves one as it was."""
    january = book.export("jan.csv", *[line(text)] * len(lines), header=header)
    book.book(january, CHECKING, "--duplicates", "include")
    first, *rest = book.ledger.read_text().split(f"2026-01-30 ! {written(text)}")
    assert len(rest) == len(lines)
    edited = [f"2026-01-30 ! {said or written(text)}{part}" for said, part in zip(lines, rest, strict=True)]
    book.ledger.write_text(first + "".join(edited))


def look(book: Book, *rows: str, header: str = MERCHANT) -> list[dict[str, object]]:
    """What the next export's rows are. No entry is named for two of them."""
    found = book.rows(book.export("feb.csv", *rows, header=header), "--account", CHECKING)
    lines = [row["match"]["lineno"] for row in found if row["match"]]
    assert len(lines) == len(set(lines)), found
    return found


# --- a new Merchant column


@pytest.mark.parametrize("worded", WORDED)
@pytest.mark.parametrize("text", [DINER, PIPED])
def test_a_reworded_entry_holds_its_row_back(book: Book, text: str, worded: str) -> None:
    booked(book, text, WORDED[worded])
    february = book.export(
        "feb.csv",
        line(text, shop="Diner Inc"),
        line(text, shop="Diner Inc", day="2026-02-05", amount="-24.00"),
        header=MERCHANT,
    )
    before = book.ledger.read_text()

    refused = book.bea("import", february, "--account", CHECKING, "--apply", exit_code=4)["error"]

    assert book.ledger.read_text() == before
    row, new = refused["result"]["rows"]
    at = book.line(WORDED[worded])
    assert (row["status"], row["match"]["lineno"], row["id_source"]) == ("possible_duplicate", at, "hash")
    assert row["reason"] == (
        f"The entry at {book.ledger}:{at} was first imported from a row with this date, description and amount, "
        "and has another payee or narration now, so it may be this row."
    )
    assert new["status"] == "new"

    data = book.book(february, CHECKING, "--duplicates", "skip")
    assert (data["written"], data["possible_duplicates"]) == (1, 1)
    assert book.balance(CHECKING) == Decimal("-44.00")


def test_a_separator_that_only_the_entry_has(book: Book) -> None:
    """A person typed it. An id cannot say that the entry was not another row's, with the `|` in its own text."""
    booked(book, "SQ DINER OAKLAND", '"Dinner | Ana"')

    (row,) = look(book, line("SQ DINER OAKLAND", shop="Diner Inc"))

    assert held(row)


def test_include_books_the_row_beside_the_entry(book: Book) -> None:
    booked(book, DINER, WORDED["narration"])
    february = book.export("feb.csv", line(DINER, shop="Diner Inc"), header=MERCHANT)

    assert book.book(february, CHECKING, "--duplicates", "include")["written"] == 1

    assert book.balance(CHECKING) == Decimal("-40.00")
    assert book.statuses(february) == ["duplicate"]


def test_the_month_after(book: Book) -> None:
    booked(book, DINER, WORDED["narration"])
    rows = [line(DINER, shop="Diner Inc", day=f"2026-{day}") for day in ("01-30", "02-05", "03-07")]
    book.book(book.export("feb.csv", *rows[:2], header=MERCHANT), CHECKING, "--duplicates", "skip")
    book.edit(lambda text: text.replace(f'2026-02-05 ! "Diner Inc" {written(DINER)}', '2026-02-05 ! "Lunch"'))
    march = book.export("mar.csv", *rows, header=MERCHANT)

    january, february, new = book.rows(march)

    assert held(january)
    assert (february["status"], new["status"]) == ("duplicate", "new")
    book.book(march, CHECKING, "--duplicates", "skip")
    assert book.balance(CHECKING) == Decimal("-60.00")


def test_a_merchant_typed_by_hand_is_not_the_banks(book: Book) -> None:
    """The narration is the bank's still. With two different payees nothing else would find the entry."""
    booked(book, DINER, f'"The Diner" {written(DINER)}')

    (row,) = look(book, line(DINER, shop="Diner Inc"))

    assert held(row)


@pytest.mark.parametrize("said", ["", f'"Diner Inc" {written(DINER)}', '"Diner Inc" "Dinner"'])
def test_an_entry_that_looks_like_the_row_keeps_its_answer(book: Book, said: str) -> None:
    booked(book, DINER, said)

    (row,) = look(book, line(DINER, shop="Diner Inc"))

    if said.endswith('CA"'):
        assert row["status"] == "duplicate"
    else:
        assert row["reason"] == (TWIN if not said else "Date, payee and source amount match; neither has a bank ID.")


@pytest.mark.parametrize("text", [DINER, DINER.replace("\\", " ")])
def test_a_row_whose_own_id_finds_the_entry_stays_an_exact_duplicate(book: Book, text: str) -> None:
    """No column has changed; or one has, and the text has none of the two characters."""
    booked(book, text, WORDED["both"])

    assert look(book, line(text), header="Date,Description,Amount")[0]["status"] == "duplicate"
    (row,) = look(book, line(text, shop="Diner Inc"))
    assert held(row) if "\\" in text else row["status"] == "duplicate"


def test_a_row_that_has_the_entrys_new_text_is_new(book: Book) -> None:
    """In a file with merchants, the entry is the row without one, by that row's own id."""
    booked(book, DINER, '"LUNCH"')

    rows = look(book, line(DINER, shop=""), line("LUNCH", shop="Diner Inc"))

    assert [row["status"] for row in rows] == ["duplicate", "new"]


def test_an_edited_amount_keeps_its_answer(book: Book) -> None:
    booked(book, DINER, WORDED["narration"])
    book.edit(lambda text: text.replace("20.00", "24.00"))

    assert look(book, line(DINER, shop="Diner Inc"))[0]["status"] == "new"


def test_a_reworded_and_re_dated_entry_keeps_the_reason_it_had(book: Book) -> None:
    booked(book, DINER, WORDED["narration"])
    book.edit(lambda text: text.replace("2026-01-30 !", "2026-02-01 !"))

    assert held_since(look(book, line(DINER, shop="Diner Inc"))[0])


def test_the_time_of_day(book: Book) -> None:
    morning, evening = (line(DINER, day=f"2026-01-30 {clock}") for clock in ("09:15", "17:30"))
    book.book(book.export("jan.csv", morning), CHECKING)
    book.edit(lambda text: text.replace(written(DINER), WORDED["narration"]))
    rows = [row.replace(",SQ", ",Diner Inc,SQ") for row in (evening, morning)]

    late, early = look(book, *rows)
    assert held(early) and late["status"] == "new"

    (row,) = look(book, rows[0])
    assert held(row) and "It is timed 09:15:00 and this row 17:30:00" in str(row["reason"])


# --- one entry answers for one row


@pytest.mark.parametrize("order", [1, -1])
def test_two_merchants_and_one_entry(book: Book, order: int) -> None:
    booked(book, DINER, '"Bar" "Drinks"')
    rows = [line(DINER, shop=shop) for shop in ("Cafe", "Bar")][::order]

    cafe, bar = look(book, *rows)[::order]

    assert bar["reason"] == "Date, payee and source amount match; neither has a bank ID."
    assert cafe["status"] == "new"
    book.book(str(book.folder / "feb.csv"), CHECKING, "--duplicates", "skip")
    assert book.balance(CHECKING) == Decimal("-40.00")


@pytest.mark.parametrize("order", [1, -1])
def test_two_merchants_and_two_entries(book: Book, order: int) -> None:
    booked(book, DINER, WORDED["narration"], "")

    rows = look(book, *[line(DINER, shop=shop) for shop in ("Cafe", "Bar")][::order])

    # Nothing but the number of each row says which entry it is.
    assert held(rows[0]) and "Dinner with Ana" in matched(rows[0])
    assert rows[1]["reason"] == TWIN


@pytest.mark.parametrize(
    ("reworded", "kept", "reason"),
    [(WORDED["narration"], "", TWIN), ('"Bar" "Beans"', f'"Bar" {written(DINER)}', TWIN.replace("narration", "payee"))],
)
def test_a_file_cut_inside_the_day_names_the_entry_that_looks_like_the_row(
    book: Book, reworded: str, kept: str, reason: str
) -> None:
    booked(book, DINER, reworded, kept)

    (row,) = look(book, line(DINER, shop="Bar"))

    assert row["reason"] == reason and "DINER" in matched(row)


def test_a_file_cut_inside_the_day_names_the_entry_that_kept_its_date(book: Book) -> None:
    booked(book, DINER, "", WORDED["narration"])
    book.edit(lambda text: text.replace("2026-01-30 !", "2026-02-01 !", 1))

    assert held(look(book, line(DINER, shop="Bar"))[0])


def test_a_row_without_a_merchant_beside_one_with_it(book: Book) -> None:
    """The blank cell keeps the old kind of id, numbered among the rows that have no merchant."""
    booked(book, DINER, '"Tidied" "Beans"', '"Dinner"')

    cafe, blank = look(book, line(DINER, shop="Cafe"), line(DINER, shop=""))

    assert held(cafe) and "Tidied" in matched(cafe)
    assert held(blank) and "Dinner" in matched(blank)


def test_a_row_is_no_repeat_of_the_one_without_a_merchant(book: Book) -> None:
    """Its older id is that row's own, and is on an entry that has its payee."""
    booked(book, DINER, f'"Cafe" {written(DINER)}')

    blank, cafe = book.rows(
        book.export("feb.csv", line(DINER, shop=""), line(DINER, shop="Cafe"), header=MERCHANT), "--account", CHECKING
    )

    assert blank["status"] == "new"
    assert (cafe["status"], matched(cafe)) == ("possible_duplicate", f'2026-01-30 ! "Cafe" {written(DINER)}')


# --- other older ids


@pytest.mark.parametrize("amount", ["-20 USD", "-20.00"])
@pytest.mark.parametrize("said", ["", *WORDED.values()])
def test_an_id_of_an_older_release(book: Book, amount: str, said: str) -> None:
    """Unframed, and before 0.3.1 with a rounded amount. No column has to be added for it."""
    booked(book, DINER, said)
    (own,) = book.ids()
    older = digest("2026-01-30", amount, DINER, CHECKING)
    book.edit(lambda text: text.replace(own, f"csv:sha256:{older}"))

    (same,) = look(book, line(DINER), header="Date,Description,Amount")
    (wider,) = look(book, line(DINER, shop="Diner Inc"))

    assert held(same) and held(wider) if said else (same["status"], wider["reason"]) == ("duplicate", TWIN)


@pytest.mark.parametrize("said", ['"Erika" "SALARY|JAN"', '"Acme" "January pay"', '"Pay"'])
def test_a_payer_column_added_beside_the_payee(book: Book, said: str) -> None:
    acme, beta = (f"2026-01-30,{who},Erika,SALARY|JAN,2500.00" for who in ("Acme", "Beta"))
    book.book(book.export("jan.csv", acme, header=PAID), CHECKING, "--csv", PAYEE_ONLY)
    kept = said == '"Erika" "SALARY|JAN"'
    if not kept:
        book.edit(lambda text: text.replace('"Erika" "SALARY|JAN"', said))
    february = book.export("feb.csv", acme, beta, header=PAID)

    row, other = book.rows(february, "--account", CHECKING, "--csv", f"{PAYEE_ONLY},payer=From")

    assert row["status"] == ("duplicate" if kept else "possible_duplicate")
    assert held(row) == (said == '"Pay"')
    assert other["status"] == "new"


def test_an_entry_of_another_account_beside_it(book: Book) -> None:
    """Two entries have the old hash of one purchase, under two accounts' names. Each is one of the three rows."""
    book.book(book.export("savings.csv", line(DINER)), SAVINGS)
    book.edit(lambda text: text.replace(f"  {SAVINGS} ", f"  {CHECKING} ").replace(written(DINER), '"Moved"'))
    booked(book, DINER, WORDED["narration"])

    rows = look(book, *(line(DINER, shop=shop) for shop in ("Cafe", "Bar", "Zoot")))

    assert [row["status"] for row in rows] == ["possible_duplicate", "possible_duplicate", "new"]
    assert sorted((held(row), held_from(row, SAVINGS)) for row in rows[:2]) == [(False, True), (True, False)]


def test_an_id_column_that_not_every_row_fills(book: Book) -> None:
    booked(book, DINER, WORDED["narration"])

    with_id, without = look(book, f"{line(DINER, shop='Cafe')},T1", f"{line(DINER, shop='Bar')},", header=MERCHANT_IDS)

    assert (with_id["status"], without["status"]) == ("possible_duplicate", "new")
    assert "but no bank ID" in str(with_id["reason"])


# --- rows that differ only in where the payee ends (w5/900)

NARROW, WIDE = "Shop,Branch|Purchase", "Shop|Branch,Purchase"
SPLITS = {NARROW: '"Shop" "Branch|Purchase"', WIDE: '"Shop|Branch" "Purchase"', ",Shop|Branch|Purchase": ""}
#: One id for all three, as releases before 0.3.2 wrote it.
UNFRAMED = f'import-id: "csv:sha256:{digest(*JANUARY, "SHOP|BRANCH|PURCHASE", CHECKING)}"'


def split(book: Book, texts: str, *, unframed: bool) -> None:
    """The entry of the row that divides the text so."""
    book.book(book.export("jan.csv", f"2026-01-30,{texts},-20.00", header=MERCHANT), CHECKING)
    if unframed:
        (own,) = book.ids()
        book.edit(lambda text: text.replace(f'import-id: "{own}"', UNFRAMED))


@pytest.mark.parametrize("unframed", [False, True])
@pytest.mark.parametrize(
    ("ours", "theirs"),
    [(NARROW, WIDE), (WIDE, NARROW), (",Shop|Branch|Purchase", WIDE), (",Shop|Branch|Purchase", NARROW)],
)
def test_another_split_of_the_text_is_another_transaction(book: Book, ours: str, theirs: str, unframed: bool) -> None:
    split(book, ours, unframed=unframed)
    own, other = f"2026-01-30,{ours},-20.00", f"2026-01-30,{theirs},-20.00"

    assert look(book, other)[0]["status"] == "new"
    for rows in ([own, other], [other, own]):
        found = dict(zip(rows, look(book, *rows), strict=True))
        assert found[own]["status"] != "new" and found[other]["status"] == "new"
    book.book(str(book.folder / "feb.csv"), CHECKING, "--duplicates", "skip")
    assert book.balance(CHECKING) == Decimal("-40.00")


def test_an_entry_of_another_split_takes_no_row_from_the_entry_beside_it(book: Book) -> None:
    """The second row is the second entry, whose id names no payee. The first entry has that payee too."""
    split(book, WIDE, unframed=True)
    older = f'import-id: "csv:sha256:{digest(*JANUARY, "BRANCH|PURCHASE", CHECKING)}"'
    write_entry(book, 'Shop|Branch" "Branch|Purchase', "-20.00", older)

    rows = look(book, f"2026-01-30,{NARROW},-20.00", "2026-01-30,Shop|Branch,Branch|Purchase,-20.00")

    assert [row["status"] for row in rows] == ["new", "duplicate"]


def test_another_split_on_a_renamed_account_is_still_asked_about(book: Book) -> None:
    split(book, WIDE, unframed=True)
    rename(book)

    (row,) = book.rows(book.export("feb.csv", f"2026-01-30,{NARROW},-20.00", header=MERCHANT), "--account", RENAMED)

    assert held_from(row, CHECKING)


@pytest.mark.parametrize("texts", [NARROW, WIDE, ",Shop|Branch|Purchase"])
def test_an_id_for_every_split_on_a_reworded_entry(book: Book, texts: str) -> None:
    """Nothing says any more which of them it was, so a row alone is asked about, and one of two."""
    split(book, WIDE, unframed=True)
    book.edit(lambda text: text.replace(SPLITS[WIDE], '"New shoes"'))
    row = f"2026-01-30,{texts},-20.00"

    assert held(look(book, row)[0])
    other = f"2026-01-30,{WIDE if texts != WIDE else NARROW},-20.00"
    assert sorted(str(found["status"]) for found in look(book, row, other)) == ["new", "possible_duplicate"]


@pytest.mark.parametrize("framed", [True, False])
def test_a_text_that_a_person_divided_at_its_separator(book: Book, framed: bool) -> None:
    """`Shop|Branch` made into a payee and a narration reads like another split, and is the entry of the one text."""
    booked(book, "Shop|Branch", '"Shop" "Branch"')
    if not framed:
        (own,) = book.ids()
        book.edit(lambda text: text.replace(own, f"csv:sha256:{digest(*JANUARY, 'SHOP|BRANCH', CHECKING)}"))

    (wider,) = look(book, line("Shop|Branch", shop="Shoes Ltd"))
    (same,) = look(book, line("Shop|Branch"), header="Date,Description,Amount")

    assert held(wider)
    assert same["status"] == "duplicate" if framed else held(same)


@pytest.mark.parametrize("said", ['"Shop" "Branch"', '"New shoes"'])
@pytest.mark.parametrize("order", [1, -1])
def test_an_entry_stays_with_the_row_whose_own_id_it_has(book: Book, order: int, said: str) -> None:
    """Payee `Shop` with narration `Branch` has the id that older releases gave the one text `Shop|Branch` too."""
    write_entry(book, "?", "-20.00", f'import-id: "csv:sha256:{digest(*JANUARY, "SHOP|BRANCH", CHECKING)}"')
    book.edit(lambda text: text.replace('* "?"', f"* {said}"))
    rows = ["2026-01-30,Shop,Branch,-20.00", "2026-01-30,,Shop|Branch,-20.00"]

    pair, single = look(book, *rows[::order])[::order]

    assert (pair["status"], single["status"]) == ("duplicate", "new")
