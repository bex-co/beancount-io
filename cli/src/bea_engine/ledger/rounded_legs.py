"""What to say about an amount Beancount filled in and rounded coarser than the entry is written (w1/657).

Beancount rounds an omitted amount to the coarsest non-whole amount in its
currency, and tolerates half that in its balance check: `12.34 USD` and
`2.5 USD` take 14.8 from the account left open, not 14.84, and `bea check`
passes. The mistake shows only when a statement is asserted.
"""

from __future__ import annotations

from collections.abc import Mapping
from decimal import Decimal, localcontext
from typing import Any

#: A cost or price says how finely its currency is kept only to the cent: a fund's
#: `{31.2345 USD}` or a `1.0937 USD` rate is meant to be rounded to one.
_RATE_PLACES = 2

_PLACE_WORDS = {1: "one decimal place", 2: "two decimal places"}


def rounded_leg_notes(entry: Any, options: Mapping[str, Any]) -> list[str]:
    """One note for each leg of a booked transaction whose filled-in amount lost a decimal place that counts.

    The leg is compared with what the others leave, at the finest place the
    entry writes in that currency: its amounts, and to the cent the costs and
    prices its legs are weighed at. Rounding at or below that place is what
    the entry asks for, and so is the ledger's own `inferred_tolerance_default`.
    A leg with a cost or a price is not judged: its units are a quotient.
    """
    from beancount.core import interpolate

    tolerances = (entry.meta or {}).get(interpolate.AUTOMATIC_TOLERANCES)
    if not tolerances:
        return []
    configured = options.get("inferred_tolerance_default") or {}
    notes = []
    for leg in entry.postings:
        meta = leg.meta or {}
        if (
            not meta.get(interpolate.AUTOMATIC_META)
            or meta.get(interpolate.AUTOMATIC_RESIDUAL)
            or leg.cost is not None
            or leg.price is not None
        ):
            continue
        currency = leg.units.currency
        tolerance = tolerances.get(currency)
        if not tolerance or configured.get(currency, configured.get("*", 0)) >= tolerance:
            continue
        others = [posting for posting in entry.postings if posting is not leg]
        residual = interpolate.compute_residual(others)  # type: ignore[no-untyped-call]
        exact = -residual.get_currency_units(currency).number
        with localcontext(prec=100):
            # Anything else in the leg is not this rounding: a plugin changed
            # the postings, or `use_precise_interpolation` took a finer one.
            if leg.units.number != interpolate.quantize_with_tolerance(  # type: ignore[no-untyped-call]
                tolerances, currency, exact
            ):
                continue
            note = _note(leg, exact, others)
        if note is not None:
            notes.append(note)
    return notes


def _note(leg: Any, exact: Decimal, others: list[Any]) -> str | None:
    """The note for `leg`, booked where the others leave `exact`; None when it lost nothing that counts."""
    currency = leg.units.currency
    written = list(
        dict.fromkeys(
            format(posting.units.number, "f")
            for posting in others
            if posting.units.currency == currency and not _filled(posting)
        )
    )
    places = max([*map(_places, written), *(_rate_places(posting, currency) for posting in others)], default=0)
    step = Decimal(1).scaleb(-places)
    # Rounded first, so the 28-digit residue of a `{{total}}` divided by its units is not a difference.
    wanted = exact.quantize(step)
    if abs(leg.units.number - wanted) < step:
        return None

    exactly = exact.quantize(Decimal("1e-10"))
    if abs(exact - exactly) < Decimal("1e-18"):
        amount = format(exactly.normalize(), "f")
        amount = amount if _places(amount) >= places else format(wanted, "f")
    else:
        amount = f"about {format(wanted, 'f')}"
    # A whole amount sets no tolerance, so only the others can be too coarse.
    coarse = [number for number in written if 0 < _places(number) < places]
    booked = format(leg.units.number, "f")
    if coarse:
        coarsest = min(map(_places, coarse))
        blamed = [f"{number} {currency}" for number in coarse if _places(number) == coarsest]
        verb = "is" if len(blamed) == 1 else "are"
        reason = f"because {_and(blamed)} {verb} written to {_PLACE_WORDS.get(coarsest, f'{coarsest} decimal places')}"
        fix = f"Write {_and([f'{Decimal(number).quantize(step):f} {currency}' for number in coarse])}, or give"
    else:
        reason = "because of the ledger's tolerance options"
        fix = "Give"
    return (
        f"Beancount rounded the omitted {leg.account} amount to {booked} {currency} {reason}; "
        f"the exact amount is {amount} {currency}. {fix} {leg.account} its amount."
    )


def _filled(posting: Any) -> bool:
    return bool((posting.meta or {}).get("__automatic__"))


def _places(number: str) -> int:
    return len(number.partition(".")[2])


def _rate_places(posting: Any, currency: str) -> int:
    """How finely the cost or price `posting` is weighed at is written in `currency`, to the cent at most."""
    rate = posting.cost or posting.price
    if rate is None or rate.currency != currency or _filled(posting):
        return 0
    return min(_places(format(rate.number.normalize(), "f")), _RATE_PLACES)


def _and(items: list[str]) -> str:
    return items[0] if len(items) == 1 else f"{', '.join(items[:-1])} and {items[-1]}"
