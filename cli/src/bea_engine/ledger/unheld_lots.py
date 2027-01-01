"""A sale or a transfer that names a lot its account does not hold (w1/735).

Beancount reduces a lot only in an account that holds the commodity. In one
that holds none, `-0.05 BTC {60000.00 USD, 2026-01-10} @ 80000.00 USD` opens a
new short at that cost: `bea check` passes, the lot stays whole in the account
that does hold it, the gains leg books a gain, and `report capital-gains` lists
no sale. So a write that adds one is refused, and so is an update that takes
the lot out from under one the ledger has.

An account counts as holding what the loaded ledger says it holds at the end of
the day: a plugin's units, a pad's, and those that arrive later the same day.
What an entry adds itself is no lot it can give up, except that very lot:
Beancount matches a posting only against what the account held before its
entry. So a split, a return of capital, or shares sold and bought back in one
entry need the old lot as a sale does (w1/737).
"""

from __future__ import annotations

import datetime
import shlex
from collections import defaultdict
from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from decimal import Decimal
from functools import cached_property
from itertools import takewhile
from pathlib import Path
from typing import TYPE_CHECKING, Any, NamedTuple

from bea_engine.ledger import entry_places, lot_moves, lot_specs, refusals, sale_forms, uncosted_legs
from bea_engine.query import padding_locations

if TYPE_CHECKING:
    from bea_engine.ledger.rewrites import Update

#: What a refused posting is recorded as, for a batch.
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
    waiting: list[tuple[Any, Any, _Key, bool, dict[Any, Decimal]]] = []  # each with the lots its entry adds there
    found: list[Found] = []
    day: datetime.date | None = None

    def any_lot(key: _Key, *, long: bool) -> bool:
        return any((lot.units.number > 0) == long for lot in held[key])

    def held_besides(key: _Key, added: Mapping[Any, Decimal]) -> bool:
        # Whether the account holds units that the entry in hand did not bring itself.
        return any(lot.units.number > max(added.get(_lot(lot), 0), 0) for lot in held[key])

    def gives(posting: Any) -> bool:
        return isinstance(posting.cost, Cost) and posting.units.number < 0

    def settle() -> None:
        # Whether each account was short before the entry in hand: its own earlier postings are no short to add to.
        short: dict[_Key, bool] = {}
        previous = None
        for entry, posting, key, covers, added in waiting:
            if entry is not previous:
                previous = entry
                short = {}
            short.setdefault(key, any_lot(key, long=False))
            if not held_besides(key, added):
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
        opening = {item[2] for item in waiting}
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
        # What the entry gives up is looked for before what it adds is there, in whichever order it writes them.
        rest = [(posting, key) for posting, key in legs if not gives(posting) and isinstance(posting.cost, Cost | None)]
        added: dict[_Key, dict[Any, Decimal]] = defaultdict(lambda: defaultdict(Decimal))
        for posting, key in rest:
            added[key][_lot(posting)] += posting.units.number
        for posting, key in legs:
            if not gives(posting):
                continue
            if any_lot(key, long=True) or _passes_through(posting, added[key]):
                held[key].add_position(posting)
            else:
                waiting.append((entry, posting, key, covers, added[key]))
        for posting, key in rest:
            held[key].add_position(posting)
    settle()
    return found


def _lot(leg: Any) -> tuple[Any, ...]:
    """The lot a posting names or adds: its cost's number, currency, date and label."""
    return () if leg.cost is None else (leg.cost.number, leg.cost.currency, leg.cost.date, leg.cost.label)


def _passes_through(posting: Any, added: dict[Any, Decimal]) -> bool:
    """Whether an entry gives up the very lot it adds, which its account did not have to hold before.

    `added` has the units the entry adds of each lot, and loses what `posting`
    gives up. One that names no label gives up units under any.
    """
    lot, left = _lot(posting), -posting.units.number
    own = [key for key in added if key == lot or (lot[3] is None and key[:3] == lot[:3])]
    if sum(added[key] for key in own) < left:
        return False
    for key in own:
        taken = min(added[key], left)
        added[key] -= taken
        left -= taken
    return True


def _root(account: str) -> str:
    return account.split(":", 1)[0]


def _units(leg: Any) -> Decimal:
    """How many units a posting gives or takes, none when it states no number."""
    number = getattr(leg.units, "number", None)
    return number if isinstance(number, Decimal) else Decimal(0)


def _states_units(leg: Any) -> bool:
    return isinstance(getattr(leg.units, "number", None), Decimal)


def _units_text(leg: Any) -> str:
    """A posting's units as typed: `5.00 USD`, `USD` with the number left open, or nothing with no amount."""
    number = format(leg.units.number, "f") if _states_units(leg) else ""
    currency = getattr(leg.units, "currency", None)
    return f"{number} {currency}".strip() if isinstance(currency, str) else number


def _states_cost(leg: Any) -> bool:
    """Whether a posting's cost has a number, which Beancount works out otherwise."""
    return isinstance(lot_specs._cost_terms(leg.cost, leg.units)[0], Decimal)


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


def _names_a_lot(
    entry: Any, written: Any, posting: Any, options: Mapping[str, Any], elsewhere: Callable[[Any, Any], bool]
) -> bool:
    """Whether a posting that opened a short was meant to give up a lot bought before; `written` is the entry as typed.

    A short opens on its own day, at the price it sells for, and books no gain.
    So this one names a lot when its lot is dated earlier, or when it only moves
    units at one cost to another asset account, with no money coming in. So it
    does where it gives them up, as a ticker change, for units that keep an
    earlier date, or for units alone while another account holds the lot at the
    very cost (`elsewhere`). What `_books_a_gain` tells is the rest.
    """
    if posting.cost.date is not None and posting.cost.date < entry.date:
        return True
    if posting.price is not None:
        return False
    income, assets = options.get("name_income", "Income"), options.get("name_assets", "Assets")
    gains = any(_root(leg.account) == income for leg in written.postings)
    if not gains and all(leg.price is None for leg in entry.postings):
        units_alone = all(leg.cost is not None and _root(leg.account) == assets for leg in entry.postings)
        if _keeps_a_date(entry) or (units_alone and elsewhere(entry, posting)):
            return True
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


def _added(entry: Any, posting: Any) -> list[Any]:
    """The postings of an entry that add units at cost of the commodity `posting` gives up, to the same account."""
    return [
        leg
        for leg in entry.postings
        if leg.account == posting.account
        and leg.cost is not None
        and getattr(leg.units, "currency", None) == posting.units.currency
        and _units(leg) > 0
    ]


def brings_back(entry: Any, posting: Any) -> bool:
    """Whether an entry adds units of what `posting` gives up to the same account, as a split does."""
    return bool(_added(entry, posting))


def _keeps_a_date(entry: Any, commodity: str | None = None) -> bool:
    """Whether a booked entry adds units at a cost dated before it, with none given up that were bought on that day.

    Such units were acquired as others that they stand for now: the new units
    of a split or a return of capital. `commodity` limits them to one.
    """
    legs = [leg for leg in entry.postings if leg.cost is not None and commodity in (None, leg.units.currency)]
    given = {leg.cost.date for leg in legs if _units(leg) < 0}
    return any(_units(leg) > 0 and leg.cost.date < entry.date and leg.cost.date not in given for leg in legs)


def _replaces_units(
    entry: Any, written: Any, posting: Any, options: Mapping[str, Any], elsewhere: Callable[[Any, Any], bool]
) -> bool:
    """Whether a posting dated its entry's own day gives up a lot bought before, beside units the entry adds there.

    The account may as well buy and sell within the entry, or sell short and
    buy back. So something has to say that the units were held: the new ones
    carry an earlier date; units alone change hands, at one cost in all, as in
    a split; or another account holds the lot at the very cost (`elsewhere`),
    which nothing the entry adds has.
    """
    if posting.price is not None and _same_rate(posting.cost.number, posting.price.number):
        return False  # a short, by its cost
    if _keeps_a_date(entry, posting.units.currency):
        return True
    priced = posting.price is not None
    others = [leg for leg in entry.postings if leg.units.currency != posting.units.currency]
    if (
        not priced
        and not lot_specs._left_over(others)
        and all(
            leg.price is None and leg.cost is not None
            for leg in entry.postings
            if leg.units.currency == posting.units.currency
        )
    ):
        return True
    if priced and not _books_a_gain(written, posting, options):
        return False
    if not all(map(_states_cost, _added(written, posting))):
        return False  # a purchase whose cost Beancount works out
    return all(leg.cost.number != posting.cost.number for leg in _added(entry, posting)) and elsewhere(entry, posting)


def _keeps_the_gain_out(entry: Any, written: Any, posting: Any, options: Mapping[str, Any]) -> bool:
    """Whether what an entry posts to income is no gain on the units `posting` gives up, as a short books none.

    It is another posting's where that one is costed at another price than it
    trades for, as the call bought back in a roll.
    """
    income = options.get("name_income", "Income")
    return not _books_a_gain(written, posting, options) and (
        all(_root(leg.account) != income for leg in written.postings)
        or any(leg.price is not None and not _same_rate(leg.cost.number, leg.price.number) for leg in _costed(entry))
    )


def _for_money(entry: Any, posting: Any, options: Mapping[str, Any]) -> bool:
    """Whether an entry trades the units `posting` gives up for money, and neither moves nor splits them."""
    held = (options.get("name_assets", "Assets"), options.get("name_liabilities", "Liabilities"))
    return any(leg.cost is None and _root(leg.account) in held for leg in entry.postings) and not any(
        _units(leg) > 0 and leg.units.currency == posting.units.currency for leg in _costed(entry)
    )


def sells_short(entry: Any, posting: Any, options: Mapping[str, Any]) -> bool:
    """Whether a booked posting reads as opening a short: units given up for money, at no gain, in a lot of that day.

    A sale of a lot at its exact cost reads the same, so what the account holds has to say the rest.
    """
    return (
        posting.cost.date == entry.date
        and _keeps_the_gain_out(entry, entry, posting, options)
        and _for_money(entry, posting, options)
    )


def _in_place(closed: Any, posting: Any) -> bool:
    """Whether the units `posting` gives up are those of `closed` moved, or stay in its account, as in a split.

    An account named for its commodity takes the new one's name.
    """
    old, new = closed.units.currency, posting.units.currency
    return bool(old == new or closed.account.replace(old, new) == posting.account)


def _costed(entry: Any) -> list[Any]:
    """The postings of a booked entry that move units at a cost."""
    from beancount.core.position import Cost

    return [leg for leg in entry.postings if isinstance(leg.cost, Cost) and leg.units is not None]


def _dated_lot(leg: Any) -> tuple[Any, ...]:
    """The commodity of a booked posting and its lot, under any label."""
    return (leg.units.currency, *_lot(leg)[:3])


class _Shorts:
    """The shorts in Beancount's books, for the ones that the walk of `appended_unheld` lacks (w1/794).

    The walk books no short it judges, and it does not see what the ledger's
    own entries closed to open one: a call that was split, renamed or moved, or
    entered on a later day than its lot names. An entry that closes such a
    short opens another in its place, as one that closes any other does.
    """

    def __init__(self, entries: Iterable[Any], options: Mapping[str, Any]) -> None:
        self._ahead = iter(entries)
        self._next: Any = None
        self._options = options
        #: The units of each `_dated_lot` by account.
        self._held: dict[tuple[Any, ...], dict[str, Decimal]] = defaultdict(lambda: defaultdict(Decimal))
        self._mistaken: set[tuple[str, tuple[Any, ...]]] = set()

    def takes_the_place_of_one(self, entry: Any, written: Any, posting: Any) -> bool:
        """Whether `posting`, judged to give up a lot its account lacks, opens a short for one that its entry closes.

        The short that a mistake left does not count: one of a lot that an
        account has whole, of units given up for no money, or of a sale at a
        gain. So it is asked of the ledger's entries too, in the order they
        load in, and all of them together take one pass.
        """
        self._read_up_to(entry)
        whole = any(units > 0 for units in self._held[_dated_lot(posting)].values())
        sold = _for_money(entry, posting, self._options)
        short = _keeps_the_gain_out(entry, written, posting, self._options)
        closes = any(
            _units(leg) > 0
            and self._held[_dated_lot(leg)][leg.account] < 0
            and (leg.account, _dated_lot(leg)) not in self._mistaken
            and (leg.cost.date or entry.date) <= (posting.cost.date or entry.date)
            and (sold or _in_place(leg, posting))
            for leg in _costed(entry)
        )
        if closes and short and not whole:
            return True
        if whole or not (closes or (short and sold)):
            self._mistaken.add((posting.account, _dated_lot(posting)))
        return False

    def _read_up_to(self, entry: Any) -> None:
        from beancount.core.data import Transaction

        while self._next is not entry:
            for leg in _costed(self._next) if isinstance(self._next, Transaction) else ():
                self._held[_dated_lot(leg)][leg.account] += _units(leg)
            self._next = next(self._ahead)


def _closing(
    entries: Iterable[Any],
    account: Callable[[Any], str],
    unrecorded: Callable[[Any, Any], bool] = lambda entry, posting: False,
) -> dict[int, bool]:
    """Whether each posting at cost closes units its account holds before its entry, by the posting's `id`.

    One that does not opens a lot or a short, but for one that closes what is
    `unrecorded`. Beancount books a day in the order of `entries`, and an
    account is never both long and short of a commodity, so the units tell,
    whichever lot a write lets a posting take.
    """
    from beancount.core.data import Transaction

    held: dict[_Key, Decimal] = defaultdict(Decimal)
    closing: dict[int, bool] = {}
    for entry in entries:
        legs = _costed(entry) if isinstance(entry, Transaction) else []
        closing |= {id(leg): held[account(leg), leg.units.currency] * _units(leg) < 0 for leg in legs}
        for leg in legs:
            if closing[id(leg)] or not unrecorded(entry, leg):
                held[account(leg), leg.units.currency] += _units(leg)
    return closing


def _losing(
    found: list[Found],
    ledger: Iterable[Any],
    written: Iterable[Any],
    options: Mapping[str, Any],
    booking: Callable[[str], Any],
    account: Callable[[Any], str] = lambda posting: str(posting.account),
) -> list[Found]:
    """What of `found` loses its lot to a write, which makes `written` of the entries of `ledger` (w1/793).

    `_without_lots` takes what a cover brings in for a lot, which another sale
    of its day may use up. It then finds the sale that opened the short, which
    never had a lot and still has its cover. One at a gain, a transfer or a
    gift stays: a file may list it ahead of its purchase. Where none stays, a
    sale that did have a lot, by the order of the file, is told of instead.
    A cover whose short is only recorded by the write brought no lot either.
    """
    from beancount.core.data import Transaction

    if not found:
        return []
    now = _closing(written, account)
    was = _closing(
        ledger,
        lambda posting: str(posting.account),
        lambda entry, posting: now[id(posting)] and _books_a_gain(entry, posting, options),
    )
    lost: list[Found] = []
    opened: dict[tuple[Any, ...], list[Any]] = defaultdict(list)  # the sales that open a short, by day and lot
    uncovered: set[tuple[datetime.date, str]] = set()  # the days a cover no longer closes the short it did
    for entry in ledger:
        for leg in _costed(entry) if isinstance(entry, Transaction) else ():
            sold = opened[entry.date, leg.account, _dated_lot(leg)]
            if _units(leg) < 0:
                if not was[id(leg)]:
                    sold.append(leg)
                elif not now[id(leg)] and _judged_account(account(leg), booking, options):
                    lost += [] if _through_equity(entry, options) else [Found(entry, leg, True)]
            elif was[id(leg)] and (not now[id(leg)] or (sold and account(leg) not in map(account, sold))):
                uncovered.add((entry.date, leg.units.currency))

    def opens(entry: Any, posting: Any) -> bool:
        covers = any(_units(leg) > 0 and was[id(leg)] for leg in _costed(entry))
        return (
            not was[id(posting)]
            and (entry.date, posting.units.currency) not in uncovered
            and _keeps_the_gain_out(entry, entry, posting, options)
            and (covers or _for_money(entry, posting, options))
        )

    return [item for item in found if not opens(item.entry, item.posting)] or lost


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
    from beancount.core.inventory import Inventory
    from beancount.core.position import Cost

    keys: set[_Key] = set()
    first: datetime.date | None = None
    # The entry each of the write's transactions loads as; one more at its line is a copy a plugin made.
    loaded: dict[tuple[Any, Any], Any] = {}
    for entry in entries:
        if not isinstance(entry, Transaction) or not own(entry):
            continue
        loaded.setdefault(entry_places._meta_location(entry), entry)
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

    # The lots of every account up to the day in hand, by commodity: entries are judged in date order.
    lots: dict[str, dict[str, Any]] = defaultdict(lambda: defaultdict(Inventory))
    ahead = iter(entries)
    following: list[Any] = []

    def others_hold(entry: Any, posting: Any, wanted: Callable[[Any, Decimal], bool]) -> bool:
        # Whether another account has a lot `wanted`, of what it has in all of the commodity, on the day of `entry`,
        # that entry left out.
        while (prior := following.pop() if following else next(ahead, None)) is not None:
            if prior.date > entry.date:
                following.append(prior)
                break
            for leg in prior.postings if isinstance(prior, Transaction) else ():
                if leg.units is not None and leg.cost is not None:
                    lots[leg.units.currency][leg.account].add_position(leg)
        for account, held in lots[posting.units.currency].items():
            if account == posting.account or _root(account) != options.get("name_assets", "Assets"):
                continue
            besides = Inventory(held)
            for leg in entry.postings:
                if leg.account == account and leg.units.currency == posting.units.currency and leg.cost is not None:
                    besides.add_amount(-leg.units, leg.cost)
            total = sum(map(_units, besides), Decimal(0))
            if any(wanted(lot, total) for lot in besides):
                return True
        return False

    def elsewhere(entry: Any, posting: Any) -> bool:
        def same(lot: Any, total: Decimal) -> bool:
            return _lot(lot)[:2] == _lot(posting)[:2] and min(_units(lot), total) >= -_units(posting)

        return others_hold(entry, posting, same)

    def unheld(entry: Any, posting: Any, short: bool, covers: bool) -> bool:
        copied = loaded.get(entry_places._meta_location(entry), entry) is not entry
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
        if added := {_lot(leg)[:3] for leg in _added(entry, posting)}:
            if others_hold(entry, posting, lambda lot, _: _units(lot) < 0 and _lot(lot)[:3] in added):
                return False  # a short's split, or its cover, on another account than the short's
            if posting.cost.date == entry.date:
                return not short and _replaces_units(entry, typed, posting, options, elsewhere)
        # More sold short is one lot more, at any date or cost, but books no gain.
        if _books_a_gain(typed, posting, options):
            return True
        return not short and _names_a_lot(entry, typed, posting, options, elsewhere)

    shorts = _Shorts(entries, options)
    let_through: set[int] = set()  # postings the walk leaves out all the same, as it does in a later write

    def judge(entry: Any, posting: Any, short: bool, covers: bool) -> bool:
        if not unheld(entry, posting, short, covers):
            return False
        if shorts.takes_the_place_of_one(entry, written(entry) or entry, posting):
            let_through.add(id(posting))
        return True

    found = _without_lots(entries, keys, judge)
    judged = {id(item.posting) for item in found if item.judged} - let_through
    refused = [
        (entry, legs)
        for entry, legs, _, _ in _grouped((item for item in found if own(item.entry)), lambda leg: str(leg.account))
        if any(id(leg) in judged for leg in legs)
    ]
    later = [item for item in found if item.entry.date >= first and not own(item.entry)]
    if refused or not later:
        return Appended(refused, [])
    # The same walk without the write says which of them it took the lot from.
    ledger = [entry for entry in entries if not own(entry)]
    before = {id(item.posting) for item in _without_lots(ledger, keys, lambda *_: False)}
    stranded = [
        item
        for item in later
        if id(item.posting) not in before
        and _judged_account(item.posting.account, booking, options)
        and not _through_equity(item.entry, options)
    ]
    return Appended([], _losing(stranded, ledger, entries, options, booking))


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
            named[entry_places._meta_location(error.entry)].append(error)
    found, answered = [], set()
    for entry, unheld in refused:
        account, commodity = unheld[0].account, unheld[0].units.currency
        others = named.get(entry_places._meta_location(entry), [])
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
            legs = [
                as_typed
                for leg, as_typed in zip(entry.postings, filled.postings, strict=True)
                if any(leg is own for own in unheld)
            ]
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
_SALE, _MOVE, _SPLIT = ("sale", "sells", "sell"), ("transfer", "moves", "move"), ("split", "splits", "split")
# A gift, and what carries the cost over to other units: a return of capital, a ticker change, a merger.
_GIFT = ("transaction", "gives up", "give up")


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
    """What an entry does with the units `legs` give up: sells, moves or splits them, or gives them up for others."""
    giver, commodity = legs[0].account, legs[0].units.currency
    if any(leg.price is not None for leg in legs):
        return _SALE
    others = [leg for leg in entry.postings if getattr(leg.units, "currency", None) != commodity]
    takers = [
        leg for leg in entry.postings if leg.account != giver and _units(leg) > 0 and leg.units.currency == commodity
    ]
    given, taken = (
        {lot_specs._cost_terms(leg.cost, leg.units)[0] for leg in own if leg.cost is not None} for own in (legs, takers)
    )
    if _added(entry, legs[0]) and not given & taken - {None}:
        return _SPLIT if all(map(_states_units, others)) and lot_specs._left_over(others) == {} else _GIFT
    if _received(entry, commodity, giver):
        # At another cost than the lot's it is split or restated on its way.
        return _MOVE if not taken or None in given | taken or given & taken else _GIFT
    held = (options.get("name_assets", "Assets"), options.get("name_liabilities", "Liabilities"))
    into = [leg for leg in others if _root(leg.account) in held and (_units(leg) > 0 or not _states_units(leg))]
    carried = any(leg.cost is not None for leg in into) and (
        all(leg.cost is not None for leg in into)
        or any(leg.cost is not None and leg.cost.date and leg.cost.date < entry.date for leg in into)
    )
    if carried and all(_root(leg.account) != options.get("name_income", "Income") for leg in entry.postings):
        return _GIFT
    return _SALE if into else _GIFT


def spec_text(spec: Any) -> str:
    """A posting's cost as typed: `{60000.00 USD, 2026-01-10}`, `{"cold"}` or `{{3000.00 USD}}`."""
    total = getattr(spec, "number_total", None)
    if not isinstance(total, Decimal):
        return lot_specs._cost_spec_text(spec)
    each = spec.number_per
    if isinstance(each, Decimal) and each:
        return lot_specs._cost_spec_text(spec._replace(number_total=None)).replace(
            format(each, "f"), f"{format(each, 'f')} # {format(total, 'f')}", 1
        )
    return "{" + lot_specs._cost_spec_text(spec._replace(number_per=total, number_total=None)) + "}"


def _and(items: Sequence[str]) -> str:
    return items[0] if len(items) == 1 else f"{', '.join(items[:-1])} and {items[-1]}"


def typed_cost(cost: Any) -> str:
    """The cost of a posting, booked or not, as it is typed for a lot of its own day."""
    return spec_text(cost) if hasattr(cost, "number_per") else lot_specs._lot_spec(cost)


def _some(items: Sequence[str]) -> str:
    """The first few of them, and how many more there are."""
    more = len(items) - _LISTED
    return _and(items if more <= 0 else [*items[:_LISTED], f"{more} more"])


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
    #: What a transaction is called: `row 2 of this batch "Sell"`, or by its place in the ledger.
    called: Callable[[Any], str]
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
    short_form: Callable[[Any, Sequence[Any]], str]
    #: What the other postings of an entry say that some went for, and which of them takes the gain (w1/797).
    fetched: Callable[[Any, Sequence[Any]], sale_forms.Fetched]
    #: The edit an account under AVERAGE booking needs first, which reduces no lot; empty for any other.
    unbooked: Callable[[Any, Any], str]
    #: What the write brings into the account on the day, below the entry that gives it up (w1/800).
    below: Callable[..., str]


@dataclass(frozen=True)
class _Cover:
    """How one account can give up what an entry asks for: the postings to write, and the lots they take."""

    legs: list[str]
    lots: list[lot_specs.MovedLot]
    left: list[Any]  # what the account holds of the commodity after them


@dataclass(frozen=True)
class NoLot:
    """The postings `legs` of one entry that give up a commodity their account holds none of.

    `typed` is the entry as typed, `entry` the same with what Beancount
    filled in, where it did, and `booked` as it loaded, where it did.
    """

    books: Books
    entry: Any
    typed: Any
    legs: Sequence[Any]
    booked: Any = None
    told: bool = False  # the two transactions that sell what the entry brings in itself are given already (w1/770)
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
        for leg in self._asked:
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
    def _has_income(self) -> bool:
        root = self.books.options.get("name_income", "Income")
        return any(_root(leg.account) == root for leg in self.typed.postings)

    @cached_property
    def _fetched(self) -> sale_forms.Fetched:
        # What the other postings say that the units went for.
        return self.books.fetched(self.entry, self.legs)

    @property
    def _gains(self) -> Any | None:
        # The gains posting, as typed.
        return next((leg for leg in self.typed.postings if leg.account == self._fetched.gains), None)

    def _lots(self, account: str) -> list[Any]:
        # The lots of the commodity `account` holds before the entry in the currency asked for, oldest first.
        lots = lot_specs._positive_lots(self.books.holding(self.entry, account, self.commodity))
        return [lot for lot in lots if self.costed_in in (None, lot.cost.currency)]

    def _later(self, account: str) -> Iterable[tuple[Any, Any]]:
        # The postings of the commodity to `account` dated after the entry, those booking gave up on included, each with
        # its transaction.
        unbooked = ((entry, leg) for entry in self.books.unbooked_entries for leg in entry.postings)
        for entry, leg in [*self.books.lots.get((account, self.commodity), ()), *unbooked]:
            if (
                entry.date > self.entry.date
                and leg.account == account
                and getattr(leg.units, "currency", None) == self.commodity
                and isinstance(leg.units.number, Decimal)
            ):
                yield entry, leg

    def _beside(self, account: str) -> list[Any]:
        # What the entry itself gives up in `account`, one that holds the commodity.
        return [leg for leg in given_up(self.entry, self.legs[0]._replace(account=account)) if leg.cost is not None]

    def _free(self, account: str) -> list[Any]:
        # What of those lots neither the entry nor the account's later transactions give up, which this one can take
        # without leaving them short.
        lots = self._lots(account)
        held = {lot.cost: lot.units.number for lot in lots}
        least = dict(held)
        later = [leg for _, leg in sorted(self._later(account), key=lambda item: item[0].date)]
        for leg in [*self._beside(account), *later]:
            taken = next((cost for cost in held if leg.cost is not None and lot_specs._spec_matches(leg, cost)), None)
            if taken is not None:
                held[taken] += leg.units.number
                least[taken] = min(least[taken], held[taken])
        return [lot._replace(units=lot.units._replace(number=least[lot.cost])) for lot in lots if least[lot.cost] > 0]

    @cached_property
    def _whole(self) -> bool:
        # Whether the entry goes to the account that holds the lot with every posting on this one: what it adds here
        # stands for the units given up, as in a split, or was bought back for them.
        if _added(self.entry, self.legs[0]):
            return True
        held = (
            self.books.options.get("name_assets", "Assets"),
            self.books.options.get("name_liabilities", "Liabilities"),
        )
        return self.deed is _GIFT and any(
            leg.cost is not None and _units(leg) > 0 and _root(leg.account) in held for leg in self.entry.postings
        )

    @cached_property
    def _asked(self) -> Sequence[Any]:
        # The postings that give the units up, a cost left open taking the number booking gave it from the others.
        if not self._whole or self.booked is None:
            return self.legs
        costs = {_line(leg): leg.cost for leg in self.booked.postings if leg.cost is not None}
        return [
            leg._replace(cost=leg.cost._replace(number_per=cost.number, currency=cost.currency))
            if lot_specs._open_cost(leg) and (cost := costs.get(_line(leg))) is not None
            else leg
            for leg in self.legs
        ]

    @cached_property
    def _dated_alike(self) -> Sequence[Any]:
        # The same, those still open naming the one date that the units added back carry, which is their lot's.
        days = {leg.cost.date for leg in _added(self.entry, self.legs[0]) if leg.cost.date}
        if self.deed is _SALE or len(days) != 1 or not any(map(lot_specs._empty_cost, self._asked)):
            return []
        return [
            leg._replace(cost=leg.cost._replace(date=min(days))) if lot_specs._empty_cost(leg) else leg
            for leg in self._asked
        ]

    def _there(self, account: str, cover: _Cover) -> str | None:
        # The same transaction in `account`, which gives up the lots of `cover`: each posting of this account's written
        # with that one, new units with no date given their lot's, on a third account too. None where it does not
        # balance with those lots.
        given = {_line(leg) for leg in self.legs}
        # What either account gives up besides in the same entry keeps its own new units, told by their date.
        days = {None, *(lot.cost.date for lot in cover.lots)}
        stays = {leg.cost.date for leg in given_up(self.entry, self.legs[0]) if _line(leg) not in given} - days
        apart = {leg.cost.date for leg in self._beside(account)} - days
        moved: list[Any] = []
        kept: list[Any] = []
        for leg in self.typed.postings:
            if _line(leg) not in given:
                other = leg.cost is not None and (_units(leg) < 0 or leg.cost.date in stays)
                here = leg.account == self.account and not other
                here = here and self.books.allows(account, getattr(leg.units, "currency", None) or self.commodity)
                (moved if here else kept).append(leg)
        blank = [leg for leg in (*moved, *kept) if not _states_units(leg)]
        added = [leg._replace(account=account) for leg in moved]
        back = [leg for leg in (*added, *kept) if leg.cost is not None and leg.units.currency == self.commodity]
        back = [leg for leg in back if leg.cost.date not in stays | apart]
        dated, notes = self._dated(back, cover.lots)
        if dated is None:
            return None
        written = [*cover.legs]
        for leg in added:
            if (own := dated.get(_line(leg))) is not None:
                written += [shlex.quote(text) for text in own]
            elif units := _units_text(leg):
                cost = "" if leg.cost is None else f" {spec_text(leg.cost)}"
                price = "" if leg.price is None else " {} {} {}".format(*self._price_text(leg))
                written.append(shlex.quote(f"{account} {units}{cost}{price}"))
            else:
                written.append(f"{shlex.quote(account)} with no amount")
        if not blank and all(map(_states_cost, back)) and self._off(cover.lots, dated):
            return None
        each = "in the posting" if len(written) == 1 else "in each posting"
        notes = [f"To record it in {account}, name that account {each}: {_and(written)}.", *notes]
        if beside := [shlex.quote(text) for leg in kept for text in dated.get(_line(leg), ())]:
            notes.insert(1, f"Name that lot's date in the other new units as well: {_and(beside)}.")
            kept = [leg for leg in kept if _line(leg) not in dated]
        if kept:
            notes.append(
                uncosted_legs._keep_others(next((leg.account for leg in kept if not _states_units(leg)), None))
            )
        return " ".join(notes) + self._unbooked(account)

    def _price_text(self, leg: Any) -> tuple[str, str, str]:
        sign, number, currency = self.books.price(leg)
        return sign, format(number, "f"), currency

    def _off(self, lots: Sequence[lot_specs.MovedLot], dated: Mapping[Any, list[str]]) -> bool:
        # Whether the entry, which balanced as it loaded, no longer does with these lots and new units.
        given = {_line(leg) for leg in self.legs}
        was = lot_specs._left_over(
            [leg for leg in (self.booked or self.entry).postings if _line(leg) in given | dated.keys()]
        )
        now = lot_specs._left_over(
            [*lot_specs._reductions(lots), *lot_moves._booked_legs([text for own in dated.values() for text in own])]
            if dated
            else lot_specs._reductions(lots)
        )
        return was != now

    def _dated(
        self, back: list[Any], lots: Sequence[lot_specs.MovedLot]
    ) -> tuple[dict[Any, list[str]] | None, list[str]]:
        # The units added back, by line, that take the date of the `lots` given up: those written with none, where the
        # units given up were not sold (w1/555).
        options = self.books.options
        income, expenses = options.get("name_income", "Income"), options.get("name_expenses", "Expenses")
        if self.deed is _SALE or not back or any(leg.cost.date for leg in back):
            return {}, []
        if not all(map(_states_cost, back)):
            days = {lot.cost.date for lot in lots}
            if len(days) > 1 or len(back) > 1:
                return None, []
            units = f"{format(back[0].units.number, 'f')} {self.commodity}"
            cost = spec_text(back[0].cost._replace(date=min(days)))
            return {_line(back[0]): [f"{back[0].account} {units} {cost}"]}, []
        bought = lot_moves._bought_beside(back, list(lots))
        moved = [leg for leg in back if not any(leg is other for other in bought)]
        if not moved:
            return {}, []  # All of them are bought, so none takes the date of a lot given up (w1/770).
        recosted = lot_moves._recosted(moved, list(lots))
        given = {_line(leg) for leg in self.legs}
        others = self.entry._replace(postings=[leg for leg in self.entry.postings if _line(leg) not in given])
        booked = [*lot_specs._reductions(lots), *(leg for leg in others.postings if leg.cost is not None)]
        if recosted and lot_moves._books_difference(others, booked, moved, list(lots), bought, income, expenses):
            return {}, []
        written = lot_moves._dated_legs(moved, list(lots), recosted=recosted)
        notes = lot_moves._rewritten_costs(
            [text for _, uneven, _ in written for text in uneven], [text for _, _, missed in written for text in missed]
        )
        return {_line(leg): legs for leg, (legs, _, _) in zip(moved, written, strict=True)}, notes

    def _priced(self, leg: Any, count: int) -> str:
        # The price a posting is written with, one of `count` for this leg: as typed, else what the sale fetched.
        if leg.price is not None:
            sign, number, paid = self.books.price(leg)
            if sign == "@" or count == 1:
                return f" {sign} {format(number, 'f')} {paid}"
            currency: str | None = paid
            each = lot_specs._exact_quotient(number, -leg.units.number)
        elif self.deed is _SALE and self._has_income:
            income, fetched = self.books.options.get("name_income", "Income"), self._fetched
            currency = sale_forms._paid_in(self.entry, self.legs, income, self.costed_in, fetched)
            sold = -sum(leg.units.number for leg in self.legs)
            is_known = (fetched.total or 0) > 0 and all(leg.price is None for leg in self.legs)
            each = lot_specs._exact_quotient(fetched.total or Decimal(0), sold) if is_known else None
        else:
            return ""
        return f" @ {'PRICE' if each is None else format(each, 'f')} {currency or 'CURRENCY'}"

    def _covered_by(self, account: str, legs: Sequence[Any], left: list[Any]) -> _Cover | None:
        # The postings that give up `legs` from `account`, each naming the lot it was typed with; None when the lots
        # `left` there are not enough.
        booking = self.books.booking(account)
        written: list[str] = []
        taken: list[lot_specs.MovedLot] = []
        for leg in legs:
            need = -leg.units.number
            named = [lot for lot in left if lot.units.number > 0 and lot_specs._spec_matches(leg, lot.cost)]
            if sum(lot.units.number for lot in named) < need:
                return None
            parts, _ = sale_forms._lots_to_sell(named, need, booking)
            price = self._priced(leg, len(parts))
            for units, spec in parts:
                own = [lot for lot in named if lot_specs._lot_spec(lot.cost) == spec] or named
                drawn = lot_specs._lots_taken(account, own, units, booking)
                taken += drawn
                # `{}` stands for the lots matched, which the cost as typed names already, unless it matches one more.
                every = [lot for lot in self._lots(account) if lot_specs._spec_matches(leg, lot.cost)]
                if spec != "{}":
                    costs = [(units, spec)]
                elif len(every) == len(named) and any(leg is own for own in self.legs):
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
            return lot_specs._transfer_form(lot_specs._move_legs(cover.lots, into), f" from {account}") + unbooked
        each = "the leg" if len(self.legs) == 1 else "each leg"
        text = f"{self._to_do} from {account}, name it in {each}: {_and(cover.legs)}"
        return f"{text}{self._balancing(cover.lots)}.{unbooked}"

    def _unbooked(self, *accounts: str) -> str:
        # What an account under AVERAGE booking needs before any posting can reduce it.
        leg = self.legs[0]
        told = [(name, self.books.unbooked(self.entry, leg._replace(account=name))) for name in dict.fromkeys(accounts)]
        return "".join(f" For {name}: {first}" if len(accounts) > 1 else f" {first}" for name, first in told if first)

    def _balancing(self, lots: Sequence[lot_specs.MovedLot]) -> str:
        # What the other legs need so that the entry balances once its lots are `lots`: nothing where one has no
        # amount, or where these cost what was typed.
        given = {_line(leg) for leg in self.legs}
        others = [leg for leg in self.typed.postings if _line(leg) not in given]
        blank = [leg for leg in others if not _states_units(leg)]
        root = self.books.options.get("name_income", "Income")
        gains = self._gains
        income = [leg for leg in others if _root(leg.account) == root]
        if blank and (len(blank) > 1 or not any(leg is blank[0] for leg in income)):
            return ""
        if blank and len(income) > 1:
            # It takes what the gain stated beside it leaves, which may be nothing (w1/743).
            stated = [leg for leg in others if leg is not blank[0]]
            if lot_specs._left_over([*lot_specs._reductions(lots), *stated]) != {}:
                return ""
            return f", and leave out the {blank[0].account} with no amount, since nothing is left for it"
        cost = sum((lot.units * lot.cost.number for lot in lots), Decimal(0))
        fetched = total if (total := self._fetched.total or Decimal(0)) > 0 else None
        if gains is None:
            if blank or fetched == cost:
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
        if below := self.books.below(self.entry, self.legs, named=True):
            return below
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
            return any(lot_specs._spec_matches(leg, lot.cost) for leg in self.legs)

        holders = {
            account: sorted(lots, key=lambda lot: not named(lot))
            for account, lots in sorted(holders.items(), key=lambda item: not any(map(named, item[1])))
        }
        costed = f"at a cost in {self.costed_in}" if self.costed_in else "at cost"
        hints = []
        arrives = min((entry.date for entry, leg in self._later(self.account) if leg.units.number > 0), default=None)
        if arrives is not None:
            hints.append(f"{self.account} takes {commodity} in only on {arrives}.")
        below = self.books.below(self.entry, self.legs)
        if below and not holders:
            return below
        if not holders:
            hints.append(f"No account holds {commodity} {costed} on {date}. {self._brought_in()}")
        else:
            where = "; ".join(f"{account}: {_listed(lots)}" for account, lots in holders.items())
            hints.append(f"{commodity} is held {costed} in {where}.")
            hints.append(self._from_holders(holders))
        # A short is sold for money: units swapped for others at a cost are a renamed coin or a merger.
        swapped = any(leg.price is None for leg in self.legs) and any(
            leg.cost is not None and _units(leg) > 0 for leg in self.entry.postings
        )
        # What the account buys later would not be booked beside one either.
        if bought := self._bought_in:
            hints.append(bought)
        elif (
            self.deed is _SALE
            and not swapped
            and not self._whole
            and arrives is None
            and not below
            and self._alone
            and self.books.allows(self.account, commodity)
        ):
            hints.append(self.books.short_form(self.entry, self.legs))
        return " ".join(filter(None, hints))

    @property
    def _bought_in(self) -> str:
        # How to sell what the entry buys itself, where nothing says that the units sold were bought before.
        if self.told or self.deed is not _SALE or not self._whole or len(self.legs) > 1:
            return ""
        if self.legs[0].cost.date is not None:
            return ""
        [leg], added = self.legs, _added(self.typed, self.legs[0])
        if len(added) != 1 or _units(added[0]) < -_units(leg) or added[0].cost.date is not None:
            return ""
        if not self.books.allows(self.account, self.commodity):
            return ""
        if not _states_cost(added[0]) or added[0].cost.number_per == self.books.price(leg)[1]:
            return ""  # sold for what they cost, they leave nothing to post
        cost, price = spec_text(added[0].cost), " {} {} {}".format(*self._price_text(leg))
        if added[0].cost.number_total and _units(added[0]) != -_units(leg):
            return ""
        sold = f"{format(leg.units.number, 'f')} {self.commodity}"
        return (
            f"To sell units this transaction buys in {self.account}, name their cost in the leg: "
            f"{shlex.quote(f'{self.account} {sold} {cost}{price}')}."
        )

    @cached_property
    def _taken(self) -> tuple[str, list[Any]]:
        # Which transactions ahead of the entry took the lots it names, which its account did hold, and the postings
        # that name those. Recorded once more, such a lot would be there twice (w1/788).
        def place(entry: Any) -> tuple[Any, Any]:
            return entry.date, entry.meta.get("lineno") or 0

        every = self.books.lots.get((self.account, self.commodity), ())
        before = list(takewhile(lambda item: place(item[0]) < place(self.entry), every))
        lots: dict[str, Decimal] = defaultdict(Decimal)
        takers: dict[str, None] = {}
        counted = set()  # A lot that several of its postings name was there once (w1/797).
        had = []
        for leg in filter(_states_cost, self.legs):
            held: dict[Any, Decimal] = defaultdict(Decimal)
            for entry, moved in before:
                if not _states_units(moved) or not lot_specs._spec_matches(leg, moved.cost):
                    continue
                if moved.units.number < 0 < held[moved.cost]:
                    if id(moved) not in counted:
                        lots[lot_specs._lot_spec(moved.cost)] -= moved.units.number
                    counted.add(id(moved))
                    takers[self.books.called(entry)] = None
                    had.append(leg)
                held[moved.cost] += moved.units.number
        if not had:
            return "", []
        units = _some([f"{format(number, 'f')} {self.commodity} {spec}" for spec, number in lots.items()])
        takes = "takes" if len(takers) == 1 else "take"
        return f"{self.account} had {units}, which {_some(list(takers))} {takes}.", had

    @property
    def _had_it(self) -> str:
        # What to do first where the account did have what another one holds.
        return self._taken[0] or f"If {self.account} had it by then, record first how it got there."

    def _brought_in(self) -> str:
        # What brings into the account a lot the ledger never recorded.
        taken, had = self._taken
        never = [leg for leg in self.legs if not any(leg is other for other in had)]
        if not never:
            lots = "lot it names" if len(self.legs) == 1 else "lots it names"
            return f"{taken} Leave this transaction out if it repeats that, or correct the {lots}."
        # A lot does not book into an account that is short of the commodity, nor would a later short beside it.
        shorted = any(
            leg.units.number < 0 and self.books.settled(entry) for entry, leg in self._later(self.account)
        ) or any(lot.units.number < 0 for lot in self.books.holding(self.entry, self.account, self.commodity))
        if not self._alone or shorted or any(not isinstance(leg.cost.number_per, Decimal) for leg in never):
            return f"{taken} Record what brought it into {self.account} first.".lstrip()
        equity = self.books.options.get("name_equity", "Equity")
        legs = [
            shlex.quote(
                f"{self.account} {format(-leg.units.number, 'f')} {self.commodity} "
                f"{spec_text(leg.cost if leg.cost.date else leg.cost._replace(date=self.entry.date))}"
            )
            for leg in never
        ]
        return (
            f"{taken} If {self.account} did hold {'the other' if had else 'it'}, record first what brought it "
            f"there, on {self.entry.date} or before: {', '.join(legs)} and an equity account such as "
            f"'{equity}:Opening-Balances' with no amount.{self._unbooked(self.account)}"
        ).lstrip()

    def _from_holders(self, holders: Mapping[str, list[Any]]) -> str:
        # What to write to give the units up from an account that holds them.
        into = _received(self.entry, self.commodity, self.account)
        arrivals = {account for account, _ in into}
        free = {account: self._free(account) for account in holders}
        covers = {
            account: cover
            for account, lots in free.items()
            if (
                cover := (self._dated_alike and self._covered_by(account, self._dated_alike, lots))
                or self._covered_by(account, self._asked, lots)
            )
        }
        if self._whole:
            forms = [form for account, cover in covers.items() if (form := self._there(account, cover)) is not None]
            if forms:
                return " ".join([*forms[:_FORMS], self._had_it])
            if covers:
                return self._any_lot(next(iter(covers)), into)
        givers = [account for account in covers if account not in arrivals]
        if givers:
            forms = [self._form(account, covers[account]) for account in givers[:_FORMS]]
            return " ".join([*forms, self._had_it])
        if covers and self.deed is _MOVE and self.books.allows(self.account, self.commodity):
            source, cover = next(iter(covers.items()))
            back = lot_specs._move_legs(
                cover.lots, [(self.account, sum((lot.units for lot in cover.lots), Decimal(0)))]
            )
            return lot_specs._transfer_form(back, f" the other way, out of {source}") + self._unbooked(source)
        need = -sum(leg.units.number for leg in self.legs)
        enough = [
            account
            for account, lots in free.items()
            if account not in arrivals and sum(lot.units.number for lot in lots) >= need
        ]
        for account in holders:
            if (cover := self._covered_by(account, self._asked, self._lots(account))) and account not in covers:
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
            entry.date
            for entry, leg in self._later(account)
            if leg.units.number < 0
            and leg.cost is not None
            and any(lot_specs._spec_matches(leg, cost) for cost in costs)
        ]
        if not days and self._beside(account):
            return f"{account} gives it up in this transaction already: correct the units."
        when = f"on {min(days)}" if days else "later"
        return f"{account} gives it up {when}: correct this date, or take it from there and change that transaction."

    def _any_lot(self, account: str, into: list[tuple[str, Decimal]]) -> str:
        # The form for the one account that holds enough, none of it at the lot typed.
        leg = self.legs[0]._replace(account=account)
        need = -leg.units.number
        unbooked = self._unbooked(account)
        if self._whole:
            each = "the posting that gives it up" if len(self.legs) == 1 else "each posting that gives it up"
            worth = lot_specs._left_over([leg for leg in self._asked]) or {}
            total = "".join(f", which put it at {format(-cost, 'f')} {currency}" for currency, cost in worth.items())
            return (
                f"To record it in {account}, name that account and a lot it holds in {each}, and correct the other "
                f"postings{total}, to what that lot cost.{unbooked}"
            )
        if self.deed is _MOVE:
            lots = lot_specs._lots_taken(account, self._free(account), need, self.books.booking(account))
            if sum(units for _, units in into) != need:
                into = [(name, units) for name, units in into if units <= need]
            return lot_specs._transfer_form(lot_specs._move_legs(lots, into), f" from {account}") + unbooked
        postings = [leg if _line(own) == _line(leg) else own for own in self.typed.postings]
        entry = self.typed._replace(postings=postings)
        form = self.books.sale_form(entry, leg, self._fetched.gains)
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
    lacks: str | None = None,
) -> str:
    """That a write takes the lot out from under `entry` at `where`, a sale it leaves as it is (w1/550).

    `shown` is what the write adds or changes to do it, and `lacks` what the
    account lacks then, where it still holds other lots of the commodity.
    """
    noun, does, do = deed
    title = "".join(f' "{text}"' for text in (entry.payee, entry.narration) if text)
    out_of = "in" if deed is _SPLIT else "from"
    return (
        f"This write takes the lot out from under the {noun} at {where}{title} dated {entry.date}, which {does} "
        f'"{quoted}" {out_of} {account}: with {shown}, {account} '
        f"{lacks or f'holds no {commodity} on {entry.date}, so that {noun} has no lot'} to {do}."
    )


def _lots_given(legs: Sequence[Any]) -> str:
    """The lots booked postings give up, each as a posting names it."""
    return _and(
        [f"{format(leg.units.number, 'f')} {leg.units.currency} {lot_specs._lot_spec(leg.cost)}" for leg in legs]
    )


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
            if cause.date <= entry.date and entry_places._posts_to(cause, account=account, commodity=commodity)
        ]
        titles = ["".join(f' "{text}"' for text in (cause.payee, cause.narration) if text) for cause in causes]
        shown = "; ".join(
            f"the new transaction{title} dated {cause.date}"
            for cause, title in zip(causes[:3], titles[:3], strict=True)
        )
        gone = sorted({name for cause in causes for name, _ in _received(cause, commodity, account)})
        where = entry_places._location(entry, filenames)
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


class StrandedLotRejected(refusals.CandidateRejected):
    """An update that takes the lot out from under a sale or a transfer, which books on as a new short (w1/735)."""

    def __init__(self, stranded: Sequence[Stranded]) -> None:
        records = [
            refusals._ErrorRecord(
                NO_LOT_HELD, f"{item.source}:{item.lineno}: {item.text}", item.lineno, [], item.source
            )
            for item in stranded
        ]
        super().__init__(
            "The change would leave a posting with no lot to give up; nothing was written.",
            details=refusals._collapse_repeats(records),
            locations=[(item.source, item.lineno) for item in stranded],
            records=records,
        )


def stranded_by(
    entries: Sequence[Any],
    options: Mapping[str, Any],
    moves: Mapping[_Place, tuple[str, str]],
    update: Callable[[], Update],
) -> list[Stranded]:
    """What retargeting the posting lines `moves` leaves without a lot, on the ledger as it stands.

    `moves` gives each line's account and the one it moves to. An entry that
    gave up units its account did not hold before the update is not blamed on
    it. `update` tells how one can follow its lot, and is asked only then.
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
    losing = _losing([item for item in found if item.judged], entries, entries, options, booking, moved)
    pads = padding_locations(list(entries))
    stranded: list[Stranded] = []
    following: Update | None = None
    for entry, legs, account, commodity in _grouped(losing, moved):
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
            following = following or update()
            text = _left_behind(entry, legs, account, commodity, causes, options, pads, following)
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
    update: Update,
) -> str:
    """What is said where the update moves the lot and leaves the sale, as for a `{}` sale (w1/550)."""
    deed = _deed(entry, legs, options)
    noun = deed[0]
    rewritten = list({id(cause): cause for cause, _, _ in causes}.values())
    shown = "; ".join(entry_places._described_change(cause, False, {}, pads) for cause in rewritten[:3])
    text = taken_text(entry, _lots_given(legs), account, commodity, shown, entry_places._location(entry, {}), deed)
    meta = legs[0].meta or {}
    at = Path(str(meta.get("filename"))).resolve(), meta.get("lineno", 0)
    remedy = update.remedy(at, noun, account, len(rewritten))
    return f"{text} {remedy or f'Leave this change out, or change that {noun} to match.'}"
