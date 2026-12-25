"""A bank row the ledger holds under its content hash, from an export that has bank IDs since (w1/750).

A bank adds a Transaction ID column, or its CSV gives way to its QFX. The
overlap of the next export has IDs the ledger has never seen, and a row with a
bank ID was not looked up by its hash. So once a payee, a narration or a date
was tidied, the row was booked again, exit 0.
"""

from __future__ import annotations

import re
from decimal import Decimal
from pathlib import Path

import pytest
from typer.testing import CliRunner

from cli.main import app
from tests.conftest import write_ofx
from tests.test_import_moved_entry import (
    CHECKING,
    COFFEE,
    FEBRUARY_RENT,
    IMPORTER,
    OWN_IDS,
    RENAMED,
    RENT,
    ROW,
    SAVINGS,
    TIDY,
    TO_SAVINGS,
    TRANSFER,
    Book,
    digest,
    entry_with,
    held_from,
    rename,
)
from tests.test_import_moved_entry import book as book

runner = CliRunner()

IDS = "Date,Description,Amount,Transaction ID"
MERCHANT_IDS = "Date,Merchant,Description,Amount,Transaction ID"
UNTOUCHED = "Date, narration and source amount match; only one of them carries a bank ID."
HASH = f"csv:sha256:{digest(*ROW, CHECKING)}"


def held(row: dict[str, object], reason: str | None = None) -> bool:
    """Whether a row is held back as an entry that was imported before the bank gave its rows IDs."""
    said = str(row["reason"])
    expected = said == reason if reason else "but no bank ID, so it may be this row." in said
    return row["status"] == "possible_duplicate" and expected


def matched(row: dict[str, object]) -> str:
    """The first line of the entry a row is held back as."""
    match = row["match"]
    assert isinstance(match, dict)
    return str(match["entry"]).splitlines()[0]


def write_entry(
    book: Book, name: str, amount: str, *meta: str, account: str = CHECKING, day: str = "2026-01-30"
) -> None:
    """An entry a person or another tool wrote, with these `key: value` lines."""
    lines = [f'{day} * "{name}"', *(f"  {line}" for line in meta), f"  {account}  {amount} USD", "  Expenses:Rent"]
    book.edit(lambda text: text + "\n" + "\n".join(lines) + "\n")


def pays_savings(text: str) -> str:
    """The same entry as a transfer whose other posting, savings, a person has put first."""
    return text.replace(f"  {CHECKING}  -1200.00 USD\n  Expenses:Rent", f"  {SAVINGS}  1200.00 USD\n  {CHECKING}")


@pytest.mark.parametrize("mapping", [(), ("--csv", "date=Date,narration=Description,amount=Amount,id=Transaction ID")])
@pytest.mark.parametrize("tidied", TIDY)
def test_a_row_is_held_back_whatever_was_tidied(book: Book, tidied: str, mapping: tuple[str, ...]) -> None:
    book.book(book.export("jan.csv", RENT), CHECKING)
    book.edit(TIDY[tidied])
    february = book.export("feb.csv", f"{RENT},T3", f"{FEBRUARY_RENT},T4", header=IDS)
    before = book.ledger.read_text()

    refused = book.bea("import", february, "--account", CHECKING, *mapping, "--apply", exit_code=4)["error"]

    assert book.ledger.read_text() == before
    row, new = refused["result"]["rows"]
    line = book.line(" ! ")
    assert row["status"] == "possible_duplicate"
    assert row["reason"] == (
        UNTOUCHED
        if tidied == "nothing"
        else f"The entry at {book.ledger}:{line} was first imported from a row with this date, description and "
        "amount but no bank ID, so it may be this row."
    )
    assert (row["match"]["lineno"], row["match"]["row"], row["id_source"]) == (line, None, "bank")
    assert "sha256" not in row["entry"]
    assert (new["status"], new["id_source"]) == ("new", "bank")

    data = book.book(february, CHECKING, *mapping, "--duplicates", "skip")
    assert (data["written"], data["possible_duplicates"]) == (1, 1)
    assert book.ids() == [HASH, "bank:T4"]
    assert book.balance(CHECKING) == Decimal("-2450.00" if tidied == "amount" else "-2400.00")


def test_the_words_of_the_report(book: Book) -> None:
    book.book(book.export("jan.csv", RENT), CHECKING)
    book.update(book.ids()[0], "--narration", "January rent")
    february = book.export("feb.csv", f"{RENT},T3", header=IDS)

    result = runner.invoke(app, ["--no-input", "--file", str(book.ledger), "import", february, "--account", CHECKING])

    line = book.line("January rent")
    assert result.exit_code == 0, result.output
    assert f"Row 1: The entry at {book.ledger}:{line} was first imported from a row with this date," in result.stdout
    assert f"Existing entry at {book.ledger}:{line}:\n2026-01-30 ! " in result.stdout


def test_the_months_after_the_change(book: Book) -> None:
    """What was booked under a bank ID is found by it, and the old question comes back until the entry has its ID."""
    book.book(book.export("jan.csv", RENT, COFFEE), CHECKING)
    book.edit(lambda text: TIDY["narration"](text).replace('"COFFEE BAR"', '"Cup"'))
    february = [f"{RENT},T3", f"{COFFEE},T5", f"{FEBRUARY_RENT},T4"]
    book.book(book.export("feb.csv", *february, header=IDS), CHECKING, "--duplicates", "skip")
    book.edit(lambda text: text.replace('2026-02-27 ! "RENT ELM ST"', '2026-03-01 * "February rent"'))
    march = book.export("mar.csv", *february, "2026-03-30,RENT ELM ST,-1200.00,T6", header=IDS)

    rent, coffee, booked, new = book.rows(march)
    assert held(rent) and held(coffee)
    assert (booked["status"], booked["reason"]) == ("duplicate", "import-id bank:T4 is already in the ledger.")
    assert new["status"] == "new"

    # The way to answer it for good: the ID on the old entry, beside its hash.
    book.edit(lambda text: text.replace(f'  import-id: "{HASH}"', f'  import-id: "{HASH}"\n  bank_id: "T3"'))
    assert book.statuses(march) == ["duplicate", "possible_duplicate", "duplicate", "new"]
    # It is that row alone now: another rent of the same day is another payment.
    assert book.statuses(book.export("other.csv", f"{RENT},T9", header=IDS), "--account", CHECKING) == ["new"]


def test_include_books_the_row_beside_the_entry(book: Book) -> None:
    book.book(book.export("jan.csv", RENT), CHECKING)
    book.edit(TIDY["all"])
    february = book.export("feb.csv", f"{RENT},T3", header=IDS)

    assert book.book(february, CHECKING, "--duplicates", "include")["written"] == 1

    assert book.balance(CHECKING) == Decimal("-2400.00")
    assert book.statuses(february) == ["duplicate"]


# --- equal rows of one day


def coffees(book: Book, *names: str) -> None:
    """Equal coffees of one day from an export without IDs, each tidied to its own name; "" leaves one as it was."""
    book.book(book.export("jan.csv", *[COFFEE] * len(names)), CHECKING, "--duplicates", "include")

    def tidy(text: str) -> str:
        for name in names:
            text = text.replace('"COFFEE BAR"', f'"{name or "COFFEE  BAR"}"', 1)
        return text.replace("COFFEE  BAR", "COFFEE BAR")

    if any(names):
        book.edit(tidy)


@pytest.mark.parametrize("names", [("Espresso", "Latte"), ("", "Latte"), ("Espresso", ""), ("", "")])
def test_two_equal_rows_are_each_their_own_entry(book: Book, names: tuple[str, str]) -> None:
    coffees(book, *names)
    february = book.export("feb.csv", f"{COFFEE},T1", f"{COFFEE},T2", header=IDS)

    rows = book.rows(february, "--account", CHECKING)

    assert [held(row, None if name else UNTOUCHED) for row, name in zip(rows, names, strict=True)] == [True, True]
    assert [matched(row) for row in rows] == [f'2026-01-30 ! "{name or "COFFEE BAR"}"' for name in names]
    assert rows[0]["match"]["lineno"] != rows[1]["match"]["lineno"]


def test_the_second_of_two_equal_rows_alone(book: Book) -> None:
    """Nothing says which of the two it is, so it is held back and never dropped."""
    coffees(book, "Espresso", "Latte")

    (row,) = book.rows(book.export("feb.csv", f"{COFFEE},T2", header=IDS), "--account", CHECKING)

    assert held(row)


@pytest.mark.parametrize("name", ["Espresso", ""])
def test_one_entry_answers_for_one_of_two_rows(book: Book, name: str) -> None:
    coffees(book, name)
    february = book.export("feb.csv", f"{COFFEE},T1", f"{COFFEE},T2", header=IDS)

    first, second = book.rows(february, "--account", CHECKING)
    assert held(first, None if name else UNTOUCHED)
    assert second["status"] == "new"

    book.book(february, CHECKING, "--duplicates", "skip")
    assert book.balance(CHECKING) == Decimal("-10.00")
    assert book.statuses(february) == ["possible_duplicate", "duplicate"]


def test_a_second_row_without_an_id_is_asked_about_as_before(book: Book) -> None:
    coffees(book, "")

    assert book.statuses(book.export("feb.csv", COFFEE, COFFEE), "--account", CHECKING) == [
        "duplicate",
        "possible_duplicate",
    ]


@pytest.mark.parametrize("order", [1, -1])
def test_a_row_found_by_its_id_leaves_the_old_entry_to_the_other(book: Book, order: int) -> None:
    coffees(book, "Espresso")
    write_entry(book, "Latte", "-5.00", 'bank_id: "T2"', 'import-id: "bank:T2"')
    rows = [f"{COFFEE},T1", f"{COFFEE},T2"]

    first, second = book.rows(book.export("feb.csv", *rows[::order], header=IDS), "--account", CHECKING)[::order]
    assert held(first) and "Espresso" in matched(first)
    assert second["status"] == "duplicate" and "Latte" in matched(second)

    assert book.statuses(book.export("late.csv", rows[1], header=IDS)) == ["duplicate"]


def test_a_line_listed_twice_takes_one_entry(book: Book) -> None:
    coffees(book, "Espresso", "Latte")
    joined = book.export("feb.csv", f"{COFFEE},T1", f"{COFFEE},T1", f"{COFFEE},T2", header=IDS)

    first, again, second = book.rows(joined, "--account", CHECKING)

    assert held(first) and held(second)
    assert (again["status"], again["reason"]) == ("duplicate", "Repeats row 1 of this import.")
    assert {matched(first), matched(second)} == {'2026-01-30 ! "Espresso"', '2026-01-30 ! "Latte"'}


def test_a_row_the_bank_gave_no_id_beside_one_it_did(book: Book) -> None:
    """A pending row may have an empty ID cell. It has its own hash, and the other row takes the entry left over."""
    coffees(book, "Espresso", "Latte", "Mocha")
    mixed = book.export("feb.csv", f"{COFFEE},T1", f"{COFFEE},", f"{COFFEE},T2", f"{COFFEE},T3", header=IDS)

    first, pending, *others = book.rows(mixed, "--account", CHECKING)

    assert (pending["status"], pending["id_source"]) == ("duplicate", "hash")
    kept = [row for row in (first, *others) if held(row)]
    assert len({matched(row) for row in (pending, *kept)}) == 3
    assert [row["status"] for row in (first, *others) if row not in kept] == ["new"]


@pytest.mark.parametrize("day", ["2026-01-30", "2026-03-01"])
def test_a_row_in_conflict_with_its_id_takes_no_entry(book: Book, day: str) -> None:
    """T1 is on an entry of another amount, which a person has to look at. The old entry is left for T2."""
    coffees(book, "Espresso")
    write_entry(book, "Tea", "-6.00", 'bank_id: "T1"', 'import-id: "bank:T1"', day=day)

    tea, coffee = book.rows(book.export("feb.csv", f"{COFFEE},T1", f"{COFFEE},T2", header=IDS), "--account", CHECKING)

    assert tea["status"] == "conflict"
    assert held(coffee) and "Espresso" in matched(coffee)


def test_the_time_of_day(book: Book) -> None:
    morning, evening = "2026-01-30 09:15,COFFEE BAR,-5.00", "2026-01-30 15:30,COFFEE BAR,-5.00"
    book.book(book.export("jan.csv", morning), CHECKING)
    book.edit(lambda text: text.replace('"COFFEE BAR"', '"Cup"'))

    both = book.rows(book.export("feb.csv", f"{evening},T2", f"{morning},T1", header=IDS), "--account", CHECKING)
    assert both[0]["status"] == "new"
    assert held(both[1])

    (late,) = book.rows(book.export("late.csv", f"{evening},T2", header=IDS), "--account", CHECKING)
    assert late["status"] == "possible_duplicate"
    assert late["reason"].endswith(
        "It is timed 09:15:00 and this row 15:30:00, so this row may also be a separate transaction."
    )


def test_the_time_says_which_entry_a_row_without_an_id_is(book: Book) -> None:
    """Two of four coffees have no ID. They are numbers 1 and 2 of the file, and the first and the third entry."""
    day = [f"2026-01-30 {hour}:15,COFFEE BAR,-5.00" for hour in ("08", "11", "14", "17")]
    names = ["Espresso", "Latte", "Mocha", "Decaf"]
    book.book(book.export("jan.csv", *day), CHECKING, "--duplicates", "include")

    def tidy(text: str) -> str:
        for name in names:
            text = text.replace('"COFFEE BAR"', f'"{name}"', 1)
        return text

    book.edit(tidy)

    def names_of(*ids: str) -> list[tuple[str, str]]:
        february = book.export("feb.csv", *(f"{row},{own}" for row, own in zip(day, ids, strict=True)), header=IDS)
        return [(row["status"], matched(row).split('"')[1]) for row in book.rows(february, "--account", CHECKING)]

    exact, asked = "duplicate", "possible_duplicate"
    assert names_of("", "T2", "", "T4") == list(zip([exact, asked, exact, asked], names, strict=True))
    assert "new" not in dict(names_of("T1", "", "T3", ""))


def test_the_time_says_which_entry_a_row_with_a_payee_is(book: Book) -> None:
    """The evening's row has the morning's hash as its own id, and stays the evening's entry."""
    morning, evening = (f"2026-01-30 {hour}:15,Bar,COFFEE,-5.00" for hour in ("09", "17"))
    header = MERCHANT_IDS.removesuffix(",Transaction ID")
    book.book(book.export("jan.csv", morning, evening, header=header), CHECKING, "--duplicates", "include")
    book.edit(lambda text: text.replace('"Bar" "COFFEE"', '"Espresso"', 1).replace('"Bar" "COFFEE"', '"Latte"'))
    february = book.export("feb.csv", f"{morning},T1", f"{evening},", header=MERCHANT_IDS)

    first, second = book.rows(february, "--account", CHECKING)

    assert held(first) and "Espresso" in matched(first)
    assert second["status"] == "duplicate" and "Latte" in matched(second)


def test_an_entry_met_on_the_day_of_purchase_answers_for_one_row(book: Book) -> None:
    """A card dates a purchase by the day it posts too. The entry is the row of its own day, not the other one's too."""
    importer = book.folder / "bank_adds_ids_dtuser_importers.py"
    bought = """bought = datetime.date.fromisoformat(row["Bought"]) if row.get("Bought") else date
        if bought != date:
            meta["dtuser"] = bought
        if row.get("Transaction ID"):
            meta["bank_id"] = row["Transaction ID"]"""
    importer.write_text(IMPORTER.format(filed=CHECKING, account=CHECKING, own=bought))
    header = "Date,Bought,Description,Amount,Transaction ID"

    def rows(name: str, *lines: str) -> list[str]:
        return book.statuses(book.export(name, *lines, header=header), "--config", str(importer))

    posted, later = "2026-01-30,2026-01-29,CAFE,-5.00", "2026-01-31,2026-01-30,CAFE,-5.00"
    book.bea("import", book.export("jan.csv", f"{posted},", header=header), "--config", str(importer), "--apply")
    # Bought on the day the entry has, or booked on the day it was bought.
    assert rows("one.csv", f"{later},T2") == ["possible_duplicate"]
    assert rows("two.csv", f"{posted},T1", f"{later},T2") == ["possible_duplicate", "new"]
    earlier = "2026-01-29,2026-01-29,CAFE,-5.00"
    assert rows("three.csv", f"{earlier},T3") == ["possible_duplicate"]
    assert rows("four.csv", f"{earlier},T3", f"{posted},T1") == ["new", "possible_duplicate"]


# --- whose ID an entry has


@pytest.mark.parametrize(
    ("ids", "own"),
    [
        ((f'import-id: "{HASH}"', 'bank_id: "T9"'), "duplicate"),
        # `ofx:T9` is an ID of the bank's QFX, and the column's T9 is `bank:T9`.
        ((f'import-id: "{HASH}"', 'fitid: "T9"'), "new"),
        (('import-id: "bank:T9"', f'import-id-2: "{HASH}"'), "duplicate"),
    ],
)
def test_an_entry_with_another_bank_id_is_another_transaction(book: Book, ids: tuple[str, ...], own: str) -> None:
    write_entry(book, "Rent", "-1200.00", *ids)

    assert book.statuses(book.export("feb.csv", f"{RENT},T3", header=IDS), "--account", CHECKING) == ["new"]
    assert book.statuses(book.export("same.csv", f"{RENT},T9", header=IDS), "--account", CHECKING) == [own]
    if HASH in ids[0]:
        book.edit(pays_savings)
        (row,) = book.rows(book.export("feb.csv", f"{RENT},T3", header=IDS), "--account", CHECKING)
        assert row["reason"].startswith(f"A transfer from {SAVINGS} dated the same day already posts -1200.00 USD")


@pytest.mark.parametrize("first", [CHECKING, SAVINGS])
def test_the_id_of_a_transfers_other_bank_is_not_this_ones(book: Book, first: str) -> None:
    """A merged transfer has the ID of each side: savings has given its rows IDs all along, checking only now."""
    if first == CHECKING:
        ids = f'  import-id: "{HASH}"\n  import-id-2: "bank:S1"\n'
        legs = f"  {CHECKING}  -1200.00 USD\n  {SAVINGS}  1200.00 USD\n"
    else:
        ids = f'  import-id: "bank:S1"\n  bank_id: "S1"\n  import-id-2: "{HASH}"\n'
        legs = f"  {SAVINGS}  1200.00 USD\n  {CHECKING}  -1200.00 USD\n"
    book.edit(lambda text: f'{text}\n2026-02-03 * "To savings"\n{ids}{legs}')

    assert held(book.rows(book.export("feb.csv", f"{RENT},T3", header=IDS), "--account", CHECKING)[0])


@pytest.mark.parametrize("prefix", ["mint", "lunch_money", "ofx"])
def test_history_under_any_prefix(book: Book, prefix: str) -> None:
    entry_with(book, import_id=f"{prefix}:sha256:{digest(*ROW, CHECKING)}")

    row, new = book.rows(book.export("feb.csv", f"{RENT},T3", f"{FEBRUARY_RENT},T4", header=IDS), "--account", CHECKING)

    assert held(row) and matched(row) == '2026-02-03 * "Rent"'
    assert new["status"] == "new"


def test_a_merchant_column_that_comes_with_the_ids(book: Book) -> None:
    """The ledger has the hash of the narration alone, and which merchant's row it was nothing says but the entry."""
    purchase = "2026-01-30,CARD PURCHASE,-5.00"
    book.book(book.export("jan.csv", purchase, purchase), CHECKING, "--duplicates", "include")
    book.edit(
        lambda text: text.replace('"CARD PURCHASE"', '"Starbucks" "Coffee"', 1).replace('"CARD PURCHASE"', '"Beans"')
    )
    rows = [f"2026-01-30,{shop},CARD PURCHASE,-5.00,T{shop[0]}" for shop in ("PEETS", "STARBUCKS", "ZOOT")]

    peets, starbucks, third = book.rows(book.export("feb.csv", *rows, header=MERCHANT_IDS), "--account", CHECKING)

    assert held(starbucks, "Date, payee and source amount match; only one of them carries a bank ID.")
    assert matched(starbucks) == '2026-01-30 ! "Starbucks" "Coffee"'
    assert held(peets) and matched(peets) == '2026-01-30 ! "Beans"'
    assert third["status"] == "new"


def test_an_id_of_an_older_release_has_to_agree_on_the_amount(book: Book) -> None:
    entry_with(book, import_id=f"csv:sha256:{digest('2026-01-30', '-1200.00', 'RENT ELM ST', CHECKING)}")
    exact = book.export("feb.csv", f"{RENT},T3", header=IDS)
    near = book.export("near.csv", f"{RENT.replace('-1200.00', '-1200.001')},T3", header=IDS)

    assert held(book.rows(exact, "--account", CHECKING)[0])
    assert book.statuses(near, "--account", CHECKING) == ["new"]


def test_a_reference_the_bank_uses_every_month(book: Book) -> None:
    """The ID is on February's entry, which says nothing of January's row. Its hash does."""
    book.book(book.export("jan.csv", RENT), CHECKING)
    book.edit(TIDY["narration"])
    rows = [f"{row},AUTOPAY" for row in (RENT, FEBRUARY_RENT, "2026-03-30,RENT ELM ST,-1200.00")]
    book.book(book.export("feb.csv", *rows[:2], header=IDS), CHECKING, "--duplicates", "skip")

    january, february, march = book.rows(book.export("mar.csv", *rows, header=IDS))

    assert january["status"] == "possible_duplicate" and matched(january) == '2026-01-30 ! "January rent"'
    assert (
        "but no bank ID, so it may be this row. Its ID bank:AUTOPAY is already in the ledger on 2026-02-27, 28 days"
        in (january["reason"])
    )
    assert february["status"] == "duplicate"
    assert march["reason"].startswith("Stable ID bank:AUTOPAY is already in the ledger on 2026-02-27")


# --- another account at the same time


@pytest.mark.parametrize("change", ["moved", "renamed"])
def test_the_account_changed_too(book: Book, change: str) -> None:
    """An entry on another account's import, or on an account renamed since, is found under that name."""
    first = SAVINGS if change == "moved" else CHECKING
    now = CHECKING if change == "moved" else RENAMED
    book.book(book.export("jan.csv", RENT, COFFEE), first)
    if change == "moved":
        book.edit(lambda text: text.replace(f"  {SAVINGS} ", f"  {CHECKING} "))
    else:
        rename(book)
    book.edit(TIDY["all"])
    theirs = digest("2026-01-30", "-5 USD", "COFFEE BAR", first)
    write_entry(book, "Cup", "-5.00", f'import-id: "csv:sha256:{theirs}"', 'bank_id: "T8"', account=now)
    february = book.export("feb.csv", f"{RENT},T3", f"{COFFEE},T5", f"{COFFEE},T6", f"{FEBRUARY_RENT},T4", header=IDS)

    rent, coffee, another, new = book.rows(february, "--account", now)

    assert held_from(rent, first) and rent["match"]["lineno"] == book.line('"Elm" "Rent"')
    assert held_from(coffee, first)
    # The entry with a bank ID of its own is no candidate for a third coffee.
    assert (another["status"], new["status"]) == ("new", "new")
    book.book(february, now, "--duplicates", "skip")
    assert book.balance(now) == Decimal("-2415.00")


def test_the_accounts_own_entry_goes_before_one_that_was_moved_to_it(book: Book) -> None:
    book.book(book.export("savings.csv", COFFEE), SAVINGS)
    book.book(book.export("jan.csv", COFFEE), CHECKING)
    book.edit(
        lambda text: (
            text.replace(f"  {SAVINGS} ", f"  {CHECKING} ")
            .replace('"COFFEE BAR"', '"Moved"', 1)
            .replace('"COFFEE BAR"', '"Own"')
        )
    )
    february = book.export("feb.csv", *(f"{COFFEE},T{number}" for number in range(3)), header=IDS)

    own, moved, new = book.rows(february, "--account", CHECKING)

    assert held(own) and "Own" in matched(own)
    assert held_from(moved, SAVINGS) and "Moved" in matched(moved)
    assert new["status"] == "new"


def test_a_transfer_that_was_moved_away_is_no_row_of_this_account(book: Book) -> None:
    """A row of checking went to savings, was moved, and pays savings. Savings' own equal row is another transfer."""
    book.book(book.export("jan.csv", TRANSFER), SAVINGS)
    book.edit(
        lambda text: (
            text.replace(f"  {SAVINGS} ", f"  {CHECKING} ")
            .replace("  Expenses:Uncategorized  ", f"  {SAVINGS}  ")
            .replace('! "ONLINE TRANSFER"', '* "To savings"')
        )
    )

    assert book.statuses(book.export("savings.csv", f"{TRANSFER},S1", header=IDS), "--account", SAVINGS) == ["new"]
    (row,) = book.rows(book.export("checking.csv", f"{TRANSFER},T1", header=IDS), "--account", CHECKING)
    assert held_from(row, SAVINGS)


def test_a_sign_corrected_by_hand(book: Book) -> None:
    book.book(book.export("jan.csv", TRANSFER), CHECKING)
    book.edit(
        lambda text: re.sub(r"(-?)300\.00", lambda number: "300.00" if number[1] else "-300.00", text).replace(
            '"ONLINE TRANSFER"', '"Paid back"'
        )
    )

    assert held(book.rows(book.export("feb.csv", f"{TRANSFER},T1", header=IDS), "--account", CHECKING)[0])


def test_a_row_that_is_an_old_entry_is_no_other_side_of_a_later_transfer(book: Book) -> None:
    rules = book.folder / "rules.toml"
    rules.write_text(TO_SAVINGS.replace("online transfer", "to checking").replace(SAVINGS, CHECKING))
    deposit = "2026-01-28,DEPOSIT,300.00"
    book.book(book.export("jan.csv", deposit), CHECKING)
    book.edit(lambda text: text.replace('"DEPOSIT"', '"Cash in"'))
    book.book(book.export("savings.csv", "2026-01-30,TO CHECKING,-300.00"), SAVINGS, "--rules", str(rules))

    first, second = book.rows(
        book.export("feb.csv", f"{deposit},T1", "2026-02-01,FROM SAVINGS,300.00,T2", header=IDS), "--account", CHECKING
    )

    assert held(first)
    assert f"A transfer from {SAVINGS} dated 2 days earlier" in second["reason"]


# --- the other readers


@pytest.mark.parametrize(
    ("own", "key"),
    [
        ('meta["bank_id"] = row["Transaction ID"]', ()),
        ('meta["reference"] = row["Transaction ID"]', ("--id-key", "reference")),
        ('meta["import-id"] = "acme:" + row["Transaction ID"]', ()),
    ],
)
def test_a_python_importer_that_starts_to_give_ids(book: Book, own: str, key: tuple[str, ...]) -> None:
    importer = book.folder / f"bank_adds_ids_{len(own)}_importers.py"
    importer.write_text(IMPORTER.format(filed=CHECKING, account=CHECKING, own="pass"))
    book.bea("import", book.export("jan.csv", RENT), "--config", str(importer), "--apply")
    book.edit(TIDY["payee"])
    importer.write_text(IMPORTER.format(filed=CHECKING, account=CHECKING, own=own))
    february = book.export("feb.csv", f"{RENT},T3", f"{FEBRUARY_RENT},T4", header=IDS)

    row, new = book.rows(february, "--config", str(importer), *key)

    assert held(row) and matched(row) == '2026-01-30 * "Elm Street LLC" "Rent"'
    assert new["status"] == "new"
    assert "sha256" not in row["entry"]


def test_a_hash_a_python_importer_writes_is_no_bank_id(book: Book) -> None:
    """Such a row has its own hash, which the ledger lacks: the entry is the second of two equal rows."""
    importer = book.folder / "bank_adds_ids_hash_importers.py"
    importer.write_text(IMPORTER.format(filed=CHECKING, account=CHECKING, own=OWN_IDS["convention"]))
    entry_with(book, import_id=f"acme:sha256:{digest(*ROW, CHECKING, '2')}")

    assert book.statuses(book.export("feb.csv", RENT), "--config", str(importer)) == ["new"]


def test_a_csv_that_gives_way_to_a_qfx(book: Book, monkeypatch: pytest.MonkeyPatch, beangulp_engine: str) -> None:
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    gym = "2026-01-31,GYM,-30.00"
    book.book(book.export("jan.csv", RENT, gym), CHECKING)
    book.edit(lambda text: TIDY["date"](TIDY["payee"](text)))
    statement = book.folder / "feb.qfx"
    write_ofx(
        statement,
        [
            # A name alone is the CSV's text. With a memo it is another text, so not even an unedited entry is found.
            ("DEBIT", "20260130", "-1200.00", "F3", "RENT ELM ST", None),
            ("DEBIT", "20260131", "-30.00", "F4", "GYM", "MONTHLY"),
            ("DEBIT", "20260227", "-1200.00", "F5", "RENT ELM ST", None),
        ],
    )

    rent, gym_row, new = book.rows(str(statement), "--account", CHECKING)

    assert held(rent) and rent["id_source"] == "bank"
    assert (gym_row["status"], new["status"]) == ("new", "new")
    assert "sha256" not in rent["entry"]

    # The way to answer it for good.
    book.edit(lambda text: text.replace(f'  import-id: "{HASH}"', f'  import-id: "{HASH}"\n  fitid: "F3"'))
    assert book.statuses(str(statement), "--account", CHECKING) == ["duplicate", "new", "new"]


def test_ofx_rows_that_get_an_id(book: Book, monkeypatch: pytest.MonkeyPatch, beangulp_engine: str) -> None:
    """The hash of an `--ofx` row without a FITID has its own prefix."""
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    statement = book.folder / "jan.ofx"
    write_ofx(statement, [("DEBIT", "20260130", "-1200.00", "", "RENT ELM ST", "JANUARY")])
    book.book(str(statement), CHECKING)
    assert "ofx:sha256:" in book.ids()[0]
    book.update(book.ids()[0], "--narration", "January rent")
    write_ofx(statement, [("DEBIT", "20260130", "-1200.00", "F3", "RENT ELM ST", "JANUARY")])

    assert held(book.rows(str(statement))[0])


def test_a_ledger_without_hashes_costs_nothing(book: Book, monkeypatch: pytest.MonkeyPatch) -> None:
    """Rows with bank IDs are hashed only when the ledger holds a hash one of them can have."""
    from bea_engine import importing

    january = [f"2026-01-{day:02d},SHOP {day},-{day}.10" for day in range(1, 21)]
    source = Path(book.export("jan.csv", *(f"{row},T{day}" for day, row in enumerate(january)), header=IDS))
    book.book(str(source), CHECKING)
    real, hashed = importing._hash_import_ids, []

    def counting(*args: object, **kwargs: object) -> object:
        hashed.append(args[0])
        return real(*args, **kwargs)  # type: ignore[arg-type]

    monkeypatch.setattr(importing, "_hash_import_ids", counting)
    mapping = "date=Date,narration=Description,amount=Amount,id=Transaction ID"

    def read() -> tuple[int, int]:
        data = importing.answer(book.ledger, source, csv_mapping=mapping, csv_account=CHECKING)
        return data["duplicates"], len(hashed)

    assert read() == (20, 0)
    entry_with(book, import_id=HASH)
    assert read() == (20, 20)
