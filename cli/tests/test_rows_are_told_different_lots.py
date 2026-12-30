"""Each refused row of a file is told the lots that the rows before it leave (w1/775).

A month of sales entered in one file, `-20 MUG {}` and then `-90 MUG {}`, was refused with the oldest lot named for
every row, as if the other rows were not there: following each row as printed took 110 mugs out of a lot of 100. So
these tests follow what is printed, all rows at once, and let Beancount say which lots each row then took.
"""

from __future__ import annotations

import json
import random
import re
from collections import Counter
from pathlib import Path

import pytest
from beancount import loader
from beancount.core.data import Transaction

from bea_engine import managed_load, protocol
from bea_engine.ledger import adding, appending
from tests.test_import_balance_pad_flips_debt_sign import _import
from tests.test_partial_keeps_every_row_that_books import Row, _partial, _row, loads
from tests.test_uncosted_sale_refused import _bea

__all__ = ["loads"]

OPENS = "".join(
    f"2024-01-01 open {account}\n"
    for account in ("Assets:Bank", "Assets:Shop", "Income:Sales", "Income:Gains", "Expenses:COGS", "Expenses:Food")
)
OLD, NEW = "{3.50 GBP, 2024-01-10}", "{3.80 GBP, 2024-02-10}"


def _bought(date: str, units: int, cost: str, goods: str = "MUG", account: str = "Assets:Stock") -> str:
    return f'{date} * "Potter"\n  {account}  {units} {goods} {{{cost} GBP}}\n  Assets:Bank\n\n'


MUGS = _bought("2024-01-10", 100, "3.50") + _bought("2024-02-10", 100, "3.80")
CUPS = _bought("2024-01-15", 10, "2.00", "CUP") + _bought("2024-02-05", 40, "2.20", "CUP")
SHOP = MUGS + "".join(
    _bought(date, units, cost, account="Assets:Shop")
    for date, units, cost in (("2024-01-05", 5, "3.00"), ("2024-01-20", 10, "3.90"))
)
CUP_OLD, CUP_NEW = "{2.00 GBP, 2024-01-15}", "{2.20 GBP, 2024-02-05}"


def _ledger(folder: Path, bought: str = MUGS, method: str = "STRICT") -> Path:
    ledger = folder / "main.bean"
    ledger.write_text(f'option "operating_currency" "GBP"\n2024-01-01 open Assets:Stock "{method}"\n{OPENS}\n{bought}')
    return ledger


def _goods(date: str, units: str, lot: str = "{}", goods: str = "MUG", account: str = "Assets:Stock") -> Row:
    return _row(date, f"{units} {goods}", f"{account} -{units} {goods} {lot}".rstrip(), "Expenses:COGS")


def _shares(date: str, units: int, lot: str = "{}") -> Row:
    legs = f"Assets:Stock -{units} MUG {lot} @ 9.00 GBP", f"Assets:Bank {units * 9}.00 GBP", "Income:Gains"
    return _row(date, f"{units} shares", *legs)


def _moved(date: str, units: int, source: str = "Stock", target: str = "Shop") -> Row:
    return _row(date, f"{units} moved", f"Assets:{source} -{units} MUG", f"Assets:{target} {units} MUG")


def _text(rows: list[Row]) -> str:
    return "\n".join(
        f'{row["date"]} * "{row["narration"]}"\n'
        + "".join(f"  {leg['account']}  {leg.get('amount', '')}\n" for leg in row["postings"])
        for row in rows
    )


LEG = re.compile(r"'(\S+ -?[\d.]+ [A-Z]+ \{[^}]*\}(?: @ \S+ [A-Z]+)?)'")
FORMS = re.compile(r"For a split|For a ticker change|For goods sold|For a sale of shares|For a transfer")


def _legs(detail: str) -> list[str]:
    """The postings that the first form of a row's advice to name lots names them in."""
    forms = (LEG.findall(form.split(". For ")[0].split(". This allows")[0]) for form in FORMS.split(detail)[1:])
    return next(filter(None, forms), [])


def _told(details: list[str]) -> dict[int, list[str]]:
    """The postings that each row is told to write, by its number from 0."""
    rows = [re.match(r"Row (\d+)[:,]", line) for line in details]
    return {int(row[1]) - 1: _legs(line) for row, line in zip(rows, details, strict=True) if row}


def _as_told(row: Row, legs: list[str]) -> Row:
    """A row with the lots it is told to name, in place of the legs that name none."""
    named = [dict(zip(("account", "amount"), leg.split(" ", 1), strict=True)) for leg in legs]
    moved = {(leg["account"], leg["amount"].split()[1]) for leg in named}
    kept = [leg for leg in row["postings"] if (leg["account"], leg.get("amount", " ").split(" ")[1]) not in moved]
    return {**row, "postings": [*named, *kept]}


def _refused(ledger: Path, rows: list[Row]) -> tuple[list[str], list[int]]:
    before = ledger.read_bytes()
    with pytest.raises(protocol.LedgerError) as raised:
        adding.answer(ledger, "transactions", {"rows": rows})
    assert ledger.read_bytes() == before
    return raised.value.details, (raised.value.result or {})["rejected_rows"]


def _took(ledger: Path) -> dict[str, Counter[str]]:
    """The units that each transaction took of each lot, by its title, as Beancount books them."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert errors == []
    took: dict[str, Counter[str]] = {}
    for entry in entries:
        for leg in entry.postings if isinstance(entry, Transaction) else ():
            if leg.cost is not None and leg.units.number < 0:
                label = f', "{leg.cost.label}"' if leg.cost.label else ""
                lot = f"{{{leg.cost.number} {leg.cost.currency}, {leg.cost.date}{label}}}"
                took.setdefault(entry.narration, Counter())[f"{leg.account} {leg.units.currency} {lot}"] -= int(
                    leg.units.number
                )
    return took


def _gives(legs: list[str]) -> Counter[str]:
    """The same for the postings that a row is told to write."""
    given: Counter[str] = Counter()
    for leg in legs:
        account, units, goods, lot = leg.split(" ", 3)
        if int(units) < 0:
            given[f"{account} {goods} {lot.split(' @ ')[0]}"] -= int(units)
    return given


def _follow(ledger: Path, rows: list[Row]) -> list[str]:
    """What is told of the rows; and with every lot named as told, at once, the file is written and each row takes
    those lots."""
    details, _ = _refused(ledger, rows)
    told = _told(details)
    followed = [_as_told(row, told[place]) if place in told else row for place, row in enumerate(rows)]
    assert adding.answer(ledger, "transactions", {"rows": followed})["written"] == len(rows)
    took = _took(ledger)
    for place, legs in told.items():
        assert took[rows[place]["narration"]] == _gives(legs), details[place]
    return details


# --------------------------------------------------------------------------- #
# the file of the note
# --------------------------------------------------------------------------- #

FEBRUARY = [
    _row(
        "2024-02-12",
        "20 mugs",
        "Assets:Stock -20 MUG {}",
        "Expenses:COGS",
        "Assets:Bank 200.00 GBP",
        "Income:Sales -200.00 GBP",
    ),
    _row(
        "2024-02-21",
        "90 mugs",
        "Assets:Stock -90 MUG {}",
        "Expenses:COGS",
        "Assets:Bank 900.00 GBP",
        "Income:Sales -900.00 GBP",
    ),
]


def test_a_month_of_sales_is_written_with_the_lots_as_printed(tmp_path: Path) -> None:
    details = _follow(_ledger(tmp_path), FEBRUARY)

    lots = "100 MUG {3.50 GBP, 2024-01-10}, 100 MUG {3.80 GBP, 2024-02-10}"
    assert details == [
        f'Row {row}: Proposed append (not written): Ambiguous matches for "-{units} MUG {{}}": {lots}; STRICT booking '
        f"matches {{}} only to an account's one lot or its whole holding, and Assets:Stock holds 2 MUG lots. For goods "
        f"sold, written off or given away, the expense is what they cost: 'Assets:Stock -{units} MUG {lot}' and "
        f"'Expenses:COGS' with no amount. For a fee or a purchase paid in MUG, at its value, reduce the lot and price "
        f"it, with a gains leg to balance: 'Assets:Stock -{units} MUG {lot} @ PRICE GBP', 'Expenses:COGS PROCEEDS GBP' "
        f"and an income account such as 'Income:Gains' with no amount.{allows}"
        for row, units, lot, allows in (
            (1, 20, OLD, ""),
            (2, 90, NEW, " This allows for the 20 MUG that row 1 takes first."),
        )
    ]


def test_the_command_names_the_same_lots_in_text_in_json_and_partial(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    before = ledger.read_text()
    (tmp_path / "rows.json").write_text(json.dumps(FEBRUARY))
    command = ("--file", "main.bean", "add", "transactions", "--from", "rows.json")

    text, machine = _bea(tmp_path, *command), _bea(tmp_path, "--json", *command)
    partial = _bea(tmp_path, "--json", *command, "--partial")

    assert (text.returncode, machine.returncode, partial.returncode) == (1, 1, 1)
    assert ledger.read_text() == before
    one, other = (json.loads(run.stderr)["error"] for run in (machine, partial))
    assert one["details"] == other["details"]
    assert _told(one["details"]) == {0: [f"Assets:Stock -20 MUG {OLD}"], 1: [f"Assets:Stock -90 MUG {NEW}"]}
    assert one["result"]["rejected_rows"] == other["result"]["rejected_rows"] == [0, 1]
    said = " ".join(text.stderr.split())
    assert f"'Assets:Stock -90 MUG {NEW}' and" in said and "for the 20 MUG that row 1 takes first." in said

    named = [_as_told(row, [leg]) for row, leg in zip(FEBRUARY, _printed(said), strict=True)]
    (tmp_path / "rows.json").write_text(json.dumps(named))
    assert _bea(tmp_path, *command).returncode == 0
    assert _took(ledger) == {
        "20 mugs": Counter({f"Assets:Stock MUG {OLD}": 20}),
        "90 mugs": Counter({f"Assets:Stock MUG {NEW}": 90}),
    }


def _printed(text: str) -> list[str]:
    """The postings of the form for goods, as a person reads them off the terminal."""
    return re.findall(r"what they cost: '([^']*)' and 'Expenses:COGS'", text)


# --------------------------------------------------------------------------- #
# what the rows before it leave
# --------------------------------------------------------------------------- #

A_MOVE = f"Assets:Stock -20 MUG {OLD}", f"Assets:Shop 20 MUG {OLD}"


@pytest.mark.parametrize(
    ("rows", "told"),
    [
        pytest.param(
            [_goods("2024-02-21", "90"), _goods("2024-02-12", "20")],
            {0: [f"Assets:Stock -90 MUG {NEW}"], 1: [f"Assets:Stock -20 MUG {OLD}"]},
            id="listed-newest-first",
        ),
        pytest.param(
            [_goods("2024-02-21", "90"), _goods("2024-02-21", "20")],
            {0: [f"Assets:Stock -90 MUG {OLD}"], 1: [f"Assets:Stock -20 MUG {NEW}"]},
            id="of-one-day-by-their-place",
        ),
        pytest.param(
            [_goods("2024-02-12", "150"), _goods("2024-02-20", "50")],
            {
                0: [f"Assets:Stock -100 MUG {OLD}", f"Assets:Stock -50 MUG {NEW}"],
                1: [f"Assets:Stock -50 MUG {NEW}"],
            },
            id="split-and-the-rest",
        ),
        pytest.param(
            [
                _goods("2024-02-12", "150"),
                _row("2024-02-15", "Buy", "Assets:Stock 40 MUG {4.00 GBP}", "Assets:Bank"),
                _goods("2024-02-20", "80"),
            ],
            {
                0: [f"Assets:Stock -100 MUG {OLD}", f"Assets:Stock -50 MUG {NEW}"],
                2: [f"Assets:Stock -50 MUG {NEW}", "Assets:Stock -30 MUG {4.00 GBP, 2024-02-15}"],
            },
            id="a-purchase-between",
        ),
        pytest.param(
            [
                _goods("2024-02-12", "20"),
                _goods("2024-02-20", "120"),
                _row("2024-02-20", "Buy", "Assets:Stock 150 MUG {4.00 GBP}", "Assets:Bank"),
            ],
            {
                0: [f"Assets:Stock -20 MUG {OLD}"],
                1: [f"Assets:Stock -80 MUG {OLD}", f"Assets:Stock -40 MUG {NEW}"],
            },
            id="a-purchase-of-its-day-after-it",
        ),
        pytest.param(
            [_goods("2024-02-12", "30"), _goods("2024-02-13", "70"), _goods("2024-02-14", "5")],
            {
                0: [f"Assets:Stock -30 MUG {OLD}"],
                1: [f"Assets:Stock -70 MUG {OLD}"],
                2: [f"Assets:Stock -5 MUG {NEW}"],
            },
            id="three-of-which-two-empty-a-lot",
        ),
        pytest.param(
            [_goods("2024-02-12", "95"), _goods("2024-02-12", "90", OLD)],
            {0: [f"Assets:Stock -95 MUG {NEW}"]},
            id="before-one-of-its-day-that-books",
        ),
        pytest.param(
            [_shares("2024-02-12", 20), _shares("2024-02-20", 90)],
            {0: [f"Assets:Stock -20 MUG {OLD} @ 9.00 GBP"], 1: [f"Assets:Stock -90 MUG {NEW} @ 9.00 GBP"]},
            id="shares",
        ),
        pytest.param(
            [_shares("2024-02-12", 20), _goods("2024-02-20", "90")],
            {0: [f"Assets:Stock -20 MUG {OLD} @ 9.00 GBP"], 1: [f"Assets:Stock -90 MUG {NEW}"]},
            id="shares-and-goods",
        ),
        pytest.param(
            [_goods("2024-02-12", "20", OLD), _goods("2024-02-20", "90"), _goods("2024-02-21", "80")],
            {
                1: [f"Assets:Stock -90 MUG {NEW}"],
                2: [f"Assets:Stock -80 MUG {OLD}"],
            },
            id="after-one-that-books",
        ),
        pytest.param(
            [_moved("2024-02-12", 20), _moved("2024-02-20", 90)],
            {
                0: [*A_MOVE],
                1: [
                    f"Assets:Stock -80 MUG {OLD}",
                    f"Assets:Shop 80 MUG {OLD}",
                    f"Assets:Stock -10 MUG {NEW}",
                    f"Assets:Shop 10 MUG {NEW}",
                ],
            },
            id="transfers",
        ),
        pytest.param(
            [_goods("2024-02-12", "20", ""), _moved("2024-02-20", 90)],
            {
                0: [f"Assets:Stock -20 MUG {OLD}"],
                1: [
                    f"Assets:Stock -80 MUG {OLD}",
                    f"Assets:Shop 80 MUG {OLD}",
                    f"Assets:Stock -10 MUG {NEW}",
                    f"Assets:Shop 10 MUG {NEW}",
                ],
            },
            id="goods-with-no-braces-and-a-transfer",
        ),
    ],
)
def test_a_row_is_given_what_the_rows_before_it_leave(
    tmp_path: Path, rows: list[Row], told: dict[int, list[str]]
) -> None:
    details = _follow(_ledger(tmp_path), rows)
    assert _told(details) == told


@pytest.mark.parametrize("method", ["STRICT", "STRICT_WITH_SIZE", "NONE"])
def test_two_articles_in_one_row_are_counted_apart(tmp_path: Path, method: str) -> None:
    both = _row("2024-02-12", "Both", "Assets:Stock -95 MUG {}", "Assets:Stock -8 CUP {}", "Expenses:COGS")
    rows = [both, _goods("2024-02-13", "7", goods="CUP"), _goods("2024-02-14", "6")]

    details = _follow(_ledger(tmp_path, MUGS + CUPS, method), rows)

    assert _told(details) == {
        0: [f"Assets:Stock -95 MUG {OLD}", f"Assets:Stock -8 CUP {CUP_OLD}"],
        1: [f"Assets:Stock -7 CUP {CUP_NEW}"],
        2: [f"Assets:Stock -6 MUG {NEW}"],
    }
    assert details[1].endswith(" This allows for the 8 CUP that row 1 takes first.")
    assert details[2].endswith(" This allows for the 95 MUG that row 1 takes first.")


@pytest.mark.parametrize(
    ("beside", "left"),
    [
        (f"Assets:Stock -8 CUP {CUP_OLD}", CUP_NEW),
        ("Assets:Stock -8 CUP {2.20 GBP}", CUP_OLD),
    ],
    ids=["the-first-lot", "another-lot"],
)
def test_a_lot_that_a_refused_row_names_itself_is_counted_as_well(tmp_path: Path, beside: str, left: str) -> None:
    """Beancount drops the row's other postings with the one that names no lot, so that the load took none of them."""
    both = _row("2024-02-12", "Both", "Assets:Stock -20 MUG {}", beside, "Expenses:COGS")
    details, rejected = _refused(_ledger(tmp_path, MUGS + CUPS), [both, _goods("2024-02-13", "7", goods="CUP")])
    assert rejected == [0, 1]
    assert _told(details) == {0: [f"Assets:Stock -20 MUG {OLD}"], 1: [f"Assets:Stock -7 CUP {left}"]}
    assert details[1].endswith(" This allows for the 8 CUP that row 1 takes first.") == (left == CUP_NEW)


@pytest.mark.parametrize(
    ("beside", "units", "left"),
    [
        (("Assets:Stock -20 MUG", "Assets:Shop 20 MUG", f"Assets:Shop 8 CUP {CUP_OLD}"), 8, CUP_NEW),
        (("Assets:Stock -20 MUG @ 9.00 GBP", "Assets:Bank 186.00 GBP"), 3, CUP_OLD),
    ],
    ids=["a-transfer", "a-sale"],
)
def test_a_load_without_a_refused_row_counts_what_the_first_load_booked_of_it(
    tmp_path: Path, beside: tuple[str, ...], units: int, left: str
) -> None:
    """The first load refuses the row, and took the cups that it names a lot for. What is told of the sale of cups after
    it comes from the next, which leaves the row out."""
    both = _row("2024-02-12", "Both", f"Assets:Stock -{units} CUP {CUP_OLD}", *beside)
    undated = "Assets:Shop -5 MUG {4.00 GBP, 2024-02-02}", "Assets:Stock 5 MUG {4.00 GBP}"
    rows = [both, _goods("2024-02-14", "7", goods="CUP"), _row("2024-02-14", "Undated", *undated)]
    shop = _bought("2024-02-02", 10, "4.00", "MUG", "Assets:Shop")

    details, result = _partial(_ledger(tmp_path, MUGS + CUPS + shop), rows)

    assert result["rejected_rows"] == [0, 1, 2]
    said = {int(line[4]): line for line in details}
    assert _legs(said[2]) == [f"Assets:Stock -7 CUP {left}"]
    assert said[2].endswith(" This allows for the 8 CUP that row 1 takes first.") == (left == CUP_NEW)


def test_a_transfer_and_a_sale_in_one_row_are_both_counted(tmp_path: Path) -> None:
    both = _row(
        "2024-02-12",
        "Both",
        "Assets:Stock -20 MUG",
        "Assets:Shop 20 MUG",
        "Assets:Stock -9 CUP @ 9.00 GBP",
        "Assets:Bank 81.00 GBP",
    )
    rows = [both, _goods("2024-02-13", "5", goods="CUP"), _goods("2024-02-14", "90")]
    details, _ = _partial(_ledger(tmp_path, MUGS + CUPS), rows)
    said = {int(line[4]): line for line in details}
    assert (_legs(said[2]), _legs(said[3])) == ([f"Assets:Stock -5 CUP {CUP_NEW}"], [f"Assets:Stock -90 MUG {NEW}"])
    assert said[3].endswith(" This allows for the 20 MUG that row 1 takes first.")


def test_a_transfer_that_is_told_no_lot_counts_for_what_the_load_booked(tmp_path: Path) -> None:
    named = f"Assets:Stock -8 CUP {CUP_OLD}", f"Assets:Shop 8 CUP {CUP_OLD}"
    both = _row("2024-02-13", "Both", "Assets:Stock -20 MUG", "Assets:Shop 20 MUG", *named)
    cups = _row("2024-02-14", "Cups", "Assets:Stock -7 CUP", "Assets:Shop 7 CUP")
    details, _ = _refused(_ledger(tmp_path, MUGS + CUPS), [_goods("2024-02-12", "200", ""), both, cups])
    said = {int(line[4]): line for line in details}
    assert " holds no MUG at cost on 2024-02-13 after the 200 MUG that row 1 takes, " in said[2]
    assert _legs(said[3])[::2] == [f"Assets:Stock -2 CUP {CUP_OLD}", f"Assets:Stock -5 CUP {CUP_NEW}"]
    assert "This allows for" not in said[3]


def test_a_load_without_a_row_that_is_told_no_lot_counts_nothing_of_it(tmp_path: Path) -> None:
    """The first load refuses the transfer, and nothing says which mugs it moved: what it took of the cups is unknown
    as well, once it is left out."""
    named = f"Assets:Stock -8 CUP {CUP_OLD}", f"Assets:Shop 8 CUP {CUP_OLD}"
    both = _row("2024-02-13", "Both", "Assets:Stock -20 MUG", "Assets:Shop 20 MUG", *named)
    undated = _row(
        "2024-02-14", "Undated", "Assets:Shop -5 MUG {3.90 GBP, 2024-01-20}", "Assets:Stock 5 MUG {3.90 GBP}"
    )
    rows = [_goods("2024-02-11", "200", ""), both, _goods("2024-02-14", "7", goods="CUP"), undated]
    details, _ = _partial(_ledger(tmp_path, SHOP + CUPS), rows)
    said = {int(line[4]): line for line in details}
    assert _legs(said[2]) == []
    assert _legs(said[3]) == [f"Assets:Stock -7 CUP {CUP_OLD}"]


def test_a_transfer_names_only_the_units_that_its_advice_depends_on(tmp_path: Path) -> None:
    named = f"Assets:Stock -8 CUP {CUP_NEW}", f"Assets:Shop 8 CUP {CUP_NEW}"
    moved = _row("2024-02-13", "Moved", "Assets:Stock -10 MUG", "Assets:Shop 10 MUG", *named)

    def after(units: int) -> str:
        both = _row("2024-02-12", "Both", f"Assets:Stock -{units} MUG {{}}", "Assets:Stock -9 CUP {}", "Expenses:COGS")
        return _refused(_ledger(tmp_path, MUGS + CUPS), [both, moved])[0][0]

    assert after(95).endswith(" Keep the other postings. This allows for the 95 MUG that row 1 takes first.")
    assert " holds no MUG at cost on 2024-02-13 after the 200 MUG that row 1 takes, not the 10 given up: " in after(200)


TWINS = _bought("2024-01-10", 50, "3.50").replace("GBP}", 'GBP, "a"}') + _bought("2024-01-10", 50, "3.50")
SPLIT = _row("2024-02-20", "Split", "Assets:Stock -180 MUG {}", "Assets:Stock 360 MUG {}")
BRACED = _row("2024-02-20", "Moved", "Assets:Stock -20 MUG {}", "Assets:Shop 20 MUG {}")
UNDATED = _row("2024-02-12", "Undated", "Assets:Shop -4 MUG {3.00 GBP, 2024-01-05}", "Assets:Stock 4 MUG {3.00 GBP}")
TWO_LEGS = _row(
    "2024-02-12",
    "Sold",
    "Assets:Stock -20 MUG {} @ 9.00 GBP",
    "Assets:Stock -30 MUG {} @ 9.00 GBP",
    "Assets:Bank 450.00 GBP",
    "Income:Gains",
)
DOLLARS = MUGS + _bought("2024-01-05", 100, "4.00").replace("GBP", "USD")
EXCHANGED = _row("2024-02-20", "New ticker", "Assets:Stock -90 MUG {}", "Assets:Stock 90 PLATE {}")
NAMED = _row("2024-02-20", "Moved", f"Assets:Stock -20 MUG {OLD}", "Assets:Shop 20 MUG")
PRICED = _row("2024-02-12", "Sold", "Assets:Stock -20 MUG @ 9.00 GBP", "Assets:Bank 180.00 GBP")
ALLOWS = " This allows for the {} first."


@pytest.mark.parametrize(
    ("bought", "method", "rows", "legs", "end"),
    [
        pytest.param(
            MUGS,
            "STRICT",
            [_goods("2024-02-12", "20"), SPLIT],
            [
                f"Assets:Stock -80 MUG {OLD}",
                f"Assets:Stock -100 MUG {NEW}",
                "Assets:Stock 160 MUG {1.75 GBP, 2024-01-10}",
                "Assets:Stock 200 MUG {1.90 GBP, 2024-02-10}",
            ],
            ALLOWS.format("20 MUG that row 1 takes"),
            id="a-split",
        ),
        pytest.param(
            MUGS,
            "STRICT",
            [_goods("2024-02-12", "20"), EXCHANGED],
            [
                f"Assets:Stock -80 MUG {OLD}",
                f"Assets:Stock -10 MUG {NEW}",
                f"Assets:Stock 80 PLATE {OLD}",
                f"Assets:Stock 10 PLATE {NEW}",
            ],
            ALLOWS.format("20 MUG that row 1 takes"),
            id="a-ticker-change",
        ),
        pytest.param(
            MUGS,
            "STRICT",
            [_goods("2024-02-12", "5"), EXCHANGED],
            [f"Assets:Stock -90 MUG {OLD}", f"Assets:Stock 90 PLATE {OLD}"],
            " taken here oldest first; name the lots that were exchanged if they are others.",
            id="a-ticker-change-of-the-rest-of-a-lot",
        ),
        pytest.param(
            MUGS,
            "STRICT",
            [TWO_LEGS, _goods("2024-02-20", "60")],
            [f"Assets:Stock -60 MUG {NEW}"],
            ALLOWS.format("50 MUG that row 1 takes"),
            id="after-one-that-sells-twice",
        ),
        pytest.param(
            DOLLARS,
            "STRICT",
            [_shares("2024-02-12", 20), _shares("2024-02-20", 90)],
            [f"Assets:Stock -90 MUG {NEW} @ 9.00 GBP"],
            ALLOWS.format("20 MUG that row 1 takes"),
            id="shares-with-a-lot-in-another-currency",
        ),
        pytest.param(
            MUGS,
            "STRICT",
            [_shares("2024-02-12", 20), _shares("2024-02-20", 80)],
            [f"Assets:Stock -80 MUG {OLD} @ 9.00 GBP"],
            " and 'Income:Gains' with no amount.",
            id="shares-that-are-the-rest-of-a-lot",
        ),
        pytest.param(
            SHOP,
            "STRICT",
            [UNDATED, _moved("2024-02-14", 3, "Shop", "Bank")],
            [
                "Assets:Shop -1 MUG {3.00 GBP, 2024-01-05}",
                "Assets:Bank 1 MUG {3.00 GBP, 2024-01-05}",
                "Assets:Shop -2 MUG {3.90 GBP, 2024-01-20}",
                "Assets:Bank 2 MUG {3.90 GBP, 2024-01-20}",
            ],
            ALLOWS.format("4 MUG that row 1 takes"),
            id="after-one-that-is-told-a-date",
        ),
        pytest.param(
            MUGS,
            "STRICT",
            [_goods("2024-02-12", "20"), EXCHANGED, _goods("2024-02-21", "5")],
            [f"Assets:Stock -5 MUG {NEW}"],
            ALLOWS.format("110 MUG that rows 1 and 2 take"),
            id="a-sale-after-a-ticker-change",
        ),
        pytest.param(
            MUGS,
            "STRICT",
            [_goods("2024-02-12", "20"), _goods("2024-02-13", "90", OLD), _goods("2024-02-14", "95")],
            [f"Assets:Stock -95 MUG {NEW}"],
            " and an income account such as 'Income:Gains' with no amount.",
            id="after-one-that-names-the-lot-of-the-first",
        ),
        pytest.param(
            MUGS,
            "STRICT",
            [
                _goods("2024-02-12", "20"),
                _moved("2024-02-13", 90),
                _row("2024-02-14", "On", "Assets:Shop -90 MUG", "Assets:Bank 90 MUG"),
            ],
            [
                f"Assets:Shop -80 MUG {OLD}",
                f"Assets:Bank 80 MUG {OLD}",
                f"Assets:Shop -10 MUG {NEW}",
                f"Assets:Bank 10 MUG {NEW}",
            ],
            ALLOWS.format("90 MUG that row 2 brings in"),
            id="a-transfer-of-what-a-transfer-brings",
        ),
        pytest.param(
            SHOP,
            "STRICT",
            [
                _goods("2024-02-12", "4", account="Assets:Shop"),
                _goods("2024-02-13", "30", ""),
                _moved("2024-02-14", 8, "Shop", "Stock"),
            ],
            [
                "Assets:Shop -1 MUG {3.00 GBP, 2024-01-05}",
                "Assets:Stock 1 MUG {3.00 GBP, 2024-01-05}",
                "Assets:Shop -7 MUG {3.90 GBP, 2024-01-20}",
                "Assets:Stock 7 MUG {3.90 GBP, 2024-01-20}",
            ],
            ALLOWS.format("4 MUG that row 1 takes"),
            id="a-transfer-refused-only-in-a-later-load",
        ),
        pytest.param(
            MUGS.replace("3.80", "3.50"),
            "STRICT",
            [
                _goods("2024-02-12", "95"),
                _row("2024-02-20", "Moved", "Assets:Stock -20 MUG {3.50 GBP}", "Assets:Shop 20 MUG"),
            ],
            [
                f"Assets:Stock -5 MUG {OLD}",
                f"Assets:Shop 5 MUG {OLD}",
                "Assets:Stock -15 MUG {3.50 GBP, 2024-02-10}",
                "Assets:Shop 15 MUG {3.50 GBP, 2024-02-10}",
            ],
            ALLOWS.format("95 MUG that row 1 takes"),
            id="a-transfer-that-names-the-cost-of-two-lots",
        ),
        pytest.param(
            MUGS,
            "STRICT",
            [_goods("2024-02-12", "20"), _moved("2024-02-13", 80)],
            [f"Assets:Stock -80 MUG {OLD}", f"Assets:Shop 80 MUG {OLD}"],
            " taken here oldest first; name the lots that moved if they are others.",
            id="a-transfer-of-the-rest-of-a-lot",
        ),
        pytest.param(
            MUGS,
            "STRICT",
            [_goods("2024-02-12", "100"), BRACED],
            [f"Assets:Stock -20 MUG {NEW}", f"Assets:Shop 20 MUG {NEW}"],
            ALLOWS.format("100 MUG that row 1 takes"),
            id="a-transfer-with-braces",
        ),
        pytest.param(
            MUGS,
            "STRICT",
            [_goods("2024-02-12", "100"), NAMED],
            [f"Assets:Stock -20 MUG {OLD}", f"Assets:Shop 20 MUG {OLD}"],
            " This does not allow for the 100 MUG that row 1 takes first.",
            id="a-transfer-that-names-a-lot-that-is-gone",
        ),
        pytest.param(
            MUGS,
            "FIFO",
            [_goods("2024-02-12", "20", ""), _goods("2024-02-13", "90"), _moved("2024-02-14", 95)],
            [f"Assets:Stock -90 MUG {NEW}", f"Assets:Shop 90 MUG {NEW}"],
            " holds only 90 MUG at cost, 5 fewer than it gives up here." + ALLOWS.format("20 MUG that row 1 takes"),
            id="a-transfer-where-a-row-that-books-is-given-the-next-lot",
        ),
        pytest.param(
            MUGS,
            "STRICT",
            [_goods("2024-02-12", "20"), _moved("2024-02-13", 80), _goods("2024-02-20", "90")],
            [f"Assets:Stock -90 MUG {NEW}"],
            ALLOWS.format("100 MUG that rows 1 and 2 take"),
            id="a-sale-after-a-sale-and-a-transfer",
        ),
        pytest.param(
            MUGS,
            "STRICT",
            [PRICED, _goods("2024-02-20", "90")],
            [f"Assets:Stock -90 MUG {NEW}"],
            ALLOWS.format("20 MUG that row 1 takes"),
            id="after-one-that-a-price-alone-sells",
        ),
        pytest.param(
            TWINS + _bought("2024-02-10", 100, "3.80"),
            "STRICT",
            [_goods("2024-02-12", "120"), _goods("2024-02-20", "10")],
            [f"Assets:Stock -10 MUG {NEW}"],
            ALLOWS.format("120 MUG that row 1 takes"),
            id="after-one-that-takes-twin-lots-whole",
        ),
        pytest.param(
            TWINS + _bought("2024-02-10", 10, "3.80"),
            "STRICT",
            [_goods("2024-02-12", "70"), _goods("2024-02-20", "35")],
            [f"Assets:Stock -30 MUG {OLD}", f"Assets:Stock -5 MUG {NEW}"],
            ALLOWS.format("70 MUG that row 1 takes"),
            id="after-one-that-takes-one-of-twin-lots-in-part",
        ),
    ],
)
def test_the_last_row_is_told_what_is_left_to_it(
    tmp_path: Path, bought: str, method: str, rows: list[Row], legs: list[str], end: str
) -> None:
    details, _ = _partial(_ledger(tmp_path, bought, method), rows)
    (last,) = (line for line in details if line.startswith(f"Row {len(rows)}"))
    assert _legs(last) == legs
    assert last.endswith(end)


@pytest.mark.parametrize("method", ["STRICT_WITH_SIZE", "NONE"])
def test_other_bookings_that_pick_no_lot_do_the_same(tmp_path: Path, method: str) -> None:
    rows = [_goods("2024-02-12", "20"), _shares("2024-02-20", 90), _goods("2024-02-21", "70")]

    details = _follow(_ledger(tmp_path, method=method), rows)

    assert _told(details) == {
        0: [f"Assets:Stock -20 MUG {OLD}"],
        1: [f"Assets:Stock -90 MUG {NEW} @ 9.00 GBP"],
        2: [f"Assets:Stock -70 MUG {OLD}"],
    }


def test_a_row_that_states_the_expense_is_counted_under_none(tmp_path: Path) -> None:
    """`{}` books there as a short at what the expense says, which is no lot that the row took."""
    rows = [
        _row("2024-02-12", "20 mugs", "Assets:Stock -20 MUG {}", "Expenses:COGS 80.00 GBP"),
        _row("2024-02-20", "90 mugs", "Assets:Stock -90 MUG {}", "Expenses:COGS 300.00 GBP"),
    ]
    details, _ = _refused(_ledger(tmp_path, method="NONE"), rows)
    assert _told(details) == {0: [f"Assets:Stock -20 MUG {OLD}"], 1: [f"Assets:Stock -90 MUG {NEW}"]}
    assert details[1].endswith(" This allows for the 20 MUG that row 1 takes first.")


def test_a_lot_of_the_same_cost_and_day_is_told_by_its_label(tmp_path: Path) -> None:
    twins = "".join(
        f'2024-01-10 * "Potter"\n  Assets:Stock  50 MUG {{3.50 GBP, "{label}"}}\n  Assets:Bank\n\n' for label in "ab"
    )
    details = _follow(_ledger(tmp_path, twins), [_goods("2024-02-12", "30"), _goods("2024-02-13", "40")])
    assert _told(details) == {
        0: ['Assets:Stock -30 MUG {3.50 GBP, 2024-01-10, "a"}'],
        1: ['Assets:Stock -40 MUG {3.50 GBP, 2024-01-10, "b"}'],
    }


def test_an_exchange_that_may_be_a_sale_counts_for_the_lots_of_the_sale(tmp_path: Path) -> None:
    """Both forms name lots, and may name others; the first one printed is that of the sale."""
    later = "{3.50 GBP, 2024-02-10}"
    merged = _row("2024-02-20", "Merged", "Assets:Stock -20 MUG {}", "Assets:Stock 20 PLATE {3.50 GBP}")
    rows = [_goods("2024-02-12", "95"), merged, _goods("2024-02-21", "5")]
    details, _ = _refused(_ledger(tmp_path, MUGS.replace("3.80", "3.50")), rows)
    assert _legs(details[1]) == [f"Assets:Stock -20 MUG {later} @ 3.50 GBP"]
    assert details[1].count("This allows for the 95 MUG that row 1 takes first.") == 1
    assert f"'Assets:Stock -5 MUG {OLD}', 'Assets:Stock -15 MUG {later}'" in details[1]
    assert _legs(details[2]) == [f"Assets:Stock -5 MUG {OLD}"]


def test_two_sales_at_a_price_alone_count_each_other_before_one_with_braces(tmp_path: Path) -> None:
    second = {**PRICED, "date": "2024-02-15", "postings": _shares("2024-02-15", 85, "")["postings"][:2]}
    details, _ = _refused(_ledger(tmp_path), [_goods("2024-02-20", "5"), PRICED, second])
    said = {int(line[4]): line for line in details}
    assert _legs(said[3]) == [f"Assets:Stock -85 MUG {NEW} @ 9.00 GBP"]


def test_a_row_after_one_that_takes_all_is_told_that_none_is_left(tmp_path: Path) -> None:
    """The units that the first row gives up with no cost are not a short of the account, once it names its lots."""
    details, _ = _partial(_ledger(tmp_path), [_goods("2024-02-12", "200", ""), _goods("2024-02-13", "5", "")])
    assert " Assets:Stock holds no MUG at cost on 2024-02-13 after the 200 MUG that row 1 takes, " in details[1]


def test_a_row_after_a_transfer_and_one_that_takes_all_of_it_is_told_that_none_is_left(tmp_path: Path) -> None:
    sold = [
        _goods(date, units, "", account="Assets:Shop") for date, units in (("2024-02-13", "35"), ("2024-02-14", "5"))
    ]
    details, _ = _partial(_ledger(tmp_path, SHOP), [_moved("2024-02-12", 20), *sold])
    assert (
        " Assets:Shop holds no MUG at cost on 2024-02-14 after the 35 MUG that row 2 takes and the 20 MUG that row 1 "
        "brings in, not the 5 given up: name the account that has them, "
    ) in details[2]


def test_a_transfer_after_a_sale_and_a_transfer_counts_both(tmp_path: Path) -> None:
    rows = [_shares("2024-02-12", 1), _moved("2024-02-13", 40), _moved("2024-02-14", 65)]
    details, _ = _refused(_ledger(tmp_path), rows)
    said = {int(line[4]): line for line in details}
    assert _legs(said[3])[::2] == [f"Assets:Stock -59 MUG {OLD}", f"Assets:Stock -6 MUG {NEW}"]
    assert said[3].endswith(" This allows for the 41 MUG that rows 1 and 2 take first.")


def test_a_row_counts_one_that_only_an_earlier_load_refused_for_its_lots(tmp_path: Path) -> None:
    """Three loads: the first refuses the sale, the second the transfer of 5, and the third, without both, the next."""
    sold = _row("2024-03-01", "Sold", "Assets:Stock -30 CUP", "Assets:Bank 270.00 GBP", "Income:Gains")
    moved = [
        _row(f"2024-03-0{day}", f"{units}", f"Assets:Shop -{units} CUP", f"Assets:Stock {units} CUP")
        for day, units in ((3, 5), (9, 60))
    ]
    stock = _bought("2024-02-08", 20, "7.00", "CUP") + _bought("2024-02-22", 10, "3.80", "CUP")
    shop = _bought("2024-02-19", 5, "2.50", "CUP", "Assets:Shop")
    details, _ = _partial(_ledger(tmp_path, stock + shop), [moved[0], sold, moved[1]])
    assert [line[:5] for line in details] == ["Row 2", "Row 1", "Row 3"]
    assert " Assets:Shop holds no CUP at cost on 2024-03-09 after the 5 CUP that row 1 takes, " in details[2]


def test_a_transfer_and_a_sale_count_each_other(tmp_path: Path) -> None:
    """A transfer is told of first, with the sales before it counted, and the sales once it names its lots."""
    ledger = _ledger(tmp_path)
    rows = [_shares("2024-02-12", 20), _moved("2024-02-20", 90), _goods("2024-02-21", "60")]

    details, rejected = _refused(ledger, rows)
    assert rejected == [1]
    told = _told(details)
    assert told[1] == [
        f"Assets:Stock -80 MUG {OLD}",
        f"Assets:Shop 80 MUG {OLD}",
        f"Assets:Stock -10 MUG {NEW}",
        f"Assets:Shop 10 MUG {NEW}",
    ]
    assert details[0].endswith(" This allows for the 20 MUG that row 1 takes first.")

    details = _follow(ledger, [rows[0], _as_told(rows[1], told[1]), rows[2]])
    assert _told(details) == {
        0: [f"Assets:Stock -20 MUG {OLD} @ 9.00 GBP"],
        2: [f"Assets:Stock -60 MUG {NEW}"],
    }


@pytest.mark.parametrize(
    ("units", "legs"),
    [
        (12, [f"Assets:Shop -12 MUG {OLD}"]),
        # More than the shop has without the transfer.
        (
            30,
            [
                "Assets:Shop -5 MUG {3.00 GBP, 2024-01-05}",
                f"Assets:Shop -20 MUG {OLD}",
                "Assets:Shop -5 MUG {3.90 GBP, 2024-01-20}",
            ],
        ),
    ],
)
def test_a_transfer_brings_its_lots_to_a_sale_after_it(tmp_path: Path, units: int, legs: list[str]) -> None:
    """The refused transfer is left out of the loads that judge the sale, which counts it all the same."""
    sold = _goods("2024-02-21", f"{units}", account="Assets:Shop")
    rows = [_moved("2024-02-12", 20), _goods("2024-02-20", "90"), sold]

    told, result = _partial(_ledger(tmp_path, SHOP), rows)

    assert result["rejected_rows"] == [0, 1, 2]
    assert _told(told) == {
        0: [*A_MOVE],
        1: [f"Assets:Stock -90 MUG {NEW}"],
        2: legs,
    }
    assert told[2].endswith(" This allows for the 20 MUG that row 1 brings in first.")


# --------------------------------------------------------------------------- #
# what does not count
# --------------------------------------------------------------------------- #


def _alone(folder: Path, bought: str, row: Row) -> str:
    """What a row is told in a file of its own."""
    (line,), _ = _refused(_ledger(folder, bought), [row])
    return line.removeprefix("Row 1: ")


def test_rows_on_two_accounts_or_of_two_goods_do_not_affect_each_other(tmp_path: Path) -> None:
    shop = MUGS.replace("Assets:Stock", "Assets:Shop")
    cups = MUGS.replace("MUG", "CUP")
    rows = [
        _goods("2024-02-12", "20"),
        _goods("2024-02-20", "90", account="Assets:Shop"),
        _goods("2024-02-21", "95", goods="CUP"),
    ]
    details = _follow(_ledger(tmp_path, MUGS + shop + cups), rows)
    alone = [_alone(tmp_path, MUGS + shop + cups, row) for row in rows]
    assert [line.split(": ", 1)[1] for line in details] == alone


def test_a_row_that_fits_the_lot_it_would_be_given_alone_is_told_nothing_more(tmp_path: Path) -> None:
    rows = [_goods("2024-02-12", "20"), _goods("2024-02-20", "80")]
    details = _follow(_ledger(tmp_path), rows)
    assert [line.split(": ", 1)[1] for line in details] == [_alone(tmp_path, MUGS, row) for row in rows]


UNREAD = _row("2024-02-12", "Unread", "Assets:Stock -20 MUG {}", "Expenses:COGS 1.00")
ONLY = "Row 2 may fail only because of row 1. Correct row 1, and change row 2 only if it still fails then."
WRONG = _row(
    "2024-02-12",
    "Wrong",
    "Assets:Stock -20 CUP {9.99 GBP}",
    f"Assets:Stock -20 MUG {OLD}",
    "Assets:Bank -1.00 GBP",
    "Expenses:COGS",
)


def test_a_row_that_is_refused_for_another_reason_gives_up_nothing(tmp_path: Path) -> None:
    """A row after one that is told no lot is named no lot itself, and text that has no rows is told all lots."""
    late = _goods("2024-02-20", "90")
    for wrong in (UNREAD, _goods("2024-02-12", "20", "{9.99 GBP}")):
        details, result = _partial(_ledger(tmp_path), [wrong, late])
        assert result["rejected_rows"] == [0, 1]
        assert details[-1] == ONLY

    with pytest.raises(protocol.LedgerError) as raised:
        appending.answer(_ledger(tmp_path, MUGS + MUGS.replace("MUG", "CUP")), _text([WRONG, late]))
    assert "No position matches -20 CUP {9.99 GBP}" in raised.value.details[0]
    assert _legs(raised.value.details[-1]) == [f"Assets:Stock -90 MUG {OLD}"]
    assert "This allows for" not in raised.value.details[-1]


def test_a_purchase_beside_a_sale_that_is_refused_is_counted(tmp_path: Path) -> None:
    """Text that has no rows is told of every transaction, so also of one that depends on another."""
    legs = "Assets:Stock -20 MUG {} @ 9.00 GBP", "Assets:Stock 30 CUP {2.10 GBP}", "Assets:Bank 117.00 GBP"
    swap = _row("2024-02-12", "Swap", *legs, "Income:Gains")
    with pytest.raises(protocol.LedgerError) as raised:
        text = _text([swap, _goods("2024-02-13", "70", goods="CUP")])
        appending.answer(_ledger(tmp_path, MUGS + CUPS), text)
    assert _legs(raised.value.details[-1]) == [
        f"Assets:Stock -10 CUP {CUP_OLD}",
        f"Assets:Stock -40 CUP {CUP_NEW}",
        "Assets:Stock -20 CUP {2.10 GBP, 2024-02-12}",
    ]


def test_an_entry_of_the_ledger_is_told_its_lots_without_the_rows(tmp_path: Path) -> None:
    """A row is told how to rewrite an old sale that names no lot, which books whether or not the rows are written."""
    sold = '2024-02-20 * "Sold"\n  Assets:Stock  -90 MUG @ 9.00 GBP\n  Assets:Bank\n'
    rows = [_goods("2024-02-12", "20"), _goods("2024-02-25", "5", "{9.99 GBP}")]
    details, _ = _refused(_ledger(tmp_path, MUGS + sold), rows)
    (said,) = [line for line in details if " Rewrite that leg there, then retry. " in line]
    assert f"'Assets:Stock -90 MUG {OLD} @ 9.00 GBP', 'Assets:Bank 810.00 GBP' and" in said
    assert "This allows for" not in said


@pytest.mark.parametrize("sold", [_goods("2024-02-12", "20"), _shares("2024-02-12", 20)], ids=["goods", "shares"])
def test_a_purchase_after_a_sale_on_its_day_is_no_lot_of_the_sale(tmp_path: Path, sold: Row) -> None:
    bought = _row("2024-02-12", "Bought", "Assets:Stock 40 MUG {4.00 GBP}", "Assets:Bank")
    (said,), _ = _refused(_ledger(tmp_path), [sold, bought])
    assert " and Assets:Stock holds 2 MUG lots. " in said


def test_a_row_that_sells_what_it_buys_gives_up_no_older_lot(tmp_path: Path) -> None:
    """It is told to buy and to sell in two transactions, and no lot that was there before."""
    vest = "Assets:Stock 20 MUG {4.00 GBP}", "Assets:Stock -20 MUG", "Income:Gains -80.00 GBP", "Expenses:COGS"
    details, _ = _refused(_ledger(tmp_path), [_row("2024-02-12", "Vest", *vest), _goods("2024-02-13", "90", "")])
    assert "The 20 MUG given up are the ones this transaction brings in, " in details[0]
    assert f"'Assets:Stock -90 MUG {OLD}'" in details[1]
    assert "This allows for" not in details[1]


def test_a_row_that_books_is_counted_by_what_it_books(tmp_path: Path) -> None:
    """`{}` after a sale that names its lot is told as in a ledger that holds the sale."""
    named, open_ = _goods("2024-02-12", "20", OLD), _goods("2024-02-20", "90")
    (line,), rejected = _refused(_ledger(tmp_path), [named, open_])
    assert rejected == [1]
    ledger = _ledger(tmp_path)
    adding.answer(ledger, "transactions", {"rows": [named]})
    (alone,), _ = _refused(ledger, [open_])
    assert line.split(": ", 1)[1] == alone.split(": ", 1)[1]


@pytest.mark.parametrize("method", ["FIFO", "LIFO", "HIFO"])
def test_an_account_that_picks_its_lots_is_told_no_lot(tmp_path: Path, method: str) -> None:
    rows = [_goods("2024-02-12", "20", ""), _goods("2024-02-20", "90", "")]
    details, rejected = _refused(_ledger(tmp_path, method=method), rows)
    assert rejected == [0, 1]
    assert "'Assets:Stock -20 MUG {}' and 'Expenses:COGS' with no amount" in details[0]
    assert "This allows for" not in details[0]


# --------------------------------------------------------------------------- #
# too few units left
# --------------------------------------------------------------------------- #


def test_a_row_that_the_lots_left_do_not_cover_is_told_how_many_are_left(tmp_path: Path) -> None:
    rows = [
        _goods("2024-02-12", "150"),
        _goods("2024-02-20", "60"),
        _shares("2024-02-21", 55),
        _goods("2024-02-22", "50"),
        _goods("2024-02-23", "1"),
        _moved("2024-02-23", 1),
    ]
    details, result = _partial(_ledger(tmp_path), rows)

    holds = (
        "Assets:Stock holds {} MUG at cost on 2024-02-{} after the {} take{}, not the {} given up: {}, or record the "
    )
    holds += "purchase that is missing first."
    few, name = "correct the units", "name the account that has them"
    said = {int(line[4]): line for line in details}
    assert sorted(result["rejected_rows"]) == [0, 1, 2, 3, 4, 5]
    assert said[2].endswith(f" 2 MUG lots. {holds.format('50', 20, '150 MUG that row 1', 's', 60, few)}")
    assert said[3].endswith(f" 2 MUG lots. {holds.format('50', 21, '150 MUG that row 1', 's', 55, few)}")
    # Neither of them takes any, so the units left are the next one's.
    assert _legs(said[4]) == [f"Assets:Stock -50 MUG {NEW}"]
    assert said[5].endswith(f" 2 MUG lots. {holds.format('no', 23, '200 MUG that rows 1 and 4', '', 1, name)}")
    assert "'Assets:Stock" not in said[2].split(";", 1)[1] + said[3].split(";", 1)[1] + said[5].split(";", 1)[1]


def test_a_transfer_with_its_target_left_blank_names_no_part_of_its_units(tmp_path: Path) -> None:
    """A blank asset reads as the cash of a sale and as the target of a transfer, and neither is covered."""
    into, all_of_it = (_row("2024-02-20", "Sold or moved", f"Assets:Stock -{n} MUG", "Assets:Shop") for n in (60, 250))
    (enough,), _ = _refused(_ledger(tmp_path), [_goods("2024-02-12", "120"), into])
    (short,), _ = _refused(_ledger(tmp_path), [_goods("2024-02-12", "150"), into])

    assert enough.endswith(
        f"'Assets:Stock -60 MUG {NEW} @ PRICE GBP', 'Assets:Shop PROCEEDS GBP' and an income account such as "
        "'Income:Gains' with no amount. This allows for the 120 MUG that row 1 takes first. For a transfer to "
        "Assets:Shop instead, name the lot in both postings: "
        f"'Assets:Stock -60 MUG {NEW}' and 'Assets:Shop 60 MUG {NEW}'."
    )
    # With no row before it, it is told as before.
    (alone,), _ = _refused(_ledger(tmp_path), [all_of_it])
    assert alone.endswith(
        f"instead, name each lot in its own postings: 'Assets:Stock -100 MUG {OLD}', 'Assets:Shop 100 MUG {OLD}', "
        f"'Assets:Stock -100 MUG {NEW}' and 'Assets:Shop 100 MUG {NEW}'."
    )
    assert short.endswith(
        " no gain is booked. Assets:Stock holds 50 MUG at cost on 2024-02-20 after the 150 MUG that row 1 takes, not "
        "the 60 given up: correct the units, or record the purchase that is missing first."
    )


def test_more_than_three_rows_before_it_are_counted(tmp_path: Path) -> None:
    rows = [_goods(f"2024-02-1{day}", f"{20 + day}") for day in range(2, 7)]
    details = _follow(_ledger(tmp_path), rows)
    assert ["This allows for" in line for line in details] == [False, False, False, False, True]
    assert details[4].endswith(" This allows for the 94 MUG that rows 1, 2, 3 and 1 more take first.")


def test_a_price_in_another_currency_counts_as_well(tmp_path: Path) -> None:
    def sold(date: str, units: int) -> Row:
        legs = f"Assets:Stock -{units} MUG {{}} @ 9.00 USD", f"Assets:Bank {units * 9}.00 USD", "Income:Gains"
        return _row(date, f"{units} abroad", *legs)

    details, rejected = _refused(_ledger(tmp_path), [sold("2024-02-12", 20), sold("2024-02-20", 90)])
    assert rejected == [0, 1]
    assert details[0].endswith(f"2 lots match, so name the one sold: 'Assets:Stock -20 MUG {OLD} @ PRICE GBP'.")
    assert details[1].endswith(
        f"2 lots match, so name the one sold: 'Assets:Stock -90 MUG {NEW} @ PRICE GBP'. "
        "This allows for the 20 MUG that row 1 takes first."
    )
    details, _ = _refused(_ledger(tmp_path), [sold("2024-02-12", 150), sold("2024-02-20", 60)])
    assert details[1].endswith(
        " Assets:Stock holds 50 MUG at cost on 2024-02-20 after the 150 MUG that row 1 takes, not the 60 given up: "
        "correct the units, or record the purchase that is missing first."
    )


# --------------------------------------------------------------------------- #
# the other ways in, and what it costs
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize("newest_first", [False, True])
def test_transactions_appended_as_text_are_told_by_their_dates(tmp_path: Path, newest_first: bool) -> None:
    ledger = _ledger(tmp_path)
    rows = [*reversed(FEBRUARY)] if newest_first else FEBRUARY
    with pytest.raises(protocol.LedgerError) as raised:
        appending.answer(ledger, _text(rows))
    sold = [line for line in raised.value.details if "For goods sold" in line]
    assert [_legs(line) for line in sold] == [[f"Assets:Stock -20 MUG {OLD}"], [f"Assets:Stock -90 MUG {NEW}"]]
    assert sold[1].endswith(" This allows for the 20 MUG that the transaction of 2024-02-12 takes first.")
    assert "This allows for" not in sold[0]
    appending.answer(ledger, _text([_as_told(row, _legs(line)) for row, line in zip(FEBRUARY, sold, strict=True)]))
    assert managed_load.load_file(ledger)[1] == []


def test_an_import_tells_its_rows_the_same(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    shown = _import(tmp_path, ledger.read_text(), _text(FEBRUARY), account="Assets:Stock")
    said = " ".join(json.loads(shown.stdout)["data"]["validation_errors"])
    assert f"'Assets:Stock -20 MUG {OLD}' and" in said and f"'Assets:Stock -90 MUG {NEW}' and" in said
    assert f"'Assets:Stock -90 MUG {OLD}'" not in said
    assert "This allows for the 20 MUG that row 1 takes first." in said


def test_an_import_counts_a_row_that_its_later_loads_leave_out(tmp_path: Path) -> None:
    moved = _row("2024-02-12", "Moved", "Assets:Stock -20 MUG", "Assets:Shop 20 MUG")
    undated = "Assets:Shop -5 MUG {3.90 GBP, 2024-01-20}", "Assets:Stock 5 MUG {3.90 GBP}"
    rows = [moved, _goods("2024-02-13", "90"), _row("2024-02-14", "Undated", *undated)]
    shown = _import(tmp_path, _ledger(tmp_path, SHOP).read_text(), _text(rows), account="Assets:Stock")
    said = " ".join(json.loads(shown.stdout)["data"]["validation_errors"])
    assert f"'Assets:Stock -90 MUG {NEW}' and" in said, said


@pytest.mark.parametrize("partial", [False, True], ids=["atomic", "partial"])
def test_the_ledger_is_loaded_no_more_often(tmp_path: Path, loads: list[int], partial: bool) -> None:
    wrong = _goods("2024-02-13", "30", "{9.99 GBP}")
    rows = [_goods("2024-02-12", "20"), wrong, _moved("2024-02-13", 5), _goods("2024-02-14", "90")]
    with pytest.raises(protocol.LedgerError):
        adding.answer(_ledger(tmp_path), "transactions", {"rows": rows, "partial": partial})
    assert len(loads) == 1 + partial


# --------------------------------------------------------------------------- #
# any month
# --------------------------------------------------------------------------- #


def _month(chance: random.Random) -> tuple[str, list[Row]]:
    """A ledger with some lots, and rows that give up no more than there is."""
    bought, has = [], Counter[tuple[str, str]]()
    for number in range(chance.randint(4, 8)):
        account, goods = chance.choice(["Assets:Stock", "Assets:Shop"]), chance.choice(["MUG", "CUP"])
        units = chance.choice([5, 10, 30, 50])
        bought.append(_bought(f"2024-01-{number + 1:02d}", units, f"{number + 2}.50", goods, account))
        has[account, goods] += units
    rows = []
    for number in range(chance.randint(4, 9)):
        date = f"2024-02-{number // 2 + 1:02d}"
        held = [key for key, units in has.items() if units > 1]
        account, goods = chance.choice(held)
        units = chance.randint(1, has[account, goods] // 2)
        way = chance.choice(["goods", "goods", "shares", "shares", "bought"])
        if way == "bought":
            legs = f"{account} {units} {goods} {{{number + 20}.25 GBP}}", "Assets:Bank"
            has[account, goods] += units
        elif way == "shares":
            legs = f"{account} -{units} {goods} {{}} @ 9.00 GBP", f"Assets:Bank {units * 9}.00 GBP", "Income:Gains"
            has[account, goods] -= units
        else:
            legs = f"{account} -{units} {goods} {{}}", "Expenses:COGS"
            has[account, goods] -= units
        rows.append(_row(date, f"{number} {way}", *legs))
    # In any order of the days; those of one day stay as they are.
    days = sorted({row["date"] for row in rows}, key=lambda _: chance.random())
    return "".join(bought), sorted(rows, key=lambda row: days.index(row["date"]))


@pytest.mark.parametrize("method", ["STRICT", "STRICT_WITH_SIZE", "NONE"])
def test_any_month_is_written_with_every_lot_as_printed(tmp_path: Path, method: str) -> None:
    told = 0
    for seed in range(12):
        bought, rows = _month(random.Random(seed))
        ledger = _ledger(tmp_path, bought, method)
        try:
            adding.answer(ledger, "transactions", {"rows": rows})
            continue
        except protocol.LedgerError as refused:
            told += "This allows for" in " ".join(refused.details)
        _follow(ledger, rows)
    assert told > 2
