"""A sale or a transfer that names a lot its account does not hold (w1/735).

Beancount reduces a lot only in an account that holds the commodity. In one
that holds none, `-0.05 BTC {60000.00 USD, 2026-01-10} @ 80000.00 USD` opens a
new short at that cost: `bea check` passes, the lot stays whole in the account
that does hold it, the gains leg books a gain, and `report capital-gains` lists
no sale. So a write that adds one is refused, and so is an update that takes
the lot out from under one the ledger has.

An account counts as holding what the loaded ledger says it holds at the end of
the day: a plugin's units, a pad's, and those that arrive later the same day.
"""

from __future__ import annotations

import datetime
import shlex
from collections import defaultdict
from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from decimal import Decimal
from pathlib import Path
from typing import Any, NamedTuple

from bea_engine.ledger import write
from bea_engine.query import padding_locations

#: What a refused posting is recorded as, for a batch: no order of its rows can mend it, since a day counts as a whole.
NO_LOT_HELD = "no lot held"

#: The refusal of a write that is wrong in nothing else: Beancount takes it, so it leaves no invalid ledger.
HEADLINE = "A posting gives up a lot its account does not hold; nothing was written."

#: An account and a commodity it is asked about.
_Key = tuple[str, str]

#: How many accounts a refusal gives the postings for, and how many lots of one it lists.
_FORMS, _LISTED = 3, 5


class UnheldLot(NamedTuple):
    """A new posting that gives up a lot its account does not hold, in the shape of a loader's error."""

    source: Mapping[str, Any]
    message: str
    entry: Any
    typed: Any  # the entry as typed
    filled: Any  # the same, each posting left without an amount as Beancount filled it
    legs: Sequence[Any]  # its postings without a lot, as typed


class Found(NamedTuple):
    """A posting that gives up units at cost on a day its account holds none of them."""

    entry: Any
    posting: Any
    judged: bool  # refused, so the account does not go short for what comes after


def _without_lots(
    entries: Iterable[Any],
    keys: Collection[_Key],
    judge: Callable[[Any, Any, bool, bool], bool],
    account: Callable[[Any], str] = lambda posting: str(posting.account),
) -> list[Found]:
    """The postings on `keys` that give up units at cost where the account ends the day holding none of them.

    `judge` is asked of each whether it is the mistake looked for: given its
    entry, whether the account was short of the commodity already, and whether
    the entry covers a short or puts back one the account covered, as undoing
    the cover does. `account` reads a posting's account.
    """
    from beancount.core.data import Transaction
    from beancount.core.inventory import Inventory
    from beancount.core.position import Cost

    held: dict[_Key, Any] = defaultdict(Inventory)
    covered: dict[_Key, set[Any]] = defaultdict(set)  # the short lots each account covered
    waiting: list[tuple[Any, Any, _Key, bool]] = []
    found: list[Found] = []
    day: datetime.date | None = None

    def any_lot(key: _Key, *, long: bool) -> bool:
        return any((lot.units.number > 0) == long for lot in held[key])

    def settle() -> None:
        # Whether each account was short before the entry in hand: its own earlier postings are no short to add to.
        short: dict[_Key, bool] = {}
        previous = None
        for entry, posting, key, covers in waiting:
            if entry is not previous:
                previous = entry
                short = {}
            short.setdefault(key, any_lot(key, long=False))
            if not any_lot(key, long=True):
                judged = judge(entry, posting, short[key], covers or posting.cost in covered[key])
                found.append(Found(entry, posting, judged))
                if judged:
                    continue
            held[key].add_position(posting)
        waiting.clear()

    for entry in entries:
        if not isinstance(entry, Transaction):
            continue
        if entry.date != day:
            settle()
            day = entry.date
        postings: list[Any] = entry.postings
        legs = [
            (posting, key)
            for posting in postings
            if (key := (account(posting), getattr(posting.units, "currency", ""))) in keys
            and isinstance(posting.units.number, Decimal)
        ]
        opening = {key for _, _, key, _ in waiting}
        covering = [
            (posting, key)
            for posting, key in legs
            if isinstance(posting.cost, Cost)
            and posting.units.number > 0
            and (key in opening or any_lot(key, long=False))
        ]
        covers = bool(covering)
        for posting, key in covering:
            covered[key].add(posting.cost)
        for posting, key in legs:
            if isinstance(posting.cost, Cost) and posting.units.number < 0 and not any_lot(key, long=True):
                waiting.append((entry, posting, key, covers))
            elif posting.cost is None or isinstance(posting.cost, Cost):
                held[key].add_position(posting)
    settle()
    return found


def _root(account: str) -> str:
    return account.split(":", 1)[0]


def _units(leg: Any) -> Decimal:
    """How many units a posting gives or takes, none when it states no number."""
    number = getattr(leg.units, "number", None)
    return number if isinstance(number, Decimal) else Decimal(0)


def _line(leg: Any) -> Any:
    """The line a posting is on, or None for one a plugin made."""
    return (leg.meta or {}).get("lineno")


def _bookings(entries: Iterable[Any], options: Mapping[str, Any]) -> Callable[[str], Any]:
    """Each account's booking method, its own or the ledger's."""
    from beancount.core.data import Open

    own = {entry.account: entry.booking for entry in entries if isinstance(entry, Open)}
    return lambda account: own.get(account) or options.get("booking_method")


def _judged_account(account: str, booking: Callable[[str], Any], options: Mapping[str, Any]) -> bool:
    """Whether units given up from `account` have to be held there.

    Under another root a negative balance is what is owed or earned (coin
    borrowed, a stock grant), and NONE booking opens a short for any posting.
    """
    from beancount.core.data import Booking

    return _root(account) == options.get("name_assets", "Assets") and booking(account) is not Booking.NONE


def _through_equity(entry: Any, options: Mapping[str, Any]) -> bool:
    """Whether an entry posts to equity: an opening or a conversion, which can bring a short in from other books."""
    return any(_root(leg.account) == options.get("name_equity", "Equity") for leg in entry.postings)


def _books_a_gain(written: Any, posting: Any, options: Mapping[str, Any]) -> bool:
    """Whether a posting is costed at another price than it sells for, beside an income account that takes the gain."""
    if posting.price is None or _same_rate(posting.cost.number, posting.price.number):
        return False
    return any(_root(leg.account) == options.get("name_income", "Income") for leg in written.postings)


def _names_a_lot(entry: Any, written: Any, posting: Any, options: Mapping[str, Any]) -> bool:
    """Whether a posting that opened a short was meant to give up a lot bought before; `written` is the entry as typed.

    A short opens on its own day, at the price it sells for, and books no gain.
    So this one names a lot when its lot is dated earlier, or when it only moves
    units at one cost to another asset account, with no money coming in; what
    `_books_a_gain` tells is the rest.
    """
    if posting.cost.date is not None and posting.cost.date < entry.date:
        return True
    if posting.price is not None:
        return False
    income, assets = options.get("name_income", "Income"), options.get("name_assets", "Assets")
    gains = any(_root(leg.account) == income for leg in written.postings)
    commodity = posting.units.currency
    owed = options.get("name_liabilities", "Liabilities")
    received = [leg for leg in entry.postings if _units(leg) > 0 and _root(leg.account) in (assets, owed)]
    return (
        not gains
        and bool(received)
        and all(
            leg.units.currency == commodity
            and leg.cost is not None
            and (leg.cost.number, leg.cost.currency) == (posting.cost.number, posting.cost.currency)
            for leg in received
        )
    )


def _same_rate(cost: Decimal, price: Decimal) -> bool:
    """Whether a cost and a price are one rate, the coarser of them perhaps rounded to it, at most to the cent."""
    places = [min(int(number.as_tuple().exponent), 0) for number in (cost, price)]
    step = Decimal(1).scaleb(min(max(places), -2))
    return abs(cost - price) < step


@dataclass(frozen=True)
class Appended:
    """What a write's own transactions give up without holding it, and what they leave the ledger's own without."""

    refused: list[tuple[Any, list[Any]]]  # an entry as loaded, and its postings on one account without a lot
    stranded: list[Found]


def appended_unheld(
    entries: Sequence[Any],
    options: Mapping[str, Any],
    own: Callable[[Any], bool],
    written: Callable[[Any], Any],
    unbooked: Iterable[Any],
) -> Appended:
    """What the `own` transactions of a write give up from accounts that hold none of it.

    Adding to a short, covering one and moving one to another account are left
    alone, and so is a posting the ledger already had: only what the write adds
    is judged, or takes the lot from. `written` gives an own entry as typed.
    What the `unbooked_entries` of the load post is not known to be missing, so
    units one of them names are not judged from its day on.
    """
    from beancount.core.data import Transaction
    from beancount.core.position import Cost

    keys: set[_Key] = set()
    first: datetime.date | None = None
    # The entry each of the write's transactions loads as; one more at its line is a copy a plugin made.
    loaded: dict[tuple[Any, Any], Any] = {}
    for entry in entries:
        if not isinstance(entry, Transaction) or not own(entry):
            continue
        loaded.setdefault(write._meta_location(entry), entry)
        legs: list[Any] = entry.postings
        costed = [leg for leg in legs if isinstance(leg.cost, Cost) and leg.units is not None]
        if any(_units(leg) < 0 for leg in costed):
            keys |= {(leg.account, leg.units.currency) for leg in costed}
            first = first or entry.date
    if not keys or first is None:
        return Appended([], [])
    booking = _bookings(entries, options)
    lost: dict[tuple[str, str | None], datetime.date] = {}
    for purchase in unbooked:
        for leg in purchase.postings if not own(purchase) else ():
            commodity = getattr(leg.units, "currency", None)
            key = (leg.account, commodity if isinstance(commodity, str) else None)
            lost[key] = min(lost.get(key, purchase.date), purchase.date)

    def judge(entry: Any, posting: Any, short: bool, covers: bool) -> bool:
        copied = loaded.get(write._meta_location(entry), entry) is not entry
        if covers or copied:
            return False
        if not _judged_account(posting.account, booking, options):
            return False
        if any(
            (date := lost.get((posting.account, commodity))) is not None and date <= entry.date
            for commodity in (posting.units.currency, None)
        ):
            return False
        typed = written(entry) or entry
        if _through_equity(typed, options):
            return False
        # More sold short is one lot more, at any date or cost, but books no gain.
        return _books_a_gain(typed, posting, options) or (not short and _names_a_lot(entry, typed, posting, options))

    found = _without_lots(entries, keys, judge)
    judged = {id(item.posting) for item in found if item.judged}
    refused = [
        (entry, legs)
        for entry, legs, _, _ in _grouped((item for item in found if own(item.entry)), lambda leg: str(leg.account))
        if any(id(leg) in judged for leg in legs)
    ]
    later = [item for item in found if item.entry.date >= first and not own(item.entry)]
    if refused or not later:
        return Appended(refused, [])
    # The same walk without the write says which of them it took the lot from.
    before = {
        id(item.posting)
        for item in _without_lots((entry for entry in entries if not own(entry)), keys, lambda *_: False)
    }
    return Appended(
        [],
        [
            item
            for item in later
            if id(item.posting) not in before
            and _judged_account(item.posting.account, booking, options)
            and not _through_equity(item.entry, options)
        ],
    )


def unbooked_entries(errors: Iterable[Any]) -> list[Any]:
    """The transactions of a load's errors that booking gave up on, whose postings no account of the ledger shows."""
    from beancount.core.data import Transaction
    from beancount.core.position import CostSpec

    return [
        error.entry
        for error in errors
        if isinstance(getattr(error, "entry", None), Transaction)
        and any(isinstance(leg.cost, CostSpec) for leg in error.entry.postings)
    ]


def as_errors(
    refused: Iterable[tuple[Any, Sequence[Any]]],
    entries: Iterable[Any],
    errors: Sequence[Any],
    options: Mapping[str, Any],
    written: Callable[[Any], Any],
) -> tuple[list[UnheldLot], set[int]]:
    """The refused postings as errors of the load, and the ids of the `errors` they answer in place of.

    An entry the load refuses for another reason keeps that refusal, except one
    for an open that does not list the commodity: where another account holds
    it, the account is the mistake, not its open. A later purchase the account
    could not book beside the short is no error of the ledger's.
    """
    from beancount.core.data import Transaction

    named: dict[tuple[Any, Any], list[Any]] = defaultdict(list)
    for error in errors:
        if isinstance(getattr(error, "entry", None), Transaction):
            named[write._meta_location(error.entry)].append(error)
    found, answered = [], set()
    for entry, unheld in refused:
        account, commodity = unheld[0].account, unheld[0].units.currency
        others = named.get(write._meta_location(entry), [])
        if others:
            unlisted = f"Invalid currency {commodity} for account '{account}'"
            before: Iterable[Any] = (
                leg
                for prior in entries
                if isinstance(prior, Transaction) and prior.date <= entry.date and prior is not entry
                for leg in prior.postings
            )
            elsewhere = any(
                leg.account != account and leg.cost is not None and _units(leg) > 0 and leg.units.currency == commodity
                for leg in before
            )
            if not elsewhere or any(error.message != unlisted for error in others):
                continue
            answered |= {id(error) for error in others}
        typed = written(entry) or entry
        filled = _filled(typed, entry)
        answered |= {
            id(error)
            for error in errors
            if isinstance(getattr(error, "entry", None), Transaction)
            and str(error.message).startswith(
                ("No position matches ", "Not enough lots to reduce ", "AVERAGE method is not supported")
            )
            and error.entry.date > entry.date
            and any(
                leg.account == account and getattr(leg.units, "currency", None) == commodity
                for leg in error.entry.postings
            )
        }
        lines = {_line(leg) for leg in unheld}
        legs = [leg for leg in given_up(filled, unheld[0]) if _line(leg) in lines]
        if not legs:
            # A plugin renamed the account, so the entry is told of as it loaded.
            typed = filled = entry._replace(postings=[_as_typed(leg) for leg in entry.postings])
            legs = [as_typed for leg, as_typed in zip(entry.postings, filled.postings, strict=True) if leg in unheld]
        source = entry.meta if _line(legs[0]) is None else legs[0].meta
        found.append(UnheldLot(source, lead_text(filled, legs, options), entry, typed, filled, legs))
    return found, answered


def _as_typed(leg: Any) -> Any:
    """A booked posting with its lot as a posting types it."""
    from beancount.core.position import Cost, CostSpec

    if not isinstance(leg.cost, Cost):
        return leg
    number, currency, date, label = leg.cost
    return leg._replace(cost=CostSpec(number, None, currency, date, label, False))


def _filled(typed: Any, booked: Any) -> Any:
    """An entry as typed, with each amount left open as booking filled it: a posting it split stands for its parts."""
    parts: dict[Any, list[Any]] = defaultdict(list)
    for leg in booked.postings:
        parts[_line(leg)].append(leg)
    postings = []
    for leg in typed.postings:
        own = parts.get(_line(leg), [])
        if isinstance(getattr(leg.units, "number", None), Decimal) or not own:
            postings.append(leg)
        elif leg.cost is None:
            postings += own
        else:
            postings.append(leg._replace(units=own[0].units))
    return typed._replace(postings=postings)


def given_up(entry: Any, posting: Any) -> list[Any]:
    """`posting` and its entry's others that give up the same commodity from the same account at a cost."""
    return [
        leg
        for leg in entry.postings
        if leg.account == posting.account
        and leg.cost is not None
        and getattr(leg.units, "currency", None) == posting.units.currency
        and isinstance(leg.units.number, Decimal)
        and leg.units.number < 0
    ]


# What a posting that gives up units does with them: the noun, "which sells", and "to sell".
_SALE, _MOVE, _GIFT = ("sale", "sells", "sell"), ("transfer", "moves", "move"), ("transaction", "gives up", "give up")


def _received(entry: Any, commodity: str, giver: str) -> list[tuple[str, Decimal]]:
    """What each posting of an entry but `giver`'s takes in of `commodity`."""
    return [
        (leg.account, leg.units.number)
        for leg in entry.postings
        if leg.account != giver
        and getattr(leg.units, "currency", None) == commodity
        and isinstance(leg.units.number, Decimal)
        and leg.units.number > 0
    ]


def _deed(entry: Any, legs: Sequence[Any], options: Mapping[str, Any]) -> tuple[str, str, str]:
    """Whether an entry sells the units `legs` give up, moves them to another account, or gives them away."""
    giver, commodity = legs[0].account, legs[0].units.currency
    if any(leg.price is not None for leg in legs):
        return _SALE
    if _received(entry, commodity, giver):
        return _MOVE
    held = (options.get("name_assets", "Assets"), options.get("name_liabilities", "Liabilities"))
    paid = any(
        _root(leg.account) in held
        and getattr(leg.units, "currency", None) != commodity
        and (not isinstance(number := getattr(leg.units, "number", None), Decimal) or number > 0)
        for leg in entry.postings
    )
    return _SALE if paid else _GIFT


def spec_text(spec: Any) -> str:
    """A posting's cost as typed: `{60000.00 USD, 2026-01-10}`, `{"cold"}` or `{{3000.00 USD}}`."""
    total = getattr(spec, "number_total", None)
    if not isinstance(total, Decimal):
        return write._cost_spec_text(spec)
    each = spec.number_per
    if isinstance(each, Decimal) and each:
        return write._cost_spec_text(spec._replace(number_total=None)).replace(
            format(each, "f"), f"{format(each, 'f')} # {format(total, 'f')}", 1
        )
    return "{" + write._cost_spec_text(spec._replace(number_per=total, number_total=None)) + "}"


def _and(items: Sequence[str]) -> str:
    return items[0] if len(items) == 1 else f"{', '.join(items[:-1])} and {items[-1]}"


def lead_text(entry: Any, legs: Sequence[Any], options: Mapping[str, Any]) -> str:
    """What is wrong: `<account> holds no <commodity> on <date>, so "<posting>" has no lot to sell`."""
    commodity = legs[0].units.currency
    held = f"no {commodity} on {entry.date}"
    if others := [leg for leg in given_up(entry, legs[0]) if not any(leg is own for own in legs)]:
        spent = format(-sum(leg.units.number for leg in others), "f")
        gives = "posting gives" if len(others) == 1 else "postings give"
        held = f"no more {commodity} on {entry.date} than the {spent} {commodity} this transaction's other {gives} up"
    quoted = _and([f'"{format(leg.units.number, "f")} {commodity} {spec_text(leg.cost)}"' for leg in legs])
    lots = f"{'has no lot' if len(legs) == 1 else 'have no lots'} to {_deed(entry, legs, options)[2]}"
    return f"{legs[0].account} holds {held}, so {quoted} {lots}"


@dataclass(frozen=True)
class Books:
    """What the advice reads from the ledger a write was validated on."""

    options: Mapping[str, Any]
    #: What an account holds of a commodity at cost before an entry.
    holding: Callable[[Any, str, str], Any]
    #: Every posting at cost, by account and commodity, in load order.
    lots: Mapping[_Key, Sequence[tuple[Any, Any]]]
    #: Whether a transaction was in the ledger before the write.
    settled: Callable[[Any], bool]
    #: The transactions with an error that booking gave up on, which `lots` lacks.
    unbooked_entries: Sequence[Any]
    booking: Callable[[str], Any]
    #: Whether an account's open lets it hold a commodity.
    allows: Callable[[str, str], bool]
    #: A posting's price as typed: `@` or `@@`, its number and its currency.
    price: Callable[[Any], tuple[str, Decimal, str]]
    #: The sale form for the lots an account holds, whichever they are, with the gains leg it leaves blank (w1/398).
    sale_form: Callable[[Any, Any, str | None], str]
    #: How to open the short on purpose instead (w1/550).
    short_form: Callable[[Any, Sequence[Any], str | None], str]
    #: The edit an account under AVERAGE booking needs first, which reduces no lot; empty for any other.
    unbooked: Callable[[Any, Any], str]


@dataclass(frozen=True)
class _Cover:
    """How one account can give up what an entry asks for: the postings to write, and the lots they take."""

    legs: list[str]
    lots: list[write.MovedLot]
    left: list[Any]  # what the account holds of the commodity after them


@dataclass(frozen=True)
class NoLot:
    """The postings `legs` of one entry that give up a commodity their account holds none of.

    `typed` is the entry as typed, and `entry` the same with what Beancount
    filled in, where it did.
    """

    books: Books
    entry: Any
    typed: Any
    legs: Sequence[Any]
    deed: tuple[str, str, str] = field(init=False)

    def __post_init__(self) -> None:
        object.__setattr__(self, "deed", _deed(self.entry, self.legs, self.books.options))

    @property
    def account(self) -> str:
        return str(self.legs[0].account)

    @property
    def commodity(self) -> str:
        return str(self.legs[0].units.currency)

    @property
    def lead(self) -> str:
        """What is wrong, ahead of what to do about it."""
        return lead_text(self.entry, self.legs, self.books.options)

    @property
    def costed_in(self) -> str | None:
        """The currency the lots must be costed in: the one the cost or the price names."""
        for leg in self.legs:
            if isinstance(leg.cost.currency, str):
                return str(leg.cost.currency)
            if leg.price is not None:
                return self.books.price(leg)[2]
        return None

    @property
    def _alone(self) -> bool:
        # Whether no other posting of the entry gives up units the account does hold, which a lot brought in or a
        # short opened beside them would be booked against.
        return len(given_up(self.entry, self.legs[0])) == len(self.legs)

    @property
    def _to_do(self) -> str:
        return "To give it up" if self.deed is _GIFT else f"To {self.deed[2]}"

    @property
    def _income(self) -> Any | None:
        # The gains posting, as typed.
        root = self.books.options.get("name_income", "Income")
        return next((leg for leg in self.typed.postings if _root(leg.account) == root), None)

    def _lots(self, account: str) -> list[Any]:
        # The lots of the commodity `account` holds before the entry in the currency asked for, oldest first.
        lots = write._positive_lots(self.books.holding(self.entry, account, self.commodity))
        return [lot for lot in lots if self.costed_in in (None, lot.cost.currency)]

    def _later(self, account: str) -> Iterable[tuple[datetime.date, Any]]:
        # The postings of the commodity to `account` dated after the entry, those booking gave up on included.
        unbooked = ((entry, leg) for entry in self.books.unbooked_entries for leg in entry.postings)
        for entry, leg in [*self.books.lots.get((account, self.commodity), ()), *unbooked]:
            if (
                entry.date > self.entry.date
                and leg.account == account
                and getattr(leg.units, "currency", None) == self.commodity
                and isinstance(leg.units.number, Decimal)
            ):
                yield entry.date, leg

    def _free(self, account: str) -> list[Any]:
        # What of those lots the account's later transactions never give up, which this one can take without leaving
        # them short.
        lots = self._lots(account)
        held = {lot.cost: lot.units.number for lot in lots}
        least = dict(held)
        for _, leg in sorted(self._later(account), key=lambda item: item[0]):
            taken = next((cost for cost in held if leg.cost is not None and write._spec_matches(leg, cost)), None)
            if taken is not None:
                held[taken] += leg.units.number
                least[taken] = min(least[taken], held[taken])
        return [lot._replace(units=lot.units._replace(number=least[lot.cost])) for lot in lots if least[lot.cost] > 0]

    def _priced(self, leg: Any, count: int) -> str:
        # The price a posting is written with, one of `count` for this leg: as typed, else what the sale fetched.
        if leg.price is not None:
            sign, number, paid = self.books.price(leg)
            if sign == "@" or count == 1:
                return f" {sign} {format(number, 'f')} {paid}"
            currency: str | None = paid
            each = write._exact_quotient(number, -leg.units.number)
        elif self.deed is _SALE and self._income is not None:
            income = self.books.options.get("name_income", "Income")
            currency, fetched = write._sale_proceeds(self.entry, self.legs, income, self.costed_in)
            sold = -sum(leg.units.number for leg in self.legs)
            priced = any(leg.price is not None for leg in self.legs)
            each = None if fetched is None or priced else write._exact_quotient(fetched, sold)
        else:
            return ""
        return f" @ {'PRICE' if each is None else format(each, 'f')} {currency or 'CURRENCY'}"

    def _covered_by(self, account: str, legs: Sequence[Any], left: list[Any]) -> _Cover | None:
        # The postings that give up `legs` from `account`, each naming the lot it was typed with; None when the lots
        # `left` there are not enough.
        booking = self.books.booking(account)
        written: list[str] = []
        taken: list[write.MovedLot] = []
        for leg in legs:
            need = -leg.units.number
            named = [lot for lot in left if lot.units.number > 0 and write._spec_matches(leg, lot.cost)]
            if sum(lot.units.number for lot in named) < need:
                return None
            parts, _ = write._lots_to_sell(named, need, booking)
            price = self._priced(leg, len(parts))
            for units, spec in parts:
                own = [lot for lot in named if write._lot_spec(lot.cost) == spec] or named
                drawn = write._lots_taken(account, own, units, booking)
                taken += drawn
                # `{}` stands for the lots matched, which the cost as typed names already, unless it matches one more.
                every = [lot for lot in self._lots(account) if write._spec_matches(leg, lot.cost)]
                if spec != "{}":
                    costs = [(units, spec)]
                elif len(every) == len(named):
                    costs = [(units, spec_text(leg.cost))]
                else:
                    costs = [(lot.units, lot.spec) for lot in drawn]
                for number, cost in costs:
                    amount = format(leg.units.number if number == need else -number, "f")
                    written.append(shlex.quote(f"{account} {amount} {self.commodity} {cost}{price}"))
                spent = {lot.cost: lot.units for lot in drawn}
                left = [
                    lot._replace(units=lot.units._replace(number=lot.units.number - spent.get(lot.cost, Decimal(0))))
                    for lot in left
                ]
        return _Cover(written, taken, left)

    def _form(self, account: str, cover: _Cover) -> str:
        # The postings to write to give the units up from `account` instead.
        into = _received(self.entry, self.commodity, self.account)
        unbooked = self._unbooked(account)
        if self.deed is _MOVE and sum(units for _, units in into) == sum(lot.units for lot in cover.lots):
            return write._transfer_form(write._move_legs(cover.lots, into), f" from {account}") + unbooked
        each = "the leg" if len(self.legs) == 1 else "each leg"
        text = f"{self._to_do} from {account}, name it in {each}: {_and(cover.legs)}"
        return f"{text}{self._balancing(cover.lots)}.{unbooked}"

    def _unbooked(self, *accounts: str) -> str:
        # What an account under AVERAGE booking needs before any posting can reduce it.
        leg = self.legs[0]
        told = [(name, self.books.unbooked(self.entry, leg._replace(account=name))) for name in dict.fromkeys(accounts)]
        return "".join(f" For {name}: {first}" if len(accounts) > 1 else f" {first}" for name, first in told if first)

    def _balancing(self, lots: Sequence[write.MovedLot]) -> str:
        # What the other legs need so that the entry balances once its lots are `lots`: nothing where one has no
        # amount, or where these cost what was typed.
        given = {_line(leg) for leg in self.legs}
        others = [leg for leg in self.typed.postings if _line(leg) not in given]
        blank = [leg for leg in others if not isinstance(getattr(leg.units, "number", None), Decimal)]
        gains = self._income
        if blank and blank != [gains]:
            return ""
        root = self.books.options.get("name_income", "Income")
        cost = sum((lot.units * lot.cost.number for lot in lots), Decimal(0))
        fetched = write._sale_proceeds(self.entry, self.legs, root, None)[1]
        if gains is None:
            if fetched == cost:
                return ""
            if self.deed is _SALE:
                return f", with a gains leg to balance: an income account such as '{root}:Gains' with no amount"
            return f", and leave {others[0].account} without an amount" if len(others) == 1 else ""
        if fetched == cost:
            return f", and leave out {gains.account}, since it books no gain"
        if blank or (fetched is not None and fetched + gains.units.number == cost):
            return ""
        return f", and leave {gains.account} without an amount"

    @property
    def advice(self) -> str:
        """Where the commodity is held, the lot named first, and what to write instead."""
        commodity, date = self.commodity, self.entry.date
        options = self.books.options
        balances = (options.get("name_assets", "Assets"), options.get("name_liabilities", "Liabilities"))
        holders = {
            account: lots
            for account, held in sorted(self.books.lots)
            if held == commodity and account != self.account and _root(account) in balances
            if (lots := self._lots(account))
        }

        def named(lot: Any) -> bool:
            return any(write._spec_matches(leg, lot.cost) for leg in self.legs)

        holders = {
            account: sorted(lots, key=lambda lot: not named(lot))
            for account, lots in sorted(holders.items(), key=lambda item: not any(map(named, item[1])))
        }
        costed = f"at a cost in {self.costed_in}" if self.costed_in else "at cost"
        hints = []
        arrives = min((day for day, leg in self._later(self.account) if leg.units.number > 0), default=None)
        if arrives is not None:
            hints.append(f"{self.account} takes {commodity} in only on {arrives}.")
        if not holders:
            hints.append(f"No account holds {commodity} {costed} on {date}. {self._brought_in()}")
        else:
            where = "; ".join(f"{account}: {_listed(lots)}" for account, lots in holders.items())
            hints.append(f"{commodity} is held {costed} in {where}.")
            hints.append(self._from_holders(holders))
        # A short is sold for money: units swapped for others at a cost are a renamed coin or a merger.
        swapped = any(leg.price is None for leg in self.legs) and any(
            leg.cost is not None and _units(leg) > 0 for leg in self.entry.postings if leg not in self.legs
        )
        # What the account buys later would not be booked beside one either.
        if (
            self.deed is _SALE
            and not swapped
            and arrives is None
            and self._alone
            and self.books.allows(self.account, commodity)
        ):
            gains = self._income
            hints.append(self.books.short_form(self.entry, self.legs, gains.account if gains is not None else None))
        return " ".join(filter(None, hints))

    def _brought_in(self) -> str:
        # What brings into the account a lot the ledger never recorded.
        # A lot does not book into an account that is short of the commodity, nor would a later short beside it.
        shorted = any(
            leg.units.number < 0 and entry.date > self.entry.date and self.books.settled(entry)
            for entry, leg in self.books.lots.get((self.account, self.commodity), ())
        ) or any(lot.units.number < 0 for lot in self.books.holding(self.entry, self.account, self.commodity))
        if not self._alone or shorted or any(not isinstance(leg.cost.number_per, Decimal) for leg in self.legs):
            return f"Record what brought it into {self.account} first."
        equity = self.books.options.get("name_equity", "Equity")
        legs = [
            shlex.quote(
                f"{self.account} {format(-leg.units.number, 'f')} {self.commodity} "
                f"{spec_text(leg.cost if leg.cost.date else leg.cost._replace(date=self.entry.date))}"
            )
            for leg in self.legs
        ]
        return (
            f"If {self.account} did hold it, record first what brought it there, on {self.entry.date} or before: "
            f"{', '.join(legs)} and an equity account such as '{equity}:Opening-Balances' with no amount."
            f"{self._unbooked(self.account)}"
        )

    def _from_holders(self, holders: Mapping[str, list[Any]]) -> str:
        # What to write to give the units up from an account that holds them.
        into = _received(self.entry, self.commodity, self.account)
        arrivals = {account for account, _ in into}
        free = {account: self._free(account) for account in holders}
        covers = {
            account: cover
            for account, lots in free.items()
            if (cover := self._covered_by(account, self.legs, lots)) is not None
        }
        givers = [account for account in covers if account not in arrivals]
        if givers:
            forms = [self._form(account, covers[account]) for account in givers[:_FORMS]]
            return " ".join([*forms, f"If {self.account} had it by then, record first how it got there."])
        if covers and self.deed is _MOVE and self.books.allows(self.account, self.commodity):
            source, cover = next(iter(covers.items()))
            back = write._move_legs(cover.lots, [(self.account, sum((lot.units for lot in cover.lots), Decimal(0)))])
            return write._transfer_form(back, f" the other way, out of {source}") + self._unbooked(source)
        need = -sum(leg.units.number for leg in self.legs)
        enough = [
            account
            for account, lots in free.items()
            if account not in arrivals and sum(lot.units.number for lot in lots) >= need
        ]
        for account in holders:
            if (cover := self._covered_by(account, self.legs, self._lots(account))) and account not in covers:
                return self._given_later(account, cover)
        if len(self.legs) > 1:
            left = dict(free)
            written: list[str] = []
            used: list[str] = []
            for leg in self.legs:
                found = ((name, self._covered_by(name, [leg], lots)) for name, lots in left.items())
                account, cover = next(((name, cover) for name, cover in found if cover is not None), ("", None))
                if cover is None:
                    break
                left[account] = cover.left
                used.append(account)
                written += cover.legs
            else:
                return f"Name the account that holds each lot in its leg: {_and(written)}.{self._unbooked(*used)}"
        elif len(enough) == 1:
            return self._any_lot(enough[0], into)
        if enough:
            return f"{self._to_do} from one of them, name that account and a lot it holds in the leg."
        amount = f"{format(need, 'f')} {self.commodity}"
        if len(holders) == 1:
            return f"{next(iter(holders))} does not hold {amount}: correct the units."
        return f"None of them holds {amount}: correct the units, or give each account's share a leg of its own."

    def _given_later(self, account: str, cover: _Cover) -> str:
        # The lot is in `account` on the day, but a later transaction takes it.
        costs = [lot.cost for lot in cover.lots]
        days = [
            day
            for day, leg in self._later(account)
            if leg.units.number < 0 and leg.cost is not None and any(write._spec_matches(leg, cost) for cost in costs)
        ]
        when = f"on {min(days)}" if days else "later"
        return f"{account} gives it up {when}: correct this date, or take it from there and change that transaction."

    def _any_lot(self, account: str, into: list[tuple[str, Decimal]]) -> str:
        # The form for the one account that holds enough, none of it at the lot typed.
        leg = self.legs[0]._replace(account=account)
        need = -leg.units.number
        unbooked = self._unbooked(account)
        if self.deed is _MOVE:
            lots = write._lots_taken(account, self._free(account), need, self.books.booking(account))
            if sum(units for _, units in into) != need:
                into = [(name, units) for name, units in into if units <= need]
            return write._transfer_form(write._move_legs(lots, into), f" from {account}") + unbooked
        postings = [leg if _line(own) == _line(leg) else own for own in self.typed.postings]
        entry = self.typed._replace(postings=postings)
        gains = self._income
        form = self.books.sale_form(entry, leg, gains.account if gains is not None else None)
        return f"{self._to_do} from {account}, name it in the leg. {form}{unbooked}"


def _listed(lots: Sequence[Any]) -> str:
    """An account's lots, the first few in full."""
    shown = ", ".join(map(str, lots[:_LISTED]))
    more = len(lots) - _LISTED
    return shown if more <= 0 else f"{shown} and {more} more lot{'' if more == 1 else 's'}"


def taken_text(
    entry: Any,
    quoted: str,
    account: str,
    commodity: str,
    shown: str,
    where: str,
    deed: tuple[str, str, str] = _SALE,
) -> str:
    """That a write takes the lot out from under `entry` at `where`, a sale it leaves as it is (w1/550).

    `shown` is what the write adds or changes to do it.
    """
    noun, does, do = deed
    title = "".join(f' "{text}"' for text in (entry.payee, entry.narration) if text)
    return (
        f"This write takes the lot out from under the {noun} at {where}{title} dated {entry.date}, which {does} "
        f'"{quoted}" from {account}: with {shown}, {account} holds no {commodity} on {entry.date}, so that {noun} '
        f"has no lot to {do}."
    )


def _lots_given(legs: Sequence[Any]) -> str:
    """The lots booked postings give up, each as a posting names it."""
    return _and([f"{format(leg.units.number, 'f')} {leg.units.currency} {write._lot_spec(leg.cost)}" for leg in legs])


def _grouped(found: Iterable[Found], account: Callable[[Any], str]) -> list[tuple[Any, list[Any], str, str]]:
    """The postings found, by entry, account and commodity."""
    groups: dict[tuple[int, str, str], tuple[Any, list[Any], str, str]] = {}
    for entry, posting, _ in found:
        name, commodity = account(posting), posting.units.currency
        groups.setdefault((id(entry), name, commodity), (entry, [], name, commodity))[1].append(posting)
    return list(groups.values())


def stranded_warnings(
    stranded: Sequence[Found], entries: Iterable[Any], options: Mapping[str, Any], own: Callable[[Any], bool],
    command: str, filenames: dict[Path, Path],
) -> list[str]:  # fmt: skip
    """What an accepted append took the lot from: a sale or a transfer the ledger dates after it.

    Not a refusal: a transfer recorded late is right, and the later sale can be
    moved to where the lot went only once it is there.
    """
    from beancount.core.data import Transaction

    if not stranded:
        return []  # a write that strands nothing pays for no pass over the ledger
    mine = [entry for entry in entries if isinstance(entry, Transaction) and own(entry)]
    warnings = []
    for entry, legs, account, commodity in _grouped(stranded, lambda posting: str(posting.account)):
        causes = [
            cause
            for cause in mine
            if cause.date <= entry.date and write._posts_to(cause, account=account, commodity=commodity)
        ]
        titles = ["".join(f' "{text}"' for text in (cause.payee, cause.narration) if text) for cause in causes]
        shown = "; ".join(
            f"the new transaction{title} dated {cause.date}"
            for cause, title in zip(causes[:3], titles[:3], strict=True)
        )
        gone = sorted({name for cause in causes for name, _ in _received(cause, commodity, account)})
        where = write._location(entry, filenames)
        deed = _deed(entry, legs, options)
        text = taken_text(entry, _lots_given(legs), account, commodity, shown, where, deed)
        assets = options.get("name_assets", "Assets")
        if len(gone) == 1 and _root(gone[0]) == assets and all(leg.account != gone[0] for leg in entry.postings):
            place = shlex.quote(where)
            text += (
                f" Retarget it to {gone[0]}: {command} update transaction --id {place} "
                f"--account {shlex.quote(f'{account}={gone[0]}')} --apply."
            )
        else:
            text += f" Change that {deed[0]} to match, or take the new transaction out if it repeats it."
        warnings.append(text)
    return warnings


#: Where a posting line is: its real file, and its line in it.
_Place = tuple[Path, int]


@dataclass(frozen=True)
class Stranded:
    """An entry an update of accounts would leave giving up a lot its account no longer holds."""

    source: Path
    lineno: int
    text: str
    causes: frozenset[_Place]  # the retargeted lines that do it


class StrandedLotRejected(write.CandidateRejected):
    """An update that takes the lot out from under a sale or a transfer, which books on as a new short (w1/735)."""

    def __init__(self, stranded: Sequence[Stranded]) -> None:
        records = [
            write._ErrorRecord(NO_LOT_HELD, f"{item.source}:{item.lineno}: {item.text}", item.lineno, [], item.source)
            for item in stranded
        ]
        super().__init__(
            "The change would leave a posting with no lot to give up; nothing was written.",
            details=write._collapse_repeats(records),
            locations=[(item.source, item.lineno) for item in stranded],
            records=records,
        )


def stranded_by(
    entries: Sequence[Any], options: Mapping[str, Any], moves: Mapping[_Place, tuple[str, str]]
) -> list[Stranded]:
    """What retargeting the posting lines `moves` leaves without a lot, on the ledger as it stands.

    `moves` gives each line's account and the one it moves to. An entry that
    gave up units its account did not hold before the update is not blamed on it.
    """
    from beancount.core.data import Transaction

    real: dict[str, Path] = {}
    numbers = {line for _, line in moves}

    def place(posting: Any) -> _Place | None:
        meta = posting.meta or {}
        name, line = meta.get("filename"), meta.get("lineno")
        if line not in numbers or not isinstance(name, str):
            return None
        if name not in real:
            real[name] = Path(name).resolve()
        return real[name], line

    def moved(posting: Any) -> str:
        at = place(posting)
        old, new = moves.get(at, (None, None)) if at is not None else (None, None)
        return new if new is not None and posting.account == old else str(posting.account)

    changed: list[tuple[Any, Any, str]] = [
        (entry, posting, account)
        for entry in entries
        if isinstance(entry, Transaction)
        for posting in entry.postings
        if (account := moved(posting)) != posting.account and isinstance(getattr(posting.units, "number", 0), Decimal)
    ]
    keys = {(account, posting.units.currency) for _, posting, new in changed for account in (str(posting.account), new)}
    if not keys:
        return []
    booking = _bookings(entries, options)
    before = {id(item.posting) for item in _without_lots(entries, keys, lambda *_: False)}
    found = _without_lots(
        entries,
        keys,
        lambda entry, posting, _short, _covers: (
            id(posting) not in before
            and _judged_account(moved(posting), booking, options)
            and not _through_equity(entry, options)
        ),
        moved,
    )
    pads = padding_locations(list(entries))
    stranded = []
    for entry, legs, account, commodity in _grouped((item for item in found if item.judged), moved):
        own = [(posting, at) for posting in legs if moved(posting) != posting.account and (at := place(posting))]
        causes = [
            (cause, posting, new)
            for cause, posting, new in changed
            if cause is not entry
            and cause.date <= entry.date
            and posting.units.currency == commodity
            and account in (posting.account, new)
        ]
        if own:
            text = _moved_off(entry, legs, own[0][0].account, account, commodity, options)
            lines = {at for _, at in own}
        else:
            text = _left_behind(entry, legs, account, commodity, causes, options, pads)
            # The very lot, where it is known: another lot moved beside it may be free to go.
            lots = {posting.cost for posting in legs}
            took = [posting for _, posting, _ in causes if posting.cost in lots and posting.units.number > 0]
            lines = {at for posting in took or [posting for _, posting, _ in causes] if (at := place(posting))}
        meta = legs[0].meta or entry.meta
        stranded.append(Stranded(Path(meta["filename"]), meta["lineno"], text, frozenset(lines)))
    return stranded


def _moved_off(entry: Any, legs: Sequence[Any], old: str, new: str, commodity: str, options: Mapping[str, Any]) -> str:
    """What is said where the update moves the sale itself to an account that holds none of the commodity."""
    noun, _, do = _deed(entry, legs, options)
    title = "".join(f' "{text}"' for text in (entry.payee, entry.narration) if text)
    return (
        f'This write moves "{_lots_given(legs)}" of the {noun}{title} dated {entry.date} from {old} to {new}, which '
        f"holds no {commodity} on {entry.date}, so that {noun} has no lot to {do}. Leave that leg in {old}, or first "
        f"record how the lot came to {new}: retarget the transaction that brought it in, in the same bea update "
        "transactions batch, or add the transfer."
    )


def _left_behind(
    entry: Any,
    legs: Sequence[Any],
    account: str,
    commodity: str,
    causes: Sequence[tuple[Any, Any, str]],
    options: Mapping[str, Any],
    pads: frozenset[tuple[Any, Any]],
) -> str:
    """What is said where the update moves the lot and leaves the sale, as for a `{}` sale (w1/550)."""
    deed = _deed(entry, legs, options)
    noun = deed[0]
    rewritten = list({id(cause): cause for cause, _, _ in causes}.values())
    shown = "; ".join(write._described_change(cause, False, {}, pads) for cause in rewritten[:3])
    text = taken_text(entry, _lots_given(legs), account, commodity, shown, write._location(entry, {}), deed)
    moved_to = sorted({new for _, posting, new in causes if posting.account == account and posting.units.number > 0})
    transaction = "transaction's leg" if len(rewritten) == 1 else "transactions' legs"
    leave = f"leave the rewritten {transaction} in {account}"
    if len(moved_to) != 1 or any(posting.account != account for _, posting, _ in causes):
        return f"{text} Leave this change out, or change that {noun} to match."
    if any(posting.account == moved_to[0] for posting in entry.postings):
        return f"{text} The lot would be in {moved_to[0]} already, so take that {noun} out first, or {leave}."
    return (
        f"{text} Retarget that {noun} to {moved_to[0]} in the same bea update transactions batch, one row each, or "
        f"{leave}."
        if noun != "transfer"
        else f"{text} Retarget that transfer's leg with '{account}={moved_to[0]}' in the same bea update transactions "
        f"batch, one row each, or {leave}."
    )
