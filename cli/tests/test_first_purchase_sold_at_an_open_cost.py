"""A first purchase or vest with a part given up at `{}`, a date, a label or a currency alone, and a price (w1/770).

With nothing held, Beancount has no lot to match a cost with no number to: it
takes the number from the transaction's other postings, which is the price the
units went at. An ESPP with 40 of 100 shares sold at once was written as a
short at 160.00 beside a whole lot at 136.00, its gain of 960.00 in no account.
It is told the same two transactions as with a price alone (w1/769). Units that
went for what they cost book against their lot, and are written as they were.
"""

from __future__ import annotations

import datetime
import json
import random
import re
import shlex
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from bea_engine import protocol
from bea_engine.ledger import appending, updating
from cli.main import app
from tests.test_vest_with_shares_withheld import (
    BECAUSE,
    CASH,
    CERTAIN,
    DAY,
    EITHER,
    ESPP,
    ESPP_OWN,
    IMPORTER,
    MATCHING,
    OLDER,
    OWN,
    SHAPES,
    TAX,
    VEST,
    _add,
    _answered,
    _args,
    _bea,
    _bulk,
    _commands,
    _follow,
    _is_bare,
    _ledger,
    _lots,
    _postings,
    _row,
    _rows_told,
    _taken_in,
    _usd,
)

#: Costs with no number, which name no lot where none is held.
OPEN = ["{}", "{USD}", f"{{{DAY}}}"]
BOUGHT = ["Assets:Broker 100 ACME {136.00 USD}", "Assets:Cash -13600.00 USD"]
SOLD = ["Assets:Broker -40 ACME {136.00 USD, 2024-05-15} @ 160.00 USD", "Assets:Cash 6400.00 USD", "Income:Gains"]
SALE = "Assets:Broker -40 ACME {} @ 160.00 USD"
#: What the sale does, as the refusal has it, and what a short left in the ledger did.
SHORT = (
    "names no cost, so Beancount takes one from the other postings and books a new ACME short at "
    "{{{cost}}} beside the lot that this transaction brings into Assets:Broker: the lot stays whole and no gain or "
    "loss is booked on it."
)
HELD_BEFORE = "If they are from a lot that Assets:Broker held before, record first what brought it in."
SPARE = "2024-01-01 open Assets:Spare\n"


def _opened(posting: str, cost: str) -> str:
    """A posting that gives units up with no cost, with one that has no number."""
    return posting.replace(" ACME", f" ACME {cost}", 1) if _is_bare(posting) else posting


#: Shapes whose postings already say what the units cost, by the amounts they add up to: their lot, booked in full.
RIGHT = {
    "no price",
    "total price",
    "refund of a cent's worth",
    "option exercised, cash netted",
    "discount, its gain stated",
    "bought and sold for cash, netted",
    "a fee paid beside it",
    "bought and sold for cash, netted, with a fee",
    "discount, netted, its gain stated",
    "sold at a loss, stated",
    "for cash, no price",
    "for cash, netted, no price",
    "no price, its gain stated",
    "one posting bare, one costed",
    "a fee on the purchase, for cash",
    "beside a salary",
    "tax out of the income, bare",
    "no price, tax back to the income",
}


#: Without the one that is off by a fraction, below, and a cost and a price in two currencies, which Beancount does not
#: read.
SHAPES_LEFT_OPEN = [
    (shape, cost)
    for shape, (legs, *_) in SHAPES.items()
    for cost in OPEN
    if any(map(_is_bare, legs))
    and shape != "total cost that does not divide"
    and not (cost == "{USD}" and "another currency" in shape)
]


@pytest.mark.parametrize(("shape", "cost"), SHAPES_LEFT_OPEN)
def test_each_shape_books_as_one_that_names_no_cost_at_all(tmp_path: Path, shape: str, cost: str) -> None:
    postings, first, second, lots, gain, _ = SHAPES[shape]
    ledger = _ledger(tmp_path, held="")
    before = ledger.read_text()

    lines, warnings = _add(ledger, *(_opened(posting, cost) for posting in postings))

    assert warnings == []
    if shape in RIGHT:
        assert lines == []
    else:
        assert ledger.read_text() == before
        if cost == f"{{{DAY}}}" and shape.startswith("no price") and "left open" in shape:
            second = [leg.partition(" @")[0] if leg.startswith("Assets:Broker") else leg for leg in second]
        assert [_postings(command) for command in _commands(lines)] == [first, second], lines
        # A day that no lot it brings in has may be an older one's.
        doubted = shape == "vested the day before" and cost == f"{{{DAY}}}"
        assert ("So record two, in this order:" in " ".join(lines)) != doubted
        assert (HELD_BEFORE in lines) == doubted
        _follow(ledger, lines)
    assert _lots(ledger) == [lot for lot in lots if lot != OLDER]
    assert -_taken_in(ledger, "Income:Gains") == Decimal(gain)


@pytest.mark.parametrize("cost", [*OPEN, "{{}}"])
def test_an_espp_sold_in_part_is_told_the_two_transactions(tmp_path: Path, cost: str) -> None:
    ledger = _ledger(tmp_path, held="")
    text = ledger.read_text()
    legs = [*BOUGHT, SALE.replace("{}", cost), SOLD[1]]

    refused = _bea(tmp_path, *_args(*legs))

    assert refused.returncode == 2
    commands = [f"bea {shlex.join(_args(*part))}" for part in (BOUGHT, SOLD)]
    typed = legs[2].replace("{{}}", "{}")
    assert refused.stderr.splitlines() == [
        f"Error: --posting 3 '{typed}' {SHORT.format(cost=f'160.00 USD, {DAY}')} Nothing was written. "
        f"{CERTAIN.replace('37', '40')}",
        *(f"  {command}" for command in commands),
    ]
    assert ledger.read_text() == text
    for command in commands:
        written = _bea(tmp_path, *shlex.split(command)[1:])
        assert (written.returncode, written.stderr) == (0, "")
    assert _lots(ledger) == [("60", "136.00", DAY, None)]
    rows = json.loads(_bea(tmp_path, "--json", "report", "capital-gains", "-t", "2024").stdout)["data"]["rows"]
    assert [(row["quantity"]["number"], row["gain"]["number"]) for row in rows] == [("40", "960.00")]


@pytest.mark.parametrize("open_leg", [[], ["Income:Gains"]], ids=["filled", "gains leg"])
def test_json_has_the_two_and_keeps_the_options_typed(tmp_path: Path, open_leg: list[str]) -> None:
    ledger = _ledger(tmp_path, held="")
    text = ledger.read_text()

    refused = _bea(tmp_path, "--json", *_args(*BOUGHT, SALE, SOLD[1], *open_leg), "--allow-errors")

    told = json.loads(refused.stderr)["error"]
    commands = [f"bea {shlex.join(_args(*part))} --allow-errors" for part in (BOUGHT, SOLD)]
    assert told["details"][-2:] == commands
    assert (refused.returncode, len(told["details"])) == ((1, 4) if open_leg else (2, 2))
    assert ledger.read_text() == text


@pytest.mark.parametrize("method", [*MATCHING, "STRICT_WITH_SIZE"])
def test_a_gains_leg_left_open_beside_an_open_cost_is_told_the_two(tmp_path: Path, method: str) -> None:
    """Naming the cost books it in one, until a purchase of an earlier day is entered: then nothing does (w1/762)."""
    ledger = _ledger(tmp_path, method, held="")

    lines, _ = _add(ledger, *ESPP, "Assets:Broker -37 ACME {} @ 160.00 USD", CASH, "Income:Gains")

    assert "Too many missing numbers" in lines[1]
    assert [_postings(command) for command in _commands(lines)] == [ESPP, [ESPP_OWN, CASH, "Income:Gains"]]
    assert "name their cost in the leg" not in " ".join(lines) and "has no lot to sell" not in " ".join(lines)
    _follow(ledger, lines)
    assert _lots(ledger) == [("63", "158.20", DAY, None)]
    assert _add(ledger, "Assets:Broker 5 ACME {90.00 USD}", "Assets:Cash -450.00 USD", date="2024-01-10") == ([], [])


def test_a_lot_elsewhere_is_named_after_the_two(tmp_path: Path) -> None:
    held = f'{SPARE}\n2024-02-15 * "Buy"\n  Assets:Spare  50 ACME {{120.00 USD}}\n  Assets:Cash\n'
    ledger = _ledger(tmp_path, held=held)

    # Where the other postings give the price, it is as with a price alone: the account they are in has no other lot.
    lines, _ = _add(ledger, *BOUGHT, SALE, SOLD[1])
    assert lines[0].endswith(CERTAIN.replace("37", "40"))

    lines, _ = _add(ledger, *BOUGHT, SALE, SOLD[1], "Income:Gains")

    text = " ".join(lines)
    assert EITHER.replace("37", "40") in text
    assert text.index("bea ") < text.index("ACME is held at a cost in USD in Assets:Spare: 50 ACME {120.00 USD")
    assert "name their cost in the leg" not in text  # The two say it, and book it.
    _follow(ledger, lines)
    assert _lots(ledger) == [("60", "136.00", DAY, None)]

    # A lot of another commodity says nothing, nor does one that was sold.
    sold = '2024-03-15 * "Sell"\n  Assets:Spare  -50 ACME {} @ 120.00 USD\n  Assets:Cash  6000.00 USD\n'
    for other in (held.replace("ACME", "VTI"), f"{held}\n{sold}"):
        ledger.write_text(_ledger(tmp_path, held=other).read_text())
        lines, _ = _add(ledger, *BOUGHT, SALE, SOLD[1], "Income:Gains")
        assert lines[2] == CERTAIN.replace("37", "40")

    # A sale that states the gain on that lot says which one it means.
    ledger.write_text(_ledger(tmp_path, held=held).read_text())
    lines, _ = _add(ledger, *BOUGHT, SALE, SOLD[1], "Income:Gains -1600.00 USD")
    assert not _commands(lines)
    assert "To record it in Assets:Spare, name that account in each posting" in " ".join(lines)


@pytest.mark.parametrize("cost", ["{} ", ""], ids=["open", "bare"])
def test_shares_swapped_for_a_lot_of_another_are_not_written_as_cash(tmp_path: Path, cost: str) -> None:
    held = f'{SPARE}\n2024-02-15 * "Buy"\n  Assets:Spare  90 VTI {{120.00 USD}}\n  Assets:Cash\n'
    ledger = _ledger(tmp_path, held=held)

    lines, _ = _add(ledger, BOUGHT[0], SALE.replace("{} ", cost), "Assets:Spare -60 VTI {120.00 USD}")

    assert f"in a second one of that day, as '{SOLD[0]}'" in lines[0]
    assert not _commands(lines) and "Assets:Spare" not in " ".join(lines)


@pytest.mark.parametrize("blank", ["Assets:Spare", "Income:Gains"], ids=["to an account", "gains leg"])
def test_no_price_is_made_up_where_nothing_says_they_were_sold(tmp_path: Path, blank: str) -> None:
    ledger = _ledger(tmp_path, held=SPARE)
    moved = [] if blank == "Assets:Spare" else ["Assets:Spare 40 ACME {136.00 USD}"]

    lines, _ = _add(ledger, *BOUGHT, "Assets:Broker -40 ACME {}", *moved, blank)

    assert BECAUSE not in " ".join(lines) and " @ " not in " ".join(lines)
    assert lines[-1].endswith("Record what brought it into Assets:Broker first.")


def test_units_moved_beside_net_cash_are_no_part_of_it(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, held=SPARE)
    moved = ["Assets:Broker -40 ACME {} @ 160.00 USD", "Assets:Spare 40 ACME {136.00 USD}"]

    # The larger amount is the units', the smaller one is what was paid less what the other part fetched.
    lines, _ = _add(
        ledger, BOUGHT[0], *moved, "Assets:Broker -60 ACME @ 160.00 USD", "Assets:Cash -4000.00 USD", "Income:Gains"
    )

    first, second = (_postings(command) for command in _commands(lines))
    assert first == BOUGHT
    own = f"{{136.00 USD, {DAY}}}"
    assert second == [
        f"Assets:Broker -40 ACME {own} @ 160.00 USD",
        moved[1],
        f"Assets:Broker -60 ACME {own} @ 160.00 USD",
        "Assets:Cash 9600.00 USD",
        "Income:Gains",
    ]


def test_a_part_given_up_with_no_price_beside_a_lot_elsewhere_and_a_blank_is_answered(tmp_path: Path) -> None:
    """It was a ZeroDivisionError: every unit that comes in is bought, and none is of the lot elsewhere."""
    ledger = _ledger(
        tmp_path, held=f'{SPARE}\n2024-02-15 * "Buy"\n  Assets:Spare  50 ACME {{120.00 USD}}\n  Assets:Cash\n'
    )

    lines, _ = _add(ledger, *BOUGHT, "Assets:Broker -40 ACME {}", "Expenses:Fees", "Income:Gains -6.40 USD", SOLD[1])

    assert "Too many missing numbers" in lines[1]
    assert "To record it in Assets:Spare, name that account in each posting: 'Assets:Spare -40 ACME {" in lines[-1]


@pytest.mark.parametrize("cost", ["{}", "{USD}", f"{{{DAY}}}"])
def test_a_cost_left_open_on_both_sides_is_worked_out(tmp_path: Path, cost: str) -> None:
    ledger = _ledger(tmp_path, held="")
    bought = [f"Assets:Broker 100 ACME {cost}", BOUGHT[1]]

    lines, _ = _add(ledger, *bought, SALE.replace("{}", cost), SOLD[1])

    assert [_postings(command) for command in _commands(lines)] == [bought, SOLD], lines
    _follow(ledger, lines)
    assert _lots(ledger) == [("60", "136.00", DAY, None)]
    assert -_taken_in(ledger, "Income:Gains") == Decimal("960.00")


#: Entries that give units up at an open cost and book them as typed: what was held, the postings, and the lots left.
KEPT: dict[str, tuple[str, list[str], list[Any]]] = {
    "a vest at its price": (
        "",
        [*VEST, "Assets:Broker -37 ACME {} @ 160.00 USD", TAX],
        [("63", "160.00", DAY, None)],
    ),
    "a vest of the day before, by that day": (
        "",
        [
            "Assets:Broker 100 ACME {160.00 USD, 2024-05-14}",
            VEST[1],
            "Assets:Broker -37 ACME {2024-05-14} @ 160.00 USD",
            TAX,
        ],
        [("63", "160.00", "2024-05-14", None)],
    ),
    "a labeled vest, by its label": (
        "",
        ['Assets:Broker 100 ACME {160.00 USD, "RSU 7"}', VEST[1], 'Assets:Broker -37 ACME {"RSU 7"} @ 160.00 USD', TAX],
        [("63", "160.00", DAY, "RSU 7")],
    ),
    "sold at what it cost": (
        "",
        [*BOUGHT, "Assets:Broker -40 ACME {} @ 136.00 USD", "Assets:Cash 5440.00 USD"],
        [("60", "136.00", DAY, None)],
    ),
    "two lots, at the cost of one that has enough": (
        "",
        [
            "Assets:Broker 60 ACME {136.00 USD}",
            "Assets:Broker 40 ACME {140.00 USD}",
            "Assets:Cash -13760.00 USD",
            "Assets:Broker -40 ACME {} @ 136.00 USD",
            "Assets:Cash 5440.00 USD",
        ],
        [("20", "136.00", DAY, None), ("40", "140.00", DAY, None)],
    ),
    "a part at an open cost, a part at the lot's": (
        "",
        [
            *VEST,
            "Assets:Broker -30 ACME {} @ 160.00 USD",
            "Assets:Broker -7 ACME {160.00 USD} @ 160.00 USD",
            TAX,
        ],
        [("63", "160.00", DAY, None)],
    ),
    "a short": ("", [SALE, SOLD[1]], [("-40", "160.00", DAY, None)]),
    "a short beside a purchase elsewhere": (
        SPARE,
        ["Assets:Spare 100 ACME {136.00 USD}", BOUGHT[1], SALE, SOLD[1]],
        [("-40", "160.00", DAY, None)],
    ),
    "a short beside a purchase of another": (
        "",
        ["Assets:Broker 10 VTI {100.00 USD}", "Assets:Cash -1000.00 USD", SALE, SOLD[1]],
        [("10", "100.00", DAY, None), ("-40", "160.00", DAY, None)],
    ),
    "a short of more than comes in": (
        "",
        [*BOUGHT, "Assets:Broker -150 ACME {} @ 160.00 USD", "Assets:Cash 24000.00 USD"],
        [("100", "136.00", DAY, None), ("-150", "160.00", DAY, None)],
    ),
    "units that come in with no cost as well": (
        "",
        ["Assets:Broker 50 ACME @ 136.00 USD", "Assets:Cash -6800.00 USD", SALE, SOLD[1]],
        [("50", None, None, None), ("-40", "160.00", DAY, None)],
    ),
    "a cost typed in full": (
        "",
        [*BOUGHT, "Assets:Broker -40 ACME {160.00 USD} @ 160.00 USD", SOLD[1]],
        [("100", "136.00", DAY, None), ("-40", "160.00", DAY, None)],
    ),
    "moved, its cost stated on the other side": (
        SPARE,
        [*BOUGHT, "Assets:Broker -40 ACME {}", "Assets:Spare 40 ACME {136.00 USD}"],
        [("60", "136.00", DAY, None)],
    ),
    "moved, taken in with no cost": (
        SPARE,
        [*BOUGHT, SALE, "Assets:Spare 40 ACME @ 160.00 USD"],
        [("100", "136.00", DAY, None), ("-40", "160.00", DAY, None)],
    ),
}


@pytest.mark.parametrize("method", ["STRICT", "FIFO"])
@pytest.mark.parametrize(("held", "postings", "lots"), KEPT.values(), ids=KEPT)
def test_units_that_book_as_typed_are_written_without_a_word(
    tmp_path: Path, held: str, postings: list[str], lots: list[Any], method: str
) -> None:
    ledger = _ledger(tmp_path, method, held=held)

    assert _add(ledger, *postings) == ([], [])

    assert sorted(_lots(ledger), key=str) == sorted(lots, key=str)


#: Units at the lot's number that Beancount puts beside it still, or at another where the lots leave too few.
APART: dict[str, tuple[list[str], list[str], str, list[Any]]] = {
    "vested the day before": (
        ["Assets:Broker 100 ACME {160.00 USD, 2024-05-14}", VEST[1], "Assets:Broker -37 ACME {} @ 160.00 USD", TAX],
        [OWN.replace(DAY, "2024-05-14"), TAX],
        f"160.00 USD, {DAY}",
        [("63", "160.00", "2024-05-14", None)],
    ),
    "labeled": (
        ['Assets:Broker 100 ACME {160.00 USD, "RSU"}', VEST[1], "Assets:Broker -37 ACME {} @ 160.00 USD", TAX],
        [OWN.replace("}", ', "RSU"}'), TAX],
        f"160.00 USD, {DAY}",
        [("63", "160.00", DAY, "RSU")],
    ),
    "bought the day before, its gain stated": (
        [
            "Assets:Broker 100 ACME {136.00 USD, 2024-05-14}",
            BOUGHT[1],
            SALE,
            SOLD[1],
            "Income:Gains -960.00 USD",
        ],
        [SOLD[0].replace(DAY, "2024-05-14"), SOLD[1], "Income:Gains -960.00 USD"],
        f"136.00 USD, {DAY}",
        [("60", "136.00", "2024-05-14", None)],
    ),
    "more than the lot at that cost has": (
        [
            "Assets:Broker 60 ACME {136.00 USD}",
            "Assets:Broker 40 ACME {140.00 USD}",
            "Assets:Cash -13760.00 USD",
            "Assets:Broker -80 ACME {} @ 136.00 USD",
            "Assets:Cash 10880.00 USD",
        ],
        [
            f"Assets:Broker -60 ACME {{136.00 USD, {DAY}}} @ 136.00 USD",
            f"Assets:Broker -20 ACME {{140.00 USD, {DAY}}} @ 136.00 USD",
            "Assets:Cash 10880.00 USD",
            "Income:Gains",
        ],
        f"136.00 USD, {DAY}",
        [("20", "140.00", DAY, None)],
    ),
}


@pytest.mark.parametrize(("postings", "second", "cost", "left"), APART.values(), ids=APART)
def test_units_that_book_beside_a_lot_of_their_cost_are_told_the_two(
    tmp_path: Path, postings: list[str], second: list[str], cost: str, left: list[Any]
) -> None:
    ledger = _ledger(tmp_path, held="")

    lines, _ = _add(ledger, *postings)

    assert SHORT.format(cost=cost) in lines[0]
    assert _postings(_commands(lines)[1]) == second
    _follow(ledger, lines)
    assert _lots(ledger) == left


def test_a_part_moved_with_no_cost_beside_a_sale_is_in_the_second(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, held=SPARE)
    moved, cash = "Assets:Spare 10 ACME @ 160.00 USD", "Assets:Cash 4800.00 USD"

    lines, _ = _add(ledger, *BOUGHT, SALE, moved, cash)

    assert [_postings(command) for command in _commands(lines)] == [BOUGHT, [SOLD[0], moved, cash, SOLD[2]]]
    _follow(ledger, lines)
    assert _lots(ledger) == [("60", "136.00", DAY, None)]


@pytest.mark.parametrize("batch", [False, True], ids=["in the ledger", "in the batch"])
def test_an_older_lot_is_one_the_row_before_brings_in_too(tmp_path: Path, batch: bool) -> None:
    """Then `{}` is that lot, as it always was: the amounts say that it is not, and nothing says which one is."""
    ledger = _ledger(tmp_path, held="")
    rows = [
        _row("Assets:Broker 50 ACME {120.00 USD}", "Assets:Cash -6000.00 USD", date="2024-02-15"),
        _row(*BOUGHT, SALE, SOLD[1]),
    ]
    if not batch:
        assert _bulk(ledger, rows[:1]) == ([], [])

    lines, _ = _bulk(ledger, rows if batch else rows[1:])

    assert lines[-1].endswith("Transaction does not balance: (1600.00 USD)")
    assert BECAUSE not in " ".join(lines)


def test_an_older_lot_and_a_day_with_no_price_keep_their_answer(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    lines, _ = _add(ledger, *BOUGHT, f"Assets:Broker -40 ACME {{{DAY}}}", SOLD[1])

    assert lines[-1].endswith(f"in a second one of that day, as '{SOLD[0].partition(' @')[0]}'.")
    assert not _commands(lines)


def test_a_label_no_lot_brought_in_has_may_be_an_older_ones(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, held="")

    lines, _ = _add(ledger, *BOUGHT, SALE.replace("{}", '{"A"}'), SOLD[1])

    assert SHORT.format(cost=f'160.00 USD, {DAY}, "A"') in lines[0]
    assert EITHER.replace("37", "40") in lines[0]
    assert [_postings(command) for command in _commands(lines)] == [BOUGHT, SOLD]
    assert lines[-1] == HELD_BEFORE


@pytest.mark.parametrize("cost", OPEN)
@pytest.mark.parametrize(
    ("money", "paid", "fetched"),
    [
        (["Assets:Cash -7200.00 USD"], ["Assets:Cash -13600.00 USD"], "160.00"),
        (["Assets:Cash -8800.00 USD"], ["Assets:Cash -13600.00 USD"], "120.00"),
        (
            ["Income:Vests -8000.00 USD", "Assets:Cash 800.00 USD"],
            ["Income:Vests -8000.00 USD", "Assets:Cash -5600.00 USD"],
            "160.00",
        ),
    ],
    ids=["a purchase", "a loss", "an exercise"],
)
def test_a_sale_with_no_price_in_the_net_cash_is_told_the_two(
    tmp_path: Path, money: list[str], paid: list[str], fetched: str, cost: str
) -> None:
    ledger = _ledger(tmp_path, held="")
    gain = 40 * (Decimal(fetched) - 136)

    lines, _ = _add(ledger, BOUGHT[0], f"Assets:Broker -40 ACME {cost}", *money)

    assert SHORT.format(cost=f"{fetched} USD, {DAY}") in lines[0]
    sold = [SOLD[0].replace("160.00", fetched), f"Assets:Cash {_usd(40 * Decimal(fetched))}", "Income:Gains"]
    assert [_postings(command) for command in _commands(lines)] == [[BOUGHT[0], *paid], sold]
    # With no price and no day named, they may be of a lot that was never recorded.
    assert (HELD_BEFORE in lines) == (DAY not in cost)
    _follow(ledger, lines)
    assert (_lots(ledger), -_taken_in(ledger, "Income:Gains")) == ([("60", "136.00", DAY, None)], gain)

    # At what they cost, they are of the lot.
    ledger = _ledger(tmp_path, held="")
    assert _add(ledger, BOUGHT[0], f"Assets:Broker -40 ACME {cost}", "Assets:Cash -8160.00 USD") == ([], [])


@pytest.mark.parametrize(
    ("lot", "cost", "own"),
    [
        ("{136.00 USD}", '{"A"}', f"{{136.00 USD, {DAY}}}"),
        ('{136.00 USD, "B"}', '{"A"}', f'{{136.00 USD, {DAY}, "B"}}'),
        ("{136.00 USD, 2024-05-14}", f"{{{DAY}}}", "{136.00 USD, 2024-05-14}"),
    ],
    ids=["a label", "another label", "another day"],
)
def test_so_is_one_beside_a_gains_leg_left_open(tmp_path: Path, lot: str, cost: str, own: str) -> None:
    ledger = _ledger(tmp_path, held="")
    bought = [f"Assets:Broker 100 ACME {lot}", BOUGHT[1]]

    lines, _ = _add(ledger, *bought, SALE.replace("{}", cost), SOLD[1], "Income:Gains")

    assert EITHER.replace("37", "40") in lines[2]
    sold = f"Assets:Broker -40 ACME {own} @ 160.00 USD"
    assert [_postings(command) for command in _commands(lines)] == [bought, [sold, *SOLD[1:]]]
    assert lines[-1].endswith("Record what brought it into Assets:Broker first.")
    _follow(ledger, lines)
    assert -_taken_in(ledger, "Income:Gains") == Decimal("960.00")


@pytest.mark.parametrize("gains", [[], ["Income:Gains"]], ids=["filled", "gains leg"])
def test_an_earlier_day_that_no_lot_brought_in_has_is_an_older_lots(tmp_path: Path, gains: list[str]) -> None:
    ledger = _ledger(tmp_path, held="")

    lines, _ = _add(ledger, *BOUGHT, SALE.replace("{}", "{2024-05-14}"), SOLD[1], *gains)

    assert not _commands(lines) and BECAUSE not in " ".join(lines)
    assert lines[-1].endswith("Record what brought it into Assets:Broker first.")


def test_units_that_come_in_with_no_cost_too_are_none_of_them(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, held="")
    beside = ["Assets:Broker 50 ACME @ 136.00 USD", "Assets:Cash -6800.00 USD"]

    lines, _ = _add(ledger, *BOUGHT, *beside, SALE, SOLD[1])

    # They would be refused beside the lot, so the second transaction is not written out with them.
    assert f"in a second one of that day, as '{SOLD[0]}'. Nothing was written." in lines[0]
    assert not _commands(lines)


@pytest.mark.parametrize(
    ("postings", "cost"),
    [
        ([*BOUGHT, SALE, SOLD[1], "Income:Gains -900.00 USD"], "137.50 USD"),
        ([*BOUGHT, SALE, "Assets:Cash 6395.05 USD"], "159.87625 USD"),
        ([*VEST, "Assets:Broker -37 ACME {} @ 160.00 USD", "Expenses:Taxes 5910.00 USD"], "about 159.729730 USD"),
    ],
    ids=["another gain", "a fee forgotten", "a tax that is not theirs"],
)
def test_amounts_that_do_not_add_up_are_told_the_posting(tmp_path: Path, postings: list[str], cost: str) -> None:
    ledger = _ledger(tmp_path, held="")

    lines, _ = _add(ledger, *postings)

    assert SHORT.format(cost=f"{cost}, {DAY}") in lines[0]
    assert "record what brings them in first, and what gives them up in a second one of that day, as '" in lines[0]
    assert not _commands(lines)
    assert (HELD_BEFORE in " ".join(lines)) == ("-900.00" in postings[-1])


def test_units_sold_and_bought_back_may_be_of_a_lot_never_recorded(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, held="")
    legs = ["Assets:Broker -10 ACME {} @ 160.00 USD", "Assets:Broker 10 ACME {160.00 USD}"]

    lines, _ = _add(ledger, *legs, "Income:Gains 400.00 USD")
    assert SHORT.format(cost=f"200.00 USD, {DAY}") in lines[0]
    assert "If the 10 ACME given up are the ones this transaction brings in, record what" in lines[0]
    assert lines[-1] == HELD_BEFORE
    [told] = _add(ledger, *(leg.replace("{} ", "") for leg in legs), "Income:Gains 400.00 USD")[0]
    assert "a price alone" in told and "If the 10 ACME given up are the ones this transaction brings in" in told

    # With its gain left open too, and then what the lot they may be of needs comes last.
    lines, _ = _add(ledger, *legs, "Income:Gains")
    assert "If the 10 ACME given up are the ones this transaction brings in, record what" in lines[2]
    assert "Assets:Broker holds no ACME on 2024-05-15" in lines[-1]


@pytest.mark.parametrize("cost", ["", *OPEN])
def test_a_part_sold_at_its_cost_beside_a_gains_leg_left_open_is_told_the_two(tmp_path: Path, cost: str) -> None:
    ledger = _ledger(tmp_path, held="")
    sale, cash = "Assets:Broker -40 ACME {} @ 136.00 USD", "Assets:Cash 5440.00 USD"

    lines, _ = _add(ledger, *BOUGHT, sale.replace("{} ", f"{cost} " if cost else ""), cash, "Income:Gains")

    # The day alone says that they are of the lot that comes in that day.
    assert (CERTAIN if DAY in cost else EITHER).replace("37", "40") in " ".join(lines)
    own = SOLD[0].replace("160.00", "136.00")
    assert [_postings(command) for command in _commands(lines)] == [BOUGHT, [own, cash]]
    _follow(ledger, lines)
    assert _lots(ledger) == [("60", "136.00", DAY, None)]


#: What each entry's cost is off by, and whether the places its amounts leave out can make that.
ROUNDED: dict[str, tuple[list[str], bool]] = {
    "a price of three places": (
        ["100 ACME {150.123 USD}", "Income:Vests -15012.30 USD", "-37 ACME {} @ 150.123 USD", "5554.55 USD"],
        True,
    ),
    "with no price typed": (
        ["100 ACME {150.123 USD}", "Income:Vests -15012.30 USD", "-37 ACME {}", "5554.55 USD"],
        True,
    ),
    "a price cut to cents": (
        ["100 ACME {150.123 USD}", "Income:Vests -15012.30 USD", "-37 ACME {} @ 150.12 USD", "5554.55 USD"],
        True,
    ),
    "several taxes": (
        [
            "100 ACME {150.123 USD}",
            "Income:Vests -15012.30 USD",
            "-37 ACME {} @ 150.123 USD",
            *(["Expenses:State 1851.52 USD"] * 2),
            "1851.52 USD",
        ],
        True,
    ),
    "a cent": (
        ["100 ACME {150.00 USD}", "Income:Vests -15000.00 USD", "-37 ACME {} @ 150.00 USD", "5549.99 USD"],
        True,
    ),
    "two cents": (
        ["100 ACME {150.00 USD}", "Income:Vests -15000.00 USD", "-37 ACME {} @ 150.00 USD", "5549.98 USD"],
        False,
    ),
    "whole dollars": (
        ["100 ACME {150.30 USD}", "Assets:Cash -15030 USD", "-25 ACME {} @ 150.30 USD", "3758 USD"],
        True,
    ),
    "whole dollars, no price": (
        ["100 ACME {150.30 USD}", "Assets:Cash -15030 USD", "-25 ACME {}", "3758 USD"],
        False,
    ),
    "whole dollars, a small gain": (
        ["1 ACME {136 USD}", "Assets:Cash -136 USD", "-1 ACME {} @ 136.90 USD", "137 USD"],
        False,
    ),
    "a price of whole dollars, a small loss": (
        ["1 ACME {136.30 USD}", "Assets:Cash -136.30 USD", "-1 ACME {} @ 136 USD", "136 USD"],
        False,
    ),
    "a gain below a cent per share": (
        ["1000 ACME {150.00 USD}", "Assets:Cash -150000.00 USD", "-1000 ACME {} @ 150.004 USD", "150004.00 USD"],
        False,
    ),
    "a rate cut short": (
        ["100 ACME {1.1037 USD}", "Assets:Cash -110.37 USD", "-31 ACME {} @ 1.10 USD", "34.10 USD"],
        False,
    ),
    "a gain stated": (
        [
            "100 ACME {136.123 USD}",
            "Assets:Cash -13612.30 USD",
            "-37 ACME {} @ 160.00 USD",
            "Income:Gains -883.45 USD",
            "5920.00 USD",
        ],
        True,
    ),
    "a gain stated beside whole dollars": (
        [
            "100 ACME {136.123 USD}",
            "Assets:Cash -13612.30 USD",
            "-37 ACME {} @ 160.004 USD",
            "Income:Gains -883.60 USD",
            "5920 USD",
        ],
        True,
    ),
    "another gain stated": (
        [
            "100 ACME {136.123 USD}",
            "Assets:Cash -13612.30 USD",
            "-37 ACME {} @ 160.00 USD",
            "Income:Gains -883.40 USD",
            "5920.00 USD",
        ],
        False,
    ),
    "a total cost": (
        ["30 ACME {{1000.00 USD}}", "Income:Vests -1000.00 USD", "-7 ACME {} @@ 233.33 USD", "233.33 USD"],
        True,
    ),
    "a total price for more": (
        ["30 ACME {{1000.00 USD}}", "Income:Vests -1000.00 USD", "-7 ACME {} @@ 233.34 USD", "233.34 USD"],
        False,
    ),
    "a total price of whole dollars": (
        ["30 ACME {{1000.00 USD}}", "Income:Vests -1000.00 USD", "-7 ACME {} @@ 233 USD", "233 USD"],
        True,
    ),
    "of the day before": (
        [
            "100 ACME {150.123 USD, 2024-05-14}",
            "Income:Vests -15012.30 USD",
            "-37 ACME {} @ 150.123 USD",
            "5554.55 USD",
        ],
        False,
    ),
    "of two lots": (
        [
            "50 ACME {150.123 USD}",
            '50 ACME {150.123 USD, "B"}',
            "Income:Vests -15012.30 USD",
            "-60 ACME {} @ 150.123 USD",
            "9007.38 USD",
        ],
        False,
    ),
}


@pytest.mark.parametrize(("legs", "written"), ROUNDED.values(), ids=ROUNDED)
def test_a_cost_off_by_the_amounts_rounding_is_written_and_told(tmp_path: Path, legs: list[str], written: bool) -> None:
    """The short it leaves is a fraction away from the lot, and the next purchase finds it there."""
    ledger = _ledger(tmp_path, held="")
    postings = [leg if ":" in leg else f"Assets:Broker {leg}" for leg in legs[:-1]]

    lines, warnings = _add(ledger, *postings, f"Expenses:Taxes {legs[-1]}")

    assert (lines == [], len(warnings)) == ((True, 1) if written else (False, 0)), (lines, warnings)
    [text] = warnings or [" ".join(lines)]
    assert ("booked a short of ACME at {" in text and "beside the lot. If the " in text) == written
    assert (" names no cost, so Beancount takes one from " in text) == (not written)


def test_one_of_two_costs_that_is_only_rounded_does_not_write_the_other(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, held="")
    rounded = ["Assets:Broker -37 ACME {} @ 150.123 USD", "Expenses:Taxes 5554.55 USD"]
    euros = [leg.replace("ACME", "SAP").replace("USD", "EUR") for leg in (*BOUGHT, SALE, SOLD[1])]

    lines, _ = _add(ledger, "Assets:Broker 100 ACME {150.123 USD}", "Income:Vests -15012.30 USD", *rounded, *euros)

    assert f"-40 SAP {{136.00 EUR, {DAY}}} @ 160.00 EUR'" in lines[0]


def test_what_is_told_of_a_rounded_cost_books_it_and_the_next(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, held="")
    vest = ["Assets:Broker 100 ACME {150.123 USD}", "Income:Vests -15012.30 USD"]
    withheld = ["Assets:Broker -37 ACME {} @ 150.123 USD", "Expenses:Taxes 5554.55 USD"]
    own = f"Assets:Broker -37 ACME {{150.123 USD, {DAY}}} @ 150.123 USD"
    two = (
        "If the 37 ACME are from the 100 ACME this transaction brings in, replace it with two of that day, in this "
        f"order, since {BECAUSE}: '{vest[0]}' and '{vest[1]}'; then '{own}' and '{withheld[1]}'."
    )

    _, warnings = _add(ledger, *vest, *withheld)

    about = f"{{about 150.122973 USD, {DAY}}}"
    assert warnings == [f"'{withheld[0]}' booked a short of ACME at {about} beside the lot. {two}"]
    assert _bea(tmp_path, "check").returncode == 0
    later = [_row("Assets:Broker 10 ACME {170.00 USD}", "Assets:Cash -1700.00 USD", date="2024-08-15")]
    lines, _ = _bulk(ledger, later)
    [line] = [at for at, text in enumerate(ledger.read_text().splitlines(), 1) if "-37 ACME {} @ 150.123 USD" in text]
    came = "it names no cost, so Beancount took one from the other postings and booked a new short beside the lot."
    assert f"The ACME short at {about} comes from {ledger}:{line}, '{withheld[0]}': {came} Rewrite that " in lines[1]
    assert f"Rewrite that transaction there, then retry. {two}" in lines[1]

    # In one batch it is no line of a file yet.
    ledger = _ledger(tmp_path, held="")
    lines, _ = _bulk(ledger, [_row(*vest, *withheld), *later])
    assert f"The ACME short at {about} comes from the transaction of {DAY} in this write, '{withheld[0]}'" in lines[1]
    assert f"Rewrite that transaction, then retry. {two}" in lines[1]

    ledger = _ledger(tmp_path, held="")
    assert _bulk(ledger, [_row(*vest), _row(own, withheld[1]), *later]) == ([], [])
    assert _lots(ledger) == [("63", "150.123", DAY, None), ("10", "170.00", "2024-08-15", None)]


def test_none_booking_writes_them_and_says_what_they_left(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, "NONE", held="")

    lines, [warning] = _add(ledger, *BOUGHT, SALE, SOLD[1])

    assert lines == []
    assert warning == (
        f"'{SALE}' booked a short of ACME at {{160.00 USD, {DAY}}} beside the lot. If the 40 ACME are from the 100 "
        "ACME this transaction brings in, replace it with two of that day, in this order, since NONE booking takes "
        f"only a lot named in full: '{BOUGHT[0]}' and '{BOUGHT[1]}'; then '{SOLD[0]}' and '{SOLD[1]}' and "
        "'Income:Gains' with no amount."
    )
    # So it is by a day that no lot has.
    ledger = _ledger(tmp_path, "NONE", held="")
    lines, [warning] = _add(ledger, *BOUGHT, SALE.replace("{}", "{2024-05-14}"), SOLD[1])
    assert "booked a short of ACME at {160.00 USD, 2024-05-14} beside the lot. If the 40 ACME are from" in warning
    # At the lot's cost it is the lot.
    ledger = _ledger(tmp_path, "NONE", held="")
    assert _add(ledger, *VEST, "Assets:Broker -37 ACME {} @ 160.00 USD", TAX) == ([], [])


def test_average_booking_writes_them_as_it_did(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, "AVERAGE", held="")

    assert _add(ledger, *BOUGHT, SALE, SOLD[1]) == ([], [])


def test_money_spent_at_another_rate_books_its_gain(tmp_path: Path) -> None:
    held = "2024-01-01 open Assets:Wallet\n"
    ledger = _ledger(tmp_path, held=held)
    bought = ["Assets:Wallet 100 EUR {1.10 USD}", "Assets:Cash -110.00 USD"]
    spent = f"Assets:Wallet -30 EUR {{1.10 USD, {DAY}}} @ 1.12 USD"

    lines, _ = _add(ledger, *bought, "Assets:Wallet -30 EUR {} @ 1.12 USD", "Expenses:Taxes 33.60 USD")

    assert (
        "books a new EUR short at {1.12 USD, 2024-05-15} beside the lot that this transaction brings into" in lines[0]
    )
    second = [spent, "Expenses:Taxes 33.60 USD", "Income:Gains"]
    assert [_postings(command) for command in _commands(lines)] == [bought, second]
    _follow(ledger, lines)
    assert _taken_in(ledger, "Income:Gains") == Decimal("-0.60")

    # At the rate paid, it is written.
    ledger = _ledger(tmp_path, held=held)
    assert _add(ledger, *bought, "Assets:Wallet -30 EUR {} @ 1.10 USD", "Expenses:Taxes 33.00 USD") == ([], [])


@pytest.mark.parametrize("held", ["ACME @ 150.00 USD", "ACME {150.00 USD}"], ids=["no cost", "a lot sold out"])
def test_an_account_that_holds_no_lot_any_more_is_told_too(tmp_path: Path, held: str) -> None:
    text = f'\n2024-02-15 * "Buy"\n  Assets:Broker  50 {held}\n  Assets:Cash\n'
    if "{" in held:
        text += '\n2024-03-15 * "Sell"\n  Assets:Broker  -50 ACME {} @ 150.00 USD\n  Assets:Cash  7500.00 USD\n'
    ledger = _ledger(tmp_path, held=text)

    lines, _ = _add(ledger, *BOUGHT, SALE, SOLD[1])

    assert [_postings(command) for command in _commands(lines)] == [BOUGHT, SOLD], lines
    assert ("If the 40 ACME are from" in " ".join(lines)) == ("@" in held)
    _follow(ledger, lines)
    assert ("60", "136.00", DAY, None) in _lots(ledger)


@pytest.mark.parametrize("beside", ["-10 ACME @ 161.00 USD", "-10 ACME {} @ 161.00 USD"], ids=["bare", "open"])
def test_two_sales_are_told_once(tmp_path: Path, beside: str) -> None:
    ledger = _ledger(tmp_path, held="")
    cash = "Assets:Cash 1610.00 USD"

    lines, _ = _add(ledger, *BOUGHT, SALE, SOLD[1], f"Assets:Broker {beside}", cash)

    own = f"Assets:Broker -10 ACME {{136.00 USD, {DAY}}} @ 161.00 USD"
    assert [_postings(command) for command in _commands(lines)] == [BOUGHT, [*SOLD[:2], own, cash, SOLD[2]]], lines
    assert " ".join(lines).count("So record two") == 1 and "above cover it" not in " ".join(lines)
    _follow(ledger, lines)
    assert _lots(ledger) == [("50", "136.00", DAY, None)]
    assert _taken_in(ledger, "Income:Gains") == Decimal("-1210.00")


def _short_in_the_ledger(tmp_path: Path, method: str = "STRICT") -> tuple[Path, str]:
    """A ledger that has such an entry, and what a write its short stops is told."""
    legs = "".join(f"  {leg}\n" for leg in (*BOUGHT, SALE, SOLD[1]))
    ledger = _ledger(tmp_path, method, held=f'{SPARE}\n{DAY} * "ESPP"\n{legs}')
    line = ledger.read_text().splitlines().index(f"  {SALE}") + 1
    return ledger, (
        f"The ACME short at {{160.00 USD, {DAY}}} comes from {ledger}:{line}, '{SALE}': it names no cost, so Beancount "
        "took one from the other postings and booked a new short beside the lot. Rewrite that transaction there, then "
        f"retry. {_replaced()}"
    )


def _replaced() -> str:
    return (
        "If the 40 ACME are from the 100 ACME this transaction brings in, replace it with two of that day, in this "
        f"order, since {BECAUSE}: '{BOUGHT[0]}' and '{BOUGHT[1]}'; then '{SOLD[0]}' and '{SOLD[1]}' and "
        "'Income:Gains' with no amount."
    )


@pytest.mark.parametrize(
    "later",
    [
        ["Assets:Broker 10 ACME {170.00 USD}", "Assets:Cash -1700.00 USD"],
        ["Assets:Broker -10 ACME {} @ 170.00 USD", "Assets:Cash 1700.00 USD", "Income:Gains"],
        [f"Assets:Broker -10 ACME {{{DAY}}} @ 170.00 USD", "Assets:Cash 1700.00 USD", "Income:Gains"],
    ],
    ids=["purchase", "sale", "sale by the day"],
)
def test_a_later_write_says_which_entry_left_the_short(tmp_path: Path, later: list[str]) -> None:
    ledger, told = _short_in_the_ledger(tmp_path)

    assert _bea(tmp_path, "check").returncode == 0
    assert _add(ledger, "Assets:Cash -5.00 USD", "Expenses:Fees 5.00 USD", date="2024-08-15") == ([], [])
    assert _add(ledger, "Assets:Spare 5 ACME {90.00 USD}", "Assets:Cash -450.00 USD") == ([], [])

    lines, _ = _add(ledger, *later, date="2024-08-15")

    assert re.search("No position matches|Ambiguous matches", lines[1])
    assert lines[2:] == [told]


def test_a_later_entry_of_the_same_kind_is_told_of_the_first(tmp_path: Path) -> None:
    """Its own two would not write either, until the short is gone."""
    ledger, told = _short_in_the_ledger(tmp_path)
    sold = ["Assets:Broker -10 ACME {150.00 USD} @ 170.00 USD", "Assets:Cash 1700.00 USD", "Income:Gains -200.00 USD"]

    lines, _ = _add(ledger, *sold, "Assets:Broker 50 ACME {150.00 USD}", "Assets:Cash -7500.00 USD", date="2024-08-15")

    assert "No position matches -10 ACME {150.00 USD}" in lines[1]
    assert lines[2:] == [told]


def test_a_short_that_was_closed_is_not_named(tmp_path: Path) -> None:
    ledger, first = _short_in_the_ledger(tmp_path)
    entries = {
        "2024-05-16": [f"Assets:Broker 40 ACME {{160.00 USD, {DAY}}}", "Assets:Cash -6400.00 USD"],
        "2024-05-17": ["Assets:Broker -100 ACME {136.00 USD}", "Assets:Cash 13600.00 USD"],
        "2024-06-15": [
            "Assets:Broker 50 ACME {150.00 USD}",
            "Assets:Cash -7500.00 USD",
            "Assets:Broker -20 ACME {} @ 170.00 USD",
            "Assets:Cash 3400.00 USD",
        ],
    }
    for day, legs in entries.items():
        ledger.write_text(f'{ledger.read_text()}\n{day} * "Next"\n' + "".join(f"  {leg}\n" for leg in legs))
    assert _bea(tmp_path, "check").returncode == 0

    lines, _ = _add(ledger, "Assets:Broker 10 ACME {180.00 USD}", "Assets:Cash -1800.00 USD", date="2024-08-15")

    [told] = lines[2:]
    assert told.startswith("The ACME short at {170.00 USD, 2024-06-15} comes from ") and first not in told


@pytest.mark.parametrize("units", ["5", "50"], ids=["fewer", "enough"])
def test_an_earlier_purchase_names_the_entry_it_breaks(tmp_path: Path, units: str) -> None:
    """Its `{}` finds that lot instead: too few units, or others than it took its cost for."""
    ledger, _ = _short_in_the_ledger(tmp_path)
    line = ledger.read_text().splitlines().index(f'{DAY} * "ESPP"') + 1

    lines, _ = _add(ledger, f"Assets:Broker {units} ACME {{90.00 USD}}", "Assets:Cash", date="2024-01-10")

    trouble = "Not enough lots" if units == "5" else "Transaction does not balance"
    assert lines[1].startswith(f"{ledger}:{line}: {trouble}")
    assert lines[2:] == [_replaced()]


def test_an_update_of_such_an_entry_goes_on(tmp_path: Path) -> None:
    ledger, _ = _short_in_the_ledger(tmp_path)
    line = ledger.read_text().splitlines().index(f'{DAY} * "ESPP"') + 1
    change = {"id": f"{ledger}:{line}", "narration": "ESPP, May"}

    assert _answered(lambda: updating.answer(ledger, "transaction", change, apply=True))[0] == []

    assert '"ESPP, May"' in ledger.read_text()


def test_average_booking_is_told_of_no_form_for_the_short(tmp_path: Path) -> None:
    ledger, _ = _short_in_the_ledger(tmp_path, "AVERAGE")

    lines, _ = _add(ledger, "Assets:Broker 10 ACME {170.00 USD}", "Assets:Cash -1700.00 USD", date="2024-08-15")

    assert "No position matches 10 ACME" in lines[1]
    assert lines[2:] == []


def test_a_short_left_on_purpose_is_not_laid_to_a_purchase(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, held="")
    assert _add(ledger, SALE, SOLD[1]) == ([], [])

    lines, _ = _add(ledger, "Assets:Broker 10 ACME {170.00 USD}", "Assets:Cash -1700.00 USD", date="2024-08-15")

    assert "No position matches 10 ACME" in lines[1]
    assert lines[2:] == []


@pytest.mark.parametrize("first", ["{} ", ""], ids=["open", "bare"])
def test_each_row_of_a_batch_is_given_its_own_two(tmp_path: Path, first: str) -> None:
    ledger = _ledger(tmp_path, held="")
    rows = [
        _row(*BOUGHT, SALE.replace("{} ", first), SOLD[1]),
        _row("Assets:Cash -5.00 USD", "Expenses:Fees 5.00 USD"),
        _row(
            "Assets:Broker 50 ACME {140.00 USD}",
            "Assets:Cash -7000.00 USD",
            "Assets:Broker -20 ACME {} @ 170.00 USD",
            "Assets:Cash 3400.00 USD",
            date="2024-08-15",
        ),
    ]

    lines, _ = _bulk(ledger, rows)
    assert "nothing was written" in lines[0]
    assert len(_rows_told(lines[1])) == 2
    assert _lots(ledger) == []

    lines, _ = _bulk(ledger, rows, partial=True)

    assert lines[0].startswith("Added 1 of 3 transactions; 2 rows were rejected.")
    told = [_rows_told(line) for line in lines if line.startswith("Row ")]
    assert [len(two) for two in told] == [2, 2], lines
    assert all("So replace the row with two, in this order: {" in line for line in lines[1:])
    assert _bulk(ledger, [*told[0], *told[1]]) == ([], [])
    assert _lots(ledger) == [("60", "136.00", DAY, None), ("30", "140.00", "2024-08-15", None)]
    assert -_taken_in(ledger, "Income:Gains") == Decimal("1560.00")


def test_a_purchase_and_its_sale_in_two_rows_book_as_they_are(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, held="")

    assert _bulk(ledger, [_row(*BOUGHT), _row(SALE, *SOLD[1:])]) == ([], [])

    assert _lots(ledger) == [("60", "136.00", DAY, None)]
    assert -_taken_in(ledger, "Income:Gains") == Decimal("960.00")


def test_an_import_row_is_given_the_commands(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, held="")
    empty = "position.CostSpec(number.MISSING, None, number.MISSING, None, None, False)"
    importer = IMPORTER.replace('acme("-37"), None, usd("160.00")', f'acme("-37"), {empty}, usd("165.00")')
    importer = importer.replace("5920.00", "6105.00").replace("import amount, data, ", "import amount, data, number, ")
    (tmp_path / "importer_of_open_costs.py").write_text(importer)
    (tmp_path / "vests.txt").write_text("vest")
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "vests.txt")]

    preview = CliRunner().invoke(app, [*args, "--config", str(tmp_path / "importer_of_open_costs.py")])

    payload = json.loads(preview.stdout)
    [row] = (payload.get("data") or payload["error"]["result"])["rows"]
    assert row["status"] == "invalid"
    commands = row["reason"].partition("So record two, in this order: ")[2].split(" && ")
    sold = [OWN.replace("@ 160", "@ 165"), "Expenses:Taxes 6105.00 USD", "Income:Gains"]
    assert [_postings(words) for words in _commands([command.strip() for command in commands])] == [VEST, sold]


@pytest.mark.parametrize("gains", ["", "  Income:Gains\n"], ids=["filled", "gains leg"])
def test_ask_is_given_the_two_as_ledger_text(tmp_path: Path, gains: str) -> None:
    ledger = _ledger(tmp_path, held="")
    head = f'{DAY} * "ESPP" #may\n'
    text = f"{head}  {BOUGHT[0]}\n  {BOUGHT[1]}\n  {SALE}\n  {SOLD[1]}\n{gains}"

    with pytest.raises(protocol.EngineError) as refused:
        appending.answer(ledger, text, dry_run=True)

    given = "\n".join([str(refused.value), *refused.value.details]).partition("in this order:\n")[2]
    first, second = ("".join(f"  {leg}\n" for leg in legs) for legs in (BOUGHT, SOLD))
    assert given == f"{head}{first}\n{head}{second}".rstrip()
    assert appending.answer(ledger, given)["written"] == 2
    assert _lots(ledger) == [("60", "136.00", DAY, None)]


@pytest.mark.parametrize(
    "beside",
    [
        ["Assets:Broker -5 SAP {} @ 100.00 EUR", "Assets:Cash 500.00 EUR"],
        [
            "Assets:Broker 9 SAP {100.00 EUR}",
            "Assets:Cash -900.00 EUR",
            "Assets:Broker -5 SAP {} @ 100.00 EUR",
            "Assets:Cash 500.00 EUR",
        ],
    ],
    ids=["a short", "sold at its cost"],
)
def test_another_commodity_beside_it_is_not_named(tmp_path: Path, beside: list[str]) -> None:
    ledger = _ledger(tmp_path, held="")
    legs = [*beside, *BOUGHT, SALE, SOLD[1]]  # A refusal shows the first posting it is about.

    with pytest.raises(protocol.EngineError) as refused:
        appending.answer(ledger, f'{DAY} * "ESPP"\n' + "".join(f"  {leg}\n" for leg in legs), dry_run=True)

    told = "\n".join([str(refused.value), *refused.value.details])
    assert told.count("names no cost") == 1 and "SAP" not in told


@pytest.mark.parametrize("method", [*MATCHING, "STRICT_WITH_SIZE"])
def test_any_first_purchase_or_vest_books_as_the_statement_says(tmp_path: Path, method: str) -> None:
    """One lot or two, given up at an open cost in one posting or two, in whatever words: written right, or told."""
    draw = random.Random(770)
    told = 0
    for turn in range(60):
        ledger = _ledger(tmp_path, method, held="")
        eve = (datetime.date.fromisoformat(DAY) - datetime.timedelta(days=1)).isoformat()
        bought = [
            (draw.randrange(30, 150), draw.randrange(9000, 20000) / Decimal(100), label, draw.choice([DAY, DAY, eve]))
            for label in draw.choice([(None,), (None,), ("A",), ("A", None)])
        ]
        count, cost = sum(units for units, *_ in bought), sum(units * each for units, each, *_ in bought)
        vest = draw.random() < 0.5
        price = bought[0][1] + (0 if vest and draw.random() < 0.7 else draw.randrange(-500, 900) / Decimal(100))
        sold = [draw.randrange(1, count // 2) for _ in range(draw.choice([1, 1, 1, 2]))]
        # The lot bought at the price goes first, then the one that came in first.
        left, basis, more = [], Decimal(0), sum(sold)
        for units, each, label, day in sorted(bought, key=lambda lot: lot[1] != price):
            took = min(units, more)
            more, basis = more - took, basis + took * each
            left += [(units - took, each, label or "", day)] if units > took else []
        income = cost if vest else (cost * draw.choice([0, 15, 40]) / 100).quantize(Decimal("0.01"))
        fetched, gain = sum(sold) * price, sum(sold) * price - basis
        settled = "Expenses:Taxes" if vest else "Assets:Cash"
        money = [("Income:Vests", -income)] if income else []
        if not vest and draw.random() < 0.5:
            money += [(settled, fetched - (cost - income))]
        else:
            money += [("Assets:Purchases", income - cost)] if cost > income else []
            money += [(settled, fetched)]
        others = [f"{account} {_usd(amount)}" for account, amount in money if amount]
        words = draw.random()
        if words < 0.3:
            others[-1] = others[-1].split()[0]
        elif gain and words < 0.7:
            others += [draw.choice([f"Income:Gains {_usd(-gain)}", "Income:Gains"])]
        given = [
            f"Assets:Broker -{units} ACME {draw.choice(['{}', '{}', '{USD}'])} "
            f"{draw.choice([f'@ {price}', f'@@ {units * price}'])} USD"
            for units in sold
        ]
        brought = []
        for n, each, label, day in bought:
            spec = [f"{each} USD", *([] if day == DAY else [day]), *([f'"{label}"'] if label else [])]
            brought.append(f"Assets:Broker {n} ACME {{{', '.join(spec)}}}")
        postings = [*given, *others]
        draw.shuffle(postings)
        postings = [*brought, *postings] if draw.random() < 0.5 else [*postings, *brought]

        lines, warnings = _add(ledger, *postings)

        assert warnings == [], (postings, warnings)
        if lines:
            assert len(_commands(lines)) == 2, (postings, lines)
            _follow(ledger, lines)
            told += 1
        held = sorted((int(n), Decimal(str(each)), label or "", day) for n, each, day, label in _lots(ledger))
        assert held == sorted(left), (turn, postings, lines)
        assert abs(_taken_in(ledger, "Income:Gains") + gain) <= Decimal("0.01"), (turn, postings, lines)
        assert -_taken_in(ledger, "Income:Vests") == income, postings
    assert 30 < told < 60  # Most, and not those that went at their cost or state the gain.
