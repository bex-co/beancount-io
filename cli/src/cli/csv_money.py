"""Which number columns of a bank CSV with no header row hold its money.

Only the refusal that finds no header row reads this, for the positional
`--csv` line it prints (`cli.csv_mapper.first_transaction`); the import reads
the file by that line in the engine. A line that names the wrong column books
an account number or a balance as every row's amount, and one that names the
right column the wrong way round books purchases as money in, both with exit
0. So a column is named on evidence, and what the file leaves open is said
beside the line.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from itertools import combinations

#: An amount cell once its currency symbols, sign, accounting parentheses and
#: padding are off: digits, grouped or not, with an optional decimal part. Loose
#: on purpose: it only tells a transaction's value from a column's name.
_AMOUNT_CORE = re.compile(r"\d+(?:[.,'\u00a0 ]\d+)*")

#: A decimal part: one or two digits after the last separator (three read as grouping, `1,234`).
_DECIMAL_PART = re.compile(r"[.,]\d{1,2}$")

#: A comma that groups thousands, `1,234.56` or Indian `1,23,456`; any other is a decimal comma.
_COMMA_GROUPED = re.compile(r"(?:[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d?(?:,\d{2})*,\d{3})(?:\.\d+)?")


def _signed_amount(cell: str) -> str:
    return "".join(char for char in cell if unicodedata.category(char) != "Sc").strip()


def _amount_core(cell: str) -> str:
    return _signed_amount(cell).strip("+-\u2212()").strip()


def reads_as_amount(cell: str) -> bool:
    return _AMOUNT_CORE.fullmatch(_amount_core(cell)) is not None


def _reads_negative(cell: str) -> bool:
    """Whether an amount cell carries a minus: a sign before or after it, or accounting parentheses."""
    signed = _signed_amount(cell)
    return signed.startswith(("-", "\u2212", "(")) or signed.endswith("-")


def _column_numbers(cells: Sequence[str]) -> list[Decimal | None] | None:
    """A column's numbers, None for a blank cell; None for a column that holds anything else, or nothing.

    This only tells the columns apart: the import reads every cell itself, in the engine.
    """
    if not any(cells) or any(cell and not reads_as_amount(cell) for cell in cells):
        return None
    cores = [re.sub("[ '\u00a0]", "", _amount_core(cell)) for cell in cells]
    comma = any(("," in core and _COMMA_GROUPED.fullmatch(core) is None) or core.count(".") > 1 for core in cores)
    numbers: list[Decimal | None] = []
    for cell, core in zip(cells, cores, strict=True):
        if not cell:
            numbers.append(None)
            continue
        try:
            number = Decimal(core.replace(".", "").replace(",", ".") if comma else core.replace(",", ""))
        except InvalidOperation:
            return None
        numbers.append(number.copy_negate() if _reads_negative(cell) else number)
    return numbers


def _balance_steps(balance: Sequence[Decimal | None], changes: Sequence[Decimal]) -> tuple[int, int, int]:
    """How often a column, oldest record first, moved by the amounts, by their opposite, and by neither.

    A blank cell (a balance printed once a day) is passed over: the next step covers every amount since.
    """
    same = opposite = neither = 0
    previous: Decimal | None = None
    moved = Decimal(0)
    for figure, change in zip(balance, changes, strict=True):
        moved += change
        if figure is None:
            continue
        if previous is not None and (step := figure - previous) != moved:
            opposite += step == -moved
            neither += step != -moved
        elif previous is not None:
            same += bool(moved)
        previous, moved = figure, Decimal(0)
    return same, opposite, neither


@dataclass(frozen=True)
class Money:
    """The `--csv` part that names the money, as `amount=3` or `debit=3,credit=4`, and the columns it names.

    When no column stands out it is `amount=N`, and ``candidates`` are those
    that hold numbers. ``check`` is what the file leaves open, as sentences
    for the preview to settle. Columns count from 0.
    """

    spec: str
    columns: tuple[int, ...] = ()
    candidates: tuple[int, ...] = ()
    check: str = ""


@dataclass(frozen=True)
class _Reading:
    """Columns read as the amounts, a pair as (left, right) with left as money out, and what a balance says of it.

    ``steps`` counts the moves of ``balance`` by just those amounts, and is 0
    when it ever moved by another. ``sign`` is 1 when it moved with them, -1
    when against them, and 0 when that is open: it did both (``mixed``), or
    another balance or order of the records says the reverse. ``partial`` is
    the most moves that fit in either order, whether or not all did.
    """

    columns: tuple[int, ...]
    steps: int = 0
    sign: int = 0
    partial: int = 0
    balance: int | None = None
    mixed: bool = False


class MoneyColumns:
    """The columns of a headerless file's records beside the date, and which of them hold the money.

    The first number on the line was the amount, and an ABN AMRO export leads
    with its account number: the line pasted, every row read 123456789 EUR
    (w1/581). Then the candidates came from the first record alone, and of
    several the amount was the one whose sign changes. So a debit column with
    no deposit yet booked its purchases as money in, and beside a debit and a
    credit column an overdrawn balance was the amount (w1/719).

    A running balance settles it: the money is what it moves by, and which way
    it moves tells money out from money in. Without one, two number columns
    never both filled are money out and in, and an unsigned one beside an
    empty column is half of such a pair, taken in the order banks print them,
    out before in. Then one number may stand out (`_standing_out`), and when
    none does, none is named.

    ``cells`` holds each column's cells, the first record first, ``dates`` the
    columns whose cells are dates, ``direction`` one that holds only direction
    words, and ``orders`` which way the records may run: 1 for oldest first,
    -1 for newest first.
    """

    def __init__(
        self,
        cells: Mapping[int, Sequence[str]],
        *,
        dates: Collection[int],
        direction: int | None,
        orders: Collection[int],
        account: str | None,
        ledger_sign: bool,
    ) -> None:
        self.cells = cells
        self.dates = dates
        self.direction = direction
        self.orders = orders
        self.root = (account or "").partition(":")[0]
        self.ledger_sign = ledger_sign
        self.numbers = {
            index: numbers
            for index, column in cells.items()
            if index not in dates and (numbers := _column_numbers(column)) is not None
        }
        #: The number columns that hold a value, a blank cell read as nothing.
        self.amounts = {
            index: [number or Decimal(0) for number in numbers]
            for index, numbers in self.numbers.items()
            if any(numbers)
        }

    def _filled(self, index: int) -> list[str]:
        return [cell for cell in self.cells[index] if cell]

    def _digits(self, index: int) -> bool:
        """Whether the column holds bare digits, as a row, check, card or reference number does."""
        return all(cell.isascii() and cell.isdigit() for cell in self._filled(index))

    def _decimal(self, index: int) -> bool:
        """Whether a cell of the column has a decimal part."""
        return any(_DECIMAL_PART.search(_amount_core(cell)) for cell in self._filled(index))

    def _unsigned(self, index: int) -> bool:
        return index in self.amounts and min(self.amounts[index]) >= 0

    def _empty(self, index: int) -> bool:
        """Whether the column is there but holds no value on any record: blank, or `0.00`."""
        return index in self.cells and index not in self.amounts and (index in self.numbers or not self._filled(index))

    @staticmethod
    def _covers(filled: Iterable[object]) -> bool:
        """Whether every record is filled but perhaps the first and last, a statement's opening and closing lines."""
        flags = [bool(value) for value in filled]
        return any(flags) and all(flags[1:-1])

    def _reading(self, *columns: int) -> _Reading:
        """The columns as the import reads them, one signed amount or a pair's magnitudes, against each balance."""
        nothing = [Decimal(0)] * len(self.cells[columns[0]])
        amounts = [self.amounts.get(index, nothing) for index in columns]
        changes = (
            [abs(into) - abs(out) for out, into in zip(*amounts, strict=True)] if len(columns) == 2 else amounts[0]
        )
        cents = any(self._decimal(index) for index in columns)
        best = _Reading(columns)
        for balance, figures in self.numbers.items():
            # Two check numbers in a row are no balance that a 1.00 moved.
            if balance in columns or (cents and self._digits(balance)):
                continue
            for order in (1, -1):
                same, opposite, neither = _balance_steps(figures[::order], changes[::order])
                fit = same + opposite
                whole = not neither and order in self.orders
                mixed = whole and bool(same and opposite)
                rank = (fit if whole else 0, not mixed, fit)
                held = (best.steps, not best.mixed, best.partial)
                if not fit or rank < held:
                    continue
                sign = 0 if mixed else (same > opposite) - (same < opposite)
                if rank == held and sign != best.sign:
                    sign = 0
                best = _Reading(columns, rank[0], sign, fit, balance, mixed)
        return best

    def _pairs(self) -> list[tuple[int, int]]:
        """The number columns never both filled, one of them filled on every record, each keeping to one sign."""

        def one_sign(index: int) -> bool:
            return self._unsigned(index) or max(self.amounts[index]) <= 0

        def split(left: int, right: int) -> bool:
            sides = list(zip(self.amounts[left], self.amounts[right], strict=True))
            return not any(out and into for out, into in sides) and self._covers(map(any, sides))

        return [
            (left, right)
            for left, right in combinations(self.amounts, 2)
            if one_sign(left)
            and one_sign(right)
            and (self._unsigned(left) or self._unsigned(right))
            and split(left, right)
        ]

    def _halves(self, index: int) -> list[tuple[int, int]]:
        """The pairs an unsigned column makes with an empty one beside it, the side the file has not used yet."""
        if not self._unsigned(index) or not self._covers(self.amounts[index]):
            return []
        return [(left, left + 1) for left in (index, index - 1) if self._empty(left) or self._empty(left + 1)]

    def _proven(self, pairs: list[tuple[int, int]]) -> _Reading | None:
        """The reading that a balance bears out on every record, when no other fits as many of its steps.

        One step can be chance: it tells the sides of the only pair apart, but
        names no column by itself. Nor does a side of one pair bear out another,
        as a purchase and its refund would.
        """
        halves = [half for index in self.amounts for half in self._halves(index)]
        readings = [
            reading
            for pair in (*pairs, *halves)
            if not (reading := self._reading(*pair)).mixed
            and not any(reading.balance in other for other in pairs if other != pair)
        ]
        readings += [
            reading
            for index in set(self.amounts).difference(*pairs)
            if not (reading := self._reading(index)).mixed or self._unsigned(index)
        ]
        steps = max((reading.steps for reading in readings), default=0)
        best = [reading for reading in readings if reading.steps == steps]
        filled = {tuple(index for index in reading.columns if index in self.amounts) for reading in best}
        if not steps or len(filled) > 1:
            return None
        # A pair before the one column of it that is filled, and with an empty
        # column on either side of that one, the pair that has money out first.
        found = max(best, key=lambda reading: (len(reading.columns), self._way(reading)))
        only = len(found.columns) == 2 and all(pair == found.columns for pair in pairs)
        return found if steps > 1 or only else None

    def _split(self, pairs: list[tuple[int, int]]) -> _Reading | None:
        """The one pair no balance proves, with no other column on the records that could be the amount instead."""
        found: list[_Reading] = []
        plain: list[_Reading] = []
        for pair in pairs:
            digits = any(map(self._digits, pair))
            reading = self._reading(*pair)
            rivals = [
                index
                for index in self.amounts
                if index not in pair
                and self._covers(self.cells[index])
                and len(set(self.cells[index])) > 1
                and (digits or not self._digits(index))
            ]
            if reading.partial or not rivals:
                found.append(reading)
                if not digits:
                    plain.append(reading)
        found = plain or found
        return found[0] if len(found) == 1 else None

    def _standing_out(self) -> tuple[int | None, list[int]]:
        """The one number column that can be the amount, or None, with those it could be.

        A column holding the same value on every record read (an account
        number, a sort code) is no amount, nor are bare digits beside a
        column with a decimal part (a row or reference number). Of several
        left, the amount is the one whose cells carry a minus on some records
        and not on others, as a balance's do not until it is overdrawn
        (`_is_balance`).
        """

        candidates = [
            index
            for index, column in self.cells.items()
            if any(column) and reads_as_amount(self._filled(index)[0]) and (column[0] or self._covers(column))
        ]
        candidates = [index for index in candidates if not self._empty(index)] or candidates
        # `12.03.2024` reads as both; a column that holds no date is the likelier amount.
        candidates = [index for index in candidates if index not in self.dates] or candidates
        if any(map(self._decimal, candidates)):
            candidates = [index for index in candidates if not self._digits(index)]
        if len(next(iter(self.cells.values()))) > 1:
            varying = [index for index in candidates if len(set(self._filled(index))) > 1]
            if not varying:
                half = len(candidates) == 1 and self._decimal(candidates[0]) and self._halves(candidates[0])
                return (candidates[0] if half else None), candidates
            if all(map(self._digits, varying)) and any(
                len(self._filled(index)[0]) < max(len(cell) for other in varying for cell in self._filled(other))
                for index in set(candidates).difference(varying)
            ):
                # Purchases of one whole amount, beside a longer reference number.
                return None, candidates
            candidates = varying
        found = (
            candidates
            if len(candidates) == 1
            else [index for index in candidates if len(set(map(_reads_negative, self._filled(index)))) > 1]
        )
        if len(found) != 1:
            return None, candidates
        other = self._is_balance(found[0], candidates)
        return (found[0], candidates) if other is None else (None, [*candidates, other])

    def _is_balance(self, index: int, candidates: list[int]) -> int | None:
        """The column whose balance the one that stands out may be instead, or None."""
        if index not in self.amounts:
            return None
        own = self._reading(index)
        for other, amounts in self.amounts.items():
            if other == index or (own.steps and own.sign > 0 and index < other):
                continue
            if any(sum(_balance_steps(self.numbers[index][::order], amounts[::order])[:2]) for order in (1, -1)):
                return other
        if own.partial:
            return None
        # No step says which is which. Beside amounts that are all money out, or
        # whose direction a word gives, the sign that changes may be a balance's.
        return next(
            (
                other
                for other in candidates
                if other != index
                and other in self.amounts
                and (max(self.amounts[other]) < 0 or (self.direction is not None and self._unsigned(other)))
            ),
            None,
        )

    def _way(self, reading: _Reading) -> int:
        """1 when the columns read money out as money out, -1 the other way round, 0 when the file does not say.

        A bank account's balance falls when money goes out. A card's may be
        what is owed, printed without a minus, and then it rises.
        """
        if self.root != "Liabilities" or reading.balance is None:
            return reading.sign
        figures = [figure for figure in self.numbers[reading.balance] if figure]
        return -reading.sign if min(figures) > 0 else reading.sign if max(figures) < 0 else 0

    def money(self) -> Money:
        """What to map as the money."""
        pairs = self._pairs()
        proven = self._proven(pairs)
        if proven is not None:
            return self._named(proven, proven=True)
        split = self._split(pairs)
        if split is not None:
            return self._named(split)
        found, candidates = self._standing_out()
        sides = {index for pair in pairs for index in pair}
        # One side of a pair is never the whole amount, though `0.00` fills its
        # other rows, nor are the bare digits beside a pair, a check number's.
        if found is not None and found not in sides and not (sides and self._digits(found)):
            halves = self._halves(found) if self.direction is None else []
            if len(halves) < 2:
                return self._named(self._reading(*(halves[0] if halves else (found,))))
        return Money("amount=N", candidates=tuple(sorted(sides.union(candidates))))

    def _named(self, reading: _Reading, *, proven: bool = False) -> Money:
        """The part that maps the reading, with what the file leaves open about it."""
        way = self._way(reading)
        if len(reading.columns) == 2:
            out, into = reading.columns if way >= 0 else reading.columns[::-1]
            settled = proven and way and self.root == "Assets"
            check = (
                f" Column {out + 1} was taken as money out and column {into + 1} as money in: "
                "if the preview shows the signs reversed, swap them."
            )
            return Money(f"debit={out + 1},credit={into + 1}", (out, into), check="" if settled else check)
        amount = reading.columns[0]
        unsigned = self._unsigned(amount)
        check = ""
        if unsigned and self.direction is not None:
            words = ", ".join(dict.fromkeys(self.cells[self.direction]))
            check = (
                f" Column {self.direction + 1} holds only direction words ({words}): if they say which way each "
                f"amount went, add direction={self.direction + 1} to --csv"
                f"{' in place of sign=ledger' if self.ledger_sign else ''}."
            )
        elif reading.steps and reading.balance is not None:
            if reading.mixed:
                check = (
                    f" Column {amount + 1} has no minus sign on rows where the balance in column "
                    f"{reading.balance + 1} falls, so amount={amount + 1} would book money out as money in: write "
                    "the minus signs into the file first."
                )
                return Money("amount=N", candidates=(amount,), check=check if unsigned else "")
            # A bank account's balance says which sign is money out. A card's does
            # not: it may be what is owed or its negative, and paid past zero.
            turned = reading.sign == (1 if self.ledger_sign else -1)
            if turned or self.root == "Liabilities" or (unsigned and not reading.sign):
                check = (
                    f" Check the signs in the preview against the balance in column {reading.balance + 1}: if money "
                    f"out shows as positive, {'leave sign=ledger out of' if self.ledger_sign else 'add sign=ledger to'}"
                    " --csv."
                )
            elif (other := self._reading(reading.balance)).balance == amount and other.steps == reading.steps:
                # Two records can fit either way round, `-20.00,20.00` and then `300.00,320.00`.
                check = (
                    f" Column {reading.balance + 1} fits as the amount too, with column {amount + 1} as its balance: "
                    "check that the preview shows the amounts."
                )
        return Money(f"amount={amount + 1}", (amount,), check=check)
