"""What an update that rewrites some transactions does to those it leaves as they are (w1/736).

A purchase retargeted to another wallet takes its lot from the transfer out of
the old one. Beancount then books none of that transfer, so it loads
differently from before: it was called "the transaction rewritten", and the
sale and the assertion after it were blamed on it. What an update rewrites is
read from the lines it changes, never from how an entry books.

The transactions left without their lot are found by following each moved lot
through the ledger as it stood, booked by Beancount's own matching. The same
walk tells whether a batch can move them too, so that the batch a refusal asks
for is one that loads. What such a transaction adds in place of the lot, as a
split does, moves with it, and so do the transactions that give that up later
(w1/737).

A lot that a write adds, as a purchase or a dividend entered late, reaches a
later sale the same way: its `{}` no longer says which lot it takes, though
nobody touched it. `Rebooked` tells which it took until now, as the line to
write there (w1/761). A sale that states every amount no longer balances with
other lots, and `Rebooked` gives the figure to write that depends on them: the
gain on shares, or the cost of goods, whose sales are what they were (w1/774).
Where a method such as FIFO picks the lots, any other sale books
on with others and nothing fails. `Refigured` tells what its gain was and is
then, and the line that keeps it (w1/772).
"""

from __future__ import annotations

import bisect
import datetime
import re
import unicodedata
from collections import Counter, defaultdict
from collections.abc import Callable, Collection, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from decimal import Decimal
from functools import cached_property
from itertools import groupby, zip_longest
from pathlib import Path
from typing import Any, NamedTuple

from bea_engine.ledger import entry_places, lot_specs, refusals, standing, unheld_lots
from bea_engine.query import _quantized, is_padding, padding_locations
from bea_engine.undone_sales import long_held

#: A line of a file as it stands before the write.
_Place = tuple[Path, int]

#: The account a posting line names and the one it is retargeted to.
_Move = tuple[str, str]

#: A commodity and the cost of one lot of it.
_Lot = tuple[str, Any]

#: How many transactions a hint describes, and how many more it lists by their place.
_DESCRIBED, _LISTED = 3, 20

#: Of how many amounts in one transaction every sum is tried.
_SUMMED = 12


class Change(NamedTuple):
    """A transaction a write adds or rewrites, or leaves as it is but makes load differently."""

    #: As it loads with the write; without postings where it no longer loads.
    entry: Any
    appended: bool
    #: The transaction it was before the write.
    replaced: Any | None = None
    #: Whether the write changes its lines.
    rewritten: bool = False
    #: Whether booking gives up on it with the write, which drops postings of it.
    unbooked: bool = False
    #: The accounts its lines name with the write, where it is unbooked.
    named: frozenset[str] = frozenset()


class Before(NamedTuple):
    """The ledger an update is planned against, as loaded."""

    entries: list[Any]
    errors: list[Any]
    options: dict[str, Any]
    #: What the rows of a batch retarget in each transaction, by the line it starts at.
    rows: Mapping[_Place, Mapping[_Place, _Move]] = {}


@dataclass(frozen=True)
class Load:
    """The ledger with an update and before it, as a refusal reads them."""

    entries: Sequence[Any]
    errors: Sequence[Any]
    before: Before
    #: The file each staged copy stands for.
    filenames: entry_places.StagedFiles
    #: Every file's lines before the write, and after it those of the files it changes.
    original_lines: Mapping[Path, list[bytes]]
    written: Mapping[Path, list[bytes]]
    dropped: entry_places.Dropped = field(default_factory=dict)


class _Block(NamedTuple):
    """A transaction in a file the write changes: where it started, whether its lines change, and it as typed."""

    was: int
    changed: bool
    before: Any
    after: Any


@dataclass(frozen=True)
class _Leg:
    """A posting line in a commodity the write moves: as typed, where that is known, and as booked before the write."""

    at: _Place
    typed: Any | None
    booked: list[Any]

    @property
    def account(self) -> str:
        return str(self.booked[0].account)

    @property
    def gives(self) -> bool:
        return bool(self.booked[0].units.number < 0)


@dataclass(frozen=True)
class _Step:
    """The legs of one transaction in one commodity, on the accounts the write moves it between."""

    entry: Any
    key: _Place
    typed: Any | None
    legs: list[_Leg]


class _Lack(NamedTuple):
    """What an account does not hold with the write of the lots a transaction gives up."""

    lots: dict[Any, Decimal]
    #: Whether it holds nothing of that commodity at cost.
    empty: bool
    #: Whether it holds some of those lots.
    part: bool


class _Booking(NamedTuple):
    """How Beancount books a step with some posting lines retargeted."""

    #: The postings it adds, or None where it refuses the transaction.
    added: list[Any] | None
    #: Whether every line takes the lots it took before, or none where it took none then either.
    same: bool = False
    #: The shorts it opens, each with its line.
    shorts: Sequence[tuple[_Leg, Any]] = ()


class _Row(NamedTuple):
    """The batch row that lets a transaction follow its lot: its header line for the id, or one posting line."""

    at: _Place
    move: _Move
    whole: bool


@dataclass
class _Way:
    """What the write leaves giving up a lot its account no longer holds, and how that can follow the lot."""

    #: The posting lines left without their lot, by transaction.
    left: dict[_Place, list[_Leg]] = field(default_factory=dict)
    #: Where the write moves the lots of each of those lines.
    gone_to: dict[_Place, set[str]] = field(default_factory=dict)
    #: The rows that let each follow, for those where that is known to give a ledger that loads.
    rows: dict[_Place, list[_Row]] = field(default_factory=dict)
    #: Every posting line that changes then, the write's own included.
    lines: dict[_Place, _Move] = field(default_factory=dict)
    #: Whether those rows leave nothing that fails because of the write.
    whole: bool = False
    #: Whether one batch writes it all: it writes one file at a time, and the ledger has to load after each.
    batch: bool = False
    #: The posting lines, by transaction, that add units in place of a lot it follows, and move with it.
    along: dict[_Place, dict[_Place, _Move]] = field(default_factory=dict)
    #: The transaction that adds each such lot, by commodity, account and cost, and those left without one, by it.
    source: dict[tuple[str, str, Any], _Place] = field(default_factory=dict)
    after: dict[_Place, list[_Place]] = field(default_factory=lambda: defaultdict(list))

    def take(
        self, key: _Place, at: _Place, legs: Sequence[Any], move: _Move, gone: dict[tuple[str, str, Any], set[str]]
    ) -> None:
        """Move the posting line at `at` of the transaction at `key`, whose `legs` add lots, `along` with it."""
        self.lines[at] = self.along.setdefault(key, {})[at] = move
        for leg in legs:
            lot = leg.units.currency, leg.account, leg.cost
            gone.setdefault(lot, set()).add(move[1])
            self.source[lot] = key


def _handed_over(legs: Sequence[Any], entry: Any) -> bool:
    """Whether another posting of `entry` gives up the very lots `legs` add, as a transfer in does."""
    given = {(leg.units.currency, leg.cost) for leg in entry.postings if leg.cost is not None and leg.units.number < 0}
    return any((leg.units.currency, leg.cost) in given for leg in legs)


def _transactions(lines: Sequence[bytes]) -> list[tuple[Any, list[bytes]]]:
    """The transactions a file's text writes, in line order, each with its lines up to the next directive."""
    from beancount.core.data import Transaction
    from beancount.parser import parser

    text = unicodedata.normalize("NFC", b"\n".join(lines).decode("utf-8-sig", errors="replace"))
    parsed = sorted(parser.parse_string(text)[0], key=lambda entry: entry.meta["lineno"])
    starts = [entry.meta["lineno"] for entry in parsed]
    ends = [*(start - 1 for start in starts[1:]), len(lines)]
    return [
        (entry, list(lines[start - 1 : end]))
        for entry, start, end in zip(parsed, starts, ends, strict=False)
        if isinstance(entry, Transaction)
    ]


def _line(leg: Any) -> Any:
    return (leg.meta or {}).get("lineno")


def _order(entry: Any) -> tuple[datetime.date, int]:
    """Where a transaction loads among the others."""
    return entry.date, _line(entry) or 0


def _is_open(leg: Any) -> bool:
    """Whether a posting as typed leaves its amount, or the number of its cost, for Beancount to fill."""
    if not isinstance(getattr(leg.units, "number", None), Decimal):
        return True
    return leg.cost is not None and not any(
        isinstance(number, Decimal) for number in (leg.cost.number_per, leg.cost.number_total)
    )


def _lots(entry: Any | None, account: str, commodity: str) -> dict[Any, Decimal]:
    """The units of each lot of a commodity that an entry adds to an account, or takes from it."""
    lots: dict[Any, Decimal] = defaultdict(Decimal)
    for leg in entry.postings if entry is not None else ():
        if leg.account == account and leg.units.currency == commodity:
            lots[leg.cost] += leg.units.number
    return {cost: units for cost, units in lots.items() if units}


def _units(inventory: Any, commodity: str, cost: Any) -> Decimal:
    """How many units of a lot an inventory holds."""
    position = inventory.get((commodity, cost))
    return Decimal(0) if position is None else position.units.number


def _worth(postings: Sequence[Any]) -> dict[tuple[Any, Any], Decimal]:
    """The units booked postings hold at each cost."""
    units: dict[tuple[Any, Any], Decimal] = defaultdict(Decimal)
    for posting in postings:
        units[posting.cost.number, posting.cost.currency] += posting.units.number
    return units


def _held(inventory: Any, leg: Any) -> Decimal:
    """The same for a booked posting's lot."""
    return _units(inventory, leg.units.currency, leg.cost)


def _decimals(number: Decimal) -> int:
    return max(0, -int(number.as_tuple().exponent))


def _title(entry: Any) -> str:
    return "".join(f' "{text}"' for text in (entry.payee, entry.narration) if text)


def _lots_cost(postings: Iterable[Any]) -> dict[str, Decimal]:
    """What the units that booked postings give up cost, by currency."""
    cost: dict[str, Decimal] = defaultdict(Decimal)
    for leg in postings:
        if leg.cost is not None and leg.units.number < 0:
            cost[leg.cost.currency] -= leg.units.number * leg.cost.number
    return dict(cost)


def _come_to(numbers: Sequence[Decimal], cost: Decimal, off: Decimal) -> bool:
    """Whether some of these amounts together are a cost, or are too many to tell."""
    if len(numbers) > _SUMMED:
        return True
    sums = {Decimal(0)}
    for number in numbers:
        sums |= {total + number for total in sums}
    return any(abs(total - cost) <= off for total in sums)


def _within(account: str, parent: str) -> bool:
    return account == parent or account.startswith(f"{parent}:")


class Update:
    """An update in place, judged by the lines it changes."""

    def __init__(self, load: Load) -> None:
        self._load = load
        self._real: dict[str, Path] = {}
        self._parsed: dict[Path, dict[int, Any]] = {}
        self._told: set[_Place] = set()  # the transactions a hint has named as left without a lot
        self._said = False  # whether a hint has named those with no error of their own
        self._by_hand = False  # whether a hint has said what to change by hand

    # Where things are.

    def _path(self, name: Any) -> Path:
        name = str(name)
        if name not in self._real:
            path = Path(name)
            self._real[name] = self._load.filenames.get(path, path).resolve()
        return self._real[name]

    @cached_property
    def _copies(self) -> dict[Path, str]:
        """The staged copy of each file that has one, as the load's entries name it."""
        return {original.resolve(): str(staged) for staged, original in self._load.filenames.items()}

    @cached_property
    def _blocks(self) -> dict[Path, dict[int, _Block]]:
        """The transactions of each file the write changes, by the line they start at with it.

        An update edits entries in place and never adds, drops or reorders one,
        so in line order each is the one it was. Where the counts differ,
        nothing is known to be rewritten.
        """
        blocks: dict[Path, dict[int, _Block]] = {}
        for path, lines in self._load.written.items():
            before, after = (_transactions(text) for text in (self._load.original_lines.get(path, []), lines))
            blocks[path] = {}
            if len(before) == len(after):
                for (old, old_lines), (new, new_lines) in zip(before, after, strict=True):
                    blocks[path][_line(new)] = _Block(_line(old), old_lines != new_lines, old, new)
        return blocks

    @cached_property
    def _now(self) -> dict[_Place, tuple[int, _Block]]:
        """The same by the place each started at before the write, with the line it starts at with it."""
        return {
            (path, block.was): (line, block) for path, blocks in self._blocks.items() for line, block in blocks.items()
        }

    def _key(self, entry: Any) -> _Place:
        """Where a transaction of the load with the write started before it."""
        path, line = self._path(entry.meta.get("filename", "")), entry.meta.get("lineno", 0)
        if path not in self._copies:
            return path, line  # also of a load without the write, whose lines are those of before
        block = self._blocks.get(path, {}).get(line)
        return path, (line if block is None else block.was)

    def _line_now(self, key: _Place, line: int) -> int:
        """The line that a line of the transaction starting at `key` has with the write."""
        if dropped := self._load.dropped.get(key[0]):
            return entry_places.line_after(dropped, line)
        now = self._now.get(key)
        return line if now is None else line + now[0] - key[1]

    def _as_typed(self, key: _Place) -> Any | None:
        """The transaction starting at `key`, as its lines read before the write."""
        path, line = key
        if (now := self._now.get(key)) is not None:
            return now[1].before
        if path not in self._parsed:
            typed = _transactions(self._load.original_lines.get(path, []))
            self._parsed[path] = {_line(entry): entry for entry, _ in typed}
        return self._parsed[path].get(line)

    @staticmethod
    def _placed(entries: Sequence[Any], key: Callable[[Any], _Place]) -> dict[_Place, list[Any]]:
        from beancount.core.data import Transaction

        # A transaction a ledger line flags `P` is one like any other (w1/618).
        pads = padding_locations(list(entries))
        placed: dict[_Place, list[Any]] = {}
        for entry in entries:
            if isinstance(entry, Transaction) and not is_padding(entry, pads):
                placed.setdefault(key(entry), []).append(entry)
        return placed

    @cached_property
    def _was(self) -> dict[_Place, list[Any]]:
        """The transactions before the write, by where they start: one that a plugin copied has several there."""
        return self._placed(
            self._load.before.entries,
            lambda entry: (self._path(entry.meta.get("filename", "")), entry.meta.get("lineno", 0)),
        )

    @cached_property
    def _is(self) -> dict[_Place, list[Any]]:
        """The transactions with the write, still by where they started before it."""
        return self._placed(self._load.entries, self._key)

    # What loads differently.

    @cached_property
    def _failing(self) -> dict[Path, set[int]]:
        """The lines the load's errors are at, by file."""
        lines: dict[Path, set[int]] = defaultdict(set)
        for error in self._load.errors:
            source = getattr(error, "source", None) or {}
            if isinstance(source.get("lineno"), int):
                lines[self._path(source.get("filename", ""))].add(source["lineno"])
        return lines

    def _fails(self, key: _Place, entry: Any) -> bool:
        """Whether an error of the load is at a line of the transaction starting at `key`."""
        failing = self._failing.get(key[0], set())
        lines = [key[1], *(line for leg in entry.postings if isinstance(line := _line(leg), int))]
        return any(self._line_now(key, line) in failing for line in lines)

    @cached_property
    def changes(self) -> list[Change]:
        """The transactions the write rewrites, and those it makes load differently, in load order."""
        found = []
        for key in dict.fromkeys([*self._is, *self._was]):
            line, block = self._now.get(key, (key[1], None))
            rewritten = block is not None and block.changed
            for new, old in zip_longest(self._is.get(key, ()), self._was.get(key, ())):
                if not rewritten and new is not None and old is not None:
                    read = ([(leg.account, leg.units, leg.cost) for leg in entry.postings] for entry in (new, old))
                    if new.date == old.date and next(read) == next(read):
                        continue
                unbooked, named = False, frozenset[str]()
                if old is not None and self._fails(key, old):
                    legs = old.postings if block is None else block.after.postings
                    kept = {_line(leg) for leg in new.postings} if new is not None else set()
                    unbooked = any(_line(leg) not in kept for leg in legs)
                    named = frozenset(leg.account for leg in legs)
                if new is None:
                    name = self._copies.get(key[0], old.meta["filename"])
                    new = old._replace(postings=[], meta={**old.meta, "filename": name, "lineno": line})
                found.append(Change(new, False, old, rewritten, unbooked, named))
        return sorted(found, key=lambda change: _order(change.entry))

    @cached_property
    def _rewriting(self) -> dict[tuple[str, str], list[Change]]:
        """The rewritten transactions that change the lots of an account, by account and commodity."""
        found: dict[tuple[str, str], list[Change]] = defaultdict(list)
        for change in self.changes:
            if not change.rewritten:
                continue
            legs = [*change.entry.postings, *(change.replaced.postings if change.replaced is not None else ())]
            for account, commodity in dict.fromkeys((leg.account, leg.units.currency) for leg in legs):
                if _lots(change.entry, account, commodity) != _lots(change.replaced, account, commodity):
                    found[account, commodity].append(change)
        return found

    @cached_property
    def _missing(self) -> dict[tuple[str, Any], list[Change]]:
        """The transactions the load gave up on that brought a lot into an account, by account and lot."""
        found: dict[tuple[str, Any], list[Change]] = defaultdict(list)
        for change in self.changes:
            for leg in change.replaced.postings if change.unbooked and change.replaced is not None else ():
                if leg.cost is not None and leg.units.number > 0:
                    if leg.cost not in _lots(change.entry, leg.account, leg.units.currency):
                        found[leg.account, (leg.units.currency, leg.cost)].append(change)
        return found

    @cached_property
    def _pads(self) -> frozenset[tuple[Any, Any]]:
        return padding_locations(list(self._load.entries))

    @cached_property
    def _starts(self) -> dict[Path, list[tuple[int, int]]]:
        """The lines each file's transactions start at with the write, each with the one before it."""
        starts: dict[Path, list[tuple[int, int]]] = defaultdict(list)
        for path, line in self._was:
            starts[path].append((self._line_now((path, line), line), line))
        return {path: sorted(lines) for path, lines in starts.items()}

    def _loaded(self, key: _Place) -> Any:
        """A transaction as the load with the write has it, or as it was where that dropped it."""
        return next(iter(self._is.get(key, ())), self._was[key][0])

    def _took(self, account: str, commodity: str, entry: Any) -> list[Change]:
        """The rewritten transactions that change those lots ahead of another one."""
        changes = self._rewriting.get((account, commodity), [])
        return changes[: bisect.bisect_left(changes, _order(entry), key=lambda change: _order(change.entry))]

    # How the transactions left without their lot can follow it.

    @cached_property
    def _booked(self) -> dict[_Place, list[tuple[Any, Any]]]:
        """The booked postings of each posting line before the write, with their transaction."""
        booked: dict[_Place, list[tuple[Any, Any]]] = defaultdict(list)
        for (path, _), entries in self._was.items():
            for leg in entries[0].postings:
                booked[path, _line(leg)].append((entries[0], leg))
        return booked

    @cached_property
    def _methods(self) -> Mapping[str, Any]:
        """Each account's booking method."""
        from beancount.core.data import Open

        methods: dict[str, Any] = defaultdict(lambda: self._load.before.options.get("booking_method"))
        methods.update(
            {
                entry.account: entry.booking
                for entry in self._load.before.entries
                if isinstance(entry, Open) and entry.booking
            }
        )
        return methods

    def _steps(self, commodity: str, accounts: Collection[str]) -> list[_Step]:
        """The transactions with `commodity` on `accounts` before the write, in load order."""
        steps = []
        for key, entries in self._was.items():
            typed = None
            legs: dict[int, _Leg] = {}
            for leg in entries[0].postings:
                if leg.account not in accounts or leg.units.currency != commodity or leg.cost is None:
                    continue  # units without a cost take no lot and bring none in
                typed = typed or self._as_typed(key)
                own = next((other for other in typed.postings if _line(other) == _line(leg)), None) if typed else None
                # Not known to book the same elsewhere: a leg a plugin wrote or renamed, or gave its cost.
                if own is not None and (own.account != leg.account or own.cost is None or len(entries) > 1):
                    own = None
                legs.setdefault(_line(leg), _Leg((key[0], _line(leg)), own, [])).booked.append(leg)
            if legs:
                steps.append(_Step(entries[0], key, typed, list(legs.values())))
        return steps

    def _books(self, step: _Step, lines: Mapping[_Place, _Move], balances: Mapping[str, Any]) -> _Booking:
        """How a transaction books with `lines` retargeted, on what the accounts hold."""
        from beancount.core.amount import Amount
        from beancount.core.data import Booking
        from beancount.core.position import Cost
        from beancount.parser.booking_full import book_reductions

        postings, added = [], {}
        for leg in step.legs:
            if leg.typed is None:
                return _Booking(None)
            account = lines[leg.at][1] if leg.at in lines else leg.account
            cost = leg.typed.cost
            if not isinstance(cost.currency, str):  # booking reads the one of the posting's group
                cost = cost._replace(currency=leg.booked[0].cost.currency)
            postings.append(leg.typed._replace(account=account, cost=cost))
            added[leg.at] = [own._replace(account=account) for own in leg.booked]
        found, errors = book_reductions(step.entry, postings, balances, self._methods)  # type: ignore[no-untyped-call]
        if errors:
            return _Booking(None)
        same, opens, shorts = True, False, []
        for leg in step.legs:
            taken = [posting for posting in found if _line(posting) == leg.at[1]]
            if all(isinstance(posting.cost, Cost) for posting in taken):
                if {own.cost: own.units for own in taken} != {own.cost: own.units for own in leg.booked}:
                    if _worth(taken) != _worth(leg.booked):
                        return _Booking(None)  # what balanced it no longer does
                    same, added[leg.at] = False, taken
            elif leg.gives:
                [new], own = taken, added[leg.at][0]
                # Beancount dates what no lot matches like a purchase, by its transaction, and its cost balances that.
                units = sum((lot.units.number for lot in leg.booked), Decimal(0))
                worth = sum((lot.units.number * lot.cost.number for lot in leg.booked), Decimal(0))
                cost = Cost(worth / units, own.cost.currency, new.cost.date or step.entry.date, new.cost.label)
                short = own._replace(units=Amount(units, own.units.currency), cost=cost)
                opens, added[leg.at] = True, [short]
                if self._methods[new.account] is not Booking.NONE:
                    shorts.append((leg, short))
                    same = same and {lot.cost for lot in leg.booked} == {cost}
        # Beancount fills one open number of a transaction, not such a cost beside a gain.
        if opens and sum(map(_is_open, step.typed.postings if step.typed else ())) > 1:
            return _Booking(None)
        return _Booking([posting for own in added.values() for posting in own], same, shorts)

    @cached_property
    def _way(self) -> _Way:
        """Each lot the write moves, followed through the ledger as it stood.

        What a split adds is moved with the lot it splits, unless the ledger
        loads only with that left where it is, as beside an assertion.
        """
        way = self._followed(along=True)
        if way.along and not (way.whole and way.rows):
            without = self._followed(along=False)
            if without.rows and (without.whole or not way.rows):
                return without
        return way

    def _followed(self, *, along: bool) -> _Way:
        """`_way`, with what a transaction adds in place of its lot moved `along` or not.

        A transaction keeps its account where that still holds its lots, and
        follows them where it does not, so every one books as it did before.
        """
        from beancount.core.inventory import Inventory

        way = _Way()
        moves: dict[_Place, dict[_Place, _Move]] = {}
        for (path, was), (_, block) in self._now.items():
            for old, new in zip(block.before.postings, block.after.postings, strict=False) if block.changed else ():
                if old.account != new.account:
                    moves.setdefault((path, was), {})[path, _line(old)] = (old.account, new.account)
                    way.lines[path, _line(old)] = (old.account, new.account)
        gone: dict[tuple[str, str, Any], set[str]] = defaultdict(set)
        between: dict[str, set[str]] = defaultdict(set)
        stuck: set[_Lot] = set()  # the lots not known to be followed
        for at, (account, new) in way.lines.items():
            for _, leg in self._booked.get(at, ()):
                if leg.cost is not None:
                    between[leg.units.currency] |= {leg.account, new}
                    if leg.units.number > 0:
                        gone[leg.units.currency, leg.account, leg.cost].add(new)
                    if leg.account != account:
                        stuck.add((leg.units.currency, leg.cost))
        beside = {
            at: move for lines in self._load.before.rows.values() for at, move in lines.items() if at not in way.lines
        }
        for at, (_, new) in beside.items():
            for _, leg in self._booked.get(at, ()):
                if leg.cost is not None and leg.units.currency in between:
                    between[leg.units.currency] |= {leg.account, new}
        steps: dict[str, list[_Step]] = {}
        while gone and (waiting := [commodity for commodity in between if commodity not in steps]):
            walked = steps[waiting[0]] = self._steps(waiting[0], between[waiting[0]])
            balances: dict[str, Any] = defaultdict(Inventory)
            for _, day in groupby(walked, key=lambda step: step.entry.date):
                stuck |= self._follow(list(day), balances, way, gone, along=along)
            if along:
                self._take_others_along(way, gone, between, steps)
        if way.left:
            self._settle(way, moves, beside, steps, stuck)
        return way

    def _follow(
        self,
        day: Sequence[_Step],
        balances: Mapping[str, Any],
        way: _Way,
        gone: dict[tuple[str, str, Any], set[str]],
        *,
        along: bool,
    ) -> set[_Lot]:
        """Book a day's transactions into `balances`, noting in `way` those left without a lot of `gone`.

        Answers the lots of those not known to book. A transaction can give a lot up
        ahead of the line that brings it in on the same day: Beancount opens a
        short, which that line covers. Where the write moves what covered it,
        the day is booked again with that transaction following its lot.
        """
        late: set[_Place] = set()
        while True:
            stuck: set[_Lot] = set()
            done, shorts = [], []
            for step in day:
                booking = self._books(step, way.lines, balances)
                if not booking.same:
                    for leg in step.legs:
                        held = balances[leg.account]
                        if leg.at not in way.lines and any(_held(held, own) < -own.units.number for own in leg.booked):
                            self._leave(step, leg, balances, way, gone)
                    if along:
                        self._take_along(step, way, gone)
                    booking = self._books(step, way.lines, balances)
                added = booking.added or []
                if booking.same:
                    shorts += [(step, leg, short) for leg, short in booking.shorts]
                else:
                    # Not followed further; the rest of the walk still tells which transactions lose a lot.
                    added = []
                    for leg in step.legs:
                        # With every lot it could be, as one moved beside its own can be what stands in its way.
                        stuck |= {(own.units.currency, own.cost) for own in leg.booked}
                        for account in {leg.account, way.lines.get(leg.at, ("", leg.account))[1]}:
                            stuck |= {
                                (lot.units.currency, lot.cost)
                                for lot in balances[account]
                                if leg.typed is None
                                or lot_specs._lot_matches(
                                    lot_specs._cost_terms(leg.typed.cost, leg.typed.units),
                                    lot_specs._cost_terms(lot.cost, lot.units),
                                )
                            }
                        if leg.at in way.gone_to or leg.at in way.along.get(step.key, ()):
                            way.lines.pop(leg.at, None)
                        account = way.lines[leg.at][1] if leg.at in way.lines else leg.account
                        added += [
                            own._replace(account=account)
                            for own in leg.booked
                            if _held(balances[account], own) >= -own.units.number
                        ]
                for posting in added:
                    balances[posting.account].add_position(posting)
                done += added
            open_ = [
                (step, leg)
                for step, leg, short in shorts
                if _held(balances[short.account], short) < 0
                and (leg.at in way.lines or (short.units.currency, leg.account, short.cost) in gone)
            ]
            again = [(step, leg) for step, leg in open_ if leg.at not in way.lines and leg.at not in late]
            if not again:
                return stuck | {(own.units.currency, own.cost) for _, leg in open_ for own in leg.booked}
            for posting in done:
                balances[posting.account].add_amount(-posting.units, posting.cost)
            for step, leg in again:
                late.add(leg.at)
                self._leave(step, leg, balances, way, gone)
                if along:
                    self._take_along(step, way, gone)

    def _leave(
        self,
        step: _Step,
        leg: _Leg,
        balances: Mapping[str, Any],
        way: _Way,
        gone: Mapping[tuple[str, str, Any], set[str]],
    ) -> None:
        """Note a posting line as left without its lot, where the write moves that, and the account it follows it to."""
        places = [gone.get((own.units.currency, leg.account, own.cost), set()) for own in leg.booked]
        if not leg.gives or not any(places):
            return
        if leg not in (left := way.left.setdefault(step.key, [])):
            left.append(leg)
        for own in leg.booked:
            source = way.source.get((own.units.currency, leg.account, own.cost), step.key)
            if source != step.key and step.key not in way.after[source]:
                way.after[source].append(step.key)
        to = way.gone_to[leg.at] = set.intersection(*places)
        if len(to) > 1:
            to = {
                account
                for account in to
                if all(_held(balances[account], own) >= -own.units.number for own in leg.booked)
            }
        if len(to) == 1:
            way.lines[leg.at] = (leg.account, min(to))

    @staticmethod
    def _take_along(step: _Step, way: _Way, gone: dict[tuple[str, str, Any], set[str]]) -> None:
        """Move what a transaction adds in place of the lots it is left without to the account it follows them to.

        That is all it adds to an account whose units it all gives up there,
        and of the rest what is dated as only those lots are: a split of two
        lots, one of them moved.
        """
        for account in dict.fromkeys(leg.account for leg in step.legs if leg.at in way.gone_to):
            gives = [leg for leg in step.legs if leg.account == account and leg.gives]
            follow = [leg for leg in gives if leg.at in way.lines]
            targets = {way.lines[leg.at][1] for leg in follow}
            if len(targets) != 1:
                continue
            move = (account, min(targets))
            days = {own.cost.date for leg in follow for own in leg.booked}
            days -= {own.cost.date for leg in gives if leg not in follow for own in leg.booked}
            for leg in step.legs:
                if leg.account != account or leg.gives or leg.at in way.lines or _handed_over(leg.booked, step.entry):
                    continue
                if len(follow) == len(gives) or {own.cost.date for own in leg.booked} <= days:
                    way.take(step.key, leg.at, leg.booked, move, gone)

    def _take_others_along(
        self,
        way: _Way,
        gone: dict[tuple[str, str, Any], set[str]],
        between: dict[str, set[str]],
        walked: Collection[str],
    ) -> None:
        """Move what a transaction adds in other commodities too, as a ticker change, where it gives up nothing else."""
        for key, left in way.left.items():
            entry = self._was[key][0]
            costed: dict[_Place, list[Any]] = defaultdict(list)
            for leg in entry.postings:
                if leg.cost is not None and leg.account == left[0].account:
                    costed[key[0], _line(leg)].append(leg)
            moves = {way.lines.get(at) for at, legs in costed.items() if legs[0].units.number < 0}
            if len(moves) != 1 or (move := moves.pop()) is None:
                continue
            for at, legs in costed.items():
                commodity = legs[0].units.currency
                if at not in way.lines and commodity not in walked and not _handed_over(legs, entry):
                    way.take(key, at, legs, move, gone)
                    between[commodity] |= {*move}

    def _settle(
        self,
        way: _Way,
        moves: Mapping[_Place, dict[_Place, _Move]],
        beside: Mapping[_Place, _Move],
        steps: Mapping[str, list[_Step]],
        stuck: set[_Lot],
    ) -> None:
        """Set the rows that let the transactions left without their lot follow it, where the ledger loads with them.

        One that shares a lot with what is not known to load is left out, with
        the write's own that move it. The other rows of the batch, which
        retarget `beside`, are judged with the rest where those load by
        themselves.
        """
        planned = {key: self._row(key, way, moves) for key in way.left}
        lines = {**moves, **{key: plan[1] for key, plan in planned.items() if plan is not None}}
        lots = {
            key: {(leg.units.currency, leg.cost) for leg in self._was[key][0].postings if leg.cost is not None}
            for key in (*moves, *way.left)
        }
        stuck = stuck.union(*(lots[key] for key, plan in planned.items() if plan is None))
        while True:
            tied = [key for key in lines if lots[key] & stuck]
            if not tied:
                broken = self._broken({at: move for own in lines.values() for at, move in own.items()})
                tied = [key for key, own in lines.items() if broken & own.keys()]
            if not tied:
                break
            for key in tied:
                stuck |= lots[key]
                del lines[key]
        rows = {key: plan[0] for key, plan in planned.items() if plan is not None and plan[0] and key in lines}
        way.lines = {at: move for own in lines.values() for at, move in own.items()}
        way.whole = lines.keys() == moves.keys() | way.left.keys()
        for key in [key for key, plan in planned.items() if plan is not None and not plan[0]]:
            del way.left[key]  # its own row says it all
        whole = way.lines
        # Nothing tied can still leave one that fails: a lot moved in beside a short booked in an empty account.
        if not rows or ((stuck or not way.whole) and not self._loads(whole, steps)):
            return
        if beside and self._loads({**whole, **beside}, steps):
            whole = {**whole, **beside}
        elif beside and self._loads(beside, steps):
            return
        way.rows = rows
        files = sorted({path for path, _ in whole})
        way.batch = all(self._loads(whole, steps, files[:count]) for count in range(1, len(files)))

    def _row(
        self, key: _Place, way: _Way, moves: Mapping[_Place, Mapping[_Place, _Move]]
    ) -> tuple[list[_Row], dict[_Place, _Move]] | None:
        """The batch rows that let a transaction left without its lot follow it, and the posting lines they change.

        No rows where the batch has the one it needs, as a sale moved with its
        purchase and not with the split between them.
        """
        typed = self._as_typed(key)
        own = {leg.at: way.lines[leg.at] for leg in way.left[key] if leg.at in way.lines}
        if len(own) != len(way.left[key]):
            return None
        own |= way.along.get(key, {})
        named = self._load.before.rows.get(key, {})
        costed = {at for at in named if any(leg.cost is not None for _, leg in self._booked.get(at, ()))}
        if costed and own == {at: named[at] for at in costed}:
            return [], {**named}
        if key in moves or typed is None or len(set(own.values())) != 1:
            return None
        [(old, new)] = set(own.values())
        if any(old in move or new == move[0] for move in named.values()):
            return None  # refused: the rows would go against each other (`updating._together`)
        kept = {named.get((key[0], _line(leg)), (old, leg.account))[1] for leg in typed.postings}
        if kept == {old, new}:
            return None  # refused: every posting would be on one account
        # The rest of what it posts to that account, which its header line retargets too.
        others = [leg for leg in typed.postings if leg.account == old and (key[0], _line(leg)) not in own]
        if any(leg.cost is not None for leg in others):
            return [_Row(at, (old, new), False) for at in own], own
        return [_Row(key, (old, new), True)], {**own, **{(key[0], _line(leg)): (old, new) for leg in others}}

    def _broken(self, lines: Mapping[_Place, _Move]) -> set[_Place]:
        """Those of `lines` that, retargeted, break an assertion or post where the account cannot take it."""
        from beancount.core.data import Balance, Close, Open

        shifts = [
            (at, entry.date, old, new, leg.units)
            for at, (old, new) in lines.items()
            for entry, leg in self._booked.get(at, ())
        ]
        broken: set[_Place] = set()
        for entry in self._load.before.entries:
            if isinstance(entry, Balance) and entry.diff_amount is None:
                moved: dict[_Place, Decimal] = defaultdict(Decimal)
                for at, date, old, new, units in shifts:
                    if date < entry.date and units.currency == entry.amount.currency:
                        moved[at] += units.number * (_within(new, entry.account) - _within(old, entry.account))
                if sum(moved.values(), Decimal(0)):
                    broken |= {at for at, number in moved.items() if number}
            elif isinstance(entry, Close):
                broken |= {at for at, date, _, new, _ in shifts if new == entry.account and date >= entry.date}
            elif isinstance(entry, Open) and entry.currencies:
                broken |= {
                    at
                    for at, _, _, new, units in shifts
                    if new == entry.account and units.currency not in entry.currencies
                }
        return broken

    def _loads(
        self,
        lines: Mapping[_Place, _Move],
        steps: Mapping[str, list[_Step]],
        files: Collection[Path] | None = None,
    ) -> bool:
        """Whether the ledger loads with `lines` retargeted, every posting with a lot to give up.

        With `files`, whether it loads with those of them, as a batch leaves it on its way.
        """
        from beancount.core.inventory import Inventory

        written = {at: move for at, move in lines.items() if files is None or at[0] in files}
        if self._broken(written):
            return False
        for walked in steps.values():
            balances: dict[str, Any] = defaultdict(Inventory)
            for _, day in groupby(walked, key=lambda step: step.entry.date):
                shorts = []
                for step in day:
                    booking = self._books(step, written, balances)
                    if booking.added is None:
                        return False
                    for posting in booking.added:
                        balances[posting.account].add_position(posting)
                    shorts += [short for _, short in booking.shorts]
                if files is None and any(_held(balances[short.account], short) < 0 for short in shorts):
                    return False
        return True

    # What a refusal says.

    def _where(self, key: _Place, line: int | None = None) -> str:
        """The place of a transaction in the file as it stands, or of one of its lines."""
        entry = self._was[key][0]
        return entry_places._location(
            entry._replace(meta={**entry.meta, "lineno": line or key[1]}), self._load.filenames
        )

    def _named(self, change: Change) -> str:
        """`the transfer at <place> "<title>" dated <date>`, for a transaction the write does not book."""
        noun = self._deed(change.replaced)[0] + (" rewritten" if change.rewritten else "")
        where = entry_places._location(change.entry, self._load.filenames)
        return f"the {noun} at {where}{_title(change.entry)} dated {change.entry.date}"

    def _deed(self, entry: Any) -> tuple[str, str, str]:
        given = [leg for leg in entry.postings if leg.cost is not None and leg.units.number < 0]
        if not given:
            return ("transaction", "posts", "post")
        first = given[0].account, given[0].units.currency
        legs = [leg for leg in given if (leg.account, leg.units.currency) == first]
        return unheld_lots._deed(entry, legs, self._load.before.options)

    def advice(self, source: Mapping[str, Any]) -> list[str] | None:
        """What a transaction the load could not book is told, by the place of its error; None if it failed before.

        One that gives up a lot the write moves is told so, with the way to
        follow it. One that fails only because another no longer books says no
        more than that. A transaction left without its lot that Beancount takes,
        as a new short or from another lot, has no error of its own, so the
        error of one it stands in the way of says it.
        """
        key = self.booked_at(self._path(source.get("filename", "")), source.get("lineno"))
        if key is None:
            return None
        if key in self._lost:
            return [] if key in self._told else [self._left_text(key, self._silent())]
        now = self._now.get(key)
        changed = now is not None and now[1].changed
        legs = now[1].after.postings if now is not None and changed else self._was[key][0].postings
        given = {(leg.account, getattr(leg.units, "currency", None)) for leg in legs if leg.cost is not None}
        hints = self.unsaid(
            lambda left: any((leg.account, leg.booked[0].units.currency) in given for leg in self._way.left[left])
        )
        return hints if changed else hints + self._reason(key)

    def booked_at(self, path: Path, line: Any) -> _Place | None:
        """The transaction before a line with the write, by where it started; None where it had an error before it."""
        starts = self._starts.get(path, [])
        index = bisect.bisect_right(starts, line, key=lambda start: start[0]) - 1 if isinstance(line, int) else -1
        if index < 0 or starts[index][1] in self._failed.get(path, ()):
            return None
        return path, starts[index][1]

    @cached_property
    def _failed(self) -> dict[Path, set[int]]:
        """Where the transactions start that had an error before the write, by file.

        One that Beancount gives to another directive, as a failing assertion, is not that of the transaction above it.
        """
        from beancount.core.data import Transaction

        lines: dict[Path, set[int]] = defaultdict(set)
        starts = {path: sorted(was for _, was in own) for path, own in self._starts.items()}
        for error in self._load.before.errors:
            if not isinstance(getattr(error, "entry", None), Transaction | None):
                continue
            source = getattr(error, "source", None) or {}
            path, line = self._path(source.get("filename", "")), source.get("lineno")
            if isinstance(line, int) and (index := bisect.bisect_right(starts.get(path, []), line)):
                lines[path].add(starts[path][index - 1])
        return lines

    def moving(self, balance: Any) -> list[str]:
        """What the write leaves without its lot, unsaid so far, that posts ahead of a failing assertion it reads."""
        return self.unsaid(
            lambda left: any(
                entry.date < balance.date
                and _within(leg.account, balance.account)
                and leg.units.currency == balance.amount.currency
                for entry in (self._was[left][0], self._loaded(left))
                for leg in entry.postings
            )
        )

    def unsaid(self, concerns: Callable[[_Place], bool] = lambda left: True) -> list[str]:
        """What the write leaves without its lot with no error at it, where one `concerns` and no hint has said it."""
        first = next((key for key in self._quiet if key in self._lost and concerns(key)), None)
        if self._said or first is None:
            return []
        return [self._left_text(first, [key for key in self._silent() if key != first])]

    @cached_property
    def _quiet(self) -> list[_Place]:
        """The transactions left without their lot that have no error of their own.

        One the way on moves although this load leaves it its lot is among them.
        """
        return [
            key
            for key in self._way.left
            if (not self._fails(key, self._was[key][0]) if key in self._lost else key in self._way.rows)
        ]

    def _silent(self) -> list[_Place]:
        """Those transactions, once: a hint that reads them says them."""
        if self._said:
            return []
        self._said = True
        return self._quiet

    @cached_property
    def _lost(self) -> dict[_Place, dict[tuple[str, str], _Lack]]:
        """What each transaction left without its lot lacks with the write, by account and commodity."""
        from beancount.core.inventory import Inventory

        asked: dict[tuple[str, str], list[tuple[_Place, dict[Any, Decimal]]]] = defaultdict(list)
        for key, legs in self._way.left.items():
            given: dict[tuple[str, str], dict[Any, Decimal]] = defaultdict(lambda: defaultdict(Decimal))
            for leg in legs:
                for own in leg.booked:
                    given[leg.account, own.units.currency][own.cost] -= own.units.number
            for account, lots in given.items():
                asked[account].append((key, lots))
        added: dict[tuple[str, str], list[tuple[Any, Any]]] = defaultdict(list)
        for entry in (entry for entries in self._is.values() for entry in entries) if asked else ():
            for leg in entry.postings:
                if leg.cost is not None and (leg.account, leg.units.currency) in asked:
                    added[leg.account, leg.units.currency].append((_order(entry), leg))
        lost: dict[_Place, dict[tuple[str, str], _Lack]] = defaultdict(dict)
        for account, wanted in asked.items():
            held: Any = Inventory()
            coming = sorted(added[account], key=lambda item: item[0], reverse=True)
            for key, lots in sorted(wanted, key=lambda item: _order(self._loaded(item[0]))):
                while coming and coming[-1][0] < _order(self._loaded(key)):
                    leg = coming.pop()[1]
                    held.add_amount(leg.units, leg.cost)
                has = {cost: _units(held, account[1], cost) for cost in lots}
                lacks = {cost: units for cost, units in lots.items() if has[cost] < units}
                if lacks:
                    lost[key][account] = _Lack(lacks, held.is_empty(), any(has.values()))
        return lost

    @property
    def again(self) -> str | None:
        """What makes the rest load as it did: "that batch", "that edit", or None if nothing is known to."""
        if not self._way.whole or not self._way.rows:
            return None
        return "that batch" if self._way.batch else "that edit"

    def _reason(self, key: _Place) -> list[str]:
        """Why a transaction the write leaves as it is, and that keeps its lots, fails.

        For the ones that no longer bring its lots in, or for a lot that only
        the way on takes out of its account again.
        """
        entry = self._was[key][0]
        causes: dict[int, Change] = {}
        for leg in entry.postings:
            if leg.cost is None or leg.units.number > 0:
                continue
            if self.again is None and self._took(leg.account, leg.units.currency, self._loaded(key)):
                return []
            for change in self._missing.get((leg.account, (leg.units.currency, leg.cost)), ()):
                if change.entry.date <= entry.date:
                    causes[id(change)] = change
        noun = self._deed(entry)[0]
        if not causes:
            return [f"This {noun} books again with {self.again}."] if self.again is not None else []
        named = [self._named(change) for change in causes.values()]
        more = [f"{len(named) - _DESCRIBED} more"] if len(named) > _DESCRIBED else []
        books = "no longer books" if len(named) == 1 else "no longer book"
        return [f"This {noun} fails only because {unheld_lots._and([*named[:_DESCRIBED], *more])} {books}."]

    def _left_text(self, key: _Place, silent: Sequence[_Place]) -> str:
        """That the write takes the lot out from under a transaction, and what to do, for `silent` ones as well."""
        self._told.add(key)
        entry, load = self._was[key][0], self._load
        now = self._loaded(key)
        said, causes = [], {}
        for (account, commodity), lack in self._lost[key].items():
            legs = [
                leg
                for leg in self._way.left[key]
                if (leg.account, leg.booked[0].units.currency) == (account, commodity)
            ]
            booked = [own for leg in legs for own in leg.booked]
            deed = unheld_lots._deed(entry, booked, load.before.options)
            took = self._took(account, commodity, now)
            causes.update({id(change): change for change in took})
            shown = "; ".join(
                entry_places._described_change(change.entry, False, load.filenames, self._pads)
                for change in took[:_DESCRIBED]
            )
            quoted = " and ".join(
                f'"{format(leg.typed.units.number, "f")} {commodity} {unheld_lots.spec_text(leg.typed.cost)}"'
                if leg.typed is not None and not _is_open(leg.typed._replace(cost=None))
                else f'"{unheld_lots._lots_given(leg.booked)}"'
                for leg in legs
            ).strip('"')
            lacks = None
            if not lack.empty:
                lost = "that lot" if len(lack.lots) == 1 else "those lots"
                if lack.part or any(leg.typed is None or lot_specs._empty_cost(leg.typed) for leg in legs):
                    lost = unheld_lots._and(
                        [
                            f"{format(units, 'f')} {commodity} {lot_specs._lot_spec(cost)}"
                            for cost, units in lack.lots.items()
                        ]
                    )
                lacks = f"no longer holds {lost} on {entry.date}, so that {deed[0]} has no such lot"
            said.append(
                unheld_lots.taken_text(
                    now,
                    quoted,
                    account,
                    commodity,
                    shown,
                    entry_places._location(now, load.filenames),
                    deed,
                    lacks=lacks,
                )
            )
        return " ".join(
            [*said, self._remedy(key, deed[0], account, len(causes)), *self._too(silent, key in self._way.rows)]
        )

    def remedy(self, at: _Place, noun: str, account: str, causes: int) -> str | None:
        """What to do about a transaction with a posting line at `at` that gives up a lot the write moves.

        With it go those that give up later what it adds in place of the lot.
        None where the walk does not find it left without one.
        """
        self._by_hand = False
        for key, legs in self._way.left.items():
            if at in {leg.at for leg in legs}:
                after = [key]
                for source in after:
                    after += [later for later in self._way.after.get(source, ()) if later not in after]
                more = sorted((later for later in after[1:] if later in self._way.left), key=self._when)
                return " ".join([self._remedy(key, noun, account, causes), *self._too(more, key in self._way.rows)])
        return None

    def _when(self, key: _Place) -> tuple[datetime.date, int]:
        return _order(self._was[key][0])

    def _remedy(self, key: _Place, noun: str, account: str, causes: int) -> str:
        """What to do about one transaction left without its lot."""
        way = self._way
        leave = f"leave the rewritten transaction's leg in {account}"
        if causes > 1:
            leave = f"leave the rewritten transactions' legs in {account}"
        if key not in way.rows:
            taker = {own for leg in way.left[key] for own in way.gone_to[leg.at]}
            entry, given = self._was[key][0], way.left[key][0].booked[0]
            transfer = not unheld_lots.brings_back(entry, given)
            if (len(taker) == 1 and transfer) and any(
                leg.account in taker and leg.units.currency == given.units.currency for leg in entry.postings
            ):
                return f"The lot would be in {min(taker)} already, so take that {noun} out first, or {leave}."
            return f"Leave this change out, or change that {noun} to match."
        if not way.batch:
            return self._hand_edit(leave)
        rows = way.rows[key]
        old, new = rows[0].move
        that = f"that {noun}"
        batch = "in the same bea update transactions batch, one row each"
        if not rows[0].whole:
            places = unheld_lots._and([self._where(key, row.at[1]) for row in rows])
            legs = "leg" if len(rows) == 1 else "legs"
            return f"Retarget its {legs} at {places} with '{old}={new}' {batch}, or {leave}."
        if noun == "transfer":
            legs = "leg" if len(way.left[key]) == 1 else "legs"
            return f"Retarget {that}'s {legs} with '{old}={new}' {batch}, or {leave}."
        return f"Retarget {that} to {new} {batch}, or {leave}."

    def _hand_edit(self, leave: str) -> str:
        """The edit that no batch can write, as this ledger loads only with every file of it changed."""
        if self._by_hand:
            return "The edit by hand above covers it."
        self._by_hand = True
        places: dict[_Move, list[_Place]] = defaultdict(list)
        for at, move in sorted(self._way.lines.items()):
            places[move].append(at)
        edits = [
            f"write {new} for {old} at {unheld_lots._and([self._where(self._holder(at), at[1]) for at in where])}"
            for (old, new), where in places.items()
        ]
        return (
            "A batch writes one file at a time, and this ledger loads only with every file changed, so edit them by "
            f"hand: {unheld_lots._and(edits)}, then run bea check. Or {leave}."
        )

    def _holder(self, at: _Place) -> _Place:
        """Where the transaction of a posting line starts."""
        entry = self._booked[at][0][0]
        return at[0], entry.meta["lineno"]

    def _too(self, silent: Sequence[_Place], settled: bool) -> list[str]:
        """What is said of `silent` transactions left without their lot, beside one that is `settled` by its rows."""
        way, said = self._way, []
        named = {
            key: f"{self._deed(entry)[0]} at {self._where(key)}{_title(entry)} dated {entry.date}"
            for key in silent
            for entry in self._was[key][:1]
        }
        if stay := [f"the {name}" for key, name in named.items() if not (settled and key in way.rows)]:
            more = [f"{len(stay) - _DESCRIBED} more"] if len(stay) > _DESCRIBED else []
            gives = "gives up a lot this write moves" if len(stay) == 1 else "give up lots this write moves"
            text = f"{unheld_lots._and([*stay[:_DESCRIBED], *more])} also {gives}."
            said.append(text[0].upper() + text[1:])
        silent = [key for key in silent if key in way.rows] if settled and way.batch else []
        places: dict[_Move, list[str]] = defaultdict(list)
        for key in silent:
            for row in way.rows[key]:
                places[row.move].append(self._where(key, row.at[1]))
        for (old, new), where in places.items():
            if len(silent) == 1 and len(where) == 1:
                one = "it" if way.rows[silent[0]][0].whole else where[0]
                lead = f"The {named[silent[0]]} also gives up a lot this write moves: add a row for {one}"
            else:
                shown = where[:_LISTED] + ([f"{len(where) - _LISTED} more"] if len(where) > _LISTED else [])
                lead = f"Others give up a lot this write moves: add a row each for {unheld_lots._and(shown)}"
            said.append(f"{lead} with '{old}={new}'.")
        return said


def _posted(entry: Any) -> Counter[Any]:
    """What a transaction books, whichever way its postings are written."""
    return Counter((leg.account, leg.units, leg.cost, leg.price) for leg in entry.postings)


#: A lot of a commodity in an account.
_AccountLot = tuple[str, str, Any]


@dataclass(frozen=True)
class Books:
    """The ledger as it loads: before a write, with it, or with some of its lines edited by hand as well."""

    entries: Sequence[Any]
    #: Of those with edits, the ones that the ledger did not have before the write.
    errors: Sequence[Any]
    #: The file and line that metadata names, as if the edits had added no line.
    place: Callable[[Mapping[str, Any]], _Place]

    @cached_property
    def transactions(self) -> dict[_Place, Any]:
        """By where they start."""
        from beancount.core.data import Transaction

        return {self.place(entry.meta): entry for entry in self.entries if isinstance(entry, Transaction)}

    @cached_property
    def _lots(self) -> dict[_AccountLot, list[tuple[tuple[datetime.date, int], Decimal]]]:
        """What each lot comes to after each posting to it."""
        from beancount.core.data import Transaction

        lots: dict[_AccountLot, list[tuple[tuple[datetime.date, int], Decimal]]] = {}
        for entry in self.entries:
            postings: Sequence[Any] = entry.postings if isinstance(entry, Transaction) else ()
            for leg in postings:
                if leg.cost is not None:
                    lot = lots.setdefault((leg.account, leg.units.currency, leg.cost), [])
                    lot.append((_order(entry), leg.units.number + (lot[-1][1] if lot else 0)))
        return lots

    def lots_of(self, place: tuple[str, str]) -> list[_AccountLot]:
        """Every lot that an account has held of a commodity."""
        return [lot for lot in self._lots if lot[:2] == place]

    def held(self, lot: _AccountLot, entry: Any) -> Decimal:
        """How many units of a lot there are ahead of a transaction."""
        after = self._lots.get(lot, [])
        at = bisect.bisect_left(after, _order(entry), key=lambda one: one[0])
        return after[at - 1][1] if at else Decimal(0)


class Told(NamedTuple):
    """What a transaction that booked until the write is told: at its own error, or once for all of them."""

    hints: tuple[str, ...] = ()
    advice: tuple[str, ...] = ()
    #: The first lines of the transactions the write adds that make it fail, the texts of those rows of a batch that do
    #: without the others, and the transaction that fails, as typed.
    causes: tuple[int, ...] = ()
    alone: tuple[str, ...] = ()
    undone: Any = None


UNTOLD = Told()

#: How the line begins that says where to edit; what to write there comes under it.
EDIT_AT = "In place of "

#: How often the edits are tried: one can bring out another transaction that needs one.
_ROUNDS = 3

#: A posting line: up to its amount, that, its cost, its price, and a comment.
_COSTED = re.compile(
    r"(?P<account>\s*(?:\S\s+)?[^\s;{\"]{2,}\s+)(?P<amount>[^{;\"]*?)\s*"
    r"(?P<cost>\{\{?(?:\"(?:\\.|[^\"\\])*\"|[^\"{}])*\}\}?)(?P<price>[^;]*?)(?P<comment>\s*;.*)?"
)
#: One without a cost: up to its number, that, and the rest.
_STATED = re.compile(r"(?P<account>\s*(?:\S\s+)?[^\s;]{2,}\s+)(?P<number>[-+*/().,\d\s]*\d[).]*)(?P<rest>\s*[A-Z].*)")


@dataclass
class _Failing:
    """A transaction that booked until the write changed what its account holds, and that the write leaves as it is."""

    key: _Place
    #: As it booked before the write, and as typed.
    entry: Any
    typed: Any
    #: Whether it books other lots now and does not balance, or does not book.
    unbalanced: bool
    #: Its posting lines that take lots the write can have to do with.
    legs: list[_Leg] = field(default_factory=list)
    #: The units of each lot that the write adds ahead of it, takes ahead of it, and takes of what it took.
    adds: dict[_AccountLot, Decimal] = field(default_factory=dict)
    takes: dict[_AccountLot, Decimal] = field(default_factory=dict)
    lacks: dict[_AccountLot, Decimal] = field(default_factory=dict)
    #: The transactions of the write that do, and those of them that would without the others.
    causes: list[Any] = field(default_factory=list)
    alone: list[Any] = field(default_factory=list)
    #: Whether it had no lot to take, and opened a short.
    short: bool = False


def _can_take(failing: _Failing) -> bool:
    """Whether a posting as typed can take a lot the write adds."""
    typed = [lot_specs._cost_terms(leg.typed.cost, leg.typed.units) for leg in failing.legs if leg.typed is not None]
    return any(
        lot_specs._lot_matches(wanted, lot_specs._cost_terms(lot[2], None)) for wanted in typed for lot in failing.adds
    )


class _Figure(NamedTuple):
    """What a transaction states that depends on the lots it takes, by its amounts before the write."""

    #: `cost`, `gain`, or nothing where they do not tell.
    what: str
    #: For a cost: the posting lines that state it and the lines that take those lots, several of each where alike.
    costs: Collection[tuple[tuple[int, ...], Collection[frozenset[int]]]] = ()


class _Settled(NamedTuple):
    """The transactions that fail, those whose lots can be named, and the ledger with that done."""

    failing: dict[_Place, _Failing]
    #: By transaction, what to write in place of which of its lines.
    lines: dict[_Place, dict[int, list[str]]]
    #: The ledger with those lines, and with any that did not help its transaction, which are not among them.
    tried: Books | None
    #: Whether there were none of these.
    alone: bool = True


class Rebooked:
    """The transactions that booked until a write changed the lots their accounts hold (w1/761).

    What each took is read from the ledger as it booked before the write. The
    lines that name those lots are tried on the ledger with the write, and
    given only where each transaction then books just as it did.
    """

    def __init__(
        self,
        update: Update,
        tried: Callable[[Mapping[Path, Mapping[int, Sequence[str]]]], Books | None],
        row_at: Callable[[int], str] | None,
        *,
        needs_flag: bool,
        has_flag: bool,
    ) -> None:
        self._update = update
        self._load = update._load
        self._before = self._books(self._load.before.entries, self._load.before.errors)
        self._now = self._books(self._load.entries, self._load.errors)
        self._try = tried
        self._row_at = row_at
        self._needs_flag = needs_flag  # an older error stays with the write, and `--allow-errors` was not given
        self._has_flag = has_flag  # it was given

    def _books(self, entries: Sequence[Any], errors: Sequence[Any]) -> Books:
        path = self._update._path
        return Books(entries, errors, lambda meta: (path(meta.get("filename", "")), meta.get("lineno") or 0))

    def told(self, source: Mapping[str, Any]) -> Told:
        """What the transaction with an error at `source` is told, where the write's lots are known to be why."""
        blamed = self.blamed(source)
        if blamed == UNTOLD:
            return UNTOLD
        key = self._holds(self._now.place(source))
        assert key is not None
        if key in self._settled.lines:
            return blamed._replace(advice=self._naming)
        if key in self._restated:
            return blamed._replace(advice=self._restating)
        return blamed._replace(hints=(self._left(self._failing[key]),))

    def blamed(self, source: Mapping[str, Any]) -> Told:
        """Which transactions of the write make the one with an error at `source` fail, for one told in other words."""
        key = self._holds(self._now.place(source))
        if key is None or key not in self._failing:
            return UNTOLD
        failing = self._failing[key]

        def lines(entries: Sequence[Any]) -> tuple[int, ...]:
            return tuple(entry.meta["lineno"] for entry in entries if self._update._key(entry) not in self._was)

        alone = tuple(map(self._row_at, lines(failing.alone))) if self._row_at is not None else ()
        return Told((), (), lines(failing.causes), alone, failing.typed)

    # Which transactions fail, and for which lots.

    @property
    def _was(self) -> Mapping[_Place, list[Any]]:
        return self._update._was

    def _holds(self, at: _Place) -> _Place | None:
        """The transaction, one that booked before the write, that has a line of its own at `at` with it."""
        key = self._update.booked_at(*at)
        typed = self._update._as_typed(key) if key is not None else None
        if key is None or typed is None:
            return None
        lines = (key[1], *(_line(leg) for leg in typed.postings))
        return key if at[1] in {self._update._line_now(key, line) for line in lines} else None

    @cached_property
    def _failing(self) -> dict[_Place, _Failing]:
        """Those that the errors of the write are about."""
        found = {}
        before: set[tuple[str, str]] = set()
        for error in self._now.errors:
            message = str(getattr(error, "message", ""))
            key = self._holds(self._now.place(error.source or {})) if standing._UNBOOKED.search(message) else None
            if key is not None:
                if (failing := self._judged(key, message, self._now, shifted=before)) is not None:
                    found[key] = failing
                before |= {(leg.account, leg.units.currency) for leg in self._was[key][0].postings}
        return found

    def _entry(self, key: _Place, books: Books) -> Any:
        """A transaction as a load has it, or as it was where that dropped it."""
        return books.transactions.get((key[0], self._update._line_now(key, key[1])), self._was[key][0])

    @cached_property
    def _changes(self) -> list[tuple[Any, dict[_AccountLot, Decimal]]]:
        """The write's own transactions in load order, each with the units of each lot it adds or takes."""
        found = []
        for change in self._update.changes:
            if change.rewritten or change.replaced is None:
                units: dict[_AccountLot, Decimal] = defaultdict(Decimal)
                for sign, entry in ((1, change.entry), (-1, change.replaced)):
                    for leg in entry.postings if entry is not None else ():
                        if leg.cost is not None:
                            units[leg.account, leg.units.currency, leg.cost] += sign * leg.units.number
                found.append((change.entry, {lot: number for lot, number in units.items() if number}))
        return found

    def _judged(
        self, key: _Place, message: str, books: Books, *, shifted: Collection[tuple[str, str]] = ()
    ) -> _Failing | None:
        """A transaction with the lots it took, where the write changes those it can take; else None.

        `shifted` is what the older ones that fail move, by account and commodity: how many units it finds of that
        hangs on them as well.
        """
        update, unbalanced = self._update, "does not balance" in message
        typed = update._as_typed(key)
        if len(self._was[key]) != 1 or typed is None or key in update._lost:
            return None
        loaded = self._entry(key, books)
        ahead = [(entry, lots) for entry, lots in self._changes if _order(entry) < _order(loaded)]
        changed: dict[_AccountLot, Decimal] = defaultdict(Decimal)
        for _, lots in ahead:
            for lot, units in lots.items():
                changed[lot] += units
        # More lots leave it open which are taken; they are never why one is missing.
        ambiguous = any(kind in message for kind in ("Ambiguous matches for ", "Failed to categorize posting "))
        failing = _Failing(key, self._was[key][0], typed, unbalanced)
        taken = {(leg.account, leg.units.currency, leg.cost) for leg in loaded.postings}
        sooner: set[_AccountLot] = set()  # added lots that booking takes ahead of those it took
        missing = False  # a lot it took that an older one, which fails, has not brought in
        asks: list[tuple[Any, dict[_AccountLot, Decimal]]] = []
        for line in typed.postings:
            legs = [leg for leg in failing.entry.postings if _line(leg) == _line(line) and leg.cost is not None]
            if not legs or line.cost is None:
                continue
            if (key[0], _line(line)) in self._load.before.rows.get(key, {}):
                return None  # another row of the batch moves the posting to an account with other lots
            asked: dict[_AccountLot, Decimal] = defaultdict(Decimal)
            for leg in legs:
                asked[leg.account, leg.units.currency, leg.cost] += leg.units.number
            wanted, gives = lot_specs._cost_terms(line.cost, line.units), legs[0].units.number < 0
            place = next(iter(asked))[:2]
            near = {lot: units for lot, units in changed.items() if units and lot[:2] == place}
            takes = {lot: units for lot, units in near.items() if (units < 0) == gives}
            adds = {
                lot: units
                for lot, units in near.items()
                if (units < 0) != gives
                and (unbalanced or (ambiguous and lot_specs._lot_matches(wanted, lot_specs._cost_terms(lot[2], None))))
            }
            if any(self._before.held(lot, failing.entry) * units >= 0 for lot, units in asked.items()):
                # It brought its units in, which no lot changes, or it opened a short where it now can take a lot.
                if unbalanced and (wanted[0] is not None or not adds.keys() & taken):
                    continue
                both = [leg for leg in failing.entry.postings if (leg.account, leg.units.currency) == place]
                if adds and any(leg.units.number * legs[0].units.number < 0 for leg in both):
                    return None  # it gives up a part of what it brings in, which it is told apart (w1/769)
                failing.short, takes = bool(adds), {}
            if adds or takes:
                failing.legs.append(_Leg((key[0], _line(line)), line, legs))
                asks.append((wanted, asked))
            failing.adds |= adds
            failing.takes |= takes
            for lot, units in asked.items():
                left = books.held(lot, loaded) * (1 if units < 0 else -1)  # below zero where the write opened a short
                if left >= abs(units):
                    continue
                if lot in takes or (takes and place not in shifted):
                    failing.lacks[lot] = -units
                else:
                    missing = True
            if (rank := self._rank(line.account)) is not None:
                sooner |= {lot for lot in adds if any(rank(lot[2]) <= rank(leg.cost) for leg in legs)}
        why: set[_AccountLot] = set()
        for account, commodity in {lot[:2] for lot in failing.lacks}:  # a lot of one commodity is no lack of another
            near = {lot: units for lot, units in failing.takes.items() if lot[:2] == (account, commodity)}
            why |= failing.lacks.keys() & near.keys() or near.keys()
        if unbalanced:
            why |= failing.adds.keys() & (taken | sooner)
        elif not failing.lacks:
            why = set(failing.adds)
        causes = [(entry, lots) for entry, lots in ahead if why & lots.keys()]
        failing.causes = [entry for entry, _ in causes]
        enough = failing.adds.keys() if ambiguous else sooner
        failing.alone = [
            entry
            for entry, lots in causes
            if any(lots.get(lot, 0) * failing.adds[lot] > 0 for lot in enough)
            or any(self._leaves_too_few(failing, *ask, lots) for ask in asks)
        ]
        if causes:  # what they do; else the lots of the write that only shift which others are taken
            theirs = {lot for _, lots in causes for lot in lots}
            failing.adds = {lot: units for lot, units in failing.adds.items() if lot in theirs}
            failing.takes = {lot: units for lot, units in failing.takes.items() if lot in theirs}
        elif missing:
            return None  # it books again once the older one does
        return failing if failing.adds or failing.lacks or (unbalanced and failing.takes) else None

    def _leaves_too_few(
        self, failing: _Failing, wanted: Any, asked: Mapping[_AccountLot, Decimal], moved: Mapping[_AccountLot, Decimal]
    ) -> bool:
        """Whether what one transaction moves leaves too few units of the lots that a posting took, or can take."""
        units = sum(asked.values(), Decimal(0))
        sign = -1 if units > 0 else 1
        if failing.unbalanced:
            return any(
                sign * (self._before.held(lot, failing.entry) + moved.get(lot, 0)) < abs(number)
                for lot, number in asked.items()
            )
        place = next(iter(asked))[:2]
        held = sum(
            self._before.held(lot, failing.entry) + moved.get(lot, 0)
            for lot in {*self._before.lots_of(place), *(lot for lot in moved if lot[:2] == place)}
            if lot_specs._lot_matches(wanted, lot_specs._cost_terms(lot[2], None))
        )
        return sign * held < abs(units)

    def _rank(self, account: str) -> Callable[[Any], Any] | None:
        """What booking sorts the lots of an account by, where it picks among them."""
        from beancount.core.data import Booking

        ranks: dict[Any, Callable[[Any], Any]] = {
            Booking.FIFO: lambda cost: cost.date,
            Booking.LIFO: lambda cost: -cost.date.toordinal(),
            Booking.HIFO: lambda cost: -cost.number,
        }
        return ranks.get(self._update._methods[account])

    # The lines that name the lots each took.

    @cached_property
    def _settled(self) -> _Settled:
        """What is left once the lots that can be named are.

        Naming one lets the next take what it took, or fail where the first
        one's postings were missing, so the lines are tried again with those.
        Under FIFO booking a small lot reaches one sale after the other so,
        and the last round names all that are left.
        """
        failing, more = dict[_Place, _Failing](), self._failing
        stuck: set[_Place] = set()
        for left in reversed(range(_ROUNDS)):
            failing = dict(sorted((failing | more).items(), key=lambda item: _order(item[1].entry)))
            lines = {key: new for key, one in failing.items() if key not in stuck and (new := self._lines(one))}
            tried = self._edited(lines) if lines else None
            if tried is None:
                return _Settled(failing, {}, None)
            as_before = {key for key in lines if self._stands(failing[key].entry, self._entry(key, tried))}
            more = {key: one for key, one in self._moved(tried).items() if key not in failing}
            if not more and lines.keys() == as_before:
                return _Settled(failing, lines, tried)
            if not more:  # else one can book as it did once those name theirs too
                stuck |= lines.keys() - as_before
            if left == 1 and any(one.unbalanced for one in more.values()):
                more = {key: one for key, one in self._reached(self._was, self._now).items() if _can_take(one)} | more
        return _Settled(
            failing, {key: lines[key] for key in lines if key in as_before}, tried, lines.keys() == as_before
        )

    def _edited(self, lines: Mapping[_Place, Mapping[int, list[str]]]) -> Books | None:
        """The ledger with the write and with these lines in place of its own."""
        edits: dict[Path, dict[int, Sequence[str]]] = defaultdict(dict)
        for key, own in lines.items():
            for line, texts in own.items():
                edits[key[0]][self._update._line_now(key, line)] = texts
        return self._try(edits)

    def _moved(self, tried: Books) -> dict[_Place, _Failing]:
        """Those that take other lots once the edits are made, whether their amounts then balance or are left blank.

        What an edit is given for, that the gains stay as they are, holds for all of them (w1/761).
        """
        after = tried.transactions
        moved = [
            key
            for key, [entry, *_] in self._was.items()
            if (now := after.get((key[0], self._update._line_now(key, key[1])))) is not None
            and not self._stands(entry, now)
        ]
        return self._reached(moved, tried)

    def _stands(self, entry: Any, now: Any) -> bool:
        """Whether a transaction books as it did before the write."""
        return _posted(now) == _posted(entry)

    def _reached(self, keys: Iterable[_Place], books: Books) -> dict[_Place, _Failing]:
        """Of these transactions, those that booked before, can take a lot of the write, and can name their own."""
        found = {}
        for path, start in keys:
            if start not in self._update._failed.get(path, ()):
                failing = self._judged((path, start), "Transaction does not balance", books)
                if failing is not None and self._lines(failing):
                    found[path, start] = failing
        return found

    def _lines(self, failing: _Failing) -> dict[int, list[str]]:
        """What to write for the posting lines that leave their lots open, by line; empty where nothing would do."""
        lines: dict[int, list[str]] = {}
        for leg in failing.legs if not failing.lacks else ():
            terms = lot_specs._cost_terms(leg.typed.cost, leg.typed.units) if leg.typed is not None else ()
            if [terms] == [lot_specs._cost_terms(own.cost, own.units) for own in leg.booked]:
                continue
            found = _COSTED.fullmatch(self._text(leg.at))
            if found is None:
                return {}
            if len(leg.booked) == 1:
                at = found.start("cost"), found.end("cost")
                lines[leg.at[1]] = [
                    found.string[: at[0]] + lot_specs._lot_spec(leg.booked[0].cost) + found.string[at[1] :]
                ]
                continue
            # Labeled lots first: sold whole, they leave the unlabeled one all that its cost and date match (w1/463).
            alike: dict[Any, list[Any]] = defaultdict(list)
            for own in leg.booked:
                alike[own.cost._replace(label=None)].append(own)
            lines[leg.at[1]] = [
                f"{found['account']}{format(own.units.number, 'f')} {own.units.currency} "
                f"{lot_specs._lot_spec(own.cost)}"
                + (f" @ {format(own.price.number, 'f')} {own.price.currency}" if own.price is not None else "")
                for lots in alike.values()
                for own in sorted(lots, key=lambda own: own.cost.label is None)
            ]
            lines[leg.at[1]][0] += found["comment"] or ""
        return lines

    def _text(self, at: _Place) -> str:
        """A line of a file as it stands."""
        return self._load.original_lines[at[0]][at[1] - 1].decode("utf-8", errors="replace").rstrip()

    # The figure that depends on the lots.

    def _figure(self, entry: Any) -> _Figure:
        """Which of a transaction's amounts depends on the lots it takes, as it booked before the write (w1/774).

        It is the cost where an expense states just what the lots cost, as for
        goods sold, used up or written off. For shares it is the gain. Where a
        fee equals the cost, a price tells: the income is the gain if it is
        what the units sold for less their cost.

        An income is not taken for the gain where it may be what the units
        sold for, which no lot changes: where it is their price, where the
        expenses have room for the whole cost, or where some of the amounts
        beside the money received come to it, as a cost over two accounts or
        one that work in progress takes. Then what to change is not known.
        """
        from beancount.core import convert, interpolate

        options, cost = self._load.before.options, _lots_cost(entry.postings)
        if len(cost) != 1:
            return _Figure("gain")
        [(currency, spent)] = cost.items()
        tolerances = interpolate.infer_tolerances(entry.postings, options)  # type: ignore[no-untyped-call]
        off = tolerances.get(currency, Decimal(0))
        if spent <= off:
            return _Figure("gain")
        amounts: dict[str, list[tuple[Any, Decimal]]] = defaultdict(list)
        for leg in entry.postings:
            weight: Any = convert.get_weight(leg)  # type: ignore[no-untyped-call]
            if leg.cost is None and weight.currency == currency:
                amounts[leg.account.split(":", 1)[0]].append((_line(leg), weight.number))
        income = options["name_income"]
        money = [n for root in (options["name_assets"], options["name_liabilities"]) for _, n in amounts.pop(root, ())]
        earned = [number for _, number in amounts.pop(income, ())]
        stated = [one for own in amounts.values() for one in own]
        gives = [leg for leg in entry.postings if leg.cost is not None and leg.units.number < 0]
        priced = all(leg.price is not None for leg in gives)
        sold = [-sum(leg.units.number * leg.price.number for leg in gives)] if priced else []
        if any(abs(sum(earned) - (spent - each)) <= off for each in sold if earned):
            return _Figure("gain")
        if len(gives) == sum(leg.cost is not None for leg in entry.postings):
            ways = set(self._ways(gives, stated, off))
            if len(ways) == 1:
                return _Figure("cost", ways.pop())
        expenses = [number for _, number in stated]
        if sum(number for number in expenses if number > 0) >= spent - off:
            return _Figure("")
        if not any(leg.account.split(":", 1)[0] == income for leg in entry.postings):
            made = any(abs(number - (spent - each)) <= off for number in [*expenses, Decimal(0)] for each in sold)
            return _Figure("gain" if made else "")
        others = money + expenses
        net = -sum(leg.units.number * leg.cost.number for leg in entry.postings if leg.cost is not None)
        beside = [others[:at] + others[at + 1 :] for at, number in enumerate(money) if number > 0]
        if any(_come_to(rest, each, off) for rest in beside for each in {spent, net}):
            return _Figure("")
        return _Figure("" if any(abs(number + each) <= off for number in earned for each in sold) else "gain")

    @staticmethod
    def _ways(
        gives: Sequence[Any], stated: Sequence[tuple[Any, Decimal]], off: Decimal
    ) -> Iterator[frozenset[tuple[tuple[int, ...], frozenset[frozenset[int]]]]]:
        """How postings can state the cost of the lots given up: all in one, one each, or one per commodity.

        Each lot has its cost stated once, and as many postings state one as there are lots of that cost.
        """
        for by in (lambda leg: None, lambda leg: leg.units.currency, _line):
            groups: dict[Any, list[Any]] = defaultdict(list)
            for leg in gives:
                groups[by(leg)].append(leg)
            found: dict[tuple[int, ...], set[frozenset[int]]] = defaultdict(set)
            for legs in groups.values():
                [cost] = _lots_cost(legs).values()
                lines = tuple(line for line, number in stated if abs(number - cost) <= off)
                found[lines].add(frozenset(_line(leg) for leg in legs))
            used = [line for lines in found for line in lines]
            others, [whole] = [number for line, number in stated if line not in used], _lots_cost(gives).values()
            once = all(len(lines) == len(own) for lines, own in found.items())
            if once and not _come_to(others, whole, off):  # else these may as well be the cost, over two accounts
                yield frozenset((lines, frozenset(own)) for lines, own in found.items())

    def _stated(self, failing: _Failing, books: Books) -> dict[int, list[str]]:
        """The lines with that figure for the lots `books` have it take; empty where none is known to be it."""
        figure = self._figure(failing.entry)
        return self._gain(failing, books) if figure.what == "gain" else self._cost(failing, figure, books)

    def _cost(self, failing: _Failing, figure: _Figure, books: Books) -> dict[int, list[str]]:
        """The lines that state what the lots cost."""
        from beancount.core import interpolate

        lots = [leg for leg in self._entry(failing.key, books).postings if leg.cost is not None]
        typed, options = {_line(leg): leg for leg in failing.typed.postings}, self._load.before.options
        new: dict[int, Any] = {}
        for lines, sets in figure.costs:
            costs = []
            for own in sets:
                at = {self._update._line_now(failing.key, line) for line in own}
                cost = _lots_cost(leg for leg in lots if books.place(leg.meta or {})[1] in at)
                if cost not in costs:
                    costs.append(cost)
            for line in lines:
                leg = typed.get(line)
                if leg is None or _is_open(leg) or [*costs[0]] != [leg.units.currency]:
                    return {}
                if len(costs) > 1:
                    return {}  # which of them is of which lots is not known
                new[line] = leg.units._replace(number=costs[0][leg.units.currency])
        # To the places it was stated in, or to those of the ledger, where the transaction balances with that.
        for places in (None, self._places, {}):
            stated = {}
            for line, units in new.items():
                to = _decimals(typed[line].units.number) if places is None else places.get(units.currency)
                stated[line] = units if to is None else units._replace(number=_quantized(units.number, to))
            others = [leg for leg in failing.entry.postings if leg.cost is None]
            postings = lots + [leg._replace(units=stated.get(_line(leg), leg.units)) for leg in others]
            tolerances = interpolate.infer_tolerances(postings, options)  # type: ignore[no-untyped-call]
            if interpolate.compute_residual(postings).is_small(tolerances):  # type: ignore[no-untyped-call]
                break
        said = {}
        for line, units in sorted(stated.items()):
            found = _STATED.fullmatch(self._text((failing.key[0], line)))
            if found is None:
                return {}
            if units != typed[line].units:
                said[line] = [f"{found['account']}{format(units.number, 'f')}{found['rest']}"]
        return said

    def _stand(
        self, stated: Mapping[_Place, dict[int, list[str]]], along: Mapping[_Place, dict[int, list[str]]]
    ) -> dict[_Place, dict[int, list[str]]]:
        """Of the lines that state a figure, those with which a transaction books, its other amounts as they were.

        They are tried on the ledger with the write, with the edits `along` with them.
        """
        stated = {key: lines for key, lines in stated.items() if lines}
        books = self._edited({**along, **stated}) if stated else None
        if books is None:
            return {}
        failed = {self._holds(books.place(error.source or {})) for error in books.errors}

        def others(entry: Any, place: Callable[[Any], _Place], lines: Collection[int]) -> Counter[Any]:
            return Counter(
                (leg.account, leg.units, leg.price)
                for leg in entry.postings
                if leg.cost is None and place(leg.meta or {})[1] not in lines
            )

        kept = {}
        for key, lines in stated.items():
            now = {self._update._line_now(key, line) for line in lines}
            before = others(self._was[key][0], self._before.place, lines)
            if key not in failed and others(self._entry(key, books), books.place, now) == before:
                kept[key] = lines
        return kept

    def _gain(self, failing: _Failing, books: Books) -> dict[int, list[str]]:
        """The line with the gain that a sale states, for the lots `books` have it take; empty where it is not one."""
        from beancount.core import interpolate
        from beancount.core.amount import Amount
        from beancount.core.inventory import Inventory

        loaded = self._entry(failing.key, books)
        left = interpolate.compute_residual(loaded.postings)  # type: ignore[no-untyped-call]
        income = self._load.before.options["name_income"]
        stated = [
            leg
            for leg in failing.typed.postings
            if leg.account.split(":", 1)[0] == income and leg.cost is None and leg.price is None and not _is_open(leg)
        ]
        if (
            not failing.unbalanced
            or self._noun(failing) != "sale"
            or len(stated) != 1
            or left.currencies() != {stated[0].units.currency}
        ):
            return {}
        units, off = stated[0].units, left.get_only_position().units.number
        found = _STATED.fullmatch(self._text((failing.key[0], _line(stated[0]))))
        if found is None:
            return {}
        # To the cents it was stated in, where the transaction balances with that.
        number = (units.number - off).quantize(units.number)
        rest = Inventory()
        rest.add_amount(Amount(number - (units.number - off), units.currency))
        options = self._load.before.options
        tolerances = interpolate.infer_tolerances(loaded.postings, options)  # type: ignore[no-untyped-call]
        if not rest.is_small(tolerances):  # type: ignore[no-untyped-call]
            number = units.number - off
        return {_line(stated[0]): [f"{found['account']}{format(number, 'f')}{found['rest']}"]}

    # What a refusal says.

    @cached_property
    def _naming(self) -> tuple[str, ...]:
        """What the write does to those whose lots can be named, and the lines that name them."""
        failing, lines, tried, _ = self._settled
        named = [failing[key] for key in failing if key in lines]
        # To state the figures is a way on where that answers all of them, and as the lots are taken now.
        stated = {key: self._stated(one, self._now) for key, one in self._failing.items()}
        choice = not self._restated and all(stated.values()) and self._stand(stated, {}) == stated
        several = len(named) > 1
        lots = "lots" if several or sum(len(texts) for texts in lines[named[0].key].values()) > 1 else "lot"
        name = f"name the {lots} {'they take' if several else 'it takes'} today"
        keep = "they book as they did" if several else "it books as it did"
        [what, *more] = {self._kept(one, choice) for one in named}
        if what and not more:
            keep = f"their {what}s stay as they are" if several else f"its {what} stays as it is"
        said = [self._lead(named, costing=not choice)]
        if choice:
            said.append(f"Do one of two things, then {self._again()}. So that {keep}, {name}.")
        else:
            said.append(f"{name[0].upper()}{name[1:]}, so that {keep}, then {self._again()}.")
        if len(named) > _LISTED:
            said.append(self._first_of(named))
        elif tried is not None and tried.errors:
            said.append("The other errors here stay until they are answered too.")
        advice = [" ".join([*said, *self._renumbered(lines)]), *self._shown(named, lines)]
        if choice:
            told = [self._failing[key] for key in stated]
            or_state = [f"Or state the {self._figures_now(told, stated)}."]
            if self._unbalancing(told):
                or_state.append("The command then needs --allow-errors, as the ledger does not balance until it runs.")
            if len(told) > _LISTED:
                or_state.append(self._first_of(told))
            advice += [" ".join(or_state), *self._shown(told, stated)]
        return tuple(advice)

    def _kept(self, failing: _Failing, choice: bool) -> str:
        """The figure of one that stays as it is with its lots named: the gain or the cost of a sale, or nothing."""
        what = self._figure(failing.entry).what
        return what if self._noun(failing) == "sale" or (choice and what == "cost") else ""

    @cached_property
    def _named(self) -> dict[_Place, dict[int, list[str]]]:
        """The lines that name lots, where one that has an error is told them."""
        lines = self._settled.lines
        return lines if lines.keys() & self._failing.keys() else {}

    @cached_property
    def _restated(self) -> dict[_Place, dict[int, list[str]]]:
        """For those that take other lots, and that no line can give theirs back, the line with the figure they make.

        It is the one they make once the others name theirs, where these are told to.
        """
        failing, lines, tried, _ = self._settled
        books = tried if tried is not None and self._named else self._now
        left = {key: self._stated(one, books) for key, one in failing.items() if key not in lines}
        return self._stand(left, self._named)

    @cached_property
    def _restating(self) -> tuple[str, ...]:
        told = [self._settled.failing[key] for key in self._restated]
        figures = self._figures_now(told, self._restated)
        said = [self._lead(told), f"State the {figures}, then {self._again(stating=told)}."]
        if len(told) > _LISTED:
            said.append(self._first_of(told))
        listed = list(self._named.items())[:_LISTED]
        added = [(key[0], line) for key, own in listed for line, texts in own.items() if len(texts) > 1]
        edits = [(key[0], line) for key, own in list(self._restated.items())[:_LISTED] for line in own]
        if any(path == at and line < own for path, line in added for at, own in edits):
            these = "these edits" if len(edits) > 1 else "this edit"
            said.append(f"Make {these} before those that name lots, so that the line numbers stay right.")
        return (" ".join(said), *self._shown(told, self._restated))

    def _unbalancing(self, stated: Sequence[_Failing]) -> bool:
        """Whether the write is refused once these state their figures, as an update and an import then are (w1/774).

        They ask for a ledger that loads. One that has no lot until the write takes its cost from what it states.
        """
        if self._has_flag or all(one.short for one in stated):
            return False
        imported = any(isinstance(text, refusals.RowText) and text.form == "chained" for text in self._rows)
        return imported or any(change.rewritten for change in self._update.changes)

    @cached_property
    def _rows(self) -> list[str]:
        """The texts of a batch, an import or a command that added the lots."""
        return [self._row_at(entry.meta["lineno"]) for entry, _ in self._changes] if self._row_at is not None else []

    def _again(self, *, stating: Sequence[_Failing] = ()) -> str:
        """The step after the edits. Of a batch, the rows that are not refused may be written by then."""
        given = []
        if self._load.before.rows or any(
            isinstance(text, refusals.RowText) and text.form == "rows" for text in self._rows
        ):
            given.append("the rows that were not written")
        if self._needs_flag:
            given.append("--allow-errors for the errors that the ledger had before")
        if self._unbalancing(stating):
            given.append("--allow-errors, as the ledger does not balance until then")
        return "run the same command again" + (f" with {unheld_lots._and(given)}" if given else "")

    @staticmethod
    def _first_of(told: Sequence[_Failing]) -> str:
        return f"These are the first {_LISTED} of {len(told)}: that command then names the next."

    def _figures_now(self, failing: Sequence[_Failing], lines: Mapping[_Place, Mapping[int, list[str]]]) -> str:
        """`gain that FIFO booking now makes`."""
        under, several = self._method(failing), len(failing) > 1
        ending = "s" if several or len(lines[failing[0].key]) > 1 else ""
        figures = sorted({self._figure(one.entry).what for one in failing})
        names = unheld_lots._and([f"{what}{ending}" for what in figures])
        if under:
            return f"{names} that {under} now makes"
        return f"{names} they now make" if several else f"{names} it now makes"

    def _renumbered(self, lines: Mapping[_Place, Mapping[int, list[str]]]) -> list[str]:
        """What edits that add lines do to the lines named here, and to the ones an update finds its entries by."""
        added = [(key[0], line, len(texts) - 1) for key in list(lines)[:_LISTED] for line, texts in lines[key].items()]
        if not any(more for _, _, more in added):
            return []
        said = ["Edit from the last line up, as here, so that the line numbers stay right."] if len(added) > 1 else []
        for change in self._update.changes:
            path, was = self._update._key(change.entry)
            above = sum(more for at, line, more in added if change.rewritten and at == path and line < was)
            if above:
                stands = self._load.filenames.line(path, was)
                said.append(f"The transaction at {self._update._where((path, was))} is then at line {stands + above}.")
        return said

    def _shown(self, told: Sequence[_Failing], lines: Mapping[_Place, Mapping[int, list[str]]]) -> list[str]:
        """The edits, each place with what to write there; from the end of a file where one adds lines."""
        edits = [(one, line, texts) for one in told[:_LISTED] for line, texts in lines[one.key].items()]
        if any(len(texts) > 1 for _, _, texts in edits):
            edits.sort(key=lambda edit: (edit[0].key[0], edit[1]), reverse=True)
        shown = []
        for one, line, texts in edits:
            which = f", in the {self._noun(one)} dated {one.entry.date}" if len(told) > 1 else ""
            shown.append(f"{EDIT_AT}{self._update._where(one.key, line)}{which}, write:")
            shown += [f"  {text.strip()}" for text in texts]
        return shown

    def _left(self, failing: _Failing) -> str:
        """What one is told whose lots no line can name."""
        update, noun = self._update, self._noun(failing)
        match = f"Leave this change out, or change that {noun} to match."
        if failing.lacks and not failing.unbalanced:
            said = []
            for held in dict.fromkeys(lot[:2] for lot in failing.lacks):
                legs = [leg for leg in failing.legs if (leg.account, leg.booked[0].units.currency) == held]
                shown = "; ".join(self._described(entry) for entry in failing.causes[:_DESCRIBED])
                lost = unheld_lots._and(
                    [
                        f"{format(units, 'f')} {lot[1]} {lot_specs._lot_spec(lot[2])}"
                        for lot, units in failing.lacks.items()
                        if lot[:2] == held
                    ]
                )
                deed = unheld_lots._deed(
                    failing.entry, [own for leg in legs for own in leg.booked], self._load.before.options
                )
                lacks = f"no longer holds {lost} on {failing.entry.date}, so that {noun} has no such lot"
                quoted = " and ".join(self._quoted(leg) for leg in legs).strip('"')
                where = update._where(failing.key)
                said.append(unheld_lots.taken_text(failing.entry, quoted, *held, shown, where, deed, lacks=lacks))
            return " ".join([*said, match])
        lead = self._lead([failing], costing=True)
        if failing.short and not failing.unbalanced:
            one, what = lot_specs._lot_spec(next(iter(failing.adds))[2]), self._figure(failing.entry).what or "gain"
            name = f"Name it there, as {one}, and the {what}, then {self._again()}."
            return f"{lead} It had none to take until now. {name}"
        bare = {lot[:2] + (lot[2]._replace(label=None),) for lot in failing.adds if lot[2].label}
        if any((own.account, own.units.currency, own.cost) in bare for leg in failing.legs for own in leg.booked):
            return (
                f"{lead} The lot it takes today has no label, and Beancount cannot name it beside one that has a label "
                "and the same cost and date. Leave the label out of the new posting, which makes the two one lot, or "
                f"label the older one too, where it was bought and in that {noun}."
            )
        return f"{lead} {match}"

    def _noun(self, failing: _Failing) -> str:
        return self._update._deed(failing.entry)[0]

    def _method(self, failing: Sequence[_Failing]) -> str:
        """`FIFO booking`, where they all have one that picks among the lots."""
        from beancount.core.data import Booking

        methods = {self._update._methods[own.account] for one in failing for leg in one.legs for own in leg.booked}
        [method, *others] = methods
        return "" if others or method in (None, Booking.STRICT) else f"{method.name} booking"

    @staticmethod
    def _quoted(leg: _Leg) -> str:
        """A posting that takes units, as typed."""
        booked = leg.booked[0].units
        if leg.typed is None or _is_open(leg.typed._replace(cost=None)):
            return f'"{unheld_lots._lots_given(leg.booked)}"'
        units = format(leg.typed.units.number, "f")
        return f'"{units} {booked.currency} {unheld_lots.spec_text(leg.typed.cost)}"'

    def _described(self, entry: Any) -> str:
        """A transaction of the write, as a hint names it."""
        added = self._update._key(entry) not in self._was
        return entry_places._described_change(entry, added, self._load.filenames, self._update._pads)

    def _who(self, causes: Sequence[Any]) -> tuple[str, bool]:
        """What the write is to who made it, and whether that is several."""
        if any(self._update._key(entry) in self._was for entry in causes):
            named = [self._described(entry) for entry in causes[:_DESCRIBED]]
            more = [f"{len(causes) - _DESCRIBED} more"] if len(causes) > _DESCRIBED else []
            text = unheld_lots._and([*named, *more])
            return text[0].upper() + text[1:], len(causes) > 1
        rows = [self._row_at(entry.meta["lineno"]) for entry in causes] if self._row_at is not None else []
        names = [text.row.split(maxsplit=2) for text in rows if isinstance(text, refusals.RowText)]
        if not names or len(names) < len(causes):
            return "This write", False
        numbers = sorted((number for _, number, _ in names), key=int)
        more = [f"{len(numbers) - _LISTED} more"] if len(numbers) > _LISTED else []
        plural = len(numbers) > 1
        return f"Row{'s' * plural} {unheld_lots._and([*numbers[:_LISTED], *more])} {names[0][2]}", plural

    def _does(self, failing: Sequence[_Failing]) -> str:
        """What the write adds and takes ahead of them: `This write adds <lots> to <account>`."""
        causes = list({id(entry): entry for one in failing for entry in one.causes}.values())
        who, plural = self._who(causes)
        does = []
        for verb, lots, where in (
            ("add" if plural else "adds", {lot: n for one in failing for lot, n in one.adds.items()}, "to"),
            ("take" if plural else "takes", {lot: abs(n) for one in failing for lot, n in one.takes.items()}, "out of"),
        ):
            for account in dict.fromkeys(lot[0] for lot in lots):
                shown = [
                    f"{format(n, 'f')} {lot[1]} {lot_specs._lot_spec(lot[2])}"
                    for lot, n in lots.items()
                    if lot[0] == account
                ]
                more = [f"{len(shown) - _DESCRIBED} more"] if len(shown) > _DESCRIBED else []
                does.append(f"{verb} {unheld_lots._and([*shown[:_DESCRIBED], *more])} {where} {account}")
        return f"{who} {unheld_lots._and(does)}"

    def _lead(self, failing: Sequence[_Failing], *, costing: bool = False) -> str:
        """What the write does ahead of them, and what that does to them.

        `costing` is whether no line is given for what the lots of one cost then, so that this has to say it.
        """
        lead = f"{self._does(failing)} before"
        under = self._method(failing) if all(one.unbalanced for one in failing) else ""
        under = f"under {under} " if under else ""
        if len(failing) > 1:
            lead += f" {len(failing)} transactions that booked until now, "
            if not any(one.unbalanced for one in failing):
                return f"{lead}so they no longer say which lots they take."
            if all(one.unbalanced for one in failing):
                blank = any(_is_open(leg._replace(cost=None)) for one in failing for leg in one.typed.postings)
                then = ", and those that state every amount no longer balance" if blank else " and no longer balance"
                return f"{lead}which {under}can then take other lots{then}."
            return f"{lead}so they no longer take the lots they took."
        [one] = failing
        lead += f" the {self._noun(one)} at {self._update._where(one.key)}{_title(one.entry)} dated {one.entry.date}, "
        if one.unbalanced and one.short:
            return f"{lead}which had no lot to take until now, and no longer balances with this one."
        if one.unbalanced:
            costs = self._costing(one) if costing else ()
            then = f", at a cost of {costs[0]} and not {costs[1]}," if costs else ""
            return f"{lead}which {under}then takes other lots than until now{then} and no longer balances."
        open_ = [leg for leg in one.legs if leg.at[1] in self._lines(one)] or one.legs
        says = "say" if len(open_) > 1 else "says"
        which = "lots they take" if len(open_) > 1 else "lots it takes" if len(open_[0].booked) > 1 else "lot it takes"
        return (
            f"{lead}so {unheld_lots._and([self._quoted(leg) for leg in open_])} there no longer {says} which {which}."
        )

    def _costing(self, failing: _Failing) -> tuple[str, ...]:
        """What the lots of one cost with the write and until now, unless it states a gain, which is what then moves."""
        if self._figure(failing.entry).what == "gain":
            return ()
        costs = [_lots_cost(entry.postings) for entry in (self._entry(failing.key, self._now), failing.entry)]
        texts = [
            unheld_lots._and([f"{_quantized(n, self._places.get(name, 2)):f} {name}" for name, n in cost.items()])
            for cost in costs
            if cost
        ]
        return tuple(texts) if len(set(texts)) == 2 else ()

    @cached_property
    def _places(self) -> Mapping[str, int]:
        """The places the ledger writes each currency in, by the load before the write: of files that can be read."""
        from bea_engine.report import written_precision

        return written_precision(self._load.before.entries, self._load.before.options)


def reaches(
    entries: Iterable[Any], own: Callable[[Any], bool], line_of: Callable[[Any], str | None], booking: Any
) -> bool:
    """Whether an older transaction takes a lot that the write's `own` ones add, or may have taken one that they take.

    Read from the load with the write, so that a write which reaches no sale,
    as one that comes after them all, pays for no load of the ledger without
    it (w1/772). `line_of` is a posting's line, or None where it has none.
    """
    from beancount.core.data import Booking, Open, Transaction

    methods: dict[str, Any] = {}
    held: dict[_AccountLot, Decimal] = defaultdict(Decimal)
    added: set[_AccountLot] = set()
    taken: dict[tuple[str, str], dict[tuple[Any, ...], None]] = defaultdict(dict)
    for entry in entries:
        if isinstance(entry, Open):
            methods[entry.account] = entry.booking
        if not isinstance(entry, Transaction):
            continue
        mine = own(entry)
        for leg in entry.postings:
            if leg.cost is None:
                continue
            units: Any = leg.units
            place, lot = (leg.account, units.currency), (leg.account, units.currency, leg.cost)
            takes = held[lot] * units.number < 0
            if mine:
                if takes:
                    taken[place][lot_specs._cost_terms(leg.cost, None)] = None
                else:
                    added.add(lot)
            elif (lot in added or place in taken) and (methods.get(leg.account) or booking) != Booking.NONE:
                if takes and lot in added:
                    return True
                # One that brings units in as well: it may have taken the lot that the write now takes.
                typed = _typed_leg(line_of(leg)) if place in taken else None
                wanted = lot_specs._cost_terms(typed.cost, typed.units) if typed is not None else (None,) * 4
                if any(lot_specs._lot_matches(wanted, own_lot) for own_lot in taken.get(place, ())):
                    return True
            held[lot] += units.number
    return False


def _typed_leg(line: str | None) -> Any:
    """The posting of a line that names a lot, as typed, or None where it does not read as one."""
    typed = [entry for entry, _ in _transactions([b"2000-01-01 *", line.encode()])] if line is not None else []
    legs = typed[0].postings if typed else []
    return legs[0] if legs and legs[0].cost is not None else None


def costed(entries: Iterable[Any]) -> Iterator[tuple[Any, ...]]:
    """Every posting to a lot, in load order: two ledgers with the same ones report the same gains."""
    from beancount.core.data import Transaction

    for entry in entries:
        for leg in entry.postings if isinstance(entry, Transaction) else ():
            if leg.cost is not None:
                yield entry.date, leg.account, leg.units, leg.cost


#: What `report capital-gains` counts a gain under, by whether its lot was held for more than one year.
_HELD = {False: "one year or less", True: "more than one year", None: "holding unknown"}


class _Figures(NamedTuple):
    """What a transaction makes of the lots it takes, to the places the ledger writes each currency in."""

    #: The gains `report capital-gains` counts, by currency and by whether the lot was held for more than one year.
    gains: dict[str, dict[bool | None, Decimal]]
    #: The amounts left to Beancount to fill, by the number of the posting as typed, and currency.
    filled: dict[tuple[int, str], Decimal]


class Refigured(Rebooked):
    """The transactions a write leaves valid that take other lots with it, and what they make of them (w1/772).

    Named is each whose gain changes, or an amount that Beancount fills in: a
    sale's gain by its price and its lots, where it has a price, and by its
    blank gains leg otherwise. One that takes other lots at the same figures
    is not, as a transfer; the sale it hands other lots on to is. A gain that
    moves from one side of the one-year line to the other changes.

    The lines given name the lots of every transaction that would take others,
    whether that changes its own figures or those of a later one. They are
    tried like those of a refusal, and given only where they bring gains back
    and change none.
    """

    def __init__(self, *args: Any, written: bool, stranded: Collection[int] = ()) -> None:
        super().__init__(*args, needs_flag=False, has_flag=False)
        self._written = written  # whether the write is made when this is read, or only previewed
        self._stranded = stranded  # the entries of the load with the write that are told to have no lot left

    @cached_property
    def _older(self) -> dict[_Place, tuple[Any, Any]]:
        """The transactions with a line of their own that booked before the write, each as typed before it and with it.

        Not one that a plugin made two of: which is which is not known.
        """
        update, older = self._update, {}
        for key, was in self._was.items():
            typed = update._as_typed(key) if len(was) == 1 and len(update._is.get(key, ())) == 1 else None
            if typed is not None and key[1] not in update._failed.get(key[0], ()):
                now = update._now.get(key)
                older[key] = typed, typed if now is None else now[1].after
        return older

    @cached_property
    def _failing(self) -> dict[_Place, _Failing]:
        """Those that take other lots now, where the write's own lots are known to be why."""
        found = {}
        for key in self._older:
            if not self._stands(self._was[key][0], self._entry(key, self._now)):
                if (one := self._judged(key, "Transaction does not balance", self._now)) is not None:
                    found[key] = one
        return found

    def _stands(self, entry: Any, now: Any) -> bool:
        """Whether it takes and brings the same lots. An update can have changed its other postings."""
        return Counter(costed([now])) == Counter(costed([entry]))

    def _took(self, key: _Place, books: Books | None) -> bool:
        """Whether an older one takes a lot in `books`, or did before the write. Otherwise it only opens positions."""
        entry = self._entry(key, books) if books is not None else self._was[key][0]
        return any(self._takes(leg, entry, books or self._before) for leg in entry.postings)

    def _takes(self, leg: Any, entry: Any, books: Books) -> bool:
        """Whether a posting gives up units of a lot. Under `NONE` any may: a sale there is one whatever is held."""
        from beancount.core.data import Booking

        return leg.cost is not None and (
            self._update._methods[leg.account] is Booking.NONE
            or books.held((leg.account, leg.units.currency, leg.cost), entry) * leg.units.number < 0
        )

    def _figures(self, entry: Any, typed: Any, books: Books) -> _Figures:
        """What a transaction makes of its lots in a load; `typed` is it with the lines that load has it at."""
        blank = {_line(leg): n for n, leg in enumerate(typed.postings) if leg.cost is None and _is_open(leg)}
        gains: dict[str, dict[bool | None, Decimal]] = defaultdict(lambda: defaultdict(Decimal))
        filled: dict[tuple[int, str], Decimal] = defaultdict(Decimal)
        for leg in entry.postings:
            if leg.cost is None:
                if (line := books.place(leg.meta or {})[1]) in blank:
                    filled[blank[line], leg.units.currency] += leg.units.number
            elif leg.price is not None and leg.price.currency == leg.cost.currency:
                if self._takes(leg, entry, books):
                    held = long_held(leg.cost.date, entry.date)
                    gains[leg.cost.currency][held] -= leg.units.number * (leg.price.number - leg.cost.number)

        def written(number: Decimal, currency: str) -> Decimal:
            return _quantized(number, self._places.get(currency, 2))

        return _Figures(
            {
                currency: {held: figure for held, number in own.items() if (figure := written(number, currency))}
                for currency, own in gains.items()
            },
            {(n, currency): written(number, currency) for (n, currency), number in filled.items()},
        )

    def _change(self, key: _Place, books: Books) -> str | None:
        """What changes in the figures of an older transaction from the ledger before the write to `books`, or None."""
        entry, now = self._was[key][0], self._entry(key, books)
        if not self._took(key, None) or (self._stands(entry, now) and self._took(key, books)):
            return None
        before, after = self._older[key]
        old, new = self._figures(entry, before, self._before), self._figures(now, after, books)
        said = []
        for currency in dict.fromkeys([*old.gains, *new.gains]):
            own = old.gains.get(currency, {}), new.gains.get(currency, {})
            if own[0] != own[1]:
                apart = len(own[0].keys() | own[1].keys()) > 1
                texts = [_gain_text(one, currency, apart, self._places) for one in own]
                said.append(f"its gain goes from {texts[0]} to {texts[1]}")
        income, sells = self._load.before.options["name_income"], self._update._deed(entry)[0] == "sale"
        gain = self._figure(entry).what == "gain"  # else its income is what it sold for, not what a lot changes
        for (n, currency), number in new.filled.items():
            none = Decimal(0).scaleb(-self._places.get(currency, 2))
            was, account = old.filled.get((n, currency), none), after.postings[n].account
            root = account.split(":", 1)[0]
            if number == was or (said and root == income and gain):
                continue  # the latter is the leg that takes the gain, which is said
            if root == income and sells and gain:
                said.append(f"its gain goes from {-was:f} {currency} to {-number:f} {currency}")
            else:
                said.append(f"it books {number:f} {currency} to {account}, not {was:f} {currency}")
        return unheld_lots._and(said) if said else None

    @cached_property
    def _changed(self) -> dict[_Place, str]:
        """What is said of each older transaction whose figures the write changes, in load order."""
        return {
            key: change
            for key in self._older
            if id(self._entry(key, self._now)) not in self._stranded
            and (change := self._change(key, self._now)) is not None
        }

    @cached_property
    def _keeping(self) -> tuple[dict[_Place, dict[int, list[str]]], set[_Place]]:
        """The lines that name the lots taken before the write, and those whose figures they bring back."""
        settled = self._settled
        tried = settled.tried if settled.alone or not settled.lines else self._edited(settled.lines)
        if not settled.lines or tried is None or tried.errors:
            return {}, set()
        still = {
            key
            for key in self._older
            if id(self._entry(key, self._now)) not in self._stranded and self._change(key, tried) is not None
        }
        back = self._changed.keys() - still
        return (settled.lines, back) if back and still <= self._changed.keys() else ({}, set())

    @cached_property
    def _recosted(self) -> dict[_Place, dict[int, list[str]]]:
        """For those whose lots no line gives back, the lines with a cost they state, which keep the rest (w1/774)."""
        lines, back = self._keeping
        costs = {
            key: self._stated(self._failing[key], self._now)
            for key in self._changed
            if key in self._failing and key not in back
        }
        return self._stand(costs, lines)

    def warning(self) -> list[str]:
        """What the write does to the figures of the ledger, and the lines that keep them; empty where they stay.

        Each edit is an item of its own, as in a refusal: the place, then each line to write there.
        """
        changed = self._changed
        if not changed:
            return []
        lines, back = self._keeping
        known = [self._failing[key] for key in changed if key in self._failing]
        unknown = [self._update._now.get(key) for key in changed.keys() - self._failing.keys()]
        if any(now is not None and now[1].changed for now in unknown):
            known = []  # an update moves the lots of one itself, so it is not only what comes before them
        does = f"{self._does(known)} before" if known else "With this write,"
        under = f" under {method}" if len(known) == len(changed) and (method := self._method(known)) else ""
        opened = [not self._took(key, self._now) for key in changed]
        lots = "no lot" if all(opened) else "other lots or none" if any(opened) else "other lots"
        now = "now" if self._written else "then"
        stands = "The write is made." if self._written else "Nothing is written yet."
        told = list(changed)[:_LISTED]
        if len(changed) == 1:
            [key] = told
            which = ", which" if known else ""
            said = [f"{does} {self._called(key)}{which} {now} takes {lots}{under}: {changed[key]}. {stands}"]
            if key not in back and key not in self._recosted:
                said[0] += f" {self._why_not(key)}"
        else:
            which = "that were in the ledger, which" if known else "that were in the ledger"
            said = [f"{does} {len(changed)} transactions {which} {now} take {lots}{under}. {stands}"]
            if len(changed) > len(told):
                said[0] += f" These are the first {len(told)}:"
            for key in told:
                line = f"{self._called(key)}: {changed[key]}."
                why = "" if key in back or key in self._recosted else f" {self._why_not(key)}"
                said.append(line[0].upper() + line[1:] + why)
        if self._recosted:  # ahead of the lines that name lots, which can move the ones below them
            costs = [self._failing[key] for key in self._recosted]
            keep = self._keep("amount", len(costs))
            said.append(f"To keep the {keep}, state the {self._figures_now(costs, self._recosted)}.{_next(costs)}")
            said += self._shown(costs, self._recosted)
        if lines:
            said += self._advice(lines, back)
        return said

    def _keep(self, what: str, count: int) -> str:
        """`gain as it was`, of `count` of those that changed."""
        others = "" if count == len(self._changed) else "other "
        return f"{others}{what} as it was" if count == 1 else f"{others}{what}s as they were"

    def _advice(self, lines: dict[_Place, dict[int, list[str]]], back: Collection[_Place]) -> list[str]:
        """How to keep the figures that the `lines` bring `back`."""
        named = [self._settled.failing[key] for key in self._settled.failing if key in lines]
        lots = "lots" if len(named) > 1 or sum(len(texts) for texts in lines[named[0].key].values()) > 1 else "lot"
        what = "gain" if all("its gain goes" in self._changed[key] for key in back) else "amount"
        keep = self._keep(what, len(back))
        took = f"the {lots} {'it' if len(named) == 1 else 'they'} took until now"
        said = f"To keep the {keep}, edit the file by hand to name {took}.{_next(named)}"
        return [" ".join([said, *self._renumbered(lines)]), *self._shown(named, lines)]

    def _why_not(self, key: _Place) -> str:
        """That no line brings the figures of one back."""
        one = self._failing.get(key)
        lacks = dict(one.lacks) if one is not None else {}
        for (account, commodity), lack in self._update._lost.get(key, {}).items():
            lacks |= {(account, commodity, cost): units for cost, units in lack.lots.items()}
        if not lacks:
            return "No line to write there is known to bring that back."
        lots = unheld_lots._and([f"{units:f} {lot[1]} {lot_specs._lot_spec(lot[2])}" for lot, units in lacks.items()])
        if one is not None and not self._figure(one.entry).what and (costs := self._costing(one)):
            return f"The write no longer leaves it {lots}, and those it takes cost {costs[0]}, not {costs[1]}."
        return f"The write no longer leaves it {lots}, so no line there brings that back."

    def _called(self, key: _Place) -> str:
        """`the sale at <place> "<title>" dated <date>`."""
        entry = self._was[key][0]
        return f"the {self._update._deed(entry)[0]} at {self._update._where(key)}{_title(entry)} dated {entry.date}"


def _next(told: Sequence[_Failing]) -> str:
    """What to do about those past the ones that a warning lists."""
    if len(told) <= _LISTED:
        return ""
    return (
        f" These are the first {_LISTED} of {len(told)} to edit. For the next, take the new entries out again, "
        "make these edits, and repeat the write."
    )


def _gain_text(gains: Mapping[bool | None, Decimal], currency: str, apart: bool, places: Mapping[str, int]) -> str:
    """A gain, and where `apart` how much of it is of lots held for how long."""
    total = sum(gains.values(), Decimal(0).scaleb(-places.get(currency, 2)))
    text = f"{total:f} {currency}"
    if not apart or not gains:
        return text
    if len(gains) == 1:
        return f"{text} ({_HELD[next(iter(gains))]})"
    parts = [f"{gains[held]:f} {words}" for held, words in _HELD.items() if held in gains]
    return f"{text} ({', '.join(parts)})"
