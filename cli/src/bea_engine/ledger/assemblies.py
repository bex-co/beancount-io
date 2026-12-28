"""Units made from the ones a transaction gives up: a set packed from its parts or taken apart, funds merged into one.

Nothing is sold there. What is given up leaves its lots at cost, with no price and no gain, and what comes in costs
what that did, with what was paid beside it (w1/776).
"""

from __future__ import annotations

import itertools
import shlex
from collections import Counter
from collections.abc import Callable, Collection, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, replace
from decimal import Decimal
from functools import cached_property
from typing import Any, NamedTuple

from bea_engine.ledger.lot_moves import _LOT_MIXES, _booked_legs, _cost_currency, _stated_cost
from bea_engine.ledger.lot_specs import (
    MovedLot,
    _cost_terms,
    _exact_quotient,
    _exponent,
    _left_over,
    _lot_spec,
    _lots_named,
    _names_no_lot,
    _reductions,
    _spec_matches,
    _to_cents,
    _total_cost_legs,
    _trimmed,
)
from bea_engine.ledger.sale_forms import _Holding, _spent_lots, _SpentLots

#: How many other ways to take the parts from their lots are weighed, of those whose cost fits.
_FEW = 10


@dataclass(frozen=True)
class Assembly:
    """What a transaction is told that may have made the units it takes in from those it gives up."""

    hint: str
    #: The transaction's postings at a cost, with their lots named, without those whose cost is still to fill in.
    postings: tuple[Any, ...] = ()
    #: Whether several commodities stand on one side. One for one other may be a swap or a ticker change as well.
    several: bool = True
    #: Whether nothing was sold: the costs agree, or every part has its lot and no price.
    settled: bool = True
    #: The postings that name no lot, and those a sale leaves to fill in, with the currency of the lots.
    unnamed: Sequence[Any] = ()
    unstated: Sequence[Any] = ()
    blank: str | None = None
    currency: str = ""


class _Lots(NamedTuple):
    """The lots that the units given up leave."""

    given: list[MovedLot]
    legs: Mapping[int, list[tuple[Decimal, str]]]  # by each posting's id, its units and the lot it names, for each lot


@dataclass(frozen=True)
class _Parts:
    """A transaction, as written, that gives units up for others with no price, no income and no money coming in."""

    entry: Any
    gives: list[Any]
    new: list[Any]
    cash: list[Any]  # what was paid, and expenses
    blank: Any  # the posting with no amount, or None
    holdings: list[_Holding]  # the lots each of `gives` may take
    options: Mapping[str, Any]

    @classmethod
    def of(
        cls,
        entry: Any,
        held: Callable[[Any], _Holding | None],
        money: Callable[[str], bool],
        tender: Collection[str],
        options: Mapping[str, Any],
    ) -> _Parts | None:
        """`entry` read so, given what the account of a posting holds of its commodity; None when it is something else.

        `money` says what a sale may bring in, and `tender` lists the currencies: what pays for a purchase.
        """
        from beancount.core.number import MISSING

        income, expenses = options.get("name_income", "Income"), options.get("name_expenses", "Expenses")
        roots = {id(leg): leg.account.split(":", 1)[0] for leg in entry.postings}
        stated = [leg for leg in entry.postings if leg.units is not MISSING]
        if (
            income in roots.values()
            or any(leg.price is not None or (leg.cost is not None and leg.cost.merge) for leg in stated)
            or not all(isinstance(leg.units.number, Decimal) and isinstance(leg.units.currency, str) for leg in stated)
        ):
            return None
        gives: list[tuple[Any, _Holding]] = []
        new, cash = [], []
        for leg in stated:
            commodity, paid = leg.units.currency, leg.units.number < 0
            tendered = commodity in tender and money(commodity)
            if not (tendered or leg.units.number):
                return None
            if paid and not tendered:
                if (holding := held(leg)) is None or (not holding.lots and holding.loose > 0):
                    return None  # Units with no cost have none to pass on.
                if holding.lots or leg.cost is not None or not money(commodity):
                    gives.append((leg, _that_it_names(leg, holding)))
                    continue
            elif not paid and not tendered and (leg.cost is not None or not money(commodity)):
                if roots[id(leg)] == expenses:
                    return None  # Used up, not taken in.
                new.append(leg)
                continue
            if leg.cost is not None or not (paid or roots[id(leg)] == expenses):
                return None  # Money that comes in is what a sale fetched.
            cash.append(leg)
        if not gives or not new or {leg.units.currency for leg, _ in gives} & {leg.units.currency for leg in new}:
            return None
        legs, holdings = [leg for leg, _ in gives], [holding for _, holding in gives]
        blank = next((leg for leg in entry.postings if leg.units is MISSING), None)
        return cls(entry, legs, new, cash, blank, holdings, options)

    @cached_property
    def beside(self) -> list[str]:
        """The currencies that the other postings are in, or cost."""
        costs = [_cost_currency(leg) for leg in self.new if leg.cost is not None]
        return list(dict.fromkeys(name for name in (*costs, *(leg.units.currency for leg in self.cash)) if name))

    @cached_property
    def several(self) -> bool:
        return any(len({leg.units.currency for leg in legs}) > 1 for legs in (self.gives, self.new))

    @cached_property
    def open(self) -> list[Any]:
        """The new units that state no cost."""
        return [leg for leg in self.new if leg.cost is None or _stated_cost(leg) is None]

    @cached_property
    def costed(self) -> dict[int, tuple[Decimal, Decimal]]:
        """What the other new units cost in all, by posting, each with what a cost rounded to the cent may leave."""
        found: dict[int, tuple[Decimal, Decimal]] = {}
        for leg in self.new:
            if leg.cost is not None and (cost := _stated_cost(leg)) is not None:
                cents = cost[1] <= leg.units.number * Decimal("0.005")  # `{15 GBP}` is meant so, not rounded
                found[id(leg)] = cost[0], cost[1] if cents else Decimal(0)
        return found

    @cached_property
    def stated(self) -> Decimal:
        return sum((cost for cost, _ in self.costed.values()), Decimal(0))

    def spend(self, holdings: Sequence[_Holding]) -> _SpentLots | str | None:
        """The lots that the units take, as an expense would."""
        # A part that names its lot has it before the others choose theirs.
        order = sorted(zip(self.gives, holdings, strict=True), key=lambda give: _names_no_lot(give[0].cost))
        legs, own = [leg for leg, _ in order], [holding for _, holding in order]
        return _spent_lots(self.entry.date, legs, own, self.beside, self.beside, lambda *_: False)

    def lots(self, holdings: Sequence[_Holding], spent: _SpentLots) -> _Lots:
        """The lots of `spent`, taken from `holdings`, as they stand in the ledger."""
        legs: dict[tuple[str, str], list[tuple[Decimal, str]]] = {}
        held: dict[tuple[str, str], dict[Any, Any]] = {}
        booking = {leg.account: holding.booking for leg, holding in zip(self.gives, holdings, strict=True)}
        for leg, holding in zip(self.gives, holdings, strict=True):
            place = leg.account, leg.units.currency
            legs.setdefault(place, []).extend(spent.legs[id(leg)])
            held.setdefault(place, {}).update((lot.cost, lot) for lot in holding.lots)
        given = [
            lot for key, own in held.items() for lot in _lots_named(key[0], own.values(), legs[key], booking[key[0]])
        ]
        return _Lots(given, spent.legs)

    def paid(self, currency: str) -> Decimal:
        """What was paid beside the units, less expenses."""
        return -(_left_over(self.cash) or {}).get(currency, Decimal(0))

    def balances(self, given: Iterable[MovedLot], new: Iterable[Any]) -> bool:
        """Whether Beancount accepts these lots for `new`, as booked."""
        from beancount.core.interpolate import compute_residual, infer_tolerances

        postings = [*_reductions(given), *new, *self.cash]
        tolerances = infer_tolerances(postings, self.options)  # type: ignore[no-untyped-call]
        return bool(compute_residual(postings).is_small(tolerances))  # type: ignore[no-untyped-call]

    def booked(self, leg: Any, currency: str) -> Any:
        """New units as booked at the cost they state, in `currency` where they name none."""
        from beancount.core.position import Cost

        number, named, day, label = _cost_terms(leg.cost, leg.units, self.entry.date)
        return leg._replace(cost=Cost(number, named or currency, day, label))

    def other_ways(self, owed: Decimal, slack: Decimal) -> Iterator[list[_Holding]]:
        """The ways to take each part from one lot of its own that cost `owed` in all, but for `slack`."""
        choices = []
        for leg, holding in zip(self.gives, self.holdings, strict=True):
            alike = Counter(lot.cost._replace(label=None) for lot in holding.lots)
            alone = [lot for lot in holding.lots if alike[lot.cost._replace(label=None)] == 1]  # as its spec names it
            choices.append([(-leg.units.number * lot.cost.number, lot, holding) for lot in alone])
        for way in itertools.islice(itertools.product(*choices), _LOT_MIXES):
            if abs(sum(cost for cost, _, _ in way) - owed) <= slack:
                yield [
                    replace(holding, lots=[lot], named=True) if len(holding.lots) > 1 else holding
                    for _, lot, holding in way
                ]


def _that_it_names(leg: Any, holding: _Holding) -> _Holding:
    """`holding` with only the lots that a posting's cost matches, where it says something of its lot."""
    if _names_no_lot(leg.cost):
        return holding
    return replace(holding, lots=[lot for lot in holding.lots if _spec_matches(leg, lot.cost)], named=True)


def assembly(
    entry: Any,
    held: Callable[[Any], _Holding | None],
    money: Callable[[str], bool],
    tender: Collection[str],
    options: Mapping[str, Any],
) -> Assembly | None:
    """What `entry`, as written, is told if the units it takes in were made from those it gives up, or None.

    The parts are told their lots with no price. The new units keep their cost where it is what the parts and the money
    paid come to, with the lots the booking takes or with one other lot for each. Where only a rounded cost per unit
    keeps them from it, or one of them has no cost, they are given it; where several have none, how they share it is not
    for bea to say. Costs that do not agree may as well be those of a sale (`Assembly.settled`).
    """
    parts = _Parts.of(entry, held, money, tender, options)
    if parts is None or not all(holding.lots or _names_no_lot(leg.cost) for leg, holding in _pairs(parts)):
        return None
    spent = parts.spend(parts.holdings)
    if isinstance(spent, str):
        return Assembly(spent) if parts.several else None
    if spent is None or not {*parts.beside} <= {spent.currency}:
        return None
    paid, lots = parts.paid(spent.currency), parts.lots(parts.holdings, spent)
    if parts.blank is not None:
        return _with_blank(parts, lots, spent.currency, paid)
    if parts.open:
        return _with_open_cost(parts, lots, spent.currency, paid)
    return _with_costs_stated(parts, lots, spent.currency, paid)


def _pairs(parts: _Parts) -> Iterable[tuple[Any, _Holding]]:
    return zip(parts.gives, parts.holdings, strict=True)


def _cost(given: Iterable[MovedLot]) -> Decimal:
    return sum((lot.units * lot.cost.number for lot in given), Decimal(0))


def _with_blank(parts: _Parts, lots: _Lots, currency: str, paid: Decimal) -> Assembly | None:
    """The answer where a posting has no amount: it takes what the new units cost beside the parts.

    None when that is money that comes in, which is what a sale fetched.
    """
    rest = _cost(lots.given) + paid - parts.stated
    expense = parts.blank.account.split(":", 1)[0] == parts.options.get("name_expenses", "Expenses")
    words = _Words(parts, lots, currency)
    if parts.open:
        beside = f"less what {parts.blank.account} takes" if expense else f"and what {parts.blank.account} paid"
        return words.unshared(rest, f", {beside}")
    if rest > 0 and not expense:
        return None
    named = f"{words.name}, and leave the rest as it is: {words.listed()}."
    if not rest:
        hint = f"{words.agree()} {named} Leave out {parts.blank.account}: the postings balance without it."
        return words.answer(hint, parts.new, settled=True)
    amount = words.amount(rest)
    hint = f"If nothing was sold, {words.as_when}, {parts.blank.account} comes to {amount}: {named}"
    return words.answer(hint, parts.new, settled=False)


def _with_open_cost(parts: _Parts, lots: _Lots, currency: str, paid: Decimal) -> Assembly | None:
    """The answer where new units have no cost: the one that is left for them, or that they share."""
    rest = _cost(lots.given) + paid - parts.stated
    words = _Words(parts, lots, currency)
    if len(parts.open) > 1:
        return words.unshared(rest, ", and how is yours to say")
    leg = parts.open[0]
    if (legs := words.at_total(leg, rest)) is None:
        return None
    return words.uncosted(rest, "", legs, [*(other for other in parts.new if other is not leg), *_booked_legs(legs)])


def _with_costs_stated(parts: _Parts, lots: _Lots, currency: str, paid: Decimal) -> Assembly | None:
    """The answer where all the new units have a cost: whether it is what the parts cost, and what to correct if not."""
    new = [parts.booked(leg, currency) for leg in parts.new]
    slack = sum((half for _, half in parts.costed.values()), Decimal(0))
    owed = parts.stated - paid
    if not parts.balances(lots.given, new):
        near = [lots]
        for holdings in itertools.islice(parts.other_ways(owed, slack), _FEW):
            if isinstance(spent := parts.spend(holdings), _SpentLots):
                near.append(parts.lots(holdings, spent))
        lots = min(near, key=lambda way: (not parts.balances(way.given, new), abs(_cost(way.given) - owed) > slack))
    words = _Words(parts, lots, currency)
    if parts.balances(lots.given, new):
        hint = f"{words.agree()} {words.name}, and leave the rest as it is: {words.listed()}."
        return words.answer(hint, parts.new, settled=True)
    rest = _cost(lots.given) - owed
    # The one whose cost is rounded most takes up what that leaves.
    leg = max(parts.new, key=lambda leg: parts.costed[id(leg)][1])
    cost, half = parts.costed[id(leg)]
    legs = words.at_total(leg, cost + rest) if len(new) == 1 or abs(rest) <= half else None
    if legs is not None and abs(rest) <= half:
        exact = f"give the {_amounts([leg])} the exact cost: {words.listed(legs)}.{words.keep(1)}"
        hint = f"{words.agree(' but for a rounded cost per unit')} {f'{words.name}, and ' if words.legs else ''}{exact}"
        others = [other for other in parts.new if other is not leg]
        return words.answer(hint, [*others, *_booked_legs(legs)], settled=True)
    if not words.legs:
        return None  # Every part has its lot, so the residual says it all.
    added = _amounts(parts.new)
    wrong = f"{words.amount(_cost(lots.given) + paid)}, not {words.amount(parts.stated)}"
    keep = f"add a posting for the {words.amount(abs(rest))} between them"
    if legs is not None:
        said = f"the {added} cost what was given up for them, {wrong}. {words.then}: {words.listed(legs)}; or keep "
        said += f"the cost typed and {keep}."
    else:
        said = f"the {added} cost in all what was given up for them, {wrong}. {words.then}"
        said += f": {words.listed()}, and correct the costs or {keep}."
    hint = f"If nothing was sold, {words.as_when}, {said}"
    return words.answer(hint, _booked_legs(legs or ()), settled=False)


@dataclass(frozen=True)
class _Words:
    """How the answers name the parts, their lots and what is made of them."""

    parts: _Parts
    lots: _Lots
    currency: str

    @cached_property
    def named(self) -> list[Any]:
        """The postings that give units up and do not find their lots as typed."""
        from beancount.core.data import Booking

        found = []
        for leg, holding in _pairs(self.parts):
            if leg.cost is not None and self.lots.legs[id(leg)] == [(-leg.units.number, "{}")]:
                continue
            if not _names_no_lot(leg.cost) and len(holding.lots) == 1:
                cost = holding.lots[0].cost
                whole = _cost_terms(leg.cost, leg.units) == (cost.number, cost.currency, cost.date, cost.label)
                if whole or holding.booking not in (Booking.NONE, Booking.AVERAGE):
                    continue
            found.append(leg)
        return found

    @cached_property
    def legs(self) -> list[str]:
        """Those postings, with their lots."""
        return [
            shlex.quote(f"{leg.account} {format(-units, 'f')} {leg.units.currency} {spec}")
            for leg in self.named
            for units, spec in self.lots.legs[id(leg)]
        ]

    @property
    def name(self) -> str:
        split = any(len(taken) > 1 for taken in self.lots.legs.values())
        what = "each lot, oldest first" if split else "the lot" if len(self.legs) == 1 else "the lots"
        return f"name {what}, with no price"

    @property
    def then(self) -> str:
        """The same at the start of a sentence, or what is left to do where every part has its lot."""
        return self.name.capitalize() if self.legs else "State it"

    @property
    def as_when(self) -> str:
        given, made = ({leg.units.currency for leg in legs} for legs in (self.parts.gives, self.parts.new))
        if len(made) == 1 < len(given):
            return "as when goods are made from parts or funds are merged"
        if len(given) == 1 < len(made):
            return "as when a set is taken apart or a company is split up"
        return "as when goods are made into others"

    def agree(self, but: str = "") -> str:
        """That the parts cost what the other postings come to, and what that says, up to what to write."""
        cost = self.amount(_cost(self.lots.given))
        said = f"The {_amounts(self.parts.gives)} given up cost {cost}, as much as the other postings add up to{but}"
        return f"{said}, so nothing was sold:" if self.parts.several else f"{said}. If nothing was sold,"

    def amount(self, number: Decimal) -> str:
        """`number` to read: one with more digits than money has is cut to cents."""
        short = _trimmed(number)
        if _exponent(short) < -6:
            return f"about {format(number.quantize(Decimal('0.01')), 'f')} {self.currency}"
        return f"{format(_to_cents(short), 'f')} {self.currency}"

    def listed(self, new: Iterable[str] = ()) -> str:
        """The parts with their lots, and the `new` postings."""
        *most, last = [*self.legs, *map(shlex.quote, new)] or [""]
        return f"{', '.join(most)} and {last}" if most else last

    def keep(self, written: int) -> str:
        """The note on the postings that the answer does not write out, beside the parts and `written` new units."""
        others = len(self.parts.entry.postings) - len(self.named) - written
        return " Keep the other postings." if others else ""

    def at_total(self, leg: Any, total: Decimal) -> list[str] | None:
        """The postings that take the units of `leg` in for `total`, each at a cost per unit.

        Where it does not divide evenly, one unit carries the rest: a posting's `{{...}}` total misses by the last of
        28 digits, which no tolerance covers where every posting is at a cost (w1/556).
        """
        from beancount.core.position import Cost

        if total <= 0:
            return None
        terms = _cost_terms(leg.cost, leg.units) if leg.cost is not None else (None, None, None, None)
        cost = Cost(Decimal(0), self.currency, *terms[2:])
        units = leg.units.number
        whole = _to_cents(_trimmed(total))
        if (each := _exact_quotient(whole, units)) is not None:
            places = min(_exponent(each), _exponent(whole))
            each = each.quantize(Decimal(1).scaleb(places)) if places >= -10 else each
            return [f"{leg.account} {_amounts([leg])} {_lot_spec(cost._replace(number=each))}"]
        return _total_cost_legs(leg.account, units, leg.units.currency, cost, whole, places=4)

    def unshared(self, rest: Decimal, how: str) -> Assembly | None:
        """What new units with no cost are told where bea cannot say it: they have `rest` in all, but for `how`."""
        parts = self.parts
        legs = [f"{leg.account} {_amounts([leg])} {{COST {self.currency}}}" for leg in parts.open]
        costed = [leg for leg in parts.new if id(leg) in parts.costed]
        return self.uncosted(rest, how, legs, costed) if rest > 0 else None

    def uncosted(self, rest: Decimal, how: str, legs: list[str], new: list[Any]) -> Assembly:
        """What new units with no cost are told: the `legs` to write, with which the entry takes in the `new` ones."""
        verb = "share" if len(self.parts.open) > 1 else "cost"
        left = "what is left of what was given up" if self.parts.costed else "what was given up for them"
        hint = (
            f"If nothing was sold, {self.as_when}, the {_amounts(self.parts.open)} {verb} {left}, {self.amount(rest)}"
            f"{how}. {self.then}: {self.listed(legs)}.{self.keep(len(self.parts.open))}"
        )
        return self.answer(hint, new, settled=not self.legs)

    def answer(self, hint: str, new: Iterable[Any], *, settled: bool) -> Assembly:
        parts = self.parts
        return Assembly(
            hint,
            (*_reductions(self.lots.given), *(parts.booked(leg, self.currency) for leg in new)),
            parts.several,
            settled,
            [leg for leg in parts.gives if _names_no_lot(leg.cost)],
            parts.open,
            None if parts.blank is None else parts.blank.account,
            self.currency,
        )


def _amounts(legs: Iterable[Any]) -> str:
    """The units of `legs`, one amount for each commodity: `10 MUG and 5 PLATE`."""
    units: dict[str, Decimal] = {}
    for leg in legs:
        units[leg.units.currency] = units.get(leg.units.currency, Decimal(0)) + abs(leg.units.number)
    *most, last = [f"{format(number, 'f')} {commodity}" for commodity, number in units.items()]
    return f"{', '.join(most)} and {last}" if most else last
