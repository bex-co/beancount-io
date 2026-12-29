"""A split of several lots, typed as the broker states it, is told what to write and never ends in an error (w1/783).

A broker's statement gives new units to four to nine digits. At 4 for 3, 7 and 26 ACME are 9.333333 and 34.666667:
exactly 6.99999975 and 26.00000025 of the 33 old ones. The 0.00000025 over was read as a part of the first lot, whose
new units rounded to nothing, and the write ended in `DivisionByZero`. What is told is followed here as printed, and
judged by a Beancount load of its own: each lot keeps its date and what it cost, and no posting is for such a sliver.
"""

from __future__ import annotations

import json
import random
import re
from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal
from fractions import Fraction
from pathlib import Path
from typing import Any

import pytest

from bea_engine import protocol
from bea_engine.ledger import adding, appending, updating
from tests.test_customer_return_lot_hint import IMPORTER, _posted, _row, _told_rows
from tests.test_engine_helper import run_engine
from tests.test_uncosted_sale_refused import _bea

MAR, MAY, JUL = "2023-03-12", "2023-05-15", "2023-07-14"
SEVEN, TWENTY_SIX, FIVE = ("7", "110.20", MAR), ("26", "26.77", MAY), ("5", "31.10", JUL)
TWO = [SEVEN, TWENTY_SIX]
OUT = ["Assets:Broker -7 ACME {110.20 USD}", "Assets:Broker -26 ACME {26.77 USD}"]
ALL = "Assets:Broker -33 ACME {}"
NEW = [
    f"Assets:Broker 9.333333 ACME {{{{771.40 USD, {MAR}}}}}",
    f"Assets:Broker 34.666667 ACME {{{{696.02 USD, {MAY}}}}}",
]
WRITTEN = [
    [f"Assets:Broker 8.333333 ACME {{82.65 USD, {MAR}}}", f"Assets:Broker 1 ACME {{82.65002755 USD, {MAR}}}"],
    [f"Assets:Broker 33.666667 ACME {{20.07 USD, {MAY}}}", f"Assets:Broker 1 ACME {{20.32999331 USD, {MAY}}}"],
]
FOUR_FOR_THREE = {MAR: ("9.333333", "771.40"), MAY: ("34.666667", "696.02")}
INVALID = "The change would leave the ledger invalid; nothing was written."

Lot = tuple[str, str, str]


def _ledger(folder: Path, *lots: Lot, booking: str = "", currency: str = "USD", more: str = "") -> Path:
    (folder / ".git").mkdir(parents=True, exist_ok=True)
    ledger = folder / "main.bean"
    method = f' "{booking}"' if booking else ""
    names = (f"Assets:Broker{method}", "Assets:Other", "Assets:Cash", "Income:Gains")
    opens = "".join(f"2023-01-01 open {name}\n" for name in names)
    buys = (_posted(day, '"Buy"', f"Assets:Broker  {n} ACME {{{at} {currency}}}", "Assets:Cash") for n, at, day in lots)
    ledger.write_text(f'option "operating_currency" "{currency}"\n{opens}{"".join(buys)}{more}')
    return ledger


def _write(ledger: Path, *legs: str) -> None:
    appending.answer(ledger, _posted("2024-12-02", '"Split"', *legs))


def _told(ledger: Path, *legs: str) -> str:
    before = ledger.read_text()
    with pytest.raises(protocol.EngineError) as refused:
        _write(ledger, *legs)
    assert ledger.read_text() == before
    return " ".join([str(refused.value), *refused.value.details])


def _held(ledger: Path) -> dict[str, tuple[Decimal, Decimal]]:
    """The units and the cost of each day's lots, as Beancount itself loads the ledger."""
    from beancount import loader
    from beancount.core.data import Transaction

    entries, errors, _ = loader.load_file(str(ledger))
    assert not errors, errors
    held: dict[str, tuple[Decimal, Decimal]] = {}
    for entry in entries:
        for leg in entry.postings if isinstance(entry, Transaction) else ():
            if leg.account == "Assets:Broker":
                units, cost = held.get(str(leg.cost.date), (Decimal(0), Decimal(0)))
                held[str(leg.cost.date)] = units + leg.units.number, cost + leg.units.number * leg.cost.number
    return {day: held[day] for day in sorted(held) if held[day][0]}


def _lots(ledger: Path) -> dict[str, tuple[str, str]]:
    """`_held` to read: the units, and the cost to the cent."""
    held = _held(ledger).items()
    return {day: (f"{units.normalize():f}", f"{cost.quantize(Decimal('0.01')):f}") for day, (units, cost) in held}


def _quoted(text: str) -> list[str]:
    return re.findall(r"'([^']*)'", text)


def _followed(legs: list[str], said: str) -> list[str]:
    """The entry with what a refusal prints in the place of the postings that it names."""
    quotes = r"'[^']*'(?:(?:, | and )'[^']*')*"
    if split := re.search(rf"For a split, name (?:the|each) lot on [^:]* on the new ones: ({quotes})\.", said):
        return _quoted(split[1])  # It gives all of the old and the new units.
    new: dict[int, list[str]] = {}
    for posting, lots in re.findall(rf"The posting ('[^']*') costs .*? sum to the total: ({quotes})\.", said):
        new[legs.index(_quoted(posting)[0])] = _quoted(lots)
    if first := re.search(rf"were acquired on .*? Write (?:the posting|it as)[^:]*: ({quotes})\.", said):
        undated = (at for at, leg in enumerate(legs) if not re.search(r" -| 0 |\d{4}-\d\d-\d\d", leg))
        new[next(undated)] = _quoted(first[1])
    for number, lots in re.findall(rf"Posting (\d+) leaves its lot's date out too: write ({quotes})\.", said):
        new[int(number) - 1] = _quoted(lots)
    assert new, said
    return [leg for at, typed in enumerate(legs) for leg in new.get(at, [typed])]


def _settled(ledger: Path, *legs: str) -> list[str]:
    """What is written in the end, where each refusal is followed as printed; at once if there is none."""
    postings = list(legs)
    for _ in range(4):
        try:
            _write(ledger, *postings)
        except protocol.EngineError as refused:
            postings = _followed(postings, " ".join([str(refused), *refused.details]))
        else:
            return postings
    raise AssertionError(postings)


# The entries of the note.


@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
def test_each_lot_as_the_broker_states_it_is_told_the_two_lots_that_balance(tmp_path: Path, json_output: bool) -> None:
    ledger = _ledger(tmp_path, *TWO, booking="FIFO")
    before = ledger.read_text()
    flags = [part for leg in [*OUT, *NEW] for part in ("-p", leg)]
    mode = ["--json"] if json_output else []

    told = _bea(tmp_path, *mode, "--file", str(ledger), "add", "transaction", "Split", "--date", "2024-12-02", *flags)

    assert told.returncode == 1, told.stdout + told.stderr
    dust = "Proposed append (not written): Transaction does not balance: (-0.0000000000000000000000001 USD)"
    hints = [
        f"The posting '{leg}' costs {cost} USD for {units} ACME, and {cost} / {units} does not end, so Beancount's "
        f"cost per unit, kept to 28 digits ({each} USD), misses the total by {off} USD. Write it as two lots whose "
        f"costs sum to the total: '{lots[0]}', '{lots[1]}'."
        for leg, lots, cost, units, each, off in zip(
            NEW,
            WRITTEN,
            ["771.40", "696.02"],
            ["9.333333", "34.666667"],
            ["82.65000295178581970663641809", "20.07749980694711724089310345"],
            ["0.0000000000000000000000000", "0.0000000000000000000000001"],
            strict=True,
        )
    ]
    if json_output:
        error = json.loads(told.stderr)["error"]
        assert (error["category"], error["message"], error["details"]) == ("validation", INVALID, [dust, *hints])
    else:
        assert " ".join(told.stderr.split()) == f"Error: {INVALID} {dust} {' '.join(hints)}"
    assert ledger.read_text() == before

    assert _settled(ledger, *OUT, *NEW) == [*OUT, *WRITTEN[0], *WRITTEN[1]]
    assert _lots(ledger) == FOUR_FOR_THREE


def _new(*parts: tuple[str, str]) -> list[str]:
    return [f"Assets:Broker {units} ACME {cost}" for units, cost in parts]


BY_TWELVE = {MAR: ("0.583333", "771.40"), MAY: ("2.166667", "696.02")}
THREE = [*TWO, FIVE]
OF_THREE = {MAR: ("4.67", "771.40"), MAY: ("17.33", "696.02"), JUL: ("3.33", "155.50")}


@pytest.mark.parametrize("booking", ["", "FIFO", "LIFO", "HIFO", "NONE"])
@pytest.mark.parametrize(
    ("lots", "legs", "held"),
    [
        (TWO, [*OUT, *_new(("9.333333", "{{771.40 USD}}"), ("34.666667", "{{696.02 USD}}"))], FOUR_FOR_THREE),
        # What each unit costs, rounded as well.
        (TWO, [*OUT, *_new(("9.333333", "{82.65 USD}"), ("34.666667", "{20.08 USD}"))], FOUR_FOR_THREE),
        (
            TWO,
            [*OUT, *_new(("0.583333", f"{{1322.40 USD, {MAR}}}"), ("2.166667", f"{{321.24 USD, {MAY}}}"))],
            BY_TWELVE,
        ),
        (
            TWO,
            [*OUT, *_new(("0.583333", f"{{{{771.40 USD, {MAR}}}}}"), ("2.166667", f"{{{{696.02 USD, {MAY}}}}}"))],
            BY_TWELVE,
        ),
        # The units say which lot is behind a posting, in whichever order they are.
        (TWO, [*OUT, *_new(("34.666667", "{}"), ("9.333333", "{}"))], FOUR_FOR_THREE),
        # Cut instead of rounded, so that one of them is a digit off.
        (TWO, [*OUT, *_new(("34.666666", "{}"), ("9.333333", "{}"))], FOUR_FOR_THREE | {MAY: ("34.666666", "696.02")}),
        (
            THREE,
            [
                *OUT,
                "Assets:Broker -5 ACME {31.10 USD}",
                *_new(("4.67", "{{771.40 USD}}"), ("17.33", "{}"), ("3.33", "{{155.50 USD}}")),
            ],
            OF_THREE,
        ),
    ],
    ids=["totals", "per-unit", "1-for-12-per-unit", "1-for-12", "blank-turned", "cut", "three-lots"],
)
def test_what_is_told_writes_and_keeps_each_lot(
    tmp_path: Path, booking: str, lots: list[Lot], legs: list[str], held: dict[str, tuple[str, str]]
) -> None:
    ledger = _ledger(tmp_path, *lots, booking=booking)
    if booking == "NONE":  # It finds no lot by its cost alone.
        for _, cost, day in lots:
            legs = [leg.replace(f"{{{cost} USD}}", f"{{{cost} USD, {day}}}") for leg in legs]

    written = _settled(ledger, *legs)

    assert _lots(ledger) == held
    new = [leg for leg in written if " -" not in leg]
    assert len(new) <= 2 * len(lots), new


@pytest.mark.parametrize("booking", ["", "FIFO", "LIFO", "HIFO"])
@pytest.mark.parametrize(
    "new",
    [
        NEW,
        _new(("34.666667", f"{{{{696.02 USD, {MAY}}}}}"), ("9.333333", f"{{{{771.40 USD, {MAR}}}}}")),
        _new(("9.333333", "{{771.40 USD}}"), ("34.666667", "{{696.02 USD}}")),
        _new(("9.333333", "{}"), ("34.666667", "{}")),
        _new(("44", "{}")),
        _new(("44", "{{1467.42 USD}}")),
    ],
    ids=["dated", "turned", "totals", "blank", "in-one", "in-one-at-a-total"],
)
def test_the_old_units_may_be_one_posting(tmp_path: Path, booking: str, new: list[str]) -> None:
    ledger = _ledger(tmp_path, *TWO, booking=booking)
    _settled(ledger, ALL, *new)
    assert _lots(ledger) == FOUR_FOR_THREE


@pytest.mark.parametrize("new", [NEW, _new(("34.666667", "{}"), ("9.333333", "{}"))], ids=["dated", "blank-turned"])
def test_the_old_units_may_leave_one_lot_in_two_postings(tmp_path: Path, new: list[str]) -> None:
    ledger = _ledger(tmp_path, *TWO, booking="FIFO")
    _settled(ledger, "Assets:Broker -5 ACME {}", "Assets:Broker -28 ACME {}", *new)
    assert _lots(ledger) == FOUR_FOR_THREE


def test_the_lot_that_leaves_first_may_leave_in_two_postings(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, ("13", "394.03", MAR), ("34", "12.37", MAY), booking="LIFO")
    old = ["Assets:Broker -13 ACME {}", "Assets:Broker -34 ACME {}"]
    written = _settled(ledger, *old, *_new(("0.684210526", "{}"), ("1.789473684", "{}")))
    assert len(written) == 6, written
    assert _lots(ledger) == {MAR: ("0.684210526", "5122.39"), MAY: ("1.789473684", "420.58")}


def test_units_bought_beside_a_split_whose_lot_leaves_in_two_postings_end_in_no_error(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, *TWO, booking="FIFO")
    old = [f"Assets:Broker -{units} ACME {{110.20 USD}}" for units in ("5", "2")]
    legs = [*old, OUT[1], *_new(("9.333333", "{}"), ("34.666667", "{}"), ("5", "{999.00 USD, 2023-09-09}"))]
    settled = _followed(legs, _told(ledger, *legs))
    assert "Transaction does not balance: (4995.00 USD)" in _told(ledger, *settled)
    _write(ledger, *settled, "Assets:Cash -4995.00 USD")
    assert _lots(ledger) == FOUR_FOR_THREE | {"2023-09-09": ("5", "4995.00")}


@pytest.mark.parametrize("booking", ["", "FIFO", "LIFO", "HIFO", "NONE"])
def test_a_lot_that_does_not_split_gives_no_sliver(tmp_path: Path, booking: str) -> None:
    ledger = _ledger(tmp_path, ("5", "99.99", "2023-01-20"), *TWO, booking=booking)

    written = _settled(ledger, "Assets:Broker -7 ACME {}", "Assets:Broker -26 ACME {}", *NEW)

    assert [leg for leg in written if " -" not in leg] == [*WRITTEN[0], *WRITTEN[1]]
    assert _lots(ledger) == {"2023-01-20": ("5", "499.95"), **FOUR_FOR_THREE}


@pytest.mark.parametrize("booking", ["FIFO", "LIFO", "HIFO"])
@pytest.mark.parametrize("turned", [False, True], ids=["in-order", "turned"])
def test_units_tell_lots_apart_that_a_rounded_cost_does_not(tmp_path: Path, booking: str, turned: bool) -> None:
    # 10.01 and 10.02 at 4 for 3 are 7.5075 and 7.515: to the cent, either posting could be of either lot.
    ledger = _ledger(tmp_path, ("7", "10.01", MAR), ("26", "10.02", MAY), booking=booking)
    new = _new(("9.333333", "{7.51 USD}"), ("34.666667", "{7.52 USD}"))[:: -1 if turned else 1]
    written = _settled(ledger, ALL, *new)
    assert len(written) == 5, written
    assert _lots(ledger) == {MAR: ("9.333333", "70.07"), MAY: ("34.666667", "260.52")}


@pytest.mark.parametrize("turned", [False, True], ids=["in-order", "turned"])
def test_units_tell_lots_apart_that_cost_the_same_to_the_cent(tmp_path: Path, turned: bool) -> None:
    lots = [("7", "0.0720", MAR), ("26", "0.0692", MAY), ("5", "0.0725", JUL)]
    ledger = _ledger(tmp_path, *lots, booking="HIFO")
    new = _new(*((units, "{0.05 USD}") for units in ("9.333333", "34.666667", "6.666667")))[:: -1 if turned else 1]
    written = _settled(ledger, "Assets:Broker -38 ACME {}", *new)
    assert len(written) == 7, written
    assert _lots(ledger) == {MAR: ("9.333333", "0.50"), MAY: ("34.666667", "1.80"), JUL: ("6.666667", "0.36")}


@pytest.mark.parametrize(
    ("booking", "old"),
    [
        ("FIFO", [ALL]),
        ("FIFO", OUT),
        ("", ["Assets:Broker -7 ACME {}", "Assets:Broker -26 ACME {}"]),
        ("NONE", [f"Assets:Broker -7 ACME {{110.20 USD, {MAR}}}", f"Assets:Broker -26 ACME {{26.77 USD, {MAY}}}"]),
    ],
    ids=["one", "each", "strict", "none"],
)
@pytest.mark.parametrize("turned", [False, True], ids=["in-order", "turned"])
@pytest.mark.parametrize(
    ("costs", "says"),
    [
        (("{{771.1245 USD}}", "{{696.2955 USD}}"), "9.33 ACME come to 771.1245 USD"),
        (("{{771.1245 USD}}", "{}"), "9.33 ACME come to 771.1245 USD"),
        (("{82.6500000 USD}", "{20.0835160 USD}"), "9.33 ACME at 82.6500000 USD come to 771.1245"),
    ],
    ids=["totals", "one-total", "per-unit"],
)
def test_a_cost_worked_out_from_rounded_units_gives_no_sliver(
    tmp_path: Path, booking: str, old: list[str], costs: tuple[str, str], says: str, turned: bool
) -> None:
    # 9.33 at 82.65, and the rest of 1467.42: 6.9975 and 0.0025 of the first lot cost that, but the first is of it all.
    ledger = _ledger(tmp_path, *TWO, booking=booking)
    legs = [*old, *_new(("9.33", costs[0]), ("34.67", costs[1]))[:: -1 if turned else 1]]

    said = _told(ledger, *legs)

    assert says in said
    assert "not the 771.40 USD the" in said
    written = _settled(ledger, *legs)
    assert len(written) == len(old) + 4, written
    assert _lots(ledger) == {MAR: ("9.33", "771.40"), MAY: ("34.67", "696.02")}


def test_so_it_does_for_a_lot_that_holds_less_than_its_units_come_to(tmp_path: Path) -> None:
    # 0.0663 is 0.4641 at 1 for 7, and its total what that costs, with the 0.0005 that the other posting is short of.
    ledger = _ledger(tmp_path, ("59", "178.62", MAR), ("0.4646", "89.43", MAY), booking="NONE")
    new = _new(("0.0663", "{{41.638478 USD}}"), ("8.4285", f"{{{{10538.4907 USD, {MAR}}}}}"))
    written = _settled(ledger, "Assets:Broker -59 ACME {}", "Assets:Broker -0.4646 ACME {}", *new)
    assert len(written) == 6, written
    assert _lots(ledger) == {MAR: ("8.4285", "10538.58"), MAY: ("0.0663", "41.55")}


def test_a_posting_of_two_lots_leaves_none_of_the_third(tmp_path: Path) -> None:
    lots = [("240.61", "184.34", MAR), ("29.51", "102.35", MAY), ("2.4608", "272.16", JUL)]
    ledger = _ledger(tmp_path, *lots, booking="NONE")
    _settled(ledger, "Assets:Broker -272.5808 ACME {}", *_new(("405.19", f"{{{MAR}}}"), ("3.69", f"{{{JUL}}}")))
    assert _lots(ledger) == {MAR: ("360.923908", "44354.05"), MAY: ("44.266092", "3020.35"), JUL: ("3.69", "669.73")}


def test_a_date_that_is_typed_stays_though_the_units_are_those_of_the_other_lot(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, *TWO, booking="FIFO")
    typed = f"Assets:Broker 9.333333 ACME {{{MAY}}}"
    written = _settled(ledger, ALL, typed, "Assets:Broker 34.666667 ACME {}")
    assert written[1] == typed
    assert _lots(ledger) == {MAR: ("9.333333333333", "771.40"), MAY: ("34.666666666667", "696.02")}


def test_units_further_off_than_rounding_puts_them_leave_a_part_of_a_lot(tmp_path: Path) -> None:
    # 9.35 is two digits from 9.33: 0.0125 of the other lot is behind it, not a part that rounding made.
    ledger = _ledger(tmp_path, *TWO, booking="FIFO")
    _settled(ledger, ALL, *_new(("9.35", "{}"), ("34.65", "{}")))
    assert _lots(ledger) == {MAR: ("9.33333333", "771.40"), MAY: ("34.66666667", "696.02")}


TINY = [("0.09643137", "57102.62", MAR), ("0.00000231", "38299.07", MAY), ("0.00000109", "41149.53", JUL)]


@pytest.mark.parametrize(
    ("booking", "lots", "old", "new", "held"),
    [
        (
            "",
            [("57", "334.31", MAR), ("0.6466", "158.34", MAY)],
            ["-57 ACME {334.31 USD}", "-0.6466 ACME {158.34 USD}"],
            ["85.500", "0.970"],
            {MAR: ("85.5", "19055.67"), MAY: ("0.97", "102.38")},
        ),
        (
            "",
            [("287.34", "179.89", MAR), ("56.980", "379.83", MAY), ("2.6773", "396.53", JUL)],
            ["-346.9973 ACME {}"],
            ["383.12", "75.973", "3.57"],
            {MAR: ("383.12", "51689.59"), MAY: ("75.973", "21642.71"), JUL: ("3.57", "1061.63")},
        ),
        (
            "NONE",
            TINY,
            [f"-{units} ACME {{{cost} USD, {day}}}" for units, cost, day in TINY],
            ["0.16071895", "0.00000385", "0.00000182"],
            {MAR: ("0.16071895", "5506.48"), MAY: ("0.00000385", "0.09"), JUL: ("0.00000182", "0.04")},
        ),
    ],
    ids=["two", "three", "coins"],
)
def test_no_posting_is_left_without_a_lot(  # noqa: PLR0913 - one split each
    tmp_path: Path, booking: str, lots: list[Lot], old: list[str], new: list[str], held: dict[str, tuple[str, str]]
) -> None:
    # Taken as typed, the last posting stands for a hair more than is left once those before it took their whole lots.
    ledger = _ledger(tmp_path, *lots, booking=booking)
    _settled(ledger, *(f"Assets:Broker {leg}" for leg in old), *_new(*((units, "{}") for units in new)))
    assert _lots(ledger) == held


def test_a_posting_takes_what_is_left_of_a_lot_whose_size_it_is(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, ("10", "10.00", MAR), ("12", "20.00", MAY), ("5", "30.00", JUL), booking="FIFO")
    new = _new(("1.333333", "{{80.00 USD}}"), ("2.666667", "{}"), ("5.000000", "{}"))
    written = _settled(ledger, "Assets:Broker -27 ACME {}", *new)
    assert [leg.split()[1] for leg in written if MAY in leg] == ["1.333333", "2.666667"]
    assert len(written) == 7, written
    assert _lots(ledger) == {
        MAR: ("3.333333333333", "100.00"),
        MAY: ("4", "240.00"),
        JUL: ("1.666666666667", "150.00"),
    }


def test_lots_of_one_size_keep_the_dates_that_a_posting_does_not_name(tmp_path: Path) -> None:
    lots = [("7", "110.20", MAR), ("7", "26.77", MAY), ("5", "31.10", JUL)]
    ledger = _ledger(tmp_path, *lots)
    legs = [f"Assets:Broker -{units} ACME {{}}" for units, _, _ in lots]
    legs += _new(("9.333333", "{}"), ("6.666667", "{}"), ("9.333333", f"{{{MAR}}}"))
    assert "The new units are dated" not in _told(ledger, *legs)
    _settled(ledger, *legs)
    assert _lots(ledger) == {MAR: ("9.333333", "771.40"), MAY: ("9.333333", "187.39"), JUL: ("6.666667", "155.50")}


@pytest.mark.parametrize(
    ("booking", "says"), [("", 'Ambiguous matches for "-7 ACME {}"'), ("FIFO", "Not enough lots to reduce")]
)
def test_more_old_units_than_are_held_are_no_split_of_the_lots(tmp_path: Path, booking: str, says: str) -> None:
    # The 0.002 over is within what new units to two digits leave open, but nothing holds it.
    ledger = _ledger(tmp_path, *TWO, booking=booking)
    old = ["Assets:Broker -7 ACME {}", "Assets:Broker -26.002 ACME {}"]
    said = _told(ledger, *old, *_new(("9.33", "{}"), ("34.67", "{}")))
    assert says in said
    assert "For a split" not in said


COINS = [("26.663", "354.42", MAR), ("3.8698", "26.61", MAY)]
OF_COINS = [("2.96", f"{{{{9449.90 USD, {MAR}}}}}"), ("0.42", f"{{{{102.975378 USD, {MAY}}}}}")]


@pytest.mark.parametrize(
    ("booking", "lots", "new", "held"),
    [
        (
            "",
            [("56", "43.47", MAR), ("0.5315", "289.13", MAY), ("0.2747", "249.39", JUL)],
            [("3.11", f"{{{MAR}}}"), ("0.02", f"{{{MAY}}}"), ("0.01", f"{{{JUL}}}")],
            {MAR: ("3.11", "2434.32"), MAY: ("0.02", "153.67"), JUL: ("0.01", "68.51")},
        ),
        ("", COINS, OF_COINS, {MAR: ("2.96", "9449.90"), MAY: ("0.42", "102.98")}),
        ("LIFO", COINS, OF_COINS, {MAR: ("2.96", "9449.90"), MAY: ("0.42", "102.98")}),
    ],
    ids=["dates", "a-total-to-the-cent", "the-last-lot-first"],
)
def test_units_to_two_digits_give_no_sliver(
    tmp_path: Path, booking: str, lots: list[Lot], new: list[tuple[str, str]], held: dict[str, tuple[str, str]]
) -> None:
    ledger = _ledger(tmp_path, *lots, booking=booking)
    old = [f"Assets:Broker -{units} ACME {{}}" for units, _, _ in lots]
    written = _settled(ledger, *old, *_new(*new))
    assert len(written) <= 3 * len(lots), written
    assert _lots(ledger) == held


# What is a sliver, and what is a lot.


@pytest.mark.parametrize(
    ("lots", "legs", "held"),
    [
        # A coin bought for a few cents, behind one posting: it had been left out, and its 0.04 USD with it.
        (
            [("1.92126083", "31000.00", MAR), ("0.00000088", "40000.00", MAY)],
            ["Assets:Broker -1.92126171 ACME {}", "Assets:Broker 3.84252342 ACME {}"],
            {MAR: ("3.84252166", "59559.09"), MAY: ("0.00000176", "0.04")},
        ),
        # The shares that dividends bought, each typed to the digits that the broker prints.
        (
            [("58", "10.00", MAR), ("0.9097", "11.00", MAY), ("0.2238", "12.00", JUL)],
            ["Assets:Broker -59.1335 ACME {}", *_new(("3.625", "{}"), ("0.0569", "{}"), ("0.0140", "{}"))],
            {MAR: ("3.625", "580.00"), MAY: ("0.0569", "10.01"), JUL: ("0.014", "2.69")},
        ),
        # One that is too small for units of its own goes with the posting that is short of it.
        (
            [("30", "10.00", MAR), ("20", "20.00", MAY), ("0.0012", "15.00", JUL)],
            ["Assets:Broker -50.0012 ACME {}", *_new(("1.50", "{}"), ("1.00", "{}"))],
            None,
        ),
        # Two lots of a hundred-millionth, neither the other's rounding.
        (
            [("0.00000003", "31000.00", MAR), ("0.00000005", "40000.00", MAY)],
            ["Assets:Broker -0.00000008 ACME {}", *_new(("0.00000006", "{}"), ("0.00000010", "{}"))],
            {MAR: ("0.00000006", "0.00"), MAY: ("0.0000001", "0.00")},
        ),
    ],
    ids=["coin-dust", "dividends", "too-small", "satoshis"],
)
def test_a_lot_however_small_stays_one(
    tmp_path: Path, lots: list[Lot], legs: list[str], held: dict[str, tuple[str, str]] | None
) -> None:
    ledger = _ledger(tmp_path, *lots, booking="FIFO")
    _settled(ledger, *legs)
    if held is not None:
        assert _lots(ledger) == held
        return
    costs = {day: cost for day, (_, cost) in _lots(ledger).items()}
    assert costs == {day: f"{Decimal(units) * Decimal(at):.2f}" for units, at, day in lots}


def test_a_lot_too_small_for_new_units_goes_with_the_posting_that_is_short_of_it(tmp_path: Path) -> None:
    lots = [("20", "20.00", MAR), ("30", "10.00", MAY), ("0.0012", "15.00", JUL)]
    ledger = _ledger(tmp_path, *lots, booking="FIFO")
    written = _settled(ledger, "Assets:Broker -50.0012 ACME {}", *_new(("1.00", "{}"), ("1.50", "{}")))
    assert written[1:] == [
        f"Assets:Broker 1.00 ACME {{{{400.00 USD, {MAR}}}}}",
        f"Assets:Broker 0.49994000 ACME {{200.00 USD, {MAY}}}",
        f"Assets:Broker 1 ACME {{200.0120000000 USD, {MAY}}}",
        f"Assets:Broker 0.00006000 ACME {{{{0.018000 USD, {JUL}}}}}",
    ]


@pytest.mark.parametrize(
    "costs",
    [(f"{{{{400.00 USD, {MAR}}}}}", f"{{{{300.018 USD, {MAY}}}}}"), ("{}", "{}"), ("{{400.00 USD}}", "{{300.02 USD}}")],
    ids=["dated", "blank", "totals"],
)
def test_so_it_does_where_booking_finds_no_lot(tmp_path: Path, costs: tuple[str, str]) -> None:
    ledger = _ledger(tmp_path, ("20", "20.00", MAR), ("30", "10.00", MAY), ("0.0012", "15.00", JUL))
    old = [f"Assets:Broker -{units} ACME {{}}" for units in ("20", "30", "0.0012")]
    written = _settled(ledger, *old, *_new(("1.00", costs[0]), ("1.50", costs[1])))
    assert f"Assets:Broker 0.0000600 ACME {{300.000000 USD, {JUL}}}" in written
    assert _lots(ledger) == {MAR: ("1", "400.00"), MAY: ("1.49994", "300.00"), JUL: ("0.00006", "0.02")}


def test_new_units_no_lot_is_split_into_end_in_the_words_of_beancount(tmp_path: Path) -> None:
    # To the digits of the old units, 0.4 of the new ones are none of them.
    ledger = _ledger(tmp_path, ("1000", "20.00", MAR), ("5", "10.00", MAY))
    old = ["Assets:Broker -1000 ACME {}", "Assets:Broker -5 ACME {}"]
    said = _told(ledger, *old, *_new(("2000.000001", "{}"), ("9.6", "{}"), ("0.4", "{}")))
    assert 'Ambiguous matches for "-1000 ACME {}"' in said


@pytest.mark.parametrize("turned", [False, True], ids=["in-order", "turned"])
def test_a_return_of_capital_on_the_day_of_the_split_keeps_the_dates(tmp_path: Path, turned: bool) -> None:
    ledger = _ledger(tmp_path, *TWO, booking="FIFO")
    new = _new(("9.33", "{{700.00 USD}}"), ("34.67", "{{600.00 USD}}"))[:: -1 if turned else 1]
    written = _settled(ledger, ALL, *new, "Assets:Cash 167.42 USD")
    assert len(written) == 6, written
    assert _lots(ledger) == {MAR: ("9.33", "700.00"), MAY: ("34.67", "600.00")}


def test_units_to_two_digits_say_which_lot_it_is_where_booking_finds_none(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, ("7.35", "110.20", MAR), ("26.8", "26.77", MAY))
    old = ["Assets:Broker -7.35 ACME {}", "Assets:Broker -26.8 ACME {}"]
    _settled(ledger, *old, *_new(("35.73", "{}"), ("9.8", "{}")))
    assert _lots(ledger) == {MAR: ("9.8", "809.97"), MAY: ("35.73", "717.44")}


def test_the_share_of_a_rounded_posting_that_costs_the_same_to_the_digit_is_no_sliver(tmp_path: Path) -> None:
    # 23.33333333 at 199.71 is what 13.999999998 of the 14 cost, and that is what 199.71 was worked out from.
    lots = [("14", "332.85", MAR), ("28", "39.99", MAY), ("6", "35.54", JUL)]
    ledger = _ledger(tmp_path, *lots, booking="HIFO")
    old = [f"Assets:Broker -{units} ACME {{}}" for units in ("28", "14", "6")]
    new = _new(("10.00000000", "{21.32 USD}"), ("46.66666667", "{23.99 USD}"), ("23.33333333", "{199.71 USD}"))

    written = _settled(ledger, *old, *new)

    units = [Decimal(leg.split()[1]) for leg in written if " -" not in leg]
    assert min(units) == 1, written
    assert _lots(ledger) == {
        MAR: ("23.33333333", "4659.90"),
        MAY: ("46.66666667", "1119.72"),
        JUL: ("10", "213.24"),
    }


@pytest.mark.parametrize(
    ("lots", "legs", "says"),
    [
        # 5 is all of 16 and 4, and 7 is all of the rest: that one new share is a wide last digit makes no difference.
        (
            [("16", "398.71", "2023-02-18"), ("4", "88.80", MAR), ("4", "334.47", "2023-04-12"), ("24", "20.00", MAY)],
            ["Assets:Broker -48 ACME {}", *_new(("5", "{}"), ("7", "{}"))],
            "Write it as 2 postings, one per lot, to keep their dates: "
            "'Assets:Broker 4 ACME {{6379.36 USD, 2023-02-18}}', 'Assets:Broker 1 ACME {{355.20 USD, 2023-03-12}}'. "
            "Posting 3 leaves its lot's date out too: write "
            "'Assets:Broker 1 ACME {{1337.88 USD, 2023-04-12}}', 'Assets:Broker 6 ACME {{480.00 USD, 2023-05-15}}'.",
        ),
        # Half of a lot each, though the first could take a whole one that is nearly as large.
        (
            [("12", "10.00", MAR), ("4", "20.00", MAY)],
            ["Assets:Broker -16 ACME {}", *_new(("2", "{}"), ("2", "{}"))],
            "Write the posting with the lot's date to keep it: 'Assets:Broker 2 ACME {{80.00 USD, 2023-03-12}}'. "
            "Posting 3 leaves its lot's date out too: write "
            "'Assets:Broker 1 ACME {{40.00 USD, 2023-03-12}}', 'Assets:Broker 1 ACME {{80.00 USD, 2023-05-15}}'.",
        ),
        # In the order they leave, though the units are those of the other lot each.
        (
            [("24", "10.00", MAR), ("18", "20.00", MAY)],
            ["Assets:Broker -42 ACME {}", *_new(("1.8", "{}"), ("2.4", "{}"))],
            "Write the posting with the lot's date to keep it: 'Assets:Broker 1.8 ACME {{180.00 USD, 2023-03-12}}'. "
            "Posting 3 leaves its lot's date out too: write "
            "'Assets:Broker 0.6 ACME {{60.00 USD, 2023-03-12}}', 'Assets:Broker 1.8 ACME {{360.00 USD, 2023-05-15}}'.",
        ),
        # So do those beside one that names its lot.
        (
            [("20", "10.00", MAR), ("30", "20.00", MAY), ("10", "30.00", JUL)],
            ["Assets:Broker -60 ACME {}", *_new(("1", "{}"), ("2", f"{{{MAR}}}"), ("3", "{}"))],
            "Write the posting with the lot's date to keep it: 'Assets:Broker 1 ACME {{200.00 USD, 2023-05-15}}'. "
            "Posting 4 leaves its lot's date out too: write "
            "'Assets:Broker 2 ACME {{400.00 USD, 2023-05-15}}', 'Assets:Broker 1 ACME {{300.00 USD, 2023-07-14}}'.",
        ),
        # A cost to the digits it had.
        (
            [("559.39", "151.25", MAR), ("4613.6", "207.25", MAY)],
            [
                "Assets:Broker -5172.99 ACME {}",
                *_new(("839.08500000", f"{{100.83 USD, {MAR}}}"), ("6920.40000000", f"{{138.17 USD, {MAY}}}")),
            ],
            "'Assets:Broker 6919.40000000 ACME {138.1666 USD, 2023-05-15}' and "
            "'Assets:Broker 1 ACME {138.627960000000 USD, 2023-05-15}'.",
        ),
    ],
    ids=["several-lots", "half-a-lot", "a-tenth", "beside-a-dated-one", "at-costs-per-unit"],
)
def test_units_that_are_exact_are_read_as_they_are(tmp_path: Path, lots: list[Lot], legs: list[str], says: str) -> None:
    assert says in _told(_ledger(tmp_path, *lots, booking="FIFO"), *legs)


# Costs that are rounded, and long numbers.


def test_costs_per_unit_that_are_rounded_leave_two_lots_told_what_each_cost(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, *TWO, booking="FIFO")
    legs = [
        *OUT,
        *_new(("9.3333", f"{{82.6503 USD, {MAR}}}"), ("34.6667", f"{{20.0775 USD, {MAY}}}")),
        "Assets:Cash -3 USD",
        "Income:Gains 3 USD",
    ]
    said = _told(ledger, *legs)
    assert "Transaction does not balance: (0.00071424 USD) For a split, name each lot on its old units and " in said
    assert "9.3333 ACME at 82.6503 USD come to 771.40004499 USD, not the 771.40 USD the old units cost" in said
    assert said.endswith(" Keep the other postings.")

    _write(ledger, *_followed(legs, said), *legs[-2:])
    assert _lots(ledger) == {MAR: ("9.3333", "771.40"), MAY: ("34.6667", "696.02")}


def test_a_posting_with_no_amount_beside_the_lots_takes_none_of_what_was_rounded(tmp_path: Path) -> None:
    # 47.75454 to the cent: the posting left open takes the 0.00454, and by its 28th digit misses it.
    ledger = _ledger(tmp_path, ("0.1270", "376.02", MAY), ("0.0164", "57.73", JUL))
    new = _new(("0.190500", f"{{{{47.75 USD, {MAY}}}}}"), ("0.024600", f"{{{{0.946772 USD, {JUL}}}}}"))
    legs = ["Assets:Broker -0.1270 ACME {376.02 USD}", "Assets:Broker -0.0164 ACME {57.73 USD}", "Assets:Cash", *new]
    said = _told(ledger, *legs)
    assert "Transaction does not balance: (0.0000000000000000000000000001 USD) For a split, name each lot on" in said
    assert said.endswith(" Keep the other postings.")

    _write(ledger, *_followed(legs, said), "Assets:Cash")
    assert _held(ledger) == {
        MAY: (Decimal("0.1905"), Decimal("47.75454")),
        JUL: (Decimal("0.0246"), Decimal("0.946772")),
    }


@pytest.mark.parametrize(
    ("booking", "legs"),
    [
        # Another cost than the lots had: nothing says that it was rounded.
        ("FIFO", [*OUT, *_new(("9.3333", f"{{80.00 USD, {MAR}}}"), ("34.6667", f"{{20.0775 USD, {MAY}}}"))]),
        # What else is there does not add up either.
        (
            "FIFO",
            [
                *OUT,
                *_new(("9.3333", f"{{82.6503 USD, {MAR}}}"), ("34.6667", f"{{20.0775 USD, {MAY}}}")),
                "Assets:Cash 9 USD",
            ],
        ),
        # One lot, whose cost was rounded by hand (w1/556).
        ("FIFO", [OUT[0], *_new(("9.3333", f"{{82.6503 USD, {MAR}}}"))]),
        # NONE booking takes such old units out of no lot that is held.
        ("NONE", [*OUT, *_new(("9.3333", f"{{82.6503 USD, {MAR}}}"), ("34.6667", f"{{20.0775 USD, {MAY}}}"))]),
    ],
    ids=["another-cost", "other-postings", "one-lot", "none-booking"],
)
def test_an_imbalance_that_is_no_rounded_cost_of_several_lots_keeps_its_words(
    tmp_path: Path, booking: str, legs: list[str]
) -> None:
    said = _told(_ledger(tmp_path, *TWO, booking=booking), *legs)
    bare = f"{INVALID} Proposed append (not written): Transaction does not balance: "
    assert re.fullmatch(re.escape(bare) + r"\([-.\d]+ USD\)", said)


def test_a_total_in_a_currency_of_large_numbers_is_told_the_two_lots_too(tmp_path: Path) -> None:
    # Of 12 digits before the point, a cost has fewer behind it, and what it misses by is more.
    lots = [("27", "9546850865", MAR), ("34", "2455095800", MAY)]
    ledger = _ledger(tmp_path, *lots, booking="FIFO", currency="IDR")
    old = [f"Assets:Broker -{units} ACME {{{cost} IDR}}" for units, cost, _ in lots]
    new = _new(("36.000000", f"{{{{257764973355 IDR, {MAR}}}}}"), ("45.333333", f"{{{{83473257200 IDR, {MAY}}}}}"))

    assert "Write it as two lots whose costs sum to the total: " in _told(ledger, *old, *new)

    _settled(ledger, *old, *new)
    assert _lots(ledger) == {MAR: ("36", "257764973355.00"), MAY: ("45.333333", "83473257200.00")}


def test_a_token_with_18_decimals_is_shared_out_and_costs_what_it_did(tmp_path: Path) -> None:
    # Beancount counts with 28 digits, and a cost to seven places times 18 decimals is longer.
    lots = [("17796971.685005536710000001", "0.0032", MAR), ("18115249.640431565010000003", "0.0026", MAY)]
    ledger = _ledger(tmp_path, *lots, booking="FIFO")

    written = _settled(
        ledger,
        "Assets:Broker -35912221.325437101720000004 ACME {}",
        "Assets:Broker 107736663.976311305160000012 ACME {}",
    )

    assert written[1:4] == [
        f"Assets:Broker 53390914 ACME {{0.0010666666 USD, {MAR}}}",
        f"Assets:Broker 0.055016610130000003 ACME {{0.001 USD, {MAR}}}",
        f"Assets:Broker 1 ACME {{0.0046297287073420000002 USD, {MAR}}}",
    ]
    assert _lots(ledger) == {
        MAR: ("53390915.055016610130000003", "56950.31"),
        MAY: ("54345748.921294695030000009", "47099.65"),
    }


def test_a_thousandth_of_them_is_shared_out_to_the_decimals_they_have(tmp_path: Path) -> None:
    lots = [("17796971.685005536710000001", "0.0032", MAR), ("18115249.640431565010000003", "0.0026", MAY)]
    ledger = _ledger(tmp_path, *lots, booking="FIFO")
    written = _settled(
        ledger, "Assets:Broker -35912221.325437101720000004 ACME {}", "Assets:Broker 35912.221325437101720000 ACME {}"
    )
    assert written[1:4] == [
        f"Assets:Broker 17795 ACME {{3.2000000000 USD, {MAR}}}",
        f"Assets:Broker 0.971685005536710000 ACME {{3.200 USD, {MAR}}}",
        f"Assets:Broker 1 ACME {{3.2000000000000000000032 USD, {MAR}}}",
    ]
    assert _lots(ledger) == {
        MAR: ("17796.97168500553671", "56950.31"),
        MAY: ("18115.24964043156501", "47099.65"),
    }


def test_fewer_of_them_cost_what_they_did_in_two_lots(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, ("4321.123456789012345678", "0.35", MAR), booking="FIFO")
    written = _settled(
        ledger, "Assets:Broker -4321.123456789012345678 ACME {}", "Assets:Broker 1234.606701939717813051 ACME {}"
    )
    assert written[1:] == [
        f"Assets:Broker 1233.606701939717813051 ACME {{1.2249 USD, {MAR}}}",
        f"Assets:Broker 1 ACME {{1.3483606701939717811301 USD, {MAR}}}",
    ]


def test_whole_coins_that_divide_evenly_are_one_posting_for_each_lot(tmp_path: Path) -> None:
    lots = [("1444219.276300184", "0.003504", MAR), ("7411178.193956608", "0.7995", MAY)]
    ledger = _ledger(tmp_path, *lots, booking="FIFO")
    said = _told(ledger, "Assets:Broker -8855397.470256792 ACME {}", "Assets:Broker 177107949.40513584 ACME {}")
    assert f"'Assets:Broker 28884385.52600368 ACME {{{{5060.544344155844736 USD, {MAR}}}}}'" in said


@pytest.mark.parametrize(
    ("lots", "new", "says"),
    [
        # 1 of 1,024 ends after 28 digits, but of what is left there are more than those.
        (
            [("1", "310.00", MAR), ("1023", "0.25", MAY)],
            "1234567.123456789012345678",
            ["1205.631956500770519869 ACME", "1233361.491500288241825809 ACME"],
        ),
        # Coins by the hundred trillion have fewer decimals that Beancount can count.
        (
            [("120000000000000.123456789", "0.0000000012", MAR), ("130000000000001.500000001", "0.0000000031", MAY)],
            "35714285714285.946208112",
            ["17142857142857.16049382658857 ACME", "18571428571428.78571428541143 ACME"],
        ),
    ],
    ids=["ends-late", "a-hundred-trillion"],
)
def test_coins_are_shared_out_to_the_digits_that_beancount_counts(
    tmp_path: Path, lots: list[Lot], new: str, says: list[str]
) -> None:
    ledger = _ledger(tmp_path, *lots, booking="FIFO")
    legs = [f"Assets:Broker -{sum(Decimal(units) for units, _, _ in lots)} ACME {{}}", f"Assets:Broker {new} ACME {{}}"]
    said = _told(ledger, *legs)
    for shared in says:
        assert f"USD over {shared}" in said
    _settled(ledger, *legs)
    assert [cost for _, cost in _lots(ledger).values()] == [f"{Decimal(n) * Decimal(at):.2f}" for n, at, _ in lots]


def test_a_total_over_such_units_is_told_the_third_lot_too(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, ("941670246.29", "0.0001", MAR), booking="FIFO")
    new = f"Assets:Broker 9416702.461996730378212640 ACME {{{{94167.024629 USD, {MAR}}}}}"
    said = _told(ledger, "Assets:Broker -941670246.29 ACME {}", new)
    assert "Write it as three lots whose costs sum to the total: " in said


def test_a_coin_that_costs_less_than_a_cent_is_not_told_that_it_is_free(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, ("3000000", "0.0011111", MAR), booking="FIFO")
    said = _told(ledger, "Assets:Broker -3000000 ACME {}", f"Assets:Broker 30000007 ACME {{{{3333.30 USD, {MAR}}}}}")
    lots = f"Assets:Broker 30000006 ACME {{0.000111 USD, {MAR}}}", f"Assets:Broker 1 ACME {{3.299334 USD, {MAR}}}"
    assert "'{}', '{}'.".format(*lots) in said


# What else ended in an arithmetic error, or in one of Python's.


def test_a_lot_moved_with_its_date_beside_a_small_purchase_is_written(tmp_path: Path) -> None:
    # Next to 1.25, the 0.00001 bought is so little that nothing seems left for it.
    ledger = _ledger(tmp_path, ("1.25", "31000.00", MAR), booking="FIFO")
    moved = f"1.25 ACME {{31000.00 USD, {MAR}}}"
    _write(
        ledger,
        "Assets:Broker -1.25 ACME {}",
        f"Assets:Other {moved}",
        "Assets:Other 0.00001 ACME {60000.00 USD}",
        "Assets:Cash -0.60 USD",
    )
    assert _held(ledger) == {}
    assert moved in ledger.read_text()


@pytest.mark.parametrize("new", [NEW, _new(("9.333333", "{}"), ("34.666667", "{}"))], ids=["dated", "blank"])
def test_a_posting_of_no_units_moves_nothing(tmp_path: Path, new: list[str]) -> None:
    ledger = _ledger(tmp_path, *TWO, FIVE, booking="FIFO")
    legs = [*OUT, "Assets:Broker 0 ACME {31.10 USD}", *new]
    assert _followed(legs, _told(ledger, *legs)) == [*OUT, legs[2], *WRITTEN[0], *WRITTEN[1]]


@pytest.mark.parametrize("booking", ["", "FIFO", "NONE"])
def test_a_total_cost_of_no_units_is_said_before_beancount_divides_by_them(tmp_path: Path, booking: str) -> None:
    ledger = _ledger(tmp_path, *TWO, FIVE, booking=booking)
    said = _told(ledger, *OUT, f"Assets:Broker 0 ACME {{{{155.50 USD, {JUL}}}}}", *NEW)
    assert "Assets:Broker holds zero units at a total cost" in said


@pytest.mark.parametrize("booking", ["", "FIFO"])
@pytest.mark.parametrize(
    ("old", "says"),
    [
        ("-7 AMCE {}", "books a new AMCE short"),
        ("-7 AMCE {110.20 USD}", "Transaction does not balance: (-0.00002755 USD)"),
        ("-7 AMCE", "Transaction does not balance"),
    ],
    ids=["blank", "cost", "bare"],
)
def test_a_split_of_what_is_not_held_is_none_of_a_lot(tmp_path: Path, booking: str, old: str, says: str) -> None:
    # A ticker misspelled.
    ledger = _ledger(tmp_path, *TWO, booking=booking)
    said = _told(ledger, f"Assets:Broker {old}", "Assets:Broker 9.333333 AMCE {82.65 USD}")
    assert says in said
    assert "For a split" not in said


def test_what_comes_back_with_a_posting_of_no_units_is_read_without_it(tmp_path: Path) -> None:
    # A return of capital: 50.00 USD of the 771.40 came back in cash.
    ledger = _ledger(tmp_path, *TWO)
    legs = ["Assets:Broker -7 ACME {}", f"Assets:Broker 7 ACME {{{{721.40 USD, {MAR}}}}}", "Assets:Cash 50.00 USD"]
    alone = _told(ledger, *legs)
    assert "as a return of capital does" in alone
    beside = _told(ledger, *legs, f"Assets:Broker 0 ACME {{26.77 USD, {MAY}}}")
    assert beside.replace(" Keep the other postings.", "") == alone.replace(" Keep the other postings.", "")


def test_a_split_with_cash_keeps_a_lot_that_rounds_to_nothing(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, ("45", "10.00", MAR), ("0.00000001", "12.00", MAY), booking="FIFO")
    said = _told(ledger, "Assets:Broker -45.00000001 ACME {}", "Assets:Broker 11 ACME {}", "Assets:Cash 3.00 USD")
    split = re.search(r"The split whole: ('.*?')\. Then the fraction sold: ", said)
    assert split is not None, said
    _write(ledger, *_quoted(split[1]))
    assert _held(ledger) == {
        MAR: (Decimal("11.2499999975"), Decimal(450)),
        MAY: (Decimal("0.0000000025"), Decimal("0.00000012")),
    }


def test_a_split_with_cash_whose_ratio_is_open_names_a_lot_of_a_hundred_millionth(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, ("14", "116.31", MAR), ("0.00000001", "12.00", MAY), booking="FIFO")
    said = _told(ledger, "Assets:Broker -14.00000001 ACME {}", "Assets:Broker 31 ACME {}", "Assets:Cash 9.00 USD")
    assert "UNITS is 14 and 0.00000001 times the split's ratio" in said


def _shop(folder: Path, units: str, cost: str, sold: str, money: str, currency: str) -> Path:
    (folder / ".git").mkdir()
    names = ('Assets:Stock "FIFO"', "Assets:Bank", "Income:Sales", "Income:Fees", "Expenses:COGS", "Expenses:Fees")
    opens = "".join(f"2023-01-01 open {name}\n" for name in names)
    bought = _posted(MAR, '"Buy"', f"Assets:Stock  {units} MUG {{{cost} {currency}}}", "Assets:Bank")
    sale = ["Expenses:COGS", f"Assets:Bank  {money} {currency}", f"Income:Sales  -{money} {currency}"]
    sale = [f"Assets:Stock  -{sold} MUG {{{cost} {currency}, {MAR}}}", *sale]
    ledger = folder / "main.bean"
    opens = f'option "operating_currency" "{currency}"\n{opens}'
    ledger.write_text(f"{opens}{bought}{_posted(MAY, '"Sale"', *sale)}")
    return ledger


def test_a_sale_and_a_return_for_the_same_money_name_the_lot_that_came_back(tmp_path: Path) -> None:
    ledger = _shop(tmp_path, "10", "3.50", "2", "20.00", "GBP")
    legs = [
        f"Assets:Stock -1 MUG {{3.50 GBP, {MAR}}}",
        "Assets:Stock 1 MUG {}",
        "Income:Sales -10.00 GBP",
        "Income:Sales 10.00 GBP",
        "Assets:Bank 0.00 GBP",
        "Expenses:COGS 0.00 GBP",
    ]
    said = _told(ledger, *legs)
    assert f"'Assets:Stock 1 MUG {{3.50 GBP, {MAR}}}'" in said


SOLD = ["Assets:Stock -400.123456789012345678 MUG {}", "Assets:Stock 50 MUG {}"]
BACK = f"'Assets:Stock 50 MUG {{40000000 IDR, {MAR}}}' for those that \"Sale\" took on {MAY}"


@pytest.mark.parametrize(
    ("legs", "says"),
    [
        (
            [*SOLD, "Assets:Bank 1000000000 IDR", "Income:Sales"],
            f"{BACK}, and 'Expenses:COGS 14004938271.56049382712000000 IDR'. ",
        ),
        (
            [*SOLD, "Assets:Bank 34000000000 IDR", "Income:Sales -20000000000 IDR"],
            f"{BACK}, and 'Expenses:COGS' with no amount.",
        ),
        (
            [
                *SOLD,
                "Assets:Bank 30000000000 IDR",
                "Income:Sales -30000000000 IDR",
                "Expenses:COGS 14004938271.56 IDR",
            ],
            f"{BACK}. ",
        ),
    ],
    ids=["at-a-loss", "at-its-margin", "typed"],
)
def test_a_market_day_of_tokens_priced_in_rupiah_is_told_its_lots(tmp_path: Path, legs: list[str], says: str) -> None:
    ledger = _shop(tmp_path, "900.123456789012345678", "40000000", "100", "5000000000", "IDR")
    assert says in _told(ledger, *legs)


def test_a_market_day_priced_in_a_coin_is_told_its_cost_in_figures(tmp_path: Path) -> None:
    ledger = _shop(tmp_path, "10", "0.00000020", "2", "0.00000050", "BTC")
    said = _told(
        ledger, "Assets:Stock -2 MUG {}", "Assets:Stock 1 MUG {}", "Assets:Bank 0.00000010 BTC", "Income:Sales"
    )
    assert "'Expenses:COGS 0.00000020 BTC'" in said


def test_a_return_with_a_fee_in_a_token_beside_rupiah_ends_in_no_arithmetic_error(tmp_path: Path) -> None:
    ledger = _shop(tmp_path, "900.123456789012345678", "40000000", "600.123456789012345678", "30000000000", "IDR")
    before = ledger.read_text()
    back = "Assets:Stock 400.123456789012345678 MUG {}"
    fee = ["Expenses:Fees 0.000000000000000001 ETH", "Assets:Bank -0.000000000000000001 ETH"]
    legs = [back, "Assets:Bank -20000000000 IDR", "Income:Sales 20100000000 IDR", "Income:Fees -100000000 IDR", *fee]
    lot = f"'Assets:Stock 400.123456789012345678 MUG {{40000000 IDR, {MAR}}}' for those that \"Sale\" took on {MAY}"
    assert lot in _told(ledger, *legs)

    _write(ledger, *legs[:2], "Income:Sales 20000000000 IDR", "Expenses:COGS -16004938271.56 IDR", *fee)
    assert back in " ".join(ledger.read_text().removeprefix(before).split())


# The other doors.


def _at(leg: str, total: str, day: str) -> dict[str, Any]:
    account, number, currency = leg.split()
    cost = {"number_total": total, "currency": "USD", "date": day}
    return {"account": account, "units": {"number": number, "currency": currency}, "cost": cost}


def test_a_row_is_told_the_same_and_partial_writes_the_others(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, *TWO, booking="FIFO")
    before = ledger.read_text()
    split = _row("2024-12-02", *OUT)
    split["postings"] += [
        _at("Assets:Broker 9.333333 ACME", "771.40", MAR),
        _at("Assets:Broker 34.666667 ACME", "696.02", MAY),
    ]
    paid = _row("2024-12-03", "Assets:Cash 5.00 USD", "Income:Gains -5.00 USD")

    told = " ".join(_told_rows(ledger, split, paid))
    assert all(f"sum to the total: '{lots[0]}', '{lots[1]}'." in told for lots in WRITTEN)
    assert ledger.read_text() == before

    with pytest.raises(protocol.LedgerError, match="Added 1 of 2 transactions") as raised:
        adding.answer(ledger, "transactions", {"rows": [split, paid], "partial": True})
    assert raised.value.result == {"written": 1, "written_rows": [1], "rejected_rows": [0]}
    assert "Income:Gains" in ledger.read_text().removeprefix(before)
    assert _lots(ledger) == {MAR: ("7", "771.40"), MAY: ("26", "696.02")}


def test_the_engine_is_told_the_same_of_a_text(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, *TWO, booking="FIFO")
    before = ledger.read_text()
    text = _posted("2024-12-02", '"Split"', *OUT, *NEW)
    told = run_engine("append", "--file", str(ledger), "--text", "-", stdin=text)
    assert all(f"sum to the total: '{lots[0]}', '{lots[1]}'." in told.stdout + told.stderr for lots in WRITTEN)
    assert ledger.read_text() == before


def test_an_import_is_told_the_same(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, *TWO, booking="FIFO")
    (tmp_path / "till.txt").write_text("split\n")
    legs = """        def at(total, year, month, day):
            return data.CostSpec(Decimal(0), Decimal(total), "USD", datetime.date(year, month, day), None, False)
        blank = data.CostSpec(MISSING, None, MISSING, None, None, False)
        costs = [("-33", blank), ("9.333333", at("771.40", 2023, 3, 12)), ("34.666667", at("696.02", 2023, 5, 15))]
        legs = [leg("Assets:Broker", number, "ACME")._replace(cost=cost) for number, cost in costs]
"""
    till = re.sub(r"        legs = .*?\n        meta", lambda _: f"{legs}        meta", IMPORTER, flags=re.S)
    till = till.replace("import datetime\n", "import datetime\n\nfrom beancount.core.number import MISSING\n")
    till = till.replace("Assets:Bank", "Assets:Broker")
    till = till.replace("datetime.date(2024, 1, 5)", "datetime.date(2024, 12, 2)")
    (tmp_path / "till_importer_783.py").write_text(till)
    (tmp_path / "import_config.py").write_text("from till_importer_783 import Till\n\nCONFIG = [Till()]\n")
    answer = _bea(tmp_path, "--file", str(ledger), "import", "till.txt", "--config", "import_config.py")
    told = " ".join((answer.stdout + answer.stderr).split())
    assert all(f"'{lots[0]}', '{lots[1]}'." in told for lots in WRITTEN), told


def test_an_update_to_such_a_split_changes_what_it_says(tmp_path: Path) -> None:
    # The cash gives it a tolerance, so Beancount takes it as typed.
    typed = _posted("2024-12-02", '"Split"', *OUT, *NEW, "Assets:Cash  1.00 USD", "Income:Gains  -1.00 USD")
    ledger = _ledger(tmp_path, *TWO, booking="FIFO", more=typed)
    assert _lots(ledger) == FOUR_FOR_THREE
    before = ledger.read_text()
    line = before[: before.index('2024-12-02 * "Split"')].count("\n") + 1
    changes = {"id": f"{ledger}:{line}", "narration": "4 for 3"}
    updating.answer(ledger, "transaction", changes, apply=True)
    assert ledger.read_text() == before.replace('"Split"', '"4 for 3"')


def test_one_that_the_ledger_holds_changes_nothing_for_the_next(tmp_path: Path) -> None:
    held = _posted("2024-06-03", '"Split"', *OUT, *WRITTEN[0], *WRITTEN[1])
    ledger = _ledger(tmp_path, *TWO, booking="FIFO", more=held)
    assert _lots(ledger) == FOUR_FOR_THREE
    _write(ledger, "Assets:Cash 5.00 USD", "Income:Gains -5.00 USD")

    # 5 for 3 of all that it left.
    _settled(ledger, "Assets:Broker -44 ACME {}", *_new(("15.555555", "{}"), ("57.777778", "{}")))
    assert _lots(ledger) == {MAR: ("15.555555", "771.40"), MAY: ("57.777778", "696.02")}


# Any split.


def _generated(seed: int) -> tuple[list[Lot], str, list[str], dict[str, tuple[Decimal, Decimal]]]:
    """Lots, how they are booked, a split of them all as a statement may give it, and what is held after it."""
    pick = random.Random(seed)
    new, old = pick.choice([(1, pick.randint(2, 30)), (1, 12), (3, 2), (4, 3), (5, 3), (7, 4), (2, 1), (21, 20)])
    decimals = pick.choice([0, 0, 0, 1, 4, 8, 18])
    lots, takes, held = [], [], {}
    digits, how = max(pick.randint(2, 9), decimals), pick.choice([ROUND_HALF_UP, ROUND_DOWN])
    form = pick.choice(["total", "total", "undated", "blank", "per unit"])
    for at in range(pick.choice([2, 2, 3])):
        units = Decimal(pick.randint(10**decimals, 60 * 10**decimals)).scaleb(-decimals)
        cost, day = Decimal(pick.randint(100, 40000) + at).scaleb(-2), f"2023-{3 + 2 * at:02d}-{pick.randint(10, 28)}"
        share = Fraction(units) * new / old
        came = (Decimal(share.numerator) / share.denominator).quantize(Decimal(1).scaleb(-digits), how)
        owed = (units * cost).quantize(Decimal(1).scaleb(-2 - decimals))
        each = (owed / came).quantize(Decimal("0.01"), ROUND_HALF_UP)
        lots.append((f"{units:f}", f"{cost:f}", day))
        cost_of = {"total": f"{{{{{owed:f} USD, {day}}}}}", "undated": f"{{{{{owed:f} USD}}}}", "blank": "{}"}
        takes.append(f"Assets:Broker {came:f} ACME {cost_of.get(form, f'{{{each:f} USD}}')}")
        held[day] = came, units * cost
    booking = pick.choice(["", "FIFO", "LIFO", "HIFO", "NONE"])
    gives = [f"Assets:Broker -{units} ACME {{{cost} USD, {day}}}" for units, cost, day in lots]
    if booking != "NONE" and pick.random() < 0.5:
        gives = [f"Assets:Broker -{sum(Decimal(units) for units, _, _ in lots):f} ACME {{}}"]
    if pick.random() < 0.3:
        pick.shuffle(takes)
    return lots, booking, [*gives, *takes], held


@pytest.mark.parametrize("start", range(0, 120, 20))
def test_any_split_writes_or_is_told_what_does(tmp_path: Path, start: int) -> None:
    for seed in range(start, start + 20):
        lots, booking, legs, held = _generated(seed)
        ledger = _ledger(tmp_path / str(seed), *lots, booking=booking)
        written = _settled(ledger, *legs)
        after = _held(ledger)
        assert after.keys() == held.keys(), (seed, legs, written)
        for day, (units, cost) in held.items():
            assert (after[day][0], abs(after[day][1] - cost) < Decimal("0.005")) == (units, True), (seed, legs, written)
