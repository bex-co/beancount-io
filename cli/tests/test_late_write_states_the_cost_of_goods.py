"""A late write that changes the lots of old goods sold is told to state their cost, never other sales (w1/774).

A carton broken in February and entered in March changed which mugs a sale of March took. The sale had stated its
cost, 35.00, and its takings, 100.00. The refusal said to "state the gain" and gave `Income:Sales -98.50 GBP`, and
followed, that made the turnover of the shop wrong. What the lots change is the cost. Here every line that is given is
written where it says, the same command is run again, and no amount of the old entry may have changed but that one.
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
from beancount import loader
from beancount.core.amount import Amount
from beancount.core.data import Transaction

from bea_engine import managed_load, protocol
from bea_engine.ledger import appending, updating
from tests.test_backdated_lot_names_the_old_sale import (
    AGAIN,
    ROWS,
    Row,
    _add,
    _append,
    _bulk,
    _edit,
    _entry,
    _lines,
    _loads,
    _update,
    _write,
)
from tests.test_import_balance_pad_flips_debt_sign import _import
from tests.test_uncosted_sale_refused import _bea

ACCOUNTS = """Assets:Bank Assets:Stock Assets:Store Assets:WIP Liabilities:Payable Liabilities:VAT Income:Sales
Income:Gains Expenses:COGS Expenses:COGS:Other Expenses:Breakage Expenses:Freight Expenses:Fees Equity:Drawings"""
OPENS = 'option "operating_currency" "GBP"\noption "booking_method" "FIFO"\n' + "".join(
    f"2024-01-01 open {account}\n" for account in ACCOUNTS.split()
)
LOTS = (
    _entry("2024-01-10", "Mugs", "Assets:Stock  100 MUG {3.50 GBP}", "Liabilities:Payable")
    + _entry("2024-01-10", "Plates", "Assets:Stock  100 PLATE {5.00 GBP}", "Liabilities:Payable")
    + _entry("2024-02-10", "Dearer mugs", "Assets:Stock  100 MUG {3.80 GBP}", "Liabilities:Payable")
)
SOLD = ["Assets:Stock  -10 MUG {}", "Expenses:COGS  35.00 GBP", "Assets:Bank  100.00 GBP", "Income:Sales  -100.00 GBP"]
TAKEN: Row = ("2024-02-15", "Carton dropped", "Assets:Stock -95 MUG {}", "Expenses:Breakage")
BROUGHT: Row = ("2024-01-05", "A delivery", "Assets:Stock 7 MUG {3.20 GBP}", "Liabilities:Payable")
CARTON = ("add", "transaction", TAKEN[1], "--date", TAKEN[0], "--posting", TAKEN[2], "--posting", TAKEN[3])


def _old(*legs: str, title: str = "Old", day: str = "2024-03-01") -> str:
    return _entry(day, title, *legs)


def _loaded(ledger: Path) -> dict[str, Any]:
    """Each transaction by its narration, as Beancount loads the ledger by itself, with no error."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert not errors, [error.message for error in errors]
    return {entry.narration: entry for entry in entries if isinstance(entry, Transaction)}


def _amounts(entry: Any) -> list[tuple[str, Any]]:
    """What a transaction books apart from its lots."""
    return sorted((leg.account, leg.units) for leg in entry.postings if leg.cost is None)


def _cost(entry: Any) -> Decimal:
    return -sum(leg.units.number * leg.cost.number for leg in entry.postings if leg.cost is not None)


def _amount(entry: Any, account: str) -> Decimal:
    return sum((units.number for name, units in _amounts(entry) if name == account), Decimal(0))


def _money(number: str) -> Amount:
    return Amount(Decimal(number), "GBP")


def _ways(said: list[str]) -> list[list[tuple[str, int, list[str]]]]:
    """The edits of each way on: the file, the line, and what to write there."""
    ways: list[list[tuple[str, int, list[str]]]] = [[]]
    for line in said:
        if line.startswith("Or state the "):
            ways.append([])
        elif found := re.fullmatch(r"In place of ([\w./]+):(\d+)(?:, in the \w+ dated [\d-]+)?, write:", line):
            ways[-1].append((found[1], int(found[2]), []))
        elif line.startswith("  ") and ways[-1]:
            ways[-1][-1][2].append(line[2:])
    return ways


def _texts(way: list[tuple[str, int, list[str]]]) -> list[str]:
    return [text for _, _, texts in way for text in texts]


def _follow(ledger: Path, ask: Callable[[], list[str]], way: int = 0) -> list[str]:
    """Write the lines of one way on and ask again: only the amounts at those lines may differ, by what is written."""
    before = _loaded(ledger)
    said = ask()
    edits = _ways(said)[way]
    _edit(ledger, edits)
    assert ask() == []
    after = _loaded(ledger)
    stated = (re.search(r"([A-Z][\w:]+)\s+(-?[\d.]+ [A-Z]+)(?!.*\{)", text) for text in _texts(edits))
    given = collections.Counter(f"{found[1]} {found[2]}" for found in stated if found is not None)
    for title, entry in before.items():
        new = collections.Counter(f"{account} {units}" for account, units in _amounts(after[title]))
        assert new - collections.Counter(f"{account} {units}" for account, units in _amounts(entry)) <= given, title
    return said


def test_the_cost_of_the_goods_is_given_and_the_sales_stay(tmp_path: Path) -> None:
    ledger = _write(tmp_path, OPENS + LOTS + _old(*SOLD))
    at = f"{ledger}:26"

    refused = _bea(tmp_path, "--file", str(ledger), *CARTON)
    as_json = _bea(tmp_path, "--json", "--file", str(ledger), *CARTON)

    advice = [
        f"{at}: Transaction does not balance: (-1.50 GBP)",
        f'This write takes 95 MUG {{3.50 GBP, 2024-01-10}} out of Assets:Stock before the sale at {at} "Old" dated '
        "2024-03-01, which under FIFO booking then takes other lots than until now and no longer balances. "
        f"State the cost that FIFO booking now makes, {AGAIN}.",
        f"In place of {ledger}:28, write:",
        "  Expenses:COGS  36.50 GBP",
    ]
    assert refused.returncode == as_json.returncode == 1
    assert json.loads(as_json.stderr)["error"]["details"] == advice
    assert refused.stderr.splitlines()[1:] == [f"  {line}" for line in advice]

    ledger.write_text(ledger.read_text().replace("  Expenses:COGS  35.00 GBP", advice[-1]))
    assert _bea(tmp_path, "--file", str(ledger), *CARTON).returncode == 0
    report = _bea(tmp_path, "--json", "--file", str(ledger), "report", "income-statement", "-t", "2024-03")
    [month] = json.loads(report.stdout)["data"]["periods"]
    assert (month["income"], month["expenses"]) == ({"GBP": "-100.00"}, {"GBP": "36.50"})


@pytest.mark.parametrize("way", [0, 1])
def test_a_late_delivery_has_two_ways_on(tmp_path: Path, way: int) -> None:
    ledger = _write(tmp_path, OPENS + LOTS + _old(*SOLD))
    before = _loaded(ledger)["Old"]
    said = _follow(ledger, lambda: _add(ledger, BROUGHT), way)
    assert said[2].endswith(
        f"Do one of two things, {AGAIN}. So that its cost stays as it is, name the lot it takes today."
    )
    assert said[3:] == [
        "In place of main.bean:27, write:",
        "  Assets:Stock  -10 MUG {3.50 GBP, 2024-01-10}",
        "Or state the cost that FIFO booking now makes.",
        "In place of main.bean:28, write:",
        "  Expenses:COGS  32.90 GBP",
    ]
    assert "at a cost" not in said[2]  # which the second way says
    after = _loaded(ledger)["Old"]
    assert _cost(after) == (Decimal("32.90") if way else Decimal("35.00"))
    assert (after.postings == before.postings) is (way == 0)


SALE = SOLD[2:]


def _with_fees(count: int) -> list[str]:
    """Shares whose sale has `count` small fees, none of which nor any sum of them is their cost."""
    paid = Decimal(100) - count * Decimal("0.10")
    return [SOLD[0], *["Expenses:Fees  0.10 GBP"] * count, f"Assets:Bank  {paid} GBP", "Income:Gains  -65.00 GBP"]


STATED = {  # what the old entry states beside its lots, and what is given for it once the carton has gone
    "a price as well": (["Assets:Stock  -10 MUG {} @ 10.00 GBP", *SOLD[1:]], ["Expenses:COGS  36.50 GBP"]),
    "written off": ([SOLD[0], "Expenses:Breakage  35.00 GBP"], ["Expenses:Breakage  36.50 GBP"]),
    "written off at its cost as a price": (
        ["Assets:Stock  -10 MUG {} @ 3.50 GBP", "Expenses:Breakage  35.00 GBP"],
        ["Expenses:Breakage  36.50 GBP"],
    ),
    "taken by the owner": ([SOLD[0], "Equity:Drawings  35.00 GBP"], ["Equity:Drawings  36.50 GBP"]),
    "one cost for two articles": (
        [SOLD[0], "Assets:Stock  -4 PLATE {}", "Expenses:COGS  55.00 GBP", *SALE],
        ["Expenses:COGS  56.50 GBP"],
    ),
    "a cost for each article": (
        [*SOLD[:2], "Assets:Stock  -4 PLATE {}", "Expenses:COGS:Other  20.00 GBP", *SALE],
        ["Expenses:COGS  36.50 GBP"],
    ),
    "a cost for each article, by the lot": (
        [
            "Assets:Stock  -5 MUG {}",
            "Assets:Stock  -5 MUG {}",
            "Assets:Stock  -4 PLATE {}",
            "Expenses:COGS  35.00 GBP",
            "Expenses:COGS:Other  20.00 GBP",
            *SALE,
        ],
        ["Expenses:COGS  36.50 GBP"],
    ),
    "some sold and some given away": (
        [
            "Assets:Stock  -8 MUG {}",
            "Expenses:COGS  28.00 GBP",
            "Assets:Stock  -2 MUG {}",
            "Expenses:Breakage  7.00 GBP",
            *SALE,
        ],
        ["Expenses:COGS  28.90 GBP", "Expenses:Breakage  7.60 GBP"],
    ),
    "freight and tax beside it": (
        [
            *SOLD[:2],
            "Expenses:Freight  5.00 GBP",
            "Assets:Bank  115.00 GBP",
            "Liabilities:VAT  -20.00 GBP",
            SOLD[3],
        ],
        ["Expenses:COGS  36.50 GBP"],
    ),
    "whole pounds": (
        [SOLD[0], "Expenses:COGS  35 GBP", "Assets:Bank  100 GBP", "Income:Sales  -100 GBP"],
        ["Expenses:COGS  36.50 GBP"],
    ),
    "a line with more to it": (
        [SOLD[0], "! Expenses:COGS   (30 + 5.00) GBP ; ten mugs", *SALE],
        ["! Expenses:COGS   36.50 GBP ; ten mugs"],
    ),
    # By the price, the income is what the shares sold for less their cost, whatever the fee happens to equal.
    "shares with a fee that equals the cost": (
        [
            "Assets:Stock  -10 MUG {} @ 10.00 GBP",
            "Expenses:Fees  35.00 GBP",
            "Assets:Bank  65.00 GBP",
            "Income:Gains  -65.00 GBP",
        ],
        ["Income:Gains  -63.50 GBP"],
    ),
    "shares with a fee and no price": (
        [SOLD[0], "Expenses:Fees  5.00 GBP", "Assets:Bank  95.00 GBP", "Income:Gains  -65.00 GBP"],
        ["Income:Gains  -63.50 GBP"],
    ),
    "shares whose gain has the fee taken off": (
        ["Assets:Stock  -10 MUG {} @ 10.00 GBP", "Assets:Bank  95.00 GBP", "Income:Gains  -60.00 GBP"],
        ["Income:Gains  -58.50 GBP"],
    ),
    "shares paid back in two parts, by their price": (
        [
            "Assets:Stock  -10 MUG {} @ 10.00 GBP",
            "Assets:Bank  35.00 GBP",
            "Assets:Store  65.00 GBP",
            "Income:Gains  -65.00 GBP",
        ],
        ["Income:Gains  -63.50 GBP"],
    ),
    "shares of two kinds paid back in two parts": (
        [
            SOLD[0],
            "Assets:Stock  -4 PLATE {}",
            "Assets:Bank  75.00 GBP",
            "Assets:Store  30.00 GBP",
            "Income:Gains  -50.00 GBP",
        ],
        ["Income:Gains  -48.50 GBP"],
    ),
    "shares sold at a loss, with tax due": (
        [SOLD[0], "Assets:Bank  35.00 GBP", "Liabilities:VAT  -5.00 GBP", "Income:Gains  5.00 GBP"],
        ["Income:Gains  6.50 GBP"],
    ),
    "shares, and as many euros moved as they cost": (
        [SOLD[0], SOLD[2], "Assets:Store  35.00 EUR", "Assets:Bank  -35.00 EUR", "Income:Gains  -65.00 GBP"],
        ["Income:Gains  -63.50 GBP"],
    ),
    "shares with as many fees as are summed": (_with_fees(12), ["Income:Gains  -63.50 GBP"]),
    "shares that came for nothing": (
        ["Assets:Stock  -10 CUP {}", "Assets:Bank  100.00 GBP", "Income:Gains  -100.00 GBP"],
        ["Income:Gains  -80.00 GBP"],
    ),
}
CUPS = _entry("2024-01-10", "Cups", "Assets:Stock  100 CUP {0 GBP}") + _entry(
    "2024-02-10", "More cups", "Assets:Stock  100 CUP {4.00 GBP}", "Liabilities:Payable"
)


@pytest.mark.parametrize("case", STATED)
def test_the_amount_that_the_lots_change_is_the_one_given(tmp_path: Path, case: str) -> None:
    legs, given = STATED[case]
    ledger = _write(tmp_path, OPENS + LOTS + CUPS + _old(*legs))
    row = (*TAKEN[:2], TAKEN[2].replace("MUG", "CUP" if "CUP" in legs[0] else "MUG"), TAKEN[3])
    said = _follow(ledger, lambda: _add(ledger, row))
    assert _texts(_ways(said)[0]) == given
    what = "gain" if "Gains" in given[0] else "costs" if len(given) > 1 else "cost"
    assert f"no longer balances. State the {what} that FIFO booking now makes, {AGAIN}." in said[2]


NOT_TOLD = {  # an old entry whose amounts do not say which of them the lots change
    "a cost over two accounts": [SOLD[0], "Expenses:COGS  20.00 GBP", "Expenses:COGS:Other  15.00 GBP", *SALE],
    "a cost over two accounts, and freight that equals it": [
        SOLD[0],
        "Expenses:COGS  20.00 GBP",
        "Expenses:COGS:Other  15.00 GBP",
        "Expenses:Freight  35.00 GBP",
        "Assets:Bank  65.00 GBP",
        SOLD[3],
    ],
    "two that both equal the cost": [*SOLD[:2], "Expenses:Freight  35.00 GBP", "Assets:Bank  65.00 GBP", SOLD[3]],
    "freight in the cost": [SOLD[0], "Expenses:COGS  40.00 GBP", "Assets:Bank  95.00 GBP", SOLD[3]],
    "less than the cost, at a price": [
        "Assets:Stock  -10 MUG {} @ 10.00 GBP",
        "Expenses:COGS  30.00 GBP",
        "Assets:Bank  105.00 GBP",
        SOLD[3],
    ],
    "freight in the cost, and some of it paid back": [
        SOLD[0],
        "Expenses:COGS  40.00 GBP",
        "Expenses:Freight  -6.00 GBP",
        "Assets:Bank  101.00 GBP",
        SOLD[3],
    ],
    "work in progress": [SOLD[0], "Assets:WIP  35.00 GBP"],
    "work in progress beside a sale": [
        SOLD[0],
        "Assets:WIP  35.00 GBP",
        "Expenses:Freight  2.00 GBP",
        "Assets:Bank  98.00 GBP",
        SOLD[3],
    ],
    "work in progress takes a part": [
        SOLD[0],
        "Assets:WIP  15.00 GBP",
        "Expenses:COGS  20.00 GBP",
        *SALE,
    ],
    "as many sold as given away": [
        "Assets:Stock  -5 MUG {}",
        "Expenses:COGS  17.50 GBP",
        "Assets:Stock  -5 MUG {}",
        "Expenses:Breakage  17.50 GBP",
        *SALE,
    ],
    "a cost in another currency": [SOLD[0], "Expenses:COGS  70.00 EUR @ 0.50 GBP", *SALE],
    "some taken back": [
        SOLD[0],
        "Assets:Stock  1 MUG {3.50 GBP, 2024-01-10}",
        "Expenses:COGS  31.50 GBP",
        "Assets:Bank  90.00 GBP",
        "Income:Sales  -90.00 GBP",
    ],
    "some taken back beside work in progress": [
        SOLD[0],
        "Assets:Stock  1 MUG {3.50 GBP, 2024-01-10}",
        "Assets:WIP  35.00 GBP",
        "Assets:Bank  100.00 GBP",
        "Income:Sales  -103.50 GBP",
    ],
    "made into other goods for a fee of the same": [
        SOLD[0],
        "Assets:Stock  5 CUP {7.00 GBP}",
        "Expenses:Fees  35.00 GBP",
        "Assets:Bank  -35.00 GBP",
    ],
    "shares with more amounts than are tried": _with_fees(13),
}


@pytest.mark.parametrize("case", NOT_TOLD)
def test_where_the_amounts_do_not_tell_what_the_lots_cost_is_said(tmp_path: Path, case: str) -> None:
    content = OPENS + LOTS + _old(*NOT_TOLD[case])
    ledger = _write(tmp_path, content)

    said = _add(ledger, TAKEN)

    noun = "transaction" if " MUG {3.50" in content.split('"Old"')[1] or " CUP " in content else "sale"
    assert said[2:] == [
        f"This write takes 95 MUG {{3.50 GBP, 2024-01-10}} out of Assets:Stock before the {noun} at main.bean:26 "
        '"Old" dated 2024-03-01, which under FIFO booking then takes other lots than until now, at a cost of '
        f"36.50 GBP and not 35.00 GBP, and no longer balances. Leave this change out, or change that {noun} to match."
    ]

    ledger.write_text(content)
    said = _follow(ledger, lambda: _add(ledger, BROUGHT))
    kept = "its cost stays as it is" if case in ("as many sold as given away", "a cost in another currency") else ""
    assert ", at a cost of 32.90 GBP and not 35.00 GBP, and no longer balances. Name the lot" in said[2]
    assert f"today, so that {kept or 'it books as it did'}, {AGAIN}." in said[2]
    assert not any(line.startswith("Or state") for line in said)


def test_as_many_sold_as_given_away_is_no_question_where_both_cost_the_same_now(tmp_path: Path) -> None:
    ledger = _write(tmp_path, OPENS + LOTS + _old(*NOT_TOLD["as many sold as given away"]))
    said = _follow(ledger, lambda: _add(ledger, (*TAKEN[:2], "Assets:Stock -100 MUG {}", TAKEN[3])))
    assert _texts(_ways(said)[0]) == ["Expenses:COGS  19.00 GBP", "Expenses:Breakage  19.00 GBP"]
    assert "State the costs that FIFO booking now makes" in said[2]


LOTS_AND_SUMS = {  # the late write's units, the lots, the old entry, and what these cost now and before
    "the costs of one article fit twice": (
        "95",
        LOTS,
        ["Assets:Stock  -6 MUG {}", "Assets:Stock  -4 MUG {}", "Assets:Stock  -4 PLATE {}"],
        ["COGS  35.00", "COGS:Other  20.00", "Freight  21.00", "Fees  14.00"],
        "56.50 GBP and not 55.00 GBP",
    ),
    "three that cost the same, and now the first is the average": (
        "100",
        LOTS
        + "".join(
            _entry(f"2024-02-0{day}", f"Five {day}", f"Assets:Stock  5 MUG {{{cost} GBP}}", "Liabilities:Payable")
            for day, cost in ((1, "3.60"), (2, "3.50"), (3, "3.70"))
        ),
        ["Assets:Stock  -5 MUG {}"] * 3,
        ["COGS  17.50", "COGS:Other  17.50", "Breakage  17.50"],
        "54.00 GBP and not 52.50 GBP",
    ),
}


def test_costs_are_said_to_the_last_of_their_places(tmp_path: Path) -> None:
    old = _old(SOLD[0], "Assets:WIP  35.000 GBP")
    ledger = _write(tmp_path, OPENS + LOTS.replace("3.80", "3.5002") + old)
    said = _add(ledger, TAKEN)
    assert "at a cost of 35.001 GBP and not 35.000 GBP, and no longer balances. Leave this change out" in said[2]


@pytest.mark.parametrize("case", LOTS_AND_SUMS)
def test_no_cost_is_given_where_which_lots_it_is_of_is_not_known(tmp_path: Path, case: str) -> None:
    units, lots, legs, costs, now = LOTS_AND_SUMS[case]
    stated = [f"Expenses:{cost} GBP" for cost in costs]
    paid = 100 + Decimal(now.split()[-2]) - sum(Decimal(cost.split()[-1]) for cost in costs)
    ledger = _write(tmp_path, OPENS + lots + _old(*legs, *stated, f"Assets:Bank  {paid} GBP", SOLD[3]))
    _loaded(ledger)
    said = _add(ledger, (*TAKEN[:2], f"Assets:Stock -{units} MUG {{}}", TAKEN[3]))
    assert _ways(said) == [[]] and f"other lots than until now, at a cost of {now}, and no longer" in said[2]


@pytest.mark.parametrize(
    "shares",
    [
        ["Assets:Stock  -10 MUG {} @ 10.00 GBP", "Assets:Bank  100.00 GBP", "Equity:Drawings  -65.00 GBP"],
        ["Assets:Stock  -10 MUG {} @ 3.50 GBP", "Assets:Bank  35.00 GBP"],
    ],
)
def test_a_gain_on_an_account_that_is_no_income_gets_no_line(tmp_path: Path, shares: list[str]) -> None:
    ledger = _write(tmp_path, OPENS + LOTS + _old(*shares))
    assert _add(ledger, TAKEN)[2].endswith(
        "other lots than until now and no longer balances. Leave this change out, or change that sale to match."
    )
    said = _follow(ledger, lambda: _add(ledger, BROUGHT))
    assert said[2].endswith(f"Name the lot it takes today, so that its gain stays as it is, {AGAIN}.")


ROUNDED = {  # the costs of the lots, what the old entry states, and what is given for it
    "a third of a penny": (
        ["{{100.00 GBP}}", "{4.00 GBP}"],
        ["Expenses:COGS  33.33 GBP"],
        ["Expenses:COGS  36.67 GBP"],
    ),
    "a tenth typed": (
        ["{{100.00 GBP}}", "{4.00 GBP}"],
        ["Expenses:COGS  33.3 GBP"],
        ["Expenses:COGS  36.7 GBP"],
    ),
    "a pound typed, in the pennies of the ledger": (
        ["{3.00 GBP}", "{{100.00 GBP}}"],
        ["Expenses:COGS  30 GBP"],
        ["Expenses:COGS  31.67 GBP"],
    ),
}


@pytest.mark.parametrize("case", ROUNDED)
def test_a_cost_is_given_to_the_places_that_balance(tmp_path: Path, case: str) -> None:
    lots, legs, given = ROUNDED[case]
    content = OPENS + "".join(
        _entry(f"2024-0{n}-10", f"Lot {n}", f"Assets:Stock  30 MUG {cost}", "Liabilities:Payable")
        for n, cost in enumerate(lots, start=1)
    )
    ledger = _write(tmp_path, content + _old(SOLD[0], *legs, *SALE))
    said = _follow(ledger, lambda: _add(ledger, (*TAKEN[:2], "Assets:Stock -25 MUG {}", TAKEN[3])))
    assert _texts(_ways(said)[0]) == given


def test_two_costs_that_are_off_together_once_rounded_are_given_in_full(tmp_path: Path) -> None:
    lots = _entry("2024-01-10", "Lots", "Assets:Stock  2 MUG {3.00 GBP}", "Assets:Stock  2 PLATE {4.00 GBP}")
    lots += _entry("2024-02-10", "More", "Assets:Stock  9 MUG {3.334 GBP}", "Assets:Stock  9 PLATE {4.004 GBP}")
    lots = re.sub(r"(PLATE .*)", r"\1\n  Liabilities:Payable", lots)
    legs = ["Assets:Stock  -1 MUG {}", "Expenses:COGS  3.00 GBP", "Assets:Stock  -1 PLATE {}"]
    ledger = _write(tmp_path, OPENS + lots + _old(*legs, "Expenses:COGS:Other  4.00 GBP", *SALE))
    row = ("2024-02-15", "Dropped", "Assets:Stock -2 MUG {}", "Assets:Stock -2 PLATE {}", "Expenses:Breakage")
    said = _follow(ledger, lambda: _add(ledger, row))
    assert _texts(_ways(said)[0]) == ["Expenses:COGS  3.334 GBP", "Expenses:COGS:Other  4.004 GBP"]


@pytest.mark.parametrize(
    ("method", "lot", "cost"),
    [
        ("LIFO", "7 MUG {3.90 GBP, 2024-02-12}", "38.70"),
        ("HIFO", "7 MUG {4.00 GBP}", "39.40"),
        ("STRICT_WITH_SIZE", "10 MUG {3.20 GBP, 2024-01-05}", "32.00"),
    ],
)
@pytest.mark.parametrize("way", [0, 1])
def test_every_method_that_picks_the_lots(tmp_path: Path, method: str, lot: str, cost: str, way: int) -> None:
    lots = LOTS.replace("100 MUG", "10 MUG") if method == "STRICT_WITH_SIZE" else LOTS
    lots = lots.replace("10 MUG {3.80", "20 MUG {3.80")
    was = "35.00" if method == "STRICT_WITH_SIZE" else "38.00"
    sold = [SOLD[0], f"Expenses:COGS  {was} GBP", *SALE]
    ledger = _write(tmp_path, OPENS.replace("FIFO", method) + lots + _old(*sold))
    row = ("2024-02-13", "A delivery", f"Assets:Stock {lot}", "Liabilities:Payable")
    said = _follow(ledger, lambda: _add(ledger, row), way)
    assert _texts(_ways(said)[1]) == [f"Expenses:COGS  {cost} GBP"]
    assert f"Or state the cost that {method} booking now makes." in said


GOODS, SHARES, BROKEN = (
    _old(*SOLD, title="Goods"),
    _old("Assets:Stock  -10 MUG {} @ 10.00 GBP", SOLD[2], "Income:Gains  -65.00 GBP", title="Shares", day="2024-03-02"),
    _old("Assets:Stock  -2 MUG {}", "Expenses:Breakage  7.00 GBP", title="Broken", day="2024-03-03"),
)


@pytest.mark.parametrize("way", [0, 1])
def test_each_old_entry_is_given_its_own_kind_of_figure(tmp_path: Path, way: int) -> None:
    ledger = _write(tmp_path, OPENS + LOTS + GOODS + SHARES + BROKEN)
    row = (*BROUGHT[:2], "Assets:Stock 30 MUG {3.20 GBP}", BROUGHT[3])
    said = _follow(ledger, lambda: _add(ledger, row), way)
    advice = next(line for line in said if line.startswith("This write adds"))
    assert advice.endswith("So that they book as they did, name the lots they take today.")
    assert "Or state the costs and gains that FIFO booking now makes." in said
    assert _texts(_ways(said)[1]) == [
        "Expenses:COGS  32.00 GBP",
        "Income:Gains  -68.00 GBP",
        "Expenses:Breakage  6.40 GBP",
    ]


def test_several_costs_stay_as_they_are(tmp_path: Path) -> None:
    ledger = _write(tmp_path, OPENS + LOTS + GOODS + BROKEN)
    row = (*BROUGHT[:2], "Assets:Stock 30 MUG {3.20 GBP}", BROUGHT[3])
    said = _follow(ledger, lambda: _add(ledger, row), 1)
    assert "So that their costs stay as they are, name the lots they take today." in "\n".join(said)
    assert "Or state the costs that FIFO booking now makes." in said


def test_under_strict_booking_the_cost_of_a_sale_stays_as_it_is(tmp_path: Path) -> None:
    lots = LOTS.replace("2024-02-10", "2024-04-10")
    for cost in ("  35.00 GBP", ""):
        content = OPENS.replace("FIFO", "STRICT") + lots + _old(*SOLD).replace("  35.00 GBP", cost)
        ledger = _write(tmp_path, content)
        said = _follow(ledger, lambda ledger=ledger: _add(ledger, BROUGHT))
        assert said[2].endswith(f"Name the lot it takes today, so that its cost stays as it is, {AGAIN}.")


@pytest.mark.parametrize("sales", [20, 23])
def test_many_costs_are_given_twenty_at_a_time(tmp_path: Path, sales: int) -> None:
    days = [str(date(2024, 5, 1) + timedelta(n)) for n in range(sales)]
    legs = ["Assets:Stock  -1 MUG {}", "Expenses:COGS  3.50 GBP", "Assets:Bank  10.00 GBP", "Income:Sales  -10.00 GBP"]
    ledger = _write(tmp_path, OPENS + LOTS + "".join(_old(*legs, title=day, day=day) for day in days))
    row = (*TAKEN[:2], "Assets:Stock -100 MUG {}", TAKEN[3])
    said = _add(ledger, row)
    capped = f"These are the first 20 of {sales}: that command then names the next."
    assert (capped in "\n".join(said)) is (sales > 20)
    assert _texts(_ways(said)[0]) == ["Expenses:COGS  3.80 GBP"] * 20
    _edit(ledger, _ways(said)[0])
    if sales > 20:
        said = _add(ledger, row)
        assert _texts(_ways(said)[0]) == ["Expenses:COGS  3.80 GBP"] * (sales - 20)
        _edit(ledger, _ways(said)[0])
    assert _add(ledger, row) == []


def test_the_gain_of_shares_beside_a_lot_in_another_currency(tmp_path: Path) -> None:
    books = _entry("2024-01-10", "Books", "Assets:Stock  100 BOOK {2.00 EUR}", "Liabilities:Payable")
    legs = ["Assets:Stock  -10 MUG {} @ 10.00 GBP", "Assets:Stock  -5 BOOK {} @ 2.00 EUR", SOLD[2]]
    old = _old(*legs, "Assets:Bank  10.00 EUR", "Income:Gains  -65.00 GBP")
    ledger = _write(tmp_path, OPENS + LOTS + books + old)
    said = _follow(ledger, lambda: _add(ledger, (*TAKEN[:2], "Assets:Stock -95 MUG {GBP}", TAKEN[3])))
    assert _texts(_ways(said)[0]) == ["Income:Gains  -63.50 GBP"] and "State the gain" in said[2]


def test_goods_sold_before_their_delivery_was_entered(tmp_path: Path) -> None:
    # Beancount made up the cost of the lot from the entry's own amounts.
    ledger = _write(tmp_path, OPENS + _old(*SOLD))
    row = ("2024-02-05", "A delivery", "Assets:Stock 100 MUG {3.80 GBP}", "Liabilities:Payable")
    said = _follow(ledger, lambda: _add(ledger, row))
    assert "which had no lot to take until now, and no longer balances with this one. State the cost" in said[2]
    assert _texts(_ways(said)[0]) == ["Expenses:COGS  38.00 GBP"]
    named = _write(tmp_path, (OPENS + _old(*SOLD)).replace('"FIFO"', '"STRICT"'))
    more = ("2024-02-06", "Another", "Assets:Stock 100 MUG {3.90 GBP}", "Liabilities:Payable")
    assert "Name it there, as {3.80 GBP, 2024-02-05}, and the cost, then" in _bulk(named, row, more)[1]


@pytest.mark.parametrize("partial", [False, True])
def test_a_batch_gives_the_cost_once_under_the_first_row(tmp_path: Path, partial: bool) -> None:
    ledger = _write(tmp_path, OPENS + LOTS + GOODS)
    halves = [(day, title, "Assets:Stock -50 MUG {}", TAKEN[3]) for day, title in (("2024-02-14", "A"), TAKEN[:2])]
    rent = ("2024-02-16", "Rent", "Assets:Bank -5.00 GBP", "Expenses:Fees")
    sold = _amounts(_loaded(ledger)["Goods"])
    said = _bulk(ledger, *halves, rent, partial=partial)
    assert said[0].startswith("Added 1 of 3" if partial else "The change would leave")
    assert said[1].startswith("Row 1: ") and "Rows 1 and 2 of this batch take 100 MUG" in said[1]
    assert said[1].endswith(f"State the cost that FIFO booking now makes, {AGAIN}{ROWS}.")
    assert said[2:4] == ["In place of main.bean:28, write:", "  Expenses:COGS  38.00 GBP"]
    assert said[4].endswith("The edits under row 1 are for this row too.") and len(said) == 5
    _edit(ledger, _ways(said)[0])
    assert _bulk(ledger, *halves, *([] if partial else [rent]), partial=partial) == []
    after = _loaded(ledger)
    assert {"A", TAKEN[1], "Rent"} <= after.keys()
    assert set(_amounts(after["Goods"])) - set(sold) == {("Expenses:COGS", _money("38.00"))}


def test_an_import_and_raw_text_give_the_cost(tmp_path: Path) -> None:
    content = OPENS + LOTS + GOODS
    row = (*TAKEN[:3], "Expenses:Breakage  332.50 GBP")
    preview = _import(tmp_path, content, _entry(*row), account="Assets:Stock")
    ledger = tmp_path / "main.bean"
    told = json.loads(preview.stdout)["data"]["validation_errors"]
    assert told[-2:] == [f"In place of {ledger}:28, write:", "  Expenses:COGS  36.50 GBP"]
    flagged = "with --allow-errors, as the ledger does not balance until then."
    assert told[0].endswith(f"State the cost that FIFO booking now makes, {AGAIN} {flagged}")

    again = _import(tmp_path, content, _entry(*row), "--allow-errors", account="Assets:Stock")
    assert json.loads(again.stdout)["data"]["validation_errors"][0].endswith(f"now makes, {AGAIN}.")

    stated = content.replace("Expenses:COGS  35.00", "Expenses:COGS  36.50")
    applied = _import(tmp_path, stated, _entry(*row), "--apply", "--allow-errors", account="Assets:Stock")
    assert applied.exit_code == 0, applied.output
    assert _cost(_loaded(ledger)["Goods"]) == Decimal("36.50")

    ledger = _write(tmp_path, content)
    assert _texts(_ways(_follow(ledger, lambda: _append(ledger, row)))[0]) == ["Expenses:COGS  36.50 GBP"]


def test_an_import_of_the_delivery_of_goods_sold_before_it(tmp_path: Path) -> None:
    """Until the write, Beancount makes up the cost of the lot: with another one stated, the ledger still balances."""
    row = _entry("2024-02-05", "A delivery", "Assets:Stock  100 MUG {3.80 GBP}", "Liabilities:Payable  -380.00 GBP")
    preview = _import(tmp_path, OPENS + GOODS, row, account="Assets:Stock")
    told = json.loads(preview.stdout)["data"]["validation_errors"]
    assert told[0].endswith(f"State the cost that FIFO booking now makes, {AGAIN}.")
    assert told[-1] == "  Expenses:COGS  38.00 GBP"
    stated = (OPENS + GOODS).replace("Expenses:COGS  35.00", "Expenses:COGS  38.00")
    applied = _import(tmp_path, stated, row, "--apply", account="Assets:Stock")
    assert applied.exit_code == 0, applied.output
    assert _cost(_loaded(tmp_path / "main.bean")["Goods"]) == Decimal("38.00")


@pytest.mark.parametrize("gain", [False, True])
def test_an_update_that_brings_a_lot_ahead_of_the_sale(tmp_path: Path, gain: bool) -> None:
    """Once a figure is stated the ledger does not balance until the update is made, which it has to be told."""
    elsewhere = _entry("2024-01-05", "Elsewhere", "Assets:Store  7 MUG {3.20 GBP}", "Liabilities:Payable")
    content = OPENS + LOTS + elsewhere + (SHARES if gain else GOODS)
    ledger = _write(tmp_path, content)
    said = _update(ledger, (26, "Assets:Store=Assets:Stock"))
    what = "gain" if gain else "cost"
    assert f"So that its {what} stays as it is, name the lot it takes today." in said[2]
    assert said[5] == (
        f"Or state the {what} that FIFO booking now makes. The command then needs --allow-errors, as the ledger does "
        "not balance until it runs."
    )
    assert _texts(_ways(said)[1]) == ["Income:Gains  -67.10 GBP" if gain else "Expenses:COGS  32.90 GBP"]
    command = ("update", "transaction", "--id", f"{ledger}:26", "--account", "Assets:Store=Assets:Stock", "--apply")
    for way, flag in ((0, ()), (1, ("--allow-errors",))):
        ledger.write_text(content)
        _edit(ledger, _ways(said)[way])
        assert _bea(tmp_path, "--file", str(ledger), *command, *flag).returncode == 0
        _loaded(ledger)


@pytest.mark.parametrize("lines", [1, 2])
def test_an_update_that_takes_the_lot_of_the_sale(tmp_path: Path, lines: int) -> None:
    # The mugs dropped were booked to the wrong shelf, and the sale takes some of them.
    title = "Dropped" if lines == 1 else "Dropped,\nall"  # which the update writes on one line, so the sale moves
    dropped = _entry("2024-02-15", title, "Assets:Store  -95 MUG {}", "Expenses:Breakage")
    elsewhere = _entry("2024-01-05", "Elsewhere", "Assets:Store  95 MUG {3.50 GBP, 2024-01-10}", "Liabilities:Payable")
    ledger = _write(tmp_path, OPENS + LOTS + dropped + elsewhere + GOODS)
    asked = {"id": f"{ledger}:26", "account": "Assets:Store=Assets:Stock", "narration": "Dropped, all of them"}

    def update(**kw: Any) -> list[str]:
        return _lines(ledger, lambda: updating.answer(ledger, "transaction", asked, apply=True, **kw))

    said = update()
    assert said[2].endswith(
        "State the cost that FIFO booking now makes, then run the same command again with --allow-errors, as the "
        "ledger does not balance until then."
    )
    assert _ways(said)[0][0][1] == 33 + lines
    _edit(ledger, _ways(said)[0])
    assert update(allow_errors=True) == []
    assert _cost(_loaded(ledger)["Goods"]) == _amount(_loaded(ledger)["Goods"], "Expenses:COGS") == Decimal("36.50")


@pytest.mark.parametrize("name", ["old.bean.gpg", "old.bean"])
def test_the_old_sale_in_another_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, name: str) -> None:
    plain = tmp_path / "plain" / name
    plain.parent.mkdir()
    plain.write_text(GOODS)
    encrypted = name.endswith(".gpg")
    (tmp_path / name).write_bytes(b"\x85\x01\x0c\x00\xff ciphertext" if encrypted else plain.read_bytes())
    gpg = tmp_path / "bin" / "gpg"
    gpg.parent.mkdir()
    gpg.write_text(
        f'#!/bin/sh\nfor arg; do last=$arg; done\nexec /bin/cat {shlex.quote(str(plain.parent))}/"${{last##*/}}"\n'
    )
    gpg.chmod(0o755)
    monkeypatch.setenv("PATH", f"{gpg.parent}:/usr/bin:/bin")
    ledger = _write(tmp_path, OPENS + f'include "{name}"\n' + LOTS)
    assert _add(ledger, TAKEN)[3:] == [f"In place of {name}:3, write:", "  Expenses:COGS  36.50 GBP"]


def test_a_ledger_whose_roots_have_other_names(tmp_path: Path) -> None:
    content = OPENS + LOTS + GOODS
    for old, new in (("Income", "Revenue"), ("Expenses", "Costs"), ("Assets", "Things")):
        content = f'option "name_{old.lower()}" "{new}"\n' + content.replace(f"{old}:", f"{new}:")
    row = (*TAKEN[:2], "Things:Stock -95 MUG {}", "Costs:Breakage")
    assert _add(_write(tmp_path, content), row)[-1] == "  Costs:COGS  36.50 GBP"


@pytest.mark.parametrize(("held", "first_in_file"), [(4, True), (6, True), (4, False)])
def test_the_figure_of_one_is_written_before_the_lines_that_move_it(
    tmp_path: Path, held: int, first_in_file: bool
) -> None:
    # The first sale can name its two lots, which adds a line above the second one, whose own lot the write took.
    lots = _entry("2024-01-10", "Lots", f"Assets:Stock  {held} MUG {{3.50 GBP}}", "Liabilities:Payable")
    lots += _entry("2024-01-11", "Lots 2", "Assets:Stock  9 MUG {3.80 GBP}", "Liabilities:Payable")
    lots += _entry("2024-01-12", "Lots 3", "Assets:Stock  50 MUG {4.00 GBP}", "Liabilities:Payable")
    cost = "21.60" if held == 4 else "21.00"
    first = _old("Assets:Stock  -6 MUG {}", f"Expenses:COGS  {cost} GBP", *SALE, title="First", day="2024-03-01")
    second = _old("Assets:Stock  -7 MUG {}", "Expenses:COGS  26.60 GBP", *SALE, title="Second", day="2024-03-02")
    ledger = _write(tmp_path, OPENS + lots + (first + second if first_in_file else second + first))
    rows = [
        ("2024-01-05", "Early", "Assets:Stock 3 MUG {3.20 GBP}", "Liabilities:Payable"),
        ("2024-02-01", "Broken", "Assets:Stock -3 MUG {3.80 GBP, 2024-01-11}", "Expenses:Breakage"),
    ]
    said = _bulk(ledger, *rows)
    stated = next(n for n, line in enumerate(said) if "State the cost" in line)
    order = " Make this edit before those that name lots, so that the line numbers stay right."
    moves = held == 4 and first_in_file
    assert said[stated].endswith(f"now makes, {AGAIN}{ROWS}.{order if moves else ''}")
    edits = [_ways(said[stated : stated + 3])[0], _ways(said[:stated] + said[stated + 3 :])[0]]
    for edit in edits if first_in_file else reversed(edits):
        _edit(ledger, edit)
    assert _bulk(ledger, *rows) == []
    after = _loaded(ledger)
    for title in ("First", "Second"):
        assert abs(_cost(after[title]) - _amount(after[title], "Expenses:COGS")) < Decimal("0.01")


def test_no_cost_is_given_that_could_not_be_tried(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    ledger = _write(tmp_path, OPENS + LOTS + GOODS)
    load_file = managed_load.load_file

    def load(root: Path, *args: Any, **kw: Any) -> Any:
        if "36.50 GBP" in Path(root).read_text():
            raise protocol.LedgerError("not this one")
        return load_file(root, *args, **kw)

    monkeypatch.setattr(managed_load, "load_file", load)
    said = _add(ledger, TAKEN)
    assert len(said) == 3 and "at a cost of 36.50 GBP and not 35.00 GBP, and no longer balances. Leave" in said[2]


def test_a_cost_is_not_given_where_it_changes_another_amount(tmp_path: Path) -> None:
    # A plugin that sets a tenth of the cost aside: with the new cost, that is another amount too.
    (tmp_path / "tenth_of_cost_774.py").write_text(
        "from beancount.core.amount import Amount\nfrom beancount.core.data import Transaction\n"
        "__plugins__ = ['tenth']\n\ndef tenth(entries, options):\n    out = []\n    for entry in entries:\n"
        "        for leg in list(entry.postings) if isinstance(entry, Transaction) else ():\n"
        "            if leg.account == 'Expenses:COGS':\n"
        "                part, meta = Amount(leg.units.number / 10, 'GBP'), {'filename': 'tenth', 'lineno': 0}\n"
        "                entry.postings.append(leg._replace(account='Expenses:Fees', units=part, meta=meta))\n"
        "                entry.postings.append(leg._replace(account='Expenses:Freight', units=-part, meta=meta))\n"
        "        out.append(entry)\n    return out, []\n"
    )
    content = 'option "insert_pythonpath" "True"\nplugin "tenth_of_cost_774"\n' + OPENS + LOTS + GOODS
    said = _add(_write(tmp_path, content), TAKEN)
    assert _ways(said) == [[]] and "Leave this change out" in said[2]


DEAR = """
from collections import namedtuple

__plugins__ = ["dear"]
Dear = namedtuple("Dear", "source message entry")


def dear(entries, options):
    costs = [(entry, leg) for entry in entries for leg in getattr(entry, "postings", ())]
    dear = [entry for entry, leg in costs if leg.account == "Expenses:COGS" and leg.units.number > 36]
    return entries, [Dear(entry.meta, "too dear", entry) for entry in dear]
"""


def test_a_cost_is_not_given_where_the_entry_has_an_error_with_it(tmp_path: Path) -> None:
    (tmp_path / "dear_goods_774.py").write_text(DEAR)
    content = 'option "insert_pythonpath" "True"\nplugin "dear_goods_774"\n' + OPENS + LOTS + GOODS
    said = _add(_write(tmp_path, content), TAKEN)
    assert _ways(said) == [[]] and "Leave this change out" in said[2]


def test_a_cost_that_a_plugin_states_has_no_line_to_write(tmp_path: Path) -> None:
    (tmp_path / "own_goods_774.py").write_text(
        "__plugins__ = ['own']\n\ndef own(entries, options):\n    for entry in entries:\n"
        "        for n, leg in enumerate(getattr(entry, 'postings', ())):\n"
        "            if leg.account == 'Expenses:COGS':\n"
        "                entry.postings[n] = leg._replace(meta={'filename': 'own', 'lineno': 0})\n"
        "    return entries, []\n"
    )
    content = 'option "insert_pythonpath" "True"\nplugin "own_goods_774"\n' + OPENS + LOTS + GOODS
    said = _add(_write(tmp_path, content), TAKEN)
    assert _ways(said) == [[]] and "at a cost of 36.50 GBP and not 35.00 GBP" in said[2]


def test_the_trial_costs_one_load_more(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    ledger = _write(tmp_path, OPENS + LOTS + GOODS)
    loads = _loads(monkeypatch)
    assert _ways(_add(ledger, TAKEN))[0]
    assert len(loads) == 3  # with the write, before it, and with the cost
    loads.clear()
    assert len(_ways(_add(ledger, BROUGHT))) == 2
    assert len(loads) == 4  # and one with the lot named


def _warned(folder: Path, legs: list[str], row: Row) -> tuple[Path, list[str]]:
    ledger = _write(folder, OPENS + LOTS + _old(*legs))
    day, title, *own = row
    command = ("add", "transaction", title, "--date", day, *(part for leg in own for part in ("--posting", leg)))
    added = _bea(folder, "--json", "--file", str(ledger), *command)
    assert added.returncode == 0, added.stderr
    return ledger, [
        str(line).replace(f"{ledger}", "main.bean") for line in json.loads(added.stdout)["data"]["warnings"]
    ]


BLANK = {  # the leg left blank, and what is said of it
    "the sales": ("Income:Sales  -100.00 GBP", "it books -98.50 GBP to Income:Sales, not -100.00 GBP"),
    "the bank": ("Assets:Bank  100.00 GBP", "it books 101.50 GBP to Assets:Bank, not 100.00 GBP"),
}


@pytest.mark.parametrize("case", BLANK)
@pytest.mark.parametrize("price", ["", " @ 10.00 GBP"])
def test_a_warning_gives_the_cost_that_brings_a_blank_amount_back(tmp_path: Path, case: str, price: str) -> None:
    blank, books = BLANK[case]
    legs = [SOLD[0] + price, *(leg.split("  ")[0] if leg == blank else leg for leg in SOLD[1:])]
    ledger, said = _warned(tmp_path, legs, TAKEN)
    gain = "its gain goes from 65.00 GBP to 63.50 GBP and " if price else ""
    assert said[0].endswith(f"now takes other lots under FIFO booking: {gain}{books}. The write is made.")
    assert said[1:] == [
        "To keep the amount as it was, state the cost that FIFO booking now makes.",
        "In place of main.bean:28, write:",
        "  Expenses:COGS  36.50 GBP",
    ]
    ledger.write_text(ledger.read_text().replace("  Expenses:COGS  35.00 GBP", said[-1]))
    assert _amounts(_loaded(ledger)["Old"]) == [
        ("Assets:Bank", _money("100.00")),
        ("Expenses:COGS", _money("36.50")),
        ("Income:Sales", _money("-100.00")),
    ]


def test_a_warning_names_the_lot_where_that_brings_the_amount_back(tmp_path: Path) -> None:
    _, said = _warned(tmp_path, [*SOLD[:3], "Income:Sales"], BROUGHT)
    assert "it books -102.10 GBP to Income:Sales, not -100.00 GBP" in said[0]
    assert said[1:] == [
        "To keep the amount as it was, edit the file by hand to name the lot it took until now.",
        "In place of main.bean:27, write:",
        "  Assets:Stock  -10 MUG {3.50 GBP, 2024-01-10}",
    ]


def test_a_warning_and_a_refusal_say_the_same_of_a_blank_cost(tmp_path: Path) -> None:
    _, said = _warned(tmp_path, [SOLD[0], "Expenses:COGS", *SALE], TAKEN)
    assert len(said) == 1 and "it books 36.50 GBP to Expenses:COGS, not 35.00 GBP" in said[0]
    assert said[0].endswith(
        "The write no longer leaves it 10 MUG {3.50 GBP, 2024-01-10}, so no line there brings that back."
    )


def test_a_warning_of_a_cost_over_two_accounts_says_what_the_lots_cost(tmp_path: Path) -> None:
    legs = [*NOT_TOLD["a cost over two accounts"][:4], "Income:Sales"]
    _, said = _warned(tmp_path, legs, TAKEN)
    assert len(said) == 1 and said[0].endswith(
        "it books -98.50 GBP to Income:Sales, not -100.00 GBP. The write is made. The write no longer leaves it "
        "10 MUG {3.50 GBP, 2024-01-10}, and those it takes cost 36.50 GBP, not 35.00 GBP."
    )


def test_a_warning_of_two_sales_gives_each_what_brings_it_back(tmp_path: Path) -> None:
    legs = [*SOLD[:3], "Income:Sales"]
    ledger = _write(tmp_path, OPENS + LOTS + _old(*legs, title="One") + _old(*legs, title="Two", day="2024-03-02"))
    added = _bea(tmp_path, "--file", str(ledger), *CARTON)
    assert added.returncode == 0
    said = [line.strip() for line in added.stderr.splitlines()]
    assert any(
        line.endswith("To keep the amounts as they were, state the costs that FIFO booking now makes.") for line in said
    )
    assert "no longer leaves" not in added.stderr
    costs = [line for line in said if line.startswith("Expenses:COGS")]
    assert costs == ["Expenses:COGS  36.50 GBP", "Expenses:COGS  38.00 GBP"]


def _generated(pick: random.Random) -> tuple[str, dict[str, set[str]], list[Row]]:
    """A shop's or an investor's ledger, the accounts whose amount depends on its lots, and what was forgotten."""
    method = pick.choice(["FIFO", "FIFO", "LIFO", "HIFO", "STRICT_WITH_SIZE"])
    content, own, day = OPENS.replace("FIFO", method), dict[str, set[str]](), date(2024, 1, 10)
    arts = ["MUG", "PLATE"][: pick.randint(1, 2)]

    def bought() -> list[str]:
        cost = Decimal(pick.randint(2000, 9000)) / pick.choice([1000, 100, 100])
        return [f"Assets:Stock  {pick.randint(3, 20)} {pick.choice(arts)} {{{cost} GBP}}", "Liabilities:Payable"]

    def gone(units: int, art: str, title: str) -> tuple[list[str], set[str]] | None:
        plain = [f"Assets:Stock  -{units} {art} {{}}"]
        if pick.random() < 0.3:
            plain.append(f"Assets:Stock  -{pick.randint(1, 5)} {pick.choice(arts)} {{}}")
        entries, errors, _ = loader.load_string(content + _entry(str(day), title, *plain, "Equity:Drawings"))
        if errors or any(leg.units.number > 0 for leg in entries[-1].postings if leg.cost is not None):
            return None
        booked = next(entry for entry in entries if getattr(entry, "narration", "") == title)
        cost, price = _cost(booked).quantize(Decimal("0.01")), Decimal(pick.randint(50, 90))
        paid = sum(-int(leg.split()[1]) for leg in plain) * price
        sale, typed = [f"Assets:Bank  {paid}.00 GBP", f"Income:Sales  -{paid}.00 GBP"], f"Expenses:COGS  {cost} GBP"
        post = ["Expenses:Freight  4.00 GBP", f"Assets:Bank  {paid - 4}.00 GBP", sale[1]]
        shares = [f"{leg} @ {price}.00 GBP" for leg in plain]
        gain = ["Expenses:Fees  1.00 GBP", f"Assets:Bank  {paid - 1}.00 GBP", f"Income:Gains  {cost - paid} GBP"]
        return pick.choice(
            [
                ([*plain, typed, *sale], {"Expenses:COGS"}),
                ([*plain, "Expenses:COGS", *sale], {"Expenses:COGS"}),
                ([*plain, typed, *post], {"Expenses:COGS"}),
                ([*plain, f"Expenses:Breakage  {cost} GBP"], {"Expenses:Breakage"}),
                ([*shares, *gain], {"Income:Gains"}),
            ]
        )

    for number in range(pick.randint(4, 10)):
        day += timedelta(pick.choice([0, 1, 20]))
        title = f"Old {number}"
        made = (
            gone(pick.randint(1, 9), pick.choice(arts), title) if number and pick.random() < 0.6 else (bought(), set())
        )
        text = _entry(str(day), title, *made[0]) if made is not None else ""
        entries, errors, _ = loader.load_string(content + text)
        held: dict[Any, Decimal] = collections.defaultdict(Decimal)
        for entry in entries:
            for leg in entry.postings if isinstance(entry, Transaction) else ():
                if leg.cost is not None:
                    held[leg.account, leg.units.currency, leg.cost] += leg.units.number
        if made is not None and not errors and min(held.values(), default=Decimal(0)) >= 0:
            content, own[title] = content + text, made[1]
    rows = []
    for number in range(pick.choice([1, 1, 2, 3])):
        when = str(date(2024, 1, 8) + timedelta(pick.randint(0, max(1, (day - date(2024, 1, 8)).days))))
        off = [f"Assets:Stock -{pick.randint(1, 9)} {pick.choice(arts)} {{}}", "Expenses:Breakage"]
        rows.append((when, f"Late {number}", *(off if pick.random() < 0.4 else bought())))
    return content, own, rows


@pytest.mark.parametrize("group", range(8))
def test_no_line_that_is_given_changes_what_the_lots_do_not(tmp_path: Path, group: int) -> None:
    ended: collections.Counter[str] = collections.Counter()
    for seed in range(group * 40, group * 40 + 40):
        folder = tmp_path / str(seed)
        folder.mkdir()
        pick = random.Random(seed)
        content, own, rows = _generated(pick)
        ledger = _write(folder, content)
        before = _loaded(ledger)
        ways = "written"
        for _ in range(5):
            said = _written(ledger, rows)
            options = [way for way in _ways(said) if way]
            if not said or not options:
                break
            way = pick.randrange(len(options))
            # Where a sale can name no lot, its figure is given apart: those edits come first, as it says.
            _edit(ledger, sorted(options[way], key=lambda edit: -edit[1]))
            ways = "stated" if any("Expenses:" in text for text in _texts(options[way])) else "other"
        else:
            raise AssertionError((seed, said))
        ended[ways if not said else "refused"] += 1
        entries, errors, _ = loader.load_file(str(ledger))
        assert said or not errors, (seed, errors)
        for entry in (entry for entry in entries if getattr(entry, "narration", None) in before):
            title, old = entry.narration, before[entry.narration]
            changed = {account for account, _ in set(_amounts(entry)) ^ set(_amounts(old))}
            assert changed <= own[title], (seed, title, changed, said)
            if not said and own[title] & {"Expenses:COGS", "Expenses:Breakage"}:
                assert abs(_amount(entry, *own[title]) - _cost(entry)) <= Decimal("0.005"), (seed, title)
    assert ended["stated"] and ended["written"], ended


def _written(ledger: Path, rows: list[Row]) -> list[str]:
    try:
        if len(rows) == 1:
            return _add(ledger, rows[0])
        return _lines(ledger, lambda: appending.answer(ledger, "\n".join(_entry(*row) for row in rows)))
    except protocol.UsageError as refused:  # of a row by itself, as one with no lots at all to take
        return [str(refused)]
