"""Why a purchase copied from a statement is a cent off, and the figures that balance it."""

from __future__ import annotations

import json
import re
import shlex
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from decimal import ROUND_UP, Decimal, localcontext
from typing import Any

from bea_engine.ledger.lot_specs import _DUST, _exact_quotient, _exponent, _lot_spec, _total_cost_legs, _typed_posting


def cent(currency: str) -> Decimal:
    """What the last digit of a statement's figure is worth: 0.01 USD, 1 JPY, 0.001 KWD, 0.00000001 BTC."""
    from bea_engine.ledger.held_units import LedgerHoldings

    return Decimal(1).scaleb(-LedgerHoldings._places(currency))


def same_to_the_cent(
    ours: Decimal, theirs: Decimal, currency: str, lots: int = 1, *, printed: Decimal = Decimal(0)
) -> bool:
    """Whether two figures for what the units of `lots` lots come to are one figure, each rounded in its own way.

    A statement rounds what each lot costs to its last digit, and Beancount
    divides the cost of a lot by its units, to 28 digits. So the two are at
    most a cent apart for each lot (w1/803, w1/811), whatever the units are: a
    cent for each unit would pass a difference of 100 USD in 10,000 shares.
    `printed` is what a cost or price printed for each unit may be off besides
    (`half_digit`).
    """
    allowed = lots * cent(currency)
    # 711.67 / 7 * 7 is not 711.67 to the last of its 28 digits.
    return abs(ours - theirs) <= allowed + printed + allowed.scaleb(-6)


def half_digit(number: Decimal, currency: str) -> Decimal:
    """How far a cost or price for one unit may be off when it is rounded to the digits it has: 0.00005 for 0.9194.

    One typed without cents, `{120 USD}`, is no rounder than a cent.
    """
    return min(Decimal(1).scaleb(_exponent(number)), max(cent(currency), Decimal("0.01"))) / 2


def _total_cost_dust(entry: Any, residual: Any, written: Callable[[Any], str | None]) -> list[str]:
    """Why a transaction off only by a total cost's rounding does not balance, and the lots that do (w1/556).

    Beancount turns `30 VTI {{1000.00 USD}}` into a cost per unit at 28
    significant digits and weighs the posting by the units times that, which
    misses a total that does not divide evenly by 1e-25. Only a posting whose
    units are in the cost currency sets a tolerance, and a split has none,
    so stock bean-check refuses the entry for that dust. The explanation is
    given only for an imbalance in one currency below 1e-20, or as small a part
    of what the postings cost (1500000000 IDR has ten digits before the point,
    w1/783), that the postings' written totals cancel exactly; any other keeps
    upstream's words alone. `written` reads a posting's line as written, where
    its total stands.
    """
    from beancount.core import convert
    from beancount.core.position import Cost

    if len(residual.currencies()) != 1:
        return []
    currency = next(iter(residual.currencies()))
    off = residual.get_currency_units(currency).number
    weights = {id(posting): convert.get_weight(posting) for posting in entry.postings}  # type: ignore[no-untyped-call]
    most = max((abs(weight.number) for weight in weights.values() if weight.currency == currency), default=Decimal(0))
    if not off or abs(off) >= max(_DUST, most * Decimal("1e-25")):
        return []
    dusty: dict[int, tuple[Any, Any, Decimal]] = {}
    for posting in entry.postings:
        units = getattr(posting.units, "number", None)
        if not (isinstance(posting.cost, Cost) and posting.cost.currency == currency and isinstance(units, Decimal)):
            continue
        line = written(posting)
        # bea writes a typed `{{1000.00 USD}}` as `{0 # 1000.00 USD}`.
        if not units or line is None or not ("{{" in line or "#" in line):
            continue
        spec = getattr(_typed_posting(line), "cost", None)
        total, per = getattr(spec, "number_total", None), getattr(spec, "number_per", None)
        # Either form parses with a per-unit 0 beside its total.
        if isinstance(total, Decimal) and not (isinstance(per, Decimal) and per):
            if _exact_quotient(total, abs(units)) is None:
                dusty[id(posting)] = (posting, spec, total if units > 0 else -total)
    if not dusty:
        return []
    with localcontext() as wide:
        wide.prec = 100
        exact = sum(
            (
                dusty[key][2] if key in dusty else weight.number
                for key, weight in weights.items()
                if weight.currency == currency and isinstance(weight.number, Decimal)
            ),
            Decimal(0),
        )
        missed = {key: abs(weights[key].number - signed) for key, (_, _, signed) in dusty.items()}
    if exact:
        return []
    hints = []
    for key, (posting, spec, signed) in dusty.items():
        units, commodity, total = posting.units.number, posting.units.currency, abs(signed)
        cost = Cost(posting.cost.number, currency, spec.date, spec.label)
        typed = f"{posting.account} {format(units, 'f')} {commodity} {_lot_spec(cost, total)}"
        legs = _total_cost_legs(posting.account, units, commodity, cost, total)
        hints.append(
            f"The posting {shlex.quote(typed)} costs {format(total, 'f')} {currency} for {format(abs(units), 'f')} "
            f"{commodity}, and {format(total, 'f')} / {format(abs(units), 'f')} does not end, so Beancount's cost "
            f"per unit, kept to 28 digits ({format(posting.cost.number, 'f')} {currency}), misses the total by "
            f"{format(missed[key], 'f')} {currency}. Write it as {'two' if len(legs) == 2 else 'three'} lots "
            f"whose costs sum to the total: {', '.join(map(shlex.quote, legs))}."
        )
    return hints


# The most that a statement's rounding is held to come to, in the last digit its money is kept to: 0.50 USD, 50 JPY.
# Beancount allows at most the same 0.5 for rounded units under `infer_tolerance_from_cost`, and the smallest fees of
# a broker start near it: what is off by more may be a fee left out (w1/764).
_MOST_ROUNDING = 50
# In a posting closed up: the cost for each unit, and a price that ends it.
_UNIT_COST = re.compile(r'\{(?:"(?:[^"\\]|\\.)*"|[^"{}])*\}')
_UNIT_PRICE = re.compile(r"@.*")


@dataclass(frozen=True)
class _Rated:
    """Units at a cost or a price for each, as a statement prints both, and how far rounding may put them off."""

    posting: Any  # as booked
    typed: Any  # as the parser reads `text`
    text: str
    rate: Decimal
    extra: Decimal  # what `{45.65 # 9.95 USD}` adds to the units' cost
    currency: str
    units_off: Decimal  # in money; zero where the units are exact
    rate_off: Decimal

    @property
    def off(self) -> Decimal:
        return max(self.units_off, self.rate_off)

    @property
    def weight(self) -> Decimal:
        units: Decimal = self.typed.units.number
        return units * self.rate + self.extra

    @property
    def count(self) -> str:
        return f"{format(abs(self.typed.units.number), 'f')} {self.typed.units.currency}"

    @property
    def said(self) -> str:
        """`2.190 VFIFX at 45.6567 USD`."""
        plus = f" plus {format(self.extra, 'f')} {self.currency}" if self.extra else ""
        return f"{self.count} at {format(self.rate, 'f')} {self.currency}{plus}"

    def at_total(self, total: str) -> str:
        """The posting with `total` in place of the cost or price for each unit."""
        if self.typed.cost is None:
            return _UNIT_PRICE.sub(f"@@ {total} {self.currency}", self.text)
        spec = _lot_spec(self.typed.cost._replace(currency=self.currency), total)
        return _UNIT_COST.sub(lambda _: spec, self.text, count=1)

    def form(self, total: str, *, row: bool) -> str:
        """The same as an answer gives it: for the `row` of a batch as JSON, whose `amount` reads no total cost."""
        units, cost, price = self.typed.units, self.typed.cost, self.typed.price
        if not row or cost is None:
            return shlex.quote(self.at_total(total))
        made: dict[str, Any] = {"flag": self.typed.flag} if self.typed.flag else {}
        made |= {"account": self.typed.account}
        made |= {"units": {"number": format(units.number, "f"), "currency": units.currency}}
        made |= {"cost": {"number_total": total, "currency": self.currency}}
        made["cost"] |= {"date": cost.date.isoformat()} if cost.date else {}
        made["cost"] |= {"label": cost.label} if cost.label else {}
        made |= {"price": {"number": format(price.number, "f"), "currency": price.currency}} if price else {}
        return json.dumps(made, ensure_ascii=False)


def _rated(posting: Any, text: str, currency: str, cent: Decimal, *, exact: bool) -> _Rated | None:
    """A posting at a typed rate, or None where its text gives none.

    Units printed so finely that their last digit is worth at most half a cent
    are not what is off by cents, and an amount of money changed at a rate is
    `exact`: there the rate is the rounded figure. Whole units of anything
    else were counted, so a miss beside them is a mistake or a fee.
    """
    typed = _typed_posting(text)
    units = getattr(getattr(typed, "units", None), "number", None)
    if typed is None or not isinstance(units, Decimal):
        return None
    if typed.cost is None:
        rate, extra = getattr(typed.price, "number", None), Decimal(0)
    else:
        rate, extra = typed.cost.number_per, typed.cost.number_total or Decimal(0)
    if not isinstance(rate, Decimal) or not isinstance(extra, Decimal):
        return None
    step = rate.scaleb(_exponent(units)) if _exponent(units) < 0 and not exact else Decimal(0)
    turn = abs(units).scaleb(_exponent(rate)) if exact or 0 < step <= cent / 2 else Decimal(0)
    return _Rated(posting, typed, text, rate, extra, currency, units_off=step / 2, rate_off=turn / 2)


def _rounded_purchases(
    entry: Any,
    currency: str,
    written: Callable[[Any], str | None],
    money: Callable[[str], bool],
    covers: Callable[[Any], bool],
) -> tuple[list[_Rated], Decimal]:
    """The postings of an unbalanced entry whose rounding accounts for what is off, and the money paid for them.

    None of them where the miss is more than the rounding of those figures, where it is not money that the other
    postings leave for them, or where the entry moves a lot. A sale weighs at the cost of its lot, which its own
    statement does not change, so it is never one of them, nor is a posting that buys back a short.
    """
    from beancount.core import convert

    from bea_engine.amounts import split_total_cost, split_total_price
    from bea_engine.csv_mapper import _ZERO_DECIMAL_CURRENCIES
    from bea_engine.ledger.own_units import closed_up

    nothing: tuple[list[_Rated], Decimal] = [], Decimal(0)
    rated: list[tuple[Any, str]] = []
    stated: list[Decimal] = []
    paid = Decimal(0)
    for posting in entry.postings:
        weight = convert.get_weight(posting)  # type: ignore[no-untyped-call]
        if weight.currency != currency:
            continue
        units, number = posting.units, weight.number
        text = closed_up(written(posting))
        if posting.cost is None and posting.price is None:
            stated.append(number)
        elif posting.cost is None:
            if (total := split_total_price(text)) is not None:
                number = total[0].copy_sign(number)
                stated.append(number)
            elif units.number > 0 or money(units.currency):
                rated.append((posting, text))
                continue
        elif units.number < 0 and posting.price is None:
            return nothing  # The entry moves, splits or exchanges a lot.
        elif units.number > 0 and ((costed := split_total_cost(text)) is None or costed[0]) and not covers(posting):
            rated.append((posting, text))
            continue
        paid -= number
    if not stated:
        return nothing
    whole = currency in _ZERO_DECIMAL_CURRENCIES
    finest = Decimal(1).scaleb(min(0 if whole else -2, *map(_exponent, stated)))
    cent = Decimal(1) if whole else finest
    bought: list[_Rated] = []
    for posting, text in rated:
        one = _rated(posting, text, currency, cent, exact=money(posting.units.currency))
        if one is None:
            return nothing
        if one.off:
            bought.append(one)
        else:
            paid -= one.weight
    due = paid.quantize(finest)
    missed = abs(sum((one.weight for one in bought), -due))
    off = sum((one.off for one in bought), Decimal(0))
    explained = _DUST < missed <= off <= _MOST_ROUNDING * cent and abs(paid - due) < _DUST
    return (bought, due) if explained and all(one.weight * due > 0 for one in bought) else nothing


def _rounded_figures(
    entry: Any,
    residual: Any,
    written: Callable[[Any], str | None],
    options: dict[str, Any],
    *,
    money: Callable[[str], bool],
    covers: Callable[[Any], bool],
    by_date: Callable[[Any], bool],
    row: bool = False,
) -> list[str]:
    """Why a purchase typed as its statement prints it does not balance, and the form at what was paid (w1/764).

    A statement prints units, a price and the money that was paid. The money
    is exact and the units are rounded, so 2.190 units at 45.6567 USD miss
    100.00 USD by 0.0118. That is said only of a miss of at most half the last
    digit of the units at their price, which any wrong digit in the units
    exceeds, or, where the price is the rounded figure (`_rated`), half the
    last digit of the price times the units. With several such postings only
    the statement has the total of each.

    `money` says whether a commodity is money, `covers` whether a posting buys
    back a short, and `by_date` whether a sale can name its lot by the date.
    """
    from beancount.core import interpolate
    from beancount.core.position import Cost
    from beancount.parser import booking_full

    from bea_engine.ledger.rounded_legs import _and

    if len(residual.currencies()) != 1:
        return []
    currency = next(iter(residual.currencies()))
    with localcontext() as wide:
        wide.prec = 100
        bought, due = _rounded_purchases(entry, currency, written, money, covers)
        if not bought:
            return []
        weight = sum((one.weight for one in bought), Decimal(0))
        weight = weight.quantize(min(due, weight.normalize(), key=_exponent))
        lead = (
            f"{_and([one.said for one in bought])} come to {format(abs(weight), 'f')} {currency}, "
            f"and the other postings to {format(abs(due), 'f')} {currency}. That fits the rounding of"
        )
        if len(bought) > 1:
            off = sum((one.off for one in bought), Decimal(0))
            off = off.quantize(Decimal(1).scaleb(off.adjusted() - 1), rounding=ROUND_UP)
            return [
                f"{lead} those figures, at most {format(off, 'f')} {currency}. Write each at the total that the "
                f"statement prints for it: {', '.join(one.form('TOTAL', row=row) for one in bought)}."
            ]
        one = bought[0]
        units = abs(one.typed.units.number)
        for_units = abs(due - one.extra)
        by_units = abs(weight - due) <= one.units_off
        figure, exactly = (units, for_units / one.rate) if by_units else (one.rate, for_units / units)
        # Two digits past where the two part.
        exactly = exactly.quantize(Decimal(1).scaleb((exactly - figure).adjusted() - 1)).normalize()
    total, spent = format(abs(due), "f"), f"{format(for_units, 'f')} {currency}"
    why = (
        f"units: {spent} buys {format(exactly, 'f')} {one.typed.units.currency} at that price"
        if by_units
        else f"price: {spent} for {one.count} is {format(exactly, 'f')} {currency} each"
    )
    typed = _typed_posting(one.at_total(total))
    if typed is None:
        return []

    def balances(changed: Mapping[int, Any]) -> bool:
        postings = [changed.get(id(leg), leg) for leg in entry.postings]
        tolerances = interpolate.infer_tolerances(postings, options)  # type: ignore[no-untyped-call]
        return bool(interpolate.compute_residual(postings).is_small(tolerances))  # type: ignore[no-untyped-call]

    if typed.cost is None:
        changed = {id(one.posting): one.posting._replace(price=typed.price)}
        what = "the total in place of the price"
    else:
        each = booking_full.compute_cost_number(typed.cost, typed.units)  # type: ignore[no-untyped-call]
        cost = Cost(each, currency, one.posting.cost.date, one.posting.cost.label)
        changed = {id(one.posting): one.posting._replace(cost=cost)}
        what = "the lot at its total cost"
    forms = one.form(total, row=row)
    if not balances(changed):
        # The total over the units does not end, and whole amounts of money set no tolerance for its last digit.
        plain = [leg for leg in entry.postings if leg.cost is None and leg.price is None]
        cash = next((leg for leg in plain if leg.units.currency == currency), None)
        if cash is None:
            return []
        number = cash.units.number.quantize(min(due, Decimal("0.1"), key=_exponent))
        changed[id(cash)] = cash._replace(units=cash.units._replace(number=number))
        if not balances(changed):
            return []
        what += " and the money with decimals, which Beancount takes its tolerance from"
        flag = f"{cash.flag} " if cash.flag else ""
        forms += f", {shlex.quote(f'{flag}{cash.account} {number:f} {currency}')}"
    fee = "" if one.extra else " and any fee has its own posting,"
    hint = (
        f"{lead} the {why}, which a statement prints as {format(figure, 'f')}. If the statement shows {one.count} "
        f"for {total} {currency},{fee} write {what}: {forms}."
    )
    if typed.cost is not None and by_date(one.posting):
        day, rate = one.posting.cost.date, format(one.rate, "f")
        hint += f" A later sale takes that lot by its date, {{{day}}}, not by {rate} {currency}."
    return [hint]
