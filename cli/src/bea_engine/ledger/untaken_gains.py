"""A sale at a price whose gain no posting takes, so that Beancount leaves it in the account given no amount (w1/799).

A lot weighs at its cost, whatever its price. `-4 VTI {} @ 250.00 USD` of a lot at 200.00 USD beside `Assets:Cash` with
no amount puts 800.00 USD in the bank: the sale brought in 1000.00 USD, `bea check` passes, and only the report of
capital gains reads the price. The same of a loss, and of a short bought back.

An entry of this shape may be right, so what is refused is only money: an account that takes the cash of trades, by its
name or by what the ledger does with it, gets units times price less what the other postings take. Nothing is said where

- a posting takes the gain, or it and others together, under any root, or one that a plugin adds;
- the amount left to fill is that of an income, an equity or an expense account that takes the units at their cost;
- the price is the cost, or rounded from it;
- the units go on at their cost: to another account, or into shares that keep the date of the lot.

Between the two, where the price may be there only to be read (units handed to a company or a friend at their cost, an
option assigned for nothing with its premium in the cost of the shares, a gain in the account of the fees), the entry is
written and `bea` says what it would be as a sale. An import is only told of any of them.
"""

from __future__ import annotations

import itertools
import re
import shlex
from collections import defaultdict
from collections.abc import Collection, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal, localcontext
from functools import cached_property, partial
from typing import TYPE_CHECKING, Any, NamedTuple

from bea_engine.ledger import unheld_lots
from bea_engine.ledger.entry_places import _meta_location, _posting_order
from bea_engine.ledger.held_units import LedgerHoldings
from bea_engine.ledger.lot_moves import _stated_cost
from bea_engine.ledger.lot_specs import (
    MovedLot,
    _cost_terms,
    _exponent,
    _lot_spec,
    _move_legs,
    _to_cents,
    _transfer_form,
)
from bea_engine.ledger.own_units import closed_up
from bea_engine.ledger.sale_forms import Fetched
from bea_engine.ledger.uncosted_covers import NO_GAINS, _gains_account, is_named, lots_closed
from bea_engine.ledger.uncosted_legs import _keep_others
from bea_engine.ledger.unopened_shorts import _is_option

if TYPE_CHECKING:
    from bea_engine.ledger.proposal import Proposal

#: The most that the rounding of a price is held to come to, in the last digit its money is kept to, as in `rounding`.
_MOST_ROUNDING = 50

#: How many sales a message lists, and how many amounts are added up in every way there is.
_NAMED = 3
_SUMMED = 10

#: What a gain may be more than what is typed of it, for a fee or a tax that is taken off it first: the most of what
#: the sale brought, of the gain, and in the last digit of its money, 10.00 USD.
_OFF_PROCEEDS = Decimal("0.05")
_OFF_GAIN = Decimal("0.35")
_OFF_STEPS = 1000

#: The words that an account of money is called by, a debt that a sale may pay, and what is no money whatever else its
#: name says.
_CASH = re.compile(r"cash|bank|check|cheq|saving|settle|sweep|money|giro|wallet|paypal|venmo", re.IGNORECASE)
_DEBT = re.compile(r"card|credit|margin|visa|amex|mastercard|loan|mortgage|overdraft", re.IGNORECASE)
_NO_CASH = re.compile(r"receivable|owed|llc|partner|trust|venture|clearing|suspense", re.IGNORECASE)
#: Those of an account that takes gains, under any root, of one that holds them, and of one for what a sale costs.
_TAKES_GAINS = re.compile(r"gain|loss|p&l|pnl|profit|capital|trading|invest|realized|write-?off|impair", re.IGNORECASE)
_HOLDS_GAINS = re.compile(r"gain|unreal|deferred|revaluation|valuation|suspense", re.IGNORECASE)
_BOOKS_GAINS = re.compile(r"gain|loss|p&l|pnl|profit|realized", re.IGNORECASE)
_INTEREST = re.compile(r"interest|coupon|discount|accret|amorti[sz]", re.IGNORECASE)
_FEES = re.compile(r"fee|commission|brokerage|charge|tax", re.IGNORECASE)

#: The price at the end of a posting.
_PRICE = re.compile(r'\s*@@?[^@"}]*$')


@dataclass(frozen=True)
class Untaken:
    """A transaction that the write adds whose sales have a gain that no posting takes."""

    entry: Any  # as loaded
    posting: Any  # the first of the sales, as written
    number: int  # its place in the transaction, from 1
    leg: str
    tail: str  # what is wrong, after the leg
    hint: str  # how to write it
    is_money: bool  # what Beancount filled is money, so that nothing else can be meant

    @property
    def note(self) -> str:
        return f"{shlex.quote(self.leg)} {self.tail} {self.hint}"


class Blank(NamedTuple):
    """The posting of a sale that was given no amount, as the form of the sale has it."""

    gains: str | None = None  # an income account, which stays as it is, or the one that was given the gain
    cash: str | None = None  # any other: the income posting takes the rest, so it needs its amount
    paid: Sequence[str] | None = None  # it with that amount, in each currency, where the prices say it


class _Missing(NamedTuple):
    """That no posting takes a gain."""

    is_money: bool
    otherwise: str = ""  # what to write where the entry was no such sale


class _Closed(NamedTuple):
    """A posting that closes lots, or a short, at a price."""

    posting: Any  # as written
    lots: tuple[Any, ...]  # as booked, less what goes on at its cost
    total: Decimal  # what it is worth at that price, with the sign of its units
    price: tuple[str, Decimal, str]
    moved: tuple[Any, ...] = ()  # what goes on

    @property
    def commodity(self) -> str:
        return str(self.posting.units.currency)

    @property
    def currency(self) -> str:
        return self.price[2]

    @property
    def cost(self) -> Decimal:
        return _weight(self.lots)

    @property
    def gain(self) -> Decimal:
        return self.cost - self.total

    @property
    def rounding(self) -> Decimal:
        """How far the digits of the price and of the units, as typed, can put the total off."""
        units: Decimal = abs(self.posting.units.number)
        sign, number, _ = self.price
        if sign == "@@":
            return Decimal(0)
        finest = abs(number).scaleb(_exponent(units)) if _exponent(units) < 0 else Decimal(0)
        return max(units.scaleb(_exponent(number)), finest) / 2

    @property
    def is_at_cost(self) -> bool:
        """Whether the price is the cost, or one of the two rounded to the other."""
        if self.price[0] == "@@":
            return abs(self.gain) <= _step(self.currency)
        return all(unheld_lots._same_rate(lot.cost.number, self.price[1]) for lot in self.lots)

    @property
    def is_option_for_nothing(self) -> bool:
        return not self.total and _is_option(self.commodity)


def _weight(legs: Iterable[Any]) -> Decimal:
    """What booked postings weigh at their cost."""
    return sum((leg.units.number * leg.cost.number for leg in legs), Decimal(0))


def _units_of(lots: Iterable[Any]) -> Decimal:
    return sum((lot.units.number for lot in lots), Decimal(0))


def _step(currency: str) -> Decimal:
    """The last digit's worth of an amount of money: a cent, a yen."""
    return Decimal(1).scaleb(-LedgerHoldings._places(currency))


def _as_typed(proposal: Proposal, entry: Any) -> Any | None:
    """A transaction as written. One that the load dropped, or that is typed anew for a form, is that already."""
    if _blank(entry) is not None:
        return entry
    return proposal.typed_entry(entry) if proposal.own(entry) else proposal.written_at(entry.meta)


def _blank(typed: Any) -> Any | None:
    """The posting given no amount."""
    return next((leg for leg in typed.postings if not unheld_lots._states_units(leg)), None)


def _priced(proposal: Proposal, posting: Any) -> tuple[Decimal, tuple[str, Decimal, str]] | None:
    """What a posting as written is worth at its price, with the sign of its units, and that price."""
    price = posting.price
    if not isinstance(getattr(price, "number", None), Decimal) or not isinstance(price.currency, str):
        return None
    sign, number, currency = proposal.written_price(posting)
    units = posting.units.number
    return (number.copy_sign(units) if sign == "@@" else units * number), (sign, number, currency)


def _closes(proposal: Proposal, entry: Any, legs: Iterable[Any], posting: Any) -> bool:
    """Whether a posting at a cost closes what its account holds, or gives up a part of what the entry, with its `legs`
    as written, brings in."""
    account, commodity, units = posting.account, posting.units.currency, posting.units.number
    if any(lot.units.number * units < 0 for lot in proposal.holding(entry, account, commodity)):
        return True
    each = _cost_terms(posting.cost, posting.units)[:2]
    return units < 0 and any(
        leg.account == account
        and leg.cost is not None
        and unheld_lots._units(leg) >= -units
        and leg.units.currency == commodity
        and _cost_terms(leg.cost, leg.units)[:2] == each
        for leg in legs
    )


def _booked(entry: Any) -> dict[Any, list[Any]]:
    """The postings of a loaded transaction that move a lot, by their lines."""
    lots: dict[Any, list[Any]] = defaultdict(list)
    for leg in unheld_lots._costed(entry):
        lots[unheld_lots._line(leg)].append(leg)
    return lots


def _money_text(number: Decimal, currency: str, step: Decimal | None = None) -> str:
    """An amount as its currency is written."""
    with localcontext(prec=100):
        number = number.quantize(step or _step(currency), rounding=ROUND_HALF_UP)
    return f"{format(_to_cents(number), 'f')} {currency}"


def _amounts(numbers: Mapping[str, Decimal]) -> str:
    return unheld_lots._and([_money_text(number, currency) for currency, number in numbers.items()])


def _written_as(typed: Any, blank: Any, amounts: Mapping[str, Decimal]) -> list[str]:
    """The posting given no amount with one, in each currency of `amounts` that it gets something of: to the cent, or
    finer where the entry types its money finer."""
    written = []
    for currency, number in amounts.items():
        money = [
            _exponent(leg.units.number)
            for leg in typed.postings
            if unheld_lots._states_units(leg)
            and leg.cost is None
            and leg.price is None
            and leg.units.currency == currency
        ]
        step = min(_step(currency), Decimal(1).scaleb(min(money, default=0)))
        if abs(number) >= step / 2:
            written.append(f"{blank.account} {_money_text(number, currency, step)}")
    return written


def blank_of(
    proposal: Proposal, entry: Any, sales: Collection[Any], apart: Mapping[str, Decimal] | None = None
) -> Blank:
    """The posting given no amount of an entry whose postings `sales` are told the form of a sale. `apart` is what those
    of their units bring that the form leaves to another transaction, by currency (w1/797)."""
    if (typed := _as_typed(proposal, entry)) is None or (blank := _blank(typed)) is None:
        return Blank()
    if takes_the_rest(proposal, blank):
        return Blank(gains=blank.account)
    # What takes the gain is left with no amount in its turn.
    taker = next((leg for leg in typed.postings if leg is not blank and _is_gain(proposal, leg)), None)
    others = [leg for leg in typed.postings if leg is not blank and leg is not taker]
    amounts = _at_prices(proposal, entry, others, {unheld_lots._line(sale) for sale in sales})
    for currency, number in (apart or {}).items():
        if amounts is not None:
            amounts[currency] = amounts.get(currency, Decimal(0)) - number
    paid = None if amounts is None else _written_as(typed, blank, amounts)
    return Blank(gains=taker and taker.account, cash=blank.account, paid=paid)


def fetched(proposal: Proposal, entry: Any, sales: Collection[Any]) -> Fetched:
    """What the other postings of `entry` say that its postings `sales` went for: units that name no lot yet (w1/797).

    That is the money that came in, less what came in for something else. An income posting is such other income, or it
    takes the gain: the one with no amount does, or else one that is named for it or that the ledger books its gains to,
    and what is named for a dividend, a coupon or the like never does. Of any other nothing says which it is:
    `Income:Bank -225.00 USD` beside a CD may be the interest or the gain.

    Nor is the price known where another posting gives up a lot and does not say for how much, or where the one with no
    amount gets some of the money.
    """
    if (typed := _as_typed(proposal, entry)) is None:
        return Fetched()
    lines, blank = {unheld_lots._line(sale) for sale in sales}, _blank(typed)
    beside = [leg for leg in typed.postings if unheld_lots._line(leg) not in lines]
    others = [leg for leg in beside if unheld_lots._states_units(leg)]
    blanks = [leg for leg in beside if not unheld_lots._states_units(leg)]
    if len(blanks) > 1 and not all(_may_take(proposal, leg) for leg in blanks):
        return Fetched()
    may_take = [leg for leg in others if _may_take(proposal, leg)]
    income = [leg for leg in may_take if leg.units.number]
    named = [leg for leg in income if _is_named_for_gains(proposal, leg)]
    used = proposal.used_for_gains
    weigh = partial(_fetched, proposal, entry, typed, sales, others)
    # What is given no amount, or 0, is there to take what is left.
    empty = [leg for leg in (blank, *may_take) if leg is not None and not unheld_lots._units(leg)]
    if empty and _may_take(proposal, empty[0]):
        gains = empty[0].account
        is_for_gains = _is_named_for_gains(proposal, empty[0]) or gains in used
        return Fetched(gains=gains) if named and not is_for_gains else weigh(named, gains)
    takers = named or [leg for leg in income if leg.account in used]
    if blank is not None:
        sold = weigh(income, None) if unheld_lots._root(blank.account) == proposal.expenses else Fetched()
        if sold.total and _is_same(sold.total, -sum(leg.units.number for leg in income)):
            return sold  # Goods, whose income is what they sold for and whose expense what they cost.
        return Fetched(gains=next((leg.account for leg in (*empty[1:], *takers)), None))
    if takers or not income:
        return weigh(takers, takers[0].account if takers else None)
    return Fetched(is_even=weigh([], None).is_even)


def _fetched(
    proposal: Proposal,
    entry: Any,
    typed: Any,
    sales: Collection[Any],
    others: Iterable[Any],
    gain: Collection[Any],
    gains: str | None,
) -> Fetched:
    """`fetched`, where of the `others` as written the postings `gain` are the gain, which the account `gains` takes."""
    booked = _booked(entry)
    came: dict[str, Decimal] = defaultdict(Decimal)
    weighed: dict[str, Decimal] = defaultdict(Decimal)
    is_shared = is_open = False
    for leg in others:
        worth, weight = _worth(proposal, entry, typed, leg, booked), _weighed(proposal, entry, leg, booked)
        if worth is None:
            return Fetched(gains=gains)
        is_shared = is_shared or worth != weight
        if weight is None:
            is_open = True  # a lot that Beancount has yet to find
        else:
            weighed[weight[1]] += weight[0]
        if not any(leg is own for own in gain):
            came[worth[1]] += worth[0]
    # The units themselves, all of them, are no money: a trading account takes them in.
    left = {
        currency: number
        for currency, number in came.items()
        if number and number != -sum(sale.units.number for sale in sales if sale.units.currency == currency)
    }
    if len(left) > 1:
        return Fetched(gains=gains)
    if not left:
        return Fetched(Decimal(0), gains=gains, is_shared=is_shared)
    ((currency, total),) = left.items()
    # What other units went for may have more digits than the money that was paid.
    paid = [leg for leg in others if leg.cost is None and leg.price is None]
    finest = min((_exponent(leg.units.number) for leg in paid), default=0)
    step = min(_step(currency), Decimal(1).scaleb(finest))
    is_even = False
    blanks = [leg.account for leg in typed.postings if not unheld_lots._states_units(leg)]
    if not (gain or is_open) and len(sales) == 1 and blanks in ([], [gains]):
        cost = _cost_of(proposal, entry, sales, currency)
        off = any(number for name, number in weighed.items() if name != currency)
        is_even = cost is not None and not off and _is_same(total, cost) and _is_same(weighed[currency], cost)
    if _exponent(total) < _exponent(step):
        total = total.quantize(step, rounding=ROUND_HALF_UP)
    return Fetched(_to_cents(total), currency, gains, is_even, is_shared)


def _is_same(one: Decimal, other: Decimal) -> bool:
    """Whether two amounts are the same but for the 28 digits of a cost per unit."""
    return abs(one - other) < Decimal("1e-9")


def _worth(
    proposal: Proposal, entry: Any, typed: Any, posting: Any, booked: Mapping[Any, Sequence[Any]]
) -> tuple[Decimal, str] | None:
    """What a posting as written is worth: units that close a lot, or a short, at their price, and any others at what
    they cost, as those that only go on to another account. None where it leaves that open."""
    if posting.cost is None or not _closes(proposal, entry, typed.postings, posting):
        return _weighed(proposal, entry, posting, booked)
    if (priced := _priced(proposal, posting)) is not None:
        return priced[0], priced[1][2]
    moved = [
        leg
        for leg in typed.postings
        if leg.cost is not None and unheld_lots._states_units(leg) and leg.units.currency == posting.units.currency
    ]
    goes_on = not any(leg.price is not None for leg in moved) and not sum(map(unheld_lots._units, moved))
    return _weighed(proposal, entry, posting, booked) if goes_on else None


def _weighed(
    proposal: Proposal, entry: Any, posting: Any, booked: Mapping[Any, Sequence[Any]]
) -> tuple[Decimal, str] | None:
    """What Beancount weighs a posting as written at: its cost, or its price where it has none."""
    line, units = unheld_lots._line(posting), posting.units.number
    if posting.cost is not None:
        cost, currency = _stated_cost(posting), _cost_terms(posting.cost, posting.units)[1]
        if cost is not None and currency is not None:
            return cost[0].copy_sign(units), currency
        lots = booked.get(line)
        return (_weight(lots), lots[0].cost.currency) if lots else None
    if posting.price is not None:
        priced = _priced(proposal, posting)
        return None if priced is None else (priced[0], priced[1][2])
    # One typed with no currency has the one that Beancount gave it.
    loaded = next((leg for leg in entry.postings if line is not None and unheld_lots._line(leg) == line), posting)
    currency = getattr(loaded.units, "currency", None)
    return (units, currency) if isinstance(currency, str) else None


def _cost_of(proposal: Proposal, entry: Any, sales: Iterable[Any], currency: str) -> Decimal | None:
    """What the units that `sales` give up cost, by the lots that they are told, and below zero what those cost that
    they buy back; None where there are none to tell."""
    cost = Decimal(0)
    for sale in sales:
        units = sale.units.number
        lots = (proposal.lots_told if units < 0 else partial(lots_closed, proposal))(entry, sale, currency)
        if sum((lot.units for lot in lots), Decimal(0)) != abs(units):
            return None
        cost += sum((lot.units * lot.cost.number for lot in lots), Decimal(0)).copy_sign(-units)
    return cost


def takes_the_rest(proposal: Proposal, leg: Any) -> bool:
    """Whether a posting given no amount is one that takes what the others leave: income, or what is named for gains.
    Any other is money that a form writes."""
    return unheld_lots._root(leg.account) == proposal.income or _may_take(proposal, leg)


def _may_take(proposal: Proposal, leg: Any) -> bool:
    """Whether a posting as written may be there for the gain: any income but a dividend, a coupon and the like, or what
    is named for gains, also in another currency at its rate."""
    if leg.cost is not None:
        return False
    is_income = unheld_lots._root(leg.account) == proposal.income and not is_named(leg.account, NO_GAINS)
    return is_income or _is_named_for_gains(proposal, leg)


def _is_named_for_gains(proposal: Proposal, leg: Any) -> bool:
    """`_is_gain`, without the fees and the taxes of trades and the capital of an owner."""
    if not _is_gain(proposal, leg):
        return False
    is_income = unheld_lots._root(leg.account) == proposal.income
    return is_income or (is_named(leg.account, _BOOKS_GAINS) and not is_named(leg.account, _FEES))


def _is_gain(proposal: Proposal, leg: Any) -> bool:
    """Whether a posting as written is one that takes a gain, by its name."""
    if leg.cost is not None or not is_named(leg.account, _TAKES_GAINS) or is_named(leg.account, NO_GAINS):
        return False
    return unheld_lots._root(leg.account) in (proposal.income, proposal.equity, proposal.expenses)


def _at_prices(
    proposal: Proposal, entry: Any, others: Collection[Any], sales: Collection[Any]
) -> dict[str, Decimal] | None:
    """What the `others`, as written, leave for the posting given no amount, with each sale at its price; None where one
    leaves its price or its cost open, or may be the gain. `sales` are the lines of those that name no lot yet."""
    left: dict[str, Decimal] = defaultdict(Decimal)
    booked = _booked(entry)
    for leg in others:
        line, priced = unheld_lots._line(leg), _priced(proposal, leg)
        is_income = unheld_lots._root(leg.account) == proposal.income and unheld_lots._units(leg)
        if (line in sales and priced is None) or (is_income and not is_named(leg.account, NO_GAINS)):
            return None
        if priced is not None and (line in sales or leg.cost is None or _closes(proposal, entry, others, leg)):
            left[priced[1][2]] -= priced[0]
        elif leg.cost is None and unheld_lots._units(leg) < 0 and proposal.held_lots(entry, leg, None)[1]:
            return None  # Units that went for something the entry does not say (w1/797).
        elif leg.cost is None:
            left[leg.units.currency] -= leg.units.number
        elif line in booked:
            left[booked[line][0].cost.currency] -= _weight(booked[line])
        else:
            each, currency = _cost_terms(leg.cost, leg.units)[:2]
            if each is None or currency is None:
                return None
            left[currency] -= leg.units.number * each
    traded = {leg.units.currency for leg in others if leg.cost or leg.price}
    return None if any(number and currency in traded for currency, number in left.items()) else dict(left)


class _Sales:
    """What a loaded transaction closes at a price, and what its other postings take of it."""

    def __init__(self, proposal: Proposal, entry: Any, typed: Any) -> None:
        self.proposal, self.entry, self.typed = proposal, entry, typed
        self.blank: Any = _blank(typed)

    def _is_filled(self, leg: Any) -> bool:
        blank = self.blank
        return blank is not None and (leg.account, unheld_lots._line(leg)) == (
            blank.account,
            unheld_lots._line(blank),
        )

    @cached_property
    def filled(self) -> dict[str, Decimal]:
        """What Beancount gave the posting with no amount."""
        filled: dict[str, Decimal] = defaultdict(Decimal)
        for leg in self.entry.postings:
            if self._is_filled(leg) and leg.cost is None:
                filled[leg.units.currency] += leg.units.number
        return filled

    @cached_property
    def _left(self) -> dict[str, Decimal]:
        """What the others leave for it, which Beancount rounds as coarsely as any of them is written (w1/657)."""
        left: dict[str, Decimal] = defaultdict(Decimal)
        for leg in self.entry.postings:
            if leg.units is not None and not self._is_filled(leg):
                each = leg.cost or leg.price
                left[each.currency if each else leg.units.currency] -= leg.units.number * (each.number if each else 1)
        return left

    @cached_property
    def priced(self) -> list[_Closed]:
        """The postings at a cost and a price, whether or not they close anything."""
        booked, found = _booked(self.entry), []
        for leg in self.typed.postings:
            if leg.cost is None or not unheld_lots._units(leg):
                continue
            lots, priced = tuple(booked.get(unheld_lots._line(leg), ())), _priced(self.proposal, leg)
            if lots and priced is not None and all(lot.cost.currency == priced[1][2] for lot in lots):
                found.append(_Closed(leg, lots, *priced))
        return found

    @cached_property
    def _closed(self) -> list[_Closed]:
        return [one for one in self.priced if _closes(self.proposal, self.entry, self.typed.postings, one.posting)]

    @cached_property
    def _others(self) -> list[Any]:
        """The other postings as loaded, without what was filled."""
        closed = {unheld_lots._line(sale.posting) for sale in self._closed}
        return [
            leg
            for leg in self.entry.postings
            if leg.units is not None and unheld_lots._line(leg) not in closed and not self._is_filled(leg)
        ]

    @cached_property
    def _beside(self) -> list[Any]:
        """Those that move a lot."""
        return unheld_lots._costed(self.entry._replace(postings=self._others))

    @cached_property
    def _carried(self) -> tuple[list[_Closed], bool]:
        """The sales without the units that go on to another account at their cost, and whether other units come in
        with the date of a lot: a return of capital, a merger, a ticker change."""
        left = {id(leg): abs(leg.units.number) for leg in self._beside}
        sold = []
        for sale in self._closed:
            lots: list[Any] = []
            gone: list[Any] = []
            for lot in sale.lots:
                units = abs(lot.units.number)
                for leg in self._beside:
                    if (
                        leg.account != lot.account
                        and leg.units.currency == lot.units.currency
                        and leg.units.number * lot.units.number < 0
                        and leg.cost._replace(label=None) == lot.cost._replace(label=None)
                    ):
                        moved = min(units, left[id(leg)])
                        units -= moved
                        left[id(leg)] -= moved
                for part, those in ((units, lots), (abs(lot.units.number) - units, gone)):
                    if part:
                        those.append(lot._replace(units=lot.units._replace(number=part.copy_sign(lot.units.number))))
            if lots:
                total = sale.total * _units_of(lots) / _units_of(sale.lots)
                sold.append(sale._replace(lots=tuple(lots), total=total, moved=tuple(gone)))
        return sold, any(
            left[id(leg)] and leg.units.number > 0 and leg.cost.date is not None and leg.cost.date < self.entry.date
            for leg in self._beside
        )

    @property
    def sold(self) -> list[_Closed]:
        return self._carried[0]

    def _in(self, currency: str) -> list[_Closed]:
        return [sale for sale in self.sold if sale.currency == currency]

    def is_of_either(self, sale: _Closed) -> bool:
        """Whether a sale that names no cost may be of units that the entry itself brings in: `{}` finds the older."""
        names_none = _cost_terms(sale.posting.cost, sale.posting.units)[0] is None
        came = (leg.units.currency for leg in self._beside if leg.units.number > 0)
        return names_none and sale.commodity in came

    @cached_property
    def gains(self) -> dict[str, Decimal]:
        """What the lots cost less than they went for, by currency: below zero for a loss."""
        gains: dict[str, Decimal] = defaultdict(Decimal)
        for sale in self.sold:
            gains[sale.currency] += sale.gain
        return {currency: gain for currency, gain in gains.items() if abs(gain) >= _step(currency) / 2}

    @cached_property
    def _money(self) -> dict[str, list[tuple[Any, Decimal]]]:
        """The other postings that hold no lot, each with what it weighs, by the currency it weighs in."""
        money: dict[str, list[tuple[Any, Decimal]]] = defaultdict(list)
        for leg in self._others:
            if leg.cost is None and leg.units.number:
                weight = leg.units if leg.price is None else leg.price
                number = leg.units.number * (leg.price.number if leg.price else 1)
                money[weight.currency].append((leg, number))
        return money

    def slack(self, currency: str) -> Decimal:
        """How far the rounding of the prices can put an amount off."""
        off = sum((sale.rounding for sale in self._in(currency)), Decimal(0))
        return max(_step(currency), min(off, _MOST_ROUNDING * _step(currency)))

    def _is_taken(self, currency: str) -> bool:
        """Whether some of the other postings take the gain, or a transaction of that day that sells nothing itself."""
        gain, slack = self.gains[currency], self.slack(currency)
        # What goes to the bank, or comes from it, is no gain, though it may come to as much.
        numbers = [number for leg, number in self._money[currency] if not self._is_cash(leg.account, currency)]
        most = len(numbers) if len(numbers) <= _SUMMED else 1
        sums = (sum(some) for count in range(1, most + 1) for some in itertools.combinations(numbers, count))
        if any(abs(gain + number) <= slack for number in sums):
            return True
        return any(
            unheld_lots._root(leg.account) in (self.proposal.income, self.proposal.equity)
            and leg.units.currency == currency
            and abs(gain + leg.units.number) <= slack
            for other in self.proposal.on_day(self.entry.date)
            if other is not self.entry and not unheld_lots._costed(other)
            for leg in other.postings
        )

    def _came(self, currency: str) -> Decimal:
        """What the units that the entry brings in cost."""
        return _weight(leg for leg in self._beside if leg.units.number > 0 and leg.cost.currency == currency)

    def _takers(self, currency: str) -> list[tuple[Any, Decimal]]:
        """The other postings that may be meant to take the gain, whatever their amount."""
        proposal, came = self.proposal, self._came(currency)
        takers = []
        for leg, number in self._money[currency]:
            root = unheld_lots._root(leg.account)
            if root == proposal.income:
                # What pays for the shares of a vest is no gain, nor is a dividend or a coupon.
                pays = came and abs(number + came) <= _step(currency)
                is_taker = not pays and not is_named(leg.account, NO_GAINS)
            elif root == proposal.expenses:
                is_taker = is_named(leg.account, _TAKES_GAINS)
            else:
                is_taker = root == proposal.equity or is_named(leg.account, _HOLDS_GAINS)
            if is_taker:
                takers.append((leg, number))
        return takers

    def _holder(self, currency: str) -> Any | None:
        """Another posting whose amount may have the gain in it: the interest of a bond with its discount, or less its
        premium, and a fee or an account of anything with a loss."""
        proposal, gain, came = self.proposal, self.gains[currency], self._came(currency)
        for leg, number in self._money[currency]:
            root, takes = unheld_lots._root(leg.account), number * gain < 0
            if root == proposal.income and gain < 0 and is_named(leg.account, _INTEREST):
                return leg
            most = abs(number) - came if root == proposal.income and abs(number + came) < abs(number) else abs(number)
            enough = takes and most >= abs(gain) * (1 - _OFF_GAIN)
            if root in (proposal.income, proposal.expenses):
                if enough:
                    return leg
            elif enough and most <= abs(gain) * (1 + _OFF_GAIN) and not self._is_cash(leg.account, currency):
                return leg
        return None

    def judge(self, currency: str) -> _Missing | None:
        """Whether the gain in `currency` is missing from the entry; None where nothing says so."""
        proposal, blank, gain, step = self.proposal, self.blank.account, self.gains[currency], _step(currency)
        sales = self._in(currency)
        is_rounded = all(sale.is_at_cost for sale in sales)
        if is_rounded and abs(gain) <= _MOST_ROUNDING * step:
            return None
        came = [leg for leg in self._beside if leg.units.number > 0 and leg.cost.currency == currency]
        lots = [leg for leg in unheld_lots._costed(self.entry) if leg.cost.currency == currency]
        if self._carried[1] or (came and abs(_weight(lots)) < step) or self._is_taken(currency):
            return None  # The units go on, or shares of the same cost take their place, or the gain is there.
        is_expense, taken = unheld_lots._root(blank) == proposal.expenses, (proposal.income, proposal.expenses)
        # What the account given no amount takes is the gain, where the others are all that the sale brought.
        is_whole = abs(self._left[currency] + gain) <= self.slack(currency)
        # Money that the sale brings in. What is paid out beside a gift is a fee.
        total = sum((sale.total for sale in sales), Decimal(0))
        is_paid = bool(came) or bool(total and is_whole)
        is_paid = is_paid or any(
            unheld_lots._root(leg.account) not in taken and number * total <= 0 for leg, number in self._money[currency]
        )
        is_money = not is_expense and (self._is_cash(blank, currency) or bool(self._transfer))
        if is_expense:
            if not is_paid or is_named(blank, _TAKES_GAINS):
                return None  # Goods, a gift, or a loss.
            if gain < 0 and (is_whole or not is_named(blank, _FEES)):
                return None
        elif is_paid and not is_money and (is_whole or is_named(blank, _HOLDS_GAINS)):
            return None
        if takers := self._takers(currency):
            left = gain + sum((number for _, number in takers), Decimal(0))
            if abs(left) <= max(abs(total) * _OFF_PROCEEDS, abs(gain) * _OFF_GAIN, _OFF_STEPS * step):
                return None  # The gain less a fee or a tax.
            return _Missing(False, self._or_other_income(currency, takers))
        if is_rounded:
            return _Missing(False, "If the price is only the cost, rounded, the entry is right as it is.")
        shares = any(not _is_option(leg.units.currency) for leg in lots)
        if any((sale.is_option_for_nothing and shares) or (not sale.total and came) for sale in sales):
            if (booked := self._at_the_strike(currency, lots)) is None:
                return _Missing(
                    False,
                    "If its cost is in that of the other units, name the lot with no price instead, and add no income "
                    f"posting: {shlex.quote(self._unpriced(sales[0]))}.",
                )
            if not booked:
                return None
        if (holder := self._holder(currency)) is not None:
            what = "gain" if gain > 0 else "loss"
            return _Missing(
                False, f"If the amount of {holder.account} has the {what} in it, the entry is right as it is."
            )
        if is_money or is_expense or is_paid:
            return _Missing(is_money)
        return _Missing(
            False,
            f"If nothing was sold, and {blank} takes the units at their cost, leave the price out: "
            f"{shlex.quote(self._unpriced(sales[0]))}.",
        )

    def _at_the_strike(self, currency: str, lots: Iterable[Any]) -> bool | None:
        """Whether options that went for nothing beside a trade in shares leave the cash at the strike with their gain
        booked; False where they do with their premium in the cost of the shares, and None where neither."""
        count = sum((leg.units.number for leg in lots if not _is_option(leg.units.currency)), Decimal(0))
        at_cost = self._left[currency] + sum((number for _, number in self._money[currency]), Decimal(0))
        for sale in self._in(currency):
            for strike in _strikes(sale.commodity) if sale.is_option_for_nothing else ():
                for cash, booked in ((at_cost, False), (at_cost + self.gains[currency], True)):
                    if count and abs(cash + count * strike) <= self.slack(currency):
                        return booked
        return None

    def _or_other_income(self, currency: str, takers: Sequence[tuple[Any, Decimal]]) -> str:
        """What to write where an income posting with another amount than the gain is no part of it."""
        names = list(dict.fromkeys(leg.account for leg, _ in takers))
        due = {currency: self._left[currency] + self.gains[currency]}
        gains = gains_text(self.proposal, self.entry, self.sold[0].posting, names)
        written = [*map(shlex.quote, _written_as(self.typed, self.blank, due)), f"{gains} with no amount"]
        them = "it" if len(names) == 1 else "them"
        takes = "takes" if len(names) == 1 else "take"
        return (
            f"If {unheld_lots._and(names)} {takes} something else, keep {them}, and write {unheld_lots._and(written)}."
        )

    def _is_cash(self, account: str, currency: str) -> bool:
        """Whether an account is one that the money of a sale goes to."""
        proposal = self.proposal
        if unheld_lots._root(account) not in (proposal.assets, proposal.liabilities):
            return False
        if is_named(account, _NO_CASH) or is_named(account, _HOLDS_GAINS):
            return False
        if any(f"{sale.posting.account}:".startswith(f"{account}:") for sale in self.sold):
            return True  # What it sells is held there.
        if account.rsplit(":", 1)[-1] == currency or is_named(account, _CASH):
            return True
        if unheld_lots._root(account) == proposal.liabilities and is_named(account, _DEBT):
            return True
        return (account, currency) in proposal.settled

    @cached_property
    def _transfer(self) -> str:
        """The transfer to the account given no amount, where it holds such units itself."""
        account, moved = self.blank.account, []
        for sale in self.sold:
            if (account, sale.commodity) not in self.proposal.lot_postings:
                return ""
            for lot in sale.lots:
                if lot.units.number > 0 or account == lot.account:
                    return ""
                moved.append(MovedLot(lot.account, -lot.units.number, lot.units.currency, lot.cost))
        units = sum((lot.units for lot in moved), Decimal(0))
        return _transfer_form(_move_legs(moved, [(account, units)]), f" to {account} instead")

    # How it is said.

    def told(self) -> Untaken | None:
        """What the transaction is told, or None where nothing is wrong with it."""
        found = {currency: missing for currency in self.gains if (missing := self.judge(currency)) is not None}
        if not found:
            return None
        sales = [sale for sale in self.sold if sale.currency in found and sale.gain]
        posting, is_money = sales[0].posting, any(missing.is_money for missing in found.values())
        # What takes something of the gain is the income posting of the form.
        takers = [taker for currency in found if not is_money for taker in self._takers(currency)]
        gains = {currency: self.gains[currency] for currency in found}
        due = {currency: self._left[currency] for currency in (*self.filled, *gains)}
        for currency, gain in gains.items():
            due[currency] += gain
        for currency in found if takers else ():
            due[currency] += sum((number for _, number in self._takers(currency)), Decimal(0))
        others = [] if is_money else [missing.otherwise for missing in found.values()]
        hint = [self._form(due, takers), *dict.fromkeys(others), self._transfer]
        return Untaken(
            entry=self.entry,
            posting=posting,
            number=_posting_order(self.typed).index(unheld_lots._line(posting)) + 1,
            leg=self._line(posting),
            tail=self._tail(sales, gains, takers),
            hint=" ".join(filter(None, hint)),
            is_money=is_money,
        )

    def _line(self, posting: Any) -> str:
        return closed_up(self.proposal.written_line(posting))

    def _unpriced(self, sale: _Closed) -> str:
        return _PRICE.sub("", self._line(sale.posting))

    def _tail(
        self, sales: Sequence[_Closed], gains: Mapping[str, Decimal], takers: Sequence[tuple[Any, Decimal]]
    ) -> str:
        deeds = [_deed(sales[0])]
        deeds += [f"{shlex.quote(self._line(sale.posting))} {_deed(sale)}" for sale in sales[1:_NAMED]]
        if (more := len(sales) - _NAMED) > 0:
            deeds.append(f"{more} more posting{'s do' if more > 1 else ' does'} the like")
        up = {currency: gain for currency, gain in gains.items() if gain > 0}
        down = {currency: -gain for currency, gain in gains.items() if gain < 0}
        whole = [f"the {word} of {_amounts(those)}" for word, those in (("gain", up), ("loss", down)) if those]
        who, first = "no posting takes", next(iter(gains))
        if any(number * gains[first] > 0 for _, number in takers):
            wrong = [f"{leg.account} {_money_text(leg.units.number, leg.units.currency)}" for leg, _ in takers]
            who = f"{unheld_lots._and(wrong)} {'is' if len(wrong) == 1 else 'are'} no part of"
        elif takers:
            parts = [
                f"{leg.account} takes {_money_text(abs(leg.units.number), leg.units.currency)}" for leg, _ in takers
            ]
            who = f"{unheld_lots._and(parts)} of"
        filled = {currency: number for currency, number in self.filled.items() if number}
        what = (
            f"filled {self.blank.account}, which was given no amount, with {_amounts(filled) if filled else 'nothing'}"
        )
        held = "short at what it was sold for" if sales[0].posting.units.number > 0 else "lot at its cost"
        return f"{', and '.join(deeds)}, but {who} {unheld_lots._and(whole)}: Beancount weighs a {held}, so it {what}."

    def _closing(self, sale: _Closed) -> list[str]:
        """The postings of a sale: as written, or those of each lot, where a part of its units goes on at its cost."""
        if not sale.moved:
            return [self._line(sale.posting)]
        (sign, number, currency), units = sale.price, _units_of(sale.lots)

        def written(lot: Any) -> str:
            return f"{lot.account} {format(lot.units.number, 'f')} {sale.commodity} {_lot_spec(lot.cost)}"

        def price(lot: Any) -> str:
            if sign == "@":
                return f"@ {format(number, 'f')} {currency}"
            return f"@@ {_money_text(abs(sale.total * lot.units.number / units), currency)}"

        return [*(f"{written(lot)} {price(lot)}" for lot in sale.lots), *map(written, sale.moved)]

    def _form(self, due: Mapping[str, Decimal], takers: Sequence[tuple[Any, Decimal]]) -> str:
        """The entry as a sale: the postings that close the lots, the money, and the income posting."""
        blank, closed = self.blank, [sale.posting for sale in self.sold]
        paid = _written_as(self.typed, blank, due)
        empty = _empty_income(self.proposal, self.typed)
        if named := [*(leg for leg, _ in takers), *empty]:
            gains = f"'{named[0].account}'"
        else:
            gains = gains_text(self.proposal, self.entry, closed[0])
        used = {unheld_lots._line(leg) for leg in (*closed, blank, *named)}
        what = f"write the amount of {blank.account}" if paid else f"leave out {blank.account}, which gets nothing"
        closing = [leg for sale in self.sold for leg in self._closing(sale)]
        listed = [*map(shlex.quote, [*closing, *paid]), f"{gains} with no amount"]
        form = f"At that price, {what}, and let a gains leg take the rest: {unheld_lots._and(listed)}."
        others = any(unheld_lots._line(leg) not in used for leg in self.typed.postings)
        return f"{form} {_keep_others(None)}" if others else form


def _deed(sale: _Closed) -> str:
    """What a posting does with its lot: `sells VTI for 1000.00 USD that cost 800.00 USD`."""
    total, cost = _money_text(abs(sale.total), sale.currency), _money_text(abs(sale.cost), sale.currency)
    if sale.posting.units.number > 0:
        return f"buys back {sale.commodity} for {total} that was sold for {cost}"
    return f"sells {sale.commodity} for {total} that cost {cost}"


def _strikes(commodity: str) -> Iterator[Decimal]:
    """The numbers in an option's name that may be its strike: `150` of `AAPL_150P`, and of `00150000`."""
    for digits in re.findall(r"\d+(?:\.\d+)?", commodity):
        yield Decimal(digits)
        if len(digits) == 8:
            yield Decimal(digits) / 1000


def _empty_income(proposal: Proposal, typed: Any) -> list[Any]:
    """The income postings of a transaction as written that take 0."""
    return [
        leg
        for leg in typed.postings
        if unheld_lots._root(leg.account) == proposal.income and unheld_lots._states_units(leg) and not leg.units.number
    ]


def gains_text(proposal: Proposal, entry: Any, posting: Any, besides: Collection[str] = ()) -> str:
    """The account that takes a gain in this ledger, as a form names it."""
    account = _gains_account(proposal, entry, posting)
    if account is None or account in besides:
        equity = (name for name in proposal.lifecycles if unheld_lots._root(name) == proposal.equity)
        account = next((name for name in equity if is_named(name, _TAKES_GAINS) and name not in besides), None)
    named = f"{proposal.income}:Gains"
    if account is None and named in besides:
        return "another income account"
    return f"'{account}'" if account else f"an income account such as '{named}'"


def untaken(proposal: Proposal) -> list[Untaken]:
    """The transactions that the write adds with a gain that no posting takes, in the order of the ledger.

    One that is told of something else has that for its answer.
    """
    found: list[Untaken] = []
    seen: set[Any] = set()
    for entry in proposal.own_transactions:
        if not any(leg.cost is not None and leg.price is not None for leg in entry.postings):
            continue
        if (place := _meta_location(entry)) in seen or (typed := proposal.typed_entry(entry)) is None:
            continue  # a copy that a plugin made
        seen.add(place)
        sales = _Sales(proposal, entry, typed)
        if sales.blank is None or unheld_lots._root(sales.blank.account) in (proposal.income, proposal.equity):
            continue
        if all(abs(sale.gain) < _step(sale.currency) / 2 for sale in sales.priced):
            continue
        if (told := sales.told()) is None:
            continue
        if not proposal.answered & {entry.meta["lineno"], *map(unheld_lots._line, typed.postings)}:
            found.append(told)
    return found


def left_over(proposal: Proposal, entry: Any, residual: Any) -> str | None:
    """What a transaction is told that only the gain at its typed price leaves unbalanced."""
    if not proposal.own(entry) or (typed := proposal.typed_entry(entry)) is None:
        return None
    sales = _Sales(proposal, entry, typed)
    if sales.blank is not None or len(sales.gains) != 1:
        return None
    ((currency, gain),) = sales.gains.items()
    off = residual.get_currency_units(currency).number
    if set(residual.currencies()) != {currency} or off * gain <= 0 or abs(off - gain) > sales.slack(currency):
        return None
    sold = [sale for sale in sales.sold if sale.currency == currency]
    if any(map(sales.is_of_either, sold)):
        return None
    cost = _money_text(abs(sum((sale.cost for sale in sold), Decimal(0))), currency)
    total = _money_text(abs(sum((sale.total for sale in sold), Decimal(0))), currency)
    weighs = f"a lot at its cost, {cost}, not at the {total} it was sold for"
    if all(sale.posting.units.number > 0 for sale in sold):
        weighs = f"a short at what it was sold for, {cost}, not at the {total} it was bought back for"
    what, are = ("gain", "left over are") if gain > 0 else ("loss", "missing are")
    empty = _empty_income(proposal, typed)
    add = f"give '{empty[0].account}' no amount" if empty else None
    add = add or f"add {gains_text(proposal, entry, sold[0].posting)} with no amount"
    return (
        f"The {_money_text(abs(off), currency)} {are} the {what} at the typed price: Beancount weighs {weighs}. Keep "
        f"the other postings and {add}, which takes it."
    )


def settled(entries: Iterable[Any], roots: Collection[str], income: str) -> set[tuple[str, str]]:
    """The accounts under `roots`, each with a currency, that pay for lots in some of the `entries`, or take what a
    sale with a gain brings."""
    found: set[tuple[str, str]] = set()
    for entry in entries:
        if not (lots := unheld_lots._costed(entry)):
            continue
        buys = any(lot.units.number > 0 for lot in lots)
        sells = any(lot.units.number < 0 and lot.price is not None for lot in lots)
        sells = sells and any(unheld_lots._root(leg.account) == income for leg in entry.postings)
        for leg in entry.postings:
            if leg.cost is None and leg.price is None and unheld_lots._root(leg.account) in roots:
                if (buys and leg.units.number < 0) or (sells and leg.units.number > 0):
                    found.add((leg.account, leg.units.currency))
    return found
