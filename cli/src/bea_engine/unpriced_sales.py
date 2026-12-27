"""Whether a lot reduction written without a price sold anything, by what the rest of its entry says.

`report capital-gains` counts a sale by its price. A reduction without one is
either a move that carries its basis along, which the report does not mention,
or it may have booked a gain that the totals leave out, and then the report
names it (w1/308). Two kinds of entry carry a basis along:

- The commodity comes back in: a split, a transfer, a return of capital.
- Every posting is a lot held at cost: a ticker change, a stock-for-stock
  merger (w1/633).

The commodity also comes back in where a gain is booked (w1/763): units sold
and bought back, a split with cash for half a share, one lot of a transfer
sold on the way. So the first kind is asked where the cost of the lots went.
Lots that come back at the cost they left at are carried, whatever else the
entry books. For the rest:

- Sold and bought back: income, or a loss an expense, takes at least half of
  what selling the units at the cost they come back at realizes. Half, since
  the sale may be at another price than the purchase, or net of a fee; `bea
  add` asks the same of a lot that comes back with no date (w1/704).
- Sold in part: some of the cost stays behind, fewer units come back than the
  entry's own ratio gives, and income or an expense is posted.
- A distribution above the cost: the lot comes back at no cost, and income
  takes what was paid beyond it.

An income or an expense posting alone says nothing. A dividend beside a
transfer, a split or a return of capital, reinvested or paid out, is not taken
out of the lots, and neither is a fee or a tax. Cash and equity that take the
whole difference realize nothing.
"""

from __future__ import annotations

import datetime
from collections import defaultdict
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from decimal import Decimal
from fractions import Fraction
from functools import cached_property
from typing import Any, Literal

#: How the units of a reduction without a price left, for the way to price them.
Unpriced = Literal["sold", "bought_back", "in_part", "distribution"]

#: The most steps a split's ratio has, `3:2` having 2: past them, whole shares were cut from a finer one.
_STEPS = 50

_NONE = Fraction(0)
_CENT = Fraction(1, 100)


def _digit(number: Decimal) -> Fraction:
    """The last digit a number is written with, at most 1: `0.01` for `33.30`."""
    exponent = number.as_tuple().exponent
    return Fraction(1, 10 ** -min(exponent, 0)) if isinstance(exponent, int) else _NONE


@dataclass(eq=False)
class _Leg:
    """Units an entry gives up or takes in, at their cost per unit, both without a sign."""

    units: Fraction
    cost: Fraction
    lot: tuple[datetime.date | None, str | None]  # the date and the label
    units_off: Fraction  # how far rounding may put the units
    cost_off: Fraction  # and the cost per unit
    left: Fraction = field(init=False)  # the units that nothing at the same cost makes up for

    def __post_init__(self) -> None:
        self.left = self.units


def _units(legs: Iterable[_Leg]) -> Fraction:
    return sum((leg.left for leg in legs), _NONE)


def _cost(legs: Iterable[_Leg]) -> Fraction:
    return sum((leg.left * leg.cost for leg in legs), _NONE)


def _rounded(out: list[_Leg], back: list[_Leg]) -> bool | None:
    """Whether the units that come back are a plain ratio of those that left only once rounded; None for no ratio."""
    left, came, off = _units(out), _units(back), sum((leg.units_off for leg in back), _NONE)
    for step in range(1, _STEPS + 1):
        for new, old in ((round(came * step / left), step), (step, round(left * step / came) or 1)):
            if (missed := abs(left * new - came * old)) <= off * old:
                return missed > 0
    return None


def _off(out: list[_Leg], back: list[_Leg]) -> Fraction:
    """How far rounding may put the cost of the units that come back from that of the units that left."""
    # A cost is rounded to cents, or as coarsely as those of the lots that left are written, and a total to a cent.
    coarsest = max(_CENT / 2, *(leg.cost_off for leg in out))
    off = sum((leg.left * min(leg.cost_off, coarsest) + _CENT for leg in back), _NONE)
    return off + sum((leg.units_off * leg.cost for leg in back), _NONE) if _rounded(out, back) else off


def _carries(out: list[_Leg], back: list[_Leg]) -> bool:
    """Whether all the units come back at the whole cost of those that left, as a split's do."""
    return _rounded(out, back) is not None and abs(_cost(back) - _cost(out)) <= _off(out, back)


class _Lots:
    """The units of one commodity, in one cost currency, that an entry gives up and takes back in."""

    def __init__(self) -> None:
        self.out: list[_Leg] = []
        self.back: list[_Leg] = []
        self.bought = _NONE  # what units bought beside those that come back cost

    def settle(self) -> None:
        """Leave out what is carried or bought, so that what stays was sold, or changed its cost."""
        self._match(lambda leg: (leg.cost, leg.lot))
        self._match(lambda leg: leg.cost)
        split: dict[Any, tuple[list[_Leg], list[_Leg]]] = defaultdict(lambda: ([], []))
        for side, legs in enumerate((self.out, self.back)):
            for leg in legs:
                if leg.left:
                    split[leg.lot][side].append(leg)
        for out, back in split.values():
            if out and back and _carries(out, back):
                for leg in (*out, *back):
                    leg.left = _NONE
        self.out = [leg for leg in self.out if leg.left]
        self.back = [leg for leg in self.back if leg.left]
        if not self.out:
            return
        # Units beside those that come back are a purchase, as of a dividend. Every lot may come back
        # under its date, or all of them in one posting at their whole cost.
        lots = {leg.lot for leg in self.out}
        back = [leg for leg in self.back if leg.lot in lots]
        if {leg.lot for leg in back} != lots:
            back = next(([leg] for leg in self.back if _carries(self.out, [leg])), self.back)
        self.bought = _cost(self.back) - _cost(back)
        self.back = back

    def _match(self, name: Callable[[_Leg], Any]) -> None:
        """Take units that come back at the cost they left at out of both sides."""
        came: dict[Any, Fraction] = defaultdict(Fraction)
        for leg in self.back:
            came[name(leg)] += leg.left
        met: dict[Any, Fraction] = defaultdict(Fraction)
        for leg in self.out:
            same = min(leg.left, came[name(leg)])
            leg.left -= same
            came[name(leg)] -= same
            met[name(leg)] += same
        for leg in self.back:
            same = min(leg.left, met[name(leg)])
            leg.left -= same
            met[name(leg)] -= same

    @property
    def realizes(self) -> Fraction:
        """What selling the units that left at the cost they come back at books, for a lot that is held."""
        return _units(self.out) * _cost(self.back) / _units(self.back) - _cost(self.out)


class UnpricedSales:
    """What the reductions without a price in one entry did."""

    def __init__(self, entry: Any, options: Mapping[str, Any]) -> None:
        self._entry = entry
        self._income = options.get("name_income", "Income")
        self._expenses = options.get("name_expenses", "Expenses")
        self._equity = options.get("name_equity", "Equity")
        self._trades: dict[tuple[str, str, bool], _Trade] = {}

    @cached_property
    def _numbered(self) -> list[Any]:
        return [leg for leg in self._entry.postings if isinstance(getattr(leg.units, "number", None), Decimal)]

    def kind(self, posting: Any) -> Unpriced | None:
        """How a reduction without a price sold its units; None where they only carry their cost along."""
        units = posting.units
        held = units.number < 0
        against = [leg for leg in self._numbered if leg.units.number and (leg.units.number > 0) == held]
        if not any(leg.units.currency == units.currency for leg in against):
            lots = len(self._numbered) == len(self._entry.postings) and all(map(_lot_cost, self._entry.postings))
            return None if against and lots else "sold"
        key = (units.currency, posting.cost.currency, held)
        if (trade := self._trades.get(key)) is None:
            roots = self._income, self._expenses, self._equity
            trade = self._trades[key] = _Trade(self._entry.date, self._numbered, key, roots)
        return trade.kind(posting)


def _lot_cost(leg: Any) -> Any:
    """A lot posting's cost, or None for one with no cost, or with none booked."""
    from beancount.core.position import Cost

    return leg.cost if isinstance(leg.cost, Cost) and isinstance(leg.cost.number, Decimal) else None


def _price_in(leg: Any, currency: str) -> Decimal | None:
    """A posting's price per unit in that currency, or None."""
    price = leg.price
    if price is None or not isinstance(price.number, Decimal) or price.currency != currency:
        return None
    return price.number


def _per_unit(leg: Any) -> tuple[Decimal, str]:
    """What a unit of a posting weighs in the entry: its cost, else its price, else itself."""
    if (cost := _lot_cost(leg)) is not None:
        return cost.number, cost.currency
    if leg.price is not None and isinstance(leg.price.number, Decimal):
        return leg.price.number, leg.price.currency
    return Decimal(1), leg.units.currency


class _Trade:
    """One commodity that an entry gives up and takes back in, in one cost currency, and what the rest of it posts."""

    def __init__(
        self, day: datetime.date, numbered: list[Any], key: tuple[str, str, bool], roots: tuple[str, str, str]
    ) -> None:
        commodity, currency, held = key
        income_root, expenses_root, equity_root = roots
        self._day = day
        self._sign = 1 if held else -1  # a short runs the other way round
        self._lots = _Lots()
        self._others: dict[str, _Lots] = defaultdict(_Lots)
        self._legs: dict[int, _Leg] = {}
        #: What each account was credited as income, or debited as an expense, a gain above nothing.
        income: dict[str, Fraction] = defaultdict(Fraction)
        spent: dict[str, Fraction] = defaultdict(Fraction)
        self._money = _NONE  # what cash and other accounts, equity aside, took in; below nothing for what they paid
        self._moved = self._moved_off = _NONE  # what lots of other commodities took in
        back_in, income_in = set(), set()  # other currencies the units come back in, and income is in
        counted = digit = _NONE
        given_up = {
            (leg.account, leg.cost)
            for leg in numbered
            if leg.units.currency == commodity and leg.price is None and (leg.units.number < 0) == held
        }
        for leg in numbered:
            number, cost, root = Fraction(leg.units.number), _lot_cost(leg), leg.account.split(":", 1)[0]
            per_unit, worth_in = _per_unit(leg)
            worth = number * Fraction(per_unit)
            ours, leaves = leg.units.currency == commodity, (number < 0) == held
            if worth_in != currency:
                if root == income_root and cost is None:
                    income_in.add(worth_in)
                elif ours and not leaves:
                    back_in.add(worth_in)
                continue
            if root == income_root and cost is None:
                income[leg.account] -= worth
                digit = max(digit, _digit(leg.units.number))
                continue
            if cost is not None and (price := _price_in(leg, currency)) is not None:
                gain = -number * (Fraction(price) - Fraction(per_unit))
                # A sale with its price is a row of its own, and so is one that this entry takes back.
                undoes = ours and not leaves and gain and (leg.account, leg.cost) in given_up
                if undoes or (leaves if ours else number < 0):
                    counted += gain
                    self._money += worth - gain
                    continue
            if ours and (cost is not None or not leaves):
                self._legs[id(leg)] = self._add(self._lots, leg, leaves)
            elif cost is not None:
                self._moved += worth
                self._moved_off += self._add(self._others[leg.units.currency], leg, number < 0).cost_off * abs(number)
            elif root == expenses_root:
                spent[leg.account] -= worth
                digit = max(digit, _digit(leg.units.number))
            elif root != equity_root:
                self._money += worth
        self._booked = {*income.values(), *spent.values()}
        self.income, self.spent = sum(income.values(), _NONE), -sum(spent.values(), _NONE)
        if counted:
            self._leave_out(counted, digit)
        self._lots.settle()
        self._money += self._sign * self._lots.bought
        # Bought back in another currency: what is booked there is the gain.
        self._sold_abroad = bool(back_in & income_in)
        self._verdict = self._judge()

    def _add(self, lots: _Lots, leg: Any, leaves: bool) -> _Leg:
        cost, digit = _lot_cost(leg), _digit(leg.units.number)
        per_unit, _ = _per_unit(leg)
        one = _Leg(
            abs(Fraction(leg.units.number)),
            Fraction(per_unit),
            (cost.date, cost.label) if cost is not None else (self._day, None),
            # Whole shares are counted, not rounded, and funds round to hundredths or finer.
            digit / 2 if digit <= _CENT else _NONE,
            _digit(per_unit) / 2,
        )
        (lots.out if leaves else lots.back).append(one)
        return one

    def _leave_out(self, counted: Fraction, digit: Fraction) -> None:
        """Take the gains of the entry's own rows out of what income and expenses take."""
        if counted < 0 < self.spent:
            loss = min(self.spent, -counted)
            self.spent -= loss
            counted += loss
        self.income -= counted
        # Booking rounds the amount it fills in, and a `@@` total keeps 28 digits of its price: cash has the rest.
        if abs(self.income) <= digit:
            self._money, self.income = self._money - self.income, _NONE
        if abs(self.spent) <= digit:
            self._money, self.spent = self._money + self.spent, _NONE

    def kind(self, posting: Any) -> Unpriced | None:
        leg = self._legs[id(posting)]
        if self._verdict is None or not leg.left:
            return None
        if self._verdict == "distribution":
            return "distribution" if leg.cost * _units(self._lots.out) < self._money else None
        return "in_part" if leg.left < leg.units else self._verdict

    def _judge(self) -> Unpriced | None:
        """What was done with the units that are left once the carried ones are out."""
        out, back = self._lots.out, self._lots.back
        if not out:
            return None
        if not self.income and not self.spent:
            return "sold" if not back and self._sold_abroad else None
        moved = self._sign * self._moved
        if not back:
            # Units that an expense takes at their cost are spent, as a fee paid in them is, not sold.
            return "sold" if self.income or self._sign * self._money + moved > 0 else None
        given, got, rounding = _cost(out), _cost(back), _off(out, back)
        if moved and min(abs(given - moved), abs(given - got - moved)) <= rounding + self._moved_off:
            return None  # Lots of other commodities took what the units left of their cost.
        whole_cost, as_many = abs(got - given) <= rounding, _units(out) == _units(back)
        new = all(leg.lot[0] == self._day for leg in back) and all(leg.lot[0] and leg.lot[0] < self._day for leg in out)
        if (new or not whole_cost) and self._takes_difference(whole_cost):
            return "bought_back"
        if whole_cost:
            # Whole shares that miss a fraction, and cash for it: their cost, rounded, does not show it.
            return "in_part" if self._sign * self._money > 0 and _rounded(out, back) is None else None
        whole_shares = all(leg.left.denominator == 1 for leg in back)
        if whole_shares and not as_many and 0 < given - got < sum(leg.cost for leg in back):
            return "in_part"
        if new and self._is_near():
            return "bought_back"
        lost = -self.income > rounding  # a dividend is credited, never debited
        if got > given:
            return "bought_back" if lost else None
        # Lots of others that income paid for were bought, not spun off.
        spun_off = 0 < moved < given - got and abs(moved - self.income) > self._moved_off
        if not as_many or lost or spun_off:
            return "in_part"
        # As many units at a lower cost: a return of capital, where only what exceeds the cost is a gain.
        return "distribution" if self.income > 0 and any(not leg.cost for leg in back) else None

    def _takes_difference(self, whole_cost: bool) -> bool:
        """Whether income, or income net of expenses, takes most of what selling at the new cost realizes.

        Beside units that come back at their whole cost an expense is a fee, unless it is just that difference.
        """
        out, back, realizes = self._lots.out, self._lots.back, self._sign * self._lots.realizes
        if abs(realizes) <= _off(out, back) * _units(out) / _units(back):
            return False
        booked = {self.income} if whole_cost else {self.income, self.income - self.spent}
        # Another commodity sold and bought back in the entry has its own share in what is booked.
        elsewhere = _NONE
        for other in self._others.values():
            other.settle()
            if other.out and other.back and abs(_cost(other.back) - _cost(other.out)) > _off(other.out, other.back):
                elsewhere += other.realizes
        booked |= {gain - elsewhere for gain in booked}
        return realizes in self._booked or any(gain / realizes >= Fraction(1, 2) for gain in booked)

    def _is_near(self) -> bool:
        """Whether the units that came back were bought for about what those that left fetched."""
        out, back = self._lots.out, self._lots.back
        paid = _cost(back) * _units(out)
        fetched = (_cost(out) + self._sign * (self.income - self.spent)) * _units(back)
        return 4 * abs(fetched - paid) <= paid
