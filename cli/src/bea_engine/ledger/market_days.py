"""What an entry is told that sells goods and takes others back, as a shop types one market day (w1/781).

Beancount fills `{}` only for units that leave. So `-5 MUG {}` beside `2 MUG {}` reads like a lot that moves, and was
refused with the date and the whole cost of the five (w1/555). This says what else such an entry may be: the cost of
what it sells goes to an expense, or its income is what that leaves, and earlier entries sold the units that come in.
"""

from __future__ import annotations

from collections.abc import Collection, Sequence
from dataclasses import dataclass, replace
from decimal import Decimal
from functools import cached_property
from typing import Any

from bea_engine.ledger.lot_advice import (
    _LESS_THESE,
    MarketDay,
    _at_open_cost,
    _back_to_their_lots,
    _booked_under,
    _Found,
    _lots_left,
    _number,
    _Outgoing,
    _read_back,
    _Reversal,
    _rounds_to,
)
from bea_engine.ledger.lot_moves import UndatedMove, _stated_cost
from bea_engine.ledger.lot_specs import MovedLot, _exponent, _to_places
from bea_engine.ledger.proposal import Proposal


def market_day(proposal: Proposal, moves: Sequence[UndatedMove]) -> MarketDay | None:
    """What the undated `moves` of one entry are told of the lots that their units left, where they may have come back;
    None for a lot that only moves."""
    written = proposal.own_written[moves[0].entry]
    if not _in_one_account(written, {move.currency for move in moves}, _booked_under(proposal.expenses, written)):
        return None  # The units, or those that are not sold, go to another account.
    lines = {move.lineno for move in moves}
    back = _read_back(proposal, written, _with_their_like(written, lines))
    if back is None:
        return None
    day = _Day(proposal, replace(back, given=tuple(proposal.told.as_left(written, moves[0].given))))
    if day.pays:  # For those typed the same beside them, or for all.
        kept = [leg for leg in back.goods if leg.meta["lineno"] not in day.typed - lines]
        day = _Day(proposal, replace(day.back, goods=kept))
    if came := [leg for leg in day.back.goods if leg.meta["lineno"] not in day.bought]:
        day = _Day(proposal, replace(day.back, goods=came))
    if day.sells is None:
        return None
    return MarketDay(day.said, not day.sells, (*day.given, *day.found.lots), day.back.lines)


def _in_one_account(entry: Any, commodities: Collection[str], expenses: Collection[str]) -> bool:
    """Whether the postings of each commodity are all to one account, but for an expense that takes the goods."""
    legs = [leg for leg in entry.postings if _number(leg) is not None and (leg.cost or leg.account not in expenses)]
    places = {(leg.units.currency, leg.account) for leg in legs}
    return all(sum(commodity == name for name, _ in places) == 1 for commodity in commodities)


def _with_their_like(entry: Any, lines: Collection[int]) -> set[int]:
    """The `lines` of the goods that come in, and those of goods typed the same beside them: more than go out are not
    taken for a lot that moves."""
    legs = {
        leg.meta["lineno"]: (leg.account, leg.units.currency, (_number(leg) or 0) > 0, leg.cost)
        for leg in entry.postings
        if leg.cost
    }
    alike = {legs[line] for line in lines if line in legs}
    return {line for line, leg in legs.items() if leg in alike}


@dataclass(frozen=True)
class _Day:
    """An entry that gives up units of a lot and takes others in at a cost with no date, read as sales and returns."""

    proposal: Proposal
    back: _Reversal

    # What the entry says.

    @property
    def given(self) -> tuple[MovedLot, ...]:
        return self.back.given or ()

    @cached_property
    def known(self) -> bool:
        """Whether each posting that gives units up names their lot: one with no cost does not, nor may one in an
        account under NONE booking."""
        lots = self.proposal.lot_postings
        gone: list[Decimal] = [
            -leg.units.number
            for leg in self.back.entry.postings
            if (_number(leg) or 0) < 0 and (leg.cost or (leg.account, leg.units.currency) in lots)
        ]
        return sum(gone) == sum(lot.units for lot in self.given)

    @cached_property
    def currency(self) -> str:
        """The one that its lots cost; none for several, or where they are not known."""
        currencies = {lot.cost.currency for lot in self.given}
        return str(next(iter(currencies))) if len(currencies) == 1 else ""

    @cached_property
    def sold(self) -> Decimal:
        """What the units that it gives up cost."""
        return sum((lot.units * lot.cost.number for lot in self.given), Decimal(0))

    @cached_property
    def beside(self) -> Decimal:
        """What the postings with an amount come to beside its lots and its goods, with other stock at a typed cost."""
        costed = (leg for leg in self.back.entry.postings if leg.cost and leg.meta["lineno"] not in self.back.lines)
        bought = (_stated_cost(leg) for leg in costed if (_number(leg) or 0) > 0)
        return sum((cost[0] for cost in bought if cost), (self.back.rest or {}).get(self.currency, Decimal(0)))

    @cached_property
    def blank(self) -> list[str]:
        """The accounts of its postings with no amount."""
        return [leg.account for leg in self.back.entry.postings if _number(leg) is None]

    @cached_property
    def income(self) -> dict[str, Decimal | None]:
        return _booked_under(self.proposal.income, self.back.entry)

    @cached_property
    def typed(self) -> set[int]:
        """The lines of those of its goods whose cost is typed, `{3.50 GBP}`, and only the date is not."""
        return {leg.meta["lineno"] for leg in self.back.goods if leg.cost is not None and _stated_cost(leg)}

    # What earlier entries say.

    @cached_property
    def found(self) -> _Found:
        """The lots that its goods left: first those that cost what the other postings leave for them."""
        left = self.sold - (self.beside if not self.blank else -self.back.stated) if self.known else Decimal(0)
        return _lots_left(self.proposal, replace(self.back, worth=(left, self.currency)))

    @property
    def pays(self) -> bool:
        """Whether it pays money that would be the price of its goods."""
        return (self.paid or 0) > 0

    @cached_property
    def bought(self) -> set[int]:
        """The lines of goods at a typed cost that the entry pays for, or that no sales took as many of."""
        return self.typed if self.pays else self.typed.intersection(self.found.lacking)

    @cached_property
    def before(self) -> list[_Outgoing]:
        """What took units of its goods out before, whether or not they came back since."""
        return [out for out in self.found.out if not out.own]

    @cached_property
    def spent(self) -> str:
        """The expense that takes what goods cost: that of the earlier sales, or the one the entry leaves blank or
        gives all that its money leaves."""
        earlier = [out.spent for out in self.before if out.spent]
        own = [account for account, number in self.back.expenses.items() if number is None or number == self.beside]
        return next((account for account in (*earlier, *own) if account in self.back.expenses), (*earlier, "")[0])

    @cached_property
    def net(self) -> Decimal | None:
        """What the units that it sells cost, less what those cost that come back."""
        if not self.known or self.found.short or self.found.currencies != {self.currency}:
            return None
        cents = min([-2, *(_exponent(number) for leg in self.back.entry.postings if (number := _number(leg)))])
        return _to_places(self.sold - self.found.cost, cents)

    @cached_property
    def paid(self) -> Decimal | None:
        """What it pays that would be the price of its goods, or below zero what it earned and did not book; None
        where another posting than that expense has no amount, or not all of it is in one currency."""
        if set(self.blank) - {self.spent} or (self.back.rest or {}).keys() - {self.currency}:
            return None
        return (self.back.expenses.get(self.spent) or Decimal(0)) - self.beside

    # What it is.

    @cached_property
    def sells(self) -> bool | None:
        """Whether it sells some units and takes others back; False where that or a move may be meant, and None for a
        move, a split or a purchase."""
        if self.found.short and (self.typed or not self.known):
            return None  # Nothing says which lots they left, nor how many went out of them.
        if self.typed and not self._typed_back:
            return None
        if self.income and (self._by_the_shop or self._by_its_amounts):
            return True
        quoted = any(leg.units.currency in self.proposal.quoted for leg in self.back.goods)
        moved = quoted or self._at_a_loss or self.net == 0  # As many as go out keep their cost and date in a move too.
        return False if self._as_sold_before and not moved else None

    @property
    def _typed_back(self) -> bool:
        """Whether goods at a typed cost have nothing that pays for them."""
        if self.paid is None:
            return self.net is not None and self.back.expenses.get(self.spent) in (None, self.net)
        return self.paid <= 0

    @property
    def _at_a_loss(self) -> bool:
        """Whether the money is less than the units cost that are not back, as the cash that a reverse split pays for a
        fraction is; or nothing says so."""
        if not self.income:
            return False
        money = self.beside - sum(filter(None, self.income.values()), Decimal(0))
        return self.net is None or (money < self.net if self.net > 0 else money > self.net)

    @cached_property
    def _earned(self) -> list[str]:
        """The income accounts that it books to and an earlier sale of such units did."""
        return [account for account in self.income if any(account in out.earned for out in self._as_before)]

    @cached_property
    def _as_before(self) -> list[_Outgoing]:
        """The earlier sales of such units that book to an account that it does."""
        booked = {*self.income, *self.back.expenses}
        return [out for out in self.before if out.sold and not booked.isdisjoint((*out.earned, out.spent))]

    @property
    def _as_sold_before(self) -> bool:
        """Whether those sales, and not what it sells itself, took all of its goods."""
        return bool(self._as_before) and not any(out.own for out in self.found.used)

    @property
    def _by_the_shop(self) -> bool:
        """Whether the cost of one of those went to an expense, as goods' does and that of shares does not."""
        return any(out.spent for out in self._as_before)

    @property
    def _by_its_amounts(self) -> bool:
        """Whether an expense takes the cost and no money is left over, or the income is less that very cost. With all
        costs typed that only says that the entry balances, as one does that puts lots back at another cost."""
        if not self.paid:
            return self.paid is not None and self.spent in self.back.expenses
        return self._at_its_margin and (not self.typed or self._as_sold_before)

    @property
    def _at_its_margin(self) -> bool:
        """Whether its income is less just what the units cost that stay sold, or came back on balance."""
        return self.net is not None and self.paid == -self.net

    @property
    def _may_be_new(self) -> bool:
        """Whether its goods may be bought as well: something pays for them, or its expense takes the cost of all that
        it sells and another posting the rest."""
        spent = self.back.expenses.get(self.spent)
        if self.paid is None:
            return spent is not None and _rounds_to(self.sold, spent)
        return self.pays and not self._at_its_margin

    # What it is told.

    @property
    def cost(self) -> str:
        """The posting that takes what the units sold cost, less what those did that come back, where the entry has none
        or another amount in it."""
        if self.spent in self.blank:
            return ""
        if self.blank:
            if not self.spent or self.back.expenses.get(self.spent) == self.net is not None:
                return ""
            if self.net is None:
                return _LESS_THESE.format(self.spent)
            return f"'{self.spent} {format(self.net, 'f')} {self.currency}'"
        if self.net is not None and _rounds_to(self.net, self.beside):
            return ""
        account = self.spent or next(iter(self._earned), "")
        return f"'{account}' with no amount" if account else ""

    @cached_property
    def said(self) -> str:
        """The lots that its goods left, the posting that takes the cost, and what to write for goods that are new."""
        named = [text for texts in self.found.named.values() for text in texts]
        if not self.sells:
            lead = "Where it sells units and others come back, those take the cost and date of the lot they left"
            return _back_to_their_lots(named, self.cost, lead)
        bought = [leg for leg in self.back.goods if self._may_be_new or leg.units.currency in self.found.short]
        told = [_back_to_their_lots(named, self.cost)] if named else []
        return " ".join(filter(None, [*told, *self.found.short.values(), _at_open_cost(self.proposal, bought)]))
