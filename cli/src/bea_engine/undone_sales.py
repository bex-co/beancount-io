"""Which sale an entry takes back when it puts units back into their lot (w1/733).

`bea update` changes no price, amount or lot, so a sale recorded wrong is
undone and recorded again. The undoing entry puts the units back into the lot
they left, which runs the same way as a purchase does, and `report
capital-gains` read it as one: the undone sale stayed in the report beside the
right one, and the year's gain no longer tied to the books.

What the entry itself says tells the two apart. It has to name a lot the
account sold units of (commodity, cost, date and label), dated no later, and
give the sale back:

- It takes the gain back: an income account is posted to the way its price
  says, or an expense account that took the loss is credited. An account the
  sale posted to counts as it is; another one counts beside a cash leg.
- A sale at cost has no gain to take back. Then the entry has to be at the
  sale's price and take the cash from an account the sale paid it into.
- On the lot's own date a purchase opens the very same lot, so there the entry
  has to give back both the gain and the cash, to the accounts of that sale.

A purchase pays the lot's cost and gives no gain back. A transfer, a split or
a return of capital gives up the same commodity in the same entry, and a lot
carried through equity posts to no account of the sale. A cover of a short is
undone the same way, with every sign turned round.

An undone purchase is told the same way from a sale without a price: all it
posts to are lots and accounts its purchase posted to, the other way. An
assigned option or a merger paid partly in cash takes another lot in. Equity
alone is no purchase: a lot comes in and goes out through it unsold.
"""

from __future__ import annotations

import datetime
from collections import defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from decimal import Decimal, localcontext
from functools import cached_property
from typing import Any, NamedTuple

#: An account and a currency posted to it outside the lots.
_Leg = tuple[str, str]

#: A lot: its account, its commodity and its cost, with the date and the label.
LotKey = tuple[str, str, Any]

#: How far two prices, or a gain and none, may be apart: a `@@` total over its units keeps 28 digits.
_RESIDUE = Decimal("1e-12")


def _side(number: Decimal) -> int:
    """1 for a debit, -1 for a credit, 0 for nothing."""
    return (number > 0) - (number < 0)


def _sides(entry: Any) -> dict[_Leg, int]:
    """Which way an entry posts to each account outside the lots."""
    sums: dict[_Leg, Decimal] = defaultdict(Decimal)
    for leg in entry.postings:
        if leg.cost is None and isinstance(getattr(leg.units, "number", None), Decimal):
            sums[leg.account, leg.units.currency] += leg.units.number
    return {leg: _side(number) for leg, number in sums.items() if number}


def _lots(entry: Any) -> dict[tuple[str, str, Decimal, str], int]:
    """Which way an entry posts to each lot, by its cost alone: a `"NONE"` sale names no date."""
    return {
        (leg.account, leg.units.currency, leg.cost.number, leg.cost.currency): _side(leg.units.number)
        for leg in entry.postings
        if leg.cost is not None and isinstance(getattr(leg.units, "number", None), Decimal)
    }


def long_held(acquired: datetime.date | None, sold: datetime.date) -> bool | None:
    """Whether a lot was held for more than one year, or None where its date is not known or comes after the sale.

    That is by calendar date, not by 365 days: a year spanning 29 February
    has 366, so a lot held exactly one year passed the day count (w1/249).
    Comparing (year, month, day) treats 29 February plus a year as 28 February.
    """
    if acquired is None or acquired > sold:
        return None
    return (sold.year, sold.month, sold.day) > (acquired.year + 1, acquired.month, acquired.day)


def _exactly(left: Decimal, right: Decimal) -> Decimal:
    """`left + right` in every digit: the default context rounds past 28."""
    with localcontext() as wide:
        wide.prec = 200
        return left + right


def _lot_price(leg: Any) -> Decimal | None:
    """A lot posting's price in its cost's currency, or None."""
    price = leg.price
    if price is None or not isinstance(price.number, Decimal) or price.currency != leg.cost.currency:
        return None
    return price.number


@dataclass(eq=False)
class Sale:
    """Units a posting sold out of a lot, or covered a short with, and how long that lot was held."""

    entry: Any
    posting: Any
    quantity: Decimal
    acquired: datetime.date | None
    label: str | None
    held_days: int | None
    long_held: bool | None
    left: Decimal = field(init=False)  # what no entry has taken back yet

    def __post_init__(self) -> None:
        self.left = self.quantity

    @cached_property
    def sides(self) -> dict[_Leg, int]:
        return _sides(self.entry)

    @property
    def price(self) -> Decimal | None:
        return _lot_price(self.posting)


class Taken(NamedTuple):
    """Units of one sale that a posting takes back; `start` is how many of the posting's came before them."""

    sale: Sale
    start: Decimal
    quantity: Decimal


@dataclass(eq=False)
class Return:
    """A posting that puts units into a lot, which may take a sale back."""

    entry: Any
    posting: Any
    held: Decimal  # what the lot held before it
    place: tuple[int, int]  # its entry's and its own, in the ledger's order
    taken: Decimal = Decimal(0)

    @cached_property
    def sides(self) -> dict[_Leg, int]:
        return _sides(self.entry)

    @property
    def left(self) -> Decimal:
        return _exactly(self.posting.units.number.copy_abs(), -self.taken)

    @property
    def price(self) -> Decimal | None:
        return _lot_price(self.posting)

    @cached_property
    def gain(self) -> Decimal:
        """What the entry's prices say it posts to take gains and losses back: above 0 for a gain."""
        total = scale = Decimal(0)
        for leg in self.entry.postings:
            units, cost = getattr(leg.units, "number", None), getattr(leg.cost, "number", None)
            if not isinstance(units, Decimal) or not isinstance(cost, Decimal):
                continue
            price = _lot_price(leg)
            if price is not None and leg.cost.currency == self.posting.cost.currency:
                total += units * (price - cost)
                scale += units.copy_abs() * (price.copy_abs() + cost.copy_abs())
        return total if total.copy_abs() > scale * _RESIDUE else Decimal(0)

    def is_dust(self, gain: Decimal) -> bool:
        """Whether an amount is too small for the entry to post, at the finest places its own are written with."""
        places = [
            int(leg.units.number.as_tuple().exponent)
            for leg in self.entry.postings
            if leg.cost is None
            and isinstance(getattr(leg.units, "number", None), Decimal)
            and leg.units.currency == self.posting.cost.currency
        ]
        return not gain or gain.copy_abs() < Decimal(1).scaleb(min([0, *places]))


class SoldLots:
    """What each lot sold and has not got back, followed through the ledger in its order."""

    def __init__(self, options: Mapping[str, Any]) -> None:
        self._money = {options.get("name_assets", "Assets"), options.get("name_liabilities", "Liabilities")}
        self._income = options.get("name_income", "Income")
        self._expenses = options.get("name_expenses", "Expenses")
        self._equity = options.get("name_equity", "Equity")
        self._sales: dict[LotKey, list[Sale]] = defaultdict(list)
        self._bought: dict[LotKey, list[Any]] = defaultdict(list)  # the entries that put units into each lot
        # A day's entries load by line, whatever file each is in, so one that
        # undoes a sale may come before it.
        self._waiting: dict[LotKey, list[Return]] = defaultdict(list)
        self._day: datetime.date | None = None

    def books_gain(self, entry: Any) -> bool:
        """Whether an entry that gives up a lot may book a gain: to income, or a loss or a fee to expenses."""
        return any(
            self._root(leg) == self._income or (self._root(leg) == self._expenses and side > 0)
            for leg, side in _sides(entry).items()
        )

    def undoes_purchase(self, entry: Any, lots: Iterable[LotKey]) -> bool:
        """Whether an entry that gives up a lot takes back a purchase that filled it, posting to nothing else."""
        back, given_up = _sides(entry), _lots(entry)
        return any(self._root(leg) != self._equity for leg in back) and any(
            _turned(back, _sides(bought)) and _turned(given_up, _lots(bought))
            for key in lots
            for bought in self._bought.get(key, ())
        )

    def sold(self, sale: Sale, lots: Iterable[LotKey]) -> list[tuple[Return, Taken]]:
        """Record a sale under each key that names its lot; answers what entries of its day before it take back."""
        self._turn_to(sale.entry.date)
        taken = []
        for key in dict.fromkeys(lots):
            self._sales[key].append(sale)
            for back in self._waiting.get(key, ()):
                # Units the lot did not hold before the entry are the ones sold, so it is their purchase.
                held = back.held.copy_abs() >= sale.quantity
                if back.left and sale.left and held and self._undoes(back, sale):
                    taken.append((back, self._take(back, sale)))
        return taken

    def take_back(self, back: Return) -> list[Taken]:
        """The sales a posting takes back, up to its units; none for a purchase or a transfer.

        The sale nearest to the entry's price comes first, among those one
        whose every account it posts back to, then one of as many units, then
        the latest: a mistake is found soon after it is made.
        """
        self._turn_to(back.entry.date)
        units, cost = back.posting.units, back.posting.cost
        key = (back.posting.account, units.currency, cost)
        found = [sale for sale in self._sales.get(key, ()) if sale.left and self._undoes(back, sale)]
        taken: list[Taken] = []
        while back.left and found:
            nearest = min(range(len(found)), key=lambda place: (*_unlike(back, found[place]), -place))
            taken.append(self._take(back, found.pop(nearest)))
        if back.left and _side(back.held) == _side(units.number):
            self._waiting[key].append(back)
        if not taken:
            self._bought[key].append(back.entry)
        return taken

    def _turn_to(self, day: datetime.date) -> None:
        if day != self._day:
            self._day = day
            self._waiting.clear()

    def _root(self, leg: _Leg) -> str:
        return leg[0].split(":", 1)[0]

    @staticmethod
    def _take(back: Return, sale: Sale) -> Taken:
        quantity = min(back.left, sale.left)
        taken = Taken(sale, back.taken, quantity)
        back.taken = _exactly(back.taken, quantity)
        sale.left = _exactly(sale.left, -quantity)
        return taken

    def _undoes(self, back: Return, sale: Sale) -> bool:
        """Whether a posting gives back what `sale` posted, by the rule at the top of this module."""
        posting, price, quote = back.posting, back.price, sale.price
        units, cost = posting.units.number, posting.cost
        if _side(units) != -_side(sale.posting.units.number) or sale.entry is back.entry:
            return False
        if (posting.price is not None and price is None) or _carried(back):
            return False
        # What the entry posts to take the gain back; None where neither posting has a price to tell.
        gain = back.gain if price is not None else None if quote is None else units * (quote - cost.number)
        own_day = cost.date is None or cost.date == back.entry.date
        money = {leg for leg in back.sides if self._root(leg) in self._money}
        mirrored = {leg for leg, side in back.sides.items() if sale.sides.get(leg) == -side}
        for leg in back.sides.keys() - money:
            side, income = back.sides[leg], self._root(leg) == self._income
            if (gain is None or side != _side(gain)) and (price is not None or leg not in mirrored):
                continue
            its_own = leg in mirrored or (income and leg in sale.sides)
            if own_day:
                if its_own and (money & sale.sides.keys() or not self._pays(sale)):
                    return True
            elif its_own or (money and (income or (self._root(leg) == self._expenses and side < 0))):
                return True
        # At cost, to the last place of the amounts: the cash back at the sale's price.
        if own_day or gain is None or not back.is_dust(gain) or not money & mirrored:
            return False
        return price is None or (quote is not None and back.is_dust(units * (price - quote)))

    def _pays(self, sale: Sale) -> bool:
        """Whether a sale posts to an asset or a liability outside its lots."""
        return any(self._root(leg) in self._money for leg in sale.sides)


def _turned(sides: Mapping[Any, int], others: Mapping[Any, int]) -> bool:
    """Whether every one of `sides` runs the other way in `others`."""
    return all(others.get(key) == -side for key, side in sides.items())


def _apart(one: Decimal | None, other: Decimal | None) -> Decimal:
    """How far two prices are apart: 0 when only by the digits a `@@` total lost over its units."""
    if one is None or other is None:
        return Decimal("Infinity")
    apart = (one - other).copy_abs()
    return apart if apart > other.copy_abs() * _RESIDUE else Decimal(0)


def _unlike(back: Return, sale: Sale) -> tuple[Decimal, bool, bool]:
    """How far an entry is from being the sale turned round, the least first: its price, its accounts, its units."""
    return (
        Decimal(0) if back.price is None else _apart(back.price, sale.price),
        not _turned(back.sides, sale.sides),
        sale.left != back.left,
    )


def _carried(back: Return) -> bool:
    """Whether the entry only moves the units it puts into the lot.

    A transfer gives the same lot up in another account, priced or not. A
    split, a return of capital and any other move give the commodity up at no
    price, where a sale corrected in one entry gives it up at one.
    """
    posting = back.posting
    given_up = (
        leg
        for leg in back.entry.postings
        if leg.units is not None
        and isinstance(leg.units.number, Decimal)
        and leg.units.currency == posting.units.currency
        and _side(leg.units.number) == -_side(posting.units.number)
    )
    return any(
        (leg.cost == posting.cost and leg.account != posting.account) or (leg.price is None and posting.price is None)
        for leg in given_up
    )
