"""A transaction that gives up units it brings in itself (w1/762, w1/769, w1/770).

A vest with shares withheld for tax, a purchase of employee stock or an
option exercise with a part sold on the day: a statement prints it as one
line, `100 ACME {160.00 USD}` beside `-37 ACME`. Beancount matches what a
transaction gives up only to the lots its account held before it. The first
such line books where it names the cost, since there are none; with a price
alone it leaves a short with no cost beside the whole lot, and the gain is in
no account. With `{}`, a date or a label it leaves one at the cost that the
cash gives, which is the lot's only where the shares went for what they cost.
Every later line is refused, or takes an older lot for the shares withheld and
books a gain nobody made. Two transactions of one day book any of them: what
comes in, then what goes out, which by then has its lot. So the first line is
told the same two: one transaction that names the lot would book it, until a
purchase before it is entered.

So the units given up are told apart. They are the transaction's own where
their cost, date or label is that of units it brings in and of none held,
where the gain stated is theirs, or where they go at their cost while income
paid for them and nothing takes a gain. They are older ones where more goes
out than comes in, where they name a lot held or the gain stated is that
lot's, where `{}` has only money beside it, and where a gains leg stands
beside a sale and a purchase at one price that only money settles: a gain can
only be on units bought at another. Any others may be either, and the answer
says both, the transaction's own first. In an account that held no lot there
are no older ones to say.
"""

from __future__ import annotations

import datetime
import itertools
import json
import re
import shlex
from collections import defaultdict
from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from functools import cached_property
from typing import Any, Literal, NamedTuple

from bea_engine.ledger import lot_specs
from bea_engine.ledger.text import BANK_ID_KEYS, IMPORT_ID_KEYS

_ZERO = Decimal(0)
_CENT = Decimal("0.01")
#: How far a cost that does not divide is read out: past a cost typed per unit, whose rounding tells the two apart.
_READ = Decimal("0.000001")
#: The places of an amount that a cost worked out to 28 digits still has right.
_DIGITS = 10
#: With more legs than this, only one or two are looked for that pay for what comes in.
_LEGS = 12
#: What two transactions stand for, where that is not a command refused.
_DO = {"rows": "replace the row with two", "postings": "replace it with two of that day"}
#: An income account that takes gains, by its name.
_GAINS = re.compile(r"gain|capital|pnl|p&l|realized", re.IGNORECASE)
#: What a posting's line has besides its words: a string stays, a run of spaces closes up, and a comment goes.
_BETWEEN = re.compile(r'("(?:[^"\\]|\\.)*")|\s*;.*|\s+')
#: A string `--meta` reads as the text it is, with no quotes.
_BARE_TEXT = re.compile(r"(?!(?:true|false)$)[^\W\d][^\"\n]*(?<!\s)", re.IGNORECASE)


class Surface(NamedTuple):
    """How a refusal gives two transactions: as what its reader can use."""

    #: `commands`, one a line; `chained` in one line; the `rows` of a batch; ledger `text`; or their `postings` alone.
    how: Literal["commands", "chained", "rows", "text", "postings"]
    command: str  # `bea`, with the `--file` it takes
    options: tuple[str, ...] = ()  # what each command repeats: `--into`, `--allow-errors`


class Books(NamedTuple):
    """What the loaded ledger says of an account before a transaction, and of a posting as written."""

    entries: Sequence[Any]
    options: Mapping[str, Any]
    holding: Callable[[str, str], Any]  # an account's lots of a commodity, as an inventory
    loose: Callable[[str, str], Decimal]  # its units of one with no cost
    booking: Callable[[str], Any]
    line: Callable[[Any], str | None]
    price: Callable[[Any], tuple[str, Decimal, str]]  # `@` or `@@`, the number and its currency
    costs: Mapping[int, Any]  # what booking made the postings' costs, by line; none for one it could not fill
    elsewhere: Callable[[str], bool]  # whether any account holds lots of a commodity

    def is_none(self, account: str) -> bool:
        """Whether an account is under NONE booking, which books any lot a posting names in full."""
        from beancount.core.data import Booking

        return self.booking(account) is Booking.NONE


@dataclass(frozen=True)
class OwnUnits:
    """The advice for units a transaction gives up that are, or may be, its own."""

    lines: tuple[int, ...]  # of the postings that give them up
    certain: bool  # they cannot be older ones
    advice: tuple[str, ...]  # why, the two transactions, and what to know about them
    #: What a sale form for the lots held before is for, where it stands beside them.
    older: str
    likely: bool  # income paid for the units brought in, as for a vest, or the account held no lot of others
    costs: frozenset[Any]  # of the lots they are in
    #: Of the postings that name no number, those whose cost booking took from the others, beside the lot (w1/770).
    filled: frozenset[int] = frozenset()
    rounded: bool = False  # that cost is the lot's but for the rounding of the amounts


class _Lot(NamedTuple):
    """Units the transaction brings in at one cost."""

    account: str
    commodity: str
    cost: Any  # the `Cost` booking gives them


class _Taken(NamedTuple):
    """Units a posting gives up, and the transaction's own lot they are from."""

    posting: Any
    units: Decimal  # always positive
    lot: _Lot


class _Leg(NamedTuple):
    """Another posting of the transaction, with what it adds in the currency of the cost."""

    posting: Any
    weight: Decimal
    text: str | None = None  # as the forms write it, where not as typed
    blank: bool = False  # written without an amount


@dataclass(frozen=True)
class _Split:
    """The other postings, by the transaction they go to."""

    paying: list[_Leg]  # for what comes in
    fetched: list[_Leg]  # what the units given up bring
    parted: Any = None  # the posting that had both, less each other, and is in each
    gains: Any = None  # one typed with no amount that takes nothing else
    stated: Decimal = _ZERO  # the gain an income leg among `fetched` states, as it books: negative, or a loss
    off: Decimal = _ZERO  # what the amounts miss


def own_units(entry: Any, books: Books, surface: Surface) -> OwnUnits | None:
    """The advice for a transaction as written that gives up units it brings in, or None where it gives up others."""
    reading = _reading(entry, books)
    if reading is None:
        return None
    # Sold, or at a cost that booking filled in, they are wrong beside the lot whatever was meant.
    booked = reading.alone and (reading.priced or (reading.astray and not reading.unfilled))
    if (certain := reading.certain) is None and not booked:
        return None
    given, brought = (
        " and ".join(f"{_plain(units)} {commodity}" for commodity, units in counted.items())
        for counted in (reading.given, reading.brought)
    )
    are, ones = ("is", "one") if sum(reading.given.values()) == 1 else ("are", "ones")
    whose = f"the {given} {are} from the {brought} this transaction brings in"
    if reading.given == reading.brought:
        whose = f"the {given} given up {are} the {ones} this transaction brings in"
    why = "Beancount takes what a transaction gives up only from lots held before it"
    if all(books.is_none(taken.lot.account) for taken in reading.taken):
        why = "NONE booking takes only a lot named in full"
    written = None if reading.moved else reading.written()
    if written is not None and reading.books_as(*written):
        do, forms, end = (
            f"{_DO.get(surface.how, 'record two')}, in this order",
            _forms(entry, books, written, surface),
            ":",
        )
    else:
        sales = " and ".join(shlex.quote(text) for text in reading.sales)
        do = f"record what brings them in first, and what gives them up in a second one of that day, as {sales}"
        forms, end = [], "."
    # In a sentence about a transaction the ledger has, the reader's own postings decide, not these.
    sure = (certain or (certain is False and reading.alone and not reading.loose)) and surface.how != "postings"
    sure = sure and not reading.doubted
    lead = f"{whose}, and {why}. So {do}{end}" if sure else f"if {whose}, {do}, since {why}{end}"
    advice = [lead[:1].upper() + lead[1:], *forms, *reading.notes]
    if surface.how != "commands":
        advice = [("\n" if surface.how == "text" else " ").join(advice)]
    lines = tuple(dict.fromkeys(taken.posting.meta["lineno"] for taken in reading.taken))
    older = f"a sale of {' and '.join(reading.given)} held before this transaction"
    costs = frozenset(lot.cost for _, lot in reading.added)
    # An empty cost may stand for a lot the ledger never recorded, where the amounts are not those of its own.
    only = not (reading.doubted or (reading.astray and certain is None))
    return OwnUnits(
        lines,
        (bool(certain) or reading.alone) and only,
        tuple(advice),
        older,
        reading.granted or reading.alone,
        costs,
        reading.astray,
        reading.rounded,
    )


def took_others(entry: Any, own: OwnUnits, line: Callable[[Any], str | None]) -> list[str]:
    """What a booked transaction whose units left other lots than its own is told, or one that left none.

    Only one whose units came as a vest's do, since a sale beside a purchase is most often of older units, where the
    account held any.
    """
    taken: dict[int, list[Any]] = {}
    for posting in entry.postings if own.likely else ():
        if (at := (posting.meta or {}).get("lineno")) in own.lines and posting.cost not in own.costs:
            taken.setdefault(at, []).append(posting)
    notes = []
    for postings in taken.values():
        lots = " and ".join(
            f"{_plain(-leg.units.number)} {leg.units.currency} {lot_specs._lot_spec(leg.cost)}"
            for leg in postings
            if leg.cost
        )
        did = f"gave up {lots}, held before" if lots else f"booked a short of {postings[0].units.currency} with no cost"
        if postings[0].meta["lineno"] in own.filled:
            did = f"booked a short of {postings[0].units.currency} at {{{about(postings[0].cost)}}} beside the lot"
        notes.append(f"{shlex.quote(closed_up(line(postings[0])))} {did}. {own.advice[0]}")
    return notes


def about(cost: Any) -> str:
    """The cost booking worked out for units given up, short enough to read."""
    short = lot_specs._exponent(cost.number) >= -6
    number = _plain(cost.number) if short else f"about {_plain(cost.number.quantize(_READ))}"
    label = f', "{cost.label}"' if cost.label else ""
    return f"{number} {cost.currency}, {cost.date}{label}"


def leaves_short(
    postings: Iterable[Any], account: str, commodity: str, loose: Decimal, astray: Collection[int] = ()
) -> bool:
    """Whether postings with no cost leave an account short of units their transaction brings into it at one (w1/769).

    `loose` is what the account held with no cost. Units that other postings
    take in with no cost are moved, and a short of more than comes in is meant.
    `astray` has the lines of those whose empty cost is no lot's (`_astray`),
    which units held with no cost never cover (w1/770).
    """
    legs = [
        leg
        for leg in postings
        if isinstance(getattr(leg.units, "number", None), Decimal)
        and leg.units.currency == commodity
        and not (leg.cost is None and (leg.meta or {}).get("__automatic__"))
    ]
    mine = [leg for leg in legs if leg.account == account]
    brought = sum(leg.units.number for leg in mine if leg.units.number > 0 and leg.cost is not None)
    given = -sum(leg.units.number for leg in mine if leg.units.number < 0)
    here, everywhere = (sum(leg.units.number for leg in some if leg.cost is None) for some in (mine, legs))
    lost = sum(leg.units.number for leg in mine if (leg.meta or {}).get("lineno") in astray)
    bare = loose < -here and everywhere < 0
    return bool(given <= brought and (bare or (lost and lost + everywhere - here < 0)))


def _astray(entry: Any, books: Books) -> frozenset[int]:
    """The lines of postings that give units up at a cost with no number, which is not that of a lot brought in.

    In an account that held none booking takes that cost from the other
    postings: the price the units went at, and the lot's only where they went
    for what they cost, on the day and with the label it has (w1/770). Where
    another posting is left open too, it takes none.
    """
    room: dict[tuple[str, str, Any], Decimal] = defaultdict(Decimal)
    given = []
    for leg in entry.postings:
        if leg.cost is None or not isinstance(getattr(leg.units, "number", None), Decimal):
            continue
        cost = books.costs.get(leg.meta["lineno"])
        if lot_specs._open_cost(leg):
            if books.holding(leg.account, leg.units.currency).is_empty():
                given.append((leg, cost))
        elif cost is not None:
            room[leg.account, leg.units.currency, cost] += leg.units.number
    lost = set()
    for leg, cost in given:
        key = leg.account, leg.units.currency, cost
        if cost is None or room[key] + leg.units.number < 0:
            lost.add(leg.meta["lineno"])
    return frozenset(lost)


def _half(number: Decimal, most: int = 0) -> Decimal:
    """Half the last place a number is written to, or of the `most`th power of ten where that is less."""
    return Decimal(5).scaleb(min(lot_specs._exponent(number), most) - 1)


def _plain(number: Decimal) -> str:
    return format(number, "f")


def _root(posting: Any) -> str:
    return str(posting.account).split(":", 1)[0]


def _says_no_lot(cost: Any) -> bool:
    """Whether a cost as written leaves its lot open: none, `{}`, or a currency alone."""
    return cost is None or all(part is None for at, part in enumerate(lot_specs._cost_terms(cost, None)) if at != 1)


def _names(posting: Any, cost: Any) -> bool:
    """Whether a posting's cost as written can be a lot's, whose number it may round."""
    number, *rest = lot_specs._cost_terms(posting.cost, posting.units)
    if number is not None:
        try:
            if cost.number != number and cost.number.quantize(number) != number:
                return False
        except InvalidOperation:
            return False
    return all(
        part is None or part == own for part, own in zip(rest, (cost.currency, cost.date, cost.label), strict=True)
    )


def _total(legs: Iterable[_Leg]) -> Decimal:
    return sum((leg.weight for leg in legs), _ZERO)


def _reading(entry: Any, books: Books) -> _Reading | None:
    """A transaction read as one that gives up units it brings in; None where it gives up more, or none it could."""
    from beancount.core.position import Cost

    added: list[tuple[Any, _Lot]] = []
    given: list[Any] = []
    for leg in entry.postings:
        number, commodity = getattr(leg.units, "number", None), getattr(leg.units, "currency", None)
        if not isinstance(number, Decimal) or not isinstance(commodity, str):
            continue
        if leg.price is not None and not (
            isinstance(leg.price.number, Decimal) and isinstance(leg.price.currency, str)
        ):
            return None
        if number < 0:
            given.append(leg)
        elif number and leg.cost is not None and not leg.cost.merge:
            terms = lot_specs._cost_terms(leg.cost, leg.units, entry.date)
            if isinstance(terms[0], Decimal) and isinstance(terms[1], str):
                added.append((leg, _Lot(leg.account, commodity, Cost(*terms))))
    astray = _astray(entry, books)
    short = {
        key
        for key in {
            (leg.account, leg.units.currency)
            for leg in given
            if leg.cost is None or (leg.meta or {}).get("lineno") in astray
        }
        if leaves_short(entry.postings, *key, books.loose(*key), astray)
    }
    left: dict[_Lot, Decimal] = {}
    for leg, lot in added:
        left[lot] = left.get(lot, _ZERO) + leg.units.number
    taken: list[_Taken] = []
    kept: list[Any] = []
    # The postings that name a lot come first: one that names none has what they leave.
    for leg in sorted(given, key=lambda leg: _says_no_lot(leg.cost)):
        mine = [lot for lot in left if (lot.account, lot.commodity) == (leg.account, leg.units.currency)]
        if not mine or not _passes_over(leg, books, short):
            continue
        named = [lot for lot in mine if leg.cost is None or _names(leg, lot.cost)]
        if not named and (at := leg.meta["lineno"]) in astray:
            # Booking made a lot of that day or label, or had no way to, and then an earlier day is an older lot's.
            named = mine if at in books.costs or leg.cost.date in (None, entry.date) else []
        if not named:
            kept.append(leg)
            continue
        wanted = -leg.units.number
        for lot in sorted(named, key=lambda lot: lot.cost.number != getattr(leg.price, "number", None)):
            if part := min(left[lot], wanted):
                taken.append(_Taken(leg, part, lot))
                left[lot] -= part
                wanted -= part
        if wanted:
            return None
    if all(
        books.is_none(one.lot.account)
        and lot_specs._cost_terms(one.posting.cost, one.posting.units)[0] == one.lot.cost.number
        for one in taken
    ):
        return None  # None, or one transaction books them: NONE keys both postings by their cost and the day.
    keys = {(one.lot.account, one.lot.commodity) for one in taken}
    ours = [(leg, lot) for leg, lot in added if (lot.account, lot.commodity) in keys]
    return _Reading(entry, books, ours, taken, kept, astray & {one.posting.meta["lineno"] for one in taken})


def _passes_over(posting: Any, books: Books, short: set[tuple[str, str]]) -> bool:
    """Whether Beancount passes over what a transaction brings in for the units a posting gives up.

    It matches them to the lots the account held, if any; and units with no
    cost to none, so they leave it `short` beside the lot that comes in.
    """
    from beancount.core.data import Booking

    if books.booking(posting.account) is Booking.AVERAGE:
        return False  # It books no reduction at all.
    key = posting.account, posting.units.currency
    lots = [lot.units.number for lot in books.holding(*key)]
    loose = books.loose(*key)
    if loose < 0 or any(number < 0 for number in lots):
        return False
    if posting.cost is None:
        return bool(loose + posting.units.number < 0) if lots else key in short
    return bool(lots or loose) or key in short


@dataclass(frozen=True)
class _Reading:
    """A transaction read as one that gives up units it brings in."""

    entry: Any
    books: Books
    added: list[tuple[Any, _Lot]]  # the postings that bring in units it gives some up of
    taken: list[_Taken]
    kept: list[Any]  # the postings that name a lot held before
    astray: frozenset[int]  # the lines of those taken whose empty cost is no lot's

    @cached_property
    def alone(self) -> bool:
        """Whether the accounts held no lot of the units before, so that no older ones can be given up."""
        return all(self.books.holding(one.lot.account, one.lot.commodity).is_empty() for one in self.taken)

    @property
    def loose(self) -> bool:
        """Whether an account held units with no cost, which may be among those given up."""
        return any(self.books.loose(one.lot.account, one.lot.commodity) for one in self.taken)

    @property
    def unfilled(self) -> bool:
        """Whether booking could not fill an empty cost, since another posting is left open too."""
        return any(line not in self.books.costs for line in self.astray)

    @property
    def doubted(self) -> bool:
        """Whether an empty cost may stand for a lot not brought in: one of another day or label, or of an account."""
        return any(
            one.posting.meta["lineno"] in self.astray and not _names(one.posting, one.lot.cost) for one in self.taken
        ) or (self.unfilled and any(self.books.elsewhere(one.lot.commodity) for one in self.taken))

    @property
    def rounded(self) -> bool:
        """Whether each cost booking filled is that of the lot the units are from, but for the amounts' rounding."""
        parts = [[one for one in self.taken if one.posting.meta["lineno"] == line] for line in self.astray]
        return all(len(some) == 1 and self._is_rounded(some[0]) for some in parts)

    def _is_rounded(self, taken: _Taken) -> bool:
        # Whether the price typed is the lot's cost, or the gain is stated beside it, and the amounts miss that cost by
        # no more than the places they leave out. With neither, whole numbers leave out nothing: they may hide a gain.
        posting, cost = taken.posting, taken.lot.cost
        filled = self.books.costs.get(posting.meta["lineno"])
        if filled is None or filled[1:] != cost[1:] or self._others is None:
            return False
        stated = self.split is not None and self._fits(self.split.stated)
        most = 0 if stated else -2
        if posting.price is not None and not stated:
            sign, number, _ = self.books.price(posting)
            exact, place = (cost.number * taken.units, 0) if sign == "@@" else (cost.number, most)
            if abs(number - exact) > _half(number, place):
                return False
            most = 0
        spare = sum((_half(leg.posting.units.number, most) for leg in self._others[0]), _ZERO)
        return bool(round(abs(filled.number - cost.number) * taken.units, _DIGITS) <= spare)

    def _is_open(self, posting: Any) -> bool:
        # Whether a posting's cost has no number and stands for no lot held before, so that it is as good as none.
        return self.alone and lot_specs._open_cost(posting)

    @property
    def priced(self) -> bool:
        """Whether a posting that gives them up has a price, as a sale does and a move need not."""
        return any(taken.posting.price is not None for taken in self.taken)

    @property
    def moved(self) -> bool:
        """Whether units with no price fill the asset account given no amount, which takes them in (w1/696)."""
        blank = self._others[1] if self.alone and self._others is not None else None
        unpriced = any(taken.posting.price is None for taken in self.taken)
        return unpriced and blank is not None and _root(blank) == self._money[0]

    @property
    def given(self) -> dict[str, Decimal]:
        """The units given up that are its own, by commodity."""
        counted: dict[str, Decimal] = {}
        for taken in self.taken:
            counted[taken.lot.commodity] = counted.get(taken.lot.commodity, _ZERO) + taken.units
        return counted

    @property
    def brought(self) -> dict[str, Decimal]:
        """The units of those commodities it brings in."""
        counted: dict[str, Decimal] = {}
        for leg, lot in self.added:
            counted[lot.commodity] = counted.get(lot.commodity, _ZERO) + leg.units.number
        return counted

    @property
    def currency(self) -> str:
        """The currency of the costs."""
        return str(self.added[0][1].cost.currency)

    @property
    def certain(self) -> bool | None:
        """Whether the units are its own and no others; None where they are older ones, or only moved."""
        if all(self._named_alone(taken) for taken in self.taken):
            return True
        split = self.split
        if split is None or self.moved:
            return None
        if split.stated:
            return not split.off if self._fits(split.stated) else None
        if self.granted:
            return split.gains is None and not (split.off or self._gained or self._elsewhere)
        if not self.alone and any(taken.posting.cost is not None for taken in self.taken):
            return None  # `{}` is the lot the account holds, and nothing says that these are not of it.
        if split.parted is not None and self._gained and any(taken.posting.price is None for taken in self.taken):
            return None  # Units with no price beside money may be no sale: a return of capital, or a split's cash.
        return None if split.gains is not None and not self._gained and self._elsewhere is None else False

    @property
    def granted(self) -> bool:
        """Whether something besides money paid for the units it brings in: income, for a vest or a discount."""
        split = self.split
        if split is None or (split.parted is not None and any(one.posting.price is None for one in self.taken)):
            return False  # Units with no price say nothing of what a part of a posting would have paid.
        return any(leg.weight < 0 and _root(leg.posting) not in self._money for leg in split.paying)

    def _named_alone(self, taken: _Taken) -> bool:
        # Whether a posting's cost names its lot, and none that the account holds.
        posting = taken.posting
        return not _says_no_lot(posting.cost) and not any(
            _names(posting, lot.cost) for lot in self.books.holding(posting.account, posting.units.currency)
        )

    @property
    def _income(self) -> str:
        return str(self.books.options.get("name_income", "Income"))

    @property
    def _money(self) -> tuple[str, str]:
        # The roots of the accounts that hold money or owe it.
        options = self.books.options
        return options.get("name_assets", "Assets"), options.get("name_liabilities", "Liabilities")

    @cached_property
    def _basis(self) -> Decimal:
        # What the units given up cost, those of a lot named included.
        kept = [-leg.units.number * lot_specs._cost_terms(leg.cost, leg.units)[0] for leg in self.kept]
        return sum(kept, sum((taken.units * taken.lot.cost.number for taken in self.taken), _ZERO))

    @cached_property
    def _paid(self) -> Decimal:
        # What the units brought in cost.
        return sum((leg.units.number * lot.cost.number for leg, lot in self.added), _ZERO)

    @cached_property
    def _elsewhere(self) -> tuple[str, Decimal] | None:
        # The other currency the units are priced in, and what they fetch in it.
        priced = [posting for posting in self._sold if posting.price is not None]
        currencies = {posting.price.currency for posting in priced}
        if len(currencies) != 1 or currencies == {self.currency}:
            return None
        return currencies.pop(), sum((self._fetches(posting) for posting in priced), _ZERO)

    @property
    def _sold(self) -> list[Any]:
        return [leg for leg in self.entry.postings if any(leg is taken.posting for taken in self.taken)]

    def _fetches(self, posting: Any) -> Decimal:
        sign, number, _ = self.books.price(posting)
        return number if sign == "@@" else -posting.units.number * number

    @cached_property
    def _others(self) -> tuple[list[_Leg], Any] | None:
        # The other postings, weighed in the currency of the cost, and the one with no amount; None where one cannot be.
        used = [*(leg for leg, _ in self.added), *self.kept, *self._sold]
        legs: list[_Leg] = []
        blank = None
        for posting in self.entry.postings:
            if any(posting is one for one in used):
                continue
            number = getattr(posting.units, "number", None)
            if not isinstance(number, Decimal):
                if blank is not None or posting.cost is not None or posting.price is not None:
                    return None
                blank = posting
                continue
            if (left := lot_specs._left_over([posting])) is None:
                return None
            currency, weight = next(iter(left.items()), (self.currency, _ZERO))
            if posting.price is not None and posting.cost is None and self.books.price(posting)[0] == "@@":
                weight = self.books.price(posting)[1].copy_sign(number)
            text = None
            if self._elsewhere is not None and currency == self._elsewhere[0] == posting.units.currency:
                weight = self._converted(weight)
                text = f"{posting.account} {_plain(weight)} {self.currency}"
            elif currency != self.currency:
                return None
            legs.append(_Leg(posting, weight, text))
        return legs, blank

    def _converted(self, amount: Decimal) -> Decimal:
        # An amount in the price's currency as one in the cost's, while the units go at what they cost. It is written
        # so: `5446.40 EUR @@ 5920.00 USD` misses the shares' own total by a fraction no tolerance covers.
        assert self._elsewhere is not None
        return (amount * self._basis / self._elsewhere[1]).quantize(_CENT)

    @cached_property
    def _near(self) -> Decimal:
        # How far a rounded amount may be from units times a price: half the last place written, as Beancount has it.
        legs = self._others[0] if self._others is not None else []
        places = [lot_specs._exponent(leg.posting.units.number) for leg in legs if leg.posting.cost is None]
        return Decimal(5).scaleb(max([-2, *(place for place in places if place < 0)]) - 1)

    @cached_property
    def _fetched(self) -> Decimal | None:
        # What the units given up fetch in the currency of the cost; None where that cannot be told.
        if self._elsewhere is not None:
            return None if self.kept else self._basis
        fetched = _ZERO
        for posting in (*self._sold, *self.kept):
            if posting.price is None:
                fetched += sum((one.units * one.lot.cost.number for one in self.taken if one.posting is posting), _ZERO)
                if any(posting is leg for leg in self.kept):
                    fetched += -posting.units.number * lot_specs._cost_terms(posting.cost, posting.units)[0]
            elif posting.price.currency != self.currency or not isinstance(posting.price.number, Decimal):
                return None
            else:
                fetched += self._fetches(posting)
        return fetched if self._derived is None else self._derived

    @cached_property
    def _derived(self) -> Decimal | None:
        # What one posting with neither a cost nor a price fetches: what the others take in, once those that pay for the
        # units brought in and those that state a gain are left out. None where one without an amount hides it.
        if len(self._sold) != 1 or self.kept or self._sold[0].price is not None:
            return None
        if self._sold[0].cost is not None and not self._is_open(self._sold[0]):
            return None
        legs, blank = self._others or ([], None)
        if blank is not None and _root(blank) != self._income:
            return None
        if (paying := self._paying(legs)) is None:
            return self._paid + _total(legs) if blank is None else None
        rest = [leg for leg in legs if not any(leg is one for one in paying)]
        fetched = _total(leg for leg in rest if not self._states(leg))
        return fetched if fetched > 0 else _total(rest)

    @property
    def _gained(self) -> Decimal:
        # What the units given up fetch above their cost; nothing where that is only rounding.
        gained = (self._fetched if self._fetched is not None else self._basis) - self._basis
        return gained if abs(gained) > self._near else _ZERO

    def _fits(self, stated: Decimal) -> bool:
        # Whether an amount is the gain on the units given up, as an income account books it.
        return bool(self._gained) and abs(stated + self._gained) <= self._near

    def _states(self, leg: _Leg) -> bool:
        # Whether a posting states income, or a gain.
        return _root(leg.posting) == self._income and not leg.blank

    def _is_own_gain(self, leg: _Leg) -> bool:
        # Whether a posting states the gain on the units given up.
        return self._states(leg) and self._fits(leg.weight)

    @cached_property
    def split(self) -> _Split | None:
        """The other postings shared out between the two transactions, or None where they cannot be."""
        if any(not isinstance(lot_specs._cost_terms(leg.cost, leg.units)[0], Decimal) for leg in self.kept):
            return None
        if self._others is None or self._fetched is None or self._fetched <= 0:
            return None
        legs, blank = self._others
        gains = None
        if blank is not None:
            took = self._fetched - self._paid - _total(leg for leg in legs if not self._is_own_gain(leg))
            if abs(took) <= self._near:
                gains = blank if _root(blank) == self._income else None
            else:
                legs = [*legs, _Leg(blank, took, blank=True)]
        income = _total(leg for leg in legs if self._states(leg) and not self._is_own_gain(leg))
        if not legs or self._is_older_gain(income, legs):
            return None
        if (paying := self._paying(legs)) is None:
            return self._parted(legs, gains)
        fetched = [leg for leg in legs if not any(leg is one for one in paying)]
        stated = self._stated(fetched, legs)
        return _Split(paying, fetched, None, gains, stated, self._off(fetched, stated))

    def _paying(self, legs: list[_Leg]) -> list[_Leg] | None:
        # The fewest postings that pay for what comes in, together, and none that takes money in if it can be.
        most = len(legs) if len(legs) <= _LEGS else 2
        found = [
            some
            for count in range(1, most + 1)
            for some in itertools.combinations(legs, count)
            if abs(_total(some) + self._paid) <= self._near
        ]
        return list(min(found, key=lambda some: sum(leg.weight > 0 for leg in some))) if found else None

    def _stated(self, fetched: list[_Leg], legs: list[_Leg]) -> Decimal:
        # The gain that income legs state, where others pay for what comes in. Income that takes money back is a loss
        # only where it is one of the units given up, or of some held before.
        stated = _total(leg for leg in fetched if self._states(leg))
        return stated if stated < 0 or self._fits(stated) or self._is_older_gain(stated, legs) else _ZERO

    def _off(self, fetched: list[_Leg], stated: Decimal) -> Decimal:
        # What the postings miss of what the units fetch or, a gain among them, of what they cost.
        assert self._fetched is not None
        total = _total(fetched)
        balances = any(leg.blank and _root(leg.posting) == self._income for leg in fetched)
        fetch = self._basis if self._fits(stated) else self._fetched
        balances = balances or min(abs(total - fetch), abs(total - self._basis)) <= self._near
        return _ZERO if balances else total - fetch

    def _parted(self, legs: list[_Leg], gains: Any) -> _Split | None:
        # One posting has what was paid and what was fetched, less each other: the largest of a money account, if any.
        # Income and the like beside it paid for the rest, unless it is the gain. Units moved or bought are no money.
        amounts = [leg for leg in legs if leg.blank or leg.posting.units.currency == self.currency]
        if not amounts:
            return None
        net = max(amounts, key=lambda leg: (_root(leg.posting) in self._money, abs(leg.weight)))
        funds = [
            leg
            for leg in legs
            if leg is not net
            and leg.weight < 0
            and _root(leg.posting) not in self._money
            and not self._is_own_gain(leg)
        ]
        paid = -(self._paid + _total(funds)).quantize(_CENT)
        first, second = (
            net._replace(
                weight=weight, text=None if net.blank else f"{net.posting.account} {_plain(weight)} {self.currency}"
            )
            for weight in (paid, net.weight - paid)
        )
        fetched = [second if leg is net else leg for leg in legs if not any(leg is one for one in funds)]
        stated = _total(leg for leg in fetched if self._is_own_gain(leg))
        return _Split([*funds, first], fetched, net.posting, gains, stated, self._off(fetched, stated))

    def _is_older_gain(self, amount: Decimal, legs: list[_Leg]) -> bool:
        # Whether an amount is the gain or the loss on units held before: the postings balance with it as one, or, with
        # one of them left to fill, it is what a lot held makes at the price.
        assert self._fetched is not None
        if not amount:
            return False
        costs = [self._paid + _total(legs)]
        if any(leg.blank for leg in legs):
            held = [lot for one in self.taken for lot in self.books.holding(one.lot.account, one.lot.commodity)]
            costs = [sum((one.units for one in self.taken), _ZERO) * lot.cost.number for lot in held if lot.cost]
        return any(abs(self._fetched + amount - cost) <= self._near for cost in costs)

    @cached_property
    def _labels(self) -> dict[_Lot, tuple[str, str]]:
        # An unlabeled lot is matched by no spec alone beside a labeled one of its cost and date (w1/463), so it gets
        # a label of its own, told with the other's.
        labels = {}
        for lot in dict.fromkeys(lot for _, lot in self.added):
            if lot.cost.label or self.books.is_none(lot.account):
                continue
            held = [one.cost for one in self.books.holding(lot.account, lot.commodity)]
            beside = [*held, *(own.cost for _, own in self.added if own.account == lot.account)]
            shared = sorted(cost.label for cost in beside if cost.label and cost._replace(label=None) == lot.cost)
            if shared:
                names = (
                    self.entry.narration,
                    "new lot",
                    *(f"new lot {number}" for number in range(2, len(shared) + 3)),
                )
                labels[lot] = next(name for name in names if name and name not in shared), shared[0]
        return labels

    def _spec(self, lot: _Lot) -> str:
        # A cost worked out from a total that does not divide is named by its day, where no other lot has it.
        cost = lot.cost
        if lot in self._labels:
            cost = cost._replace(label=self._labels[lot][0])
        held = self.books.holding(lot.account, lot.commodity)
        days = [one.cost.date for one in held] + [own.cost.date for own in {own for _, own in self.added} - {lot}]
        if lot_specs._exponent(cost.number) < -12 and cost.date not in days and not self.books.is_none(lot.account):
            return f"{{{cost.date}}}"
        return lot_specs._lot_spec(cost)

    @cached_property
    def sales(self) -> list[str]:
        """The postings that give up the units, each naming the lot the transaction brings in."""
        texts = []
        for posting in self._sold:
            parts = [taken for taken in self.taken if taken.posting is posting]
            flag = f"{posting.flag} " if posting.flag else ""
            for taken, price in zip(parts, self._prices(posting, parts), strict=True):
                units = f"{_plain(-taken.units)} {taken.lot.commodity}"
                texts.append(f"{flag}{posting.account} {units} {self._spec(taken.lot)} {price}".rstrip())
        return texts

    def _prices(self, posting: Any, parts: list[_Taken]) -> list[str]:
        # The price each part goes at: as typed, or else what they fetched, or what they cost.
        units = [taken.units for taken in parts]
        if posting.price is not None and self._elsewhere is None:
            sign, number, currency = self.books.price(posting)
            if sign == "@@" and len(parts) > 1:
                return lot_specs._sale_prices(units, number, currency)
            return [f"{sign} {_plain(number)} {currency}"] * len(parts)
        if self._derived is not None and self._gained:
            return lot_specs._sale_prices(units, self._derived, self.currency)
        if posting.price is None and not _says_no_lot(posting.cost):
            return [""] * len(parts)
        return [f"@ {_plain(taken.lot.cost.number)} {self.currency}" for taken in parts]

    def written(self) -> tuple[list[Any], list[Any]] | None:
        """The postings of the two transactions, as typed or as new text; None where the amounts do not add up."""
        split = self.split
        if split is None or split.off:
            return None
        if self._elsewhere is not None and any(leg.posting.account not in self._takes for leg in split.fetched):
            return None  # An account that takes only the price's currency.
        lots = {(lot.account, lot.commodity) for _, lot in self.added}
        beside = (leg.posting for leg in split.fetched if not leg.blank)
        if any((posting.account, posting.units.currency) in lots for posting in beside):
            return None  # More units come in with no cost, which is refused once the lot is there.
        blank = next((leg for leg in split.fetched if leg.blank), None)
        takes_rest = blank is not None and _root(blank.posting) == self._income
        missing = self._basis - _total(leg for leg in split.fetched if not (takes_rest and leg is blank))
        gains = None if takes_rest or abs(missing) <= self._near else split.gains or self._gains_account
        first: list[Any] = []
        second: list[Any] = []
        sales = iter(self.sales)
        for posting in self.entry.postings:
            if (lot := next((lot for leg, lot in self.added if leg is posting), None)) is not None:
                first.append(self._relabeled(posting, lot))
            elif any(posting is leg for leg in self._sold):
                second += itertools.islice(sales, sum(taken.posting is posting for taken in self.taken))
            elif any(posting is leg for leg in self.kept):
                second.append(posting)
            first += [self._as_form(leg, True) for leg in split.paying if leg.posting is posting]
            second += [
                self._as_form(leg, gains is None)
                for leg in split.fetched
                if leg.posting is posting and not (takes_rest and leg is blank and abs(missing) <= self._near)
            ]
        return first, second if gains is None else [*second, gains if isinstance(gains, str) else gains.account]

    def _as_form(self, leg: _Leg, open_amount: bool) -> Any:
        # A posting typed without an amount keeps none, unless another one of its transaction is left so.
        if leg.blank and leg.text is None and not open_amount:
            return f"{leg.posting.account} {_plain(leg.weight.quantize(_CENT))} {self.currency}"
        return leg.text or leg.posting

    def _relabeled(self, posting: Any, lot: _Lot) -> Any:
        if lot not in self._labels:
            return posting
        return f"{posting.account} {_plain(posting.units.number)} {lot.commodity} {self._spec(lot)}"

    @cached_property
    def _takes(self) -> list[str]:
        # The accounts open that day that take the currency of the cost.
        from beancount.core.data import Close, Open

        opened: dict[str, Any] = {}
        for entry in self.books.entries:
            if isinstance(entry, Open) and entry.date <= self.entry.date:
                opened[entry.account] = entry.currencies or [self.currency]
            elif isinstance(entry, Close) and entry.date <= self.entry.date:
                opened.pop(entry.account, None)
        return [account for account, currencies in opened.items() if self.currency in currencies]

    @cached_property
    def _gains_account(self) -> str:
        # An open account named for gains, else a name that stands for one.
        named = (
            account
            for account in self._takes
            if account.startswith(f"{self._income}:") and _GAINS.search(account) and "unreal" not in account.lower()
        )
        return next(named, f"{self._income}:Gains")

    @property
    def notes(self) -> list[str]:
        """What to know about the two transactions, beyond their order."""
        notes = [
            f'The label "{own}" tells the new lot from the one labeled "{other}" at its cost and date.'
            for own, other in self._labels.values()
        ]
        if self._elsewhere is not None:
            notes.append(
                f"The cost is in {self.currency}, so the second one is too, at that cost, and not in "
                f"{self._elsewhere[0]}. If the units went for more or less, write what they fetched in "
                f"{self.currency}, with an income account for the gain."
            )
        account = self._gains_account
        texts = [leg for leg in (self.written() or ([], []))[1] if isinstance(leg, str)]
        if account in texts and account not in self._takes:
            notes.append(f"{account} stands for the account your gains go to.")
        return notes

    def books_as(self, first: list[Any], second: list[Any]) -> bool:
        """Whether the two transactions book, one after the other, on what the accounts hold."""
        from beancount.core import interpolate
        from beancount.core.inventory import Inventory
        from beancount.parser import booking_full, parser

        if any(
            leg.cost is None
            and isinstance(number := getattr(leg.units, "number", None), Decimal)
            and number < 0
            and not self.books.holding(leg.account, leg.units.currency).is_empty()
            for leg in self.entry.postings
            if not any(leg is one for one in self._sold)
        ):
            return False  # Another commodity's sale that names no lot, which is refused on its own.
        text = "\n".join(_ledger_text(self.entry, self.books, postings) for postings in (first, second))
        entries: list[Any] = parser.parse_string(text)[0]
        held: dict[str, Any] = defaultdict(Inventory)
        methods: dict[str, Any] = {}
        for account, commodity in {(leg.account, leg.units.currency) for leg, _ in self.added}:
            methods[account] = self.books.booking(account)
            for lot in self.books.holding(account, commodity):
                held[account].add_position(lot)
        for leg in self.entry.postings:
            methods.setdefault(leg.account, self.books.booking(leg.account))
        for account in methods.keys() | {self._gains_account}:
            methods.setdefault(account, self.books.options["booking_method"])
        booked, errors = booking_full.book(entries, self.books.options, methods, held)  # type: ignore[no-untyped-call]
        if errors or len(booked) != 2:
            return False
        for entry in booked:
            tolerances = interpolate.infer_tolerances(entry.postings, self.books.options)  # type: ignore[no-untyped-call]
            if not interpolate.compute_residual(entry.postings).is_small(tolerances):  # type: ignore[no-untyped-call]
                return False
        return True


def _line(posting: Any, books: Books) -> str:
    """A posting as the forms write it: its new text, or its line as written."""
    return posting if isinstance(posting, str) else closed_up(books.line(posting))


def _told(line: str) -> str:
    """A posting as a sentence gives it."""
    return shlex.quote(line) if " " in line else f"'{line}' with no amount"


def closed_up(line: str | None) -> str:
    """A posting's line with its spaces closed up, no comment, and a total cost as `{{…}}`, written as `{0 # …}`."""
    line = re.sub(r"\{0 # ([^{}]*)\}", r"{{\1}}", line or "")
    return _BETWEEN.sub(lambda found: found[1] or (" " if found[0].isspace() else ""), line).strip()


def _own_meta(entry: Any, *, ids: bool = True) -> dict[str, Any]:
    """The metadata typed on an entry or a posting, without a bank's or an import's id where `ids` is off."""
    dropped = () if ids else (*IMPORT_ID_KEYS, *BANK_ID_KEYS)
    return {
        key: value
        for key, value in (entry.meta or {}).items()
        if key not in ("filename", "lineno", *dropped) and not key.startswith("__")
    }


def _forms(entry: Any, books: Books, written: tuple[list[Any], list[Any]], surface: Surface) -> list[str]:
    """The two transactions as `surface` gives them. Only the first keeps an id: one per transaction (w1/762)."""
    first, second = written
    if surface.how == "postings":
        return [f"{'; then '.join(' and '.join(_told(_line(leg, books)) for leg in legs) for legs in written)}."]
    later = entry._replace(meta=_own_meta(entry, ids=False))
    if surface.how == "text":
        return [_ledger_text(entry, books, first), _ledger_text(later, books, second).rstrip()]
    if surface.how == "rows":
        return [
            ", ".join(
                json.dumps(_row(*one), ensure_ascii=False) for one in ((entry, books, first), (later, books, second))
            )
        ]
    commands = [_command(entry, books, first, surface), _command(later, books, second, surface)]
    return commands if surface.how == "commands" else [" && ".join(commands)]


def _command(entry: Any, books: Books, postings: list[Any], surface: Surface) -> str:
    """`bea add transaction` with a transaction's own words, ready to paste."""
    narration = entry.narration or ""
    words = ["--narration", narration] if narration.startswith("-") else [narration] if narration else []
    words += ["--date", entry.date.isoformat()]
    if entry.flag != "*":
        words += ["--flag", entry.flag]
    if entry.payee:
        words += ["--payee", entry.payee]
    for posting in postings:
        words += ["-p", _line(posting, books)]
    for name, values in (("--tag", entry.tags), ("--link", entry.links)):
        for value in sorted(values or ()):
            words += [name, value]
    for key, value in _own_meta(entry).items():
        bare = isinstance(value, str) and _BARE_TEXT.fullmatch(value)
        words += ["--meta", f"{key}:{value if bare else _meta_value(value)}"]
    return f"{surface.command} add transaction {shlex.join([*words, *surface.options])}"


def _meta_value(value: Any) -> str:
    """A metadata value as the ledger writes it."""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, str):
        escaped = value.replace("\\", "\\\\").replace('"', '\\"')
        return f'"{escaped}"'
    return "" if value is None else _plain(value) if isinstance(value, Decimal) else str(value)


def _row(entry: Any, books: Books, postings: list[Any]) -> dict[str, Any]:
    """A transaction as a row of `bea add transactions`."""
    from bea_engine.ledger.reader import metadata_to_json

    row: dict[str, Any] = {"date": entry.date.isoformat(), "flag": entry.flag, "payee": entry.payee}
    row |= {"narration": entry.narration, "tags": sorted(entry.tags or ()), "links": sorted(entry.links or ())}
    row |= {"meta": metadata_to_json(_own_meta(entry)), "postings": [_row_posting(one, books) for one in postings]}
    return {key: value for key, value in row.items() if value and (key, value) != ("flag", "*")}


def _row_posting(posting: Any, books: Books) -> dict[str, Any]:
    from bea_engine.ledger.reader import metadata_to_json

    words = _line(posting, books).split(" ", 2)
    made: dict[str, Any] = {}
    if len(words[0]) == 1:
        made["flag"] = words[0]
        words = " ".join(words[1:]).split(" ", 1)
    account, *amount = " ".join(words).split(" ", 1)
    made["account"] = account
    if amount:
        made["amount"] = amount[0]
    if not isinstance(posting, str):
        if amount and "{{" in amount[0]:
            # The short form reads a cost per unit only.
            cost = posting.cost
            made.pop("amount")
            made["units"] = {"number": _plain(posting.units.number), "currency": posting.units.currency}
            stated = {"number_total": _plain(cost.number_total), "currency": cost.currency, "label": cost.label}
            stated |= {"date": cost.date.isoformat()} if isinstance(cost.date, datetime.date) else {}
            made["cost"] = {key: value for key, value in stated.items() if isinstance(value, str)}
        if meta := _own_meta(posting):
            made["meta"] = metadata_to_json(meta)
    return made


def _ledger_text(entry: Any, books: Books, postings: list[Any]) -> str:
    """A transaction as the ledger writes it."""
    from bea_engine.ledger.writer import format_entry

    lines = [format_entry(entry._replace(meta=_own_meta(entry), postings=[])).rstrip("\n")]
    for posting in postings:
        lines.append(f"  {_line(posting, books)}")
        if not isinstance(posting, str):
            lines += [f"    {key}: {_meta_value(value)}" for key, value in _own_meta(posting).items()]
    return "\n".join(lines) + "\n"
