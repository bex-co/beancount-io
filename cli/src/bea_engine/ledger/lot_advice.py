"""What a transaction is told that misses the lot it means: the sale, the purchase or the transfer to write instead.

Read by the refusals of what a write adds and by the hints on the errors Beancount reports, off the same `Proposal`.
"""

from __future__ import annotations

import os
import re
import shlex
from collections.abc import Mapping, Sequence
from dataclasses import replace
from decimal import Decimal
from functools import cache, partial
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Literal

from bea_engine.ledger import own_units, unheld_lots
from bea_engine.ledger.entry_places import _described_change, _location, _meta_location, _posts_to
from bea_engine.ledger.error_hints import _average_booking_suffix
from bea_engine.ledger.lot_specs import (
    _empty_cost,
    _exact_quotient,
    _gives_at_filled_cost,
    _lots_taken,
    _move_legs,
    _open_cost,
    _transfer_form,
)
from bea_engine.ledger.proposal import Proposal
from bea_engine.ledger.refusals import RowText
from bea_engine.ledger.rounding import _rounded_figures
from bea_engine.ledger.sale_forms import (
    _SALE_OF_HELD,
    _expense_hint,
    _foreign_price_advice,
    _Holding,
    _priced_purchase_hint,
    _purchase_hint,
    _sale_hint,
    _sale_proceeds,
    _SaleTerms,
)
from bea_engine.ledger.text import bea_command
from bea_engine.ledger.uncosted_legs import (
    _AMBIGUOUS_EMPTY_COST,
    _FILLED_EXPENSE,
    _FILLED_PURCHASE,
    _FILLED_SALE,
    _NO_POSITION,
    _NOT_ENOUGH_LOTS,
    _UNCOSTED_MOVE,
    _UNCOSTED_PAYMENT,
    _UNCOSTED_RECEIPT,
    _UNMATCHED_EMPTY_COST,
    _carried_cost,
    _CarriedCost,
    _empty_cost_matches,
    _filled_with,
    _uncosted_legs,
    _UncostedMove,
    _with_costs,
    _with_open_purchase,
)
from bea_engine.query import same_file, unmatched_posting


def expensed(proposal: Proposal, entry: Any, sales: Sequence[Any]) -> str | None:
    """What units held at cost that an expense takes are told, or None (w1/732).

    `sales` go with the entry's other postings that give up units held at cost with no lot named.
    """
    from beancount.core.data import Booking

    root = proposal.options.get("name_expenses", "Expenses")
    if own_units_of(proposal, entry) is not None:
        return None  # Shares withheld for tax are no goods written off (w1/762).
    if all(leg.account.split(":", 1)[0] != root for leg in entry.postings):
        return None
    given: list[Any] = []
    holdings: list[_Holding] = []
    for leg in entry.postings:
        sold = any(leg is sale for sale in sales)
        if sold or (
            isinstance(number := getattr(leg.units, "number", None), Decimal)
            and number < 0
            and leg.price is None
            and (_empty_cost(leg) if leg.cost else not (leg.meta or {}).get("__automatic__"))
        ):
            held = proposal.all_held(entry, leg)
            if sold or held.lots:
                given.append(leg)
                holdings.append(held)
    hint = _expense_hint(
        entry,
        given,
        holdings,
        listed=lambda account: proposal.listed_currencies.get(account, ()),
        options=proposal.options,
    )
    if hint and any(held.lots and held.booking is Booking.AVERAGE for held in holdings):
        unbooked = _average_booking_suffix(SimpleNamespace(entry=entry), proposal.options, proposal.lifecycles)
        hint = f"{unbooked.removeprefix('. ')} {hint}"
    return hint


def expensed_once(proposal: Proposal, entry: Any, sales: Sequence[Any]) -> str | None:
    """The same, said in full once for all the errors of one transaction."""
    hint = expensed(proposal, entry, sales)
    if hint is None:
        return None
    if (_meta_location(entry), hint) in proposal.told:
        return "The advice above covers them too."
    proposal.told.add((_meta_location(entry), hint))
    return hint


def rounded_purchase(proposal: Proposal, entry: Any, residual: Any, metadata: Mapping[str, Any]) -> list[str]:
    """What a purchase of the write's own that a statement's rounding leaves unbalanced is told (w1/764)."""
    from beancount.core.data import Booking

    if not proposal.appended(metadata):
        return []

    def by_date(posting: Any) -> bool:
        dates = proposal.cost_flow(entry, posting)[1]
        booking = proposal.booking(posting.account)
        return dates[posting.cost.date] == 1 and booking not in (Booking.NONE, Booking.AVERAGE)

    text = proposal.row_at(metadata["lineno"]) if proposal.row_at is not None else None
    return _rounded_figures(
        entry,
        residual,
        proposal.written_line,
        proposal.options,
        money=proposal.holdings.money,
        covers=lambda posting: proposal.cost_flow(entry, posting)[0].get(_meta_location(entry), 0) < 0,
        by_date=by_date,
        row=isinstance(text, RowText) and text.form == "rows",
    )


def own_units_of(proposal: Proposal, entry: Any, how: Literal["postings"] | None = None) -> own_units.OwnUnits | None:
    from beancount.core.position import Cost

    lineno = entry.meta["lineno"]
    if how is None and lineno in proposal.own_advice:
        return proposal.own_advice[lineno]
    if proposal.own(entry):
        typed = proposal.typed_entry(entry)
    else:
        typed = proposal.written_at(entry.meta) if how is not None else None
    if typed is None:
        return None
    typed = _with_costs(typed, entry)
    if proposal.appended_costs and proposal.own(entry):
        typed = _with_open_purchase(typed, proposal.options)
    row = proposal.row_at(lineno) if proposal.row_at is not None else None
    # One of the ledger's that took the cost of `{}` from its other postings, until the write gave its account an
    # older lot, is read on what the account held without it.
    crowded = not proposal.own(entry) and any(
        proposal.holding(typed, *key) != proposal.holding(typed, *key, settled=True)
        for key in {(leg.account, leg.units.currency) for leg in typed.postings if _open_cost(leg)}
    )
    advice = own_units.own_units(
        typed,
        own_units.Books(
            entries=proposal.entries,
            options=proposal.options,
            holding=cache(partial(proposal.holding, typed, settled=crowded)),
            loose=partial(proposal.loose_held, typed),
            booking=proposal.booking,
            line=proposal.written_line,
            price=proposal.written_price,
            costs={leg.meta["lineno"]: leg.cost for leg in entry.postings if isinstance(leg.cost, Cost)},
            elsewhere=partial(proposal.held_anywhere, typed),
        ),
        own_units.Surface(
            how or ("text" if proposal.raw_text else row.form if isinstance(row, RowText) else "commands"),
            bea_command(proposal.ledger),
            (
                *(
                    ()
                    if same_file(proposal.file, proposal.ledger)
                    else ("--into", os.path.relpath(proposal.file, proposal.ledger.parent))
                ),
                *(("--allow-errors",) if proposal.allow_errors else ()),
            ),
        ),
    )
    if how is None:
        proposal.own_advice[lineno] = advice
    return advice


def held_by(proposal: Proposal, entry: Any, posting: Any) -> str:
    """Where the lot is that a posting should have named."""
    into = posting.account
    return f"that this transaction brings into {into}" if proposal.brought(entry, posting) else f"that {into} holds"


def sold_for(proposal: Proposal, entry: Any, posting: Any = None) -> str:
    """What a sale form is for: beside the two transactions, only for lots held before (w1/762)."""
    how: Literal["postings"] | None = None if proposal.own(entry) else "postings"
    own = own_units_of(proposal, entry, how) if posting is None else own_at(proposal, entry, posting, how)
    return own.older if own is not None else _SALE_OF_HELD


def own_at(
    proposal: Proposal, entry: Any, posting: Any, how: Literal["postings"] | None = None
) -> own_units.OwnUnits | None:
    """What an entry is told of the units one of its postings gives up, where they are or may be its own."""
    own = own_units_of(proposal, entry, how)
    return own if own is not None and (posting.meta or {}).get("lineno") in own.lines else None


def own_first(proposal: Proposal, entry: Any, posting: Any, hint: str) -> tuple[str, tuple[str, ...]]:
    """A refused leg's hint, after the two transactions where the units it gives up are or may be the entry's
    own."""
    if (own := own_at(proposal, entry, posting)) is None:
        return hint, ()
    advice = [*own_once(proposal, entry, own), *(() if own.certain else (hint,))]
    return advice[0], tuple(advice[1:])


def own_once(proposal: Proposal, entry: Any, own: own_units.OwnUnits | None) -> Sequence[str]:
    """The two transactions, once for all the postings and errors of one that they stand for."""
    if own is None:
        return ()
    if (place := _meta_location(entry)) in proposal.own_told:
        return ("The two transactions above cover it too.",)
    proposal.own_told.add(place)
    return own.advice


def uncosted_sale(proposal: Proposal, entry: Any, posting: Any) -> tuple[str, str]:
    """A leg selling units held at cost for a price alone, as written, and the sale form that reduces the lot at
    that price instead (w1/437)."""
    sign, number, currency = proposal.written_price(posting)
    price = f"{sign} {format(number, 'f')} {currency}"
    leg = f"{posting.account} {format(posting.units.number, 'f')} {posting.units.currency} {price}"
    income = proposal.options.get("name_income", "Income")
    lots = partial(proposal.sale_lots, entry)
    return leg, _sale_hint(
        entry, [posting], lots, income=income, prices=[price], what=sold_for(proposal, entry, posting)
    )


def uncosted_purchase(proposal: Proposal, posting: Any) -> tuple[str, str]:
    """A leg buying units held at cost for a price alone, as written, and the purchase form with that price as
    the cost instead (w1/440)."""
    sign, number, currency = proposal.written_price(posting)
    bought = f"{posting.account} {format(posting.units.number, 'f')} {posting.units.currency}"
    leg = f"{bought} {sign} {format(number, 'f')} {currency}"
    return leg, _priced_purchase_hint(bought, posting.units.number, sign == "@@", number, currency)


def corporate_action(proposal: Proposal, entry: Any) -> _CarriedCost | None:
    """The corporate action a transaction the write adds may be as well as a sale, by what its accounts hold
    before it (w1/705)."""
    from beancount.core.data import Transaction

    if not (proposal.appended_costs or proposal.appended_moves) or not proposal.own(entry):
        return None
    written = proposal.as_written(str(entry.meta["filename"])).get(entry.meta["lineno"])
    if written is None:
        return None
    held_at_cost = proposal.held_at_cost(entry)  # builds bookings
    operating = proposal.options.get("operating_currency") or ()

    def money(currency: str) -> bool:
        # A currency, or a commodity the ledger holds with no cost: what a sale brings in, not a new share.
        from bea_engine.csv_mapper import _iso_currencies

        if currency in operating or (currency in _iso_currencies() and currency not in held_at_cost):
            return True
        return any(
            currency == getattr(amount, "currency", None)
            for prior in proposal.entries
            if isinstance(prior, Transaction) and not proposal.own(prior)
            for leg in prior.postings
            for amount in (leg.cost, leg.price, None if leg.cost else leg.units)
        )

    return _carried_cost(
        written,
        partial(proposal.holding, written),
        lambda account, currency: any(lot.units.number < 0 for lot in proposal.holding(written, account, currency)),
        proposal.booking,
        income=proposal.options.get("name_income", "Income"),
        expenses=proposal.options.get("name_expenses", "Expenses"),
        money=money,
    )


def filled_leg(proposal: Proposal, entry: Any, posting: Any) -> tuple[str, str, str]:
    """A leg with neither a cost nor a price whose units Beancount filled into a leg written without an amount,
    as written, what that did, and the sale form worked from the cash or the purchase form (w1/457)."""
    from beancount.core.interpolate import compute_residual

    filled = _filled_with(entry, posting)
    units = posting.units
    leg = f"{posting.account} {format(units.number, 'f')} {units.currency}"
    # Booking quantizes what it fills (`3.000 VTI`); the leg's own number says it as written.
    took = -units.number if filled.units.number == -units.number else filled.units.number
    expense = None if units.number > 0 else expensed(proposal, entry, [posting])
    tail = (_FILLED_EXPENSE if expense else _FILLED_SALE if units.number < 0 else _FILLED_PURCHASE).format(
        currency=units.currency,
        account=posting.account,
        held=held_by(proposal, entry, posting),
        filled=filled.account,
        units=f"{format(took, 'f')} {units.currency}",
    )
    income = proposal.options.get("name_income", "Income")
    currency = next(iter(proposal.options.get("operating_currency") or ()), None)
    if units.number > 0:
        stated = [other for other in entry.postings if not (other.meta or {}).get("__automatic__")]
        return leg, tail, _purchase_hint([posting], compute_residual(stated), currency=currency)  # type: ignore[no-untyped-call]
    # The leg Beancount filled is the gains leg when it is income, and
    # otherwise the cash, which needs the proceeds written.
    gains = filled.account.split(":", 1)[0] == income
    hint = expense or _sale_hint(
        entry,
        [posting],
        partial(proposal.sale_lots, entry),
        income=income,
        currency=currency,
        gains=filled.account if gains else None,
        cash=None if gains else filled.account,
        what=sold_for(proposal, entry, posting),
    )
    fills = sum(bool((other.meta or {}).get("__automatic__")) for other in entry.postings)
    if fills == 1 and filled.account.split(":", 1)[0] == proposal.options.get("name_assets", "Assets"):
        # With no cash stated, it reads as a transfer just as well (w1/696).
        moved = _lots_taken(
            posting.account, proposal.holding(entry, posting.account, units.currency), -units.number,
            proposal.booking(posting.account),
        )  # fmt: skip
        legs = _move_legs(moved, [(filled.account, -units.number)])
        hint += " " + _transfer_form(legs, f" to {filled.account} instead")
    if (action := corporate_action(proposal, entry)) is not None:
        hint += " " + action.hint
    return leg, tail, hint


def moved_leg(proposal: Proposal, move: _UncostedMove) -> tuple[str, str, str]:
    """A leg moving units held at cost with no cost, as written, what that does, and the postings that carry the
    lot across (w1/696)."""
    account, units = move.posting.account, move.posting.units
    if move.why:
        line = proposal.written_line(move.posting) or account
        return " ".join(re.sub(r';[^"]*$', "", line).split()), move.why, move.hint
    tail = _UNCOSTED_MOVE.format(currency=units.currency, account=account, into=" and ".join(move.into))
    if bought := move.bought.get(units.currency):
        tail = _UNCOSTED_PAYMENT.format(currency=units.currency, account=account, bought=" and ".join(bought))
    elif move.given and not move.into:
        tail = _UNCOSTED_RECEIPT.format(currency=units.currency, account=account, given=" and ".join(move.given))
    if (move.posting.meta or {}).get("__automatic__"):
        tail = f"was given no amount, so Beancount filled in {format(units.number, 'f')} {units.currency}. That {tail}"
        return account, tail, move.hint
    return f"{account} {format(units.number, 'f')} {units.currency}", tail, move.hint


def short_origins(proposal: Proposal, entry: Any, message: str) -> list[str]:
    """A position no lot matches, where the account holds a short with no cost: name each priced sale that opened
    it beside a lot, and the form that would have reduced the lot instead (w1/437)."""
    from beancount.core.data import Transaction

    found = _NO_POSITION.search(message)
    if found is None or not isinstance(entry, Transaction):
        return []
    account, currency = found["account"], found["currency"]
    if not re.search(rf"(?:^|, )-[\d.,]+ {re.escape(currency)}(?=, |$)", found["held"]):
        return []
    origins = _uncosted_legs(
        proposal.entries,
        lambda prior: (
            prior is not entry and prior.date <= entry.date and any(leg.account == account for leg in prior.postings)
        ),
        proposal.options.get("booking_method"),
    )
    hints = []
    told: set[tuple[Any, Any]] = set()  # the entries whose own two transactions stand for all their postings
    for prior, posting in origins:
        if (
            posting.account == account
            and posting.units.currency == currency
            and not proposal.proposed(prior)
            and _meta_location(prior) not in told
        ):
            leg, sale = uncosted_sale(proposal, prior, posting)
            rewrite = f"Rewrite that leg there, then retry. {sale}"
            if (own := own_at(proposal, prior, posting, "postings")) is not None:
                told.add(_meta_location(prior))
                advice = [*own.advice, *(() if own.certain else (sale,))]
                rewrite = f"Rewrite that transaction there, then retry. {' '.join(advice)}"
            elif proposal.brought(prior, posting):
                continue
            hints.append(
                f"The {currency} short with no cost comes from {_location(posting, proposal.filenames)}, "
                f"{shlex.quote(leg)}: a price alone booked a new short beside the lot instead of reducing it. "
                f"{rewrite}"
            )
    return hints


def filled_short(proposal: Proposal, entry: Any, commodity: str) -> list[str]:
    """Where an account an entry posts to is short of a commodity since a transaction of the ledger gave up a
    part of what it brought in with no cost named: that posting, and the two transactions that book it (w1/770)."""
    from beancount.core.data import Transaction

    if not isinstance(entry, Transaction):
        return []
    hints = []
    accounts = (leg.account for leg in entry.postings if getattr(leg.units, "currency", None) == commodity)
    for account in dict.fromkeys(accounts):
        shorts = {lot.cost for lot in proposal.holding(entry, account, commodity) if lot.units.number < 0}
        for prior, posting in proposal.lot_postings.get((account, commodity), ()):
            if (
                posting.cost not in shorts
                or not _gives_at_filled_cost(posting)
                or (own := own_at(proposal, prior, posting, "postings")) is None
            ):
                continue
            place, there = _location(posting, proposal.filenames), " there"
            if proposal.own(prior):
                place, there = f"the transaction of {prior.date} in this write", ""
            hints.append(
                f"The {commodity} short at {{{own_units.about(posting.cost)}}} comes from {place}, "
                f"{shlex.quote(own_units.closed_up(proposal.written_line(posting)))}: it names no cost, so Beancount "
                f"took one from the other postings and booked a new short beside the lot. Rewrite that transaction"
                f"{there}, then retry. {' '.join(own.advice)}"
            )
    return hints


def sale_terms(proposal: Proposal, entry: Any, posting: Any, gains: str | None = None) -> _SaleTerms:
    """A `{}` sale's price as written, the currency its proceeds are told in, the one its lot must be costed in, and
    the legs it leaves without an amount.

    Upstream matches `{}` only to lots costed in the price's currency, or with no price the proceeds' (w1/458).
    `gains` is a gains leg the sale states an amount for, which the form leaves without one.
    """
    income = proposal.options.get("name_income", "Income")
    unfilled = [
        other.account for other in entry.postings if not isinstance(getattr(other.units, "number", None), Decimal)
    ]
    prices = []
    currency = next(iter(proposal.options.get("operating_currency") or ()), None)
    if posting.price is not None:
        sign, total, currency = proposal.written_price(posting)
        prices = [f"{sign} {format(total, 'f')} {currency}"]
    elif (action := corporate_action(proposal, entry)) is not None and action.price:
        prices, currency = [action.price], action.price.split()[-1]
    return _SaleTerms(
        income=income,
        prices=prices,
        currency=currency,
        costed_in=currency if prices else _sale_proceeds(entry, [posting], income, currency)[0],
        gains=next((account for account in unfilled if account.split(":", 1)[0] == income), gains),
        cash=next((account for account in unfilled if account.split(":", 1)[0] != income), None),
    )


def sale_form(proposal: Proposal, entry: Any, posting: Any, terms: _SaleTerms) -> str:
    """The sale form that reduces what `posting`'s account holds (w1/398)."""
    if not terms.prices and (expense := expensed(proposal, entry, [posting])) is not None:
        return expense
    return _sale_hint(
        entry,
        [posting],
        partial(proposal.sale_lots, entry),
        income=terms.income,
        currency=terms.currency,
        gains=terms.gains,
        cash=terms.cash,
        prices=terms.prices,
        what=sold_for(proposal, entry, posting),
    )


def empty_cost_sale(proposal: Proposal, entry: Any, posting: Any, gains: str | None = None) -> list[str]:
    """A `{}` sale booking cannot place: the lot that covers it, or one leg per lot until it is covered, at the
    sale's own price (w1/441).

    STRICT finds it ambiguous among several lots; NONE never fills it from a lot at all (w1/472). A sale larger than
    the holding gets nothing, since no lot it could name would book.
    """
    from beancount.core.data import Booking

    terms = sale_terms(proposal, entry, posting, gains)
    costed_in = terms.costed_in
    booking, lots, others = proposal.held_lots(entry, posting, costed_in)
    if sum(lot.units.number for lot in lots) < -posting.units.number:
        return []
    legs = proposal.sale_lots(entry, posting, costed_in)[0]
    if all(lot == "{}" for _, lot in legs):
        return []
    sale = sale_form(proposal, entry, posting, terms)
    held = f"{len(lots)} {posting.units.currency} lot{'' if len(lots) == 1 else 's'}"
    if others:
        held += f" at a cost in {costed_in}"
    if booking is Booking.NONE:
        return [
            f"NONE booking never fills {{}} from a held lot, so a sale names the lot it reduces, and "
            f"{posting.account} holds {held}. {sale}"
        ]
    matched = _empty_cost_matches(booking)
    return [f"{booking.name} booking matches {{}} only to {matched}, and {posting.account} holds {held}. {sale}"]


def or_corporate_action(proposal: Proposal, entry: Any, posting: Any, sale: list[str]) -> list[str]:
    """A `{}` sale's advice, and after it the corporate action the entry may be instead (w1/705)."""
    if (action := corporate_action(proposal, entry)) is None:
        return sale
    return [*(sale or [sale_form(proposal, entry, posting, sale_terms(proposal, entry, posting))]), action.hint]


def ambiguous_sale(proposal: Proposal, entry: Any, message: str) -> list[str]:
    """The `{}` sale strict booking found ambiguous, which upstream names by its units (w1/441).

    So does one no lot matches because it is grouped with the units bare beside it, as a ticker change written with
    neither cost (w1/705).
    """
    from beancount.core.data import Transaction

    found = _AMBIGUOUS_EMPTY_COST.search(message) or _UNMATCHED_EMPTY_COST.search(message)
    if found is None or not isinstance(entry, Transaction):
        return []
    number = Decimal(found["number"].replace(",", ""))
    for posting in entry.postings:
        if (
            _empty_cost(posting)
            and getattr(posting.units, "currency", None) == found["currency"]
            and getattr(posting.units, "number", None) == number
        ):
            sale = empty_cost_sale(proposal, entry, posting) if found.re is _AMBIGUOUS_EMPTY_COST else []
            return or_corporate_action(proposal, entry, posting, sale)
    return []


def unfilled_sale(proposal: Proposal, metadata: Mapping[str, Any]) -> list[str]:
    """An appended transaction whose currency group had too many numbers to fill, where a `{}` sale left its cost
    one of them: on an account under NONE booking, which books every posting at cost as a new lot, so `{}` never
    takes the cost of one held (w1/472), or on one holding none of the commodity (w1/550).

    Booking drops the group, and upstream names the posting, not the entry, so the transaction is read as written.
    """
    from beancount.core.data import Booking

    name = str(metadata.get("filename", ""))
    lineno = metadata.get("lineno")
    if not isinstance(lineno, int) or proposal.filenames.get(Path(name), Path(name)).resolve() != proposal.target:
        return []
    written = proposal.as_written(name)
    start = max((at for at in written if at <= lineno), default=None)
    if start is None:
        return []
    entry = written[start]
    for posting in entry.postings:
        if (
            _empty_cost(posting)
            and proposal.booking(posting.account) is Booking.NONE
            and (advice := empty_cost_sale(proposal, entry, posting))
        ):
            return or_corporate_action(proposal, entry, posting, advice)
    for posting in entry.postings:
        if _open_cost(posting) and (advice := no_lot_sale(proposal, entry, posting)):
            return advice
    return []


def no_lot_sale(proposal: Proposal, entry: Any, posting: Any) -> list[str]:
    """A `{}` sale from an account that holds none of its commodity, under any booking: with nothing to reduce,
    booking reads it as opening a short, whose cost and gains leg are both left to fill, and upstream says only "Too
    many missing numbers" (w1/550).

    Names the accounts that hold the commodity in a lot the sale's price could reduce, and both ways on: sell from
    one of them, or state the short's cost. A lot named by its date, label or currency alone comes first (w1/735),
    and one beside units that come back to the account (w1/737).
    """
    commodity = posting.units.currency
    if not proposal.holding(entry, posting.account, commodity).is_empty():
        return []
    if not _empty_cost(posting) or unheld_lots.brings_back(entry, posting):
        missing = no_lot(proposal, entry, entry, unheld_lots.given_up(entry, posting))
        missing = replace(missing, told=_meta_location(entry) in proposal.own_told)
        return [f"{missing.lead}. {missing.advice}"]
    terms = sale_terms(proposal, entry, posting)
    sold = -posting.units.number
    quoted = f"{format(posting.units.number, 'f')} {commodity} {{}}"
    hints = [f'{posting.account} holds no {commodity} on {entry.date}, so "{quoted}" has no lot to sell.']
    holders: dict[str, list[Any]] = {}
    for account, held in sorted(proposal.lot_postings):
        if held == commodity and account != posting.account:
            if lots := proposal.held_lots(entry, posting._replace(account=account), terms.costed_in)[1]:
                holders[account] = lots
    costed = f"at a cost in {terms.costed_in}" if terms.costed_in else "at cost"
    if holders:
        where = "; ".join(f"{account}: {', '.join(map(str, lots))}" for account, lots in holders.items())
        hints.append(f"{commodity} is held {costed} in {where}.")
        # One account whose lots cover the sale gets its sale form; any
        # other form would oversell or pick an account for the user.
        holder, lots = next(iter(holders.items()))
        if len(holders) == 1 and sum(lot.units.number for lot in lots) >= sold:
            moved = posting._replace(account=holder)
            retyped = entry._replace(postings=[moved if leg is posting else leg for leg in entry.postings])
            hints.append(f"To sell from {holder}, name it in the leg. {sale_form(proposal, retyped, moved, terms)}")
        else:
            hints.append("To sell from one of them, name that account in the leg.")
    else:
        hints.append(f"No account holds {commodity} {costed} on {entry.date}.")
    hints.append(short_form(proposal, entry, [posting], terms.gains))
    return [" ".join(hints)]


def short_form(proposal: Proposal, entry: Any, sales: Sequence[Any], gains: str | None) -> str:
    """How to open the short on purpose that sales from an account holding none of the commodity would be.

    A short is opened at the price it sells for: its cost is that price, or the proceeds per unit, and it books no
    gain.
    """
    legs = []
    sold = -sum(posting.units.number for posting in sales)
    priced = any(posting.price is not None for posting in sales)
    for posting in sales:
        terms = sale_terms(proposal, entry, posting, gains)
        cost = f"COST {terms.costed_in or 'CURRENCY'}"
        if terms.prices:
            sign, number, currency = terms.prices[0].split()
            cost = f"{{{number} {currency}}}" if sign == "@@" else f"{number} {currency}"
        elif terms.costed_in and not priced:
            stated = _sale_proceeds(entry, sales, terms.income, terms.costed_in)[1]
            per_unit = None if stated is None else _exact_quotient(stated, sold)
            if per_unit is not None:
                cost = f"{format(per_unit, 'f')} {terms.costed_in}"
        units = f"{format(posting.units.number, 'f')} {posting.units.currency}"
        legs.append(shlex.quote(" ".join([posting.account, units, f"{{{cost}}}", *terms.prices])))
    dropped = f" and leave out {gains}, since opening a short books no gain" if gains else ""
    return f"To open a short in {sales[0].account} on purpose, state its cost{dropped}: {' and '.join(legs)}."


def no_lot(proposal: Proposal, entry: Any, typed: Any, legs: Sequence[Any], booked: Any = None) -> unheld_lots.NoLot:
    """What the postings `legs` are told, which give up units of a commodity their account holds none of
    (w1/735)."""

    def unbooked(entry: Any, sale: Any) -> str:
        from beancount.core.data import Booking

        if proposal.booking(sale.account) is not Booking.AVERAGE:
            return ""
        alone = SimpleNamespace(entry=entry._replace(postings=[sale]))
        return _average_booking_suffix(alone, proposal.options, proposal.lifecycles).removeprefix(". ")

    books = unheld_lots.Books(
        options=proposal.options,
        holding=proposal.holding,
        lots=proposal.lot_postings,
        settled=lambda entry: not proposal.own(entry),
        unbooked_entries=proposal.unbooked_entries,
        booking=proposal.booking,
        allows=lambda account, currency: currency in (proposal.listed_currencies.get(account) or (currency,)),
        price=proposal.written_price,
        sale_form=lambda entry, sale, gains: sale_form(proposal, entry, sale, sale_terms(proposal, entry, sale, gains)),
        short_form=partial(short_form, proposal),
        unbooked=unbooked,
    )
    return unheld_lots.NoLot(books, entry, typed, legs, booked)


def repriced(proposal: Proposal, entry: Any, posting: Any) -> str | None:
    """What a sale only its price's currency keeps from its lot is told (w1/707)."""
    booking, lots, _ = proposal.held_lots(entry, posting, None)
    return _foreign_price_advice(posting, lots, booking, sold_for(proposal, entry, posting))


def priced_in_another_currency(proposal: Proposal, error: Any, message: str) -> tuple[str, str] | None:
    """A posting no lot matches only for its price's currency, worded so with the lots held, and its advice:
    upstream says no position matches and lists the lot that does (w1/707)."""
    entry, posting = getattr(error, "entry", None), unmatched_posting(error)
    found = _NO_POSITION.search(message)
    if (
        found is None
        or posting is None
        or posting.price is None
        or (advice := repriced(proposal, entry, posting)) is None
    ):
        return None
    sign, number, currency = proposal.written_price(posting)
    leg = f"{posting.account} {found['requested']} {sign} {format(number, 'f')} {currency}"
    said = f"{shlex.quote(leg)} is not priced in the currency of the lot it sells; "
    said += f"{posting.account} holds ({found['held']})"
    return message[: found.start()] + said + message[found.end() :], advice


def cost_in_another_currency(proposal: Proposal, metadata: Mapping[str, Any]) -> list[str]:
    """The same advice for a sale whose cost is typed in its lot's currency beside a price in another, which the
    grammar refuses by its line (w1/707)."""
    if not proposal.appended(metadata):
        return []
    line = metadata["lineno"]
    for entry in proposal.as_written(str(metadata["filename"])).values():
        for posting in entry.postings:
            if posting.meta["lineno"] == line and (advice := repriced(proposal, entry, posting)) is not None:
                return [advice]
    return []


def lost_lot(proposal: Proposal, metadata: Mapping[str, Any]) -> list[str]:
    """A `{}` sale already in the ledger whose account a sale added ahead of it leaves holding none of its
    commodity.

    Upstream blames the sale's line, which the write never touched, so the hint names the change that did it
    (w1/550). A sale that held nothing before the write keeps upstream's words.
    """
    sale = proposal.written_at(metadata)
    if sale is None:
        return []
    for posting in sale.postings:
        if not _open_cost(posting):
            continue
        account, commodity = posting.account, posting.units.currency
        if not proposal.holding(sale, account, commodity).is_empty():
            continue
        causes = [
            change
            for change in proposal.changed_transactions
            if change.entry.date <= sale.date and _posts_to(change.entry, account=account, commodity=commodity)
        ]
        if not causes:
            continue
        shown = "; ".join(
            _described_change(change.entry, True, proposal.filenames, proposal.pads) for change in causes[:3]
        )
        quoted = f"{format(posting.units.number, 'f')} {commodity} {unheld_lots.spec_text(posting.cost)}"
        cause = unheld_lots.taken_text(sale, quoted, account, commodity, shown, _location(sale, proposal.filenames))
        return [f"{cause} Leave this change out, or change that sale to match."]
    return []


def uncosted_origins(proposal: Proposal, entry: Any, message: str) -> list[str]:
    """A sale at cost more than its lots hold, where the account also holds units with no cost basis: name each
    purchase priced with no cost that added them, and the cost it should have recorded (w1/440)."""
    from beancount.core.data import Transaction

    found = _NOT_ENOUGH_LOTS.search(message)
    if found is None or not isinstance(entry, Transaction):
        return []
    currency = found["currency"]
    postings: list[Any] = entry.postings
    sellers = [
        posting.account
        for posting in postings
        if posting.cost is not None
        and getattr(posting.units, "currency", None) == currency
        and isinstance(getattr(posting.units, "number", None), Decimal)
        and posting.units.number < 0
    ]
    hints = []
    for account in dict.fromkeys(sellers):
        held = Decimal(0)
        bought = []
        for prior, posting in proposal.uncosted_postings.get((account, currency), ()):
            if prior.date > entry.date:
                break
            if prior is entry:
                continue
            held += posting.units.number
            if (
                posting.units.number > 0
                and posting.price is not None
                and not (posting.meta or {}).get("__automatic__")
                and not proposal.proposed(prior)
            ):
                bought.append(posting)
        if held <= 0:
            continue
        for posting in bought:
            leg, purchase = uncosted_purchase(proposal, posting)
            hints.append(
                f"The {currency} with no cost basis in {account} comes from {_location(posting, proposal.filenames)}, "
                f"{shlex.quote(leg)}: a price alone recorded those units beside the lot, where a sale at cost "
                f"cannot reduce them. Rewrite that leg there, then retry. {purchase}"
            )
    return hints
