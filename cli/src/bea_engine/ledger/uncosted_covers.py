"""Units traded at a price alone in an account that is short of them at a cost: a cover, or more of the short (w1/792).

Beancount closes a short only with a posting that names its lot. `1 PUT150 @ 40.00 USD` in an account with
`-1 PUT150 {150.00 USD}` books a contract with no cost beside the short: `bea check` passes, the short stays open,
no gain is booked, and `report capital-gains` lists no sale. `-1 PUT150 @ 180.00 USD` books one that no cover at cost
can reduce. It is the mirror of what `uncosted_legs` finds beside lots held, and a price alone is all that the ticket of
a cover says: the premium that opened the short is not on it.

Nothing else can be meant where the account holds the short under its own name, so these are refused. Left alone are:

- an account short of the units with no cost, which a price alone does close, and the part that closes such units;
- units that undo a contract booked beside its short before, so that its owner can take it out again;
- a currency that the account also holds with no cost, where a price alone is an exchange;
- a move to an account that has some of the units, or both postings of a transfer written with no cost (w1/696);
- units with no price that another posting is quoted in (`-6000.00 USD @@ 0.1 BTC`), which no form here balances;
- `NONE` booking, which opens a lot for any posting, and `AVERAGE`, which reduces none;
- an account that is no asset: what is owed there is a loan, and no sale.
"""

from __future__ import annotations

import datetime
import re
import shlex
from collections import defaultdict
from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from decimal import Decimal
from functools import cached_property
from typing import TYPE_CHECKING, Any, NamedTuple

from bea_engine.ledger import unheld_lots
from bea_engine.ledger.entry_places import _location, _meta_location
from bea_engine.ledger.lot_specs import (
    MovedLot,
    _cost_terms,
    _exact_quotient,
    _lot_spec,
    _lots_named,
    _sale_prices,
)
from bea_engine.ledger.sale_forms import Fetched, _by_lot, _lots_to_sell, _nothing_left
from bea_engine.ledger.uncosted_legs import _filled_with
from bea_engine.ledger.unopened_shorts import _is_option

if TYPE_CHECKING:
    from bea_engine.ledger.proposal import Proposal

#: An account and a commodity.
_Key = tuple[str, str]

#: How many lots of a short a refusal lists.
_NAMED = 3

#: What an amount may be off by and still say the same money.
_CENT = Decimal("0.005")

_COVER = (
    "buys back {commodity} that {account} is short of for a price alone, which Beancount books with no cost basis "
    "beside the short: {lots} stays open and no gain is booked."
)
_FILLED_COVER = (
    "takes in {commodity} that {account} is short of with neither a lot nor a price, and Beancount balanced it by "
    "filling {filled}, which was given no amount, with {units}: {lots} stays open and no gain is booked."
)
_MORE = (
    "sells more of the {commodity} that {account} is short of for a price alone, which Beancount books with no cost "
    "basis beside {lots}: a cover at cost cannot reduce those units and no gain is booked on them."
)
_FILLED_MORE = (
    "gives up {commodity} that {account} is short of with neither a cost nor a price, and Beancount balanced it by "
    "filling {filled}, which was given no amount, with {units}: a cover at cost cannot reduce units with no cost basis "
    "beside {lots}."
)

#: An income account that takes gains, by its name: first what options are kept in.
_GAINS = (r"premium|option", r"gain|pnl|profit|trading|capital|invest")
#: One that does not: what shares and bonds pay, and what work does.
NO_GAINS = re.compile(
    r"dividend|interest|coupon|distribution|salary|wage|bonus|payroll|rent|refund|rebate|rsu|espp|vest|employ",
    re.IGNORECASE,
)
#: Where a word of an account's name starts: `TaxableCash` has two.
_WORD = re.compile(r"(?<![A-Za-z])(?=[A-Za-z])|(?<=[a-z])(?=[A-Z])")


class Beside(NamedTuple):
    """A posting with no cost in an account that is short of its commodity at one."""

    entry: Any  # as loaded
    posting: Any
    #: The lots that the account is short of, oldest first, their units below zero.
    short: tuple[Any, ...]
    #: What it holds with no cost before the entry.
    loose: Decimal
    #: Whether it holds lots of the commodity as well.
    is_mixed: bool = False
    #: Whether the short is opened by a transaction of the same day that the write has further down.
    is_later: bool = False

    @property
    def key(self) -> _Key:
        return self.posting.account, self.posting.units.currency


class Told(NamedTuple):
    """What a posting of these is told."""

    item: Beside
    leg: str  # as written
    tail: str  # what it does
    hint: str  # how to write it


def is_named(account: str, words: re.Pattern[str]) -> bool:
    """Whether a word of an account's name, below its root, starts as one of `words` does."""
    name = account.partition(":")[2]
    return any(words.match(name, start.start()) for start in _WORD.finditer(name))


def _oldest_first(lots: Iterable[Any]) -> list[Any]:
    return sorted(lots, key=lambda lot: lot.cost.date or datetime.date.min)


def _is_quoted_in(entry: Any, commodity: str) -> bool:
    return any(leg.price is not None and leg.price.currency == commodity for leg in entry.postings)


def beside(
    entries: Sequence[Any],
    asked: Iterable[Any],
    options: Mapping[str, Any],
    opened_later: Callable[[Any, _Key], Sequence[Any]] = lambda entry, key: (),
) -> list[Beside]:
    """The postings of the `asked` transactions, some of the loaded `entries`, that trade units at a price alone, or at
    nothing beside a posting given no amount, where their account is short of them at a cost.

    A posting found is not counted among the units held with no cost, as if it had named its lot. `opened_later` gives
    the lots that the write opens on the same day after an entry, for an account that has none before it: Beancount
    refuses those for want of a position, and not the cover that is in their way.
    """
    from beancount.core.data import Booking, Open, Transaction
    from beancount.core.inventory import Inventory
    from beancount.core.position import Cost

    assets, income = options.get("name_assets", "Assets"), options.get("name_income", "Income")
    legs: dict[int, list[tuple[Any, Any]]] = {}  # by entry, each posting and the one that Beancount filled with it
    keys: set[_Key] = set()
    seen: set[Any] = set()
    for entry in asked:
        for posting in entry.postings:
            if (
                posting.cost is not None
                or not unheld_lots._units(posting)
                or (posting.meta or {}).get("__automatic__")
                or unheld_lots._root(posting.account) != assets
            ):
                continue
            filled = None if posting.price is not None else _filled_with(entry, posting)
            if posting.price is None and (filled is None or _is_quoted_in(entry, posting.units.currency)):
                continue
            if (place := _meta_location(posting)) in seen:  # a copy that a plugin made
                continue
            seen.add(place)
            legs.setdefault(id(entry), []).append((posting, filled))
            keys |= {(leg.account, posting.units.currency) for leg in (posting, filled) if leg is not None}
    if not legs:
        return []
    opens = {entry.account: entry for entry in entries if isinstance(entry, Open)}
    held: dict[_Key, Any] = defaultdict(Inventory)
    loose: dict[_Key, Decimal] = {}
    money: frozenset[str] = frozenset()

    def met(entry: Any, posting: Any, filled: Any) -> Beside | None:
        nonlocal money
        key, units = (posting.account, posting.units.currency), posting.units.number
        opened = opens.get(posting.account)
        booking = (opened and opened.booking) or options.get("booking_method")
        if booking in (Booking.NONE, Booking.AVERAGE):
            return None
        if filled is not None and unheld_lots._root(filled.account) != income:
            into = filled.account, key[1]
            into_open = opens.get(filled.account)
            if not held[into].is_empty() or loose.get(into) or (into_open and key[1] in (into_open.currencies or ())):
                return None  # the other side of a transfer
        lots = [lot for lot in _left_by(entry, key, held[key]) if lot.cost is not None]
        short = _oldest_first(lot for lot in lots if lot.units.number < 0)
        free = loose.get(key, Decimal(0))
        later = not lots and units > 0
        if later:
            short = _oldest_first(opened_later(entry, key))
        if not short:
            return None
        if key in loose:
            if not money:
                from bea_engine.csv_mapper import _iso_currencies

                money = frozenset({*_iso_currencies(), *(options.get("operating_currency") or ())})
            if key[1] in money:
                return None
        is_mixed = len(short) < len(lots)
        if units > 0:
            still = sum((lot.units.number for lot in short), max(free, Decimal(0)))
            wrong = free + units > 0 and still < 0
        else:
            wrong = free <= 0 and not is_mixed
        return Beside(entry, posting, tuple(short), free, is_mixed, later) if wrong else None

    found: list[Beside] = []
    for entry in entries:
        if not isinstance(entry, Transaction):
            continue
        refused = set()
        for posting, filled in legs.pop(id(entry), ()):
            if (item := met(entry, posting, filled)) is not None:
                found.append(item)
                refused |= {id(posting), id(filled)}
        if not legs:
            break
        postings: list[Any] = entry.postings
        for posting in postings:
            key = posting.account, getattr(posting.units, "currency", "")
            if key not in keys or not isinstance(getattr(posting.units, "number", None), Decimal):
                continue
            if isinstance(posting.cost, Cost):
                held[key].add_amount(posting.units, posting.cost)
            elif posting.cost is None and id(posting) not in refused:
                loose[key] = loose.get(key, Decimal(0)) + posting.units.number
    return found


def _left_by(entry: Any, key: _Key, held: Any) -> Any:
    """What an account `held` before an entry, less what the entry itself closes with a lot named: that is no longer
    there to close."""
    from beancount.core.inventory import Inventory
    from beancount.core.position import Cost

    now = Inventory(held)
    for leg in entry.postings:
        if (leg.account, leg.units.currency) == key and isinstance(leg.cost, Cost) and leg.units.number > 0:
            now.add_amount(leg.units, leg.cost)
    return now


def lots_closed(proposal: Proposal, entry: Any, posting: Any, currency: str) -> list[MovedLot]:
    """The lots, costed in `currency`, that units taken in close of what their account is short of."""
    account, units, key = posting.account, posting.units.number, (posting.account, posting.units.currency)
    held = _left_by(entry, key, proposal.holding(entry, *key))
    short = _oldest_first(
        lot._replace(units=-lot.units)
        for lot in held
        if lot.cost is not None and lot.cost.currency == currency and lot.units.number < 0
    )
    booking = proposal.booking(account)
    return _lots_named(account, short, _lots_to_sell(short, units, booking)[0], booking)


def _cost_of(lots: Iterable[MovedLot]) -> Decimal:
    return sum((lot.units * lot.cost.number for lot in lots), Decimal(0))


def opened_by(written: Iterable[Any]) -> Callable[[Any, _Key], list[Any]]:
    """The lots that the transactions `written`, as typed, open below zero for an account on the day of an entry of
    the same write, further down than that entry."""
    from beancount.core.amount import Amount
    from beancount.core.position import Cost, Position

    later: dict[tuple[_Key, datetime.date], list[tuple[int, Any]]] = defaultdict(list)
    for entry in written:
        for leg in entry.postings:
            if leg.cost is None or (units := unheld_lots._units(leg)) >= 0:
                continue
            number, currency, date, label = _cost_terms(leg.cost, leg.units, entry.date)
            if number is None or currency is None:
                continue
            lot = Position(Amount(units, leg.units.currency), Cost(number, currency, date, label))
            later[(leg.account, leg.units.currency), entry.date].append((entry.meta["lineno"], lot))

    def opened_later(entry: Any, key: _Key) -> list[Any]:
        return [lot for line, lot in later.get((key, entry.date), ()) if line > entry.meta["lineno"]]

    return opened_later


def told(proposal: Proposal, found: Iterable[Beside]) -> Iterator[Told]:
    """What each posting found is told, as if those before it had closed or opened the lots that they are told to."""
    found = list(found)
    lines = {unheld_lots._line(item.posting) for item in found}
    before: dict[_Key, list[tuple[Any, MovedLot]]] = defaultdict(list)
    for item in found:
        form = _Form(proposal, item, before[item.key], lines)
        hint = form.hint()
        before[item.key] += [(item.entry, lot) for lot in form.moved]
        yield Told(item, form.leg, form.tail, hint)


def bare(proposal: Proposal, entry: Any) -> list[str]:
    """The same for the postings with neither a cost nor a price of a transaction that does not balance, given no
    posting without an amount: only how to write them."""
    from beancount.core.data import Booking, Transaction

    if not isinstance(entry, Transaction):
        return []
    found = []
    for posting in entry.postings:
        units, account = unheld_lots._units(posting), posting.account
        if posting.units is None or posting.cost is not None or posting.price is not None or not units:
            continue
        if (posting.meta or {}).get("__automatic__") or unheld_lots._root(account) != proposal.assets:
            continue
        if proposal.booking(account) in (Booking.NONE, Booking.AVERAGE):
            continue
        key = account, posting.units.currency
        lots = list(_left_by(entry, key, proposal.holding(entry, *key)))
        short = _oldest_first(lot for lot in lots if lot.units.number < 0)
        free = proposal.loose_held(entry, account, posting.units.currency)
        if _is_quoted_in(entry, posting.units.currency):
            continue
        if short and (free + units > 0 if units > 0 else free <= 0 and len(short) == len(lots)):
            found.append(Beside(entry, posting, tuple(short), free, len(short) < len(lots)))
    return [advice.hint for advice in told(proposal, found)]


def origins(proposal: Proposal, entry: Any, commodity: str) -> list[str]:
    """Where the units come from that an account an entry posts to at a cost holds of a commodity with none, beside a
    short that they should have closed or added to: each posting, and what to write there."""
    from beancount.core.data import Transaction

    if not isinstance(entry, Transaction):
        return []
    postings: list[Any] = entry.postings
    accounts = {
        leg.account
        for leg in postings
        if leg.cost is not None
        and getattr(leg.units, "currency", None) == commodity
        and proposal.loose_held(entry, leg.account, commodity)
    }
    if not accounts:
        return []
    prior = [
        other
        for other in proposal.entries
        if isinstance(other, Transaction)
        and other is not entry
        and other.date <= entry.date
        and not proposal.proposed(other)
        and any(leg.account in accounts and leg.units.currency == commodity for leg in _postings(other))
    ]
    found = [
        item
        for item in beside(proposal.entries, prior, proposal.options)
        if item.posting.account in accounts and item.posting.units.currency == commodity
    ]
    return [
        f"The {commodity} with no cost basis in {advice.item.posting.account} comes from "
        f"{_location(advice.item.posting, proposal.filenames)}, {shlex.quote(advice.leg)}: it was booked beside the "
        f"short, where nothing at cost can reduce it. Rewrite that transaction there, then retry. {advice.hint}"
        for advice in told(proposal, found)
    ]


def _postings(entry: Any) -> list[Any]:
    return list(entry.postings)


def warnings(proposal: Proposal, found: Iterable[Beside]) -> list[str]:
    """What is said of an import, which writes these as it did before."""
    return [said_of(advice.item.entry, advice.leg, advice.tail, advice.hint) for advice in told(proposal, found)]


def said_of(entry: Any, leg: str, tail: str, hint: str) -> str:
    """What an import is warned of in a transaction that another write is refused for."""
    title = "".join(f' "{text}"' for text in (entry.payee, entry.narration) if text)
    return f"In the new transaction{title}, {shlex.quote(leg)} {tail} {hint}"


class _Around(NamedTuple):
    """The other postings of an entry, as the form takes them."""

    #: The income account that the form gives no amount, and what the entry has it take, or None for none typed.
    gains: str | None
    taken: Decimal | None
    #: The account given no amount, where it is no income one.
    blank: str | None
    #: What the others weigh, by currency, and what of that is money: with neither a cost nor a price.
    weighs: dict[str, Decimal]
    money: dict[str, Decimal]
    #: Those that are money, as typed.
    paid: list[Any]
    #: Whether other units are traded in the entry, and whether shares are, at a cost.
    is_traded: bool
    has_shares: bool


class _Form:
    """How a posting found should be written, with the postings that its entry then needs."""

    def __init__(
        self, proposal: Proposal, item: Beside, before: Sequence[tuple[Any, MovedLot]], refused: set[Any]
    ) -> None:
        posting = item.posting
        self.proposal, self.item, self.before, self.refused = proposal, item, before, refused
        self.account, self.commodity = item.key
        self.units = abs(posting.units.number)
        self.price = None if posting.price is None else proposal.written_price(posting)
        #: The lots that the posting closes, and below zero those that it opens, once it is written as told.
        self.moved: list[MovedLot] = []

    @cached_property
    def typed(self) -> Any:
        entry = self.item.entry
        proposal = self.proposal
        return (proposal.typed_entry(entry) if proposal.own(entry) else proposal.written_at(entry.meta)) or entry

    @cached_property
    def leg(self) -> str:
        units = f"{format(self.item.posting.units.number, 'f')} {self.commodity}"
        return " ".join([self.account, units, *([] if self.price is None else [_price_text(*self.price)])])

    @cached_property
    def tail(self) -> str:
        """What Beancount makes of the posting."""
        bought, filled = self.item.posting.units.number > 0, None
        if self.price is None:
            filled = _filled_with(self.item.entry, self.item.posting)
        lots = [f"{format(-lot.units.number, 'f')} {self.commodity} {_lot_spec(lot.cost)}" for lot in self.item.short]
        if (more := len(lots) - _NAMED) > 0:
            lots[_NAMED:] = [f"{more} more"]
        words = (_FILLED_COVER if bought else _FILLED_MORE) if filled is not None else (_COVER if bought else _MORE)
        said = words.format(
            commodity=self.commodity,
            account=self.account,
            lots=unheld_lots._and(lots),
            filled=filled and filled.account,
            units=f"{format(-self.item.posting.units.number, 'f')} {self.commodity}",
        )
        return said if len(lots) == 1 else said.replace(" stays open", " stay open")

    @cached_property
    def fetched(self) -> Fetched:
        """What the other postings say that the units traded for (w1/797)."""
        return self.proposal.fetched(self.item.entry, [self.item.posting])

    @cached_property
    def around(self) -> _Around:
        from beancount.core.convert import get_weight

        proposal, entry, posting = self.proposal, self.item.entry, self.item.posting
        typed: list[Any] = self.typed.postings
        blank = next((leg for leg in typed if not unheld_lots._states_units(leg)), None)
        # A dividend or a coupon with its amount is not what takes the gain.
        gains = self.fetched.gains
        if blank is not None and unheld_lots._root(blank.account) == proposal.income:
            gains = blank.account
        named = [leg for leg in typed if leg.account == gains]
        taker = min(named, key=lambda leg: bool(unheld_lots._units(leg)), default=None)
        blank = None if blank is taker else blank
        weighs: dict[str, Decimal] = defaultdict(Decimal)
        money: dict[str, Decimal] = defaultdict(Decimal)
        others = [
            leg
            for leg in entry.postings
            if leg is not posting
            and unheld_lots._states_units(leg)
            and not (leg.cost is None and leg.price is None and (leg.meta or {}).get("__automatic__"))
            and not (taker is not None and unheld_lots._line(leg) == unheld_lots._line(taker))
        ]
        for leg in others:
            weight = get_weight(leg)  # type: ignore[no-untyped-call]
            weighs[weight.currency] += weight.number
            if leg.cost is None and leg.price is None and unheld_lots._root(leg.account) != proposal.expenses:
                money[weight.currency] += weight.number
        stated = taker is not None and unheld_lots._states_units(taker)
        return _Around(
            gains=taker and taker.account,
            taken=unheld_lots._units(taker) if stated else None,
            blank=blank and blank.account,
            weighs={currency: number for currency, number in weighs.items() if number},
            money={currency: number for currency, number in money.items() if number},
            paid=[leg for leg in others if leg.cost is None and leg.price is None],
            is_traded=any(
                leg.cost is not None
                or leg.price is not None
                or any(lot.cost is not None for lot in proposal.holding(entry, leg.account, leg.units.currency))
                for leg in others
            ),
            has_shares=any(leg.cost is not None and leg.units.currency != self.commodity for leg in others),
        )

    @cached_property
    def _is_named_beside(self) -> bool:
        """Whether another posting of the entry closes a lot of the same units by name (w1/797)."""
        held = self.proposal.holding(self.item.entry, *self.item.key)
        short = {lot.cost for lot in held if lot.cost is not None and lot.units.number < 0}
        legs = unheld_lots._costed(self.item.entry)
        return any((leg.account, leg.units.currency) == self.item.key and leg.cost in short for leg in legs)

    @cached_property
    def lots(self) -> list[Any]:
        """The lots there are to close, as positive ones: those the account is short of, as the postings told before
        this one leave them."""
        from beancount.core.amount import Amount
        from beancount.core.position import Position

        left: dict[Any, Decimal] = defaultdict(Decimal)
        for lot in self.item.short:
            left[lot.cost] -= lot.units.number
        for _, moved in self.before:
            left[moved.cost] -= min(moved.units, left[moved.cost])
        found = (Position(Amount(units, self.commodity), cost) for cost, units in left.items() if units > 0)
        return _oldest_first(found)

    @cached_property
    def closes(self) -> bool:
        """Whether the units come back to the short: by the money, where it says other than their sign."""
        bought, around = bool(self.item.posting.units.number > 0), self.around
        if self.price is not None and not self.price[1]:
            return True  # It expired, or was assigned.
        if around.is_traded or around.blank is not None:
            return bought
        money = around.money.get(self.price[2]) if self.price is not None else sum(around.money.values())
        if money:
            return money < 0
        return bought or (self.price is None and not around.weighs)

    def hint(self) -> str:
        bought = self.item.posting.units.number > 0
        said = []
        if self.closes and not bought:
            said.append("Units that close a short are taken in, with no minus sign.")
        elif bought and not self.closes:
            said.append("The money comes in here, so these units are sold, with a minus sign.")
        said += self._closing() if self.closes else self._opening()
        said += self._also_uncosted()
        if self.closes and self.before and self.lots:
            said.append(f"This allows for {self._told_before()} first.")
        if self.item.is_later and self.proposal.row(self.item.entry.meta["lineno"]) is None:
            said.append("The sale that opens the short goes before it.")
        return " ".join(said)

    # Units that close the short.

    def _closing(self) -> list[str]:
        from beancount.core.data import Booking

        if not self.lots:
            return [self._closed_before()]
        around, booking = self.around, self.proposal.booking(self.account)
        currencies = list(dict.fromkeys(lot.cost.currency for lot in self.lots))
        currency = self._pick(currencies)
        lots = [lot for lot in self.lots if lot.cost.currency == currency]
        held = sum(lot.units.number for lot in lots)
        covered = min(self.units, held)
        legs, hidden = _lots_to_sell(lots, covered, booking)
        self.moved = _lots_named(self.account, lots, legs, booking)
        full = [(lot.units, lot.spec) for lot in self.moved]
        is_strict = booking in (Booking.STRICT, Booking.STRICT_WITH_SIZE)
        if (is_strict and (self.before or self.item.is_mixed)) or self._is_named_beside:
            legs = full  # `{}` is ambiguous among them, or takes the others too.
        total = self._total(currency)
        if (at_cost := self._at_cost(currency, total, full)) is not None:
            return at_cost
        said = []
        more = self.units - covered
        if more and total == 0:
            said.append(f"{self.account} is short of {format(held, 'f')} {self.commodity}: correct the units.")
            more = Decimal(0)
        # What it is short of with no cost is closed at a price alone.
        free = min(more, -min(self.item.loose, Decimal(0)))
        new = more - free
        counts = [units for units, _ in legs] + [units for units in (free, new) if units]
        prices = self._prices(counts, total, currency)
        written = [
            f"{self.account} {format(units, 'f')} {self.commodity} {spec} {price}"
            for (units, spec), price in zip(legs, prices, strict=False)
        ]
        if free:
            written.append(f"{self.account} {format(free, 'f')} {self.commodity} {prices[len(legs)]}")
            said.append(
                f"{self.account} is short of {format(free, 'f')} {self.commodity} with no cost too, which a price "
                "alone closes."
            )
        apart = []
        if new:
            leg = f"{self.account} {format(new, 'f')} {self.commodity} {_as_cost(prices[-1])}"
            if free:  # Beancount does not see the units that a price alone closes in the same entry.
                apart = [
                    f"Record the other {format(new, 'f')} after it in a transaction of its own, with its share of "
                    f"the money: {shlex.quote(leg)}."
                ]
                total = total and (total * (self.units - new) / self.units).quantize(Decimal("0.01"))
            else:
                written.append(leg)
        goal = f"To close the short{f' and buy {format(new, "f")} more' if new and not free else ''}"
        if self.price is not None and self.price[2] != currency:
            said.append(
                f"{self.account} is short of {self.commodity} only at a cost in {' or '.join(currencies)}, and "
                f"Beancount closes a short only at a price in its cost currency, not at one in {self.price[2]}."
            )
            written += [
                f"{leg.account} {format(leg.units.number, 'f')} {leg.units.currency} @ RATE {currency}"
                for leg in around.paid
                if leg.units.currency == self.price[2]
            ]
        written += self._blank_written(currency, total)
        how = "reduce the lot and price it"
        if len(legs) > 1 or hidden:
            how = f"reduce {_by_lot(hidden, 'bought back')}"
        # Rows before it may leave other lots than those that the entry alone would close (w1/775).
        alone = lots_closed(self.proposal, self.item.entry, self.item.posting, currency)
        is_even = self.fetched.is_even and _cost_of(alone) == _cost_of(self.moved)
        if is_even and (self.price is None or total == -(self.fetched.total or 0)):
            rest = _nothing_left(around.gains if around.taken is None else None)
            said.append(f"{goal}, {how}, and {rest}: {self._listed(written)}.")
        else:
            said.append(f"{goal}, {how}, with a gains leg to balance: {self._listed(written, self._gains())}.")
        if is_strict and len(lots) > 1 and len(legs) == 1 and legs[0][1] != "{}" and not new:
            said.append("If another of the lots was bought back, name that one.")
        return [*said, *apart, *self._or_moved(full), *self._or_in_the_shares(total, full)]

    def _pick(self, currencies: Sequence[str]) -> str:
        """The currency of the lots to close, one of `currencies`."""
        if self.price is not None:
            wanted = [self.price[2]]
        else:
            wanted = [*self.around.weighs, self.proposal.operating or ""]
        return next((currency for currency in wanted if currency in currencies), currencies[0])

    def _total(self, currency: str) -> Decimal | None:
        """What the units traded for in all, in `currency`; None where the entry does not say."""
        if self.price is not None:
            sign, number, priced_in = self.price
            if priced_in != currency:
                return None
            return number if sign == "@@" else number * self.units
        if self.fetched.total is None or self.fetched.currency not in (None, currency):
            return None
        total = -self.fetched.total if self.closes else self.fetched.total
        return total if total >= 0 else None

    def _prices(self, counts: Sequence[Decimal], total: Decimal | None, currency: str) -> list[str]:
        """The price that each of the postings has which take `counts` of the units."""
        if total is None:
            return [f"@ PRICE {currency}"] * len(counts)
        if self.price is not None and (len(counts) == 1 or self.price[0] == "@"):
            return [_price_text(*self.price)] * len(counts)
        return _sale_prices(counts, total, currency)

    def _at_cost(self, currency: str, total: Decimal | None, lots: Sequence[tuple[Decimal, str]]) -> list[str] | None:
        """The form with no price, where the shares of an assignment cost what the premium leaves, or equity takes the
        short: a price would book a gain that the entry has no room for."""
        around = self.around
        named = [f"{self.account} {format(units, 'f')} {self.commodity} {spec}" for units, spec in lots]
        if self.price is None and around.blank and unheld_lots._root(around.blank) == self._equity:
            return [
                f"To close the short at its cost, name the lot: {self._listed(named, f"'{around.blank}'")} with "
                "no amount."
            ]
        premium = _cost_of(self.moved)
        left = {**around.weighs}
        if (
            not around.has_shares
            or around.blank is not None
            or (self.price is not None and total != 0)
            or abs(left.pop(currency, Decimal(0)) + premium) >= _CENT
            or left
        ):
            return None
        dropped = f", and leave out '{around.gains}'" if around.gains else ""
        return [
            f"To close the short, name the lot with no price{dropped}, since the premium is in the cost of the shares: "
            f"{unheld_lots._and([shlex.quote(leg) for leg in named])}."
        ]

    def _or_in_the_shares(self, total: Decimal | None, lots: Sequence[tuple[Decimal, str]]) -> list[str]:
        """The same beside the form of an assignment whose money is not stated, so that nothing says which it is."""
        if total != 0 or not self.around.has_shares or self.around.blank is None:
            return []
        named = [shlex.quote(f"{self.account} {format(units, 'f')} {self.commodity} {spec}") for units, spec in lots]
        return [
            f"If the premium is in the cost of the shares, name the lot with no price instead: "
            f"{unheld_lots._and(named)}, and no income posting."
        ]

    def _or_moved(self, lots: Sequence[tuple[Decimal, str]]) -> list[str]:
        """The transfer to the account given no amount, where the entry may be one: it states no money."""
        to = self.around.blank
        if self.price is not None or to is None or self.around.weighs:
            return []
        if unheld_lots._root(to) != self.proposal.assets or sum(units for units, _ in lots) != self.units:
            return []
        legs = [
            shlex.quote(f"{account} {sign}{format(units, 'f')} {self.commodity} {spec}")
            for units, spec in lots
            for account, sign in ((self.account, ""), (to, "-"))
        ]
        where = "both postings" if len(legs) == 2 else "each posting"
        return [f"For a transfer to {to} instead, name the lot in {where}: {unheld_lots._and(legs)}."]

    def _blank_written(self, currency: str, total: Decimal | None) -> list[str]:
        """The account given no amount with its amount, since the income posting has to take the gain."""
        around = self.around
        if (account := around.blank) is None:
            return []
        paid = None
        if total is not None and self.price is not None:
            apart = total - (self._total(currency) or Decimal(0))  # below zero for units bought
            paid = self.proposal.paid_beside(self.item.entry, [self.item.posting], {currency: apart})
        if paid is None:
            what = "FEE" if unheld_lots._root(account) == self.proposal.expenses else "-PAID"
            return [f"{account} {what} {currency}"]
        return [*paid]

    def _gains(self) -> str:
        if (
            account := self.around.gains or _gains_account(self.proposal, self.item.entry, self.item.posting)
        ) is not None:
            return f"'{account}' with no amount"
        return f"an income account such as '{self.proposal.income}:Gains' with no amount"

    def _closed_before(self) -> str:
        """What a posting is told whose short those before it close."""
        who = self._who([entry for entry, lot in self.before if lot.units > 0])
        if self.price is not None and self.price[1]:
            cost = _as_cost(_price_text(*self.price))
        elif (total := self._total(self._pick([lot.cost.currency for lot in self.item.short]))) == 0:
            return f"{who} closes that short. Leave this posting out if it says the same."
        else:
            cost = "{COST " + (self.price[2] if self.price is not None else self._pick(["CURRENCY"])) + "}"
            if total and (each := _exact_quotient(total, self.units)) is not None:
                cost = f"{{{format(each, 'f')} {next(iter(self.around.weighs))}}}"
        leg = shlex.quote(f"{self.account} {format(self.units, 'f')} {self.commodity} {cost}")
        is_dropped = self.around.gains and not self.fetched.is_shared
        dropped = f", and leave out '{self.around.gains}'" if is_dropped else ""
        return f"{who} closes that short. If these units are new, record their cost: {leg}{dropped}."

    # Units that add to the short.

    def _opening(self) -> list[str]:
        from beancount.core.position import Cost

        around, proposal = self.around, self.proposal
        money = [*around.money, *around.weighs, proposal.operating or self.item.short[0].cost.currency]
        currency = self.price[2] if self.price is not None else money[0]
        total = self._total(currency)
        each = None if total is None else _exact_quotient(total, self.units)
        cost = f"{{COST {currency}}}" if total is None else f"{{{{{format(total, 'f')} {currency}}}}}"
        if each is not None:
            cost = f"{{{format(each, 'f')} {currency}}}"
            lot = Cost(each, currency, self.item.entry.date, None)
            self.moved = [MovedLot(self.account, -self.units, self.commodity, lot)]
        written = [f"{self.account} -{format(self.units, 'f')} {self.commodity} {cost}"]
        what = "what it was sold for" if self.price is None else "the price"
        said = f"To add to the short, record {what} as the cost: {self._listed(written)}"
        if around.gains is None or around.taken is not None or self.fetched.is_shared:
            return [f"{said}."]
        over = None if total is None else total - around.weighs.get(currency, Decimal(0))
        gains = f"'{around.gains}'"
        if not over:
            return [f"{said}, and leave out {gains}, since opening a short books no gain."]
        return [
            f"{said}.",
            f"Opening a short books no gain, so what {gains} takes here is none: for a fee, name an expense account "
            f"such as '{proposal.expenses}:Fees' instead.",
        ]

    # What is said of either.

    @cached_property
    def _equity(self) -> str:
        return str(self.proposal.options.get("name_equity", "Equity"))

    @staticmethod
    def _listed(written: Sequence[str], last: str | None = None) -> str:
        legs = [shlex.quote(leg) for leg in written]
        return unheld_lots._and([*legs, last] if last is not None else legs)

    def _also_uncosted(self) -> list[str]:
        """The other contracts of the entry at a price alone, which nothing holds yet, as those that a roll opens."""
        written = []
        for leg in self.item.entry.postings:
            commodity, units = getattr(leg.units, "currency", ""), unheld_lots._units(leg)
            if leg.cost is not None or leg.price is None or not leg.price.number or not units:
                continue
            if leg.account != self.account or commodity == self.commodity or not _is_option(commodity):
                continue
            if unheld_lots._line(leg) in self.refused or (self.account, commodity) in self.proposal.lot_postings:
                continue
            cost = _as_cost(_price_text(*self.proposal.written_price(leg)))
            written.append(f"{leg.account} {format(units, 'f')} {commodity} {cost}")
        return [f"Record the cost of what is new as well: {self._listed(written)}."] if written else []

    def _who(self, entries: Iterable[Any]) -> str:
        rows = [self.proposal.row(entry.meta["lineno"]) for entry in entries]
        numbers = list(dict.fromkeys(str(row.number) for row in rows if row is not None))
        if not numbers:
            return "A posting before this one"
        return f"Row{'s' if len(numbers) > 1 else ''} {unheld_lots._and(numbers)}"

    def _told_before(self) -> str:
        said = []
        for verb, sign in (("closes", 1), ("opens", -1)):
            moves = [(entry, lot.units * sign) for entry, lot in self.before if lot.units * sign > 0]
            if moves:
                who = self._who([entry for entry, _ in moves])
                units = format(sum((units for _, units in moves), Decimal(0)), "f")
                verb = verb.removesuffix("s") if who.startswith("Rows ") else verb
                said.append(f"the {units} {self.commodity} that {who[:1].lower()}{who[1:]} {verb}")
        return " and ".join(said)


def _price_text(sign: str, number: Decimal, currency: str) -> str:
    return f"{sign} {format(number, 'f')} {currency}"


def _as_cost(price: str) -> str:
    """A price as the cost of the units: `@ 40.00 USD` as `{40.00 USD}`, and a total as `{{80.00 USD}}`."""
    sign, amount = price.split(" ", 1)
    return f"{{{{{amount}}}}}" if sign == "@@" else f"{{{amount}}}"


def gains_taken(entries: Iterable[Any], income: str) -> list[tuple[Any, set[str], str]]:
    """The transactions that close a lot or a short at a price, each with the accounts that held it and the income
    account that took the gain."""
    from beancount.core.data import Transaction

    found = []
    for entry in entries:
        if not isinstance(entry, Transaction):
            continue
        closed = {
            leg.account
            for leg in unheld_lots._costed(entry)
            if leg.price is not None and (leg.units.number < 0 or (leg.cost.date or entry.date) < entry.date)
        }
        names = (leg.account for leg in entry.postings) if closed else ()
        took = (name for name in names if unheld_lots._root(name) == income and not is_named(name, NO_GAINS))
        if (account := next(took, None)) is not None:
            found.append((entry, closed, account))
    return found


def _gains_account(proposal: Proposal, entry: Any, posting: Any) -> str | None:
    """The income account that a gain goes to in this ledger: the one that the last trade closed before `entry` took
    it to, first of the account of `posting`, or one named for it."""
    from beancount.core.data import Close

    latest: dict[bool, str] = {}

    def is_open(account: str) -> bool:
        since = [one for one in proposal.lifecycles.get(account, ()) if one.date <= entry.date]
        return bool(since) and not isinstance(since[-1], Close)

    for prior, closed, account in proposal.gains_taken:
        if prior.date <= entry.date and prior is not entry:
            latest[posting.account in closed] = account
    for own in (True, False):
        if own in latest and is_open(latest[own]):
            return latest[own]
    accounts = [name for name in proposal.lifecycles if unheld_lots._root(name) == proposal.income and is_open(name)]
    kinds = _GAINS if _is_option(posting.units.currency) else _GAINS[1:]
    return next((name for kind in kinds for name in accounts if re.search(kind, name.split(":", 1)[-1], re.I)), None)
