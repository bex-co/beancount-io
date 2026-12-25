"""A bank row whose entry was put on another account, or whose account was renamed, and then tidied (w1/749).

The generated `import-id` is a digest that ends in the account of the import.
January, imported to savings by mistake and moved to checking with `bea update
transaction --account`, kept savings' digest, so February's overlap found the
entry by its text alone. With a payee or a narration tidied it found nothing,
and the rent was booked twice, exit 0.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Callable
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from cli.main import app
from tests.conftest import write_ofx

runner = CliRunner()

CHECKING, SAVINGS, RENAMED = "Assets:Checking", "Assets:Savings", "Assets:Chase:Checking"
LEDGER = (
    'option "operating_currency" "USD"\n'
    f"2026-01-01 open {CHECKING}\n"
    f"2026-01-01 open {SAVINGS}\n"
    "2026-01-01 open Liabilities:Card\n"
    "2026-01-01 open Expenses:Rent\n"
    "2026-01-01 open Expenses:Uncategorized\n"
)
RENT = "2026-01-30,RENT ELM ST,-1200.00"
COFFEE = "2026-01-30,COFFEE BAR,-5.00"
FEBRUARY_RENT = "2026-02-27,RENT ELM ST,-1200.00"


class Book:
    """A ledger, and exports of one or more bank accounts imported into it."""

    def __init__(self, folder: Path, config_dir: Path) -> None:
        self.folder, self.memory = folder, config_dir / "importers"
        self.ledger = folder / "main.bean"
        self.ledger.write_text(LEDGER)

    def bea(self, *args: str, exit_code: int = 0) -> Any:
        result = runner.invoke(app, ["--json", "--no-input", "--file", str(self.ledger), *args])
        assert result.exit_code == exit_code, result.output
        return json.loads(result.stdout if exit_code == 0 else result.stderr)

    def export(self, name: str, *rows: str, header: str = "Date,Description,Amount") -> str:
        source = self.folder / name
        source.write_text("\n".join([header, *rows]) + "\n")
        return str(source)

    def rows(self, source: str, *args: str) -> list[dict[str, Any]]:
        """What an import without `--apply` says of each row."""
        found: list[dict[str, Any]] = self.bea("import", source, *args)["data"]["rows"]
        return found

    def statuses(self, source: str, *args: str) -> list[str]:
        return [row["status"] for row in self.rows(source, *args)]

    def book(self, source: str, account: str, *args: str) -> dict[str, Any]:
        """An import that has to go through as it is."""
        data: dict[str, Any] = self.bea("import", source, "--account", account, *args, "--apply")["data"]
        return data

    def ids(self) -> list[str]:
        """The `import-id` of each entry, as the file has them."""
        return re.findall(r'^  import-id: "(\S+)"$', self.ledger.read_text(), re.MULTILINE)

    def update(self, import_id: str, *args: str) -> None:
        self.bea("update", "transaction", "--id", import_id, *args, "--apply")

    def edit(self, change: Callable[[str], str]) -> None:
        """What a person does in an editor."""
        text = self.ledger.read_text()
        changed = change(text)
        assert changed != text
        self.ledger.write_text(changed)

    def balance(self, account: str) -> Decimal:
        legs = re.findall(rf"^  {account} +(-?[\d.]+) USD", self.ledger.read_text(), re.MULTILINE)
        return sum(map(Decimal, legs), Decimal(0))

    def line(self, text: str) -> int:
        """The 1-based line that holds `text`."""
        return next(number for number, line in enumerate(self.ledger.read_text().splitlines(), 1) if text in line)


@pytest.fixture
def book(tmp_path: Path, bea_config_dir: Path) -> Book:
    return Book(tmp_path, bea_config_dir)


def held_from(row: dict[str, Any], account: str) -> bool:
    """Whether a row is held back as an entry that was first imported to `account`."""
    return row["status"] == "possible_duplicate" and f"was first imported to {account}, from a row" in row["reason"]


TIDY: dict[str, Callable[[str], str]] = {
    "narration": lambda text: text.replace('"RENT ELM ST"', '"January rent"'),
    "payee": lambda text: text.replace('"RENT ELM ST"', '"Elm Street LLC" "Rent"'),
    "date": lambda text: text.replace("2026-01-30", "2026-02-01"),
    "all": lambda text: text.replace('"RENT ELM ST"', '"Elm" "Rent"').replace("2026-01-30", "2026-02-20"),
    "amount": lambda text: text.replace("1200.00", "1250.00").replace('"RENT ELM ST"', '"Rent and heating"'),
    "nothing": lambda text: text + "\n; checked\n",
}


@pytest.mark.parametrize("tidied", TIDY)
def test_a_row_moved_to_the_right_account_is_held_back_whatever_was_tidied(book: Book, tidied: str) -> None:
    book.book(book.export("jan.csv", RENT), SAVINGS)
    (moved,) = book.ids()
    book.update(moved, "--account", f"{SAVINGS}={CHECKING}")
    book.edit(TIDY[tidied])
    february = book.export("feb.csv", RENT, FEBRUARY_RENT)
    before = book.ledger.read_text()

    refused = book.bea("import", february, "--account", CHECKING, "--apply", exit_code=4)["error"]

    assert book.ledger.read_text() == before
    held, new = refused["result"]["rows"]
    line = book.line(" ! ")
    assert held["status"] == "possible_duplicate"
    assert held["reason"] == (
        f"The entry at {book.ledger}:{line} was first imported to {SAVINGS}, from a row with this date, description "
        f"and amount, and is on {CHECKING} now, so it may be this row."
    )
    assert (held["match"]["lineno"], held["match"]["row"], held["id_source"]) == (line, None, "hash")
    assert held["reason"] in refused["details"][0]
    assert new["status"] == "new"

    data = book.book(february, CHECKING, "--duplicates", "skip")
    assert (data["written"], data["possible_duplicates"]) == (1, 1)
    rents = Decimal("-2450.00") if tidied == "amount" else Decimal("-2400.00")
    assert (book.balance(CHECKING), book.balance(SAVINGS)) == (rents, Decimal(0))


def test_the_narration_update_writes_itself(book: Book) -> None:
    """The one command of the report: the account and the words in one go."""
    book.book(book.export("jan.csv", RENT), SAVINGS)
    book.update(book.ids()[0], "--account", f"{SAVINGS}={CHECKING}", "--narration", "January rent")

    row, _ = book.rows(book.export("feb.csv", RENT, FEBRUARY_RENT), "--account", CHECKING)

    assert held_from(row, SAVINGS)


def test_the_same_words_on_an_entry_never_moved_stay_an_exact_duplicate(book: Book) -> None:
    book.book(book.export("jan.csv", RENT), CHECKING)
    book.edit(TIDY["all"])

    row, _ = book.rows(book.export("feb.csv", RENT, FEBRUARY_RENT), "--account", CHECKING)

    assert row["status"] == "duplicate"
    assert re.fullmatch(r"import-id csv:sha256:[0-9a-f]{16} is already in the ledger\.", row["reason"])


def test_a_whole_import_moved_at_once(book: Book) -> None:
    rows = [f"2026-01-{day:02d},SHOP {day},-{day}.10" for day in range(20, 30)]
    book.book(book.export("jan.csv", *rows), SAVINGS)
    mapping = [
        {"id": import_id, "account": f"{SAVINGS}={CHECKING}", "narration": f"Shopping {number}"}
        for number, import_id in enumerate(book.ids())
    ]
    batch = book.folder / "moves.json"
    batch.write_text(json.dumps(mapping))
    book.bea("update", "transactions", "--from", str(batch), "--apply")

    found = book.rows(book.export("feb.csv", *rows, FEBRUARY_RENT), "--account", CHECKING)

    assert all(held_from(row, SAVINGS) for row in found[:-1])
    assert len({row["match"]["lineno"] for row in found[:-1]}) == len(rows)
    assert found[-1]["status"] == "new"


def test_the_choice_keeps_its_meaning(book: Book) -> None:
    """`include` books the row beside the entry, and then its own id finds it again."""
    book.book(book.export("jan.csv", RENT), SAVINGS)
    book.edit(lambda text: TIDY["narration"](text.replace(f"  {SAVINGS} ", f"  {CHECKING} ")))
    february = book.export("feb.csv", RENT)

    assert book.book(february, CHECKING, "--duplicates", "include")["written"] == 1

    assert book.balance(CHECKING) == Decimal("-2400.00")
    assert book.statuses(february, "--account", CHECKING) == ["duplicate"]


# --- a renamed account


def rename(book: Book, old: str = CHECKING, new: str = RENAMED) -> None:
    book.edit(lambda text: text.replace(old, new))


@pytest.mark.parametrize(
    ("tidied", "typed"),
    [
        ("narration", ()),
        ("payee", ("--csv", "auto")),
        ("all", ("--csv", "date=Date,narration=Description,amount=Amount")),
    ],
)
def test_a_renamed_account_finds_its_rows_by_the_former_name(book: Book, tidied: str, typed: tuple[str, ...]) -> None:
    book.book(book.export("jan.csv", RENT), CHECKING)
    rename(book)
    book.edit(TIDY[tidied])
    february = book.export("feb.csv", RENT, FEBRUARY_RENT)

    first = book.rows(february, "--account", RENAMED, *typed)
    assert held_from(first[0], CHECKING) and first[1]["status"] == "new"
    book.book(february, RENAMED, *typed, "--duplicates", "skip")

    # The former name is kept for the imports without flags that follow.
    later = book.rows(book.export("mar.csv", RENT, FEBRUARY_RENT, "2026-03-30,RENT ELM ST,-1200.00"))
    assert held_from(later[0], CHECKING)
    assert [row["status"] for row in later[1:]] == ["duplicate", "new"]


def test_an_account_renamed_twice(book: Book) -> None:
    book.book(book.export("jan.csv", RENT), CHECKING)
    rename(book)
    book.book(book.export("feb.csv", FEBRUARY_RENT), RENAMED)
    rename(book, RENAMED, "Assets:JPM:Checking")
    book.edit(TIDY["narration"])

    january, february = book.rows(book.export("mar.csv", RENT, FEBRUARY_RENT), "--account", "Assets:JPM:Checking")

    assert held_from(january, CHECKING) and held_from(february, RENAMED)


def test_an_account_given_a_sub_account(book: Book) -> None:
    """The former name is a parent of the new one, so the entry still posts under it."""
    book.book(book.export("jan.csv", RENT), CHECKING)
    rename(book, CHECKING, f"{CHECKING}:Joint")
    book.edit(TIDY["narration"])

    assert held_from(book.rows(book.export("feb.csv", RENT), "--account", f"{CHECKING}:Joint")[0], CHECKING)


def test_an_entry_moved_to_a_sub_account_is_no_row_of_the_account_above_it(book: Book) -> None:
    joint = f"{CHECKING}:Joint"
    fee = "2026-01-30,MONTHLY FEE,-5.00"
    book.book(book.export("jan.csv", fee), SAVINGS)
    book.edit(
        lambda text: (
            text.replace(f"  {SAVINGS} ", f"  {joint} ").replace('"MONTHLY FEE"', '"Bank"')
            + f"2026-01-01 open {joint}\n"
        )
    )
    february = book.export("feb.csv", fee)

    assert book.statuses(february, "--account", CHECKING) == ["new"]
    assert held_from(book.rows(february, "--account", joint)[0], SAVINGS)


def test_the_former_name_is_known_from_another_export_of_the_bank(book: Book) -> None:
    """The bank has changed its header row since, so the settings of the new one never held the old name."""
    book.book(book.export("jan.csv", RENT), CHECKING)
    rename(book)
    book.edit(TIDY["narration"])
    february = book.export("feb.csv", RENT, header="Posted,Details,Value")

    mapping = "date=Posted,narration=Details,amount=Value"
    assert held_from(book.rows(february, "--csv", mapping, "--account", RENAMED)[0], CHECKING)


def test_two_accounts_that_exchanged_names(book: Book) -> None:
    book.book(book.export("jan.csv", RENT), CHECKING)
    book.edit(
        lambda text: TIDY["narration"](
            text.replace(CHECKING, "Assets:X").replace(SAVINGS, CHECKING).replace("Assets:X", SAVINGS)
        )
    )
    february = book.export("feb.csv", RENT)

    assert held_from(book.rows(february, "--account", SAVINGS)[0], CHECKING)
    assert book.statuses(february, "--account", CHECKING) == ["new"]


def test_without_saved_settings_only_an_account_of_the_ledger_is_known(book: Book) -> None:
    """What IMPORTING says of an import on another machine: an old name that is nowhere cannot be tried."""
    book.book(book.export("jan.csv", RENT, "2026-01-31,GYM,-30.00"), CHECKING)
    book.book(book.export("card.csv", COFFEE), SAVINGS)
    rename(book)
    book.edit(lambda text: TIDY["narration"](text).replace(f"  {SAVINGS} ", f"  {RENAMED} ").replace("COFFEE", "Cup"))
    for record in book.memory.glob("*.json"):
        record.unlink()

    rent, gym, coffee = book.rows(book.export("feb.csv", RENT, "2026-01-31,GYM,-30.00", COFFEE), "--account", RENAMED)

    assert rent["status"] == "new"
    assert gym["reason"] == "Date, narration and source amount match; neither has a bank ID."
    assert held_from(coffee, SAVINGS)


# --- rows that look alike


@pytest.mark.parametrize("moved", ["first", "second"])
def test_of_two_equal_rows_the_moved_one_is_held_and_the_other_is_new(book: Book, moved: str) -> None:
    book.book(book.export("jan.csv", COFFEE, COFFEE), SAVINGS, "--duplicates", "include")
    first, second = book.ids()
    book.update(
        first if moved == "first" else second, "--account", f"{SAVINGS}={CHECKING}", "--narration", "Cappuccino"
    )
    february = book.export("feb.csv", COFFEE, COFFEE)

    statuses = book.statuses(february, "--account", CHECKING)
    assert statuses == (["possible_duplicate", "new"] if moved == "first" else ["new", "possible_duplicate"])

    book.book(february, CHECKING, "--duplicates", "skip")
    assert (book.balance(CHECKING), book.balance(SAVINGS)) == (Decimal("-10.00"), Decimal("-5.00"))
    assert sorted(book.statuses(february, "--account", CHECKING)) == ["duplicate", "possible_duplicate"]


def test_the_third_of_three_equal_rows_is_found_by_its_number(book: Book) -> None:
    coffees = [COFFEE] * 3
    book.book(book.export("jan.csv", *coffees), SAVINGS, "--duplicates", "include")
    book.update(book.ids()[2], "--account", f"{SAVINGS}={CHECKING}", "--narration", "Cappuccino")

    rows = book.rows(book.export("feb.csv", *coffees), "--account", CHECKING)

    assert [held_from(row, SAVINGS) for row in rows] == [False, False, True]


def test_equal_rows_imported_to_the_right_and_the_wrong_account(book: Book) -> None:
    """The second coffee is number 1 of the file that went to savings: it is not looked for as number 2 alone."""
    book.book(book.export("noon.csv", COFFEE), CHECKING)
    book.book(book.export("evening.csv", COFFEE), SAVINGS)
    book.edit(lambda text: text.replace(f"  {SAVINGS} ", f"  {CHECKING} ").replace('"COFFEE BAR"', '"Cup"'))

    first, second, third = book.rows(book.export("feb.csv", COFFEE, COFFEE, COFFEE), "--account", CHECKING)

    assert first["status"] == "duplicate"
    assert held_from(second, SAVINGS)
    assert second["match"]["lineno"] != first["match"]["lineno"]
    assert third["status"] == "new"


def test_a_real_row_of_the_other_account_is_new_there(book: Book) -> None:
    """Both accounts are charged one fee on one day; savings' own was not imported yet."""
    fee = "2026-01-30,MONTHLY FEE,-5.00"
    book.book(book.export("jan.csv", fee), SAVINGS)
    book.update(book.ids()[0], "--account", f"{SAVINGS}={CHECKING}")

    savings = book.export("savings.csv", fee)
    assert book.statuses(savings, "--account", SAVINGS) == ["new"]
    book.book(savings, SAVINGS)

    assert (book.balance(CHECKING), book.balance(SAVINGS)) == (Decimal("-5.00"), Decimal("-5.00"))
    # Each account now holds one, and each one's export finds its own.
    assert held_from(book.rows(book.export("feb.csv", fee), "--account", CHECKING)[0], SAVINGS)
    assert book.statuses(savings, "--account", SAVINGS) == ["duplicate"]


def test_one_entry_answers_for_one_row(book: Book) -> None:
    fee = "2026-01-30,MONTHLY FEE,-5.00"
    book.book(book.export("jan.csv", fee), SAVINGS)
    book.update(book.ids()[0], "--account", f"{SAVINGS}={CHECKING}", "--narration", "Bank fee")

    assert book.statuses(book.export("feb.csv", fee, fee), "--account", CHECKING) == ["possible_duplicate", "new"]


@pytest.mark.parametrize("order", [1, -1])
def test_an_entry_without_a_text_is_left_to_its_own_row(book: Book, order: int) -> None:
    """It could be any row of its day and amount, but its id says which."""
    book.book(book.export("jan.csv", COFFEE), SAVINGS)
    book.edit(lambda text: text.replace(f"  {SAVINGS} ", f"  {CHECKING} ").replace('"COFFEE BAR"', '""'))
    rows = [COFFEE, "2026-01-30,BAKERY,-5.00"][::order]

    coffee, bakery = book.rows(book.export("feb.csv", *rows), "--account", CHECKING)[::order]

    assert held_from(coffee, SAVINGS)
    assert bakery["status"] == "new"


def test_an_entry_with_the_ids_of_both_accounts_is_one_row(book: Book) -> None:
    """Merged by hand, it has the id of each. The first row is it, so the second is another."""
    entry_with(
        book,
        import_id=f"csv:sha256:{digest(*ROW, CHECKING)}",
        import_id_2=f"csv:sha256:{digest(*ROW, SAVINGS)}",
    )

    assert book.statuses(book.export("feb.csv", RENT, RENT), "--account", CHECKING) == ["duplicate", "new"]


def test_an_id_made_for_the_account_itself_says_nothing_of_a_move(book: Book) -> None:
    """The second of two equal rows, the first deleted since: only the entry with the row's own id is the row."""
    entry_with(book, import_id=f"csv:sha256:{digest(*ROW, CHECKING, '2')}")

    assert book.statuses(book.export("feb.csv", RENT), "--account", CHECKING) == ["new"]


# --- transfers


TRANSFER = "2026-01-30,ONLINE TRANSFER,-300.00"
#: Each bank calls it the same, whichever way the money goes.
TO_SAVINGS = '[[rule]]\nmatch = "online transfer"\naccount = "Assets:Savings"\n'


def test_a_transfer_is_not_taken_for_the_other_accounts_own_row(book: Book) -> None:
    """Checking sent 300.00 to savings. That savings sent another 300.00 on the same day is a row of its own."""
    rules = book.folder / "rules.toml"
    rules.write_text(TO_SAVINGS)
    book.book(book.export("checking.csv", TRANSFER), CHECKING, "--rules", str(rules))
    assert (book.balance(CHECKING), book.balance(SAVINGS)) == (Decimal("-300.00"), Decimal("300.00"))

    assert book.statuses(book.export("savings.csv", TRANSFER), "--account", SAVINGS) == ["new"]


def test_a_transfer_first_imported_to_its_other_side(book: Book) -> None:
    """Checking's rows went to savings, and one of them is a transfer to savings: moved, it posts to both."""
    book.book(book.export("jan.csv", TRANSFER), SAVINGS)
    book.edit(
        lambda text: (
            text.replace(f"  {SAVINGS} ", f"  {CHECKING} ")
            .replace("  Expenses:Uncategorized  ", f"  {SAVINGS}  ")
            .replace('! "ONLINE TRANSFER"', '* "To savings"')
        )
    )
    assert (book.balance(CHECKING), book.balance(SAVINGS)) == (Decimal("-300.00"), Decimal("300.00"))

    assert held_from(book.rows(book.export("checking.csv", TRANSFER), "--account", CHECKING)[0], SAVINGS)
    # Savings' own 300.00 of that day has the very id the entry still carries, and was dropped as a duplicate of it.
    savings = book.export("savings.csv", TRANSFER)
    assert book.statuses(savings, "--account", SAVINGS) == ["new"]
    book.book(savings, SAVINGS)
    assert book.balance(SAVINGS) == Decimal(0)
    assert book.statuses(savings, "--account", SAVINGS) == ["duplicate"]
    # Of the two entries with that id, whichever comes later.
    book.edit(lambda text: text.replace('2026-01-30 * "To savings"', '2026-02-02 * "To savings"'))
    assert book.statuses(savings, "--account", SAVINGS) == ["duplicate"]


def test_two_exports_each_imported_to_the_others_account(book: Book) -> None:
    """Both rows are on the right account since, under each other's id, and checking's is a transfer to savings."""
    checking, savings = book.export("checking.csv", TRANSFER), book.export("savings.csv", TRANSFER)
    book.book(checking, SAVINGS)
    book.book(savings, CHECKING)

    def put_right(text: str) -> str:
        *rest, first, second = text.split("\n\n")
        first = first.replace(f"  {SAVINGS} ", f"  {CHECKING} ").replace("  Expenses:Uncategorized  ", f"  {SAVINGS}  ")
        second = second.replace(f"  {CHECKING} ", f"  {SAVINGS} ")
        return "\n\n".join(
            [*rest, first.replace("ONLINE TRANSFER", "To savings"), second.replace("ONLINE TRANSFER", "To the card")]
        )

    book.edit(put_right)
    assert (book.balance(CHECKING), book.balance(SAVINGS)) == (Decimal("-300.00"), Decimal(0))

    (theirs,) = book.rows(savings, "--account", SAVINGS)
    assert held_from(theirs, CHECKING) and "To the card" in theirs["match"]["entry"]
    (ours,) = book.rows(checking, "--account", CHECKING)
    assert held_from(ours, SAVINGS) and "To savings" in ours["match"]["entry"]


def test_a_transfer_moved_to_a_third_account_is_not_taken_for_the_row_of_the_one_it_pays(book: Book) -> None:
    """A row of the card went to savings: it paid checking. Checking's own 300.00 that left is another row."""
    card = "Liabilities:Card"
    book.book(book.export("jan.csv", TRANSFER), SAVINGS)
    book.edit(
        lambda text: (
            text.replace(f"  {SAVINGS} ", f"  {card} ")
            .replace("  Expenses:Uncategorized  ", f"  {CHECKING}  ")
            .replace('"ONLINE TRANSFER"', '"To checking"')
        )
    )
    assert (book.balance(card), book.balance(CHECKING)) == (Decimal("-300.00"), Decimal("300.00"))

    assert book.statuses(book.export("checking.csv", TRANSFER), "--account", CHECKING) == ["new"]
    assert held_from(book.rows(book.export("card.csv", TRANSFER), "--account", card)[0], SAVINGS)


def swapped_signs(text: str) -> str:
    return re.sub(r"(-?)300\.00", lambda number: "300.00" if number[1] else "-300.00", text)


def test_a_sign_corrected_by_hand_leaves_the_row_what_it_was(book: Book) -> None:
    """The entry pays into the account now, but no other account of the user's moves the money the row's way."""
    book.book(book.export("card.csv", TRANSFER), SAVINGS)
    book.edit(swapped_signs)
    assert book.balance(SAVINGS) == Decimal("300.00")

    assert book.statuses(book.export("again.csv", TRANSFER), "--account", SAVINGS) == ["duplicate"]


def test_a_corrected_transfer_and_a_moved_one_with_its_postings_reordered_look_the_same(book: Book) -> None:
    """Savings is first and gets the money, so nothing says whose row the entry was: a person decides."""
    book.book(book.export("card.csv", TRANSFER), SAVINGS)
    book.edit(lambda text: swapped_signs(text).replace("  Expenses:Uncategorized ", f"  {CHECKING} "))
    assert (book.balance(CHECKING), book.balance(SAVINGS)) == (Decimal("-300.00"), Decimal("300.00"))

    again = book.export("again.csv", TRANSFER)
    row = book.rows(again, "--account", SAVINGS)[0]
    assert row["status"] == "possible_duplicate"
    assert (
        f"main.bean:{row['match']['lineno']}, but that entry moves the money the other way on {SAVINGS}"
        in row["reason"]
    )


def test_an_entry_a_plugin_hides_is_read_as_the_file_has_it(book: Book) -> None:
    """Only the file has it, its sign corrected and the other amount left for Beancount to fill in."""
    (book.folder / "moved_entry_hides_pending.py").write_text(
        '__plugins__ = ["run"]\n\n\ndef run(entries, options):\n'
        '    return [entry for entry in entries if getattr(entry, "flag", None) != "!"], []\n'
    )
    book.edit(lambda text: f'option "insert_pythonpath" "TRUE"\nplugin "moved_entry_hides_pending"\n{text}')
    january = book.export("jan.csv", TRANSFER)
    book.book(january, SAVINGS)
    book.edit(lambda text: re.sub(r"  Expenses:Uncategorized +-300.00 USD", f"  {CHECKING}", swapped_signs(text)))

    assert book.statuses(january, "--account", SAVINGS) == ["duplicate"]


def test_an_entry_split_between_two_accounts_stays_with_the_one_it_was_imported_to(book: Book) -> None:
    book.book(book.export("jan.csv", TRANSFER), SAVINGS)
    book.edit(lambda text: re.sub(rf"(  {SAVINGS} +)-300.00 USD", rf"\1-200.00 USD\n  {CHECKING}  -100.00 USD", text))
    assert (book.balance(CHECKING), book.balance(SAVINGS)) == (Decimal("-100.00"), Decimal("-200.00"))
    february = book.export("feb.csv", TRANSFER)

    assert book.statuses(february, "--account", CHECKING) == ["new"]
    assert book.statuses(february, "--account", SAVINGS) == ["duplicate"]


def test_the_row_of_a_moved_entry_is_no_other_side_of_a_later_transfer(book: Book) -> None:
    """The deposit is already booked, so savings' transfer of two days later stays for the row that is it."""
    book.book(book.export("jan.csv", "2026-01-28,DEPOSIT,300.00"), "Liabilities:Card")
    book.edit(lambda text: text.replace("  Liabilities:Card ", f"  {CHECKING} ").replace('"DEPOSIT"', '"Cash in"'))
    rules = book.folder / "rules.toml"
    rules.write_text('[[rule]]\nmatch = "to checking"\naccount = "Assets:Checking"\n')
    book.book(book.export("savings.csv", "2026-01-30,TO CHECKING,-300.00"), SAVINGS, "--rules", str(rules))

    deposit, transfer = book.rows(
        book.export("feb.csv", "2026-01-28,DEPOSIT,300.00", "2026-02-01,FROM SAVINGS,300.00"), "--account", CHECKING
    )

    assert held_from(deposit, "Liabilities:Card")
    assert transfer["status"] == "possible_duplicate"
    assert f"A transfer from {SAVINGS} dated 2 days earlier" in transfer["reason"]


# --- every kind of id


def digest(*parts: str) -> str:
    return hashlib.sha256("|".join(parts).encode()).hexdigest()[:16]


def entry_with(book: Book, account: str = CHECKING, **ids: str) -> None:
    """An entry of the rent, tidied, on `account`, with these ids."""
    meta = "".join(f'  {key.replace("_", "-")}: "{value}"\n' for key, value in ids.items())
    book.edit(lambda text: f'{text}\n2026-02-03 * "Rent"\n{meta}  {account}  -1200.00 USD\n  Expenses:Rent\n')


ROW = ("2026-01-30", "-1200 USD", "RENT ELM ST")


@pytest.mark.parametrize(
    ("key", "prefix"),
    [("import_id", "ofx"), ("import_id", "lunch_money"), ("import_id_2", "csv"), ("import_id_2", "mint")],
)
def test_any_prefix_and_either_key(book: Book, key: str, prefix: str) -> None:
    ids = {"import_id": "bank:T9"} if key == "import_id_2" else {}
    entry_with(book, **ids, **{key: f"{prefix}:sha256:{digest(*ROW, SAVINGS)}"})

    row, new = book.rows(book.export("feb.csv", RENT, FEBRUARY_RENT), "--account", CHECKING)

    assert held_from(row, SAVINGS)
    assert row["match"]["lineno"] == book.line('* "Rent"')
    assert new["status"] == "new"


def test_a_row_with_a_payee_and_a_narration(book: Book) -> None:
    header = "Date,Merchant,Description,Amount"
    rows = [f"2026-01-30,{shop},CARD PURCHASE,-5.00" for shop in ("PEETS", "STARBUCKS")]
    book.book(book.export("jan.csv", *rows, header=header), SAVINGS)
    book.edit(
        lambda text: (
            text.replace(f"  {SAVINGS} ", f"  {CHECKING} ")
            .replace('"PEETS" "CARD PURCHASE"', '"Coffee" "Peet\'s"')
            .replace('"STARBUCKS" "CARD PURCHASE"', '"Coffee" "Starbucks"')
        )
    )
    third = "2026-01-30,PHILZ,CARD PURCHASE,-5.00"

    starbucks, philz, peets = book.rows(
        book.export("feb.csv", rows[1], third, rows[0], header=header), "--account", CHECKING
    )

    assert held_from(starbucks, SAVINGS) and "Starbucks" in starbucks["match"]["entry"]
    assert held_from(peets, SAVINGS) and "Peet's" in peets["match"]["entry"]
    assert philz["status"] == "new"


def test_an_id_of_an_older_release_has_to_agree_on_the_amount(book: Book) -> None:
    """Amounts were hashed to two decimals and without a commodity, so one id stood for several rows."""
    entry_with(book, import_id=f"csv:sha256:{digest('2026-01-30', '-1200.00', 'RENT ELM ST', SAVINGS)}")

    exact, near = book.export("feb.csv", RENT), book.export("near.csv", RENT.replace("-1200.00", "-1200.001"))

    assert held_from(book.rows(exact, "--account", CHECKING)[0], SAVINGS)
    assert book.statuses(near, "--account", CHECKING) == ["new"]


def test_a_bank_id_is_exact_after_both_changes(book: Book) -> None:
    header = "Date,Description,Amount,Transaction ID"
    book.book(book.export("jan.csv", f"{RENT},T3", header=header), SAVINGS)
    book.update(book.ids()[0], "--account", f"{SAVINGS}={CHECKING}", "--narration", "January rent")

    statuses = book.statuses(
        book.export("feb.csv", f"{RENT},T3", f"{FEBRUARY_RENT},T4", header=header), "--account", CHECKING
    )

    assert statuses == ["duplicate", "new"]


@pytest.mark.parametrize(("time", "said"), [("09:15", False), ("15:30", True)])
def test_the_time_of_day_is_said_when_it_differs(book: Book, time: str, said: bool) -> None:
    book.book(book.export("jan.csv", "2026-01-30 09:15,COFFEE BAR,-5.00"), SAVINGS)
    book.edit(lambda text: text.replace(f"  {SAVINGS} ", f"  {CHECKING} ").replace('"COFFEE BAR"', '"Cup"'))

    (row,) = book.rows(book.export("feb.csv", f"2026-01-30 {time},COFFEE BAR,-5.00"), "--account", CHECKING)

    assert held_from(row, SAVINGS)
    assert (
        row["reason"].endswith(
            "It is timed 09:15:00 and this row 15:30:00, so this row may also be a separate transaction."
        )
        is said
    )


def test_the_entry_at_the_rows_own_time_goes_before_the_accounts_own_at_another(book: Book) -> None:
    """Both coffees are number 1 of their file. The evening one was imported to savings and moved."""
    book.book(book.export("noon.csv", "2026-01-30 09:15,COFFEE BAR,-5.00"), CHECKING)
    book.book(book.export("evening.csv", "2026-01-30 15:30,COFFEE BAR,-5.00"), SAVINGS)
    book.edit(lambda text: text.replace(f"  {SAVINGS} ", f"  {CHECKING} ").replace('"COFFEE BAR"', '"Cup"'))

    (row,) = book.rows(book.export("feb.csv", "2026-01-30 15:30,COFFEE BAR,-5.00"), "--account", CHECKING)

    assert held_from(row, SAVINGS)
    assert 'time: "15:30:00"' in row["match"]["entry"]


IMPORTER = """\
import csv
import datetime
import hashlib
from decimal import Decimal

from beancount.core.amount import Amount
from beancount.core.data import Posting, Transaction, new_metadata


class Bank:
    name = "bank"

    def identify(self, filepath):
        return True

    def account(self, filepath):
        return "{filed}"

    def extract(self, filepath, existing=None):
        with open(filepath, newline="") as stream:
            return [self.entry(filepath, line, row) for line, row in enumerate(csv.DictReader(stream), 1)]

    def entry(self, filepath, line, row):
        date, number = datetime.date.fromisoformat(row["Date"]), Decimal(row["Amount"])
        meta = new_metadata(filepath, line)
        base = "|".join([row["Date"], format(number.normalize(), "f") + " USD", row["Description"], "{account}"])
        {own}
        postings = [
            Posting("{account}", Amount(number, "USD"), None, None, None, None),
            Posting("Expenses:Uncategorized", Amount(-number, "USD"), None, None, None, None),
        ]
        return Transaction(meta, date, "*", None, row["Description"], frozenset(), frozenset(), postings)


CONFIG = [Bank()]
"""
#: What the importer writes as `import-id`: nothing, an id after the convention, or one by a formula of its own.
OWN_IDS = {
    "none": "pass",
    "convention": 'meta["import-id"] = "acme:sha256:" + hashlib.sha256(base.encode()).hexdigest()[:16]',
    "formula": 'meta["import-id"] = "acme:sha256:" + hashlib.sha256(b"v2" + base.encode()).hexdigest()[:16]',
}


@pytest.mark.parametrize(("own", "status"), [("none", "held"), ("convention", "held"), ("formula", "new")])
def test_a_python_importer(book: Book, own: str, status: str) -> None:
    importer = book.folder / f"moved_entry_{own}_importers.py"
    importer.write_text(IMPORTER.format(filed=SAVINGS, account=SAVINGS, own=OWN_IDS[own]))
    january = book.export("jan.csv", RENT, COFFEE, COFFEE)
    book.bea("import", january, "--config", str(importer), "--apply", "--duplicates", "include")
    book.edit(
        lambda text: TIDY["narration"](text.replace(f"  {SAVINGS} ", f"  {CHECKING} ")).replace("COFFEE BAR", "Cup")
    )
    importer.write_text(IMPORTER.format(filed=CHECKING, account=CHECKING, own=OWN_IDS[own]))

    rent = book.rows(january, "--config", str(importer))[0]

    assert held_from(rent, SAVINGS) if status == "held" else rent["status"] == status


def test_a_python_importer_that_files_under_a_parent(book: Book) -> None:
    """Its ids hold the parent, which no `open` names, and the account a row posts to under it."""
    book.edit(lambda text: f"{text}2026-01-01 open Assets:Old:Cash\n2026-01-01 open Assets:New:Cash\n")
    importer = book.folder / "moved_entry_parent_importers.py"
    january = book.export("jan.csv", RENT)
    importer.write_text(IMPORTER.format(filed="Assets:Old", account="Assets:Old:Cash", own="pass"))
    book.bea("import", january, "--config", str(importer), "--apply")
    book.edit(lambda text: TIDY["narration"](text.replace("  Assets:Old:Cash ", "  Assets:New:Cash ")))
    importer.write_text(IMPORTER.format(filed="Assets:New", account="Assets:New:Cash", own="pass"))

    (row,) = book.rows(january, "--config", str(importer))

    assert held_from(row, "Assets:Old")


def test_ofx_rows_without_an_id(book: Book, monkeypatch: pytest.MonkeyPatch, beangulp_engine: str) -> None:
    monkeypatch.setenv("BEA_ENGINE_PYTHON", beangulp_engine)
    statement = book.folder / "jan.ofx"
    write_ofx(statement, [("DEBIT", "20260130", "-1200.00", "", "RENT ELM ST", None)])
    book.book(str(statement), SAVINGS)
    assert "ofx:sha256:" in book.ledger.read_text()
    book.update(book.ids()[0], "--account", f"{SAVINGS}={CHECKING}", "--narration", "January rent")

    (row,) = book.rows(str(statement), "--account", CHECKING)
    assert held_from(row, SAVINGS)

    # The number of the bank account keeps the names it was saved for, for a rename that follows.
    rename(book)
    book.edit(lambda text: text.replace(f"open {SAVINGS}", "open Assets:Nest"))
    (row,) = book.rows(str(statement), "--account", RENAMED)
    assert held_from(row, SAVINGS)


def test_the_table_names_the_entry_and_its_line(book: Book) -> None:
    book.book(book.export("jan.csv", RENT), SAVINGS)
    book.update(book.ids()[0], "--account", f"{SAVINGS}={CHECKING}", "--narration", "January rent")
    february = book.export("feb.csv", RENT)

    result = runner.invoke(app, ["--no-input", "--file", str(book.ledger), "import", february, "--account", CHECKING])

    line = book.line("January rent")
    assert result.exit_code == 0, result.output
    assert f"Row 1: The entry at {book.ledger}:{line} was first imported to {SAVINGS}," in result.stdout
    assert f"Existing entry at {book.ledger}:{line}:\n2026-01-30 ! " in result.stdout
    assert "choose --duplicates skip/include" in result.stdout


def test_a_long_file_is_not_hashed_for_every_account_when_no_entry_can_be_meant(
    book: Book, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The ledger's own ids come first: with none left over, the other accounts are not tried.

    With one left over, they are tried for the rows no id of the ledger names.
    """
    from bea_engine import importing

    book.edit(lambda text: text + "".join(f"2026-01-01 open Assets:Bank{number}\n" for number in range(50)))
    january = [f"2026-01-{1 + number % 28:02d},SHOP {number},-{number}.10" for number in range(1, 41)]
    book.book(book.export("jan.csv", *january), CHECKING)
    real, tried = importing._digest, []

    def counting(base: str, occurrence: int = 1) -> str:
        if not base.endswith(CHECKING):
            tried.append(base)
        return real(base, occurrence)

    monkeypatch.setattr(importing, "_digest", counting)
    more = [f"2026-02-{1 + number % 28:02d},SHOP {number},-{number}.10" for number in range(1, 41)]

    def read(name: str, *rows: str) -> tuple[int, int]:
        mapping = "date=Date,narration=Description,amount=Amount"
        data = importing.answer(book.ledger, Path(book.export(name, *rows)), csv_mapping=mapping, csv_account=CHECKING)
        return data["duplicates"], data["ready"]

    assert read("feb.csv", *january, *more) == (40, 40)
    assert tried == []
    assert read("part.csv", *january[1:], more[0]) == (39, 1)
    assert len(tried) > 50 and all(base.startswith("2026-02-02|") for base in tried)
