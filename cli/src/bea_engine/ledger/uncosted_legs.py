"""Units given up, taken in or moved beside their account's lots with no lot named, and what each was meant as."""

from __future__ import annotations

import datetime
import heapq
import itertools
import re
import shlex
from collections.abc import Callable, Container, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from decimal import Decimal, localcontext
from functools import partial
from pathlib import Path
from typing import TYPE_CHECKING, Any

from bea_engine.ledger.entry_places import _meta_location
from bea_engine.ledger.lot_moves import (
    _LOT_MIXES,
    _booked_legs,
    _books_difference,
    _bought_beside,
    _cost_currency,
    _dated_legs,
    _merged_lots,
    _new_units,
    _recosted,
    _rewritten_costs,
    _share_lots,
    _SharedLots,
    _split_form,
    _split_lots,
    _stated_cost,
)
from bea_engine.ledger.lot_specs import (
    _DUST,
    MovedLot,
    _cost_terms,
    _cut_lots,
    _exact_quotient,
    _exponent,
    _first_taken,
    _left_over,
    _leg_at_cost,
    _loaded_price,
    _lot_spec,
    _lots_taken,
    _move_legs,
    _named_lots,
    _names_no_lot,
    _open_cost,
    _positive_lots,
    _redated,
    _reductions,
    _sale_prices,
    _spec_matches,
    _taken_in_order,
    _to_cents,
    _transfer_form,
    _trimmed,
)
from bea_engine.ledger.refusals import CandidateRejected, _collapse_repeats, _ErrorRecord
from bea_engine.ledger.sale_forms import (
    SaleLots,
    _drop_price,
    _lots_to_sell,
    _paid_in,
    _purchase_form,
    _sale_hint,
)

if TYPE_CHECKING:
    from beancount.core.inventory import Inventory

#: What each account holds of a commodity, as a walk over the entries goes on.
type _Lots = dict[tuple[str, str], Inventory]

# A position no lot matches, as `query._booking_message` words it, with the inventory held.
_NO_POSITION = re.compile(
    r"No position matches (?P<requested>\S+ (?P<currency>\S+)(?: \{.*?\})?) in (?P<account>[^\s;]+); "
    r"it holds \((?P<held>[^)]*)\)"
)
# A cost and a price in different currencies, as Beancount's grammar words it.
COST_AND_PRICE_CURRENCIES = "Cost and price currencies must match: "
# Why a priced leg with no cost is refused where its account holds lots:
# a sale that names no lot (w1/437), a purchase that names no cost (w1/440).
_UNCOSTED_SALE = (
    "sells {currency} {held} at cost for a price alone, which Beancount books as a new "
    "{currency} short beside the lot: the lot stays whole and no gain is booked."
)
_UNCOSTED_PURCHASE = (
    "buys {currency} that {account} holds at cost for a price alone, which Beancount books as {currency} "
    "with no cost basis beside the lot: a sale at cost cannot reduce those units and no gain is booked on them."
)
# A leg with neither a cost nor a price that Beancount balanced by filling a
# leg written without an amount with its units (w1/457).
_FILLED_SALE = (
    "sells {currency} {held} at cost with neither a lot nor a price, and Beancount balanced it by "
    "filling {filled}, which was given no amount, with {units}: the lot stays whole and no gain is booked."
)
# The same, filled into an expense: what was used up, or spent as a fee (w1/732).
_FILLED_EXPENSE = (
    "gives up {currency} that {account} holds at cost with neither a lot nor a price, and Beancount balanced it by "
    "filling {filled}, which was given no amount, with {units}: the lot stays whole and the expense has no value in "
    "money."
)
# The same beside units that it may have been made into (w1/776).
_FILLED_PARTS = (
    "gives up {currency} that {account} holds at cost with neither a lot nor a price, and Beancount balanced it by "
    "filling {filled}, which was given no amount, with {units}: the lot stays whole."
)
_FILLED_PURCHASE = (
    "buys {currency} that {account} holds at cost with neither a cost nor a price, and Beancount balanced it by "
    "filling {filled}, which was given no amount, with {units}: the units have no cost basis beside the lot and "
    "a sale at cost cannot reduce them."
)
# A leg with neither a cost nor a price whose units the transaction's other
# legs take in, with no cost either: a transfer, or a fee paid in kind (w1/696).
_UNCOSTED_MOVE = (
    "moves {currency} that {account} holds at cost to {into} with neither a cost nor a price, which Beancount books "
    "as a new {currency} short beside the lot: the lot stays whole, and the units arrive with no cost basis and no "
    "purchase date."
)
# A leg with neither a cost nor a price that pays for units another leg prices
# or costs in its commodity: a swap quoted in the coin paid (w1/703).
_UNCOSTED_PAYMENT = (
    "gives up {currency} that {account} holds at cost for {bought} quoted in {currency}, with neither a lot nor a "
    "price of its own, which Beancount books as a new {currency} short beside the lot: the lot stays whole and no gain "
    "is booked."
)
# A leg with neither a cost nor a price that takes in units another leg is
# quoted in: a purchase quoted in the coin received (w1/706).
_UNCOSTED_RECEIPT = (
    "buys {currency} that {account} holds at cost for {given} quoted in {currency}, with neither a cost nor a price "
    "of its own, which Beancount books as {currency} with no cost basis beside the lot: a sale at cost cannot reduce "
    "those units and no gain is booked on them."
)
# A leg quoted in units another leg takes in at a cost in the leg's own
# currency, or gives up at one (w1/711), balanced by one written without an
# amount (w1/710).
_STATED_TWICE = (
    "is quoted in {currency} that {account} already {moves} at a cost in {cost}. That states the {deal} twice, and "
    "Beancount {did}."
)


# A `{}` sale under NONE booking whose cost the other legs filled, which
# booking dates the sale's day and books beside the lots (w1/473).
_EMPTY_COST_SHORT = (
    "sells {currency} that {account} holds at cost with a {{}} the other legs fill, which Beancount books as a "
    "new {currency} short dated {date} instead of reducing a held lot."
)
# A part given up of what a transaction brings in, at `{}` or a date, a label
# or a currency alone, which the other legs filled a cost for (w1/770).
_FILLED_COST_SHORT = (
    "names no cost, so Beancount takes one from the other postings and books a new {currency} short at {{{cost}}} "
    "beside the lot that this transaction brings into {account}: the lot stays whole and no gain or loss is booked "
    "on it."
)
# Goods that a customer brings back, or that are found again, where booking
# puts them in no lot that they left (w1/780).
_BACK_WITH_NO_COST = (
    "takes back {currency} {how}, which Beancount books as {currency} with no cost basis: a sale at cost cannot reduce "
    "those units."
)
_BACK_AT_WHAT_IS_LEFT = (
    "takes back {currency} and names no cost, so Beancount opens a new lot at what the other postings leave for it, "
    "{{{cost}}}."
)
# A reduction the lots it matches cannot cover, as Beancount words it.
_NOT_ENOUGH_LOTS = re.compile(r'Not enough lots to reduce "-?[\d.,]+ (?P<currency>[^\s{"]+)')
# A `{}` reduction strict booking cannot place among several lots, as Beancount words it.
_AMBIGUOUS_EMPTY_COST = re.compile(r'Ambiguous matches for "(?P<number>-[\d.,]+) (?P<currency>[^\s{"]+) \{\}"')
_UNMATCHED_EMPTY_COST = re.compile(r"No position matches (?P<number>-[\d.,]+) (?P<currency>[^\s{]+) \{\} in ")


@dataclass(frozen=True)
class UncostedLeg:
    """A new leg with no cost in an account holding its commodity at cost (w1/437, w1/440, w1/457, w1/696, w1/703).

    Or one that takes units in beside a leg quoted in them (w1/706), a leg quoted in units another takes in or gives up
    at a cost (w1/710, w1/711), or a new `{}` sale that the other legs filled the cost of: under NONE booking (w1/473),
    or of units the transaction brings in (w1/770). Or one that takes goods back into no lot that they left (w1/780).
    """

    leg: str  # as written, `Assets:Broker -5 HOOL @ 120 USD`
    tail: str  # what it does, after the leg
    hint: str  # the sale form that reduces the lot, the purchase form that records the cost, or the move's legs
    number: int  # 1-based, in the transaction's posting order
    source: Path
    lineno: int
    sale: bool  # takes units away; a purchase adds them
    priced: bool = True  # a price alone; else neither a cost nor a price, balanced by a filled leg, or `{}`
    move: bool = False  # the transaction's other legs take the units in, so neither a sale nor a purchase
    more: tuple[str, ...] = ()  # what follows the hint, each on a line of its own: two transactions to paste (w1/762)
    short: bool = False  # its account is short of the units: a cover, or more of the short (w1/792)
    gain: bool = False  # it names its lot and its price, but no posting takes the gain (w1/799)


class UncostedLegRejected(CandidateRejected):
    """New legs priced with no cost where their account holds that commodity at cost, which a write refuses.

    Beancount books a leg with a price and no cost as a position of its
    own, beside the lots. `-5 HOOL @ 120 USD` beside a `10 HOOL {100 USD}`
    lot opened a 5 HOOL short with no cost: exit 0, a passing check, `report
    capital-gains` with no sale, and the next purchase at cost refused for a
    position nothing named (w1/437). `5 HOOL @ 120 USD` added 5 HOOL with no
    cost basis, which `report holdings` left out of the basis and a `{}` sale
    of the whole position was refused "Not enough lots" for (w1/440). Each
    carries the form that books against the lot, its price kept. A leg with
    neither a cost nor a price that a leg written without an amount balanced
    does the same, and leaves that leg holding the commodity (w1/457). So
    does a `{}` sale under NONE booking whose other legs state every amount:
    booking fills its cost from them and dates it the sale's day (w1/473).
    A transfer typed without its lot leaves that short beside the lot and
    gives the other account units with no cost and no date (w1/696). A split
    whose old units find no lot is told the lot, not a sale (w1/699), as are
    a return of capital, a ticker change and a merger (w1/705). Units that
    pay for others quoted in them leave the same short, and are told the sale
    form with what they buy at its value (w1/703); units received for others
    quoted in them are told the purchase form (w1/706). Units bought at a
    cost with cash quoted in them are bought twice, and a leg written without
    an amount takes both halves: that one is told to drop the price (w1/710).
    So is one that sells them at a cost for cash quoted in them (w1/711).
    Units a transaction gives up of those it brings in itself leave the same
    short in an account that held none before (w1/769), and one at the price
    they went for where a leg names their cost with no number (w1/770).
    An account that is short of the units at a cost has the same contract with
    no cost booked beside the short, whether they close it or add to it
    (`uncosted_covers`, w1/792). A sale that names its lot and its price can
    still leave its gain in the bank account given no amount
    (`untaken_gains`, w1/799).
    """

    def __init__(self, legs: list[UncostedLeg]) -> None:
        records = [
            _ErrorRecord(
                "uncosted " + ("move" if item.move else "sale" if item.sale else "cover" if item.short else "purchase"),
                f"Proposed append (not written): {shlex.quote(item.leg)} {item.tail}",
                item.lineno,
                [item.hint, *item.more],
                item.source,
            )
            for item in legs
        ]
        sales = sum(item.sale for item in legs)
        priced = all(item.priced for item in legs)
        if all(item.gain for item in legs):
            summary = "A sale has no posting for its gain or loss"
        elif any(item.gain for item in legs):
            summary = "A sale, purchase or move does not name its lot or cost, or has no posting for its gain or loss"
        elif all(item.move for item in legs):
            summary = "A move does not name the lot it takes"
        elif any(item.move for item in legs):
            summary = "A sale, purchase or move does not name its lot or cost"
        elif all(item.short and not item.sale for item in legs):
            summary = "A purchase names a price but not the short it closes"
            summary = summary if priced else "A purchase does not name the short it closes"
        elif all(item.short for item in legs) and sales == len(legs):
            summary = "A sale adds to a short and names a price but not its cost"
            summary = summary if priced else "A sale adds to a short and does not name its cost"
        elif any(item.short for item in legs):
            summary = "A sale or purchase does not name its lot or cost"
        elif sales == len(legs):
            summary = "A sale names a price but not the lot it sells" if priced else "A sale does not name its lot"
        elif not sales:
            summary = "A purchase names a price but not its cost" if priced else "A purchase does not name its cost"
        elif priced:
            summary = "A sale names a price but not its lot, and a purchase not its cost"
        else:
            summary = "A sale does not name its lot, nor a purchase its cost"
        super().__init__(
            f"{summary}; nothing was written.",
            details=_collapse_repeats(records),
            locations=[(item.source, item.lineno) for item in legs],
            records=records,
        )
        self.legs = legs


def _filled_with(entry: Any, posting: Any) -> Any:
    """The leg Beancount filled with `posting`'s commodity, one written without an amount; None if none (w1/457)."""
    currency = posting.units.currency
    return next(
        (
            other
            for other in entry.postings
            if (other.meta or {}).get("__automatic__")
            and other.cost is None
            and other.price is None
            and getattr(other.units, "currency", None) == currency
        ),
        None,
    )


def _with_costs(typed: Any, booked: Any) -> Any:
    """A transaction as written, each cost its units come in at filled in as booked where it leaves a number open.

    `100 ACME {}` beside the cash paid costs what booking works out (w1/769).
    """
    from beancount.core.number import MISSING
    from beancount.core.position import Cost

    costs = {(leg.meta or {}).get("lineno"): leg.cost for leg in booked.postings if isinstance(leg.cost, Cost)}
    postings = []
    for leg in typed.postings:
        cost, units = costs.get(leg.meta["lineno"]), getattr(leg.units, "number", None)
        if cost is not None and leg.cost is not None and isinstance(units, Decimal) and units > 0:
            spec = leg.cost._replace(currency=cost.currency)
            if MISSING in (spec.number_per, spec.number_total):
                spec = spec._replace(number_per=cost.number, number_total=None)
            leg = leg._replace(cost=spec)
        postings.append(leg)
    return typed._replace(postings=postings)


def _with_open_purchase(typed: Any, options: Mapping[str, Any]) -> Any:
    """A transaction as written, the cost its units come in at worked out where their sale leaves one open too.

    `100 ACME {}` beside `-40 ACME {} @ 160.00 USD` is two numbers to fill,
    which booking refuses. The price is what the units given up fetch, so the
    rest was paid for what comes in (w1/770).
    """
    from beancount.core.data import Booking
    from beancount.parser import booking_full

    accounts = {leg.account for leg in typed.postings if _open_cost(leg) and leg.price is not None}
    if not any(leg.account in accounts and _unknown_cost(leg) for leg in typed.postings):
        return typed
    priced = [leg._replace(cost=None) if _open_cost(leg) and leg.price is not None else leg for leg in typed.postings]
    methods = dict.fromkeys((leg.account for leg in priced), Booking.STRICT)
    booked, errors = booking_full.book([typed._replace(postings=priced)], options, methods)  # type: ignore[no-untyped-call]
    return typed if errors else _with_costs(typed, booked[0])


def _unknown_cost(posting: Any) -> bool:
    """Whether a posting takes units in at a cost whose number is left to fill."""
    from beancount.core.number import MISSING

    number = getattr(posting.units, "number", None)
    return (
        posting.cost is not None
        and isinstance(number, Decimal)
        and number > 0
        and MISSING in (posting.cost.number_per, posting.cost.number_total)
    )


def _fills_gains(entry: Any, fill: Any, income: str) -> bool:
    """Whether `fill` is a sale's gains leg: an income account given no amount that took the cash too (w1/457)."""
    return fill.account.split(":", 1)[0] == income and any(
        (other.meta or {}).get("__automatic__") and other.units.currency != fill.units.currency
        for other in entry.postings
    )


def _uncosted_legs(
    entries: list[Any],
    own: Callable[[Any], bool],
    booking_method: Any,
    assets: str | None = None,
    *,
    filled: bool = False,
    income: str = "Income",
) -> list[tuple[Any, Any]]:
    """The legs of `own` transactions priced with no cost where their account holds that commodity at cost.

    A sale takes units away (negative, priced, with no cost) in an account
    whose booking matches lots (anything but NONE) and that holds positive
    lots of that commodity at cost before the leg's transaction, more than
    the units it holds with no cost can cover (w1/437). With `assets`, the
    assets root, a purchase counts too: units added the same way to an
    account under that root, which books them beside the lots with no cost
    basis (w1/440). A price-only leg in a commodity the account holds no lots
    of stays: a currency exchange, an uncosted holding, a deliberate short,
    a foreign-currency expense. One in a commodity that the account is short
    of at a cost is `uncosted_covers`' to judge (w1/792). The transaction's
    own lots count for units it
    takes away where the account holds none before it: a purchase, a vest or
    an exercise with a part given up at once (`own_units.leaves_short`, w1/769).

    With `filled`, the legs are those written with neither a cost nor a
    price that Beancount balanced by filling a leg written without an amount
    with their commodity (`_filled_with`): a gains leg took the shares sold
    beside the cash, or a cash leg took the shares bought (w1/457). A leg so
    filled whose account takes that commodity is left to `_uncosted_moves`:
    one holding some before the transaction, or whose open lists it, is the
    other side of an in-kind transfer. One whose open lists only others is
    left to the load, which refuses it. A gains leg (`_fills_gains`, under
    the root `income`) stays a sale's whatever its account holds.
    """
    from beancount.core.data import Booking, Open, Transaction
    from beancount.core.inventory import Inventory
    from beancount.core.position import Cost

    from bea_engine.ledger.own_units import leaves_short

    def leg(entry: Any, posting: Any) -> Any:
        # `posting` when it is one of the legs, or with `filled` the leg
        # Beancount filled with its commodity; None when it is not one.
        number = getattr(posting.units, "number", None)
        if (
            posting.cost is not None
            or (posting.price is not None if filled else posting.price is None)
            or not isinstance(number, Decimal)
            or (posting.meta or {}).get("__automatic__")
            or not (number < 0 or (assets is not None and number > 0 and posting.account.split(":", 1)[0] == assets))
        ):
            return None
        return _filled_with(entry, posting) if filled else posting

    transactions: list[Any] = [entry for entry in entries if isinstance(entry, Transaction)]
    watched: set[tuple[str, str]] = set()
    for entry in transactions:
        if own(entry):
            for posting in entry.postings:
                if (other := leg(entry, posting)) is not None:
                    watched |= {(posting.account, posting.units.currency), (other.account, posting.units.currency)}
    if not watched:
        return []
    bookings: dict[str, Any] = {}
    currencies: dict[str, Any] = {}
    lots: dict[tuple[str, str], Inventory] = {}
    uncosted: dict[tuple[str, str], Decimal] = {}
    found: list[tuple[Any, Any]] = []
    for entry in entries:
        if isinstance(entry, Open):
            bookings[entry.account] = entry.booking
            currencies[entry.account] = entry.currencies
        if not isinstance(entry, Transaction):
            continue
        postings: list[Any] = entry.postings
        if own(entry):
            for posting in postings:
                other = leg(entry, posting)
                if other is None or (bookings.get(posting.account) or booking_method) is Booking.NONE:
                    continue
                key = (posting.account, posting.units.currency)
                if filled:
                    listed = currencies.get(other.account)
                    taken = (
                        listed
                        or any(lot.units.number for lot in lots.get((other.account, key[1]), ()))
                        or uncosted.get((other.account, key[1]))
                    )
                    if (listed and key[1] not in listed) or (taken and not _fills_gains(entry, other, income)):
                        continue
                held = [lot.units.number for lot in lots.get(key, ())]
                bought = posting.units.number > 0
                loose = uncosted.get(key, Decimal(0))
                if any(number > 0 for number in held):
                    if bought or loose + posting.units.number < 0:
                        found.append((entry, posting))
                elif not (bought or held) and leaves_short(postings, *key, loose):
                    found.append((entry, posting))
        for posting in postings:
            key = (posting.account, getattr(posting.units, "currency", ""))
            if key not in watched or not isinstance(getattr(posting.units, "number", None), Decimal):
                continue
            if isinstance(posting.cost, Cost):
                lots.setdefault(key, Inventory()).add_amount(posting.units, posting.cost)
            elif posting.cost is None:
                uncosted[key] = uncosted.get(key, Decimal(0)) + posting.units.number
    return found


@dataclass(frozen=True)
class _UncostedMove:
    """A new transaction that moves units held at cost without their lot, and the postings that keep it (w1/696).

    Or one that pays with them for units quoted in them (w1/703), or takes
    more of them in for units quoted in them (w1/706), at a cost as well
    (w1/710), as one that sells them may (w1/711).
    """

    entry: Any  # as loaded; as written, when the load found no lot for it
    posting: Any  # the first leg that takes such units away, or in with no cost
    into: tuple[str, ...]  # the accounts that take that leg's commodity in
    postings: tuple[Any, ...]  # the transaction's, with the move written lot by lot
    hint: str
    why: str = ""  # what is wrong, after the leg's name, where `into` does not say it: no lot found (w1/697, w1/710)
    # Each commodity it pays with, and the commodities bought that are priced or costed in it (w1/703).
    bought: Mapping[str, tuple[str, ...]] = field(default_factory=dict)
    # What is quoted in the units it takes in, for a purchase (w1/706), which may have a move beside it (w1/709).
    given: tuple[str, ...] = ()
    sale: bool = False  # what is stated twice gives the units up (w1/711)
    booked: bool = False  # it loads, though not with the lot that it says, and was written so before w1/798


# Where units go to no asset account: a donation, a fee, a purchase paid in kind (w1/696).
_GIVEN_AT_COST = (
    "That carries the units at what they cost and books no gain; for units sold or spent at their value, "
    "price the posting that gives them up and add a gains leg."
)


def _fills(entry: Any) -> list[Any]:
    """The legs Beancount filled in for the one written without an amount, one for each currency left over."""
    return [
        leg
        for leg in entry.postings
        if leg.cost is None and leg.price is None and (leg.meta or {}).get("__automatic__")
    ]


def _cost_not_income(account: str, expenses: str) -> str:
    """The note that `account`, an income one left to balance a purchase, takes a cost and no gain (w1/710)."""
    return (
        f"A purchase books no gain, and what {account} takes here is a cost: for a fee, name an expense account such "
        f"as '{expenses}:Fees' instead."
    )


def _sold_and_moved(lot: Sequence[Any], sent: Decimal) -> tuple[list[tuple[Any, MovedLot]], list[MovedLot], list[Any]]:
    """What postings at a cost sell, each with the units it sells, and what they move to other accounts (w1/711).

    `lot` are an entry's booked postings in one commodity. A posting with no
    price moves the units another one takes in at the same cost; what is left
    of it, where that is not all of it, comes back as a posting of its own.
    The last `sent` units of the others move as well, and come back as lots.
    """
    arriving: dict[Any, Decimal] = {}
    for leg in lot:
        if leg.units.number > 0:
            arriving[leg.cost] = arriving.get(leg.cost, Decimal(0)) + leg.units.number
    whole: set[int] = set()  # the postings that move all they give up
    for leg in lot:
        if leg.price is None and arriving.get(leg.cost) == -leg.units.number:
            whole.add(id(leg))
            del arriving[leg.cost]
    legs: list[tuple[Any, MovedLot]] = []
    apart: list[Any] = []
    for leg in lot:
        out = -leg.units.number
        if out <= 0 or id(leg) in whole:
            continue
        moved = min(out, arriving.get(leg.cost, Decimal(0))) if leg.price is None else Decimal(0)
        if moved:
            arriving[leg.cost] -= moved
        if moved < out:
            legs.append((leg, MovedLot(leg.account, out - moved, leg.units.currency, leg.cost)))
            if moved:
                apart.append(leg._replace(units=leg.units._replace(number=-moved)))
    left = sum((part.units for _, part in legs), Decimal(0)) - sent
    _, away = _cut_lots([part for _, part in legs], left)
    sold = []
    for leg, part in legs:
        count = min(part.units, left)
        left -= count
        if count:
            sold.append((leg, replace(part, units=count)))
    return sold, away, apart


def _unmatched(plain: Sequence[Any], quoted: Sequence[Any]) -> tuple[list[Any], list[Any]]:
    """Both lists without the pairs that balance by themselves (w1/711).

    `plain` are postings in a commodity with no cost or price, and `quoted`
    postings quoted in it: one of the first and one more of either, which
    give up and take in the same units.
    """
    from beancount.core.convert import get_weight

    left, paying = list(plain), list(quoted)
    for leg in plain:
        beside = (*paying, *left) if any(leg is one for one in left) else ()
        other = next((one for one in beside if round(get_weight(one).number + leg.units.number, 12) == 0), None)  # type: ignore[no-untyped-call]
        if other is not None:
            left = [one for one in left if one is not leg and one is not other]
            paying = [one for one in paying if one is not other]
    return left, paying


def _requoted_leg(leg: Any, currency: str, *, priced: bool, day: datetime.date, count: str | None = None) -> str:
    """A leg quoted in another commodity, as a form writes it in `currency`: priced where `priced` says so, else costed.

    One already in `currency` needs neither. A cost keeps its label, and a
    date other than `day`, the entry's own.
    """
    worth = f" @ PRICE {currency}" if priced else f" {{COST {currency}}}"
    if leg.units.currency == currency:
        worth = ""
    elif leg.cost is not None:
        spec = _lot_spec(leg.cost._replace(date=None) if leg.cost.date == day else leg.cost)
        worth = " " + spec.replace(f"{format(leg.cost.number, 'f')} {leg.cost.currency}", f"COST {currency}", 1)
    return f"{leg.account} {count or format(leg.units.number, 'f')} {leg.units.currency}{worth}"


def _payment_form(
    entry: Any,
    paid: Sequence[MovedLot],
    bought: Sequence[tuple[Any, bool]],
    spent: Sequence[tuple[str, Decimal]],
    moved: Sequence[Any],
    *,
    due: Decimal | None,
    income: str,
    gains: str | None,
) -> str:
    """The sale form for lots that pay for units quoted in them, `2 ETH @ 0.05 BTC` beside `-0.1 BTC` (w1/703).

    `paid` are the lots given up, and the units given up with no cost. A lot
    is reduced only at a price in its cost currency, so all the entry does is
    written in it: each leg of `bought` costed in it, or priced where its flag
    says so, and each account and count of `spent`, a fee in the same units,
    at its value. `moved` are postings that carry lots to another account.
    `due` is what `bought` cost in units paid, when known: where the entry
    buys that currency itself (`1100.00 USD @@ 1000.00 EUR`), it says the
    price. Anything else gets a placeholder.
    """
    from beancount.core.amount import Amount

    costed_in = list(dict.fromkeys(lot.cost.currency for lot in paid if lot.cost is not None))
    price, each = "@ PRICE", None
    if due and len(costed_in) == len(bought) == 1 and bought[0][0].units.currency == costed_in[0]:
        total = bought[0][0].units.number
        each = _exact_quotient(total, due)
        if each is not None:
            price = f"@ {format(each, 'f')}"
        elif len(paid) == 1 and not spent:
            price = f"@@ {format(total, 'f')}"
    beside = [
        f"{lot.account} -{format(lot.units, 'f')} {lot.currency} {price} {costed_in[0]}"
        for lot in paid
        if lot.cost is None
    ]
    beside += [_leg_at_cost(leg) for leg in moved]
    for currency in costed_in:
        for leg, priced in bought:
            count = None if len(costed_in) == 1 else "UNITS"
            beside.append(_requoted_leg(leg, currency, priced=priced, day=entry.date, count=count))
        for account, number in spent:
            beside.append(f"{account} {'VALUE' if each is None else format(number * each, 'f')} {currency}")
    sales = [
        entry.postings[0]._replace(account=lot.account, units=Amount(-lot.units, lot.currency), cost=lot.cost)
        for lot in paid
        if lot.cost is not None
    ]
    form = _sale_hint(
        entry,
        sales,
        lambda sale, _: SaleLots([(-sale.units.number, _lot_spec(sale.cost))]),
        income=income,
        gains=gains,
        prices=[f"{price} {sale.cost.currency}" for sale in sales],
        beside=beside,
    )
    if price == "@ PRICE":
        form += (
            f" Give what is paid and what it buys the same total value in {' and in '.join(costed_in)}: Beancount "
            "reduces a lot only at a price in its cost currency."
        )
    if len(costed_in) > 1:
        form += f" Split the units bought between {' and '.join(costed_in)}, which those lots are costed in."
    return form


def _receipt_form(
    into: Sequence[tuple[Any, bool]],
    quoted: Sequence[tuple[Any, bool]],
    currency: str,
    total: Decimal | None,
    *,
    day: datetime.date,
    shared: Sequence[tuple[Any, bool]] = (),
    unstated: str | None = None,
    what: str = "a purchase",
) -> tuple[str, list[Any]]:
    """The purchase form for units received for others quoted in them, and its postings in those units (w1/706).

    `0.1 BTC` beside `-6000.00 USD @@ 0.1 BTC`: `into` are the postings that
    take the units in, one for each account, and `quoted` the legs quoted in
    them, each with whether it is priced and not costed. `shared` are the
    entry's other postings in those units, each with whether it keeps them at
    a price or is written as money, as a fee taken out of the coin bought is
    (w1/709); the account `unstated` keeps its posting with no amount, which
    then takes that money too (w1/710). All are written in `currency`, which the lots held are costed
    in. `total` is what was paid in it: the cost per unit where it divides
    exactly and puts the fee in cents, and otherwise a total for each posting,
    the last with what rounding leaves, and all in cents, since whole dollars
    have no tolerance to cover the unit cost's 28th digit. A fee worth less
    than a cent keeps two digits. Where the entry does not say what was paid,
    `total` is None: the form has placeholders, and the postings to cost are
    left out of those returned. `what` is what the cost is recorded for.
    """
    from beancount.core.convert import get_weight
    from beancount.core.position import Cost

    legs = [*shared, *into]
    units = sum((leg.units.number for leg, _ in legs), Decimal(0))
    worths: list[Decimal | None] = [None] * len(legs)
    whole = False
    if total is not None:
        cents = Decimal(1).scaleb(min(_exponent(total), -2))
        values = [total * leg.units.number / units for leg, _ in legs]
        shares = [
            _to_cents(value.quantize(cents if abs(value) >= cents else Decimal(1).scaleb(value.adjusted() - 1)))
            for value in values[: len(shared)]
        ]
        each = _exact_quotient(total, units)
        if each is None or any(
            share != value for share, value, (_, priced) in zip(shares, values, shared, strict=False) if not priced
        ):
            whole = True
            shares = [*shares, *(value.quantize(cents) for value in values[len(shared) :])][:-1]
            worths = [*shares, total.quantize(cents) - sum(shares, Decimal(0))]
            quoted = [
                (leg._replace(units=leg.units._replace(number=leg.units.number.quantize(cents))), priced)
                for leg, priced in quoted
            ]
        else:  # To the cents paid, at least: `60000.00`, not `60000.0`.
            each = each.quantize(Decimal(1).scaleb(min(_exponent(each), _exponent(total))))
            worths = [each if priced else share for share, (_, priced) in zip(shares, shared, strict=True)]
            worths += [each] * len(into)
    written: list[str] = []
    received: list[Any] = []
    for at, ((leg, priced), number) in enumerate(zip(legs, worths, strict=True)):
        name = "PRICE" if priced else "VALUE" if at < len(shared) else "COST"
        worth = f"{name if number is None else format(abs(number), 'f')} {currency}"
        if priced:
            written.append(f"{_leg_at_cost(leg)} {'@@' if whole else '@'} {worth}")
            received.append(leg)
        elif at < len(shared):
            stated = leg.account != unstated
            written.append(f"{leg.account} {'-' if leg.units.number < 0 else ''}{worth}" if stated else "")
        else:
            written.append(f"{_leg_at_cost(leg)} {f'{{{{{worth}}}}}' if whole else f'{{{worth}}}'}")
            if number is not None:
                cost = Cost(number / leg.units.number if whole else number, currency, day, None)
                received.append(leg._replace(cost=cost))
    coin = get_weight(quoted[0][0]).currency  # type: ignore[no-untyped-call]
    beside = [leg for leg in written[: len(shared)] if leg]
    others = f"the other postings in {coin}, and what is quoted in it," if beside else f"what is quoted in {coin}"
    beside += [_requoted_leg(leg, currency, priced=priced, day=day) for leg, priced in quoted]
    form = f"{_purchase_form(written[len(shared) :], total=whole, what=what)} " if into else ""
    form += f"Write {others} in {currency} instead: {' and '.join(map(shlex.quote, beside))}."
    if total is None:
        form += (
            f" Give what is paid and what it buys the same total value in {currency}, which the lots held are "
            "costed in."
        )
    return form, received


def _keep_others(unstated: str | None) -> str:
    """The note to keep a transfer's other postings, `unstated` being the account given no amount."""
    return f"Keep the other postings{f', {unstated} with no amount among them' if unstated else ''}."


def _written_moves(entry: Any, expenses: str) -> tuple[dict[str, tuple[list[Any], list[Any]]], Any]:
    """The commodities `entry`, as written, moves whole from some accounts to others, and its leg with no amount.

    Each comes with the postings that give it up and those that take it in,
    none with a price. The leg given no amount takes the units the others
    leave when it is an expense account and nothing else is in the entry: the
    transfer's fee. It is None then, and where there is none. An expense that
    takes them all is no transfer, but goods or a payment (w1/732).
    """
    from beancount.core.amount import Amount
    from beancount.core.number import MISSING

    stated = [leg for leg in entry.postings if isinstance(getattr(leg.units, "number", None), Decimal)]
    spare = [leg for leg in entry.postings if leg.units is MISSING]
    if len(stated) + len(spare) != len(entry.postings) or len(spare) > 1:
        return {}, None  # Units left for booking to work out: no telling what moves.
    unstated = next(iter(spare), None)
    groups: dict[str, list[Any]] = {}
    for leg in stated:
        if leg.price is None and isinstance(leg.units.currency, str):
            groups.setdefault(leg.units.currency, []).append(leg)
    moved: dict[str, tuple[list[Any], list[Any]]] = {}
    for currency, group in groups.items():
        gives = [leg for leg in group if leg.units.number < 0]
        takes = [leg for leg in group if leg.units.number > 0]
        rest = -sum((leg.units.number for leg in group), Decimal(0))
        if (
            rest > 0
            and takes
            and unstated is not None
            and group == stated
            and unstated.account.split(":", 1)[0] == expenses
        ):
            takes.append(unstated._replace(units=Amount(rest, currency)))
            unstated, rest = None, Decimal(0)
        if rest or not gives or all(leg.cost is None for leg in group):
            continue
        if {leg.account for leg in gives} & {leg.account for leg in takes}:
            continue  # A split, or one lot's cost restated.
        moved[currency] = gives, takes
    return moved, unstated


def _written_splits(entry: Any) -> list[tuple[list[Any], list[Any]]]:
    """What `entry`, as written, gives up of a commodity and takes back at cost in the same account, with no price.

    One pair of postings given up and taken in for each account, as a split
    of the units held there reads (w1/699). A commodity that also moves to
    another account, or that a posting prices, is no split.
    """
    from beancount.core.number import MISSING

    groups: dict[str, list[Any]] = {}
    for leg in entry.postings:
        if leg.units is MISSING:
            continue
        if not isinstance(leg.units.number, Decimal) or not isinstance(leg.units.currency, str):
            return []  # Units left for booking to work out: no telling what splits.
        groups.setdefault(leg.units.currency, []).append(leg)
    splits = []
    for group in groups.values():
        gives = [leg for leg in group if leg.units.number < 0]
        takes = [leg for leg in group if leg.units.number > 0]
        accounts = dict.fromkeys(leg.account for leg in gives)
        if (
            {leg.account for leg in takes} == set(accounts)
            and all(leg.price is None and not (leg.cost and leg.cost.merge) for leg in group)
            and all(leg.cost is not None for leg in takes)
        ):
            splits += [
                ([leg for leg in gives if leg.account == account], [leg for leg in takes if leg.account == account])
                for account in accounts
            ]
    return splits


def _written_sale(entry: Any) -> tuple[list[Any], list[str]] | None:
    """What `entry`, as written, sells at `{}` with no price for proceeds quoted in it, and the proceeds' currencies.

    Beancount reads the `{}` of `-0.1 BTC {}` beside `7000.00 USD @@ 0.1 BTC`
    as a cost in BTC, and finds no such lot (w1/711). None for any other
    entry, and for one that gives every posting an amount.
    """
    from beancount.core.number import MISSING

    stated = [leg for leg in entry.postings if leg.units is not MISSING]
    if len(stated) != len(entry.postings) - 1 or not all(isinstance(leg.units.number, Decimal) for leg in stated):
        return None
    sales = [
        leg
        for leg in stated
        if leg.units.number < 0 and leg.cost is not None and leg.price is None and _names_no_lot(leg.cost)
    ]
    sold = {leg.units.currency for leg in sales}
    paid_in = [
        leg.units.currency
        for leg in stated
        if leg.units.number > 0 and leg.cost is None and leg.price is not None and leg.price.currency in sold
    ]
    return (sales, list(dict.fromkeys(paid_in))) if len(sold) == 1 and paid_in else None


def _lot_not_found(
    entry: Any,
    gives: list[Any],
    takes: list[Any],
    shared: _SharedLots,
    held: dict[str, Any],
    methods: dict[str, Any],
    booked: Mapping[Any, Any],
    says: str = "",
) -> tuple[Any, str] | None:
    """The posting of a move, as written, that Beancount finds no lot for, and why; None when it finds them all.

    `held` is what each account giving units up holds, `methods` how it is
    booked, and `booked` the cost the load gave each posting, by line. `says`
    is what the entry does with the units when it is no transfer or split.
    """
    from beancount.core.data import Booking
    from beancount.core.position import Cost
    from beancount.parser import booking_full

    into = " and ".join(dict.fromkeys(leg.account for leg in takes))
    split = bool(says) or into == gives[0].account

    def moves(leg: Any, how: str) -> tuple[Any, str]:
        if says:
            return leg, f"{says},{how}"
        if split:
            return leg, f"gives up {leg.units.currency} that {into} takes back at cost, as a split does,{how}"
        return leg, f"moves {leg.units.currency} that {leg.account} holds at cost to {into}{how}"

    if (bare := next((leg for leg in gives if leg.cost is None), None)) is not None:
        return moves(bare, " with no cost, so Beancount reduces no lot for it.")
    if (bare := next((leg for leg in takes if leg.cost is None), None)) is not None:
        lost = "has no cost, so the lot's cost and purchase date would not move with the units."
        return moves(gives[0], f", but the posting to {bare.account} {lost}")
    empty = next((leg for leg in gives if _names_no_lot(leg.cost)), None)
    if empty is None:
        return None
    for leg in gives:
        if _names_no_lot(leg.cost) and methods[leg.account] is Booking.NONE:
            cost = booked.get(leg.meta["lineno"])
            if any(lot.cost == cost and lot.units.number >= -leg.units.number for lot in held[leg.account]):
                return None  # Filled with the cost and date of a lot bought that day, which it reduces (w1/473).
            return moves(leg, " with a {}, which NONE booking never fills from a held lot.")
    method = methods[empty.account]
    reduced, errors = booking_full.book_reductions(entry, gives, held, methods)  # type: ignore[no-untyped-call]
    if errors:
        count = sum(lot.units.number > 0 for lot in held[empty.account])
        return moves(
            empty,
            f" with a {{}}, which {method.name} booking matches only to "
            f"{_empty_cost_matches(method, 'the old units' if split else 'the units moved')}, and "
            f"{empty.account} holds {count} "
            f"{empty.units.currency} lots.",
        )
    filled = _merged_lots([leg for leg in reduced if isinstance(leg.cost, Cost)])
    if not shared.strayed and {(lot.account, lot.cost, lot.units) for lot in filled} == {
        (lot.account, lot.cost, lot.units) for lot in shared.given
    }:
        return None
    found = " and ".join(
        f"{format(lot.units, 'f')} {lot.currency} {lot.spec}" for lot in filled if lot.account == empty.account
    )
    named = " and ".join(dict.fromkeys(leg.account for leg in takes if not _names_no_lot(leg.cost))) or into
    named = "the other postings fit" if says else "the new units name" if split else f"{named} names"
    return moves(empty, f" with a {{}}, which {method.name} booking fills from {found}, not from the lot {named}.")


def _empty_cost_matches(booking: Any, units: str = "the units sold") -> str:
    """What a `{}` reduction matches where an account booked STRICT or STRICT_WITH_SIZE holds several lots (w1/441)."""
    from beancount.core.data import Booking

    if booking is Booking.STRICT_WITH_SIZE:
        return f"an account's one lot, its whole holding, or a lot of exactly {units}"
    return "an account's one lot or its whole holding"


def _unfound_move(
    entry: Any,
    booked: Mapping[Any, Any],
    held: Callable[[str, str], Any],
    remains: Callable[[str, str], Any],
    short: Callable[[str, str], bool],
    booking: Callable[[str], Any],
    *,
    assets: str,
    income: str,
    expenses: str,
) -> _UncostedMove | None:
    """The transfer that `entry`, as written, was meant as, when the load found no lot for it (w1/697).

    `-4 VTI {}` beside `4 VTI {100.00 USD, 2025-01-10}` is a transfer: the
    units one account gives up are the units others take in, no posting prices
    them, and no money comes in for them. Beancount's own words for one it
    cannot book, and the sale form, both led to a sale that never happened. The
    lot a posting names is the one moved; units no posting names a lot for
    leave in the order of the account's booking. What the accounts have `held`
    says why no lot was found, and the postings name what `remains` where
    the rows before the entry take some (w1/775). None when the entry is no
    such move, when the lots held do not cover it, or when it failed for
    another reason, which keeps the load's words.
    """
    from beancount.core.amount import Amount
    from beancount.core.data import Booking

    moves, unstated = _written_moves(entry, expenses)
    legs: list[Any] = []
    notes: list[str] = []
    moved: dict[str, tuple[Any, str]] = {}  # each commodity moved, with the posting to blame and why
    taking: list[str] = []
    beside: dict[str, _SharedLots] = {}  # what moves whose lots the load would find take
    costed_in: set[str] = set()
    for currency, (gives, takes) in moves.items():
        holding = {leg.account: held(leg.account, currency) for leg in gives}
        methods = {account: booking(account) for account in holding}
        if any(short(leg.account, currency) for leg in takes) or Booking.AVERAGE in methods.values():
            continue
        lots = [
            lot
            for account in holding
            for lot in _lots_taken(account, remains(account, currency), Decimal("Infinity"), methods[account])
        ]
        shared = _share_lots(gives, takes, lots)
        found = shared and _lot_not_found(entry, gives, takes, shared, holding, methods, booked)
        costed_in |= {lot.cost.currency for lot in shared.given} if shared else set()
        if shared and not found:
            beside[currency] = shared
        if not shared or not found:
            continue
        moved[currency] = found
        taking += [leg.account for leg in takes]
        legs += _move_legs(shared.given, shared.into)
        for account in holding:
            whole = [lot.units for lot in lots if lot.account == account]
            sent = sum((lot.units for lot in shared.given if lot.account == account), Decimal(0))
            if account in shared.ordered and sent < sum(whole):
                notes.append(_taken_in_order(account, len(whole), currency, methods[account]))
    if not moved:
        return None
    for currency, shared in beside.items():
        # Beside lots costed in another currency, a cost that names none is given whole too (w1/698).
        gives, takes = moves[currency]
        if len(costed_in) > 1 and any(not isinstance(leg.cost.currency, str) for leg in (*gives, *takes)):
            moved[currency] = gives[0], ""
            taking += [leg.account for leg in takes]
            legs += _move_legs(shared.given, shared.into)

    def root(leg: Any) -> str:
        return str(leg.account.split(":", 1)[0])

    kept = [
        leg
        for leg in entry.postings
        if isinstance(getattr(leg.units, "number", None), Decimal)
        and (leg.units.currency not in moved or leg.price is not None)
    ]
    left = _left_over(kept)
    if left and (unstated is None or root(unstated) == income):
        if any(root(leg) == assets and leg.units.number > 0 for leg in kept):
            return None  # Money comes in that only a gain explains: a sale.
    given_away = not any(account.split(":", 1)[0] == assets for account in taking)
    money = [leg for leg in kept if leg.cost is None]
    if unstated is not None:
        money += [unstated._replace(units=Amount(-number, currency)) for currency, number in (left or {}).items()]
    if any(root(leg) == assets and leg.units.number > 0 for leg in money) and any(
        leg.units.number < 0 and (leg.account in taking or (given_away and root(leg) != assets)) for leg in money
    ):
        return None  # Whoever takes the units pays for them, as trading accounts do: a sale.
    if given_away:
        notes.append(_GIVEN_AT_COST)
    spare = unstated is not None and left == {}
    if kept:
        notes.append(_keep_others(None if unstated is None or spare else unstated.account))
    if spare:
        notes.append(f"Leave out {unstated.account}: the postings balance without it.")
    posting, why = next(iter(moved.values()))
    into = tuple(dict.fromkeys(leg.account for leg in moves[posting.units.currency][1]))
    return _UncostedMove(entry, posting, into, (*legs, *kept), " ".join([_transfer_form(legs), *notes]), why)


def _unfound_split(
    entry: Any,
    booked: Mapping[Any, Any],
    held: Callable[[str, str], Any],
    remains: Callable[[str, str], Any],
    short: Callable[[str, str], bool],
    booking: Callable[[str], Any],
    *,
    income: str,
    expenses: str,
    operating: str | None,
) -> _UncostedMove | None:
    """The split that `entry`, as written, was meant as, when the load found no lot for its old units (w1/699).

    `-10 VTI {}` beside `20 VTI {50.00 USD, 2025-01-10}` in the same account,
    which holds two lots, was told the sale form, and following it booked a
    gain nobody made. A split has no price, brings no money in and books no
    income: beside it stands at most a fee and what pays it. So an entry with
    a gains leg, cash that comes in, or a posting with no amount and nothing
    to take is a sale beside a purchase, and gets None, as does one whose new
    units cost other than the lots do. Every split in the entry is written out.

    `operating` is given for an entry that loaded, under NONE booking. There a
    `{}` is refused, as a sale's is, only when its lots are costed in the
    currency a sale's proceeds would come in; any other is written as before.
    """
    from beancount.core.amount import Amount
    from beancount.core.data import Booking
    from beancount.core.number import MISSING

    legs: list[str] = []
    notes: list[str] = []
    count = 0
    blamed: tuple[Any, str] | None = None
    splits = _written_splits(entry)
    for gives, takes in splits:
        account, currency = gives[0].account, gives[0].units.currency
        holding, method = held(account, currency), booking(account)
        if short(account, currency) or method is Booking.AVERAGE:
            return None
        lots = _lots_taken(account, remains(account, currency), Decimal("Infinity"), method)
        found = _split_lots(gives, takes, lots)
        if found is None:
            return None
        shared, written, said = found
        if operating and _paid_in(entry, gives[:1], income, operating) != shared.given[0].cost.currency:
            return None
        blamed = blamed or _lot_not_found(entry, gives, takes, shared, {account: holding}, {account: method}, booked)
        legs += written
        notes += said
        count += len(shared.given)
        if shared.ordered and sum(lot.units for lot in shared.given) < sum(lot.units for lot in lots):
            notes.append(_taken_in_order(account, len(lots), currency, method, "split"))
    if blamed is None:
        return None
    own = {id(leg) for sides in splits for side in sides for leg in side}
    others = [leg for leg in entry.postings if id(leg) not in own]
    spare = [leg for leg in others if leg.units is MISSING]
    kept = [leg for leg in others if leg.units is not MISSING]
    left = _left_over(kept)
    if left is None or len(spare) > 1 or bool(left) != bool(spare):
        return None
    money = [leg for leg in kept if leg.cost is None]
    money += [leg._replace(units=Amount(-number, currency)) for leg in spare for currency, number in left.items()]
    for leg in money:
        root = leg.account.split(":", 1)[0]
        if root == income or (leg.units.number > 0 and root != expenses):
            return None
    if others:
        notes.append(_keep_others(spare[0].account if spare else None))
    posting, why = blamed
    hint = " ".join([_split_form(legs, count), *notes])
    return _UncostedMove(entry, posting, (posting.account,), (*_booked_legs(legs), *kept), hint, why)


@dataclass(frozen=True)
class _CarriedCost:
    """A transaction, as written, read as a corporate action: its new units keep the cost of the lots given up."""

    gives: list[Any]  # the postings that give units up
    says: str  # what they do, as a refusal words it
    shared: _SharedLots  # the lots
    postings: tuple[Any, ...]  # the transaction's, with the lots named
    hint: str
    certain: bool  # else it reads as a sale as well, and `hint` goes after the sale form
    price: str = ""  # what that sale would be priced at, where the new units' cost says it
    dated: bool = False  # only the date of the new units says that these are the lots (w1/798)


@dataclass(frozen=True)
class _Exchange:
    """A transaction, as written, that gives up units naming no lot and prices none (w1/705)."""

    entry: Any
    commodity: str
    gives: list[Any]  # the postings that give it up
    kept: list[Any]  # the others that state an amount
    blank: Any  # the one that does not, or None
    lots: list[MovedLot]  # held by the accounts that give it up, in the order their booking takes them
    booking: Any  # the first such account's
    income: str
    expenses: str
    earns: bool  # whether a posting is to an income account

    @classmethod
    def of(
        cls,
        entry: Any,
        held: Callable[[str, str], Any],
        short: Callable[[str, str], bool],
        booking: Callable[[str], Any],
        income: str,
        expenses: str,
    ) -> _Exchange | None:
        """`entry` read so, given what each account holds; None when it is no such transaction."""
        from beancount.core.data import Booking
        from beancount.core.number import MISSING

        stated = [leg for leg in entry.postings if leg.units is not MISSING]
        blank = [leg for leg in entry.postings if leg.units is MISSING]
        if (
            len(blank) > 1
            or any(leg.price is not None or (leg.cost is not None and leg.cost.merge) for leg in stated)
            or not all(isinstance(leg.units.number, Decimal) and isinstance(leg.units.currency, str) for leg in stated)
        ):
            return None
        out = [leg for leg in stated if leg.units.number < 0]
        unnamed = {leg.units.currency: leg for leg in out if _names_no_lot(leg.cost)}
        unnamed = {
            currency: leg for currency, leg in unnamed.items() if not held(leg.account, leg.units.currency).is_empty()
        }
        if len(unnamed) != 1:
            return None
        commodity = next(iter(unnamed))
        gives = [leg for leg in out if leg.units.currency == commodity]
        accounts = list(dict.fromkeys(leg.account for leg in gives))
        if any(
            short(leg.account, commodity) or booking(leg.account) is Booking.AVERAGE
            for leg in stated
            if leg.units.currency == commodity
        ):
            return None
        lots = [
            lot
            for account in accounts
            for lot in _lots_taken(account, held(account, commodity), Decimal("Infinity"), booking(account))
        ]
        costed_in = {lot.cost.currency for lot in lots}
        kept = []
        for leg in stated:
            if leg.units.number < 0 and leg.units.currency == commodity:
                continue
            stated_cost = leg.cost is not None and _stated_cost(leg) is not None
            if stated_cost and _cost_currency(leg) is None and len(costed_in) == 1:
                leg = leg._replace(cost=leg.cost._replace(currency=next(iter(costed_in))))
            kept.append(leg)
        earns = any(leg.account.split(":", 1)[0] == income for leg in entry.postings)
        own = booking(accounts[0])
        return cls(entry, commodity, gives, kept, next(iter(blank), None), lots, own, income, expenses, earns)

    @property
    def units(self) -> Decimal:
        """How many units are given up."""
        return -sum((leg.units.number for leg in self.gives), Decimal(0))

    def settles(self, given: Iterable[MovedLot]) -> bool:
        """Whether the entry balances with these lots at their cost, or leaves a posting with no amount one to take."""
        owed = _left_over([*self.kept, *_reductions(given)])
        if owed is None or self.blank is not None:
            return owed is not None and len(owed) <= 1
        # Beancount's tolerance: half the last digit of an amount with no cost.
        places = [leg.units for leg in self.kept if leg.cost is None and _exponent(leg.units.number) < 0]
        slack = {units.currency: Decimal(1).scaleb(_exponent(units.number)) / 2 for units in places}
        return all(abs(number) <= slack.get(currency, 0) for currency, number in owed.items())

    def realizes(self, given: list[MovedLot], units: list[Any], bought: Sequence[Any] = ()) -> bool:
        """Whether an expense takes the difference between what the lots `given` cost and their new `units` do."""
        others = self.entry._replace(postings=[*self.kept, *([] if self.blank is None else [self.blank])])
        booked = [*_reductions(given), *(leg for leg in self.kept if leg.cost is not None)]
        return _books_difference(others, booked, units, given, list(bought), self.income, self.expenses)

    def sells(self, given: list[MovedLot], cost: Decimal) -> bool:
        """Whether the units were sold, by what an expense with no amount takes beside new ones at a `cost` in all.

        It has the fee of an exchange. Money that comes in and leaves it below zero is what a sale fetched, and units
        that cost more than the lots `given` do not take their cost over: a customer's swap (w1/778).
        """
        if self.blank is None or self.blank.account.split(":", 1)[0] != self.expenses:
            return False
        owed = _left_over([*self.kept, *_reductions(given)]) or {}
        return max(owed.values(), default=0) > 0 or cost > sum(lot.units * lot.cost.number for lot in given)

    def draws(self, back: list[Any], fits: Callable[[list[MovedLot]], bool]) -> list[_SharedLots]:
        """The ways the units can leave the lots held that `fits` accepts, in the order the lots are taken.

        They take the lots in order, or each posting one lot or several whole ones.
        So do the old units behind each posting of `back`, its share of them,
        out of the lots of the date it carries when there are any.
        """
        from beancount.core.amount import Amount
        from beancount.core.position import CostSpec

        Share = list[tuple[Decimal, MovedLot | None]]  # Units, and the lot they leave unless it is the next in order.

        def ways(units: Decimal, among: list[MovedLot]) -> list[Share]:
            sizes = range(2, len(among) + 1)
            mixes = itertools.chain.from_iterable(itertools.combinations(among, size) for size in sizes)
            whole = [mix for mix in itertools.islice(mixes, _LOT_MIXES) if sum(lot.units for lot in mix) == units]
            named: list[Share] = [[(units, lot)] for lot in among if lot.units >= units]
            named += [[(lot.units, lot) for lot in mix] for mix in whole]
            return [*named, [(units, None)]]

        choices: list[list[list[Share]]] = [
            [[[(self.units, None)]]],
            [ways(-leg.units.number, self.lots) for leg in self.gives],
        ]
        adding = sum((leg.units.number for leg in back), Decimal(0))
        olds = [_exact_quotient(leg.units.number * self.units, adding) for leg in back]
        if back and all(olds):
            of_day = [[lot for lot in self.lots if lot.cost.date == leg.cost.date] or self.lots for leg in back]
            choices.append([ways(units, among) for units, among in zip(olds, of_day, strict=True) if units])
        found: dict[Any, _SharedLots] = {}
        for pieces in choices:
            for way in itertools.islice(itertools.product(*pieces), _LOT_MIXES):
                parts = [part for piece in way for part in piece]
                named = [replace(lot, units=units) for units, lot in parts if lot]
                if len(named) == len(parts) and not fits(named):
                    continue
                asked = []
                for units, lot in parts:
                    cost = lot and CostSpec(
                        lot.cost.number, None, lot.cost.currency, lot.cost.date, lot.cost.label, False
                    )
                    asked.append(self.gives[0]._replace(units=Amount(units, self.commodity), cost=cost))
                shared = _share_lots(self.gives, asked, self.lots, opened_first=False)
                if shared and not shared.strayed and fits(shared.given):
                    found.setdefault(tuple((lot.account, lot.cost, lot.units) for lot in shared.given), shared)
        return list(found.values())

    def price(self, total: Decimal, currency: str) -> str:
        """The price of the units given up, sold for `total`, or a placeholder where it does not divide evenly."""
        each = _exact_quotient(total, self.units)
        return f"@ {'PRICE' if each is None else format(each, 'f')} {currency}"

    def fitting(self, fits: list[_SharedLots]) -> list[str]:
        """The note that says which lots fit the entry, when no one does alone."""
        if len(fits) == 1:
            return []
        names = [_named_lots(fit.given) for fit in fits]
        if len(names) > 4:
            names = [*names[:3], f"{len(names) - 3} others"]
        return [
            f"The other postings balance with {', '.join(names[:-1])} or {names[-1]}, taken here "
            f"{_first_taken(self.booking)} first; name the lots given up if they are others."
        ]

    def carried(
        self, says: str, form: str, shared: _SharedLots, new: list[str], kept: list[Any], notes: list[str], **how: Any
    ) -> _CarriedCost:
        """The answer: the lots `shared`, the `new` postings to write beside them and those `kept` as they are."""
        from beancount.core.position import Cost

        spare = self.blank is not None and not _left_over([*self.kept, *_reductions(shared.given)])
        if kept or self.blank is not None:
            notes = [*notes, _keep_others(None if self.blank is None or spare else self.blank.account)]
        if spare:
            notes = [*notes, f"Leave out {self.blank.account}: the postings balance without it."]
        booked = [
            leg if leg.cost is None else leg._replace(cost=Cost(*_cost_terms(leg.cost, leg.units, self.entry.date)))
            for leg in kept
        ]
        postings = (*_reductions(shared.given), *_booked_legs(new), *booked)
        return _CarriedCost(self.gives, says, shared, postings, " ".join([form, *notes]), **how)


def _recosted_exchange(exchange: _Exchange) -> _CarriedCost | None:
    """The return of capital or spin-off an exchange is: its units come back at another cost, and none is sold (w1/705).

    `-10 VTI {}` beside `10 VTI {95.00 USD, 2024-01-10}` and 50.00 USD in cash
    was told the sale form, at 5.00 USD a share. The lot given up is the one
    the entry balances with at its cost, and the refusal says so when several
    do. An expense that takes most of the difference says it was sold
    (`_books_difference`), as does a part of the units back at no more than
    each cost: cash came in for the rest. Cash left to fill balances with any
    lot, so only the date the new units carry says which, and with none the
    entry reads as a sale beside a purchase as well. When no lot balances it,
    the answer goes beside the sale form too, with the lot that comes nearest.
    """
    back = [leg for leg in exchange.kept if leg.units.currency == exchange.commodity and leg.units.number]
    left = _left_over(exchange.kept)
    if left is None or not back or any(leg.cost is None or _stated_cost(leg) is None for leg in back):
        return None
    settled = exchange.draws(back, exchange.settles)
    fits: list[tuple[_SharedLots, list[Any]]] = []
    for shared in settled:
        bought = _bought_beside(back, shared.given)
        units = [leg for leg in back if not any(leg is other for other in bought)]
        if not units or not _recosted(units, shared.given) or exchange.realizes(shared.given, units, bought):
            continue
        old, new = exchange.units, sum(leg.units.number for leg in units)
        cost = sum(lot.units * lot.cost.number for lot in shared.given)
        if new >= old or sum((_stated_cost(leg) or (0,))[0] for leg in units) * old > cost * new:
            fits.append((shared, units))
    if not fits:
        return None if settled else _unsettled(exchange, left)

    def named(fit: tuple[_SharedLots, list[Any]]) -> tuple[bool, bool, bool]:
        # Whether the lots have the dates, and the labels, their new units carry, and none has another date.
        costs, dates = [lot.cost for lot in fit[0].given], {leg.cost.date for leg in fit[1]}
        return (
            dates - {None} <= {cost.date for cost in costs},
            {leg.cost.label for leg in fit[1] if leg.cost.label} <= {cost.label for cost in costs},
            dates >= {cost.date for cost in costs},
        )

    best = max(map(named, fits))
    first = next(fit for fit in fits if named(fit)[:2] == best[:2])
    fits = [fit for fit in fits if named(fit) == best]
    certain = exchange.blank is None or (best[0] and any(leg.cost.date for leg in fits[0][1]))
    if not certain:  # Cash left to fill would pay for a higher cost: sold and bought back.
        cost = sum(left.values())
        fits = [fit for fit in fits if sum(lot.units * lot.cost.number for lot in fit[0].given) >= cost]
        if not fits:
            return None
    shared, units = fits[0]
    legs: list[str] = []
    uneven: list[str] = []
    notes: list[str] = []
    kept = exchange.kept
    for leg, (written, odd, _) in zip(units, _dated_legs(units, shared.given, recosted=True), strict=True):
        days = sorted({lot.cost.date for lot in _booked_legs(written)})
        if len(written) > 1 or days != [leg.cost.date]:
            kept = [other for other in kept if other is not leg]
            legs += written
            uneven += odd
            notes += _redated(leg, days)
    into = " and ".join(dict.fromkeys(leg.account for leg in back))
    old_legs = [_leg_at_cost(leg) for leg in _reductions(shared.given)]
    return exchange.carried(
        f"gives up {exchange.commodity} that {into} takes back at another cost with no gain booked, as a return of "
        "capital does",
        _split_form([*old_legs, *legs], len(old_legs), "a return of capital or a spin-off", "its date" if legs else ""),
        shared,
        legs,
        kept,
        [*_rewritten_costs(uneven, []), *notes, *exchange.fitting([fit[0] for fit in fits])],
        certain=certain,
        dated=fits[0] is not first,
    )


def _unsettled(exchange: _Exchange, left: dict[str, Decimal]) -> _CarriedCost | None:
    """What a return of capital that no lot balances is told beside the sale form: what its lot has to cost (w1/705)."""
    if exchange.blank is not None or len(left) != 1 or len(exchange.gives) > 1:
        return None
    ((currency, owed),) = left.items()
    holding = [lot for lot in exchange.lots if lot.units >= exchange.units and lot.cost.currency == currency]
    if owed <= 0 or not holding:
        return None
    near = replace(min(holding, key=lambda lot: abs(exchange.units * lot.cost.number - owed)), units=exchange.units)
    cost = near.units * near.cost.number
    if abs(cost - owed) < _DUST:
        return None
    hint = (
        "If nothing was sold, as in a return of capital or a spin-off, the units given up cost what the other postings "
        f"add up to, {format(owed, 'f')} {currency}, and no one lot held did: the nearest, {_named_lots([near])}, cost "
        f"{format(_trimmed(cost), 'f')} {currency}. Correct the amounts, then name the lot on the old units."
    )
    # The sale form reads the cash alone as the proceeds, when what comes back is part of them.
    cash = any(leg.cost is None and leg.units.number > 0 for leg in exchange.kept)
    price = exchange.price(owed, currency) if cash else ""
    return _CarriedCost(exchange.gives, "", _SharedLots([near], [], set(), False), (), hint, certain=False, price=price)


#: How long after a trade its transaction may be dated, as on the day it settles.
_SETTLING = datetime.timedelta(days=7)


def _units_back(exchange: _Exchange) -> list[tuple[Any, frozenset[Any]]] | None:
    """The postings that take back the units an exchange gives up, each with the costs of the lots it may mean (w1/798).

    They are those of its date, or of its label where one has that. New units
    with neither, or with the day's own date, are bought beside them. None
    when a posting names no lot there, or not as many units come back.
    """
    account, day = exchange.gives[0].account, exchange.entry.date
    legs = [leg for leg in exchange.kept if leg.units.currency == exchange.commodity]
    back = []
    for leg in legs:
        if leg.cost is None or _stated_cost(leg) is None or not leg.units.number:
            return None
        dated = [lot.cost for lot in exchange.lots if leg.cost.date in (lot.cost.date, None)]
        labelled = [cost for cost in dated if leg.cost.label and cost.label == leg.cost.label]
        if leg.cost.date == day or (leg.cost.date is None and len(labelled) != 1):
            continue
        costs = labelled or dated
        if {cost.currency for cost in costs} != {_cost_currency(leg)}:
            return None
        back.append((leg, frozenset(costs)))
    whole = sum(leg.units.number for leg, _ in back) == exchange.units
    return back if whole and {leg.account for leg in (*exchange.gives, *legs)} == {account} else None


def _restated_exchange(
    exchange: _Exchange, gains: Callable[[Any], bool], was_held: Callable[[Any], bool], loaded: bool
) -> _CarriedCost | None:
    """The amortization, accretion or write-down an exchange is: a lot comes back at another cost (w1/798).

    `-5 BOND` beside `5 BOND {1009.00 USD, 2025-02-05}` and 15.00 USD of
    interest was told to sell the oldest lot, and `{}` took that one under
    FIFO booking. As many units come back as are given up, dated as a lot that
    is held: that one was given up, whatever takes the difference. Units sold
    and bought back have the day's own date.

    None where that does not say which lot: two have the date and the amounts
    fit both, or the amounts fit another. None too where the units may not be
    that lot's: `was_held` says that one had their cost before, as the lot has
    that goods go back to. And where it may be a sale, by the postings that
    take `gains`: beside money, or in the days in which a trade settles. One
    that `loaded` may only give the lot it took another date.
    """
    from beancount.core.data import Booking

    back = _units_back(exchange)
    if back is None or _left_over(exchange.kept) is None:
        return None
    legs = [leg for leg, _ in back]
    others = [leg for leg in exchange.kept if leg.units.currency != exchange.commodity and leg.units.number]
    others += [] if exchange.blank is None else [exchange.blank]
    roots = [leg.account.split(":", 1)[0] for leg in others]
    money = any(
        leg.cost is None and root not in (exchange.income, exchange.expenses)
        for leg, root in zip(others, roots, strict=True)
    )
    taking = [root for leg, root in zip(others, roots, strict=True) if gains(leg)]
    sold = exchange.income in taking
    late = any(leg.cost.date is None or exchange.entry.date - leg.cost.date <= _SETTLING for leg in legs)
    if (sold and money) or (late and taking):
        return None
    booked = loaded and exchange.gives[0].cost is not None
    if booked and not _recosted(legs, _cut_lots(exchange.lots, exchange.units)[0]):
        return None

    def named(given: list[MovedLot]) -> bool:
        # Whether the lots are those that the new units may mean, each with enough of them.
        return all(
            sum(lot.units for lot in given if lot.cost in costs)
            >= sum(leg.units.number for leg, own in back if own <= costs)
            for _, costs in back
        )

    notes: list[str] = []
    ways = exchange.draws(legs, lambda given: named(given) and (exchange.blank is not None or exchange.settles(given)))
    # The lots that the amounts fit, whatever the date says.
    fits = exchange.draws([], exchange.settles) if exchange.blank is None else []
    if not ways and not fits and not money:
        ways = exchange.draws(legs, named)
        apart = _left_over([*exchange.kept, *_reductions(ways[0].given)]) if len(ways) == 1 else None
        if not apart or len(apart) > 1:
            return None
        ((currency, number),) = apart.items()
        notes = [f"The postings are then {format(abs(number), 'f')} {currency} apart: correct an amount."]
    if len(ways) != 1 or not _recosted(legs, ways[0].given) or (len(fits) != 1 and any(map(was_held, legs))):
        return None
    old = [_leg_at_cost(leg) for leg in _reductions(ways[0].given)]
    picked = exchange.gives[0].cost is not None and exchange.booking not in (Booking.STRICT, Booking.STRICT_WITH_SIZE)
    if len(fits) == len(old) == 1 and roots == [exchange.expenses] and not picked:
        return None  # `_expense_hint` names the lot by that amount (w1/732).
    if sold:
        cost = sum(((_stated_cost(leg) or (Decimal(0),))[0] for leg in legs), Decimal(0))
        price = exchange.price(cost, str(_cost_currency(legs[0])))
        priced = " and ".join(shlex.quote(f"{leg} {price}") for leg in old)
        notes.append(f"If the units were sold and bought back, price them: {priced}.")
    # A label alone leaves the date of its lot to write.
    undated = [leg for leg in legs if leg.cost.date is None]
    lots = [
        replace(lot, units=leg.units.number)
        for leg, costs in back
        for lot in exchange.lots
        if leg.cost.date is None and lot.cost in costs
    ]
    written = _dated_legs(undated, lots, recosted=True) if undated else []
    new = [posting for own, _, _ in written for posting in own]
    kept = [leg for leg in exchange.kept if not any(leg is other for other in undated)]
    return exchange.carried(
        f"gives up {exchange.commodity} that {exchange.gives[0].account} takes back at another cost under the "
        f"{'label' if new else 'date'} of a lot it holds, as an amortization does",
        _split_form(
            [*old, *new], len(old), "an amortization, an accretion or another new cost", "its date" if new else ""
        ),
        ways[0],
        new,
        kept,
        [*_rewritten_costs([total for _, uneven, _ in written for total in uneven], []), *notes],
        certain=True,
        dated=True,
    )


def _renamed_exchange(exchange: _Exchange, money: Callable[[str], bool] | None) -> _CarriedCost | None:
    """The ticker change or share-for-share merger an exchange is: another commodity takes the lot's cost over (w1/705).

    `-10 FB` beside `10 META {100.00 USD, 2024-01-10}` is no sale: the new
    units cost in all what the lot did, and carry its date. Without that date
    they may have been bought for what the lot fetched, as shares paid for
    out of a money market fund are, so the answer goes beside the sale form.
    It does too where neither side has a cost and the write is read against
    the ledger's `money`: a currency, or units held with no cost, that is
    proceeds and no new share.
    """
    from beancount.core.amount import Amount
    from beancount.core.interpolate import compute_residual
    from beancount.core.position import CostSpec

    gives, kept = exchange.gives, exchange.kept
    if any(leg.units.currency == exchange.commodity for leg in kept):
        return None
    taken = [leg for leg in kept if leg.units.number > 0 and leg.account.split(":", 1)[0] != exchange.expenses]
    costed = [leg for leg in taken if leg.cost is not None and _stated_cost(leg) is not None]
    bare = [leg for leg in taken if _names_no_lot(leg.cost) and money is not None and not money(leg.units.currency)]
    new = [*costed, *bare]
    # Whether the entry is only the old units and the new, beside a fee and what pays it.
    beside = _left_over([leg for leg in kept if not any(leg is other for other in new)])
    alone = beside == {} and exchange.blank is None and len(new) == 1
    alone = alone and {leg.account for leg in gives} == {new[0].account}
    what = "a ticker change or a share-for-share merger"
    says, price, certain = "", "", False
    notes: list[str] = []
    if costed and not bare:
        if len({_cost_currency(leg) for leg in costed}) > 1 or _left_over(kept) is None:
            return None
        total = sum(((_stated_cost(leg) or (Decimal(0),))[0] for leg in costed), Decimal(0))
        cost = CostSpec(None, total, _cost_currency(costed[0]), None, None, False)
        worth = costed[0]._replace(units=Amount(exchange.units, exchange.commodity), cost=cost)
        fits = [
            way
            for way in exchange.draws(
                [], lambda given: exchange.settles(given) or (alone and not _recosted(costed, given))
            )
            if not exchange.realizes(way.given, [worth]) and not exchange.sells(way.given, total)
        ]
        days = {leg.cost.date for leg in costed if leg.cost.date and leg.cost.date < exchange.entry.date}
        dated = [way for way in fits if days & {lot.cost.date for lot in way.given}]
        certain, fits = bool(dated), dated or fits
        if not fits or not (certain or alone):
            return None
        shared, notes = fits[0], exchange.fitting(fits)
        over = dict.fromkeys(leg.units.currency for leg in costed if leg.cost.date in days or not certain)
        says = (
            f"gives up {exchange.commodity} for {' and '.join(over)} that takes its cost over, as a ticker change or a "
            "merger does"
        )
        if certain and exchange.settles(shared.given):
            old = [_leg_at_cost(leg) for leg in _reductions(shared.given)]
            return exchange.carried(says, _split_form(old, len(old), what, ""), shared, [], kept, notes, certain=True)
        price = exchange.price(total, str(_cost_currency(costed[0])))
    elif bare and alone:
        lots = [lot for lot in exchange.lots if _spec_matches(new[0], lot.cost)]
        shared = _SharedLots(_cut_lots(lots, exchange.units)[0], [], set(), False)
        covered = sum(lot.units for lot in shared.given) == exchange.units
        if not covered or not all(_names_no_lot(leg.cost) for leg in gives):
            return None
        if exchange.units < sum(lot.units for lot in lots) and len(lots) > 1:
            notes = [
                _taken_in_order(gives[0].account, len(lots), exchange.commodity, exchange.booking, "were exchanged")
            ]
    else:
        return None
    cost = new[0].cost or CostSpec(None, None, None, None, None, False)
    legs, uneven, restated = _new_units(new[0]._replace(cost=cost), shared.given)
    old = [_leg_at_cost(leg) for leg in _reductions(shared.given)]
    if not compute_residual([*_reductions(shared.given), *_booked_legs(legs)]).is_empty():  # type: ignore[no-untyped-call]
        return None  # Costs so long that no posting carries them exactly.
    form = _split_form(
        [*old, *legs],
        len(old),
        what if certain else f"{what} that carries the cost over",
        "its date" if certain else "its cost and date",
    )
    kept = [leg for leg in kept if leg is not new[0]]
    notes = [*_rewritten_costs(uneven, restated), *notes]
    return exchange.carried(says, form, shared, legs, kept, notes, certain=certain, price=price)


def _written_exchange(entry: Any) -> list[tuple[list[Any], list[Any]]]:
    """What `entry`, as written, gives up with no lot named and what it takes in at a cost, as `_Exchange` reads it.

    One pair of postings at most, only to say which accounts to follow (w1/705).
    """
    legs = [leg for leg in entry.postings if isinstance(getattr(leg.units, "number", None), Decimal)]
    gives = [leg for leg in legs if leg.units.number < 0 and _names_no_lot(leg.cost)]
    takes = [leg for leg in legs if leg.units.number > 0 and leg.cost is not None]
    return [(gives, takes)] if gives and takes else []


def _carried_cost(
    entry: Any,
    held: Callable[[str, str], Any],
    short: Callable[[str, str], bool],
    booking: Callable[[str], Any],
    *,
    income: str,
    expenses: str,
    money: Callable[[str], bool] | None = None,
) -> _CarriedCost | None:
    """The corporate action `entry`, as written, was meant as, where its old units name no lot (w1/705).

    None when it is a sale: a posting has a price, an income account stands
    beside it, or no units come back for the ones given up.
    """
    exchange = _Exchange.of(entry, held, short, booking, income, expenses)
    if exchange is None or exchange.earns:
        return None
    return _recosted_exchange(exchange) or _renamed_exchange(exchange, money)


def _unfound_exchange(
    entry: Any,
    booked: Mapping[Any, Any],
    held: Callable[[str, str], Any],
    remains: Callable[[str, str], Any],
    short: Callable[[str, str], bool],
    booking: Callable[[str], Any],
    *,
    income: str,
    expenses: str,
    gains: Callable[[Any], bool],
    was_held: Callable[[Any], bool],
    loaded: bool,
    stated: bool,
) -> _UncostedMove | None:
    """The return of capital, spin-off, ticker change or merger that `entry`, as written, was meant as (w1/705).

    As `_unfound_split` does for a split, where the load found no lot for the
    old units. None too when it may be a sale as well: `_carried_cost` is
    asked again for what goes beside the sale form. Else the new cost of a
    lot (`_restated_exchange`, w1/798), which alone is asked of an entry
    that `loaded` with every amount `stated`.
    """
    from beancount.core.data import Booking

    read = None
    if not stated:
        read = _carried_cost(entry, remains, short, booking, income=income, expenses=expenses)
    if read is None and (exchange := _Exchange.of(entry, remains, short, booking, income, expenses)):
        read = _restated_exchange(exchange, gains, was_held, loaded)
    if read is None or not read.certain:
        return None
    accounts = dict.fromkeys(leg.account for leg in read.gives)
    commodity = read.gives[0].units.currency
    holding = {account: held(account, commodity) for account in accounts}
    methods = {account: booking(account) for account in accounts}
    found = _lot_not_found(entry, read.gives, [], read.shared, holding, methods, booked, read.says)
    if found is None:
        return None
    posting, why = found
    # NONE booking takes units with no cost beside its lots, and the others a `{}` out of one.
    bare = posting.cost is None
    taken = loaded and read.dated and bare == (methods[posting.account] is Booking.NONE)
    return _UncostedMove(entry, posting, (posting.account,), read.postings, read.hint, why, booked=taken)


def _uncosted_moves(
    entries: list[Any],
    own: Callable[[Any], bool],
    booking_method: Any,
    *,
    assets: str,
    income: str,
    expenses: str,
    operating: str | None,
    written: Mapping[tuple[Any, Any], Any],
    failed: set[tuple[Any, Any]],
    refused: set[tuple[Any, Any]],
    told: Callable[[_UncostedMove, Callable[[_Lots], _UncostedMove | None]], _UncostedMove],
    gains: Callable[[Any], bool],
    imported: bool,
) -> list[_UncostedMove]:
    """The `own` transactions that move units held at cost to other accounts with neither a cost nor a price.

    `-4 VTI` beside `4 VTI` balances with no lot named, so Beancount reduces
    none: the old account keeps its lot whole beside a `-4 VTI` short, and
    the new one gets units with no cost and no date, whose sale books no gain
    (w1/696). A move is a commodity whose legs with neither a cost nor a price
    take units out of one account and into another, judged by what each account
    gives up or takes in all. It is refused when an account that holds lots at
    cost gives up more than the units it holds with no cost.

    A move that reduces no lot is written as before: cash or points held with
    no cost, a commodity the account holds no lots of (a short, a transfer
    undone from the account it went to), and an account under NONE or AVERAGE
    booking, which match no lot. So is one into an account that is short of
    the commodity, where a posting at cost would have to match that short. A
    leg Beancount filled counts on either side, except where `_uncosted_legs`
    reads the transaction as a sale: it is the gains leg, or the only leg
    taking units in, whose account held none and lists no currencies.

    A commodity another leg is priced or costed in is paid with, not moved:
    `-0.1 BTC` beside `2 ETH @ 0.05 BTC` leaves the same short beside the lot,
    and the swap's gain is never booked (w1/703). It is judged by the same
    count, and refused with the sale form, what the units buy at its value in
    the lot's cost currency. Units that arrive in another asset account beside
    such a payment take their lot with them.

    Where the legs quoted in it give up that value instead, the commodity is
    bought: `0.1 BTC` beside `-6000.00 USD @@ 0.1 BTC` books BTC with no cost
    beside the lot, as a purchase at a price alone does (`_uncosted_legs`),
    and is refused with the purchase form (w1/706). It is judged by what each
    account takes in all, beyond what an income leg in it or an account that
    holds it with no cost gives up, which may arrive with none: coins that
    pass through are written as before. The form has those at what the
    purchase cost, and a fee taken out of the coin as money (w1/709). Lots
    another account gives up beside the purchase are moved with their cost.
    A leg given no amount counts as what it was filled with there too: money,
    where its account never held the coin (w1/710). One of the entries
    `refused` for a leg of its own, by location, is judged so once that leg is
    rewritten.

    A purchase at a cost whose cash is quoted in the units bought states both
    sides twice, and a leg given no amount takes them: `0.1 BTC {60000.00
    USD}` beside `-6000.00 USD @@ 0.1 BTC` leaves it 0.1 BTC and -6000.00 USD.
    That is refused whatever the account holds, and told to drop the price
    (w1/710). So is a sale: `-0.1 BTC {} @ 70000.00 USD` beside `7000.00 USD
    @@ 0.1 BTC` leaves the gains leg 3000.00 USD and -0.1 BTC. Where it has no
    price it is told one as well, what the cash says the units fetched, or
    the one a gain stated in money makes; at `{}` the load then finds no lot,
    and it is judged as if it had. Units moved, or bought and sold with no
    cost for cash of their own, are left out of that sale (w1/711).

    A transaction after a refused one is judged as if that one were written
    with its lots, so a batch's next move out of the account is given the
    next lot, and a move on from the account it went to is refused with it.
    `told` is handed each one with a way to ask for it again on other lots,
    and gives it as it is told once the sales before it have theirs (w1/775).

    `written` holds the write's own transactions as written, by location. One
    that names a lot in only some of its postings, or `{}`, is judged so
    (`_unfound_move`) when its location is among those the load `failed`, or
    where booking filled the `{}` from the other postings (w1/697). So is one
    that takes the units back in the same account (`_unfound_split`, w1/699),
    and one that gives their cost to units at another cost, or of another
    commodity (`_unfound_exchange`, w1/705). A posting with no amount, filled
    with old units that have no cost, asks that last question too. One that
    loads with another lot reduced than the date of its new units names is
    `booked` (w1/798), and stays as it is where it was `imported`.
    """
    from beancount.core.amount import Amount
    from beancount.core.convert import get_weight
    from beancount.core.data import Booking, Open, Transaction, entry_sortkey
    from beancount.core.inventory import Inventory
    from beancount.core.position import Cost

    def root(account: str) -> str:
        return account.split(":", 1)[0]

    Quoted = dict[str, tuple[list[Any], list[Any]]]

    def moving(entry: Any) -> tuple[dict[str, list[Any]], Quoted, Quoted]:
        # Each commodity the entry moves so, with the legs that move it; each
        # it pays with, with those legs and the ones it pays for; and each it
        # receives, with those legs and the ones it is paid with.
        legs: dict[str, list[Any]] = {}
        quoted: dict[str, list[Any]] = {}
        for posting in entry.postings:
            if not isinstance(getattr(posting.units, "number", None), Decimal):
                continue
            if posting.cost is not None or posting.price is not None:
                quoted.setdefault(get_weight(posting).currency, []).append(posting)  # type: ignore[no-untyped-call]
            elif isinstance((posting.meta or {}).get("lineno"), int):  # A pad's posting has no line.
                legs.setdefault(posting.units.currency, []).append(posting)
        moved: dict[str, list[Any]] = {}
        paid: Quoted = {}
        received: Quoted = {}
        for currency, group in legs.items():
            bought = quoted.get(currency, [])
            due = sum((get_weight(leg).number for leg in bought), Decimal(0))  # type: ignore[no-untyped-call]
            if bought and (not due or any(leg.cost is not None and leg.units.number < 0 for leg in bought)):
                continue  # Nothing paid with them, or a lot costed in them sold, which no other currency can price.
            stated = [leg.units.number for leg in group if not leg.meta.get("__automatic__")]
            # Booking rounds what it fills in, to nothing for a small fee
            # (w1/657), so that leg counts for what the others leave.
            rest = -sum(stated, Decimal(0)) - due
            if bought:  # A `@@` total was divided to 28 digits, whose last ones are no amount written.
                with localcontext() as wide:
                    wide.prec = 100
                    rest = rest.quantize(Decimal(1).scaleb(due.adjusted() - 24)).normalize()
            filled = Amount(rest, currency)
            group = [leg._replace(units=filled) if leg.meta.get("__automatic__") else leg for leg in group]
            numbers = [leg.units.number for leg in group]
            if due < 0:
                received[currency] = group, bought
            elif bought and min(numbers) < 0:
                paid[currency] = group, bought
            elif min(numbers) < 0 < max(numbers):
                moved[currency] = group
        return moved, paid, received

    # A transaction the load refuses keeps that refusal: a move that does not
    # balance, or into an account that is not open or takes no such units.
    moves = {
        id(entry): moving(entry)
        for entry in entries
        if isinstance(entry, Transaction) and own(entry) and _meta_location(entry) not in failed
    }
    watched = (
        {
            (leg.account, leg.units.currency)
            for moved, *trades in moves.values()
            for group in (*moved.values(), *(side for trade in trades for sides in trade.values() for side in sides))
            for leg in group
        }
        | {  # The lots sold beside something quoted in their units (w1/711).
            (leg.account, leg.units.currency)
            for entry in entries
            if id(entry) in moves
            for leg in entry.postings
            if leg.cost is not None and any(leg.units.currency in trades for trades in moves[id(entry)][1:])
        }
    )
    asked: dict[tuple[Any, Any], Any] = {}
    for place, entry in written.items():
        for sides in [*_written_moves(entry, expenses)[0].values(), *_written_splits(entry), *_written_exchange(entry)]:
            asked[place] = entry
            watched |= {(leg.account, leg.units.currency) for side in sides for leg in side}
        if place in failed and (unlisted := _written_sale(entry)) is not None:
            asked[place] = entry
            watched |= {(leg.account, leg.units.currency) for leg in unlisted[0]}
    if not watched:
        return []
    opened: dict[str, Any] = {}
    lots: _Lots = {}
    uncosted: dict[tuple[str, str], Decimal] = {}
    costed: set[tuple[Any, ...]] = set()  # what each lot taken in so far cost, by account, commodity and day

    def booking(account: str) -> Any:
        return getattr(opened.get(account), "booking", None) or booking_method

    def matches(account: str) -> bool:
        return booking(account) not in (Booking.NONE, Booking.AVERAGE)

    def was_held(leg: Any) -> bool:
        cost, units = _stated_cost(leg), leg.units
        each = cost and cost[0] / units.number
        return (leg.account, units.currency, each, _cost_currency(leg), leg.cost.date) in costed

    def short(account: str, currency: str) -> bool:
        # Whether a posting at cost would have to match a short there.
        owes = uncosted.get((account, currency), 0) < 0
        owes |= any(lot.units.number < 0 for lot in lots.get((account, currency), ()))
        return owes and booking(account) is not Booking.NONE

    def fills_from_others(entry: Any, written: Any) -> bool:
        # Whether booking filled a `{}` from the other postings, so the entry
        # loaded with no lot reduced: under NONE booking, or from an account
        # that holds none until a refused move is written.
        return any(
            isinstance(leg.cost, Cost) and leg.cost.currency == leg.units.currency for leg in entry.postings
        ) or any(
            leg.cost is not None and _names_no_lot(leg.cost) and booking(leg.account) is Booking.NONE
            for leg in written.postings
        )

    def known(account: str, currency: str) -> bool:
        # Whether the account takes the commodity: its open lists it (one that lists only others does not load),
        # or it held some before the transaction.
        key = (account, currency)
        listed = getattr(opened.get(account), "currencies", None)
        return bool(listed or any(lots.get(key, ())) or uncosted.get(key))

    def takes(entry: Any, currency: str, group: list[Any]) -> list[tuple[str, Decimal]]:
        # What each account takes in, empty when the entry is written as before or is a sale's to judge.
        net = nets(group)
        into = [(account, number) for account, number in net.items() if number > 0]
        fill = next((leg for leg in group if leg.meta.get("__automatic__") and net[leg.account] > 0), None)
        if fill is not None:
            if _fills_gains(entry, fill, income) or (len(into) == 1 and not known(fill.account, currency)):
                return []
        return [] if any(short(account, currency) for account, _ in into) else into

    def gives(
        entry: Any, currency: str, group: list[Any], notes: list[str], go: str = "move", how: str = "moved"
    ) -> list[MovedLot]:
        # The lots the accounts giving units up have to reduce, then what they
        # give up with no cost; empty when no lot has to be reduced. `go` and
        # `how` say in the notes what the units do.
        taken: list[MovedLot] = []
        free: list[MovedLot] = []
        for account in dict.fromkeys(leg.account for leg in group):
            out = -sum(leg.units.number for leg in group if leg.account == account)
            if out <= 0:
                continue
            held = Inventory(lots.get((account, currency)))
            for posting in entry.postings:  # A sale beside the move reduces the same lots.
                if (posting.account, posting.units.currency) == (account, currency) and isinstance(posting.cost, Cost):
                    if posting.units.number < 0:
                        held.add_amount(posting.units, posting.cost)
            count = sum(lot.units.number > 0 for lot in held)
            owed = out - max(uncosted.get((account, currency), Decimal(0)), Decimal(0))
            if owed <= 0 or not count or not matches(account):
                free.append(MovedLot(account, out, currency, None))
                continue
            if owed < out:
                free.append(MovedLot(account, out - owed, currency, None))
                notes.append(f"The {format(out - owed, 'f')} {currency} {account} holds with no cost {go} without one.")
            names = _lots_taken(account, held, owed, booking(account))
            taken += names
            covered = sum((lot.units for lot in names), Decimal(0))
            if covered < owed:
                notes.append(
                    f"{account} holds only {format(covered, 'f')} {currency} at cost, {format(owed - covered, 'f')} "
                    "fewer than it gives up here."
                )
            elif count > 1 and covered < sum(lot.units.number for lot in held if lot.units.number > 0):
                notes.append(_taken_in_order(account, count, currency, booking(account), how))
        return [*taken, *free] if taken else []

    def plain(leg: Any) -> bool:
        # Whether the leg's account holds its commodity, and only with no cost.
        key = (leg.account, leg.units.currency)
        return uncosted.get(key, Decimal(0)) > 0 and not any(lots.get(key, ()))

    def money(leg: Any) -> bool:
        # Whether a form prices a quoted leg, as what is given up, cash and what is held with no cost are.
        return leg.units.number < 0 or root(leg.account) != assets or leg.units.currency == operating or plain(leg)

    def leg_of(entry: Any, currency: str, account: str, number: Decimal) -> Any:
        # The account's units of a commodity as one posting, with neither a cost nor a price.
        return entry.postings[0]._replace(account=account, units=Amount(number, currency), cost=None, price=None)

    def nets(group: list[Any]) -> dict[str, Decimal]:
        # What each account takes in all, negative for what it gives up.
        net: dict[str, Decimal] = {}
        for leg in group:
            net[leg.account] = net.get(leg.account, Decimal(0)) + leg.units.number
        return net

    def trade(entry: Any, currency: str) -> tuple[list[Any], list[Any]]:
        # The legs that take in or give up a commodity something is quoted in, and the legs quoted in it.
        _, paid, received = moves[id(entry)]
        return paid[currency] if currency in paid else received[currency]

    def pays(entry: Any, currency: str, notes: list[str]) -> list[Any]:
        # The postings that give up the lots a payment has to reduce, with the
        # form for them in `notes`; empty when it is written as before.
        group, bought = moves[id(entry)][1][currency]
        gains = next((leg.account for leg in _fills(entry) if root(leg.account) == income), None)
        stated = [leg for leg in group if gains is None or not leg.meta.get("__automatic__")]
        net = nets(stated)
        into = [(account, number) for account, number in net.items() if number > 0 and root(account) == assets]
        given = gives(entry, currency, stated, notes, "go", "were given up")
        if not given or any(short(account, currency) for account, _ in into):
            return []
        out = -sum((number for number in net.values() if number < 0), Decimal(0))
        paid, sent = _cut_lots(given, out - sum((number for _, number in into), Decimal(0)))
        moved = _move_legs(sent, into)

        form = _payment_form(
            entry,
            paid,
            [(leg, leg.cost is None and money(leg)) for leg in bought],
            [(account, number) for account, number in net.items() if number > 0 and root(account) != assets],
            moved,
            due=-sum(net.values(), Decimal(0)) if len(stated) == len(group) else None,
            income=income,
            gains=gains,
        )
        notes.insert(0, form)
        return [
            *(
                group[0]._replace(account=lot.account, units=Amount(-lot.units, currency), cost=lot.cost)
                for lot in paid
            ),
            *moved,
        ]

    def costs(
        entry: Any,
        currency: str,
        legs: Sequence[Any],
        cost_in: str,
        total: Decimal | None,
        *,
        moved: Container[str] = (),
        what: str = "a purchase",
        quoted: Sequence[Any] | None = None,
    ) -> tuple[str, list[Any]]:
        # `_receipt_form` for `legs`, each account's units that have no lot. Income, expenses and the account that
        # was given no amount get money, that one unless it takes the commodity: with no amount still, where it
        # was left some of `cost_in` as well. `quoted` are the legs to write in it, where not all quoted in the units.
        group, every = trade(entry, currency)
        fill = next((leg.account for leg in group if leg.meta.get("__automatic__")), "")
        blank = None if known(fill, currency) else fill
        into = [leg for leg in legs if leg.units.number > 0 and root(leg.account) == assets]
        return _receipt_form(
            [(leg, plain(leg) and leg.account not in moved) for leg in into],
            [(leg, leg.cost is None and money(leg)) for leg in quoted or every],
            cost_in,
            total,
            day=entry.date,
            shared=[
                (leg, root(leg.account) not in (income, expenses) and leg.account != blank)
                for leg in legs
                if leg not in into
            ],
            unstated=blank if any(leg.units.currency == cost_in for leg in _fills(entry)) else None,
            what=what,
        )

    def beside(entry: Any, currency: str) -> list[Any]:
        # The entry's postings that the form for a purchase keeps as they are.
        traded = {id(leg) for leg in trade(entry, currency)[1]}
        return [
            leg
            for leg in entry.postings
            if id(leg) not in traded
            and (leg.cost is not None or leg.price is not None or getattr(leg.units, "currency", None) != currency)
        ]

    def held_in(account: str, currency: str, cost_in: str) -> list[Any]:
        # The lots of a commodity an account holds at a cost in one currency, oldest first.
        return [lot for lot in _positive_lots(lots.get((account, currency), ())) if lot.cost.currency == cost_in]

    def books_gain(leg: Any, currency: str) -> bool:
        # Whether a leg is income stated in a currency, as a gains leg with its amount is.
        plainly = leg.cost is None and leg.price is None and not (leg.meta or {}).get("__automatic__")
        return plainly and root(leg.account) == income and leg.units.currency == currency

    def sells(leg: Any) -> bool:
        # Whether a booked leg gives up units of a lot its account holds; else it opens a short.
        held = held_in(leg.account, leg.units.currency, leg.cost.currency)
        return leg.units.number < 0 and any(lot.cost == leg.cost for lot in held)

    def as_loaded(entry: Any) -> Any | None:
        # `entry`, a sale at `{}` with no price that the load found no lot for
        # (`_written_sale`), as it would book with a lot costed in what it was
        # paid in: the one its form names. None where no such lots cover it.
        sales, paid_in = _written_sale(entry) or ([], [])
        if not all(matches(leg.account) for leg in sales):
            return None
        for cost_in in paid_in:
            legs: list[Any] = []
            blank = None
            for leg in entry.postings:
                if not isinstance(getattr(leg.units, "number", None), Decimal):
                    blank = leg
                elif not any(leg is sale for sale in sales):
                    legs.append(leg)
                else:
                    held, out = held_in(leg.account, leg.units.currency, cost_in), -leg.units.number
                    named = {_lot_spec(lot.cost): lot.cost for lot in held}
                    parts = [
                        MovedLot(leg.account, count, leg.units.currency, named[spec])
                        for count, spec in _lots_to_sell(held, out, booking(leg.account))[0]
                        if spec in named
                    ] or _lots_taken(leg.account, held, out, booking(leg.account))
                    if sum((lot.units for lot in parts), Decimal(0)) < out:
                        break
                    legs += [leg._replace(units=Amount(-lot.units, lot.currency), cost=lot.cost) for lot in parts]
            else:
                left = _left_over(legs)
                if blank is None or left is None:
                    return None
                meta = {**blank.meta, "__automatic__": True}
                legs += [
                    blank._replace(units=Amount(-number, currency), cost=None, price=None, meta=meta)
                    for currency, number in left.items()
                ]
                return entry._replace(postings=legs)
        return None

    def left_for(account: str, left: Decimal, currency: str, others: Sequence[Any]) -> str:
        # What a posting given no amount takes once the entry is written as told, `others` being left over besides.
        held = [f"{format(left, 'f')} {currency}"] if left else []
        held += [f"the {leg.units.currency} left over" for leg in others]
        if held:
            return f" {account}, with no amount, then takes {' and '.join(held)}."
        return f" Nothing is then left for {account}: leave it out."

    def resold(
        entry: Any,
        lot: Sequence[Any],
        into: Sequence[tuple[str, Decimal]],
        fill: Any,
        cash: tuple[Decimal, Decimal, Sequence[Any]],
        spent: tuple[Decimal, Decimal | None],
        plain: Decimal,
        gains: Sequence[Any],
        others: Sequence[Any],
    ) -> str:
        # What the refusal of a sale stated twice says once its cash is in
        # money: the sale at a price, where it has none, and what the gains
        # leg takes. `lot` are the postings at a cost and `into` what goes to
        # other accounts with its lot; `cash` is what was received, the units
        # that is quoted at, and all the legs quoted in them; `spent` other
        # units and their worth, `plain` what the postings in money take, and
        # `gains` the income legs with an amount; `others` is what `fill`, the
        # leg given no amount, was left in other currencies. Where none of the
        # `gains` books the gain and that leg is a fee or the cash, it is told
        # its amounts, and the gain gets a posting.
        currency, cost_in = lot[0].units.currency, lot[0].cost.currency
        money, coin, quoted = cash
        rest, worth = spent
        cents = Decimal(1).scaleb(min(_exponent(money), -2))
        each = money / coin
        due = sum((get_weight(leg).number for leg in quoted), Decimal(0))  # type: ignore[no-untyped-call]
        sold, away, apart = _sold_and_moved(lot, sum((number for _, number in into), Decimal(0)))
        # What the entry says it brought in, beside units sold that no posting
        # takes. Those are worth what the cash paid for each, unless `plain` is
        # for them; a price rounded to six digits leaves some by itself.
        seen = money + plain + each * (due - coin) + (each * rest if worth is None else worth)
        out = sum((part.units for _, part in sold), Decimal(0))
        gap = out - due - rest
        gap = each * gap if abs(gap) * 10**6 > out else Decimal(0)
        own = root(fill.account) == income
        fetched = priced = sum((part.units * leg.price.number for leg, part in sold if leg.price), Decimal(0))
        if unpriced := any(leg.price is None for leg, _ in sold):
            beyond = max(plain, Decimal(0))
            if gap > (2 * beyond if own else beyond):
                beyond = gap
            elif gap < 0 and (gains or not own):
                beyond += gap  # The leg given no amount gave those up, and was not the gains leg.
            fetched = seen - plain + beyond
        fetched = fetched.quantize(cents)
        short = (fetched - seen).quantize(cents)
        short = short if abs(short) * 10**6 > fetched else Decimal(0)
        cost = sum((part.units * part.cost.number for _, part in sold), Decimal(0))
        gain = fetched - cost
        booked = sum((leg.units.number for leg in gains), Decimal(0))
        main = max(gains, key=lambda leg: abs(leg.units.number)).account if gains else None
        if all(2 * abs(booked + made) > abs(made) for made in (gain, each * out - cost)):
            main = None  # The gain is not among them: a rebate, say.
        rebates = sum((leg.units.number for leg in gains if leg.account != main), Decimal(0))
        if main and unpriced:
            # The gain is stated in money and gives the price, unless that
            # leaves the leg with no amount a cost below zero, or such income.
            left = cost - booked - seen
            fits = (left < 0) is own or root(fill.account) not in (income, expenses)
            if not left or (fits and abs(left) * 10**6 > fetched):
                gain, short, rebates = rebates - booked, left, Decimal(0)
                fetched = cost + gain
        said = ""
        if unpriced or not (own or main or not gain):
            legs: dict[Any, list[Any]] = {}  # each posting that sells: its account, units, lot and price
            typed = {leg.meta["lineno"]: leg for leg in getattr(written.get(_meta_location(entry)), "postings", ())}
            for leg, part in sold:
                line, key, spec = leg.meta["lineno"], len(legs), _lot_spec(part.cost)
                if line in typed and typed[line].cost and _names_no_lot(typed[line].cost) and not (into or apart):
                    held, number, method = (
                        held_in(part.account, currency, cost_in),
                        -typed[line].units.number,
                        booking(part.account),
                    )
                    if _lots_to_sell(held, number, method)[0] == [(number, "{}")]:
                        key, spec = -line, "{}"
                    else:
                        said = (
                            f" {method.name} booking matches {{}} only to {_empty_cost_matches(method)}, and "
                            f"{part.account} holds {len(held)} {currency} lots."
                        )
                price = _loaded_price(leg) if leg.price else ""
                legs.setdefault(key, [part.account, Decimal(0), spec, price])[1] += part.units
            open_units = [units for _, units, _, price in legs.values() if not price]
            total = max((fetched - priced).quantize(cents), cents)
            prices = iter(_sale_prices(open_units, total, cost_in) if open_units else ())
            sales = [leg_of(entry, currency, account, -units) for account, units, _, _ in legs.values()]
            specs = {id(sale): spec for sale, (_, _, spec, _) in zip(sales, legs.values(), strict=True)}
            beside = [_leg_at_cost(leg) for leg in (*apart, *_move_legs(away, into))]
            if main or not own:
                amounts = [(short, cost_in)] if short else []
                amounts += [(leg.units.number, leg.units.currency) for leg in others]
                beside += [f"{fill.account} {format(_to_cents(number), 'f')} {name}" for number, name in amounts]
            said += " " + _sale_hint(
                entry,
                sales,
                lambda sale, _: SaleLots([(-sale.units.number, specs[id(sale)])]),
                income=income,
                gains=main or (fill.account if own else None),
                prices=[price or next(prices) for _, _, _, price in legs.values()],
                beside=beside,
            )
            if main or not own:
                if not amounts:
                    said += f" Nothing is then left for {fill.account}: leave it out."
                return said + left_for("The gains leg", _to_cents((-gain - rebates).quantize(cents)), cost_in, [])
        said += left_for(fill.account, _to_cents((short - gain - booked).quantize(cents)), cost_in, others)
        if own and not main and short * 10**4 > fetched:
            fee = shlex.quote(f"{expenses}:Fees {format(short, 'f')} {cost_in}")
            said += (
                f" That is {format(short, 'f')} {cost_in} less than the gain at the sale's price: for a fee, add {fee}."
            )
        return said

    def stated_twice(entry: Any, currency: str, *, unfound: bool = False) -> _UncostedMove | None:
        # The refusal of a purchase or sale stated by its cost and again by
        # what its cash is quoted in, where the leg given no amount took both.
        # It has to take most of each: another posting may pay for the lot, or
        # take the units the cash bought, and leave it only a difference. An
        # asset account may pay for the lot and take units of its own, bought
        # apart: it did where it took a tenth more than the lot, or, holding
        # such units already, a tenth fewer. What a sale leaves is judged by
        # its price, not by its cost, and without the gain (w1/711). `unfound`
        # says the load found no lot for it (`as_loaded`).
        group, quoted = trade(entry, currency)
        fill = next((leg for leg in group if leg.meta.get("__automatic__")), None)
        if fill is None:
            return None
        fills = [leg for leg in _fills(entry) if leg.meta["lineno"] == fill.meta["lineno"]]
        costed = [leg for leg in entry.postings if isinstance(leg.cost, Cost) and leg.units.currency == currency]
        for cost_in, way in itertools.product(dict.fromkeys(leg.cost.currency for leg in costed), (1, -1)):
            lot = [leg for leg in costed if leg.cost.currency == cost_in]
            paying, parts = list(quoted), [(leg, leg.units.number, leg.cost.number) for leg in lot]
            net = nets([leg for leg in group if leg is not fill])
            spare = [leg_of(entry, currency, account, number) for account, number in net.items() if number]
            if way < 0:
                # A sale leaves out units the entry moves at a cost, and those
                # with none that one other posting balances: a deal of its own.
                parts = [(leg, -part.units, leg.cost.number) for leg, part in _sold_and_moved(lot, Decimal(0))[0]]
                spare, paying = _unmatched(spare, quoted)
                if any(get_weight(leg).number < 0 for leg in paying):  # type: ignore[no-untyped-call]
                    continue  # Units it buys as well, not told apart.
            cash = [leg for leg in paying if leg.cost is None and leg.units.currency == cost_in]
            owed = sum((leg.units.number for leg in fills if leg.units.currency == cost_in), Decimal(0))
            count = sum((number for _, number, _ in parts), Decimal(0))
            cost = sum((number * each for _, number, each in parts), Decimal(0))
            paid = -sum((leg.units.number for leg in cash), Decimal(0))
            coin = -sum((get_weight(leg).number for leg in cash), Decimal(0))  # type: ignore[no-untyped-call]
            if min(way * count, way * paid, way * coin) <= 0:
                continue
            value, gains = cost, []
            if sale := way < 0 and any(sells(leg) for leg, _, _ in parts):
                value = sum((n * (leg.price.number if leg.price else paid / coin) for leg, n, _ in parts), Decimal(0))
                gains = [leg for leg in entry.postings if books_gain(leg, cost_in)]
            booked = sum((leg.units.number for leg in gains), Decimal(0))
            plain = -(cost + owed + booked)  # What the other postings take in that currency.
            if (
                way * value <= 0
                or 2 * way * (value + plain) <= min(way * value, way * paid)
                or 2 * way * fill.units.number <= min(way * count, way * coin)
            ):
                continue
            more, most = way * (fill.units.number - count), way * count
            if root(fill.account) == assets and 10 * (abs(more) if known(fill.account, currency) else more) > most:
                continue
            into: list[tuple[str, Decimal]] = []
            others = [leg for leg in fills if leg.units.currency not in (currency, cost_in)]
            if way < 0:
                arrived = [leg for leg in spare if leg.units.number > 0 and root(leg.account) == assets]
                over = sum((leg.units.number for leg in spare), Decimal(0))
                last = next((leg for leg in spare if round(leg.units.number - over - count + coin, 12) == 0), None)
                last = last if last in arrived or known(fill.account, currency) else None
                if not over:
                    spare = []  # They balance without the sale.
                elif last and root(fill.account) not in (income, expenses):
                    # The others balance: its units came from, or went to, the account given no amount.
                    others = [*others, leg_of(entry, currency, fill.account, -last.units.number)]
                    spare = [leg for leg in spare if leg is not last]
                elif sale and any(leg.price is None for leg, _, _ in parts):
                    # Units that arrive in another asset account take their lot along, as in a payment (w1/703).
                    into = [(leg.account, leg.units.number) for leg in arrived]
                    spare = [leg for leg in spare if leg not in arrived]
            rest = sum((leg.units.number for leg in spare), Decimal(0))
            worth: Decimal | None = Decimal(0)
            received: list[Any] = []
            if not spare and len(cash) == len(paying):
                form = _drop_price([_leg_at_cost(leg) for leg in cash], currency, cost_in)
                form = f"{form[0].upper()}{form[1:]}."
            else:
                # Units with neither a cost nor a price beside the lot are worth what the cash paid for each.
                worth = paid * rest / coin if len(cash) == len(paying) else Decimal(0)
                worth = _to_cents(worth.quantize(Decimal(1).scaleb(min(_exponent(paid), -2)))) or None
                form, received = costs(entry, currency, spare, cost_in, worth, quoted=paying)
            if sale:
                form += resold(entry, lot, into, fill, (-paid, -coin, paying), (rest, worth), plain, gains, others)
            elif worth is None:
                form += f" {_keep_others(fill.account)} Leave {fill.account} out if nothing is left for it."
            else:
                left = _to_cents(owed + paid - worth)
                form += left_for(fill.account, left, cost_in, others)
                if left > 0 and way > 0 and root(fill.account) == income:
                    form += f" {_cost_not_income(fill.account, expenses)}"
            took = [f"{format(fill.units.number, 'f')} {currency}"]
            took += [f"{format(_to_cents(owed), 'f')} {cost_in}"] if owed else []
            did = (
                f"balanced it by filling {fill.account}, which was given no amount, with "
                f"{'both: ' if owed else ''}{' and '.join(took)}"
            )
            if unfound:
                did = f"reads the {{}} of a sale with no price as a cost in {currency}, which no lot has"
            why = _STATED_TWICE.format(
                currency=currency,
                account=" and ".join(dict.fromkeys(leg.account for leg in lot if way > 0 or leg.units.number < 0)),
                moves="takes in" if way > 0 else "gives up",
                cost=cost_in,
                deal="purchase" if way > 0 else "sale",
                did=did,
            )
            kept = [leg for leg in quoted if leg.cost is None]
            carried = _move_legs(_sold_and_moved(lot, sum((n for _, n in into), Decimal(0)))[1], into) if into else []
            taken = [leg for leg in carried if leg.units.number > 0]
            postings = (*received, *taken, *kept, *beside(entry, currency))
            return _UncostedMove(entry, cash[0], (), postings, form, why, given=(cost_in,), sale=way < 0)
        return None

    def receives(entry: Any, currency: str) -> _UncostedMove | None:
        # The refusal of an entry that takes units in with no cost beside
        # their account's lots; None when it is written as before.
        group, quoted = moves[id(entry)][2][currency]
        net = {account: number for account, number in nets(group).items() if number}
        units = sum(net.values(), Decimal(0))
        into = [(account, number) for account, number in net.items() if number > 0 and root(account) == assets]
        if units <= 0 or any(short(account, currency) for account, _ in into):
            return None
        held = {
            account: [lot.cost.currency for lot in lots.get((account, currency), ()) if lot.units.number > 0]
            for account, _ in into
            if booking(account) is not Booking.NONE
        }
        # Lots another account gives up keep their cost, as in a move
        # (w1/696). Units it holds with none, and income in the coin, may
        # arrive with none too: only those beyond them were bought (w1/709).
        notes: list[str] = []
        given_up = gives(entry, currency, [leg for leg in group if root(leg.account) == assets], notes, "go")
        sent = [lot for lot in given_up if lot.cost is not None]
        if not sent and sum(number for account, number in net.items() if number < 0 or held.get(account)) <= 0:
            return None
        spent = [(account, number) for account, number in net.items() if number > 0 and root(account) != assets]
        moved = _move_legs(sent, [*into, *spent])
        carried = nets(moved)
        costed_in = [*(name for names in held.values() for name in names), *(lot.cost.currency for lot in sent)]
        given = tuple(dict.fromkeys(leg.units.currency for leg in quoted))
        total = None
        if len(given) == 1 and given[0] in costed_in:
            total = -sum((leg.units.number for leg in quoted), Decimal(0))
            if total <= 0:
                return None  # Nothing paid in all: no cost could balance it.
        cost_in = given[0] if total else next((name for name in costed_in if name == operating), costed_in[0])
        free = [leg_of(entry, currency, lot.account, -lot.units) for lot in given_up if lot.cost is None]
        free += [
            leg_of(entry, currency, account, number)
            for account, number in net.items()
            if number < 0 and (root(account) != assets or not given_up)
        ]
        if any(short(account, currency) for account, number in carried.items() if number > 0) or any(
            booking(leg.account) is Booking.AVERAGE and any(lots.get((leg.account, currency), ())) for leg in free
        ):
            return None  # No lot a posting could take, or match.
        # Each account's units with no lot, at what the purchase cost. An
        # account gives up no more than it holds, so no more than that arrives.
        left = units - sum((leg.units.number for leg in free), Decimal(0))
        bought: list[Any] = []
        for account, number in [*into, *spent]:
            count = min(number - carried.get(account, Decimal(0)), left)
            left -= count
            if count:
                bought.append(leg_of(entry, currency, account, count))
        what = "the units bought beside it" if sent else "a purchase"
        form, received = costs(entry, currency, [*bought, *free], cost_in, total, moved=carried, what=what)
        if sent:
            if not any(number > 0 and root(account) == assets for account, number in carried.items()):
                notes.append(_GIVEN_AT_COST)
            form = " ".join([_transfer_form(moved), *notes, form])
        # Past what a unit price rounds to: a fee typed beside the units it was taken out of.
        off = abs(round(units + sum(get_weight(leg).number for leg in quoted), 12))  # type: ignore[no-untyped-call]
        if len(net) > len(into) and 2 * off >= Decimal(1).scaleb(min(_exponent(leg.units.number) for leg in group)):
            form += (
                f" The {currency} that arrives and the {currency} paid for differ by {format(off.normalize(), 'f')}, "
                "which Beancount's tolerance hides: a fee taken out of what was bought leaves fewer units to receive."
            )
        posting = next(
            leg
            for leg in group
            if (
                leg.account in carried and leg.units.number < 0
                if sent
                else held.get(leg.account) and leg.units.number > 0
            )
        )
        taking = tuple(account for account, number in carried.items() if number > 0)
        fill = next((leg.account for leg in group if leg.meta.get("__automatic__")), "")
        if root(fill) == income and net.get(fill, 0) > 0 and all(leg.units.number >= 0 for leg in _fills(entry)):
            form += f" {_cost_not_income(fill, expenses)}"
        others = beside(entry, currency)
        if others:
            filled = next((leg.account for leg in others if (leg.meta or {}).get("__automatic__")), None)
            form += f" {_keep_others(filled)}"
        kept = [leg for leg in quoted if leg.cost is None]
        postings = (*moved, *received, *kept, *others)
        return _UncostedMove(entry, posting, taking, postings, form, given=given)

    def judge(entry: Any) -> _UncostedMove | None:
        # The entry's refusal, for every commodity it moves so; None when it is written as before.
        legs: list[Any] = []
        notes: list[str] = []
        moved: dict[str, tuple[str, ...]] = {}  # each commodity, and the accounts that take it in
        reduced: set[tuple[str, str]] = set()
        carried, payments, receipts = moves[id(entry)]
        for currency, group in carried.items():
            into = takes(entry, currency, group)
            given = gives(entry, currency, group, notes) if into else []
            if not given:
                continue
            moved[currency] = tuple(account for account, _ in into)
            reduced |= {(lot.account, currency) for lot in given if lot.cost is not None}
            legs += _move_legs(given, into)
            if out := -sum(leg.units.number for leg in group):
                notes.append(
                    f"The {currency} that leaves and the {currency} that arrives differ by {format(abs(out), 'f')}, "
                    "which Beancount's tolerance hides here but not at cost: give both sides the same units, a fee "
                    "in a posting of its own."
                )
        if moved:
            if not any(root(account) == assets for accounts in moved.values() for account in accounts):
                notes.append(_GIVEN_AT_COST)
            notes.insert(0, _transfer_form(legs))
        bought: dict[str, tuple[str, ...]] = {}  # each commodity paid with, and what it buys
        for currency, (_, quoted) in payments.items():
            said: list[str] = []
            if not (given_up := pays(entry, currency, said)):
                continue
            bought[currency] = tuple(dict.fromkeys(leg.units.currency for leg in quoted))
            reduced |= {(leg.account, currency) for leg in given_up if leg.cost is not None and leg.units.number < 0}
            legs += given_up
            notes += said
        if not reduced:
            if _meta_location(entry) in refused:
                return None
            found = (
                stated_twice(entry, currency) or (receives(entry, currency) if currency in receipts else None)
                for currency in (*receipts, *payments)
            )
            return next((move for move in found if move is not None), None)
        kept = [
            leg
            for leg in entry.postings
            if leg.cost is not None
            or leg.price is not None
            or getattr(leg.units, "currency", None) not in {*moved, *bought}
        ]
        others = kept
        filled: list[Any] = []
        if bought:
            # The form has what the units buy, at a cost no later row can name
            # yet, and leaves only the gains leg without an amount.
            priced = {id(leg) for currency in bought for leg in payments[currency][1]}
            fills = {id(leg) for leg in _fills(entry)}
            filled = [leg for leg in kept if id(leg) in fills]
            others = [leg for leg in kept if id(leg) not in priced | fills]
            kept = [leg for leg in kept if id(leg) not in priced or leg.cost is None]
        if others:
            notes.append(
                _keep_others(next((leg.account for leg in others if (leg.meta or {}).get("__automatic__")), None))
            )
        if filled and root(filled[0].account) != income:
            amounts = " and ".join(shlex.quote(_leg_at_cost(leg)) for leg in filled)
            notes.append(f"Only the gains leg goes without an amount, so write {amounts}.")
        posting = next(
            leg
            for group in (*carried.values(), *(group for group, _ in payments.values()))
            for leg in group
            if leg.units.number < 0 and (leg.account, leg.units.currency) in reduced
        )
        taking = moved.get(posting.units.currency, ())
        return _UncostedMove(entry, posting, taking, (*legs, *kept), " ".join(notes), bought=bought)

    refilled: list[Any] = []

    def unbooked(entry: Any) -> bool:
        place = _meta_location(entry)
        return place in asked and (place in failed or fills_from_others(entry, asked[place]))

    def find(entry: Any, standing: _Lots) -> _UncostedMove | None:
        # The entry's refusal, by the lots there and by why the load found none among those `standing` in their place.
        place = _meta_location(entry)
        move = None
        unfound = unbooked(entry)
        # A posting given no amount takes the old units too, where they have no cost (w1/705), and a `{}` may take
        # another lot than the one whose date the new units have (w1/798).
        if place in asked:
            booked = {(leg.meta or {}).get("lineno"): leg.cost for leg in entry.postings if isinstance(leg.cost, Cost)}
            written_as = (
                asked[place],
                booked,
                lambda account, currency: Inventory(standing.get((account, currency), lots.get((account, currency)))),
                lambda account, currency: Inventory(lots.get((account, currency))),
                short,
                booking,
            )
            if unfound:
                move = _unfound_move(*written_as, assets=assets, income=income, expenses=expenses)
                move = move or _unfound_split(
                    *written_as, income=income, expenses=expenses, operating=None if place in failed else operating
                )
            move = move or _unfound_exchange(
                *written_as,
                income=income,
                expenses=expenses,
                gains=gains,
                was_held=was_held,
                loaded=place not in failed,
                stated=not (unfound or _fills(entry)),
            )
            if move is None and place in failed and (sale := as_loaded(asked[place])) is not None:
                moves[id(sale)] = moving(sale)
                refilled.append(sale)  # Kept, so that no later entry gets its id.
                quoted_in = itertools.chain(*moves[id(sale)][1:])
                move = next((twice for name in quoted_in if (twice := stated_twice(sale, name, unfound=True))), None)
            if move is None and asked[place] is entry:
                return None
        if move is None and any(moves.get(id(entry), ())):
            move = judge(entry)
        return move

    def on_other_lots(entry: Any, left: _Lots) -> _UncostedMove | None:
        standing = {key: lots.get(key, Inventory()) for key in left}
        lots.update(left)
        try:
            return find(entry, standing)
        finally:
            lots.update(standing)

    # Booking drops a transaction it cannot file under a currency, so one
    # asked about may be missing: it stands where it would have loaded.
    loaded = {_meta_location(entry) for entry in entries if isinstance(entry, Transaction)} if asked else set()
    missing = sorted((entry for place, entry in asked.items() if place not in loaded), key=entry_sortkey)
    found: list[_UncostedMove] = []
    for entry in heapq.merge(entries, missing, key=entry_sortkey) if missing else entries:
        if isinstance(entry, Open):
            opened[entry.account] = entry
        if not isinstance(entry, Transaction):
            continue
        postings: Iterable[Any] = entry.postings
        if (move := find(entry, {})) is not None and imported and move.booked:
            found.append(move)
        elif move is not None:
            found.append(told(move, partial(on_other_lots, entry)))
            postings = move.postings
        elif asked.get(_meta_location(entry)) is entry and (unbooked(entry) or _fills(entry)):
            continue
        for leg in postings:
            key = (leg.account, getattr(leg.units, "currency", ""))
            if key not in watched or not isinstance(getattr(leg.units, "number", None), Decimal):
                continue
            if isinstance(leg.cost, Cost):
                lots.setdefault(key, Inventory()).add_amount(leg.units, leg.cost)
                if leg.units.number > 0:
                    costed.add((*key, *leg.cost[:3]))
            elif leg.cost is None:
                uncosted[key] = uncosted.get(key, Decimal(0)) + leg.units.number
    return found
