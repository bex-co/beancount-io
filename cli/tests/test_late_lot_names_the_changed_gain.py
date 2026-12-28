"""A write that changes the gain of a sale the ledger already has says so, with the line that keeps it (w1/772).

A purchase of January forgotten and entered in December, in a FIFO account whose sale of November left its gain to
Beancount, moved the gain of a year that was filed from 800.00 to 1,050.00 USD, with exit 0 and no word of it. The
write still goes through, and its warning now names the sale, both gains, and the line to write there. Here each line
is written where it says, and the old gain has to come back beside the new purchase. A write that changes no old gain
says nothing, and pays for no second load of the ledger.
"""

from __future__ import annotations

import collections
import json
import random
import re
import shlex
from collections.abc import Callable
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from beancount.core.data import Transaction

from bea_engine import managed_load, protocol
from bea_engine.ledger import adding, appending, checks, rewrites, updating
from tests.test_backdated_lot_names_the_old_sale import (
    BOUGHT,
    FIFO,
    OPENS,
    Row,
    _booked,
    _buy,
    _edit,
    _entry,
    _generated,
    _loads,
    _sell,
    _ways,
    _write,
)
from tests.test_import_balance_pad_flips_debt_sign import _import
from tests.test_uncosted_sale_refused import _bea

SOLD = FIFO + BOUGHT.removeprefix(OPENS) + _sell("2024-11-15", "10")
LATE = ("2024-01-20", "Late", "Assets:Broker 5 VTI {150.00 USD}", "Assets:Bank")
ADDS = "This write adds 5 VTI {150.00 USD, 2024-01-20} to Assets:Broker before "
SALE = 'the sale at main.bean:12 "Sell 2024-11-15" dated 2024-11-15'
KEEP = "To keep the gain as it was, edit the file by hand to name the lot it took until now."
NAMED = "  Assets:Broker  -10 VTI {200.00 USD, 2024-02-15} @ 280.00 USD"
MADE = [
    f"{ADDS}{SALE}, which now takes other lots under FIFO booking: "
    "its gain goes from 800.00 USD to 1050.00 USD. The write is made.",
    KEEP,
    "In place of main.bean:13, write:",
    NAMED,
]
PREVIEWED = [
    MADE[0].replace("which now takes", "which then takes").replace("The write is made", "Nothing is written yet"),
    *MADE[1:],
]


def _bare(ledger: Path, lines: list[str]) -> list[str]:
    return [line.replace(f"{ledger.parent.resolve()}/", "").replace(f"{ledger.parent}/", "") for line in lines]


def _add(ledger: Path, row: Row, **kw: Any) -> list[str]:
    """What a write that is made warns of."""
    day, title, *legs = row
    asked = {"date": day, "narration": title, "postings": legs}
    return _bare(
        ledger, adding.answer(ledger, "transaction", asked, **{"into": None, "allow_errors": False} | kw)["warnings"]
    )


def _leg(typed: str) -> dict[str, str]:
    account, _, amount = typed.partition(" ")
    return {"account": account, "amount": amount} if amount else {"account": account}


def _bulk(ledger: Path, *rows: Row, partial: bool = False) -> list[str]:
    asked = {
        "rows": [
            {"date": day, "narration": title, "postings": [_leg(leg) for leg in legs]}
            for day, title, *legs in rows
        ],
        "partial": partial,
    }  # fmt: skip
    return _bare(ledger, adding.answer(ledger, "transactions", asked, into=None, allow_errors=False)["warnings"])


def _append(ledger: Path, *rows: Row, **kw: Any) -> list[str]:
    return _bare(ledger, appending.answer(ledger, "\n".join(_entry(*row) for row in rows), **kw)["warnings"])


def _update(ledger: Path, *rows: tuple[str, str], apply: bool = True) -> list[str]:
    """Retarget a leg of the transaction with each title."""
    lines = ledger.read_text().split("\n")
    asked = [
        {"id": f"main.bean:{next(n for n, line in enumerate(lines, 1) if title in line)}", "account": account}
        for title, account in rows
    ]
    if len(asked) == 1:
        return _bare(ledger, updating.answer(ledger, "transaction", asked[0], apply=apply)["warnings"])
    return _bare(ledger, updating.answer(ledger, "transactions", {"rows": asked}, apply=apply)["warnings"])


def _follow(ledger: Path, said: list[str], before: dict[str, Any]) -> None:
    """Write the lines given: the old entries book as `before`, and the new ones keep what they brought."""
    made = _booked(ledger)
    [way] = _ways(said)
    _edit(ledger, way)
    assert _booked(ledger) == {title: before.get(title, legs) for title, legs in made.items()}


@pytest.mark.parametrize("as_json", [False, True])
def test_the_gain_that_a_late_purchase_changes_is_told_with_the_line_that_keeps_it(
    tmp_path: Path, as_json: bool
) -> None:
    ledger = _write(tmp_path, SOLD)

    def gains() -> list[str]:
        return _bea(tmp_path, "--file", str(ledger), "report", "capital-gains").stdout.splitlines()[1:]

    filed = gains()
    assert filed[-2].split() == ["One", "year", "or", "less:", "800.00", "USD"]
    day, title, *legs = LATE
    command = ("add", "transaction", title, "--date", day, *(part for leg in legs for part in ("--posting", leg)))

    made = _bea(tmp_path, *(["--json"] * as_json), "--file", str(ledger), *command)

    assert made.returncode == 0, made.stderr
    said = json.loads(made.stdout)["data"]["warnings"] if as_json else made.stderr.splitlines()
    assert _bare(ledger, said) == MADE
    assert as_json or made.stdout.startswith("Added 1 transaction ")
    assert gains() != filed
    _edit(ledger, _ways(MADE)[0])
    assert gains() == filed


WAYS: dict[str, tuple[Callable[[Path], list[str]], list[str]]] = {
    "add": (lambda ledger: _add(ledger, LATE), MADE),
    "append": (lambda ledger: _append(ledger, LATE), MADE),
    "append, before it": (lambda ledger: _append(ledger, LATE, dry_run=True), PREVIEWED),
    "a batch": (
        lambda ledger: _bulk(ledger, ("2024-12-01", "Fee", "Expenses:Fees 1.00 USD", "Assets:Bank"), LATE),
        [MADE[0].replace("This write", "Row 2 of this batch"), *MADE[1:]],
    ),
}


@pytest.mark.parametrize("way", WAYS)
def test_each_command_that_adds_entries_tells_it(tmp_path: Path, way: str) -> None:
    ask, expected = WAYS[way]
    ledger = _write(tmp_path, SOLD)
    before = _booked(ledger)
    assert ask(ledger) == expected
    if expected is PREVIEWED:
        assert ledger.read_text() == SOLD
        _add(ledger, LATE)
    _follow(ledger, expected, before)


def test_a_batch_that_writes_a_part_tells_it_in_its_refusal(tmp_path: Path) -> None:
    ledger = _write(tmp_path, SOLD)
    with pytest.raises(protocol.LedgerError) as refused:
        _bulk(ledger, ("2024-12-01", "Bad", "Assets:Nowhere 1.00 USD", "Assets:Bank"), LATE, partial=True)
    assert refused.value.result["written"] == 1
    said = _bare(ledger, refused.value.ledger_errors)
    assert said == [MADE[0].replace("This write", "Row 2 of this batch"), *MADE[1:]]


def test_an_import_tells_it_before_it_writes_and_after(tmp_path: Path) -> None:
    rows = "\n".join(
        _entry(day, f"Bought {day}", f"Assets:Broker  {units} VTI {{150.00 USD}}", f"Assets:Bank  {paid} USD")
        for day, units, paid in (("2024-01-20", "2", "-300.00"), ("2024-01-21", "3", "-450.00"))
    )
    ledger = _write(tmp_path, SOLD)
    before = _booked(ledger)
    preview = _import(tmp_path, SOLD, rows, account="Assets:Broker")
    data = json.loads(preview.stdout)["data"]
    assert [row["status"] for row in data["rows"]] == ["new"] * 2 and ledger.read_text() == SOLD
    adds = (
        "Rows 1 and 2 of this import add 2 VTI {150.00 USD, 2024-01-20} and 3 VTI {150.00 USD, 2024-01-21} "
        "to Assets:Broker before "
    )
    assert _bare(ledger, data["validation_warnings"]) == [PREVIEWED[0].replace(ADDS, adds), *MADE[1:]]
    in_text = _import(tmp_path, SOLD, rows, account="Assets:Broker", json_output=False)
    assert "its gain goes from 800.00 USD to 1050.00 USD. Nothing is written yet." in " ".join(in_text.stderr.split())

    applied = _import(tmp_path, SOLD, rows, "--apply", account="Assets:Broker")
    assert applied.exit_code == 0
    said = _bare(ledger, json.loads(applied.stdout)["data"]["validation_warnings"])
    assert said == [MADE[0].replace(ADDS, adds), *MADE[1:]]
    _follow(ledger, said, before)


NEXT = _buy("2024-04-15", "10", "{250.00 USD}")
NAMES = SOLD.replace("{}", "{200.00 USD, 2024-02-15}")
MORE = ("2024-02-15", "More", "Assets:Broker 5 VTI {200.00 USD}", "Assets:Bank")
QUIET = {
    "bought after the last sale": (SOLD, ("2024-12-01", *LATE[1:])),
    "sold after the last sale": (
        SOLD + _buy("2024-11-20", "5", "{210.00 USD}"),
        ("2024-12-01", "Sold", "Assets:Broker -5 VTI {} @ 270.00 USD", "Assets:Bank 1350.00 USD", "Income:Gains"),
    ),
    "a lot that the method takes last": (SOLD, ("2024-03-01", *LATE[1:])),
    "the same under LIFO": (SOLD.replace('"FIFO"', '"LIFO"'), LATE),
    "the same under HIFO": (SOLD.replace('"FIFO"', '"HIFO"'), LATE),
    "another account": (SOLD, (*LATE[:2], "Assets:Other 5 VTI {150.00 USD}", "Assets:Bank")),
    "another commodity": (SOLD, (*LATE[:2], "Assets:Broker 5 VXUS {150.00 USD}", "Assets:Bank")),
    "no method": (NAMES.replace('"FIFO"', '"NONE"'), MORE),
    "no method, by option": ('option "booking_method" "NONE"\n' + NAMES.replace(' "FIFO"', ""), MORE),
    "a sale that names its lot": (NAMES, LATE),
    "a lot that an older entry brings more of": (
        NAMES + _entry("2024-04-15", "Moved in", "Assets:Broker  3 VTI {150.00 USD, 2024-01-20}", "Income:Dividends"),
        LATE,
    ),
    "a sale of a lot that no older one takes": (
        SOLD.replace("-10 VTI {}", "-10 VTI {200.00 USD, 2024-02-15}") + _buy("2024-04-15", "5", "{190.00 USD}"),
        ("2024-05-15", "Sold", "Assets:Broker -5 VTI {190.00 USD}", "Expenses:Used"),
    ),
}


@pytest.mark.parametrize("case", QUIET)
def test_a_write_that_reaches_no_sale_says_nothing_and_loads_the_ledger_once(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, case: str
) -> None:
    content, row = QUIET[case]
    ledger = _write(tmp_path, content)
    before = _booked(ledger)
    loads = _loads(monkeypatch)
    assert _add(ledger, row) == []
    assert len(loads) == 1
    assert before.items() <= _booked(ledger).items()


def test_other_lots_at_the_same_gain_and_term_say_nothing(tmp_path: Path) -> None:
    ledger = _write(tmp_path, SOLD)
    before = _booked(ledger)
    assert _add(ledger, (*LATE[:2], "Assets:Broker 5 VTI {200.00 USD}", "Assets:Bank")) == []
    assert _booked(ledger)["Sell 2024-11-15"] != before["Sell 2024-11-15"]
    # Nor does no gain at all, of lots held longer.
    ledger.write_text(SOLD.replace("280.00", "200.00").replace("2800.00", "2000.00"))
    assert _add(ledger, (*LATE[:2], "Assets:Broker 5 VTI {200.00 USD, 2023-01-05}", "Assets:Bank")) == []


def test_an_account_with_no_method_beside_one_that_has_one(tmp_path: Path) -> None:
    """A sale there is one whatever is held, as `report capital-gains` counts it, so its gain cannot change."""
    opens = FIFO.replace("Assets:Other", 'Assets:Other "NONE"')
    other = (_buy("2024-02-15", "10", "{200.00 USD}") + _sell("2024-10-15", "10", "{200.00 USD, 2024-02-15}")).replace(
        "Assets:Broker", "Assets:Other"
    )
    ledger = _write(tmp_path, opens + SOLD.removeprefix(FIFO) + other.replace("Buy", "Vest"))
    again = "Assets:Other  -10 VTI {200.00 USD, 2024-02-15} @ 210.00 USD", "Assets:Bank  2100.00 USD", "Income:Gains"
    assert _append(ledger, LATE, ("2024-05-15", "Sold", *again)) == MADE


ROW_1 = MADE[0].replace("This write", "Row 1 of this batch")


@pytest.mark.parametrize("rest", ["Income:Gains", "Expenses:Used"])
def test_a_short_that_the_same_write_books_in_an_account_with_no_method(tmp_path: Path, rest: str) -> None:
    other = _buy("2024-02-15", "10", "{200.00 USD}", "Assets:Other").replace("Buy", "Vest")
    ledger = _write(tmp_path, FIFO.replace("Assets:Other", 'Assets:Other "NONE"') + SOLD.removeprefix(FIFO) + other)
    short = "Assets:Other  -20 VTI {} @ 280.00 USD", "Assets:Bank  5600.00 USD", f"{rest}  -1600.00 USD"
    assert _bulk(ledger, LATE, ("2024-12-01", "Sold", *short)) == [ROW_1, *MADE[1:]]


def test_a_gain_that_moves_across_the_one_year_line_is_told(tmp_path: Path) -> None:
    ledger = _write(tmp_path, SOLD)
    before = _booked(ledger)
    said = _add(ledger, (*LATE[:2], "Assets:Broker 5 VTI {200.00 USD, 2023-11-14}", "Assets:Bank"))
    assert said[0].endswith(
        "its gain goes from 800.00 USD (one year or less) to "
        "800.00 USD (400.00 one year or less, 400.00 more than one year). The write is made."
    )
    _follow(ledger, said, before)
    # Held for one year to the day, it is not of the long term.
    ledger.write_text(SOLD)
    assert _add(ledger, (*LATE[:2], "Assets:Broker 5 VTI {200.00 USD, 2023-11-15}", "Assets:Bank")) == []


UNPRICED = SOLD.replace(" @ 280.00 USD", "")
FIGURES = {
    "a sale with no price": (UNPRICED, "its gain goes from 800.00 USD to 1050.00 USD", KEEP),
    "a sale at a loss": (
        SOLD.replace("280.00", "180.00").replace("2800.00", "1800.00"),
        "its gain goes from -200.00 USD to 50.00 USD",
        KEEP,
    ),
    "a gift": (
        FIFO + BOUGHT.removeprefix(OPENS) + _entry("2024-11-15", "Gift", "Assets:Broker  -10 VTI {}", "Expenses:Used"),
        "it books 1750.00 USD to Expenses:Used, not 2000.00 USD",
        KEEP.replace("gain", "amount"),
    ),
    "a sale whose gain is typed and its cash is not": (
        SOLD.replace("  Assets:Bank  2800.00 USD\n  Income:Gains\n", "  Assets:Bank\n  Income:Gains  -800.00 USD\n"),
        "its gain goes from 800.00 USD to 1050.00 USD and it books 2550.00 USD to Assets:Bank, not 2800.00 USD",
        KEEP,
    ),
    "a sale whose fee takes the difference": (
        SOLD.replace("  Income:Gains\n", "  Income:Gains  -900.00 USD\n  Expenses:Fees\n"),
        "its gain goes from 800.00 USD to 1050.00 USD and it books -150.00 USD to Expenses:Fees, not 100.00 USD",
        KEEP,
    ),
    # The total of a purchase, divided by its units, runs to more digits than anyone writes.
    "a lot at a total cost": (
        SOLD.replace("  10 VTI {200.00 USD}", "  12 VTI {{2000.00 USD}}").replace("2800.00 USD", "2800 USD"),
        "its gain goes from 1133.33 USD to 1216.67 USD",
        KEEP,
    ),
    "income under another name": (
        'option "name_income" "Revenue"\n' + SOLD.replace("Income:", "Revenue:"),
        "its gain goes from 800.00 USD to 1050.00 USD",
        KEEP,
    ),
}


@pytest.mark.parametrize("case", FIGURES)
def test_what_changes_is_said_as_the_entry_has_it(tmp_path: Path, case: str) -> None:
    content, change, keep = FIGURES[case]
    ledger = _write(tmp_path, content)
    before = _booked(ledger)
    said = _add(ledger, LATE)
    assert f": {change}. The write is made." in said[0]
    assert said[1] == keep and len(said) == 4
    _follow(ledger, said, before)


def test_a_transfer_that_takes_other_lots_is_named_for_the_sale_it_changes(tmp_path: Path) -> None:
    """The split books on at the same figures with another lot; the sale after it finds the one it left."""
    split = _entry("2024-06-01", "Split", "Assets:Broker  -10 VTI {}", "Assets:Broker  20 VTI {100.00 USD, 2024-02-15}")
    ledger = _write(tmp_path, FIFO + BOUGHT.removeprefix(OPENS) + split + _sell("2024-11-15", "10"))
    before = _booked(ledger)
    said = _add(ledger, (*LATE[:2], "Assets:Broker 10 VTI {200.00 USD}", "Assets:Bank"))
    assert "before the sale at main.bean:15 " in said[0]
    assert "its gain goes from 1800.00 USD to 800.00 USD" in said[0]
    assert said[1:] == [
        "To keep the gain as it was, edit the file by hand to name the lots they took until now.",
        "In place of main.bean:13, in the split dated 2024-06-01, write:",
        "  Assets:Broker  -10 VTI {200.00 USD, 2024-02-15}",
        "In place of main.bean:16, in the sale dated 2024-11-15, write:",
        "  Assets:Broker  -10 VTI {100.00 USD, 2024-02-15} @ 280.00 USD",
    ]
    _follow(ledger, said, before)


def test_each_sale_whose_gain_changes_is_named_once(tmp_path: Path) -> None:
    """The first sale leaves the next one other lots; a third, which takes the same as before, is not named."""
    content = FIFO + BOUGHT.removeprefix(OPENS) + NEXT + _buy("2024-05-15", "9", "{260.00 USD}")
    content += _sell("2024-10-15", "10") + _sell("2024-11-15", "5") + _sell("2025-02-15", "5")
    ledger = _write(tmp_path, content.replace("{260.00 USD}", "{250.00 USD}"))
    before = _booked(ledger)
    said = _add(ledger, LATE)
    assert said[:4] == [
        f"{ADDS}2 transactions that were in the ledger, which now take other lots under FIFO booking. "
        "The write is made.",
        'The sale at main.bean:18 "Sell 2024-10-15" dated 2024-10-15: its gain goes from 800.00 USD to 1050.00 USD.',
        'The sale at main.bean:22 "Sell 2024-11-15" dated 2024-11-15: its gain goes from 150.00 USD to 400.00 USD.',
        "To keep the gains as they were, edit the file by hand to name the lots they took until now.",
    ]
    _follow(ledger, said, before)


def test_many_sales_are_named_and_edited_twenty_at_a_time(tmp_path: Path) -> None:
    days = [str(date(2024, 3, 1) + timedelta(number)) for number in range(23)]
    lots = "".join(_buy(day, "1", f"{{{200 + at}.00 USD}}") for at, day in enumerate(days))
    ledger = _write(tmp_path, FIFO + lots + "".join(_sell(f"2025-01-{at + 1:02}", "1") for at in range(23)))
    said = _add(ledger, (*LATE[:2], "Assets:Broker 1 VTI {150.00 USD}", "Assets:Bank"))
    assert said[0].endswith(
        "23 transactions that were in the ledger, which now take other lots under FIFO booking. "
        "The write is made. These are the first 20:"
    )
    assert len([line for line in said if "its gain goes" in line]) == 20
    assert "These are the first 20 of 23 to edit." in said[21]
    assert [len(way) for way in _ways(said)] == [20]


TAKEN = FIFO + BOUGHT.removeprefix(OPENS) + NEXT + _sell("2024-11-15", "10")
GONE = "The write no longer leaves it 10 VTI {200.00 USD, 2024-02-15}, so no line there brings that back."


def test_a_sale_whose_lot_the_write_takes_is_given_no_line(tmp_path: Path) -> None:
    ledger = _write(tmp_path, TAKEN)
    sold = "Assets:Broker -4 VTI {200.00 USD} @ 220.00 USD", "Assets:Bank 880.00 USD", "Income:Gains"
    assert _add(ledger, ("2024-05-15", "Sold", *sold)) == [
        "This write takes 4 VTI {200.00 USD, 2024-02-15} out of Assets:Broker before the sale at main.bean:15 "
        '"Sell 2024-11-15" dated 2024-11-15, which now takes other lots under FIFO booking: '
        f"its gain goes from 800.00 USD to 600.00 USD. The write is made. {GONE}"
    ]


def test_a_sale_left_with_no_lot_is_told_once(tmp_path: Path) -> None:
    """The warning that a write takes the lot out from under a sale stands by itself (w1/550)."""
    ledger = _write(tmp_path, SOLD.replace("  Income:Gains\n", "  Income:Gains  -800.00 USD\n"))
    sold = "Assets:Broker -10 VTI {200.00 USD} @ 220.00 USD", "Assets:Bank 2200.00 USD", "Income:Gains"
    row = ("2024-05-15", "Sold", *sold)
    [said] = _add(ledger, row)
    assert said.startswith("This write takes the lot out from under the sale ")
    # It keeps no line from another sale whose gain changes.
    opens = FIFO.replace("Assets:Other", 'Assets:Other "FIFO"')
    beside = (
        SOLD.removeprefix(FIFO)
        .replace("Assets:Broker", "Assets:Other")
        .replace("Income:Gains\n", "Income:Gains  -800.00 USD\n")
    )
    ledger = _write(tmp_path, opens + SOLD.removeprefix(FIFO) + beside)
    both = _append(ledger, LATE, tuple(part.replace("Assets:Broker", "Assets:Other") for part in row))
    assert len(both) == 5 and [line for line in both if "lot out from under" not in line] == MADE


def test_a_line_that_brings_no_gain_back_is_not_given(tmp_path: Path) -> None:
    """Units given away take another lot at the same cost, and could name theirs; the sale has none left to name."""
    opens = FIFO.replace("Assets:Other", 'Assets:Other "FIFO"')
    used = _entry("2024-06-01", "Used", "Assets:Broker  -10 VTI {}", "Expenses:Used")
    other = TAKEN.removeprefix(FIFO).replace("Assets:Broker", "Assets:Other").replace("Buy", "Vest")
    ledger = _write(tmp_path, opens + BOUGHT.removeprefix(OPENS) + used + other)
    sold = "Assets:Other  -4 VTI {200.00 USD} @ 220.00 USD", "Assets:Bank  880.00 USD", "Income:Gains"
    alike = (*LATE[:2], "Assets:Broker  10 VTI {200.00 USD}", "Assets:Bank")
    [said] = _append(ledger, alike, ("2024-05-15", "Sold", *sold))
    assert "its gain goes from 800.00 USD to 600.00 USD" in said and said.endswith(GONE)


def test_a_short_that_is_covered(tmp_path: Path) -> None:
    short = _entry("2024-02-15", "Short", "Assets:Broker  -10 VTI {200.00 USD}", "Assets:Bank  2000.00 USD")
    cover = _entry(
        "2024-11-15", "Cover", "Assets:Broker  10 VTI {} @ 150.00 USD", "Assets:Bank  -1500.00 USD", "Income:Gains"
    )
    ledger = _write(tmp_path, FIFO + short + cover)
    before = _booked(ledger)
    said = _append(ledger, (*LATE[:2], "Assets:Broker  -5 VTI {300.00 USD}", "Assets:Bank"))
    assert "before the transaction at main.bean:12 " in said[0]
    assert "its gain goes from 500.00 USD to 1000.00 USD" in said[0]
    _follow(ledger, said, before)
    # Its short covered already, the cover opens a position, and nothing else tells that.
    ledger.write_text(FIFO + short + cover.replace("Income:Gains", "Income:Gains  -500.00 USD"))
    covered = "Assets:Broker  10 VTI {200.00 USD} @ 180.00 USD", "Assets:Bank  -1800.00 USD", "Income:Gains"
    [said] = _append(ledger, ("2024-05-15", "Covered", *covered))
    assert "which now takes no lot under FIFO booking: its gain goes from 500.00 USD to 0.00 USD" in said
    # The same of one that names its lot, though it books what it did.
    ledger.write_text(FIFO + short + cover.replace("{}", "{200.00 USD, 2024-02-15}"))
    [said] = _append(ledger, ("2024-05-15", "Covered", *covered))
    assert "now takes no lot: its gain goes from 500.00 USD to 0.00 USD" in said


def test_a_missing_purchase_that_comes_late_is_no_change(tmp_path: Path) -> None:
    """The sale booked as a short until now, which had no gain that could change."""
    for sale in (
        _sell("2024-11-15", "10", "{200.00 USD, 2024-02-15}"),
        _sell("2024-11-15", "10", gain="  -800.00 USD"),
    ):
        ledger = _write(tmp_path, FIFO + sale)
        assert _append(ledger, ("2024-02-15", "Bought", "Assets:Broker  10 VTI {200.00 USD}", "Assets:Bank")) == []


ELSEWHERE = FIFO + _buy("2024-01-20", "5", "{150.00 USD}", "Assets:Other") + SOLD.removeprefix(FIFO)
MOVES = ("Buy 2024-01-20", "Assets:Other=Assets:Broker")
RETARGETED = [
    line.replace("This write adds", 'The transaction rewritten at main.bean:9 "Buy 2024-01-20" dated 2024-01-20 adds')
    .replace("main.bean:12", "main.bean:15")
    .replace("main.bean:13", "main.bean:16")
    for line in MADE
]


@pytest.mark.parametrize("rows", [(MOVES,), (MOVES, ("Buy 2024-02-15", "Assets:Bank=Income:Dividends"))])
def test_an_update_tells_it_before_it_writes_and_after(tmp_path: Path, rows: tuple[tuple[str, str], ...]) -> None:
    ledger = _write(tmp_path, ELSEWHERE)
    before = _booked(ledger)
    preview = _update(ledger, *rows, apply=False)
    assert ledger.read_text() == ELSEWHERE
    made = _update(ledger, *rows)
    assert made == RETARGETED
    first = made[0].replace("now takes", "then takes").replace("The write is made", "Nothing is written yet")
    assert preview == [first, *made[1:]]
    _edit(ledger, _ways(made)[0])
    assert _booked(ledger)["Sell 2024-11-15"] == before["Sell 2024-11-15"]


def test_a_preview_whose_edits_add_lines_says_where_its_transaction_is_then(tmp_path: Path) -> None:
    """The old sale took two lots, so it needs a line more, above the purchase that the update finds by its line."""
    lots = BOUGHT.removeprefix(OPENS) + _buy("2024-04-15", "5", "{220.00 USD}")
    late = _buy("2024-01-20", "5", "{150.00 USD}", "Assets:Other")
    ledger = _write(tmp_path, FIFO + lots + _sell("2024-11-15", "15") + late)
    before = _booked(ledger)
    said = _update(ledger, MOVES, apply=False)
    assert said[1:] == [
        "To keep the gain as it was, edit the file by hand to name the lots it took until now. "
        "The transaction at main.bean:19 is then at line 20.",
        "In place of main.bean:16, write:",
        NAMED,
        "  Assets:Broker  -5 VTI {220.00 USD, 2024-04-15} @ 280.00 USD",
    ]
    _edit(ledger, _ways(said)[0])
    command = ("update", "transaction", "--id", "main.bean:20", "--account", MOVES[1], "--apply")
    again = _bea(tmp_path, "--file", str(ledger), *command)
    assert (again.returncode, again.stderr) == (0, "")
    assert _booked(ledger)["Sell 2024-11-15"] == before["Sell 2024-11-15"]


def test_an_update_that_writes_a_part_tells_it_in_its_refusal(tmp_path: Path) -> None:
    ledger = _write(tmp_path, ELSEWHERE)
    asked = [{"id": "main.bean:9", "account": MOVES[1]}, {"id": "main.bean:999", "account": "Assets:Bank"}]
    with pytest.raises(protocol.LedgerError) as refused:
        updating.answer(ledger, "transactions", {"rows": asked}, apply=True)
    assert _bare(ledger, refused.value.ledger_errors) == RETARGETED


def test_an_update_over_two_files_is_judged_as_one(tmp_path: Path) -> None:
    """The one that brings the lot and the one that renames the leg with the gain are in files of their own."""
    parts = {"buys": _buy("2024-01-20", "5", "{150.00 USD}", "Assets:Other"), "sales": _sell("2024-11-15", "10")}
    ledger = _write(tmp_path, FIFO + BOUGHT.removeprefix(OPENS), **parts)
    asked = [
        {"id": "buys.bean:1", "account": MOVES[1]},
        {"id": "sales.bean:1", "account": "Income:Gains=Income:Dividends"},
    ]
    said = _bare(ledger, updating.answer(ledger, "transactions", {"rows": asked}, apply=True)["warnings"])
    assert "before the sale at sales.bean:1 " in said[0] and "from 800.00 USD to 1050.00 USD" in said[0]
    assert said[2:] == ["In place of sales.bean:2, write:", NAMED]


def test_a_batch_whose_second_file_is_refused_after_all(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """The gains were worked out for the batch as a whole, so nothing is known of what the part does."""
    parts = {"buys": _buy("2024-01-20", "5", "{150.00 USD}", "Assets:Other"), "sales": _sell("2024-11-15", "10")}
    ledger = _write(tmp_path, FIFO + BOUGHT.removeprefix(OPENS), **parts)
    planned, validate = updating._validate_plans, checks.validate_candidate

    def validates(candidate: Path, file: Path, **kw: Any) -> list[str]:
        if file.name == "sales.bean" and "also" not in kw:  # as it is written, not as it was planned
            raise protocol.LedgerError("refused after all")
        return validate(candidate, file, **kw)

    monkeypatch.setattr(updating, "_validate_plans", lambda *args, **kw: (planned(*args, **kw)[0], set()))
    monkeypatch.setattr(checks, "validate_candidate", validates)
    asked = [
        {"id": "buys.bean:1", "account": MOVES[1]},
        {"id": "sales.bean:1", "account": "Income:Gains=Income:Dividends"},
    ]
    with pytest.raises(protocol.LedgerError) as refused:
        updating.answer(ledger, "transactions", {"rows": asked}, apply=True)
    assert (refused.value.result or {})["written_rows"] == [0]
    assert not refused.value.ledger_errors


def test_an_amount_whose_account_the_same_batch_renames(tmp_path: Path) -> None:
    gift = _entry("2024-11-15", "Gift", "Assets:Broker  -10 VTI {}", "Expenses:Used")
    ledger = _write(tmp_path, ELSEWHERE[: ELSEWHERE.index("2024-11-15")] + gift)
    said = _update(ledger, MOVES, ("Gift", "Expenses:Used=Expenses:Fees"))
    assert ": it books 1750.00 USD to Expenses:Fees, not 2000.00 USD. The write is made." in said[0]


def test_an_update_that_moves_no_lot_says_nothing_and_loads_no_more(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    cash = ("Sell 2024-11-15", "Assets:Bank=Assets:Other")
    counts: list[int] = []
    asked: list[Any] = []
    for rows in ((cash,), (cash, ("Buy 2024-02-15", "Assets:Bank=Income:Dividends"))):
        ledger = _write(tmp_path, SOLD)
        with monkeypatch.context() as patched:
            patched.setattr(rewrites, "Refigured", lambda *args, **_: asked.append(args))
            loads = _loads(patched)
            assert _update(ledger, *rows) == []
            counts.append(len(loads))
    assert (asked, counts) == ([], [2, 2])  # the ledger as it is, and with the edit


def test_an_update_that_moves_the_lot_away_or_the_sale(tmp_path: Path) -> None:
    ledger = _write(tmp_path, TAKEN)
    [said] = _update(ledger, ("Buy 2024-02-15", "Assets:Broker=Assets:Other"))
    assert "its gain goes from 800.00 USD to 300.00 USD" in said and said.endswith(GONE)
    ledger.write_text(TAKEN + _buy("2024-01-05", "10", "{100.00 USD}", "Assets:Other"))
    [said] = _update(ledger, ("Sell 2024-11-15", "Assets:Broker=Assets:Other"))
    assert said == (
        'With this write, the sale at main.bean:15 "Sell 2024-11-15" dated 2024-11-15 now takes other lots: '
        "its gain goes from 800.00 USD to 1800.00 USD. The write is made. "
        "No line to write there is known to bring that back."
    )


def test_a_sale_that_a_batch_moves_with_its_purchases(tmp_path: Path) -> None:
    """Its account has another method. The lots it took are all there, yet no line is known for a leg that moves."""
    opens = OPENS.replace("Assets:Broker", 'Assets:Broker "LIFO"').replace("Assets:Other", 'Assets:Other "FIFO"')
    ledger = _write(tmp_path, opens + TAKEN.removeprefix(FIFO).replace("Assets:Broker", "Assets:Other"))
    moved = [(title, MOVES[1]) for title in ("Buy 2024-02-15", "Buy 2024-04-15", "Sell 2024-11-15")]
    assert _update(ledger, *moved) == [
        'With this write, the sale at main.bean:15 "Sell 2024-11-15" dated 2024-11-15 now takes other lots: '
        "its gain goes from 800.00 USD to 300.00 USD. The write is made. "
        "No line to write there is known to bring that back."
    ]


def test_an_update_that_takes_the_lot_of_one_sale_to_another(tmp_path: Path) -> None:
    opens = FIFO.replace("Assets:Other", 'Assets:Other "FIFO"')
    other = _buy("2024-02-16", "5", "{210.00 USD}") + _sell("2024-10-15", "5")
    ledger = _write(tmp_path, opens + ELSEWHERE.removeprefix(FIFO) + other.replace("Assets:Broker", "Assets:Other"))
    said = _update(ledger, MOVES)
    assert said[:3] == [
        'The transaction rewritten at main.bean:9 "Buy 2024-01-20" dated 2024-01-20 adds 5 VTI '
        "{150.00 USD, 2024-01-20} to Assets:Broker before 2 transactions that were in the ledger, "
        "which now take other lots. The write is made.",
        'The sale at main.bean:22 "Sell 2024-10-15" dated 2024-10-15: its gain goes from 650.00 USD to 350.00 USD. '
        "The write no longer leaves it 5 VTI {150.00 USD, 2024-01-20}, so no line there brings that back.",
        'The sale at main.bean:15 "Sell 2024-11-15" dated 2024-11-15: its gain goes from 800.00 USD to 1050.00 USD.',
    ]
    assert said[3] == KEEP.replace("the gain", "the other gain")


def test_an_update_that_moves_a_sale_and_shifts_the_next(tmp_path: Path) -> None:
    """The write does not only come before the two: it is the first of them."""
    lot = _buy("2024-01-05", "10", "{100.00 USD}", "Assets:Other")
    ledger = _write(tmp_path, TAKEN + _sell("2024-12-15", "10") + lot)
    before = _booked(ledger)
    said = _update(ledger, ("Sell 2024-11-15", "Assets:Broker=Assets:Other"))
    assert said == [
        "With this write, 2 transactions that were in the ledger now take other lots. The write is made.",
        'The sale at main.bean:15 "Sell 2024-11-15" dated 2024-11-15: '
        "its gain goes from 800.00 USD to 1800.00 USD. No line to write there is known to bring that back.",
        'The sale at main.bean:19 "Sell 2024-12-15" dated 2024-12-15: its gain goes from 300.00 USD to 800.00 USD.',
        "To keep the other gain as it was, edit the file by hand to name the lot it took until now.",
        "In place of main.bean:20, write:",
        "  Assets:Broker  -10 VTI {250.00 USD, 2024-04-15} @ 280.00 USD",
    ]
    _edit(ledger, _ways(said)[0])
    assert _booked(ledger)["Sell 2024-12-15"] == before["Sell 2024-12-15"]


@pytest.mark.parametrize("name", ["old.bean.gpg", "old.bean"])
def test_a_sale_in_another_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, name: str) -> None:
    plain = tmp_path / "plain" / name
    plain.parent.mkdir()
    plain.write_text(_sell("2024-11-15", "10"))
    encrypted = name.endswith(".gpg")
    (tmp_path / name).write_bytes(b"\x85\x01\x0c\x00\xff ciphertext" if encrypted else plain.read_bytes())
    gpg = tmp_path / "bin" / "gpg"
    gpg.parent.mkdir()
    gpg.write_text(
        f'#!/bin/sh\nfor arg; do last=$arg; done\nexec /bin/cat {shlex.quote(str(plain.parent))}/"${{last##*/}}"\n'
    )
    gpg.chmod(0o755)
    monkeypatch.setenv("PATH", f"{gpg.parent}:/usr/bin:/bin")
    ledger = _write(tmp_path, f'include "{name}"\n' + FIFO + BOUGHT.removeprefix(OPENS))
    said = _add(ledger, LATE)
    assert f"before the sale at {name}:1 " in said[0] and "from 800.00 USD to 1050.00 USD" in said[0]
    assert said[2:] == [f"In place of {name}:2, write:", NAMED]


def test_a_ledger_with_an_older_error(tmp_path: Path) -> None:
    """A failing assertion below the sale is not an error of the sale; one of the sale itself leaves nothing to tell."""
    ledger = _write(tmp_path, SOLD + "2024-12-31 balance Assets:Bank 5.00 USD\n")
    assert _add(ledger, LATE, allow_errors=True)[-4:] == MADE
    ledger.write_text(SOLD.replace("  Income:Gains\n", "  Income:Gains  -700.00 USD\n"))
    assert not [line for line in _add(ledger, LATE, allow_errors=True) if "gain goes" in line]


@pytest.mark.parametrize("broken", ["reaches", "Refigured"])
def test_the_write_does_not_depend_on_the_comparison(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, broken: str
) -> None:
    def fails(*_: Any, **__: Any) -> Any:
        raise ValueError("no comparison")

    monkeypatch.setattr(rewrites, broken, fails)
    ledger = _write(tmp_path, SOLD)
    assert _add(ledger, LATE) == []
    assert "Late" in _booked(ledger)


def test_a_sale_that_a_plugin_copies_is_not_judged(tmp_path: Path) -> None:
    """Which of the two is the one that is written is not known."""
    (tmp_path / "w772_copies.py").write_text(
        "from beancount.core.data import Transaction\n"
        '__plugins__ = ["copies"]\n'
        "def copies(entries, options):\n"
        "    empty = lambda entry: entry._replace(postings=[])\n"
        "    sold = [entry for entry in entries if isinstance(entry, Transaction) and 'Sell' in entry.narration]\n"
        "    return sorted([*entries, *map(empty, sold)], key=lambda entry: entry.date), []\n"
    )
    plugin = 'option "insert_pythonpath" "TRUE"\nplugin "w772_copies"\n'
    ledger = _write(tmp_path, plugin + SOLD)
    assert _add(ledger, LATE) == []


def test_the_lines_cost_one_more_load(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    ledger = _write(tmp_path, SOLD)
    loads = _loads(monkeypatch)
    assert _add(ledger, LATE) == MADE
    assert len(loads) == 3  # with the write, before it, and with the line


def test_a_raw_append_compares_once(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    ledger = _write(tmp_path, SOLD)
    loads = _loads(monkeypatch)
    assert _append(ledger, LATE) == MADE
    assert len(loads) == 4  # with the write, before it, with the line, and with the write as it is made


def test_a_line_that_does_not_help_its_sale_is_left_out(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """The first sale cannot name its lot beside the grant, so what is printed is the line of the second, tried alone.

    A round of lines more finds that out too, so there is one here, as where the lines before took them all.
    """
    bought = _buy("2024-02-20", "10", "{200.00 USD, 2024-02-15}") + _sell("2024-05-15", "10")
    ledger = _write(tmp_path, FIFO + bought + _buy("2024-06-01", "5", "{220.00 USD}") + _sell("2024-11-15", "5"))
    before = _booked(ledger)
    monkeypatch.setattr(rewrites, "_ROUNDS", 1)
    load_file, tried = managed_load.load_file, []

    def load(root: Path, *args: Any, **kw: Any) -> Any:
        tried.append(Path(root).read_text())
        return load_file(root, *args, **kw)

    monkeypatch.setattr(managed_load, "load_file", load)
    said = _add(ledger, ("2024-02-15", "Grant", 'Assets:Broker  2 VTI {200.00 USD, "grant"}', "Income:Dividends"))
    assert "before the sale at main.bean:19 " in said[0] and "from 300.00 USD to 340.00 USD" in said[0]
    assert said[2:] == [
        "In place of main.bean:20, write:",
        "  Assets:Broker  -5 VTI {220.00 USD, 2024-06-01} @ 280.00 USD",
    ]
    _edit(ledger, _ways(said)[0])
    assert tried[-1] == ledger.read_text()
    assert _booked(ledger)["Sell 2024-11-15"] == before["Sell 2024-11-15"]


def test_lines_that_would_change_another_gain_are_not_given(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """With the first sale and the third back at their lots, the second takes the late one, until it has a line too."""
    lots = _buy("2024-02-15", "10", "{200.00 USD}") + _buy("2024-03-15", "5", "{220.00 USD}")
    sold = "".join(_sell(f"2024-{month}-15", "5") for month in ("09", "10", "11"))
    ledger = _write(tmp_path, FIFO + lots + sold)
    before = _booked(ledger)
    said = _add(ledger, LATE)
    assert len([line for line in said if line.startswith("In place of ")]) == 3
    _edit(ledger, _ways(said)[0])
    assert before.items() <= _booked(ledger).items()
    ledger.write_text(FIFO + lots + sold)
    monkeypatch.setattr(rewrites, "_ROUNDS", 1)
    said = _add(ledger, LATE)
    assert [line.split(" dated ")[-1] for line in said[1:]] == [
        "2024-09-15: its gain goes from 400.00 USD to 650.00 USD. No line to write there is known to bring that back.",
        "2024-11-15: its gain goes from 300.00 USD to 400.00 USD. No line to write there is known to bring that back.",
    ]


def test_a_line_that_would_break_the_new_entries_is_not_given(tmp_path: Path) -> None:
    """The new sale has what the old one leaves now, and not what it left before."""
    ledger = _write(tmp_path, SOLD)
    sold = "Assets:Broker -5 VTI {200.00 USD} @ 270.00 USD", "Assets:Bank 1350.00 USD", "Income:Gains"
    said = _append(ledger, LATE, ("2024-12-01", "Sold", *sold))
    assert said == [f"{MADE[0]} No line to write there is known to bring that back."]


def test_no_line_is_given_that_could_not_be_tried(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    ledger = _write(tmp_path, SOLD)
    load_file = managed_load.load_file

    def load(root: Path, *args: Any, **kw: Any) -> Any:
        if "-10 VTI {200.00 USD, 2024-02-15}" in Path(root).read_text():
            raise protocol.LedgerError("not this one")
        return load_file(root, *args, **kw)

    monkeypatch.setattr(managed_load, "load_file", load)
    assert _add(ledger, LATE) == [f"{MADE[0]} No line to write there is known to bring that back."]


def _figures(ledger: Path) -> dict[str, dict[Any, Decimal]]:
    """By title, what each transaction makes of its lots by year held, and the amounts it left open, from a load."""
    entries, errors, _ = managed_load.load_file(ledger)
    assert not errors
    held: dict[Any, Decimal] = collections.defaultdict(Decimal)
    found = {}
    for entry in entries:
        figures: dict[Any, Decimal] = collections.defaultdict(Decimal)
        for leg in entry.postings if isinstance(entry, Transaction) else ():
            if leg.cost is None:
                if leg.meta.get("__automatic__"):
                    figures[leg.account] += leg.units.number
                continue
            if leg.price is not None and held[leg.account, leg.cost] * leg.units.number < 0:
                bought = leg.cost.date
                long = (entry.date.year, entry.date.month, entry.date.day) > (bought.year + 1, bought.month, bought.day)
                figures[long] -= leg.units.number * (leg.price.number - leg.cost.number)
            held[leg.account, leg.cost] += leg.units.number
        if figures:
            found[entry.narration] = {name: n for name, number in figures.items() if (n := round(number, 2))}
    return found


@pytest.mark.parametrize("group", range(6))
def test_the_sales_named_in_any_ledger_are_those_whose_figures_differ(tmp_path: Path, group: int) -> None:
    ways = collections.Counter(_judged(tmp_path / str(seed), seed) for seed in range(group * 50, group * 50 + 50))
    assert ways["kept"] and ways["quiet"], ways


def _judged(folder: Path, seed: int) -> str:
    """Compare what is said of late entries with two loads of a generated ledger, and write the lines given."""
    folder.mkdir()
    content, rows = _generated(random.Random(seed))
    ledger = _write(folder, content)
    before = _figures(ledger)
    try:
        said = _bulk(ledger, *rows)
    except protocol.LedgerError:
        return "refused"
    after = _figures(ledger)
    named = {}
    for line in said:
        if found := re.search(r' at main\.bean:\d+ "(Old [^"]+)" dated [\d-]+[,:]', line):
            named[found[1]] = " no line there brings that back." not in line
    assert named.keys() == {title for title in before if after[title] != before[title]}, (seed, said)
    if not named:
        return "quiet"
    if way := _ways(said)[0]:
        _edit(ledger, way)
        after = _figures(ledger)
    assert {title for title in before if after[title] == before[title]} == before.keys() - {
        title for title, back in named.items() if not back
    }, (seed, said)
    return "kept" if any(named.values()) else "taken"
