"""What a split is told that comes with money for a fraction of a share (w1/782).

A reverse split 1 for 2 of 21 shares leaves ten, and the broker pays out the half. Typed as one entry, `-21 ACME {}`
beside `10 ACME {}`, the cash and the gain, it reads like a lot that moves, and the ten were told the cost of all 21
(w1/555). The cash was then booked as gain, or the entry did not balance. The fraction is a sale, and only one with a
price is in `report capital-gains`, so the answer is two transactions: the split whole, and the fraction sold.

How large the fraction is follows from the amounts where the gain is typed: 40.00 less 2.00 is 38.00 of 798.00, half a
share. They are rounded to the cent, so the plainest ratio within that is taken. Where the gain is left open, nothing
says it: the one usual ratio that leaves as many whole shares is named as an assumption, and where there are several,
or none, the units are left to fill in. Shares that make a usual ratio with nothing left over are a split, and the
money beside it may be a dividend.
"""

from __future__ import annotations

import math
import shlex
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, replace
from decimal import Decimal
from fractions import Fraction
from functools import cached_property
from typing import Any, NamedTuple

from bea_engine.ledger.lot_advice import _listed, _number
from bea_engine.ledger.lot_moves import UndatedMove, _booked_legs, _rewritten_costs, _stated_cost
from bea_engine.ledger.lot_specs import (
    MovedLot,
    _exact_quotient,
    _exponent,
    _left_over,
    _leg_at_cost,
    _lot_spec,
    _lots_taken,
    _reductions,
    _sale_prices,
    _taken_in_order,
    _total_cost_legs,
)
from bea_engine.ledger.own_units import closed_up
from bea_engine.ledger.proposal import Proposal


def with_payouts(proposal: Proposal, moves: Sequence[UndatedMove]) -> list[UndatedMove]:
    """`moves`, each told of the fraction of a share that the money of its transaction pays for, or may."""
    told: dict[int, _Told | None] = {}
    for move in moves:
        if move.entry not in told:
            split = None if move.back else _split(proposal, move)
            told[move.entry] = None if split is None else _told(split)
    return [
        move if (said := told[move.entry]) is None else replace(move, payout=said.text, either=said.either)
        for move in moves
    ]


# What the transaction says.


class _Beside(NamedTuple):
    """A posting beside the shares."""

    posting: Any
    kind: str  # `money`, `income`, `expense` or `equity`
    amount: Decimal | None  # in the currency of the lots; None where it is left open


def _split(proposal: Proposal, move: UndatedMove) -> _Split | None:
    """The transaction of `move` as a split with money beside it: all the shares are in one account, whole ones come in
    and not as many as go out, and money is received. None for any other, which keeps its words."""
    entry = proposal.own_written[move.entry]
    costed = [leg for leg in entry.postings if leg.cost]
    lots = _by_lot(move.given)
    if (
        len({(leg.account, leg.units.currency) for leg in costed}) != 1
        or len({lot.cost.currency for lot in lots}) != 1
        or any(leg.price or _number(leg) is None for leg in costed)
    ):
        return None
    out, came = ([leg for leg in costed if (leg.units.number > 0) == comes] for comes in (False, True))
    split = _Split(proposal, entry, lots, out, came, _beside(proposal, entry, lots[0].cost.currency))
    known = split.old == -sum(leg.units.number for leg in out)  # Under NONE booking, a posting may name no lot.
    fits = known and split.old != split.whole == split.whole.to_integral_value()
    return split if fits and split.is_paid else None


def _by_lot(given: Iterable[MovedLot]) -> list[MovedLot]:
    """The lots given up, each once, oldest first."""
    merged: dict[Any, MovedLot] = {}
    for lot in given:
        place = lot.account, lot.currency, lot.cost
        merged[place] = replace(lot, units=lot.units + merged[place].units) if place in merged else lot
    return sorted(merged.values(), key=lambda lot: (lot.cost.date, lot.cost.number))


def _beside(proposal: Proposal, entry: Any, currency: str) -> list[_Beside]:
    """The postings beside the shares; none where one of them is in another currency than the lots."""
    kinds = {
        proposal.income: "income",
        proposal.expenses: "expense",
        str(proposal.options.get("name_equity", "Equity")): "equity",
    }
    beside = []
    for leg in entry.postings:
        if not leg.cost:
            amounts = {currency: None} if _number(leg) is None else _left_over([leg])
            if amounts is None or amounts.keys() - {currency}:
                return []
            amount = amounts.get(currency, Decimal(0))
            kind = kinds.get(leg.account.split(":", 1)[0], "money")
            beside.append(_Beside(leg, kind, None if amount is None else _tidy(amount)))
    return beside


@dataclass(frozen=True)
class _Split:
    """A split with money beside it, as the write has it, and what its amounts say of the fraction."""

    proposal: Proposal
    entry: Any
    lots: list[MovedLot]  # the old shares, by lot
    out: list[Any]
    came: list[Any]
    beside: list[_Beside]

    @property
    def account(self) -> str:
        return self.lots[0].account

    @property
    def share(self) -> str:
        """The commodity."""
        return self.lots[0].currency

    @property
    def currency(self) -> str:
        """What the lots cost, and the money is in."""
        return str(self.lots[0].cost.currency)

    @cached_property
    def old(self) -> Decimal:
        return sum((lot.units for lot in self.lots), Decimal(0))

    @cached_property
    def whole(self) -> Decimal:
        """The new shares that are kept."""
        return sum((leg.units.number for leg in self.came), Decimal(0))

    @cached_property
    def cost(self) -> Decimal:
        """What all the shares cost."""
        return sum(map(_whole_cost, self.lots), Decimal(0))

    @cached_property
    def digits(self) -> int:
        """The power of ten of what the amounts are rounded to: a cent, or less where one is typed so, or a whole unit
        where neither they nor the costs of the lots have decimals."""
        amounts = [_exponent(leg.amount) for leg in self.beside if leg.amount is not None]
        last = min([*amounts, max(-2, min(_exponent(lot.cost.number) for lot in self.lots))])
        return -2 if last == -1 else last

    def money(self, number: Decimal) -> Decimal:
        """An amount with those digits, or as many as it has."""
        return number.quantize(Decimal(1).scaleb(min(_exponent(number.normalize()), self.digits)))

    def said(self, number: Decimal) -> str:
        """An amount as a sentence gives it."""
        return f"{format(self.money(_tidy(number)), 'f')} {self.currency}"

    def of(self, kind: str) -> list[_Beside]:
        return [leg for leg in self.beside if leg.kind == kind]

    @cached_property
    def gain_kind(self) -> str:
        """What takes the gain: the income, or with none an expense that takes a loss. One that is typed and fits as no
        loss is a fee."""
        spent = [leg.amount for leg in self.of("expense")]
        is_fee = None not in spent and not self.allowed
        return "income" if self.of("income") or is_fee else "expense"

    @property
    def gains(self) -> list[_Beside]:
        return self.of(self.gain_kind)

    @property
    def others(self) -> list[_Beside]:
        """The money, and a fee beside a gain."""
        return [leg for leg in self.beside if leg.kind != self.gain_kind]

    @property
    def is_paid(self) -> bool:
        """Whether money comes in, and nothing else is there but a gain and a fee. Money with no amount does beside a
        gain, or alone, and beside an expense it pays a fee."""
        money = [leg.amount for leg in self.of("money")]
        if None in money:
            return not self.of("equity") and bool(self.of("income") or not self.of("expense"))
        return not self.of("equity") and sum(filter(None, money), Decimal(0)) > 0

    @cached_property
    def fetched(self) -> Decimal | None:
        """What was paid for the fraction, with a fee that was kept out of it; None where that is left open, or where
        something else may be in it as well."""
        paid = [leg.amount for leg in self.others]
        is_guess = not self.gains and bool(self.of("expense")) and len(self.usual) != 1
        if len(self.of("income")) > 1 or None in paid or is_guess:
            return None
        return sum(filter(None, paid), Decimal(0))

    @property
    def slack(self) -> Decimal:
        """How far off Beancount lets the sale be: half the last digit that is printed of its money, if a decimal."""
        return Decimal(1).scaleb(self.digits) / 2 if self.digits < 0 else Decimal(0)

    # What its amounts say.

    @property
    def is_typed(self) -> bool:
        """Whether the cost of the new shares is typed, and not left to Beancount."""
        return all(map(_stated_cost, self.came))

    @cached_property
    def spent(self) -> tuple[Decimal, Decimal] | None:
        """What the fraction cost by a cost typed for the new shares, or by the amounts, and how far their rounding may
        put it; None where one is left open, or where nothing is there to take a gain."""
        half = Decimal(1).scaleb(self.digits) / 2
        costs = [cost for leg in self.came if (cost := _stated_cost(leg))]
        if len(costs) == len(self.came):
            return self.cost - sum(cost for cost, _ in costs), sum(off for _, off in costs) + half
        amounts = [leg.amount for leg in self.beside if leg.amount is not None]
        if len(amounts) < len(self.beside) or all(leg.kind == "money" for leg in self.beside):
            return None
        return sum(amounts, Decimal(0)), half * (len(amounts) + 1)

    @property
    def is_all_gain(self) -> bool:
        """Whether a gain is typed that is all the money, as a dividend is."""
        return bool(self.gains) and self.spent is not None and abs(self.spent[0]) <= self.spent[1]

    @property
    def is_part_gain(self) -> bool:
        """Whether a gain is typed that is another amount: the new shares cost less than the old ones did."""
        return bool(self.gains) and self.spent is not None and not self.is_all_gain

    @cached_property
    def made(self) -> list[tuple[Fraction, Fraction, list[MovedLot]]]:
        """The ratio of the split by the amounts, at least and at most, for each lot that the fraction may have come out
        of, or for all at their average; none where they make it no fraction of a share."""
        if self.spent is None:
            return []
        out_of: dict[Fraction, list[MovedLot]] = {}
        for lot in self.lots:
            out_of.setdefault(Fraction(lot.cost.number), []).append(lot)
        out_of.setdefault(Fraction(self.cost) / Fraction(self.old), self.lots)
        found, (spent, off) = [], map(Fraction, self.spent)
        for each, lots in out_of.items():
            every = each * Fraction(self.old)
            if 0 < spent - off < spent + off < every:
                low, high = (Fraction(self.whole) * each / (every - spent - by) for by in (-off, off))
                if high * Fraction(self.old) < self.whole + 1:
                    found.append((low, high, lots))
        return found

    @cached_property
    def allowed(self) -> list[_Read]:
        """The split at the usual ratios that the amounts allow, with the lots that may have given the fraction."""
        found: dict[Fraction, list[MovedLot]] = {}
        for low, high, lots in self.made:
            others = Fraction(self.old - sum(lot.units for lot in lots))
            for ratio in _usual_between(low, high):
                if others * ratio <= self.whole:  # These have as much as the fraction.
                    found.setdefault(ratio, []).extend(lots)
        return [self._at(ratio, [lot for lot in self.lots if lot in lots]) for ratio, lots in found.items()]

    @cached_property
    def certain(self) -> _Read | None:
        """The split at the one usual ratio that the amounts give; None where they are so small that another is near."""
        if len(self.allowed) != 1:
            return None
        near = [_usual_between(low - 2 * (high - low), high + 2 * (high - low)) for low, high, _ in self.made]
        return self.allowed[0] if all(len(ratios) < 2 for ratios in near) else None

    @cached_property
    def sizes(self) -> list[tuple[Fraction, Fraction]]:
        """How large the fraction is at each of `made`, at least and at most."""
        old, whole = Fraction(self.old), Fraction(self.whole)
        return [(low * old - whole, high * old - whole) for low, high, _ in self.made]

    @property
    def is_vague(self) -> bool:
        """Whether the amounts are so small that their rounding leaves the size of the fraction open."""
        return any(high - low >= low / 10 for low, high in self.sizes)

    @property
    def by_amounts(self) -> _Read | None:
        """The split at the ratio that the amounts give, though splits come at no such one; None where they do not say
        it, or where the lots cost different amounts and which gave the fraction is left open."""
        if len({lot.cost.number for lot in self.lots}) > 1 or self.is_vague:
            return None
        return _Read(self.whole + _shortest(*self.sizes[0]), None, self.lots)

    # What its shares say.

    @property
    def is_even(self) -> bool:
        """Whether the whole shares are what a split gives with nothing left over, as 10 for 20 are."""
        ratio = Fraction(self.whole) / Fraction(self.old)
        return ratio.denominator <= 5 or _is_usual(ratio)

    @cached_property
    def usual(self) -> list[_Read]:
        """The split at each usual ratio that leaves a fraction beside its whole shares, or the first few. Where they
        make such a ratio by themselves, only at plainer ones."""
        made, most = (Fraction(count) / Fraction(self.old) for count in (self.whole, self.whole + 1))
        ratios = [ratio for ratio in _usual_between(made, most) if made < ratio < most]
        if self.is_even:
            ratios = [ratio for ratio in ratios if sum(ratio.as_integer_ratio()) < sum(made.as_integer_ratio())]
        return [self._at(ratio, self.lots) for ratio in ratios]

    def _at(self, ratio: Fraction, lots: Sequence[MovedLot]) -> _Read:
        return _Read(_as_units(Fraction(self.old) * ratio, self.cost / self.whole), ratio, lots)


class _Read(NamedTuple):
    """What the split is taken to be."""

    total: Decimal  # the new shares with the fraction
    ratio: Fraction | None  # new shares for old ones; None where splits come at no such one
    lots: Sequence[MovedLot]  # the old shares that the fraction may have come out of


# Ratios and numbers.


def _is_usual(ratio: Fraction) -> bool:
    """Whether splits come at a ratio of new shares to old ones: 1 for 10, 3 for 2, 5 for 2, 105 for 100."""
    if ratio < 1:
        return ratio.numerator == 1
    if ratio.denominator <= 2 or ratio >= 2:
        return ratio != 1 and ratio.denominator <= 2
    return ratio.denominator <= 5 or (ratio <= Fraction(11, 10) and not 100 % ratio.denominator)


def _usual_between(low: Fraction, high: Fraction) -> list[Fraction]:
    """The usual ratios from `low` to `high`, or the first few of them; none where that is no narrow range."""
    if low <= 0 or high - low > 5:
        return []
    if high < 1:
        first = math.ceil(1 / high)
        return [ratio for count in range(first, first + 5) if low <= (ratio := Fraction(1, count)) and _is_usual(ratio)]
    tops = {by: high for by in range(1, 6)} | {100: min(high, Fraction(11, 10))}
    steps = {Fraction(new, by) for by, top in tops.items() for new in range(math.ceil(low * by), 1 + int(top * by))}
    return sorted(ratio for ratio in steps if _is_usual(ratio))


def _named(ratio: Fraction) -> str:
    """A ratio as brokers name it: `1 for 2`, `11 for 10`, `105 for 100`."""
    by = 100 if ratio > 1 and ratio.denominator > 10 else ratio.denominator
    return f"{ratio * by} for {by}"


def _shortest(low: Fraction, high: Fraction) -> Decimal:
    """The number with the fewest decimals from `low` to `high`, near their middle."""
    places = next(places for places in range(100) if low <= round((low + high) / 2, places) <= high)
    return _decimal(round((low + high) / 2, places))


def _as_units(units: Fraction, each: Decimal) -> Decimal:
    """New shares that cost about `each`: exact where that takes few decimals, or rounded so far that what they cost
    keeps its cents. A lot so small that this leaves none of it keeps three digits (w1/783)."""
    exact = round(units, 8)
    if exact == units:
        return _decimal(exact)
    return _decimal(round(units, min(max(3, each.adjusted() + 4), 10)) or round(units, 2 - _decimal(units).adjusted()))


def _decimal(number: Fraction) -> Decimal:
    return Decimal(number.numerator) / number.denominator


def _whole_cost(lot: MovedLot) -> Decimal:
    cost: Decimal = lot.units * lot.cost.number
    return cost


def _tidy(number: Decimal) -> Decimal:
    """An amount without the digits that a price or a cost divided from a total leaves past its cents."""
    if _exponent(number) >= -8:
        return number
    short = number.normalize()
    return short if -8 <= _exponent(short) <= -2 else number.quantize(Decimal("0.01"))


def _plain(number: Decimal) -> str:
    return format(number.normalize(), "f")


# What it is told.


class _Told(NamedTuple):
    """The answer, in place of the postings that keep the dates of the lots, or `either` beside them."""

    text: str
    either: bool = False


_LOOKS_LIKE = "The money looks like cash for a fraction of a share"


def _told(split: _Split) -> _Told | None:
    """The two transactions to write, or why there are none; None for a split whose money is no part of it."""
    if split.certain is not None:
        return _Told(_sure(split, split.certain))
    if split.is_typed:
        return None  # The cost is there, and only the date is not.
    if split.is_part_gain:
        return _Told(_by_the_gain(split))
    either = split.is_even or split.is_all_gain
    if either and (not split.usual or (split.is_even and split.is_all_gain)):
        return None
    lead = "Or the money is cash for a fraction of a share" if either else _LOOKS_LIKE
    said = f"{lead}, and the transaction does not say how large it is."
    return _Told(f"{said} {_open(split)}", either)


def _by_the_gain(split: _Split) -> str:
    """What a gain is told with which the fraction is none that a usual split leaves, or that leaves it open."""
    if not split.made or (split.is_even and not split.allowed and len(split.usual) != 1):
        return _off(split)
    if split.allowed or (len(split.usual) != 1 and split.is_vague):
        return f"{_LOOKS_LIKE}, and these amounts fit more than one size of it. {_open(split)}"
    if len(split.usual) != 1 and split.by_amounts is not None:
        return _sure(split, split.by_amounts)
    return f"{_LOOKS_LIKE}, but no usual split leaves one of the size that these amounts say. {_open(split)}"


def _sure(split: _Split, read: _Read) -> str:
    """The two transactions where the amounts give the fraction."""
    assert split.spent is not None
    fraction = f"{_plain(read.total - split.whole)} of a new share"
    if len(read.lots) == 1 < len(split.lots):
        fraction += f" of the lot {read.lots[0].spec}"
    if read.ratio is not None:
        fraction += f" at {_named(read.ratio)}"
    else:
        ratio = f"{_plain(split.old)} {split.share} became {_plain(read.total)}"
        fraction += f". So {ratio}, which is no usual ratio: check the amounts first"
    return (
        f"The money is for a fraction of a share: by these amounts, {split.said(split.spent[0])} of the "
        f"{split.said(split.cost)} that the {_plain(split.old)} {split.share} cost, which is {fraction}. "
        f"{_do(split).capitalize()}. {_forms(split, read)}"
    )


def _open(split: _Split) -> str:
    """The two transactions at the one usual ratio that fits, which nothing in the transaction confirms, or with the
    units left open; and the sale, where the money may be for old shares."""
    if len(split.usual) != 1:
        return f"{_to_fill_in(split)}{_sold_instead(split)}"
    read = split.usual[0]
    assert read.ratio is not None
    return (
        f"If the split was {_named(read.ratio)}, so that the {_plain(split.old)} {split.share} became "
        f"{_plain(read.total)} and {_plain(read.total - split.whole)} was paid out, {_do(split)}. "
        f"{_forms(split, read)} At another ratio, the units and the costs are others.{_sold_instead(split)}"
    )


def _do(split: _Split) -> str:
    row = split.proposal.row(split.entry.meta["lineno"])
    return "replace the row with two" if row is not None and row.form == "rows" else "write two transactions instead"


def _to_fill_in(split: _Split) -> str:
    """The two transactions with the units left open."""
    from beancount.core.data import Booking

    new = [
        f"{split.account} UNITS {split.share} {_lot_spec(lot.cost, split.money(_tidy(_whole_cost(lot))))}"
        for lot in split.lots
    ]
    counts = _listed([_plain(lot.units) for lot in split.lots])
    booking = split.proposal.booking(split.account)
    lots = _booked_legs(f"{split.account} {_plain(lot.units)} {split.share} {lot.spec}" for lot in split.lots)
    spec = _lot_spec(_lots_taken(split.account, lots, Decimal(1), booking)[0].cost, "COST")[1:-1]
    if booking is not Booking.NONE:
        spec = spec.replace(f"COST {split.currency}, ", "")  # The date finds the lot.
    price = f"@@ {split.said(split.fetched)}" if split.fetched is not None else f"@ PRICE {split.currency}"
    sale = shlex.quote(f"{split.account} -FRACTION {split.share} {spec} {price}")
    said = [
        f"{_do(split).capitalize()}. The split whole: {_listed([*_given_up(split), *map(shlex.quote, new)])}, where "
        f"UNITS is {counts} times the split's ratio, with the fraction. Then the fraction sold, where FRACTION is what "
        f"UNITS {'has' if len(new) == 1 else 'have in all'} over {_plain(split.whole)}: "
        f"{_listed([sale, *_beside_the_sale(split, None)])}.{_left_open(sale)}"
    ]
    return " ".join([*said, *_which_gave(split, split.lots)])


def _off(split: _Split) -> str:
    """That the amounts make no fraction of a share. What the new shares cost is not said."""
    assert split.spent is not None
    form = f"{split.account} {_plain(split.whole)} {split.share} {_lot_spec(split.lots[0].cost, 'TOTAL')}"
    how = f"with the lot's date: {shlex.quote(form)}" if len(split.lots) == 1 else "in a posting for each lot's date"
    return (
        f"With all that the {_plain(split.old)} {split.share} cost, {split.said(split.cost)}, the transaction would be "
        f"{split.said(abs(split.spent[0]))} off, and no fraction of a share that a usual split leaves costs that. "
        f"Write what the {_plain(split.whole)} {split.share} cost, {how}."
    )


def _sold_instead(split: _Split) -> str:
    """The sale to write where the money may be for old shares: it is worth a new one, or no usual ratio fits."""
    fetched, sold = split.fetched, split.old - split.whole
    if fetched is None or sold < 0 or len(split.out) > 1 or (split.usual and fetched * split.whole < split.cost):
        return ""
    lot = closed_up(split.proposal.written_line(split.out[0])).partition("{")[2]
    if lot.startswith("{"):
        return ""  # The cost of all of them.
    sale = f"{split.account} -{_plain(sold)} {split.share} {{{lot} {_prices(split, [sold], fetched)[0]}"
    legs = _listed([shlex.quote(sale), *_beside_the_sale(split, None)])
    return f" If nothing was split and {_plain(sold)} {split.share} were sold, write only the sale: {legs}."


# The postings.


def _forms(split: _Split, read: _Read) -> str:
    """The two transactions, and what to know of their lots."""
    new, uneven = _new_lots(split, read.total)
    given = [*_given_up(split), *(shlex.quote(leg) for legs in new for leg in legs)]
    pool, fraction = [], read.total - split.whole
    for lot, legs in zip(split.lots, new, strict=True):
        parts = _booked_legs(legs) if lot in read.lots else []
        pool += [part for part in parts if part.units.number >= fraction][:1] or parts  # One sale, where one can be.
    booking = split.proposal.booking(split.account)
    sold = _lots_taken(split.account, pool, fraction, booking)
    sale = _listed(_sale(split, sold, is_known=len(read.lots) == 1))
    said = f"The split whole: {_listed(given)}. Then the fraction sold: {sale}.{_left_open(sale)}"
    return " ".join([said, *_which_gave(split, read.lots), *_rewritten_costs(uneven, [])])


def _which_gave(split: _Split, lots: Sequence[MovedLot]) -> list[str]:
    """That the lot of the fraction is the first of `lots`, where nothing says which of several gave it."""
    booking = split.proposal.booking(split.account)
    how = "gave the fraction"
    return [_taken_in_order(split.account, len(split.lots), split.share, booking, how)] if len(lots) > 1 else []


def _given_up(split: _Split) -> list[str]:
    """The old shares as typed, or with their lots in an account under NONE booking, which takes only one named so."""
    from beancount.core.data import Booking

    if split.proposal.booking(split.account) is Booking.NONE:
        return [shlex.quote(_leg_at_cost(leg)) for leg in _reductions(split.lots)]
    return [shlex.quote(closed_up(split.proposal.written_line(leg))) for leg in split.out]


def _new_lots(split: _Split, total: Decimal) -> tuple[list[list[str]], list[str]]:
    """The postings that add the `total` new shares, for each lot, and the costs that do not divide evenly.

    A lot bought at a total cost holds that and a rounding past its cents, which adding up what several lots cost may
    lose. The postings are those that balance as Beancount adds them.
    """
    owed = [_whole_cost(lot) for lot in split.lots]
    ways = [_lots_at(split, total, costs) for costs in (owed, [_tidy(cost) for cost in owed])]
    for legs, uneven in ways:
        added = _booked_legs(leg for each in legs for leg in each)
        if sum((leg.units.number * leg.cost.number for leg in added), -split.cost) == 0:
            return legs, uneven
    return ways[0]


def _lots_at(split: _Split, total: Decimal, costs: Sequence[Decimal]) -> tuple[list[list[str]], list[str]]:
    """The postings that add the `total` new shares at the `costs` of the lots."""
    of_each = [Fraction(total) * Fraction(lot.units) / Fraction(split.old) for lot in split.lots]
    shares = [_as_units(units, split.cost / total) for units in of_each]
    # The last lot takes what rounding leaves, or the largest where that is no small part of the last (w1/783).
    rest = Fraction(total - sum(shares[:-1], Decimal(0)))
    at = -1 if abs(rest - of_each[-1]) * 100 <= of_each[-1] else of_each.index(max(of_each))
    shares[at] = total - (sum(shares, Decimal(0)) - shares[at])
    legs, uneven = [], []
    for lot, units, owed in zip(split.lots, shares, costs, strict=True):
        if (each := _exact_quotient(owed, units)) is not None:
            cost = _lot_spec(lot.cost._replace(number=split.money(each)))
            legs.append([f"{split.account} {_plain(units)} {split.share} {cost}"])
            continue
        cut = Fraction(owed) / Fraction(units) % Fraction(1, 100)
        if cut * min(Fraction(units), Fraction(1)) > Fraction(1, 1000):
            # With the cost of a share cut to the cent, that of the fraction would be a cent off.
            owed = owed.quantize(Decimal(1).scaleb(min(_exponent(owed), -4)))
        legs.append(_total_cost_legs(split.account, Decimal(_plain(units)), split.share, lot.cost, owed))
        uneven.append(f"{split.said(owed)} over {_plain(units)} {split.share}")
    return legs, uneven


def _sale(split: _Split, sold: Sequence[MovedLot], is_known: bool) -> list[str]:
    """The transaction that sells the fraction, out of the new lots `sold`, whether it `is_known` that they gave it."""
    basis, fetched = sum(map(_whole_cost, sold), Decimal(0)), split.fetched
    incomes = [leg.amount for leg in split.of("income")]
    if fetched is None and is_known and len(incomes) == 1 and incomes[0] is not None and incomes[0] < basis:
        # The money, or the fee, is what is left open.
        fetched = split.money((basis - incomes[0]).quantize(Decimal(1).scaleb(split.digits)))
    prices = _prices(split, [lot.units for lot in sold], fetched)
    legs = [
        shlex.quote(f"{split.account} -{_plain(lot.units)} {split.share} {lot.spec} {price}")
        for lot, price in zip(sold, prices, strict=True)
    ]
    gain = None if fetched is None else fetched - basis
    return [*legs, *_beside_the_sale(split, gain, is_worked_out=fetched != split.fetched)]


def _left_open(sale: str) -> str:
    """What the price or the cost of the fraction is counted by, where it is left open: its units are a part of one."""
    names = [f"{name} is for one whole new share." for name in ("COST", "PRICE") if f"{name} " in sale]
    return " ".join(["", *names])


def _prices(split: _Split, units: Sequence[Decimal], fetched: Decimal | None) -> list[str]:
    if fetched is None:
        return [f"@ PRICE {split.currency}"] * len(units)
    return _sale_prices(units, split.money(fetched), split.currency)


def _beside_the_sale(split: _Split, gain: Decimal | None, *, is_worked_out: bool = False) -> list[str]:
    """The other postings, with the gain left to Beancount, or the money where the price `is_worked_out` from the gain;
    none for a `gain` of nothing, which it would not fill in."""
    others = [
        f"'{leg.posting.account}' with no amount" if is_worked_out and leg.amount is None else _as_typed(split, leg)
        for leg in split.others
    ]
    if gain is not None and abs(gain) <= split.slack:
        return others
    if not split.gains or (split.gain_kind == "expense" and gain is not None and gain > 0):
        return [*others, "an income account with no amount for the gain"]
    left = next((leg for leg in split.gains if leg.amount is None), split.gains[0])
    return others + [
        f"'{leg.posting.account}' with no amount" if leg is left and not is_worked_out else _as_typed(split, leg)
        for leg in split.gains
    ]


def _as_typed(split: _Split, leg: _Beside) -> str:
    """A posting beside the shares, with all its digits: Beancount rounds a gain that it fills in to those."""
    account = leg.posting.account
    if leg.amount is None:
        return shlex.quote(f"{account} AMOUNT {split.currency}")
    if _exponent(leg.amount) > split.digits and not leg.posting.price:
        return shlex.quote(f"{account} {format(split.money(leg.amount), 'f')} {split.currency}")
    return shlex.quote(closed_up(split.proposal.written_line(leg.posting)))
