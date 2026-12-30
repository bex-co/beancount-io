"""A lot's cost and price as a ledger writes them, and which lots a posting takes."""

from __future__ import annotations

import datetime
import shlex
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, replace
from decimal import ROUND_DOWN, Decimal, Inexact, localcontext
from typing import Any, NamedTuple


def _cost_spec_text(spec: Any, currency: str | None = None) -> str:
    """A parsed cost as written, `{250.00}` or `{USD, 2025-01-10}`, or in `currency`: `{250.00 USD}`, `{NUMBER USD}`."""
    from beancount.utils.misc_utils import escape_string

    number = format(spec.number_per, "f") if isinstance(spec.number_per, Decimal) else None
    parts = []
    if currency is not None:
        parts.append(f"{number or 'NUMBER'} {currency}")
    elif stated := [part for part in (number, spec.currency) if isinstance(part, str)]:
        parts.append(" ".join(stated))
    if spec.date:
        parts.append(spec.date.isoformat())
    if spec.label:
        parts.append(f'"{escape_string(spec.label)}"')  # type: ignore[no-untyped-call]
    if spec.merge:
        parts.append("*")
    return "{" + ", ".join(parts) + "}"


@dataclass(frozen=True)
class MovedLot:
    """Units a move takes out of one lot: how many, from which account, and the lot's cost."""

    account: str
    units: Decimal  # given up, and below zero only in a `ToldRow`: brought in
    currency: str
    cost: Any  # the lot's booked `Cost`

    @property
    def spec(self) -> str:
        """The lot's cost as a posting writes it: number, currency, date and label."""
        return _lot_spec(self.cost)


class ToldRow(NamedTuple):
    """The units a refused transaction moves once it names the lots it is told to (w1/775)."""

    date: datetime.date
    row: int  # what its user counts it by, or 0 where the write has no rows
    line: int  # its line in the write, or 0 where the load leaves it out
    lots: tuple[MovedLot, ...]  # what it takes, and below zero what it brings in
    entry: Any  # the transaction as written, for a load that leaves it out


def _lot_spec(cost: Any, total: Decimal | str | None = None) -> str:
    """`cost` written per unit, or as `total` in the total-cost form, with its date and label."""
    from beancount.utils.misc_utils import escape_string

    number = total if isinstance(total, str) else format(cost.number if total is None else total, "f")
    parts = [f"{number} {cost.currency}"]
    if cost.date:
        parts.append(cost.date.isoformat())
    if cost.label:
        parts.append(f'"{escape_string(cost.label)}"')  # type: ignore[no-untyped-call]
    inner = ", ".join(parts)
    return f"{{{inner}}}" if total is None else f"{{{{{inner}}}}}"


def _total_cost_legs(
    account: str, units: Decimal, commodity: str, cost: Any, total: Decimal, *, places: int = 10
) -> list[str]:
    """Postings adding `units` of `commodity` for `total`, with `cost`'s currency, date and label (w1/556).

    The total-cost form when the total divided by the units ends. When it
    does not, booking carries the cost per unit to 28 digits, and the units
    times that miss the total by a fraction no posting's tolerance covers on
    a split, which has no posting in the cost currency. So the units become
    two lots whose costs sum to the total exactly: all but one unit at the
    cost per unit rounded down to the total's decimal places, `places` of them
    at most, and one unit carrying the rest (the last digit's worth, for a
    holding of one unit or less). A cost that has none in those places keeps
    three digits: a coin for 0.0000086 USD is not free. What the units cost has
    fewer where it would be longer than Beancount counts, as at a coin's 18
    decimals, and where that leaves a cost less than five, the fraction of a
    coin is a lot apart from the thousands of whole ones (w1/783).
    """
    count = abs(units)
    sign = "-" if units < 0 else ""
    if _exact_quotient(total, count) is not None:
        return [f"{account} {sign}{format(count, 'f')} {commodity} {_lot_spec(cost, total)}"]
    rest, each = Decimal(1) if count > 1 else Decimal(1).scaleb(_exponent(count)), total / count
    digit = max(_exponent(total), -places)
    digit = each.adjusted() - 2 if each.adjusted() < digit else digit

    def finest(number: Decimal) -> int:
        """The last place of a cost that comes to no more digits than Beancount counts with."""
        last = total.adjusted() - 27 - _exponent(number)
        return digit if digit >= last else last + 2  # What several lots cost has more before the point.

    with localcontext() as wide:
        wide.prec = 100
        body = count - rest
        apart = finest(count) > max(digit, each.adjusted() - 4)
        numbers = [number for number in ((body // 1, body % 1) if apart else (body,)) if number]
        lots = [(number, each.quantize(Decimal(1).scaleb(finest(number)), ROUND_DOWN)) for number in numbers]
        lots.append((rest, (total - sum(number * price for number, price in lots)) / rest))
    return [
        f"{account} {sign}{format(number, 'f')} {commodity} {_lot_spec(cost._replace(number=price))}"
        for number, price in lots
    ]


# Below any amount a ledger writes: what a total cost's 28-digit rounding leaves (w1/556).
_DUST = Decimal("1e-20")


def _typed_posting(line: str) -> Any | None:
    """A posting's line as the parser reads it before booking, or None."""
    from bea_engine.amounts import parse_exact

    parsed, errors, _ = parse_exact(f'2000-01-01 * "probe"\n  {line.strip()}\n')
    return parsed[0].postings[0] if len(parsed) == 1 and not errors and parsed[0].postings else None


def _trimmed(total: Decimal) -> Decimal:
    """`total` without the zeros units times a 28-digit cost end in: `411.48`, not `411.4800000000000000000000000`."""
    if _exponent(total) >= -10:
        return total
    short = total.normalize()
    return short if _exponent(short) < -2 else short.quantize(Decimal("0.01"))


def _exponent(number: Decimal) -> int:
    """The power of ten of `number`'s last digit."""
    exponent = number.as_tuple().exponent
    return exponent if isinstance(exponent, int) else 0


def _to_cents(number: Decimal) -> Decimal:
    """`number` without the zeros past its cents that multiplying leaves: `45.67`, not `45.67000`."""
    return number.quantize(Decimal(1).scaleb(min(_exponent(number.normalize()), max(_exponent(number), -2))))


def _to_places(number: Decimal, places: int) -> Decimal:
    """`number` rounded to that power of ten, or to as many digits as Beancount counts with where those are fewer.

    A coin's 18 or 24 decimals beside 15000000000 IDR ask for more (w1/783).
    """
    with localcontext() as wide:
        wide.prec = 100
        return number.quantize(Decimal(1).scaleb(max(places, number.adjusted() - 27)))


def _lots_taken(account: str, held: Iterable[Any], units: Decimal, booking: Any) -> list[MovedLot]:
    """The lots a move of `units` out of `account` takes from the positions `held` there, until they are covered.

    They come in the order the account's booking reduces them, oldest first
    where it picks none (STRICT). Of the lots at one cost and date, the one
    with no label comes last: its spec matches the labeled ones too, so it
    names that lot alone only once they are gone (w1/463).
    """
    from beancount.core.data import Booking

    def order(position: Any) -> tuple[Any, ...]:
        cost = position.cost
        day = (cost.date or datetime.date.min).toordinal()
        first = {Booking.LIFO: -day, Booking.HIFO: -cost.number}.get(booking, day)
        return first, day, cost.number, cost.currency, cost.label is None, cost.label or ""

    taken: list[MovedLot] = []
    for position in sorted((lot for lot in held if lot.cost is not None and lot.units.number > 0), key=order):
        if units <= 0:
            break
        count = min(position.units.number, units)
        taken.append(MovedLot(account, count, position.units.currency, position.cost))
        units -= count
    return taken


def _lots_less(held: Iterable[Any], taken: Iterable[MovedLot]) -> list[Any]:
    """The positions `held` without the units `taken` of their lots."""
    gone: dict[Any, Decimal] = {}
    for lot in taken:
        gone[lot.cost] = gone.get(lot.cost, Decimal(0)) + lot.units
    left = [(lot, lot.units.number - gone.get(lot.cost, Decimal(0))) for lot in held]
    return [lot._replace(units=lot.units._replace(number=units)) for lot, units in left if units > 0]


def _lots_booked(lots: Iterable[Any], units: Decimal, booking: Any) -> list[tuple[Decimal, Any]]:
    """The lots, oldest first in `lots`, that Beancount takes `units` from for a `{}`, and how many from each.

    It sorts them by date or by cost alone, so those of one day stay in the order they came in.
    """
    from beancount.core.data import Booking

    picked = sorted(
        lots,
        key=lambda lot: lot.cost.number if booking is Booking.HIFO else lot.cost.date,
        reverse=booking in (Booking.LIFO, Booking.HIFO),
    )
    taken = []
    for lot in picked:
        if units <= 0:
            break
        taken.append((min(lot.units.number, units), lot))
        units -= taken[-1][0]
    return taken


def _lots_named(account: str, held: Iterable[Any], legs: Iterable[tuple[Decimal, str]], booking: Any) -> list[MovedLot]:
    """The lots that postings of these units and cost specs take of the positions `held`, each from what is left.

    `{}` takes them as Beancount books it. A spec with no
    label takes the labeled lots at its cost and date too, but under NONE
    booking, which matches nothing by it (w1/463).
    """
    from beancount.core.data import Booking

    left = {lot.cost: lot for lot in held}
    taken: list[MovedLot] = []
    for units, spec in legs:
        fit = [
            lot
            for cost, lot in left.items()
            if spec == _lot_spec(cost)
            or (cost.label and booking is not Booking.NONE and spec == _lot_spec(cost._replace(label=None)))
        ]
        found = _lots_taken(account, fit, units, booking)
        if spec == "{}":
            own = [lot for lot in left.values() if lot.units.number > 0]
            found = [
                MovedLot(account, number, lot.units.currency, lot.cost)
                for number, lot in _lots_booked(own, units, booking)
            ]
        for lot in found:
            taken.append(lot)
            units_left = left[lot.cost].units
            left[lot.cost] = left[lot.cost]._replace(units=units_left._replace(number=units_left.number - lot.units))
    return taken


def _move_legs(lots: Iterable[MovedLot], into: Iterable[tuple[str, Decimal]]) -> list[Any]:
    """The postings that move `lots` into accounts, each lot's units at its own cost and date on both sides (w1/696).

    `into` is what each account takes, filled lot by lot in the order given;
    a lot whose cost is None is units held with no cost, moved without one.
    A lot that several accounts share leaves in one posting, unless its cost
    per unit is so long that the parts, each rounded to 28 digits, would not
    sum to the whole; then it leaves in one posting for each.
    """
    from beancount.core.amount import Amount
    from beancount.core.data import Posting

    left = [(account, units) for account, units in into if units > 0]
    legs: list[Any] = []
    for lot in lots:
        parts: list[tuple[str, Decimal]] = []
        need = lot.units
        while need > 0 and left:
            account, units = left.pop(0)
            count = min(units, need)
            parts.append((account, count))
            need -= count
            if units > count:
                left.insert(0, (account, units - count))
        if not parts:
            break
        sent = lot.units - need if need else lot.units  # As typed when all of it arrives: `0.2`, not `0.2000`.
        groups = [(sent, parts)]
        if lot.cost is not None and sum((count * lot.cost.number for _, count in parts), -(sent * lot.cost.number)):
            groups = [(count, [(account, count)]) for account, count in parts]
        for out, received in groups:
            for account, number in [(lot.account, -out), *received]:
                legs.append(Posting(account, Amount(number, lot.currency), lot.cost, None, None, None))
    return legs


def _cut_lots(lots: Iterable[MovedLot], units: Decimal) -> tuple[list[MovedLot], list[MovedLot]]:
    """`lots` in two: the first `units` of them, and what is left (w1/703)."""
    first: list[MovedLot] = []
    rest: list[MovedLot] = []
    for lot in lots:
        count = min(lot.units, units)
        units -= count
        if count:
            first.append(replace(lot, units=count))
        if count < lot.units:
            rest.append(replace(lot, units=lot.units - count))
    return first, rest


def _leg_at_cost(leg: Any) -> str:
    """A posting `_move_legs` built, as written: its account, units and lot."""
    cost = "" if leg.cost is None else f" {_lot_spec(leg.cost)}"
    return f"{leg.account} {format(leg.units.number, 'f')} {leg.units.currency}{cost}"


def _transfer_form(legs: Sequence[Any], to: str = "") -> str:
    """The advice to write a transfer as `legs`, which `_move_legs` built, `to` saying which transfer (w1/696)."""
    written = [shlex.quote(_leg_at_cost(leg)) for leg in legs]
    if len({(leg.units.currency, leg.cost) for leg in legs if leg.cost is not None}) > 1:
        named = "each lot in its own postings"
    else:
        named = f"the lot in {'both postings' if len(legs) == 2 else 'each posting'}"
    return f"For a transfer{to}, name {named}: {', '.join(written[:-1])} and {written[-1]}."


def _taken_in_order(account: str, count: int, currency: str, booking: Any, how: str = "moved") -> str:
    """The note that a move's lots are the ones the account's booking takes first, `_lots_taken`'s order."""
    return (
        f"{account} holds {count} {currency} lots, taken here {_first_taken(booking)} first; name the lots that {how} "
        "if they are others."
    )


def _first_taken(booking: Any) -> str:
    """Which lots `_lots_taken` takes first under a booking method."""
    from beancount.core.data import Booking

    return {Booking.LIFO: "newest", Booking.HIFO: "highest cost"}.get(booking, "oldest")


def _names_no_lot(cost: Any) -> bool:
    """Whether a posting's cost as written says nothing about its lot: none at all, or `{}`."""
    return cost is None or not (cost.merge or any(part is not None for part in _cost_terms(cost, None)))


def _spec_matches(posting: Any, cost: Any) -> bool:
    """Whether booking could match a posting's cost, as written, to a lot held at `cost`; one that says nothing does."""
    wanted = _cost_terms(posting.cost, posting.units)
    held = (cost.number, cost.currency, cost.date, cost.label)
    return all(part is None or part == own for part, own in zip(wanted, held, strict=True))


def _sale_prices(units: Sequence[Decimal], total: Decimal, currency: str) -> list[str]:
    """The price of each of a sale's postings, which fetched `total` in all for the `units` they give up (w1/711).

    One price per unit where it divides exactly, to the cents of the total at
    least. Else each posting has a `@@` total in cents, the last with what
    rounding leaves, so that they add up to what was paid.
    """
    count = sum(units, Decimal(0))
    each = _exact_quotient(total, count)
    if each is not None:
        each = each.quantize(Decimal(1).scaleb(min(_exponent(each), _exponent(total))))
        return [f"@ {format(each, 'f')} {currency}"] * len(units)
    shares = [(total * number / count).quantize(total) for number in units[:-1]]
    shares.append(total - sum(shares, Decimal(0)))
    return [f"@@ {format(share, 'f')} {currency}" for share in shares]


def _loaded_price(leg: Any) -> str:
    """The price of a loaded posting as written, a `@@` total where it was divided from one."""
    number, currency = leg.price.number, leg.price.currency
    if _exponent(number) < -12:
        return f"@@ {format(_trimmed(abs(leg.units.number) * number), 'f')} {currency}"
    return f"@ {format(number, 'f')} {currency}"


def _left_over(postings: list[Any]) -> dict[str, Decimal] | None:
    """What postings as written leave unbalanced, by currency; None when one leaves its cost or price to booking."""
    left: dict[str, Decimal] = {}
    for leg in postings:
        weight, currency = leg.units.number, leg.units.currency
        if leg.cost is not None:
            per, currency = _cost_terms(leg.cost, leg.units)[:2]
        elif leg.price is not None:
            per, currency = leg.price.number, leg.price.currency
        else:
            per = Decimal(1)
        if not isinstance(per, Decimal) or not isinstance(currency, str):
            return None
        left[currency] = left.get(currency, Decimal(0)) + weight * per
    return {currency: number for currency, number in left.items() if number}


def _named_lots(lots: Iterable[MovedLot]) -> str:
    """`lots` as a refusal names them: `10 VTI {100.00 USD, 2024-01-10}`."""
    return " and ".join(f"{format(lot.units, 'f')} {lot.currency} {lot.spec}" for lot in lots)


def _reductions(lots: Iterable[MovedLot]) -> list[Any]:
    """The postings that take `lots` out of the accounts that hold them."""
    from beancount.core.amount import Amount
    from beancount.core.data import Posting

    return [Posting(lot.account, Amount(-lot.units, lot.currency), lot.cost, None, None, None) for lot in lots]


def _redated(leg: Any, days: list[datetime.date]) -> list[str]:
    """The note that new units are given their lots' `days` and not the date typed, if one was."""
    if leg.cost.date is None or days == [leg.cost.date]:
        return []
    return [
        f"The new units are dated {' and '.join(map(str, days))}, when the old ones were acquired, not "
        f"{'all ' if leg.cost.date in days else ''}{leg.cost.date}, so a later sale counts its holding "
        "period from then; to start a new one on purpose, write that date."
    ]


def _exact_quotient(dividend: Decimal, divisor: Decimal) -> Decimal | None:
    """`dividend / divisor` when it terminates, else None.

    Multiplying back cannot tell: `1561 / 12` rounds to 28 digits, and that
    times 12 rounds back to 1561 (w1/441).
    """
    with localcontext() as context:
        context.clear_flags()
        quotient = dividend / divisor
        return None if context.flags[Inexact] else quotient


def _cost_terms(cost: Any, units: Any, date: datetime.date | None = None) -> tuple[Any, ...]:
    """A cost's per-unit number, currency, date and label, each None where it leaves that part open.

    A total is spread over the units as booking does, and a lot without a
    date takes `date`, its transaction's, as booking dates a new lot.
    """
    number = getattr(cost, "number", getattr(cost, "number_per", None))
    total = getattr(cost, "number_total", None)
    count = getattr(units, "number", None)
    if isinstance(total, Decimal) and isinstance(count, Decimal) and count:
        number = ((number if isinstance(number, Decimal) else Decimal(0)) * abs(count) + total) / abs(count)
    terms = (number, getattr(cost, "currency", None), getattr(cost, "date", None) or date, getattr(cost, "label", None))
    return tuple(term if isinstance(term, Decimal | str | datetime.date) and term != "" else None for term in terms)


def _lot_matches(wanted: tuple[Any, ...], held: tuple[Any, ...]) -> bool:
    """Whether a lot can be the one a sale's cost names: every part both name agrees."""
    return all(part is None or other is None or part == other for part, other in zip(wanted, held, strict=True))


def _open_cost(posting: Any) -> bool:
    """Whether a posting as written gives units up at a cost with no number: `{}`, or a date, label or currency."""
    from beancount.core.number import MISSING
    from beancount.core.position import CostSpec

    cost = posting.cost
    return (
        isinstance(cost, CostSpec)
        and getattr(cost, "number_per", None) is MISSING
        and getattr(cost, "number_total", None) in (None, MISSING)
        and isinstance(number := getattr(posting.units, "number", None), Decimal)
        and number < 0
    )


def _gives_at_filled_cost(posting: Any) -> bool:
    """Whether a booked posting gives units up at a cost that booking took from the others: it matched no lot held."""
    from beancount.core.position import Cost

    return (
        isinstance(posting.cost, Cost)
        and posting.units.number < 0
        and bool((posting.meta or {}).get("__automatic__"))
        and "lineno" in posting.meta
    )


def _empty_cost(posting: Any) -> bool:
    """Whether a posting as written gives units up at `{}`: its cost has no number, currency, date or label."""
    from beancount.core.number import MISSING

    cost = posting.cost
    return _open_cost(posting) and cost.currency is MISSING and cost.date is None and cost.label is None


def _positive_lots(inventory: Iterable[Any]) -> list[Any]:
    """The lots at cost an inventory holds more than none of, oldest first."""
    lots = [lot for lot in inventory if lot.cost is not None and lot.units.number > 0]
    return sorted(lots, key=lambda lot: lot.cost.date or datetime.date.min)
