"""How to write a purchase, a sale or an expense of units held at cost: the postings that name the lot."""

from __future__ import annotations

import datetime
import shlex
import unicodedata
from collections import defaultdict
from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal
from functools import partial
from typing import Any, NamedTuple, cast

from bea_engine.ledger.lot_specs import (
    MovedLot,
    _cost_terms,
    _exact_quotient,
    _lot_spec,
    _lots_booked,
    _lots_taken,
    _positive_lots,
    _to_cents,
)

# What a sale form is for, where the transaction brings in none of the units itself.
_SALE_OF_HELD = "a sale of shares held at cost"


def _drop_price(legs: Sequence[str], priced_in: str, currency: str) -> str:
    """The advice to quote `legs`, amounts in `currency`, in nothing else: a price makes them weigh `priced_in`."""
    are, them = ("is", "it") if len(legs) == 1 else ("are", "them")
    return (
        f"drop the {priced_in} price from {' and '.join(map(shlex.quote, legs))}, which {are} already in {currency} "
        f"(the price makes {them} weigh {priced_in})"
    )


def _purchase_form(legs: Iterable[str], *, total: bool = False, what: str = "a purchase") -> str:
    """The advice to write a purchase as `legs`, each with its cost, or with `total` its total cost."""
    how = "total cost" if total else "cost per unit"
    return f"For {what}, record the {how}: {' and '.join(shlex.quote(leg) for leg in legs)}."


def _priced_purchase_hint(bought: str, units: Decimal, total: bool, number: Decimal, currency: str) -> str:
    """The purchase form for units bought at a price: that price as their cost (w1/440).

    `bought` is the leg without its price (`Assets:Broker 5 HOOL`). A `@@`
    total is the cost per unit when it divides exactly, and a `{{...}}` total
    cost otherwise, which a rounded per-unit cost would not balance.
    """
    if total:
        per_unit = _exact_quotient(number, units)
        if per_unit is None:
            cost = "{{" + f"{format(number, 'f')} {currency}" + "}}"
            return _purchase_form([f"{bought} {cost}"], total=True)
        number = per_unit
    cost = "{" + f"{format(number, 'f')} {currency}" + "}"
    return _purchase_form([f"{bought} {cost}"])


def _purchase_legs(postings: Iterable[Any], options: Mapping[str, Any]) -> list[Any]:
    """Legs that read as a purchase written without its cost (w1/396).

    A purchase adds units of a commodity to an asset account with neither a
    cost nor a price. A foreign-currency expense is not one, and neither is a
    leg in an operating currency, which is cash.
    """
    operating = set(options.get("operating_currency") or ())
    assets = options.get("name_assets", "Assets")
    return [
        posting
        for posting in postings
        if posting.units is not None
        and isinstance(posting.units.number, Decimal)
        and posting.units.number > 0
        and posting.cost is None
        and posting.price is None
        and not (posting.meta or {}).get("__automatic__")
        and posting.units.currency not in operating
        and posting.account.split(":", 1)[0] == assets
    ]


def _purchase_hint(
    purchases: Sequence[Any], residual: Any, *, currency: str | None = None, goods: Collection[str] = ()
) -> str:
    """Name the cost a purchase should carry, worked out from the cash when it can be.

    A price alone leaves shares with no cost basis, so a later sale of them
    cannot reduce a lot (w1/396). One purchase against one cash currency gets
    the cash stated divided by its units, when that divides exactly. Anything
    else gets a placeholder: a rounded cost would not balance either. With no
    cash stated, the cost is in `currency` when given (w1/457). `goods` given
    up are no cash: they have a cost themselves (w1/780).
    """
    bought = {posting.units.currency for posting in purchases}
    paid = {
        name: -number
        for name in residual.currencies()
        if name not in bought and name not in goods and (number := residual.get_currency_units(name).number) < 0
    }
    cash = next(iter(paid)) if len(paid) == 1 else (currency if currency and not paid else "CURRENCY")
    legs = [f"{posting.account} {format(posting.units.number, 'f')} {posting.units.currency}" for posting in purchases]
    costs = [f"COST {cash}"] * len(legs)
    if len(purchases) == 1 and len(paid) == 1 and len(residual.currencies()) == 2:
        units = purchases[0].units
        per_unit = _exact_quotient(paid[cash], units.number)
        if residual.get_currency_units(units.currency).number == units.number and per_unit is not None:
            costs = [f"{format(per_unit, 'f')} {cash}"]
    return _purchase_form(f"{leg} {{{cost}}}" for leg, cost in zip(legs, costs, strict=True))


def _bare_reductions(postings: Iterable[Any]) -> list[Any]:
    """Legs the user wrote that take units away with neither a cost nor a price (w1/398)."""
    return [
        posting
        for posting in postings
        if posting.units is not None
        and isinstance(posting.units.number, Decimal)
        and posting.units.number < 0
        and posting.cost is None
        and posting.price is None
        and not (posting.meta or {}).get("__automatic__")
    ]


class SaleLots(NamedTuple):
    """The legs a sale takes from its lots, or why it can take none."""

    #: The units each leg gives up, and its lot's cost spec.
    legs: list[tuple[Decimal, str]]
    #: Where the account holds no lot costed in the sale's currency, the currencies its lots are costed in (w1/458).
    others: Sequence[str] = ()
    #: Whether the legs split a sale one lot holds, since a spec with no label names that lot only with the labeled lots
    #: at its cost and date (w1/463).
    hidden: bool = False
    #: That the refused rows before it leave too few units, or what of theirs the legs allow for (w1/775).
    short: str = ""
    allows: str = ""


@dataclass(frozen=True)
class _SaleTerms:
    """A `{}` sale as written: its income root and price, the currency its proceeds are told in and its
    lot must be costed in, and the gains and cash legs it leaves without an amount."""

    income: str
    prices: list[str]
    currency: str | None
    costed_in: str | None
    gains: str | None
    cash: str | None


class Fetched(NamedTuple):
    """What the other postings of a transaction say that the units it sells fetched in all (w1/797)."""

    total: Decimal | None = None  # below zero for units bought back, and None where they do not say it
    currency: str | None = None
    gains: str | None = None  # the account that takes the gain, where one of the postings is for it
    #: Whether the transaction balances once the units name their lots, with nothing left for a gain.
    is_even: bool = False
    is_shared: bool = False  # whether another posting has a gain too, at its own price


def _nothing_left(gains: str | None) -> str:
    """What to do with the rest of a transaction that balances once its lots are named: `gains` was given no amount."""
    if gains is None:
        return "leave the rest as it is"
    return f"leave out the {gains} with no amount, since nothing is left for it"


def _paid_in(
    entry: Any, sales: Sequence[Any], income: str, currency: str | None, fetched: Fetched = Fetched()
) -> str | None:
    """The currency a sale's proceeds come in: that of what it `fetched`, the only one that the other legs receive, or
    else `currency` (the operating currency, or None).

    The legs counted are those other than the sales and the income that state an amount (w1/398).
    """
    from beancount.core.convert import get_weight

    if (fetched.total or 0) > 0:
        return fetched.currency
    sold = {posting.units.currency for posting in sales}
    received: dict[str, Decimal] = {}
    for posting in entry.postings:
        if (
            any(posting is sale for sale in sales)
            or (posting.meta or {}).get("__automatic__")
            or not isinstance(getattr(posting.units, "number", None), Decimal)
            or posting.account.split(":", 1)[0] == income
        ):
            continue
        weight = get_weight(posting)  # type: ignore[no-untyped-call]
        if weight.currency not in sold:
            received[weight.currency] = received.get(weight.currency, Decimal(0)) + weight.number
    paid = [name for name, number in received.items() if number > 0]
    if len(paid) == 1:
        # Units at a cost bring that in. Where the entry is read as written, booking has not weighed them by it.
        bought = [leg for leg in entry.postings if leg.cost and getattr(leg.units, "currency", None) == paid[0]]
        each, costed_in = _cost_terms(bought[0].cost, bought[0].units)[:2] if len(bought) == 1 else (None, None)
        return str(costed_in) if each and costed_in else paid[0]
    return currency


def _by_lot(hidden: bool, how: str = "sold") -> str:
    """How a sale, or a cover, no one leg can take from its lots is written, and why (w1/441, w1/463)."""
    why = f"no single lot holds the units {how}"
    if hidden:
        why = (
            f"the lot that holds the units {how} has no label and shares its cost and date with a labeled lot, so a "
            "leg naming it alone is ambiguous"
        )
    return f"the lots oldest first, one priced leg each, since {why}"


def _only_costed_in(sale: Any, currencies: Iterable[str]) -> str:
    """That a sale's account holds its commodity at cost in no currency but `currencies` (w1/458)."""
    return f"{sale.account} holds {sale.units.currency} only at a cost in {' or '.join(currencies)}"


def _priced_elsewhere(costed: str, priced_in: str | None, currencies: Iterable[str], what: str = _SALE_OF_HELD) -> str:
    """The advice for a sale priced in `priced_in` whose lots, as `costed` says, are costed in `currencies` (w1/458)."""
    held = " or ".join(currencies)
    return (
        f"For {what}, price it in its lot's currency: {costed}, and Beancount reduces a lot "
        f"only at a price in its cost currency, not at one in {priced_in}. Price the sale in {held}, and the "
        f"{priced_in} proceeds at their {held} rate, with a gains leg to balance."
    )


def _lots_to_sell(lots: Sequence[Any], sold: Decimal, booking: Any) -> tuple[list[tuple[Decimal, str]], bool]:
    """The legs that sell `sold` units from `lots`, oldest first: the units each takes and its lot's cost spec.

    `{}` books against the only lot, the whole holding, or the lot
    FIFO-like booking picks. STRICT booking finds it ambiguous among
    several lots and NONE never accepts it, so those name a held lot, the
    oldest that covers the sale (w1/398). Where none covers it, STRICT
    refuses one lot asked for more than it holds ("Not enough lots"), so
    the sale takes one leg per lot, oldest first, until it is covered
    (w1/441). NONE accepts that one lot and opens a short at its cost and
    date for the excess, so it takes the same legs (w1/472). A sale
    larger than the holding keeps the oldest lot one leg can name: no
    split can cover it. A spec with no label matches every lot at its cost
    and date, labeled or not, so under STRICT an unlabeled lot that shares
    them with a labeled lot is named only with that group, whole, or after
    its labeled lots are sold (w1/463); the flag says one such lot holds the
    whole sale. NONE matches nothing by spec: a leg's cost, date and label
    reduce the one lot they key, so every lot is named alone.
    """
    from beancount.core.data import Booking

    if booking not in (Booking.STRICT, Booking.STRICT_WITH_SIZE, Booking.NONE):
        return [(sold, "{}")], False
    held = sum(lot.units.number for lot in lots)
    if not lots or ((len(lots) == 1 or held == sold) and booking is not Booking.NONE):
        return [(sold, "{}")], False
    # The lots at each cost and date, oldest first, and the unlabeled one
    # among them when they are several: under STRICT its spec matches them
    # all. Inventory merges unlabeled lots of one cost, so there is at most one.
    groups: dict[Any, list[Any]] = {}
    for lot in lots:
        groups.setdefault(lot.cost._replace(label=None), []).append(lot)
    parts = [
        (
            group,
            next((lot for lot in group if not lot.cost.label), None)
            if len(group) > 1 and booking is not Booking.NONE
            else None,
        )
        for group in groups.values()
    ]
    # What one leg can name, and whether it covers the sale: a lot its spec
    # matches alone, or a group whole, which STRICT reduces only entirely.
    named = []
    for group, bare in parts:
        named += [(lot.units.number >= sold, _lot_spec(lot.cost)) for lot in group if lot is not bare]
        if bare is not None:
            named.append((sum(lot.units.number for lot in group) == sold, _lot_spec(bare.cost)))
    covering = next((name for covers, name in named if covers), None)
    if covering is not None or held < sold:
        return [(sold, covering or named[0][1])], False
    # Whether one lot holds the sale, unlabeled beside a labeled lot.
    hidden = any(lot.units.number >= sold for lot in lots)
    legs = []
    for group, bare in parts:
        total = sum(lot.units.number for lot in group)
        if bare is not None and sold >= total:
            legs.append((total, _lot_spec(bare.cost)))
            sold -= total
        else:
            # Labeled lots first: sold whole, they leave the unlabeled lot
            # the only one its spec matches.
            for lot in sorted(group, key=lambda lot: lot is bare):
                taken = min(lot.units.number, sold)
                legs.append((taken, _lot_spec(lot.cost)))
                sold -= taken
                if not sold:
                    break
        if not sold:
            break
    return legs, hidden


def _foreign_price_advice(sale: Any, lots: Sequence[Any], booking: Any, what: str = _SALE_OF_HELD) -> str | None:
    """The advice for a posting as written that only its price's currency keeps from selling its lot (w1/707).

    `-0.1 BTC {} @ 50000.00 EUR` beside `0.5 BTC {30000.00 USD}`: Beancount
    reads the `{}` as a cost in the price's currency, and refuses a cost
    typed in another. `lots` are the positive lots of its commodity the
    account holds, oldest first. None where a price in no other currency
    would sell them: a posting that takes units in, a cost, date or label no
    lot has, or lots that match but hold less than it sells. None too where
    the account holds a lot in the price's currency, which is then the one
    meant, unless the cost typed names another. Where the cost typed, priced
    so, still leaves several lots to pick from, the lot is named, or a
    posting for each.
    """
    from beancount.core.data import Booking

    number, commodity = getattr(sale.units, "number", None), getattr(sale.units, "currency", None)
    priced_in = getattr(sale.price, "currency", None)
    if sale.cost is None or not isinstance(number, Decimal) or number >= 0 or not isinstance(priced_in, str):
        return None
    wanted = _cost_terms(sale.cost, sale.units)
    costed_in = wanted[1]
    held = sorted({lot.cost.currency for lot in lots})
    if priced_in == costed_in or (costed_in is None and priced_in in held):
        return None
    matched: dict[str, list[Any]] = {}
    for lot in lots:
        terms = _cost_terms(lot.cost, lot.units)
        if all(part is None or part == own for part, own in zip(wanted, terms, strict=True)):
            matched.setdefault(lot.cost.currency, []).append(lot)
    covering = {name: own for name, own in sorted(matched.items()) if sum(lot.units.number for lot in own) >= -number}
    if not covering:
        return None
    costed = _only_costed_in(sale, held)
    if priced_in in held:
        costed = f"the {commodity} lot named is at a cost in {' or '.join(covering)}"
    advice = [_priced_elsewhere(costed, priced_in, covering, what)]
    for name, own in covering.items():
        legs, hidden = _lots_to_sell(own, -number, booking)
        # Under NONE, a cost typed in full already names its lot.
        named = booking is Booking.NONE and any(
            _cost_terms(lot.cost, lot.units) == wanted and lot.units.number >= -number for lot in own
        )
        if named or legs == [(-number, "{}")]:
            continue
        forms = [
            shlex.quote(f"{sale.account} {format(-taken, 'f')} {commodity} {spec} @ PRICE {name}")
            for taken, spec in legs
        ]
        if len(forms) > 1:
            advice.append(f"Reduce {_by_lot(hidden)}: {', '.join(forms[:-1])} and {forms[-1]}.")
        elif booking is Booking.NONE:
            advice.append(f"NONE booking reduces a lot only by its cost, date and any label in full: {forms[0]}.")
        else:
            advice.append(f"{len(own)} lots match, so name the one sold: {forms[0]}.")
    return " ".join(advice)


def foreign_price_advice(
    entries: Iterable[Any], options: Mapping[str, Any], sale: Any, date: datetime.date
) -> str | None:
    """`_foreign_price_advice` for a posting not yet written, dated `date` on the loaded ledger `entries` (w1/707)."""
    from beancount.core.data import Open, Transaction
    from beancount.core.inventory import Inventory
    from beancount.core.position import Cost

    account = unicodedata.normalize("NFC", sale.account)
    commodity = getattr(sale.units, "currency", None)
    booking = options.get("booking_method")
    inventory = Inventory()
    for entry in entries:
        if isinstance(entry, Open) and entry.account == account:
            booking = entry.booking or booking
        elif isinstance(entry, Transaction) and entry.date <= date:
            postings: list[Any] = entry.postings
            for held in postings:
                if held.account == account and isinstance(held.cost, Cost) and held.units.currency == commodity:
                    inventory.add_amount(held.units, held.cost)
    return _foreign_price_advice(sale._replace(account=account), _positive_lots(inventory), booking)


def _sale_hint(
    entry: Any,
    sales: Sequence[Any],
    lots: Callable[[Any, str | None], SaleLots],
    *,
    income: str,
    currency: str | None = None,
    gains: str | None = None,
    cash: str | None = None,
    paid: Sequence[str] | None = None,
    prices: Sequence[str] = (),
    fetched: Fetched = Fetched(),
    beside: Sequence[str] = (),
    what: str = _SALE_OF_HELD,
) -> str:
    """Name the sale form the guides use: the lot, the sale price, and a gains leg with no amount (w1/398).

    A price alone (`-4 HOOL @ 120 USD`) books a new uncosted short beside the
    lot, so the sale reduces nothing and its gain is never booked.
    `lots(sale, currency)` gives each sale its lots, the units it takes from
    each and the lot's cost spec, one leg per lot: strict booking refuses one
    lot asked for more than it holds (w1/441). The currency is the sale's
    price's, or the proceeds', since a lot is reduced only at a price in its
    cost currency; a sale whose account holds no lot costed in it is told to
    price the sale in the lots' currency instead (w1/458). One sale gets what
    it `fetched` divided by its units, when that divides exactly; anything
    else gets a placeholder, in `currency` when no leg states the proceeds.
    One whose entry balances once the lot is named needs no gains leg
    (w1/797). `gains` is a gains leg already written
    without an amount; `cash` is a leg Beancount filled in, which needs the
    proceeds written so the gains leg can take the rest, and `paid` is that leg
    with its amounts where the prices say them, none where it gets nothing
    (w1/799). `prices` are the
    sales' own prices as written (`@ 120 USD`, `@@ 480 USD`), kept in place of
    any worked out (w1/437). A total cannot be split across legs, so a sale
    split across lots takes it as a unit price when it divides exactly and a
    placeholder otherwise. `beside` are other legs the form writes with the
    sales, as a swap's (w1/703). `what` is what the form is for.
    """
    paid_in = _paid_in(entry, sales, income, currency, fetched)
    proceeds = paid_in or "CURRENCY"
    worked = [f"@ PRICE {proceeds}"] * len(sales)
    if len(sales) == 1 and (fetched.total or 0) > 0:
        per_unit = _exact_quotient(cast(Decimal, fetched.total), -sales[0].units.number)
        if per_unit is not None:
            worked = [f"@ {format(per_unit, 'f')} {proceeds}"]
    legs = []
    split = False
    hidden = False
    unsold = []
    allows = []
    for sale, price in zip(sales, prices or worked, strict=True):
        costed_in = price.split()[-1] if prices else paid_in
        found = lots(sale, costed_in)
        if found.others:
            unsold.append(_priced_elsewhere(_only_costed_in(sale, found.others), costed_in, found.others, what))
        if found.short:
            unsold.append(found.short)
        if found.allows:
            allows.append(found.allows)
        split |= len(found.legs) > 1
        hidden |= found.hidden
        if len(found.legs) > 1 and price.startswith("@@ "):
            _, total, priced_in = price.split()
            per_unit = _exact_quotient(Decimal(total), -sale.units.number)
            price = f"@ {'PRICE' if per_unit is None else format(per_unit, 'f')} {priced_in}"
        legs += [
            shlex.quote(f"{sale.account} {format(-taken, 'f')} {sale.units.currency} {lot} {price}")
            for taken, lot in found.legs
        ]
    if unsold:
        return " ".join(dict.fromkeys(unsold))
    legs += [shlex.quote(leg) for leg in beside]
    if cash is not None:
        legs += map(shlex.quote, [f"{cash} PROCEEDS {proceeds}"] if paid is None else paid)
        if paid == []:
            allows.append(f"Leave out {cash}, which gets nothing.")
    remedy = "reduce each lot and price it" if beside and len(sales) > 1 else "reduce the lot and price it"
    if split or hidden:
        remedy = f"reduce {_by_lot(hidden)}"
    if fetched.is_even:
        listed = f"{', '.join(legs[:-1])} and {legs[-1]}" if len(legs) > 1 else legs[0]
        return " ".join([f"For {what}, {remedy}, and {_nothing_left(gains)}: {listed}.", *dict.fromkeys(allows)])
    legs.append(f"'{gains}' with no amount" if gains else f"an income account such as '{income}:Gains' with no amount")
    form = f"For {what}, {remedy}, with a gains leg to balance: {', '.join(legs[:-1])} and {legs[-1]}."
    return " ".join([form, *dict.fromkeys(allows)])


@dataclass(frozen=True)
class _Holding:
    """What an account holds of a commodity when an entry gives some of it up (w1/732)."""

    booking: Any
    lots: list[Any]  # at cost, oldest first
    loose: Decimal  # with no cost, counted only where there are no lots
    currencies: set[str]  # what all the account's lots are costed in, whatever their commodity
    # Where refused rows before the entry take some of what the account holds (w1/775): whether their lots have to be
    # named in full, since `{}` was ambiguous among them, and ` after ` what those rows take.
    named: bool = False
    after: str = ""


@dataclass(frozen=True)
class _SpentLots:
    """The lots that units an expense takes leave, and what those units cost (w1/732)."""

    legs: dict[int, list[tuple[Decimal, str]]]  # by each sale's id, the units it takes from each lot and its cost spec
    cost: Decimal
    currency: str
    costed: list[str]  # every currency the lots are costed in
    hidden: bool  # as `_lots_to_sell` says


def _too_few(
    account: str,
    commodity: str,
    day: datetime.date,
    units: Decimal,
    holds: Decimal,
    where: str = "cost",
    after: str = "",
) -> str:
    """That an account holds fewer units at cost than an entry of that day gives up, and what to do."""
    has, fix = (format(holds, "f"), "correct the units") if holds else ("no", "name the account that has them")
    return (
        f"{account} holds {has} {commodity} at {where} on {day}{after}, not the {format(units, 'f')} given up: {fix}, "
        "or record the purchase that is missing first."
    )


def _after(rows: str, commodity: str, beside: Iterable[MovedLot]) -> str:
    """What is taken of a holding before a posting is: by `rows` that are refused, as `the 20 MUG that row 1 takes`, and
    by the other postings of its own transaction (w1/797)."""
    units = sum((lot.units for lot in beside), Decimal(0))
    own = f"the {format(units, 'f')} {commodity} that this transaction's other postings give up" if units else ""
    said = " and ".join(filter(None, (rows, own)))
    return f" after {said}" if said else ""


class _ExpenseForm(NamedTuple):
    """What units held at cost that an expense takes are told, and the legs each sale then takes, by its id."""

    text: str
    legs: Mapping[int, list[tuple[Decimal, str]]] = {}


def _spent_lots(
    day: datetime.date,
    sales: Sequence[Any],
    holdings: Sequence[_Holding],
    wanted: Iterable[str],
    beside: Collection[str],
    is_cost: Callable[[str, Decimal], bool],
) -> _SpentLots | str | None:
    """The lots `sales` take at their cost, or why their accounts, which hold `holdings` on `day`, cannot give them.

    The lots are costed in the first currency of `wanted` that every account
    has some in, and it is None where they have none in common. They are the
    ones the account's booking takes, or for one sale another lot whose units
    cost what the entry says, as `is_cost` judges. Beancount gives `{}` with
    no price the currency of the entry's other postings, `beside`, or that of
    the account's lots. Unless both are the one wanted, the lots are named in
    full, as they are under AVERAGE booking, which reduces nothing until the
    account's open names another method.
    """
    from beancount.core.data import Booking

    costed = list(dict.fromkeys(lot.cost.currency for holding in holdings for lot in holding.lots))
    shared = [
        name
        for name in costed
        if all(any(lot.cost.currency == name for lot in own.lots) for own in holdings if own.lots)
    ]
    if costed and not shared:
        return None
    currency = next((name for name in (*wanted, *shared) if name in shared), "")
    legs: dict[int, list[tuple[Decimal, str]]] = {}
    cost, hidden = Decimal(0), False
    gone: dict[tuple[str, Any], Decimal] = {}  # what the sales before one take from each lot
    for sale, holding in zip(sales, holdings, strict=True):
        units = -sale.units.number
        lots = [
            lot._replace(units=lot.units._replace(number=left))
            for lot in holding.lots
            if lot.cost.currency == currency
            and (left := lot.units.number - gone.get((sale.account, lot.cost), Decimal(0))) > 0
        ]
        holds = sum((lot.units.number for lot in lots), Decimal(0))
        if holds < units:
            where = f"a cost in {currency}" if len(costed) > 1 else "cost"
            return _too_few(sale.account, sale.units.currency, day, units, holds, where, holding.after)
        named = holding.named or holding.booking is Booking.AVERAGE or {*beside, *holding.currencies} != {currency}
        booking = Booking.STRICT if named and holding.booking is not Booking.NONE else holding.booking
        found, alone = _lots_to_sell(lots, units, booking)
        if named and found[0][1] == "{}":
            found = [(lot.units, _lot_spec(lot.cost)) for lot in _lots_taken(sale.account, lots, units, booking)]
        costs = {_lot_spec(lot.cost): lot.cost for lot in lots}
        taken = [(number, costs[spec]) for number, spec in found if spec != "{}"]
        if not taken:
            taken = [(number, lot.cost) for number, lot in _lots_booked(lots, units, booking)]
        if len(sales) == 1 and not is_cost(currency, sum(number * lot.number for number, lot in taken)):
            for lot in (lot for lot in lots if lot.units.number >= units):
                if is_cost(currency, units * lot.cost.number):
                    if sum(other.cost._replace(label=lot.cost.label) == lot.cost for other in lots) == 1:
                        found, taken = [(units, _lot_spec(lot.cost))], [(units, lot.cost)]
                        break
        legs[id(sale)] = found
        hidden |= alone
        for number, lot_cost in taken:
            cost += number * lot_cost.number
            gone[sale.account, lot_cost] = gone.get((sale.account, lot_cost), Decimal(0)) + number
    return _SpentLots(legs, cost, currency, costed, hidden)


class _Beside(NamedTuple):
    """What an entry has beside the units that an expense takes, by currency."""

    money: dict[str, list[tuple[str, Decimal]]]  # what each posting weighs, with its account
    #: The cost of each posting that brings goods in and, below zero, of those beside it that take others from a lot
    #: they name, with whether the lot is older than the entry. None of it is money that a sale fetched (w1/778).
    goods: dict[str, list[tuple[bool, Decimal]]]
    blanks: set[str]  # the accounts with no amount

    @classmethod
    def of(cls, entry: Any, sales: Sequence[Any], assets: str, stocked: Callable[[Any], bool]) -> _Beside:
        from beancount.core.convert import get_weight

        beside = cls({}, {}, set())
        stated = []
        for leg in entry.postings:
            if any(leg is sale for sale in sales):
                continue
            if (leg.meta or {}).get("__automatic__") or not isinstance(getattr(leg.units, "number", None), Decimal):
                beside.blanks.add(leg.account)
            else:
                stated.append(leg)
        stock = [leg for leg in stated if leg.account.split(":", 1)[0] == assets and (leg.cost or stocked(leg))]
        swap = any(leg.units.number > 0 for leg in stock)
        for leg in stated:
            number, currency = get_weight(leg)  # type: ignore[no-untyped-call]
            if not (swap and any(leg is own for own in stock)):
                beside.money.setdefault(currency, []).append((leg.account, number))
                continue
            cost, costed_in, day, _ = _cost_terms(leg.cost, leg.units)
            if cost is not None and costed_in is not None:  # Beancount weighs it only once it is booked.
                number, currency = cost * leg.units.number, costed_in
            beside.goods.setdefault(currency, []).append((day is not None and day < entry.date, number))
        return beside

    def total(self, currency: str) -> Decimal:
        weights = [number for _, number in self.money.get(currency, ())]
        return sum((*weights, *(cost for _, cost in self.goods.get(currency, ()))), Decimal(0))

    def net(self, currency: str, expenses: str) -> list[tuple[str, Decimal]]:
        """The expense that the other money balances without, which has the goods both ways where any come in."""
        money = self.money.get(currency, []) if any(cost > 0 for _, cost in self.goods.get(currency, ())) else []
        rest = sum((number for _, number in money), Decimal(0))
        return [leg for leg in money if leg[1] == rest and leg[0].split(":", 1)[0] == expenses]

    def taken_off(self, currency: str, income: str, expenses: str, blank: str) -> list[Decimal]:
        """What the goods that come in take off the cost of those an expense takes: as the money says it, and then what
        else the amount of that expense may leave out, where `blank` does not name it as one with none.

        Goods of an older lot came back. Others that money going out pays for are new stock and take nothing off. Nor
        do those that cost exactly what the income stated is short of in money: they were taken in payment. What an
        expense takes back by itself, as `Expenses:COGS -4.00 GBP`, is off already.
        """
        goods = self.goods.get(currency, [])
        if all(cost <= 0 for _, cost in goods):
            return [Decimal(0)]
        sums: dict[tuple[str, bool], Decimal] = defaultdict(Decimal)
        most = Decimal(0)
        for account, number in self.money.get(currency, ()):
            root = account.split(":", 1)[0]
            sums[root if root in (income, expenses) else "", number > 0] += number
            most = max(most, number) if root == expenses else most
        spent = sums[expenses, True]
        by_itself = blank or (spent and not self.net(currency, expenses))
        full = sum((cost for _, cost in goods), sums[expenses, False] if by_itself else Decimal(0))
        new = sum((cost for older, cost in goods if not older), Decimal(0))
        beside = spent if blank else spent - most  # what the entry spends on something else
        paid = -sums["", False] - sums[income, True] - beside
        short = paid - sums["", True] - sums[income, False]  # of the income, less the money that came in for it
        bought = min(max(paid, short), new) if paid > 0 else Decimal(0)
        if full in (paid, short) or (0 < bought < new and not blank):
            return [Decimal(0), full]  # Money for a part of them says nothing sure of an amount that is typed.
        return [full - bought, full]


#: Said of the cost of goods where others come in for them.
_LESS = ", less the cost of what comes in"


def _expense_hint(
    entry: Any,
    sales: Sequence[Any],
    holdings: Sequence[_Holding],
    *,
    listed: Callable[[str], Sequence[str]],
    stocked: Callable[[Any], bool],
    options: Mapping[str, Any],
) -> _ExpenseForm | None:
    """The advice for units held at cost that an expense takes, `-20 MUG` beside `Expenses:COGS`, else None (w1/732).

    Goods sold, written off or given away are an expense at what they cost:
    the lot with no price, and the expense with no amount. The sale form made
    the expense what they sold for, and a capital gain of the rest. A fee or a
    purchase paid in tokens or shares is worth their value and does need that
    form, so it comes second. An expense that already states what the units
    cost keeps its amount, and is told the lot alone.

    An expense takes the units when its amount is their cost, when it is the
    posting given no amount, or when the other postings bring in no money
    that no income explains: `475 USD` beside `Expenses:Fees 5 USD` is a sale.
    `sales` are all the postings that give up units at a cost they do not say,
    and `holdings` what each one's account holds.
    `listed(account)` gives the currencies an account's open lists, and
    `stocked(posting)` says whether its account has had lots of its commodity.
    Units the lots do not cover get no form, since Beancount would refuse it.

    Goods that come in for them, as a customer's swap brings them back, are no
    money: their cost comes off the expense, and may leave it below zero
    (w1/778).
    """
    from beancount.core.interpolate import infer_tolerances

    assets, income, expenses = (options.get(f"name_{root.lower()}", root) for root in ("Assets", "Income", "Expenses"))
    beside = _Beside.of(entry, sales, assets, stocked)
    money, blanks = {**beside.money, **beside.goods}, beside.blanks
    unsettled = [name for name in money if beside.total(name)]
    if len(unsettled) > 1 or any(sale.units.currency in money for sale in sales):
        return None
    paid_in = unsettled[0] if unsettled else ""
    legs, left = beside.money.get(paid_in, []), beside.total(paid_in)
    blank = next(iter(blanks)) if len(blanks) == 1 else ""
    blank = blank if blank.split(":", 1)[0] == expenses else ""
    parts = beside.taken_off(paid_in, income, expenses, blank)
    back, swap = parts[0], any(cost > 0 for _, cost in beside.goods.get(paid_in, ()))
    spent = [(account, number) for account, number in legs if account.split(":", 1)[0] == expenses]
    net = [] if blank else beside.net(paid_in, expenses)
    spent = net or [leg for leg in spent if leg[1] > 0] or (spent if swap and not blank else [])
    if not (blank or spent):
        return None
    stated = sum((number for _, number in spent), Decimal(0))
    earned = -sum((number for account, number in legs if account.split(":", 1)[0] == income), Decimal(0))
    unexplained = left - back - (0 if blank and back else stated)  # the money brought in, less the income stated
    unpaid = earned > 0 and unexplained + earned <= 0  # income stated, and no money brought in for it
    # Goods that nothing says came back, for no money, may be what the units were sold for: shares for others.
    came = (earned and not unpaid) or any(older and cost > 0 for older, cost in beside.goods.get(paid_in, ()))
    takes = bool(blank) or (not blanks and unexplained <= 0 and bool(came if back else left > 0 and not unpaid))
    tolerance = infer_tolerances(entry.postings, options).get(paid_in, Decimal(0))  # type: ignore[no-untyped-call]
    amounts = [number for _, number in spent]
    if spent and (not earned or unexplained + earned == 0):
        amounts.append(stated)  # Several expenses share the cost; beside both sides of a sale, only `left` is it.
    # What the units may cost, with the words for it.
    sold = f"{format(-sales[0].units.number, 'f')} {sales[0].units.currency}" if len(sales) == 1 else "those units"
    costs = [
        (number + part, f"{format(number, 'f')} {paid_in} is what {sold} cost{_LESS if part else ''}")
        for part in parts
        for number in amounts
    ]
    if spent and (takes or (back and not earned)):
        also = " and the other postings add up to" if back else ""
        costs.append((left, f"{format(left, 'f')} {paid_in} is what {sold} cost{also}"))

    def is_cost(currency: str, cost: Decimal) -> bool:
        return currency == paid_in and any(abs(number - cost) <= tolerance for number, _ in costs)

    def written(forms: Sequence[str]) -> str:
        return f"{', '.join(forms[:-1])} and {forms[-1]}" if len(forms) > 1 else forms[0]

    def other_side(number: Decimal) -> list[str]:
        # The posting the entry leaves out: what the goods sold for, as income or as the money received. A swap may give
        # some back, so there it is the one of the two that is not stated.
        left_out = not earned if swap and earned <= 0 else number < 0
        account, kind = (f"{income}:Sales", "an income") if left_out else (f"{assets}:Bank", "an asset")
        return [f"{kind} account such as {shlex.quote(f'{account} {format(number, "f")} {paid_in}')}"] if number else []

    listing = listed(blank or spent[0][0])
    operating = options.get("operating_currency") or ()
    loose = [
        not holding.lots and holding.loose >= -sale.units.number for sale, holding in zip(sales, holdings, strict=True)
    ]
    each = _exact_quotient(left, -sales[0].units.number) if len(sales) == 1 and not blank and left > 0 else None
    price = "PRICE" if each is None else format(each, "f")
    if any(loose):
        if not (takes and all(loose)):
            return None
        price += f" {paid_in or next(iter((*listing, *operating)), 'CURRENCY')}"
        priced = [f"{sale.account} {format(sale.units.number, 'f')} {sale.units.currency} @ {price}" for sale in sales]
        said = f"Units held with no cost are given up at a price alone: {written([*map(shlex.quote, priced)])}."
        return _ExpenseForm(said)
    lots = _spent_lots(entry.date, sales, holdings, [paid_in, *listing, *operating], money, is_cost)
    if lots is None or isinstance(lots, str):
        return _ExpenseForm(lots) if lots and takes else None

    at_cost = [
        shlex.quote(f"{sale.account} {format(-units, 'f')} {sale.units.currency} {spec}")
        for sale in sales
        for units, spec in lots.legs[id(sale)]
    ]
    several = any(len(found) > 1 for found in lots.legs.values())
    if is_cost(lots.currency, lots.cost):
        said = next(words for number, words in costs if abs(number - lots.cost) <= tolerance)
        missing = Decimal(0) if blanks or abs(left - lots.cost) <= tolerance else _to_cents(lots.cost - left)
        name = "name each lot, oldest first," if several else "name the lot"
        return _ExpenseForm(
            f"{said}, so {name} and leave the rest as it is: {written([*at_cost, *other_side(missing)])}.",
            lots.legs,
        )
    if not takes and not (back and lots.currency == paid_in and lots.cost in amounts):
        return None

    # At what they cost: the expense that takes them is left for Beancount to fill, beside what the entry leaves out.
    account, number = (blank, Decimal(0)) if blank else max(spent, key=lambda leg: (leg[1] == left, leg[1]))
    missing = -unexplained if unexplained > 0 or unpaid or (back and not earned) else Decimal(0)
    # The expense takes nothing where a supplier gives other goods and the rest in money.
    even = back and lots.currency == paid_in and abs(left - lots.cost) <= tolerance
    filled = bool(blanks) and not blank  # Another posting has no amount, and takes what is left.
    missing = Decimal(0) if even or filled else missing
    rest = Decimal(0) if filled else left - back - number + missing
    takes_lots = not listing or lots.currency in listing
    if rest > (lots.cost if paid_in == lots.currency else 0) or (rest and not takes_lots):
        return None
    amount = f"{format(_to_cents(lots.cost - back), 'f')} {lots.currency}"
    expense = f"'{account} {amount}'" if filled else f"'{account}' with no amount"
    if not takes_lots:
        expense = f"an expense account that takes {lots.currency} in place of '{account}', with no amount"
    order = ", one posting for each lot, oldest first" if several else ""
    cost = f"{_LESS if back else ''}{'' if blank else f', {amount}'}{order}"
    goods = (
        f"For goods sold, written off or given away, the expense is what they cost{cost}: "
        f"{written([*at_cost, *other_side(missing), expense])}."
    )
    if filled:
        return _ExpenseForm(goods, lots.legs)
    # At their value: the sale form, with what the expense states as what the units fetched.
    priced_in = paid_in if number else lots.currency if takes_lots else listing[0]
    commodities = " and ".join(dict.fromkeys(sale.units.currency for sale in sales))
    what, worth = f"a fee or a purchase paid in {commodities}, at its value", "PROCEEDS"
    if missing < 0:
        what, worth = "a sale of shares held at cost", "FEE"  # Money came in, so the expense is what the sale cost.
    elif back:
        worth = "FEE"  # The units pay for what comes in as well, so the expense is not all that they fetched.
    value = _sale_hint(
        entry,
        sales,
        lambda sale, currency: (
            SaleLots(lots.legs[id(sale)], hidden=lots.hidden)
            if currency == lots.currency
            else SaleLots([], sorted(lots.costed))
        ),
        income=income,
        prices=[f"@ {price} {priced_in}"] * len(sales),
        beside=[] if number else [f"{account} {worth} {priced_in}"],
        what=what,
    )
    return _ExpenseForm(f"{goods} {value}", lots.legs)


def _interpolated_leg_hint(
    entry: Any,
    account: str,
    currency: str,
    opened: Any,
    *,
    operating_defaults: dict[int, list[str] | None] | None = None,
    purchases: Sequence[Any] = (),
    held_at_cost: set[str] | frozenset[str] = frozenset(),
    sale_lots: Callable[[Any, Any, str | None], SaleLots] | None = None,
    expensed: Callable[[Any, Sequence[Any]], str | None] | None = None,
    fetched: Callable[[Any, Sequence[Any]], Fetched] | None = None,
    income: str = "Income",
    what: str = _SALE_OF_HELD,
) -> str | None:
    """Advice for a leg Beancount filled in, in a currency its account does not take.

    A card charged for a meal priced in EUR is the usual case: the card leg had
    no amount, so the EUR came from the other legs, and widening the card's
    open is the wrong fix. The right one is a price on the leg the user wrote
    (w5/488). When the fill came from a leg whose own currency is an operating
    default, naming that guess beats pricing advice (w5/804). A leg among
    `purchases` is shares bought for cash and is told to record its cost; the
    price stays as the alternative only while its commodity is not already in
    `held_at_cost` (w1/396). A bare leg taking away units of a commodity in
    `held_at_cost` is a sale, told to reduce the lots `sale_lots(entry, leg,
    currency)` names, priced, with a gains leg under `income`; a price alone
    would leave the lot whole (w1/398). Where an expense takes those units,
    `expensed(entry, legs)` words them at their cost first (w1/732), and
    `fetched(entry, legs)` says what they brought in.
    """
    from beancount.core.convert import get_weight
    from beancount.utils.misc_utils import escape_string

    legs = [p for p in entry.postings if p.account == account and p.units is not None and p.units.currency == currency]
    if not legs or not all((p.meta or {}).get("__automatic__") for p in legs):
        return None
    if len(opened.currencies) == 1 and operating_defaults:
        carriers = [
            (number, posting)
            for number, posting in enumerate(entry.postings, start=1)
            if all(posting is not own for own in legs)
            and posting.units is not None
            and posting.units.currency == currency
            and isinstance(posting.units.number, Decimal)
        ]
        if len(carriers) == 1 and carriers[0][0] in operating_defaults:
            number, source = carriers[0]
            allowed = operating_defaults[number]
            target = opened.currencies[0]
            if source.cost is None and source.price is None and (allowed is None or target in allowed):
                bare = f"{source.account} {format(source.units.number, 'f')}"
                read = f"{format(source.units.number, 'f')} {currency}"
                return (
                    f"{account} was given no amount, so Beancount filled in {currency} from the other legs. "
                    f"That {currency} came from '{bare}', read as {read} "
                    f"(the operating currency). If that posting was meant in {target}, "
                    f"write '{bare} {target}' instead."
                )
    target = opened.currencies[0] if len(opened.currencies) == 1 else "CURRENCY"
    prefix = (
        f"{account} was given no amount, so Beancount filled in {currency} from the other legs. If it was charged "
        f"in {target}, "
    )
    remedies = []
    sales = []
    for posting in entry.postings:
        if (
            (posting.meta or {}).get("__automatic__")
            or posting.units is None
            or not isinstance(posting.units.number, Decimal)
        ):
            continue
        weight = get_weight(posting)  # type: ignore[no-untyped-call]
        if weight.currency != currency:
            continue
        leg = f"{posting.account} {format(posting.units.number, 'f')} {posting.units.currency}"
        if posting.cost is not None:
            keep_lot = (
                f"keep the recorded {posting.cost.currency} cost of an existing {posting.account} lot "
                f"and use explicit settlement and FX postings for the {target} cash movement"
            )
            if posting.units.number < 0:
                remedies.append(keep_lot)
                continue
            details = [f"COST {target}"]
            if posting.cost.date:
                details.append(posting.cost.date.isoformat())
            if posting.cost.label:
                label = escape_string(posting.cost.label)  # type: ignore[no-untyped-call]
                details.append(f'"{label}"')
            example = shlex.quote(f"{leg} {{{', '.join(details)}}}")
            remedies.append(
                f"for a new lot, record the cost in {target} at the actual per-unit cost: {example}; {keep_lot}"
            )
        elif any(posting is bought for bought in purchases):
            remedies.append(f"for a purchase, record the cost per unit: {shlex.quote(f'{leg} {{COST {target}}}')}")
            if posting.units.currency not in held_at_cost:
                example = shlex.quote(f"{leg} @ RATE {target}")
                remedies.append(
                    f"for a currency exchange, price the {posting.units.currency} leg at the rate paid: {example}"
                )
        elif posting.units.number < 0 and posting.price is None and posting.units.currency in held_at_cost:
            sales.append(posting)
        elif posting.price is not None and posting.units.currency == target:
            # Re-pricing a leg already in the target cannot help: its price is
            # what moved the weight out of the target (w1/276).
            priced_in = posting.price.currency
            example = shlex.quote(f"{posting.account} NUMBER {priced_in} @ RATE {target}")
            remedies.append(
                f"{_drop_price([leg], priced_in, target)}; if the amount was in {priced_in}, write {example}"
            )
        else:
            example = shlex.quote(f"{leg} @ RATE {target}")
            remedies.append(f"price the {posting.units.currency} leg at the rate paid: {example}")
    if sales:
        # The leg Beancount filled is the gains leg when it is income, and
        # otherwise the cash, which needs the proceeds written.
        own_income = account.split(":", 1)[0] == income
        sale = (expensed and expensed(entry, sales)) or _sale_hint(
            entry,
            sales,
            partial(sale_lots, entry) if sale_lots else lambda sale, _: SaleLots([(-sale.units.number, "{}")]),
            income=income,
            currency=None if target == "CURRENCY" else target,
            gains=account if own_income else None,
            cash=None if own_income else account,
            fetched=fetched(entry, sales) if fetched else Fetched(),
            what=what,
        )
        if not remedies:
            return f"{account} was given no amount, so Beancount filled in {currency} from the other legs. {sale}"
        return prefix + "; ".join(remedies) + ". " + sale
    return prefix + ("; ".join(remedies) + "." if remedies else f"review the other legs' prices and costs in {target}.")
