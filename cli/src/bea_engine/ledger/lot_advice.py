"""What a transaction is told that misses the lot it means: the sale, the purchase or the transfer to write instead.

Read by the refusals of what a write adds and by the hints on the errors Beancount reports, off the same `Proposal`.
"""

from __future__ import annotations

import datetime
import re
import shlex
from collections import deque
from collections.abc import Callable, Collection, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field, replace
from decimal import Decimal
from functools import cache, cached_property, partial
from types import SimpleNamespace
from typing import Any, Literal, NamedTuple, cast

from bea_engine.ledger import own_units, unheld_lots, unopened_shorts, untaken_gains
from bea_engine.ledger.assemblies import Assembly, assembly
from bea_engine.ledger.entry_places import _described_change, _location, _meta_location, _posts_to
from bea_engine.ledger.error_hints import _average_booking_suffix
from bea_engine.ledger.lot_moves import UndatedMove, _merged_lots, _split_form, _split_lots, _stated_cost
from bea_engine.ledger.lot_specs import (
    MovedLot,
    ToldRow,
    _cost_terms,
    _empty_cost,
    _exact_quotient,
    _exponent,
    _gives_at_filled_cost,
    _left_over,
    _lot_matches,
    _lots_less,
    _lots_named,
    _lots_taken,
    _move_legs,
    _open_cost,
    _positive_lots,
    _reductions,
    _spec_matches,
    _to_places,
    _transfer_form,
)
from bea_engine.ledger.proposal import Proposal
from bea_engine.ledger.rounding import _rounded_figures
from bea_engine.ledger.sale_forms import (
    _LESS,
    _SALE_OF_HELD,
    Fetched,
    _bare_reductions,
    _expense_hint,
    _ExpenseForm,
    _foreign_price_advice,
    _Holding,
    _paid_in,
    _priced_purchase_hint,
    _purchase_form,
    _purchase_hint,
    _sale_hint,
    _SaleTerms,
    _too_few,
)
from bea_engine.ledger.text import bea_command
from bea_engine.ledger.uncosted_legs import (
    _AMBIGUOUS_EMPTY_COST,
    _BACK_AT_WHAT_IS_LEFT,
    _BACK_WITH_NO_COST,
    _FILLED_EXPENSE,
    _FILLED_PARTS,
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
    _keep_others,
    _Lots,
    _uncosted_legs,
    _UncostedMove,
    _with_costs,
    _with_open_purchase,
    _written_splits,
)
from bea_engine.query import unmatched_posting


def expensed(proposal: Proposal, entry: Any, sales: Sequence[Any]) -> str | None:
    """What units held at cost that an expense takes are told, or None (w1/732).

    `sales` go with the entry's other postings that give up units held at cost with no lot named. Where refused rows
    before the entry take some of them, it says so if that changes the form (w1/775).
    """
    if (form := expense_form(proposal, entry, sales)) is None:
        return None
    gives = {(leg.account, leg.units.currency) for leg in entry.postings if id(leg) in form.legs}
    if (taken := proposal.told.taken(entry, gives)) and form != expense_form(proposal, entry, sales, left=False):
        return f"{form.text} This allows for {taken} first."
    return form.text


def expense_form(proposal: Proposal, entry: Any, sales: Sequence[Any], *, left: bool = True) -> _ExpenseForm | None:
    """`expensed` with the legs it names, by what refused rows before the entry have `left` of its lots, or by all."""
    key = "expense", left, *(any(leg is sale for sale in sales) for leg in entry.postings)
    if key not in proposal.read(entry):
        form = _expense_form(proposal, entry, sales, left)
        proposal.read(entry)[key] = form
    return cast(_ExpenseForm | None, proposal.read(entry)[key])


def _expense_form(proposal: Proposal, entry: Any, sales: Sequence[Any], left: bool) -> _ExpenseForm | None:
    from beancount.core.data import Booking

    root = proposal.expenses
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
            held = proposal.all_held(entry, leg, left=left, beside=True)
            if sold or held.lots:
                given.append(leg)
                holdings.append(held)
    hint = _expense_hint(
        _with_lots_back(proposal, entry),
        given,
        holdings,
        listed=lambda account: proposal.listed_currencies.get(account, ()),
        stocked=lambda leg: (leg.account, leg.units.currency) in proposal.lot_postings,
        options=proposal.options,
    )
    if hint and any(held.lots and held.booking is Booking.AVERAGE for held in holdings):
        unbooked = _average_booking_suffix(SimpleNamespace(entry=entry), proposal.options, proposal.lifecycles)
        hint = hint._replace(text=f"{unbooked.removeprefix('. ')} {hint.text}")
    return hint


def _with_lots_back(proposal: Proposal, entry: Any) -> Any:
    """`entry` with the lots that its goods coming back are told, where it does not say what they cost (w1/778)."""
    if (reversal := _reversal(proposal, entry)) is None or (back := taken_back(proposal, entry)) is None:
        return entry
    told = {leg.meta["lineno"] for leg in reversal.goods if leg.units.currency in back.named}
    kept = [leg for leg in entry.postings if (leg.meta or {}).get("lineno") not in told]
    return entry._replace(postings=[*kept, *_reductions(back.lots)])


def rounded_purchase(proposal: Proposal, entry: Any, residual: Any, metadata: Mapping[str, Any]) -> list[str]:
    """What a purchase of the write's own that a statement's rounding leaves unbalanced is told (w1/764)."""
    from beancount.core.data import Booking

    if not proposal.appended(metadata):
        return []

    def by_date(posting: Any) -> bool:
        dates = proposal.cost_flow(entry, posting)[1]
        booking = proposal.booking(posting.account)
        return dates[posting.cost.date] == 1 and booking not in (Booking.NONE, Booking.AVERAGE)

    row = proposal.row(metadata["lineno"])
    return _rounded_figures(
        entry,
        residual,
        proposal.written_line,
        proposal.options,
        money=proposal.holdings.money,
        covers=lambda posting: proposal.cost_flow(entry, posting)[0].get(_meta_location(entry), 0) < 0,
        by_date=by_date,
        row=row is not None and row.form == "rows",
    )


def rounded_split(proposal: Proposal, entry: Any) -> list[str]:
    """What a split of several lots that booked is told where the costs of the new units, rounded, leave it unbalanced:
    each lot with what it cost (w1/783). The other postings come to nothing, or one with no amount takes the rest."""
    if not proposal.own(entry) or (typed := proposal.typed_entry(entry)) is None:
        return []
    splits = _written_splits(typed)
    own = {id(leg) for sides in splits for side in sides for leg in side}
    others = [leg for leg in typed.postings if id(leg) not in own]
    found = [_with_booked_lots(entry, gives, takes) for gives, takes in splits]
    told = [split for split in found if split]
    if len(told) < len(found) or (count := sum(lots for lots, _, _ in told)) < 2:
        return []
    if all(_number(leg) is not None for leg in others) and _left_over(others) != {}:
        return []
    form = _split_form([leg for _, legs, _ in told for leg in legs], count, new="its date and cost")
    return [
        " ".join([form, *(note for *_, notes in told for note in notes), *([_keep_others(None)] if others else [])])
    ]


def _with_booked_lots(entry: Any, gives: list[Any], takes: list[Any]) -> tuple[int, list[str], list[str]] | None:
    """How many lots a split of the booked `entry` gives up, and the postings and notes that name each of them."""
    from beancount.core.position import Cost, CostSpec

    place = gives[0].account, gives[0].units.currency
    out = [leg for leg in entry.postings if (leg.account, leg.units.currency) == place and leg.units.number < 0]
    if not all(isinstance(leg.cost, Cost) and leg.cost.date != entry.date for leg in out):
        return None  # Under NONE booking, one that names no lot takes the day of the split.
    specs = [CostSpec(at.number, None, at.currency, at.date, at.label, False) for at in (leg.cost for leg in out)]
    named, lots = [leg._replace(cost=spec) for leg, spec in zip(out, specs, strict=True)], _merged_lots(out)
    found = _split_lots(named, takes, lots)
    return None if found is None else (len(lots), found[1], found[2])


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
    row = proposal.row(lineno)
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
            how or ("text" if proposal.raw_text else row.form if row is not None else "commands"),
            bea_command(proposal.ledger),
            (
                *(("--into", proposal.into) if proposal.into is not None else ()),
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


def own_first(proposal: Proposal, told: set[Any], entry: Any, posting: Any, hint: str) -> tuple[str, tuple[str, ...]]:
    """A refused leg's hint, after the two transactions where the units it gives up are or may be the entry's
    own."""
    if (own := own_at(proposal, entry, posting)) is None:
        return hint, ()
    advice = [*own_once(told, entry, own), *(() if own.certain else (hint,))]
    return advice[0], tuple(advice[1:])


def own_once(told: set[Any], entry: Any, own: own_units.OwnUnits | None) -> Sequence[str]:
    """The two transactions, once for all the postings and errors of one that they stand for: `told` keeps the places
    of those that have them."""
    if own is None:
        return ()
    if (place := _meta_location(entry)) in told:
        return ("The two transactions above cover it too.",)
    told.add(place)
    return own.advice


def uncosted_sale(proposal: Proposal, entry: Any, posting: Any) -> tuple[str, str]:
    """A leg selling units held at cost for a price alone, as written, and the sale form that reduces the lot at
    that price instead (w1/437), with the posting that the entry gives no amount: as it is where it takes the gain,
    and else with its amount (w1/799)."""
    sign, number, currency = proposal.written_price(posting)
    price = f"{sign} {format(number, 'f')} {currency}"
    leg = f"{posting.account} {format(posting.units.number, 'f')} {posting.units.currency} {price}"
    income = proposal.income
    return leg, _sale_hint(
        entry,
        [posting],
        partial(proposal.sale_lots, entry),
        income=income,
        currency=currency,
        prices=[price],
        fetched=_fetched_at(proposal, entry, posting, [price]),
        what=sold_for(proposal, entry, posting),
        **untaken_gains.blank_of(proposal, entry, [posting])._asdict(),
    )


def _fetched_at(proposal: Proposal, entry: Any, posting: Any, prices: Sequence[str]) -> Fetched:
    """What the other postings say that one fetched, where its own price, if it has one, says the same (w1/797)."""
    fetched = proposal.fetched(entry, [posting])
    if not prices:
        return fetched
    sign, number, _ = prices[0].split()
    return fetched if fetched.total == Decimal(number) * (1 if sign == "@@" else -posting.units.number) else Fetched()


def uncosted_purchase(proposal: Proposal, entry: Any, posting: Any) -> tuple[str, str]:
    """A leg buying units held at cost for a price alone, as written, and the purchase form with that price as
    the cost instead (w1/440), or with an open one where the price is in goods (w1/780)."""
    sign, number, currency = proposal.written_price(posting)
    bought = f"{posting.account} {format(posting.units.number, 'f')} {posting.units.currency}"
    leg = f"{bought} {sign} {format(number, 'f')} {currency}"
    if currency in _paid_in_goods(proposal, entry, {currency}):
        return leg, _purchase_form([f"{bought} {{COST {proposal.operating or 'CURRENCY'}}}"])
    return leg, _priced_purchase_hint(bought, posting.units.number, sign == "@@", number, currency)


def bare_purchase(proposal: Proposal, entry: Any, posting: Any) -> str:
    """The purchase form for units taken in with neither a cost nor a price, at what the postings with an amount leave
    for them (w1/457)."""
    from beancount.core.interpolate import compute_residual

    stated = [other for other in entry.postings if not (other.meta or {}).get("__automatic__")]
    residual = compute_residual(stated)  # type: ignore[no-untyped-call]
    goods = _paid_in_goods(proposal, entry, residual.currencies())
    return _purchase_hint([posting], residual, currency=proposal.operating, goods=goods)


def _paid_in_goods(proposal: Proposal, entry: Any, commodities: Collection[str]) -> set[str]:
    """Those of some commodities that no purchase of `entry` states its cost in, since the ledger holds them at cost
    themselves (w1/780): `{2 MUG}` for a plate. A coin given up by an account that had it with no cost is money."""
    at_cost = proposal.held_at_cost(entry) & {*commodities}
    paying = {commodity: _paying(entry, commodity) for commodity in at_cost}
    return {commodity for commodity in at_cost if not _pays_like_money(proposal, entry, commodity, paying[commodity])}


def _paying(entry: Any, commodity: str) -> dict[str, Decimal]:
    """The units of a commodity that each account gives up in `entry`."""
    paying: dict[str, Decimal] = {}
    for leg in entry.postings:
        if getattr(leg.units, "currency", None) == commodity and (number := _number(leg)) is not None and number < 0:
            paying[leg.account] = paying.get(leg.account, Decimal(0)) - number
    return paying


def _pays_like_money(proposal: Proposal, entry: Any, commodity: str, paying: Mapping[str, Decimal]) -> bool:
    """Whether the accounts that give a commodity up hold as much of it with no cost, or never had lots of it; of a
    currency, none may give it up, or have no lot of it now."""
    tender = commodity in _tender(proposal)

    def as_money(account: str, units: Decimal) -> bool:
        if proposal.loose_held(entry, account, commodity) >= units or (account, commodity) not in proposal.lot_postings:
            return True
        return tender and not _positive_lots(proposal.holding(entry, account, commodity))

    return (tender or bool(paying)) and all(as_money(account, units) for account, units in paying.items())


def _is_money(proposal: Proposal, entry: Any, currency: str) -> bool:
    """Whether a commodity is a currency, or one the ledger holds with no cost: what a sale brings in, not a new
    share."""
    return (
        currency in (proposal.options.get("operating_currency") or ())
        or (currency in _tender(proposal) and currency not in proposal.held_at_cost(entry))
        or currency in proposal.tendered
    )


def _tender(proposal: Proposal) -> Collection[str]:
    """The currencies: the ISO codes and the ledger's operating ones."""
    from bea_engine.csv_mapper import _iso_currencies

    return _iso_currencies() | {*(proposal.options.get("operating_currency") or ())}


def made_of(proposal: Proposal, entry: Any) -> Assembly | None:
    """What a transaction the write adds is told if it made the units it takes in from those it gives up, by what its
    accounts hold before it, less what refused rows before it take (w1/776)."""
    from beancount.core.data import Booking

    if not proposal.own(entry) or (written := proposal.typed_entry(entry)) is None:
        return None
    if (line := written.meta["lineno"]) in proposal.made:
        return cast(Assembly | None, proposal.made[line])
    unbooked = ""

    def held(leg: Any, left: bool) -> _Holding | None:
        nonlocal unbooked
        if any(lot.units.number < 0 for lot in proposal.holding(written, leg.account, leg.units.currency)):
            return None
        holding = proposal.all_held(written, leg, left=left)
        if holding.lots and holding.booking is Booking.AVERAGE:
            unbooked = _average_booking_suffix(SimpleNamespace(entry=written), proposal.options, proposal.lifecycles)
        return holding

    def read_with(left: bool) -> Assembly | None:
        money = partial(_is_money, proposal, written)
        return assembly(written, partial(held, left=left), money, _tender(proposal), proposal.options)

    if (made := read_with(True)) is not None:
        taken = proposal.told.taken(written, {(leg.account, leg.units.currency) for leg in made.unnamed})
        if taken and ((alone := read_with(False)) is None or alone.hint != made.hint):
            made = replace(made, hint=f"{made.hint} This allows for {taken} first.")
        if unbooked:
            made = replace(made, hint=f"{unbooked.removeprefix('. ')} {made.hint}")
    proposal.made[line] = made
    return made


def told_made(proposal: Proposal, entry: Any) -> Assembly | None:
    """`made_of`, where that goes before the sale the transaction may be instead, or stands alone.

    The costs say that nothing was sold where they agree. Where they do not, or are not there, one commodity given up
    for one other reads as a sale first, and so do several that the ledger has a market price for.
    """
    if (made := made_of(proposal, entry)) is None:
        return None
    if made.settled and (made.several or not made.unstated or corporate_action(proposal, entry) is None):
        return made
    return made if made.several and not _quoted(proposal, made) else None


def _quoted(proposal: Proposal, made: Assembly) -> bool:
    """Whether the ledger prices one of the commodities given up or taken in, as it does shares and coins."""
    return not proposal.quoted.isdisjoint(leg.units.currency for leg in (*made.postings, *made.unstated))


def made_from_several(proposal: Proposal, entry: Any) -> list[str]:
    """All that a transaction is told that gives up several commodities for others, or takes several in for one, and
    may have made them: that, and the sale it may be instead, in the order `told_made` says."""
    if (made := made_of(proposal, entry)) is None or not made.several:
        return []
    if made.settled:
        return [made.hint]
    sale = _made_sold(proposal, entry, made)
    return _allowed_once([made.hint, sale] if told_made(proposal, entry) is not None else [sale, made.hint])


def or_made(proposal: Proposal, entry: Any, sale: list[str]) -> list[str]:
    """`sale`, what a transaction is told of the units it gives up, with what it is told if it made others of them."""
    if (made := made_of(proposal, entry)) is None or made.several:
        return made_from_several(proposal, entry) or sale
    if told_made(proposal, entry) is None:
        # A ticker change that `sale` ends with has the same postings (w1/705).
        return sale if corporate_action(proposal, entry) is not None else _allowed_once([*sale, made.hint])
    # An expense beside them that takes nothing of that cost leaves the same postings to write (w1/732). One that takes
    # what they cost less the new ones reads as a swap, and both are said (w1/778).
    same = made.hint.partition(" with no price, and ")[2]
    alone = same and any(said.endswith(same) and _LESS not in said for said in sale)
    return sale if alone else _allowed_once([made.hint, *sale])


def _allowed_once(advice: list[str]) -> list[str]:
    """`advice`, with what it allows for of other rows left out where a later form says the same (w1/775)."""
    said = []
    for n, text in enumerate(advice, 1):
        form, at, allowed = text.rpartition(" This allows for ")
        said.append(form if at and any(at + allowed in later for later in advice[n:]) else text)
    return said


def made_at_cost(proposal: Proposal, entry: Any) -> list[str]:
    """What a transaction is told that only an amount in the lots' currency leaves unbalanced, where the new units cost
    what was given up: with other lots than the booking takes, or but for a cost rounded per unit."""
    made = made_of(proposal, entry)
    return [made.hint] if made is not None and made.settled else []


def bare_sale(proposal: Proposal, entry: Any, sales: Sequence[Any]) -> list[str]:
    """What the postings `sales`, which give up units held at cost for neither a lot nor a price, are told (w1/398)."""
    sale = expensed(proposal, entry, sales) or _sale_hint(
        entry,
        sales,
        partial(proposal.sale_lots, entry),
        income=proposal.income,
        currency=proposal.operating,
        fetched=proposal.fetched(entry, sales),
        what=sold_for(proposal, entry),
    )
    action = corporate_action(proposal, entry)
    return or_made(proposal, entry, [sale, *(() if action is None else (action.hint,))])


def _made_sold(proposal: Proposal, entry: Any, made: Assembly) -> str:
    """The sale that a transaction may be which gives up several commodities or takes several in, in one sentence."""
    written, currency = cast(Any, proposal.typed_entry(entry)), made.currency
    beside = [
        f"{leg.account} {format(leg.units.number, 'f')} {leg.units.currency} {{COST {currency}}}"
        for leg in made.unstated
    ]
    if made.blank is not None:
        spent = made.blank.split(":", 1)[0] == proposal.expenses
        beside.append(f"{made.blank} {'FEE' if spent else 'PROCEEDS'} {currency}")
    return _sale_hint(
        written,
        made.unnamed,
        partial(proposal.sale_lots, written),
        income=proposal.income,
        prices=[f"@ PRICE {currency}"] * len(made.unnamed),
        beside=beside,
        what=sold_for(proposal, entry),
    )


def corporate_action(proposal: Proposal, entry: Any) -> _CarriedCost | None:
    """The corporate action a transaction the write adds may be as well as a sale, by what its accounts hold
    before it (w1/705), less what refused rows before it take (w1/775)."""
    if not (proposal.appended_costs or proposal.appended_moves) or not proposal.own(entry):
        return None
    written = proposal.typed_entry(entry)
    if written is None:
        return None

    def read(held: Callable[[Any, str, str], Any]) -> _CarriedCost | None:
        return _carried_cost(
            written,
            partial(held, written),
            lambda account, currency: any(lot.units.number < 0 for lot in proposal.holding(written, account, currency)),
            proposal.booking,
            income=proposal.income,
            expenses=proposal.expenses,
            money=partial(_is_money, proposal, entry),
        )

    action = read(proposal.told.left)
    if action is None or action.price:  # with a price, the sale form names lots, and says whose it allows for
        return action
    taken = proposal.told.taken(written, {(leg.account, leg.units.currency) for leg in action.gives})
    if taken and ((alone := read(proposal.holding)) is None or alone.hint != action.hint):
        return replace(action, hint=f"{action.hint} This allows for {taken} first.")
    return action


def filled_leg(proposal: Proposal, entry: Any, posting: Any) -> tuple[str, str, str]:
    """A leg with neither a cost nor a price whose units Beancount filled into a leg written without an amount,
    as written, what that did, and the sale form worked from the cash or the purchase form (w1/457).

    Several of them in one entry share the money, so each has all of them in its sale form (w1/797)."""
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
    income = proposal.income
    currency = proposal.operating
    if units.number > 0:
        return leg, tail, bare_purchase(proposal, entry, posting)
    # The leg Beancount filled is the gains leg when it is income or named for
    # it, and otherwise the cash, which needs the proceeds written.
    bare = _bare_reductions(entry.postings)
    sales = [leg for leg in bare if leg is posting or _meta_location(leg) in proposal.given_up]
    gains = untaken_gains.takes_the_rest(proposal, filled)
    hint = expense or _sale_hint(
        entry,
        sales,
        partial(proposal.sale_lots, entry),
        income=income,
        currency=currency,
        gains=filled.account if gains else None,
        cash=None if gains else filled.account,
        fetched=proposal.fetched(entry, sales),
        what=sold_for(proposal, entry, posting),
    )
    fills = sum(bool((other.meta or {}).get("__automatic__")) for other in entry.postings)
    if fills == 1 and filled.account.split(":", 1)[0] == proposal.assets:
        # With no cash stated, it reads as a transfer just as well (w1/696).
        lots = proposal.free_lots(entry, posting)
        covered = sum(lot.units.number for lot in lots) >= -units.number
        # Where refused rows before it leave too few, the hint says so (w1/775).
        if covered or not proposal.told.taken(entry, {(posting.account, units.currency)}):
            moved = _lots_taken(posting.account, lots, -units.number, proposal.booking(posting.account))
            legs = _move_legs(moved, [(filled.account, -units.number)])
            hint += " " + _transfer_form(legs, f" to {filled.account} instead")
    if (action := corporate_action(proposal, entry)) is not None:
        hint += " " + action.hint
    if parts := made_from_several(proposal, entry):
        tail = _FILLED_PARTS.format(
            currency=units.currency,
            account=posting.account,
            filled=filled.account,
            units=f"{format(took, 'f')} {units.currency}",
        )
        return leg, tail, " ".join(parts)
    return leg, tail, " ".join(or_made(proposal, entry, [hint]))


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
    income = proposal.income
    unfilled = [other for other in entry.postings if not isinstance(getattr(other.units, "number", None), Decimal)]
    prices = []
    currency = proposal.operating
    if posting.price is not None:
        sign, total, currency = proposal.written_price(posting)
        prices = [f"{sign} {format(total, 'f')} {currency}"]
    elif (action := corporate_action(proposal, entry)) is not None and action.price:
        prices, currency = [action.price], action.price.split()[-1]
    if not prices:
        costed_in = _paid_in(entry, [posting], income, currency, proposal.fetched(entry, [posting]))
    else:
        costed_in = currency
    if costed_in in proposal.held_at_cost(entry) and costed_in not in _tender(proposal):
        costed_in = proposal.operating  # Goods that come in are no currency that a lot costs in (w1/780).
    takers = [other.account for other in unfilled if untaken_gains.takes_the_rest(proposal, other)]
    return _SaleTerms(
        income=income,
        prices=prices,
        currency=currency,
        costed_in=costed_in,
        gains=next(iter(takers), gains),
        cash=next((other.account for other in unfilled if other.account not in takers), None),
    )


def sale_form(proposal: Proposal, entry: Any, posting: Any, terms: _SaleTerms) -> str:
    """The sale form that reduces what `posting`'s account holds (w1/398)."""
    if not terms.prices and (expense := expensed(proposal, entry, [posting])) is not None:
        return expense
    blank = untaken_gains.Blank()
    if posting.price is not None and terms.cash is not None:
        blank = untaken_gains.blank_of(proposal, entry, [posting])
    return _sale_hint(
        entry,
        [posting],
        partial(proposal.sale_lots, entry),
        income=terms.income,
        currency=terms.currency,
        gains=terms.gains or blank.gains,
        cash=terms.cash,
        paid=blank.paid,
        prices=terms.prices,
        fetched=_fetched_at(proposal, entry, posting, terms.prices),
        what=sold_for(proposal, entry, posting),
    )


def empty_cost_sale(proposal: Proposal, entry: Any, posting: Any, gains: str | None = None) -> list[str]:
    """A `{}` sale booking cannot place: the lot that covers it, or one leg per lot until it is covered, at the
    sale's own price (w1/441).

    STRICT finds it ambiguous among several lots; NONE never fills it from a lot at all (w1/472). A sale larger than
    the holding gets nothing, since no lot it could name would book, and one larger than refused rows before it leave is
    told so (w1/775).
    """
    from beancount.core.data import Booking

    terms = sale_terms(proposal, entry, posting, gains)
    costed_in = terms.costed_in
    booking, lots, others = proposal.held_lots(entry, posting, costed_in)
    found = proposal.sale_lots(entry, posting, costed_in)
    if sum(lot.units.number for lot in lots) < -posting.units.number and not found.allows:
        return []
    if all(lot == "{}" for _, lot in found.legs) and not found.short:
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
            return or_made(proposal, entry, or_corporate_action(proposal, entry, posting, sale))
    return []


def unfilled_sale(proposal: Proposal, metadata: Mapping[str, Any]) -> list[str]:
    """An appended transaction whose currency group had too many numbers to fill, where a `{}` sale left its cost
    one of them: on an account under NONE booking, which books every posting at cost as a new lot, so `{}` never
    takes the cost of one held (w1/472), or on one holding none of the commodity (w1/550).

    Booking drops the group, and upstream names the posting, not the entry, so the transaction is read as written.
    """
    from beancount.core.data import Booking

    entry = proposal.typed_at(metadata) if proposal.appended(metadata) else None
    if entry is None:
        return []
    for posting in entry.postings:
        if (
            _empty_cost(posting)
            and proposal.booking(posting.account) is Booking.NONE
            and (advice := empty_cost_sale(proposal, entry, posting))
        ):
            return or_made(proposal, entry, or_corporate_action(proposal, entry, posting, advice))
    for posting in entry.postings:
        if _open_cost(posting) and (advice := no_lot_sale(proposal, entry, posting)):
            return advice
    return made_from_several(proposal, entry)


def no_lot_sale(proposal: Proposal, entry: Any, posting: Any) -> list[str]:
    """A `{}` sale from an account that holds none of its commodity, under any booking: with nothing to reduce,
    booking reads it as opening a short, whose cost and gains leg are both left to fill, and upstream says only "Too
    many missing numbers" (w1/550).

    Names the accounts that hold the commodity in a lot the sale's price could reduce, and both ways on: sell from
    one of them, or state the short's cost. A lot named by its date, label or currency alone comes first (w1/735),
    and one beside units that come back to the account (w1/737). Where a return is refused before it, it is told to wait
    for that (w1/780).
    """
    commodity = posting.units.currency
    # What the write brings in below the sale is not there for it (w1/800).
    if not proposal.holding(entry, posting.account, commodity, in_order=True).is_empty():
        return []
    if not _empty_cost(posting) or unheld_lots.brings_back(entry, posting):
        missing = no_lot(proposal, entry, entry, unheld_lots.given_up(entry, posting))
        # The errors of an entry are told first of the units that are its own.
        missing = replace(missing, told=own_units_of(proposal, entry) is not None)
        return [f"{missing.lead}. {missing.advice}"]
    terms = sale_terms(proposal, entry, posting)
    sold = -posting.units.number
    quoted = f"{format(posting.units.number, 'f')} {commodity} {{}}"
    hints = [f'{posting.account} holds no {commodity} on {entry.date}, so "{quoted}" has no lot to sell.']
    if waited := proposal.told.brought_back(entry, posting):
        return [f"{hints[0]} It waits for {waited}."]
    holders: dict[str, list[Any]] = {}
    for account, held in sorted(proposal.lot_postings):
        if held == commodity and account != posting.account:
            there = posting._replace(account=account)
            if lots := proposal.held_lots(entry, there, terms.costed_in)[1]:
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
    hints.append(short_form(proposal, entry, [posting]))
    return [" ".join(hints)]


def sold_ahead(proposal: Proposal, metadata: Mapping[str, Any]) -> str:
    """What to say of an appended transaction that leaves the cost of its sale open and stands above what it sells,
    in place of Beancount's words on its missing amounts; empty for any other (w1/800)."""
    entry = proposal.typed_at(metadata)
    for posting in entry.postings if entry is not None else ():
        if (
            _open_cost(posting)
            and proposal.holding(entry, posting.account, posting.units.currency, in_order=True).is_empty()
        ):
            sales = unheld_lots.given_up(entry, posting)
            if below := stands_below(proposal, entry, sales):
                return f"{unheld_lots.lead_text(entry, sales, proposal.options)}. {below}"
    return ""


def stands_below(proposal: Proposal, entry: Any, legs: Sequence[Any], *, named: bool = False) -> str:
    """That what the write brings into the account of `legs` on the day has to stand above the entry that gives it up
    there, where it stands below; empty where nothing does (w1/800).

    Beancount books one date in the order of its lines, and a broker lists the
    newest first. Told that no account holds the units, a user recorded them
    as an opening lot, and had them twice. `named` asks only for the lots that
    the postings name. What covers a short brings nothing in.
    """
    from beancount.core.data import Booking

    account, commodity, options = legs[0].account, legs[0].units.currency, proposal.options
    # NONE booking takes no cost from a lot for a sale that leaves it open (w1/472).
    fills = proposal.booking(account) is not Booking.NONE
    wanted = [terms for leg in legs if (terms := _cost_terms(leg.cost, leg.units))[0] is not None or fills]

    def fits(terms: tuple[Any, ...]) -> bool:
        return any(_lot_matches(own, terms) for own in wanted)

    unbooked = ((other, leg) for other in proposal.unbooked_entries for leg in other.postings if leg.account == account)
    matching, others = list[tuple[Any, Any]](), list[tuple[Any, Any]]()
    for other, leg in [*proposal.lot_postings.get((account, commodity), ()), *unbooked]:
        if other.date != entry.date or not proposal.own(other) or other.meta["lineno"] <= entry.meta["lineno"]:
            continue
        if leg.cost is None or getattr(leg.units, "currency", None) != commodity or unheld_lots._units(leg) <= 0:
            continue
        lot = _cost_terms(leg.cost, leg.units, other.date)
        if lot[0] is None or (leg.price and unheld_lots._books_a_gain(other, _at_cost(leg, lot[0]), options)):
            continue
        (matching if fits(lot) else others).append((other, leg))
    found = sorted(matching or ([] if named else others), key=lambda item: item[0].meta["lineno"])
    if not found:
        return ""

    rows = {id(other): called(proposal, other) for other, _ in found}
    names = unheld_lots._some(list(rows.values()))
    brought = sum((leg.units.number for _, leg in found), Decimal(0))
    units = f"{format(brought, 'f')} {commodity}"
    if not matching:
        units = unheld_lots._some(
            [f"{format(leg.units.number, 'f')} {commodity} {unheld_lots.typed_cost(leg.cost)}" for _, leg in found]
        )
    brings, has = ("brings", "it has") if len(rows) == 1 else ("bring", "they have")
    sale = unheld_lots._deed(entry, legs, options)[0]
    above = f"{names[0].upper()}{names[1:]} {brings} {units} into {account} on the same day: {has} to stand above"
    if not matching:
        return f"{above} the {sale}, which has to name {'that lot' if len(found) == 1 else 'one of these lots'}."
    ahead = _positive_lots(proposal.holding(entry, account, commodity, in_order=True))
    held = sum((lot.units.number for lot in ahead if fits(_cost_terms(lot.cost, lot.units))), Decimal(0))
    missing = -sum(leg.units.number for leg in legs) - held - brought
    correct = f" Even so {format(missing, 'f')} {commodity} are missing: correct the units." if missing > 0 else ""
    return f"{above} the {sale}.{correct}"


def sold_above(proposal: Proposal, entry: Any, commodity: str) -> list[str]:
    """The sales of the write that stand above a purchase of their day, which Beancount refuses because one above it
    covers a part of the short that they opened (w1/800). A sale that is refused itself says so."""
    refused = {_meta_location(error.entry) for error in proposal.errors if isinstance(error, unheld_lots.UnheldLot)}
    hints = []
    for account in dict.fromkeys(leg.account for leg in entry.postings if leg.cost is not None):
        sales: dict[int, tuple[Any, list[Any]]] = {}
        for other, leg in proposal.lot_postings.get((account, commodity), ()):
            if (
                (other.date, proposal.own(other)) == (entry.date, True)
                and other.meta["lineno"] < entry.meta["lineno"]
                and _meta_location(other) not in refused
                and unheld_lots._units(leg) < 0
                and unheld_lots._books_a_gain(other, leg, proposal.options)
            ):
                sales.setdefault(id(other), (other, []))[1].append(leg)
        for other, legs in sales.values():
            if below := stands_below(proposal, other, legs, named=True):
                name = called(proposal, other)
                hints.append(f"{name[0].upper()}{name[1:]} opened a short of what it sells. {below}")
    return hints


def _at_cost(leg: Any, number: Decimal) -> Any:
    """A posting with the cost of one of its units stated, whichever way it is typed."""
    from beancount.core.position import Cost

    return leg._replace(cost=Cost(number, leg.cost.currency, leg.cost.date, leg.cost.label))


def short_form(proposal: Proposal, entry: Any, sales: Sequence[Any]) -> str:
    """How to open the short on purpose that sales from an account holding none of the commodity would be.

    A short is opened at the price it sells for: its cost is that price, or the proceeds per unit, and it books no
    gain. Other income of that day stays (w1/797).
    """
    legs = []
    fetched = proposal.fetched(entry, sales)
    gains = None if fetched.is_shared else fetched.gains
    sold = -sum(posting.units.number for posting in sales)
    priced = any(posting.price is not None for posting in sales)
    for posting in sales:
        terms = sale_terms(proposal, entry, posting, gains)
        cost = f"COST {terms.costed_in or 'CURRENCY'}"
        if terms.prices:
            sign, number, currency = terms.prices[0].split()
            cost = f"{{{number} {currency}}}" if sign == "@@" else f"{number} {currency}"
        elif terms.costed_in and not priced:
            stated = fetched.total if fetched.currency == terms.costed_in else None
            per_unit = _exact_quotient(stated, sold) if stated is not None and stated > 0 else None
            if per_unit is not None:
                cost = f"{format(per_unit, 'f')} {terms.costed_in}"
        units = f"{format(posting.units.number, 'f')} {posting.units.currency}"
        legs.append(shlex.quote(" ".join([posting.account, units, f"{{{cost}}}", *terms.prices])))
    dropped = f" and leave out {gains}, since opening a short books no gain" if gains else ""
    return f"To open a short in {sales[0].account} on purpose, state its cost{dropped}: {' and '.join(legs)}."


def called(proposal: Proposal, entry: Any) -> str:
    """What a transaction is called: `row 2 of this batch "Sell"`, or by its place in the ledger."""
    title = "".join(f' "{text}"' for text in (entry.payee, entry.narration) if text)
    if not proposal.own(entry):
        return f"the transaction at {_location(entry, proposal.filenames)}{title} dated {entry.date}"
    row = proposal.row(entry.meta["lineno"])
    return f"{row.row if row is not None else 'the proposed transaction'}{title}"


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
        called=partial(called, proposal),
        unbooked_entries=proposal.unbooked_entries,
        booking=proposal.booking,
        allows=lambda account, currency: currency in (proposal.listed_currencies.get(account) or (currency,)),
        price=proposal.written_price,
        sale_form=lambda entry, sale, gains: sale_form(proposal, entry, sale, sale_terms(proposal, entry, sale, gains)),
        short_form=partial(short_form, proposal),
        fetched=proposal.fetched,
        unbooked=unbooked,
        below=partial(stands_below, proposal),
    )
    return unheld_lots.NoLot(books, entry, typed, legs, booked)


def no_short(proposal: Proposal, found: unopened_shorts.Unopened) -> str:
    """What a posting is told that closes a short its account does not have, in a write that is refused (w1/791)."""
    return unopened_shorts.advice(found, partial(called, proposal), proposal.written_price, is_written=False)


def repriced(proposal: Proposal, entry: Any, posting: Any) -> str | None:
    """What a sale only its price's currency keeps from its lot is told (w1/707)."""
    booking, lots, _ = proposal.held_lots(entry, posting, None)
    lots = _lots_less(lots, proposal.named_beside(entry, posting, lots))
    what = sold_for(proposal, entry, posting)
    advice = _foreign_price_advice(posting, lots, booking, what)
    if advice is None or not _empty_cost(posting):
        return advice
    found = proposal.sale_lots(entry, posting, None)  # what refused rows before it leave (w1/775)
    if not found.allows:
        return found.short or advice
    return f"{_foreign_price_advice(posting, proposal.free_lots(entry, posting), booking, what)} {found.allows}"


def priced_in_another_currency(proposal: Proposal, error: Any, message: str) -> tuple[str, str] | None:
    """A posting no lot matches only for its price's currency, worded so with the lots held, and its advice:
    upstream says no position matches and lists the lot that does (w1/707)."""
    entry, posting = error.entry, unmatched_posting(error)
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
            leg, purchase = uncosted_purchase(proposal, prior, posting)
            hints.append(
                f"The {currency} with no cost basis in {account} comes from {_location(posting, proposal.filenames)}, "
                f"{shlex.quote(leg)}: a price alone recorded those units beside the lot, where a sale at cost "
                f"cannot reduce them. Rewrite that leg there, then retry. {purchase}"
            )
    return hints


def empty_cost_shorts(proposal: Proposal) -> Iterator[tuple[Any, Any, Any]]:
    """The `{}` sales the write adds on an account under NONE booking that opened a short beside its lots (w1/473):
    each one's transaction as loaded and as written, and its posting as written."""
    from beancount.core.data import Booking
    from beancount.core.position import Cost

    for entry in proposal.own_transactions if proposal.appended_costs else ():
        written = proposal.typed_entry(entry)
        for posting in written.postings if written is not None else ():
            if not _empty_cost(posting) or proposal.booking(posting.account) is not Booking.NONE:
                continue
            at = posting.meta["lineno"]
            for booked in entry.postings:
                if isinstance(booked.cost, Cost) and (booked.meta or {}).get("lineno") == at:
                    lots = proposal.held_lots(entry, booked, booked.cost.currency)[1]
                    if not any(lot.cost == booked.cost and lot.units.number >= -booked.units.number for lot in lots):
                        yield entry, written, posting
                    break


class TakenBack(NamedTuple):
    """What a transaction is told that takes goods back into stock and does not say what they cost (w1/777)."""

    lots: Sequence[MovedLot]  # those that the goods left, with units below zero
    named: Mapping[str, list[str]]  # by commodity, the postings that name them, with who took the goods out
    short: Mapping[str, str]  # by commodity, that fewer were sold than come back
    also: str  # the posting that takes their cost, where the entry has none or another cost in it
    purchase: str  # what to write for goods that are bought, where that may be meant
    unpaid: bool  # whether income is given back or other goods go out for them, so that they are not bought


@dataclass(frozen=True)
class _Reversal:
    """A transaction, as written, that may be an earlier one turned round: a customer's return, or goods found again."""

    entry: Any
    goods: list[Any]  # the postings that take units in and do not say what they cost
    income: dict[str, Decimal]  # what is given back of it, by account
    expenses: dict[str, Decimal | None]  # what is taken back, by account; None where Beancount is to fill it in
    rest: dict[str, Decimal] | None  # what the postings with an amount leave over beside the goods
    swap: bool  # whether other goods go out for them, whose cost the expense has as well (w1/778)
    in_kind: str = ""  # an expense that gives the goods themselves back, `-2 MUG`, and not what they cost
    worth: tuple[Decimal, str] | None = None  # what goods are booked at that the load worked the cost out for
    earned: Mapping[str, Decimal | None] = field(default_factory=dict)  # all that it books as income, by account
    given: tuple[MovedLot, ...] | None = None  # what it sells itself of lots, where that is asked of it (w1/781)

    @cached_property
    def lines(self) -> set[int]:
        return {leg.meta["lineno"] for leg in self.goods}

    @cached_property
    def refund(self) -> Decimal:
        return sum(self.income.values(), Decimal(0))

    @cached_property
    def price(self) -> tuple[Decimal, Decimal]:
        """What is given back, and for how many units. Where one article is sold and taken back and only what that
        leaves is booked, the price is that of the units it leaves."""
        given, earned = self.given or (), [number for number in self.earned.values() if number]
        back = sum((leg.units.number for leg in self.goods), Decimal(0))
        # A sale and a return at one price, in one account, come to nothing there: booked apart as well (w1/783).
        apart = self.refund and min(earned, default=-1) < 0
        if apart or not given or {lot.currency for lot in given} != {leg.units.currency for leg in self.goods}:
            return self.refund, back
        return -sum(earned, Decimal(0)), sum((lot.units for lot in given), -back)

    @cached_property
    def stated(self) -> Decimal:
        """What the goods cost, where the expenses that are taken back say it."""
        return -sum(filter(None, self.expenses.values()), Decimal(0))

    @cached_property
    def even(self) -> bool:
        """Whether nothing is left but the goods and what they cost: no money that would pay for them."""
        return self.rest is not None and all(number == -self.stated for number in self.rest.values())


@dataclass
class _Outgoing:
    """Units of a lot that an earlier entry took out of an account, less those that came back since."""

    units: Decimal
    cost: Any
    by: str
    spent: str  # the expense that took what the goods cost
    earned: Collection[str]  # the income accounts that a sale of them booked to
    sold: bool
    at_the_price: bool  # the one that is given back for each unit
    own: bool = False  # by the transaction itself that takes units back


def came_back(proposal: Proposal, entry: Any, commodity: str | None = None) -> list[str]:
    """What one of the write's transactions is told of the goods that it takes back into stock, all or those of a
    `commodity`: the lot that they left, or that fewer were sold."""
    if (back := taken_back(proposal, entry)) is None:
        return []
    named = [text for name, texts in back.named.items() if commodity in (None, name) for text in texts]
    said = [text for name, text in back.short.items() if commodity in (None, name)]
    if named:
        said.insert(0, _back_to_their_lots(named, back.also))
    return said


def _back_to_their_lots(
    named: Sequence[str], also: str = "", lead: str = "Units that come back take the cost and date of the lot they left"
) -> str:
    """The postings that put goods back in the lots they left, and what else has to change for them."""
    beside = f", and {also}" if also else ""
    return f"{lead}: {_listed(named)}{beside}."


def or_came_back(proposal: Proposal, entry: Any, commodity: str, purchase: str) -> str:
    """The same before the form of a `purchase`, or in its place for a refund or a swap: that leaves nothing to pay for
    the goods with, and the form would carry them at the price that was given back."""
    if (back := taken_back(proposal, entry)) is None:
        return purchase
    if back.unpaid and commodity in (*back.named, *back.short):
        purchase = back.purchase if commodity in back.short else ""
    return " ".join(filter(None, [*came_back(proposal, entry, commodity), purchase]))


def unfilled_return(proposal: Proposal, entry: Any) -> list[str]:
    """The same where the cost was left for Beancount to fill, as `{}` or a date alone."""
    if (back := taken_back(proposal, entry)) is None:
        return []
    said = ["Beancount takes a cost from a lot only for units that leave it.", *came_back(proposal, entry)]
    return [" ".join([*said, *filter(None, [back.purchase])])]


def at_no_currency(proposal: Proposal, entry: Any, posting: Any) -> str:
    """What units taken in at a cost with no currency are told, where they may have come back or be made of others."""
    commodity, back = posting.units.currency, taken_back(proposal, entry)
    if back is not None and commodity in (*back.named, *back.short):
        return or_came_back(proposal, entry, commodity, back.purchase)
    return " ".join(or_made(proposal, entry, []))


def taken_back(proposal: Proposal, entry: Any) -> TakenBack | None:
    """What one of the write's transactions is told if it turns an earlier one round; None where it is no such."""
    if (reversal := _reversal(proposal, entry)) is None:
        return None
    line, told = reversal.entry.meta["lineno"], proposal.told.backs
    if line not in told:
        told[line] = _taken_back(proposal, reversal)
    return told[line]


class Misplaced(NamedTuple):
    """Goods that one of the write's transactions takes back and that the load booked in no lot they left: with no
    cost, or at one that Beancount worked out from the other postings (w1/780)."""

    told: Sequence[tuple[Any, str, str]]  # each such posting as loaded, what it does, and what to write
    refused: bool  # else it is written with a warning, since the goods may be new
    lots: Sequence[MovedLot]  # those that the goods left, with units below zero


class MarketDay(NamedTuple):
    """What a transaction is told that sells goods and takes others back at a cost with no date (w1/781)."""

    said: str
    either: bool  # whether it may move a lot as well, so that it is told that too
    lots: Sequence[MovedLot]  # what it takes of each lot, and below zero what it puts back
    lines: Collection[int]  # those of the postings that take the goods back


def all_misplaced(proposal: Proposal) -> Iterator[tuple[Any, Misplaced]]:
    """The transactions the write adds that take such goods back; none for an update, whose entries are not new."""
    for entry in proposal.own_transactions if proposal.told.active else ():
        if (goods := misplaced(proposal, entry)) is not None:
            yield entry, goods


def misplaced(proposal: Proposal, entry: Any) -> Misplaced | None:
    """What one of the write's own transactions, as loaded, is told of the goods that it takes back; None for
    nothing."""
    line, told = entry.meta["lineno"], proposal.told.misplaced
    if line not in told:
        back = _booked_back(proposal, entry)
        came = [] if back is None else [leg for leg in _in_no_lot(proposal, entry) if leg.meta["lineno"] in back.lines]
        legs = [leg for leg in came if _had_lots(proposal, entry, leg)]
        told[line] = _misplaced(proposal, entry, back, legs) if back is not None and legs else None
    return told[line]


def _misplaced(proposal: Proposal, entry: Any, back: _Reversal, legs: Sequence[Any]) -> Misplaced | None:
    found, loose = _lots_left(proposal, back), any(_sold_loose(proposal, entry, leg) for leg in legs)
    credited = {account for out in found.used for account in out.earned}
    if not (_settled(back) or _bare(legs)) and credited.isdisjoint(back.income):
        return None  # Something else in it pays for them.
    if found.short:
        if loose or not back.refund:
            return None  # Nobody took them out of a lot, and nothing says that a sale is missing.
        known = [leg.cost is not None and leg.cost[:2] in _costs_had(proposal, entry, leg) for leg in legs]
        return _told_misplaced(proposal, back, found, legs, refused=_settled(back) and not all(known))
    fits = _fits(back, found)
    if fits and [leg.cost for leg in legs] == [lot.cost for lot in found.lots]:
        return None
    also = "" if fits else _to_fill_in(proposal, back, found)
    dated = fits and all(leg.cost is not None for leg in legs)  # only the date is another one
    refused = not (loose or dated or also is None) and _only_a_return(proposal, back, legs)
    return _told_misplaced(proposal, back, found, legs, refused, also or "")


def _fits(back: _Reversal, found: _Found) -> bool:
    """Whether the load booked the goods of `back` at what the lots that they left cost."""
    number, currency = cast(tuple[Decimal, str], back.worth)
    return _rounds_to(found.cost, number) and found.currencies == {currency}


def _told_misplaced(
    proposal: Proposal, back: _Reversal, found: _Found, legs: Sequence[Any], refused: bool, also: str = ""
) -> Misplaced:
    told = []
    for leg in legs:
        commodity, cost = leg.units.currency, "" if leg.cost is None else own_units.about(leg.cost)
        if refused:
            how = "with neither a cost nor a price" if leg.price is None else "for a price alone"
            does = (_BACK_AT_WHAT_IS_LEFT if cost else _BACK_WITH_NO_COST).format(
                currency=commodity, how=how, cost=cost
            )
        else:
            does = f"opens a new lot, {{{cost}}}" if cost else "is written with no cost"
            does += "." if found.short else ", which is right only for units that are new."
        lots, short = found.named.get(commodity), found.short.get(commodity)
        hints = [_back_to_their_lots(lots, also)] if lots else []
        hints += [short] if short else []
        if refused and (short or not (back.refund or back.swap)):
            hints.append(_at_open_cost(proposal, [leg]))
        told.append((leg, does, " ".join(hints)))
    return Misplaced(told, refused, found.lots)


def _in_no_lot(proposal: Proposal, entry: Any) -> list[Any]:
    """The postings of a loaded transaction that take units of what their account has had at cost in with none, or at
    one that the load worked out, but for those that are refused already."""
    return [
        leg
        for leg in entry.postings
        if (_number(leg) or 0) > 0
        and (leg.cost is None) is not bool((leg.meta or {}).get("__automatic__"))
        and (leg.account, leg.units.currency) in proposal.lot_postings
        and _meta_location(leg) not in proposal.taken_in
    ]


def _booked_back(proposal: Proposal, entry: Any) -> _Reversal | None:
    """One of the write's own transactions, as loaded, that may be an earlier one turned round and has goods in no lot
    that they left; None for any other, and for one with an error, which is answered as that is."""
    if not (legs := _in_no_lot(proposal, entry)) or entry.meta["lineno"] in proposal.failed:
        return None
    if (written := proposal.typed_entry(entry)) is None:
        return None
    back = _read_back(proposal, _with_money(proposal, written, entry))
    if back is None or not (back.refund or back.expenses or back.swap):
        return None
    number, currency = _worth(entry, back.lines)
    # With neither a cost nor a price they count for nothing in the load, and only the expenses say what they cost.
    return replace(back, worth=(back.stated if _bare(legs) else number, currency))


def _bare(legs: Iterable[Any]) -> bool:
    """Whether postings have neither a cost nor a price."""
    return all(leg.cost is None and leg.price is None for leg in legs)


def _with_money(proposal: Proposal, written: Any, booked: Any) -> Any:
    """`written` with the money that the load filled in for a posting with no amount, unless it is an expense, which is
    left to take what the goods cost."""
    goods = {
        leg.units.currency for leg in booked.postings if (leg.account, leg.units.currency) in proposal.lot_postings
    }
    fills: dict[int, list[Any]] = {}
    for leg in booked.postings:
        if leg.cost is None and (leg.meta or {}).get("__automatic__") and leg.units.currency not in goods:
            fills.setdefault(leg.meta["lineno"], []).append(leg.units)

    def filled(leg: Any) -> Any:
        if _number(leg) is not None or leg.account.split(":", 1)[0] == proposal.expenses:
            return leg
        units = fills.get(leg.meta["lineno"], [])
        return leg._replace(units=units[0]) if len(units) == 1 else leg

    return written._replace(postings=[filled(leg) for leg in written.postings])


def _worth(entry: Any, goods: Collection[int]) -> tuple[Decimal, str]:
    """What a loaded transaction books the postings at the lines `goods` at, by the money in the others."""
    from beancount.core.convert import get_weight

    others = [leg for leg in entry.postings if (leg.meta or {}).get("lineno") not in goods]
    booked = {leg.units.currency for leg in entry.postings if (leg.meta or {}).get("lineno") in goods}
    worth: dict[str, Decimal] = {}
    for leg in others:
        weight = get_weight(leg)  # type: ignore[no-untyped-call]
        if weight.currency not in booked:
            worth[weight.currency] = worth.get(weight.currency, Decimal(0)) - weight.number
    digits = [_exponent(leg.units.number) for leg in others if leg.cost is None and leg.price is None]
    currency = max(worth, key=lambda currency: abs(worth[currency]), default="")
    return _to_places(worth.get(currency, Decimal(0)), min([-2, *digits])), currency


def _had_lots(proposal: Proposal, entry: Any, leg: Any) -> bool:
    """Whether the account of a posting had lots of its commodity before `entry`, and is not short of it."""
    short = any(lot.units.number < 0 for lot in proposal.holding(entry, leg.account, leg.units.currency))
    return not short and bool(_costs_had(proposal, entry, leg))


def _costs_had(proposal: Proposal, entry: Any, leg: Any) -> set[tuple[Decimal, str]]:
    """What the lots cost that the account of a posting had of its commodity before `entry`."""
    place = _meta_location(entry)
    return {
        moved.cost[:2]
        for prior, moved in proposal.lot_postings[leg.account, leg.units.currency]
        if prior.date <= entry.date and _meta_location(prior) != place
    }


def _sold_loose(proposal: Proposal, entry: Any, leg: Any) -> bool:
    """Whether units of a posting's commodity left its account with no cost before `entry`, as those that come back
    may have. A refused row that says so is to name their lot."""
    place = _meta_location(entry)
    return any(
        out.units.number < 0
        and prior.date <= entry.date
        and _meta_location(prior) != place
        and _meta_location(out) not in proposal.given_up
        and not (proposal.own(prior) and prior.meta["lineno"] in proposal.failed)
        for prior, out in proposal.uncosted_postings.get((leg.account, leg.units.currency), ())
    )


def _taking(back: _Reversal) -> list[str]:
    """The expenses whose amount is all that the others leave over beside the goods: what they cost, as typed."""
    return [name for name, number in back.expenses.items() if number and [number] == [*(back.rest or {}).values()]]


def _settled(back: _Reversal) -> bool:
    """Whether nothing in a transaction that balances pays for the goods that come in."""
    return back.even or bool(_taking(back))


def _only_a_return(proposal: Proposal, back: _Reversal, legs: Sequence[Any]) -> bool:
    """Whether a booked transaction can only be an earlier one turned round.

    With no income given back and no goods going out, the units may be new, valued on purpose, or a coin that a fee was
    paid back in, unless they have neither a cost nor a price and the ledger prices no such units (w1/780).
    """
    from beancount.core.data import Booking

    if not _settled(back) or back.refund or back.swap:
        return _settled(back)
    priced = proposal.quoted | {*_tender(proposal)}
    return _bare(legs) and all(
        leg.units.currency not in priced and proposal.booking(leg.account) is not Booking.NONE for leg in legs
    )


def _to_fill_in(proposal: Proposal, back: _Reversal, found: _Found) -> str | None:
    """What else a transaction that balances changes once its goods have the cost of their lots: the posting that takes
    it, with no amount, or its new amount where another posting has none. It is empty where the expense has none, and
    None where nothing says which one it is."""
    if None in back.expenses.values() and not back.in_kind:
        return ""
    if (account := back.in_kind or _taker(back, found)) is None:
        return None
    worth, _ = cast(tuple[Decimal, str], back.worth)
    before = back.expenses.get(account) or back.income.get(account) or Decimal(0)
    left = _to_places(before + worth - found.cost, min(_exponent(worth), -2))
    return _taking_the_rest(proposal, back, found, account, left)


def _taker(back: _Reversal, found: _Found) -> str | None:
    """The account that takes what goods cost where nothing else pays for them: the expense that the entry has for it,
    that of the sale or, where a sale booked only its margin, the income given back (w1/780)."""
    spent = _spent(found)
    if taking := _taking(back):
        return taking[0]
    if back.rest:
        return None
    earned = [name for name in back.income if any(name in out.earned for out in found.used)] or [*back.income]
    return spent or (earned[0] if len(earned) == 1 else None)


def _spent(found: _Found) -> str:
    """The expense that took what the goods cost when they left, or nothing."""
    return next((out.spent for out in found.used if out.spent), "")


def _taking_the_rest(proposal: Proposal, back: _Reversal, found: _Found, account: str, number: Decimal) -> str | None:
    """A posting to `account` with no amount or, where the entry has another such, with the `number` that is left."""
    typed = cast(Any, proposal.typed_entry(back.entry))
    if all(_number(leg) is not None for leg in typed.postings):
        return f"'{account}' with no amount"
    if len(found.currencies) != 1:
        return None
    return f"'{account} {format(number, 'f')} {next(iter(found.currencies))}'"


def _number(posting: Any) -> Decimal | None:
    number = getattr(posting.units, "number", None)
    return number if isinstance(number, Decimal) else None


def _booked_under(root: str, entry: Any) -> dict[str, Decimal | None]:
    """What `entry` books to each account of a root, None where it leaves that to Beancount."""
    booked: dict[str, Decimal | None] = {}
    for leg in entry.postings:
        if leg.cost is None and leg.account.split(":", 1)[0] == root:
            number, before = _number(leg), booked.get(leg.account, Decimal(0))
            booked[leg.account] = None if number is None or before is None else before + number
    return booked


def _reversal(proposal: Proposal, entry: Any) -> _Reversal | None:
    """One of the write's transactions read so; None for a purchase, or where it gives other goods up and has no income
    beside them, as an exchange."""
    if not proposal.own(entry) or (written := proposal.typed_entry(entry)) is None:
        return None  # As loaded, an expense left blank may hold the goods themselves.
    back = _read_back(proposal, written)
    # Beside money that they may have been bought for, only `{}` says that they are not new.
    return back if back is not None and (back.even or all(leg.cost is not None for leg in back.goods)) else None


def _read_back(proposal: Proposal, written: Any, undated: Collection[int] = ()) -> _Reversal | None:
    """What a transaction as written takes back, if anything. The postings at the lines `undated` count as well, whose
    cost may be typed, and beside them it needs no income (w1/781)."""
    goods, others, income, swap, in_kind = [], [], dict[str, Decimal](), False, ""
    for leg in written.postings:
        root, number = leg.account.split(":", 1)[0], _number(leg)
        if number is None or number < 0:
            if number is not None and (leg.cost or not _is_money(proposal, written, leg.units.currency)):
                if root == proposal.expenses and leg.cost is None:
                    in_kind = leg.account
                else:
                    swap = True
                continue
        elif number and (leg.cost is None or _stated_cost(leg) is None or leg.meta["lineno"] in undated):
            if (leg.account, leg.units.currency) in proposal.lot_postings:
                goods.append(leg)
                continue
            if root == proposal.income:
                income[leg.account] = income.get(leg.account, Decimal(0)) + number
        if number is not None and leg.cost is None:
            others.append(leg)
    earned = _booked_under(proposal.income, written)
    if not goods or (swap and not earned and not undated):
        return None
    spent = _booked_under(proposal.expenses, written) | ({in_kind: None} if in_kind else {})
    expenses = {account: number for account, number in spent.items() if number is None or number < 0 or swap}
    return _Reversal(written, goods, income, expenses, _left_over(others), swap, in_kind, earned=earned)


class _Found(NamedTuple):
    """The lots that goods left which come back."""

    lots: list[MovedLot]  # with units below zero
    used: list[_Outgoing]  # what took them out
    named: dict[str, list[str]]  # as `TakenBack` has them
    short: dict[str, str]
    out: list[_Outgoing]  # all that took such units out, also where every one of them is back
    lacking: list[int]  # the lines of the postings that take back more than those did

    @property
    def cost(self) -> Decimal:
        return -sum((lot.units * lot.cost.number for lot in self.lots), Decimal(0))

    @property
    def currencies(self) -> set[str]:
        return {lot.cost.currency for lot in self.lots}


def _lots_left(proposal: Proposal, back: _Reversal) -> _Found:
    """The lots that the goods of `back` left, or that fewer were sold than come back."""
    outgoing: dict[tuple[str, str], list[_Outgoing]] = {}
    found_lots = _Found([], [], {}, {}, [], [])
    lots, used, named, short, out, lacking = found_lots
    for leg in back.goods:
        key = account, commodity = leg.account, leg.units.currency
        if key not in outgoing:
            outgoing[key] = _outgoing(proposal, back, *key)
            out += outgoing[key]
        returned, taken = leg.units.number, _taken(leg.units.number, _meant(back, leg, outgoing[key]))
        found = sum((units for units, _ in taken), Decimal(0))
        used += [by for _, by in taken]
        if found < returned:
            lacking.append(leg.meta["lineno"])
            short[commodity] = (
                f"By {back.entry.date}, {format(found, 'f') if found else 'none'} of the {commodity} sold from "
                f"{account} {'is' if found == 1 else 'are'} still out, and this entry returns {format(returned, 'f')}: "
                "correct the units or the date, or record the sale that is missing first."
            )
            continue
        there = _netted(MovedLot(account, -units, commodity, by.cost) for units, by in taken)
        lots += there
        forms = [shlex.quote(f"{account} {format(-lot.units, 'f')} {commodity} {lot.spec}") for lot in there]
        names = list(dict.fromkeys(by.by for _, by in taken))
        named.setdefault(commodity, []).append(f"{_listed(forms)} for those that {_listed(names)}")
    return found_lots


def _taken_back(proposal: Proposal, back: _Reversal) -> TakenBack | None:
    found = _lots_left(proposal, back)
    also = "" if found.short else _left_blank(proposal, back, found)
    if also is None or (found.short and not back.refund):
        return None  # Other money or a posting with no amount takes the difference, or there was no sale to look for.
    may_be_new = not (back.even or back.stated)
    bought = [leg for leg in back.goods if may_be_new or leg.units.currency in found.short]
    unpaid = back.swap or back.refund > 0
    return TakenBack(found.lots, found.named, found.short, also, _at_open_cost(proposal, bought), unpaid)


def _at_open_cost(proposal: Proposal, bought: Iterable[Any]) -> str:
    """The purchase form for goods whose cost nothing in the entry says; empty for none."""
    paid = f"{{COST {proposal.operating or 'CURRENCY'}}}"
    legs = [f"{leg.account} {format(leg.units.number, 'f')} {leg.units.currency} {paid}" for leg in bought]
    return _purchase_form(legs) if legs else ""


def _meant(back: _Reversal, leg: Any, outgoing: Sequence[_Outgoing]) -> list[_Outgoing]:
    """What went out, first of the lot that a posting names, and then of one that cost what is stated. A cost that is
    typed can be no other lot's."""
    cost = back.stated if back.worth is None else back.worth[0]
    if leg.cost is not None and _stated_cost(leg) is not None:
        outgoing = [out for out in outgoing if _spec_matches(leg, out.cost)]
    meant = {
        lot: (_spec_matches(leg, lot), _rounds_to(leg.units.number * lot.number, cost))
        for lot in {out.cost for out in outgoing}
    }
    return sorted(outgoing, key=lambda out: meant[out.cost], reverse=True)


def _taken(units: Decimal, outgoing: Iterable[_Outgoing]) -> list[tuple[Decimal, _Outgoing]]:
    """Units that come back, of what went out, in its order."""
    taken = []
    for out in outgoing:
        if not units:
            break
        if back := min(units, out.units):
            out.units, units = out.units - back, units - back
            taken.append((back, out))
    return taken


def _rounds_to(exact: Decimal, stated: Decimal) -> bool:
    """Whether an amount is `stated` to its last digit, or to the cent where it is given in whole units."""
    return abs(stated - exact) <= Decimal(1).scaleb(min(_exponent(stated), -2)) / 2


#: The posting that takes what goods cost, where another one has no amount and nothing says what those cost that go out.
_LESS_THESE = "a posting to {} for what the goods that go out cost, less what these do"


def _left_blank(proposal: Proposal, back: _Reversal, found: _Found) -> str | None:
    """The posting that a return leaves to Beancount for the goods that it `found` to fit, or "" where they do as it is;
    None where nothing says which, or another posting has no amount and would take the difference."""
    spent = _spent(found)
    if back.swap:
        if not spent or spent in back.expenses:
            return ""
        if all(_number(leg) is not None for leg in back.entry.postings):
            return f"'{spent}' with no amount"
        return _LESS_THESE.format(spent)
    if back.in_kind:
        return _taking_the_rest(proposal, back, found, back.in_kind, -found.cost)
    if None in back.expenses.values() or _rounds_to(found.cost, back.stated):
        return ""
    if any(_number(leg) is None for leg in back.entry.postings) or (
        spent and back.stated and spent not in back.expenses
    ):
        return None
    account = spent or _taker(back, found)
    return f"'{account}' with no amount" if account else None


def _outgoing(proposal: Proposal, back: _Reversal, account: str, commodity: str) -> list[_Outgoing]:
    """What the entries that `back` may turn round took out of an account and did not come back, the likeliest first,
    and of equal ones the last.

    They are sales, where income is given back, and those that booked what the goods cost in an expense that is taken
    back. So units moved to another account, sent back to the supplier or made into others are none of them. Beside
    goods that go out for more than what comes back, only a sale that booked its cost says that these are goods, and no
    shares bought with what others fetched, unless it is asked what the entry sells of them itself (w1/781).
    """
    refund, returned = back.price
    found: list[_Outgoing] = []
    left: dict[Any, None] = {}  # the lots of those
    for move in _moves_before(proposal, back, account, commodity):
        at_the_price = move.earned * returned == refund * move.units
        goods = bool(move.spent) and not back.earned.keys().isdisjoint(move.credited)
        goods = goods or back.given is not None or (move.own and bool(found))  # as a sale before it says
        sold = move.sold and (back.refund or (back.swap and goods))
        for lot, units in move.gone.items():
            if units > 0 and (sold or move.spent in back.expenses):
                found.append(
                    _Outgoing(units, lot, move.by, move.spent, move.credited, move.sold, at_the_price, move.own)
                )
                left[lot] = None
            elif units < 0:  # As a sale turned round before, these come off the sales first.
                came = left if move.turned_round and lot.date == move.date else ()
                there = {lot, *(cost for cost in came if _dated_anew(cost, lot, move.date))}
                kinds = (move.with_income, not move.with_income)
                _taken(
                    -units, (out for sold in kinds for out in reversed(found) if out.sold is sold and out.cost in there)
                )
    sale = bool(back.refund or back.swap)
    return sorted(reversed(found), key=lambda out: (not out.own, out.sold is sale, out.at_the_price), reverse=True)


def _turned_round(income: Mapping[str, Decimal | None], expenses: Mapping[str, Decimal | None]) -> bool:
    """Whether an entry gives income back or takes an expense back."""
    return any((number or 0) > 0 for number in income.values()) or any(
        (number or 0) < 0 for number in expenses.values()
    )


def _dated_anew(left: Any, lot: Any, day: datetime.date) -> bool:
    """Whether a lot is one that units of the lot `left` opened when they came back on a day: its cost, that date."""
    return bool(lot.date == day and (lot.number, lot.currency) == (left.number, left.currency))


class _Move(NamedTuple):
    """What an entry moved of the lots of one commodity in one account, as those that come back are looked for."""

    date: datetime.date
    by: str  # as a hint says who took them, `"10 mugs" took on 2023-12-20`
    gone: dict[Any, Decimal]  # the units of each lot, as `_gone` has them
    units: Decimal  # and of all the lots that the entry moves
    spent: str  # as `_Outgoing` has it, with the income accounts that it booked to
    credited: Collection[str]
    earned: Decimal
    sold: bool
    with_income: bool
    turned_round: bool
    own: bool = False  # whether it is the entry that is asked about


def _move(proposal: Proposal, entry: Any, lots: Sequence[MovedLot], by: str, account: str, commodity: str) -> _Move:
    income, expenses = _booked_under(proposal.income, entry), _booked_under(proposal.expenses, entry)
    earned = -sum(filter(None, income.values()), Decimal(0))
    cost = sum((lot.units * lot.cost.number for lot in lots), Decimal(0))
    return _Move(
        entry.date,
        by,
        _gone(lots, account, commodity),
        sum((lot.units for lot in lots), Decimal(0)),
        spent=next((name for name, number in expenses.items() if number is None or _rounds_to(cost, number)), ""),
        credited=[name for name, number in income.items() if number is None or number < 0],
        earned=earned,
        sold=earned > 0 or None in income.values(),  # a refused row may leave to Beancount what a sale brought in
        with_income=bool(income),
        turned_round=_turned_round(income, expenses),
    )


#: Who took units that the entry they come back in gives up itself.
_SOLD_HERE = "this transaction sells"


def _moves_booked(proposal: Proposal, account: str, commodity: str) -> list[tuple[Any, _Move]]:
    """Each loaded entry that moves lots of `commodity` in `account`, read once for all the returns of a batch."""
    if (key := (account, commodity)) not in proposal.told.moves_booked:
        priors = {id(prior): prior for prior, _ in proposal.lot_postings[key]}.values()
        proposal.told.moves_booked[key] = [
            (prior, _move(proposal, prior, _costed_lots(prior.postings), _took(prior), *key)) for prior in priors
        ]
    return proposal.told.moves_booked[key]


def _move_told(proposal: Proposal, row: ToldRow, account: str, commodity: str) -> _Move:
    """What a refused row moves of such lots, read once for all the returns after it. The load left out what it is
    refused for, so it is read as written, with the lots that it is told."""
    told, key = proposal.told, ((row.date, row.row, row.line), account, commodity)
    if key not in told.moves_told:
        by = f"{_rows_named([row])} takes"
        told.moves_told[key] = _move(proposal, row.entry, told.moved_by(row), by, account, commodity)
    return told.moves_told[key]


def _took(entry: Any) -> str:
    title = " ".join(f'"{text}"' for text in (entry.payee, entry.narration) if text)
    return f"{title} took on {entry.date}" if title else f"the transaction of {entry.date} took"


def _moves_before(proposal: Proposal, back: _Reversal, account: str, commodity: str) -> list[_Move]:
    """What the entries before that of `back` move of the lots of `commodity` in `account`, and what it does itself."""
    moves, entry, told = [], back.entry, proposal.told
    rows = told.before(entry, {(account, commodity)})
    read_again = {row.line for row in rows}  # as they are told, and not as the load booked them
    opened = told.opened.get((account, commodity), set())
    for prior, move in _moves_booked(proposal, account, commodity):
        own = prior.meta["lineno"] - entry.meta["lineno"] if proposal.own(prior) else -1
        if own == 0:
            # What the load worked a cost out for in the entry itself is what is asked about.
            typed = [leg for leg in prior.postings if not (leg.meta or {}).get("__automatic__")]
            if back.given is None:
                sells = _move(proposal, prior, _costed_lots(typed), _SOLD_HERE, account, commodity)
                moves.append(sells._replace(own=True))
        elif prior.date < entry.date or (prior.date == entry.date and own < 0):
            if proposal.own(prior) and prior.meta["lineno"] in read_again:
                continue
            if not opened.isdisjoint(move.gone):
                move = move._replace(gone=_gone(told.booked_as(prior), account, commodity))
            moves.append(move)
    moves += [_move_told(proposal, row, account, commodity) for row in rows]
    if back.given:
        sells = _move(proposal, entry, back.given, _SOLD_HERE, account, commodity)
        moves.append(sells._replace(own=True, sold=True))  # also where more is paid back than it earns
    return sorted(moves, key=lambda move: move.date)


def _gone(lots: Iterable[MovedLot], account: str, commodity: str) -> dict[Any, Decimal]:
    """The units of each lot of a commodity that an entry takes out of `account` or, below zero, brings into it, but for
    those that it moves from one account to another."""
    own: dict[Any, Decimal] = {}
    everywhere: dict[Any, Decimal] = {}
    for lot in lots:
        if lot.currency == commodity:
            everywhere[lot.cost] = everywhere.get(lot.cost, Decimal(0)) + lot.units
            own[lot.cost] = own.get(lot.cost, Decimal(0)) + (lot.units if lot.account == account else 0)
    return {cost: units for cost, units in own.items() if units * everywhere[cost] > 0}


def _listed(items: Sequence[str]) -> str:
    return f"{', '.join(items[:-1])} and {items[-1]}" if len(items) > 1 else items[0]


#: What the loader says of a transaction that is told which lots to name.
_TOLD_LOTS = re.compile(
    r"Ambiguous matches for |No position matches |Transaction does not balance|Invalid currency |"
    r"Too many missing numbers for currency group |Failed to categorize posting "
)
#: Where a row books among the others: its date, its number and the line it has in the load, or 0 where it is not there.
_Place = tuple[datetime.date, int, int]
#: How many rows a sentence names.
_ROWS_NAMED = 3


class LotsTold:
    """The lots that a write's refused rows are told to take, so that each is given those the ones before it leave.

    Two sales in one file were both told to take the oldest lot, since Beancount books neither, and the file that
    named it twice was refused (w1/775). So the refused rows are read here in the order they would book, each as if
    those before it had taken the lots they are told to. A row that is refused for another reason moves what the load
    booked of it, and one that is told that too few units are left moves nothing.
    """

    def __init__(
        self, proposal: Proposal, market_day: Callable[[Proposal, Sequence[UndatedMove]], MarketDay | None]
    ) -> None:
        self._proposal = proposal
        self._read_day = market_day
        self._days: dict[int, MarketDay | None] = {}  # what that found, by the lines
        self.active = (
            proposal.appended_costs or proposal.appended_moves or proposal.appended_prices or proposal.appended_fills
        )
        #: Each refused row read so far, by its date, number and line, and those that move something of an account.
        self._told: dict[_Place, ToldRow] = {}
        self._rows: dict[tuple[str, str], set[_Place]] = {}
        #: Whose lots the walk over the transfers does not know of: those that a sale takes, or a row left out.
        self._changed: set[tuple[str, str]] = set()
        self._transfers: set[int] = set()  # by their lines
        self._walked = False
        self.backs: dict[int, TakenBack | None] = {}  # what `taken_back` found, by the lines
        self.misplaced: dict[int, Misplaced | None] = {}  # and what `misplaced` did
        self._booked_back: set[int] = set()  # the lines of those that are read for `misplaced` or a market day alone
        self.opened: dict[tuple[str, str], set[Any]] = {}  # the lots that `as_left` leaves out
        self._booked_as: dict[int, Sequence[MovedLot]] = {}  # what `booked_as` found, by the lines
        self.moves_booked: dict[tuple[str, str], list[tuple[Any, _Move]]] = {}  # what `_moves_booked` read
        self.moves_told: dict[tuple[_Place, str, str], _Move] = {}  # and what `_move_told` did
        for row in proposal.absent:
            self._keep(row)
            self._changed |= {(lot.account, lot.currency) for lot in row.lots}

    # What a row is told.

    def left(self, entry: Any, account: str, commodity: str) -> Any:
        """What `account` holds of `commodity` at cost before `entry`, less what the refused rows before it take."""
        from beancount.core.amount import Amount
        from beancount.core.data import Booking
        from beancount.core.inventory import Inventory

        held = self._proposal.holding(entry, account, commodity, in_order=True)
        rows = self.before(entry, {(account, commodity)})
        if not rows:
            return held
        if (key := ("left", account, commodity)) in (read := self._proposal.read(entry)):
            return read[key]
        booking = self._proposal.booking(account)
        # Under a booking that picks lots by itself, a row that booked was given one that a refused row before it takes.
        picks = booking not in (Booking.STRICT, Booking.STRICT_WITH_SIZE, Booking.NONE)
        left = read[key] = Inventory(held)
        for lot in (lot for row in rows for lot in row.lots if (lot.account, lot.currency) == (account, commodity)):
            there = left.get((commodity, lot.cost))
            holds = Decimal(0) if there is None else there.units.number or Decimal(0)
            units = min(lot.units, holds)
            left.add_amount(Amount(-units, commodity), lot.cost)
            if picks and lot.units > units:
                for part in _lots_taken(account, left, lot.units - units, booking):
                    left.add_amount(Amount(-part.units, commodity), part.cost)
        return left

    def left_lots(self, entry: Any, posting: Any) -> list[Any]:
        """The lots of a posting's commodity that `left` has for it, oldest first."""
        return _positive_lots(self.left(entry, posting.account, posting.units.currency))

    def taken(self, entry: Any, accounts: Collection[tuple[str, str]]) -> str:
        """What the refused rows before `entry` move in `accounts`, each given with a commodity, as `the 20 MUG that
        row 1 takes`, or nothing."""
        rows = self.before(entry, accounts)
        said = []
        for sign, verbs in ((1, ("takes", "take")), (-1, ("brings in", "bring in"))):
            units: dict[str, Decimal] = {}
            movers = []
            for row in rows:
                lots = [lot for lot in row.lots if (lot.account, lot.currency) in accounts and lot.units * sign > 0]
                lots = [lot for lot in lots if lot not in self._misbooked(row.line)]
                for lot in lots:
                    units[lot.currency] = units.get(lot.currency, Decimal(0)) + lot.units * sign
                movers += [row] if lots else []
            if movers:
                amounts = " and ".join(f"{format(number, 'f')} {commodity}" for commodity, number in units.items())
                said.append(f"the {amounts} that {_rows_named(movers)} {verbs[len(movers) > 1]}")
        return " and ".join(said)

    def brought_back(self, entry: Any, posting: Any) -> str:
        """What refused rows before `entry` bring back into a posting's account and it has left, as `taken` says it, or
        nothing. Units that come from another account can be sold there as well."""
        account, commodity = key = posting.account, posting.units.currency
        moved = [lot for row in self.before(entry, {key}) for lot in row.lots if lot.currency == commodity]
        if any(lot.account != account for lot in moved) or not self.left_lots(entry, posting):
            return ""
        return self.taken(entry, {key})

    @staticmethod
    def unnamed(booking: Any, lots: Sequence[Any]) -> bool:
        """Whether `{}` was ambiguous among the `lots` held, so that a posting names one even where only it is left."""
        from beancount.core.data import Booking

        return booking in (Booking.STRICT, Booking.STRICT_WITH_SIZE) and len(lots) > 1

    def moved(self, move: _UncostedMove, again: Callable[[_Lots], _UncostedMove | None]) -> _UncostedMove:
        """A refused transfer as it is told, where a sale before it changes what its accounts hold.

        `again` reads it on other lots. It stays refused where they leave it none.
        """
        self._walked = True
        entry, postings, told = move.entry, move.postings, move
        line = entry.meta["lineno"]
        self._settle(entry)
        legs = [leg for leg in (*entry.postings, *postings) if isinstance(getattr(leg.units, "number", None), Decimal)]
        accounts = {(leg.account, leg.units.currency) for leg in legs}
        gives = {(leg.account, leg.units.currency) for leg in legs if leg.units.number < 0}
        if self._changed & accounts and (taken := self.taken(entry, gives)):
            self._changed |= accounts
            if (found := again({key: self.left(entry, *key) for key in accounts})) is None:
                told, postings = replace(move, hint=self._too_few_to_move(move, taken)), ()
            elif found.hint != move.hint:
                unnamed = {(leg.account, leg.units.currency) for leg in legs if _gives_no_lot(leg)}
                taken = self.taken(entry, unnamed) or taken
                told, postings = replace(found, hint=f"{found.hint} This allows for {taken} first."), found.postings
        self._transfers.add(line)
        self._add(entry, self._rewritten(line, postings))
        return told

    def _too_few_to_move(self, move: _UncostedMove, taken: str) -> str:
        """What a transfer is told that the refused rows before it leave no lots, or not the ones that it names."""
        entry, account, commodity = move.entry, move.posting.account, move.posting.units.currency
        numbers = [
            getattr(leg.units, "number", None)
            for leg in entry.postings
            if leg.account == account and getattr(leg.units, "currency", None) == commodity
        ]
        units = -sum((number for number in numbers if isinstance(number, Decimal)), Decimal(0))
        holds = sum((lot.units.number for lot in self.left_lots(entry, move.posting)), Decimal(0))
        if holds < units and (own := self.taken(entry, {(account, commodity)})):
            return _too_few(account, commodity, entry.date, units, holds, after=f" after {own}")
        return f"{move.hint} This does not allow for {taken} first."

    # What a transaction is told that takes units in at a cost with no date beside others that leave.

    @cached_property
    def _redated(self) -> dict[int, list[UndatedMove]]:
        """The postings that do, by the lines of their transactions."""
        proposal = self._proposal
        found: dict[int, list[UndatedMove]] = {}
        for move in proposal.undated[0] if self.active and proposal.appended_costs else ():
            found.setdefault(move.entry, []).append(move)
        return found

    def market_day(self, line: int) -> MarketDay | None:
        """How the transaction at `line` is read that sells some units and takes others back; None for any other."""
        if line not in self._days:
            self._days[line] = self._read_day(self._proposal, self._redated[line]) if line in self._redated else None
        return self._days[line]

    def undated(self) -> list[UndatedMove]:
        """Each of those postings, with the lots that its units left where they may be goods that came back, and
        without goods bought on that day."""
        days = ((move, self.market_day(move.entry)) for moves in self._redated.values() for move in moves)
        return [
            move if day is None else move.taken_back(day.said, day.either)
            for move, day in days
            if day is None or day.either or move.lineno in day.lines
        ]

    # What the rows before it take.

    def rows(self) -> list[ToldRow]:
        """What each refused row of a batch is told to move, for a later load that leaves it out."""
        proposal = self._proposal
        if not self.active or proposal.row(proposal.existing_lines + 1) is None:
            return []
        self._settle()
        told = {
            row.line: row._replace(line=0, lots=self.moved_by(row))
            for row in self._told.values()
            if row.line and row.lots
        }
        for move in self.undated():
            if (row := proposal.row(move.entry)) is not None and not move.back:
                told[move.entry] = ToldRow(move.date, row.number, 0, move.lots, proposal.own_written[move.entry])
        return list(told.values())

    def moved_by(self, row: ToldRow) -> tuple[MovedLot, ...]:
        """All that a refused row is told to move, with what this load booked of it: a load without it does not."""
        if not row.line:
            return row.lots
        return _netted((*row.lots, *self.booked_as(row.entry)))

    def booked_as(self, entry: Any) -> Sequence[MovedLot]:
        """What the load booked one of the write's own transactions to move of lots, `as_left` has it: read once, for
        all the rows after it."""
        if (line := entry.meta["lineno"]) not in self._booked_as:
            self._booked_as[line] = self.as_left(entry, _costed_lots(self._booked(line)))
        return self._booked_as[line]

    def as_left(self, entry: Any, lots: Sequence[MovedLot]) -> Sequence[MovedLot]:
        """The `lots` that the load has one of the write's own transactions move, but for those that are not there.

        For goods that a refused row brings back the load opens a lot, which goes once the row is told the ones that
        they left. What `entry` took of it comes off those that its booking finds then (w1/781).
        """
        from beancount.core.amount import Amount
        from beancount.core.inventory import Inventory

        self._settle(entry)
        gone = [lot for lot in lots if lot.units > 0 and lot.cost in self.opened.get((lot.account, lot.currency), ())]
        found = [lot for lot in lots if lot not in gone]
        for lot in gone:
            left = Inventory(self.left(entry, lot.account, lot.currency))
            for other in found:
                if (other.account, other.currency) == (lot.account, lot.currency):
                    left.add_amount(Amount(-other.units, other.currency), other.cost)
            found += _lots_taken(lot.account, left, lot.units, self._proposal.booking(lot.account))
        return found

    def before(self, entry: Any, accounts: Collection[tuple[str, str]]) -> list[ToldRow]:
        """The refused rows before `entry` that move something in one of `accounts`, in their order."""
        if not self.active or not self._proposal.own(entry):
            return []
        self._settle(entry)
        line = entry.meta["lineno"]
        row = self._proposal.row(line)
        found = {
            (date, number, at)
            for account in accounts
            for date, number, at in self._rows.get(account, ())
            if (date, at or number) < (entry.date, line if at else row.number if row else 0)
        }
        return [self._told[place] for place in sorted(found)]

    def _settle(self, entry: Any = None) -> None:
        """Read the refused sales before `entry`, or all, each with what the refused rows before it leave."""
        if not self._walked:
            self._walked = True
            _ = self._proposal.moves  # each of them is handed to `moved`
        while self._sales and (entry is None or _booked_at(self._sales[0]) < _booked_at(entry)):
            sale = self._sales.popleft()
            lots = self._sold(sale)
            self._changed |= {(lot.account, lot.currency) for lot in lots}
            self._add(sale, lots)

    def _add(self, entry: Any, lots: Iterable[MovedLot]) -> None:
        line = entry.meta["lineno"]
        row = self._proposal.row(line)
        place = entry.date, row.number if row is not None else 0, line
        # A sale beside a transfer is read after it.
        moved = self._told[place].lots if place in self._told else ()
        self._keep(ToldRow(*place, _netted((*moved, *lots)), self._proposal.typed_entry(entry)))

    def _keep(self, row: ToldRow) -> None:
        place = row.date, row.row, row.line
        self._told[place] = row
        for lot in row.lots:
            self._rows.setdefault((lot.account, lot.currency), set()).add(place)

    @cached_property
    def _loaded(self) -> dict[int, Any]:
        """The transactions the write adds as loaded, by their lines."""
        return {entry.meta["lineno"]: entry for entry in self._proposal.own_transactions}

    @cached_property
    def _shorts(self) -> dict[Any, Any]:
        """The transactions as written whose `{}` opened a short, by the places of those postings."""
        return {_meta_location(posting): written for _, written, posting in empty_cost_shorts(self._proposal)}

    def _booked(self, line: int) -> list[Any]:
        """The postings that the load booked into or out of lots, of the refused transaction at `line`.

        Of one that it cannot book, it drops the postings in that cost currency and keeps the others.
        """
        from beancount.core.position import Cost

        postings = self._loaded[line].postings if line in self._loaded else ()
        return [leg for leg in postings if isinstance(leg.cost, Cost) and _meta_location(leg) not in self._shorts]

    @cached_property
    def _sales(self) -> deque[Any]:
        """The refused transactions that may sell or spend units with no lot named, in the order they would book."""
        from beancount.core.data import Transaction

        proposal = self._proposal
        found: dict[int, Any] = {}
        for error in proposal.load_errors:
            source = error.source or {}
            if proposal.appended(source) and _TOLD_LOTS.match(str(getattr(error, "message", ""))):
                entry = error.entry if isinstance(error.entry, Transaction) else proposal.typed_at(source)
                if entry is not None:
                    found.setdefault(entry.meta["lineno"], entry)
        for entry, leg in (*proposal.priced_legs, *proposal.filled_legs):
            if leg.units.number < 0 or _reversal(proposal, entry) is not None:
                found.setdefault(entry.meta["lineno"], entry)
        for entry in proposal.own_transactions:
            if entry.meta["lineno"] not in found and _booked_back(proposal, entry) is not None:
                found[entry.meta["lineno"]] = entry
                self._booked_back.add(entry.meta["lineno"])
        for line in self._redated:
            if line not in found:
                found[line] = proposal.own_written[line]
                self._booked_back.add(line)
        found |= {written.meta["lineno"]: written for written in self._shorts.values()}
        return deque(sorted(found.values(), key=_booked_at))

    def _sold(self, entry: Any) -> list[MovedLot]:
        """What a refused transaction moves once its sales name the lots they are told to."""
        proposal, line = self._proposal, entry.meta["lineno"]
        if (day := self.market_day(line)) is not None:
            return self._moved_on(day, entry)
        booked = {_meta_location(leg) for leg in self._booked(line)}
        unbooked = [leg for leg in entry.postings if _meta_location(leg) not in booked]
        sales = [
            leg
            for leg in unbooked
            if (leg.cost is None and _meta_location(leg) in proposal.given_up)
            or (line not in self._transfers and _gives_no_lot(leg))
        ]
        sales = [leg for leg in sales if (leg.account, leg.units.currency) in proposal.lot_postings]
        misplaces = (goods := misplaced(proposal, entry)) is not None and goods.refused
        if line in self._booked_back and not (sales or misplaces):
            return []  # It is written as the load booked it.
        if (own := own_units_of(proposal, entry)) is not None and own.certain:
            return []
        if (made := told_made(proposal, entry)) is not None:
            return self._rewritten(line, made.postings)
        back = goods if misplaces else taken_back(proposal, entry)
        came = [] if back is None else [*back.lots, *self._not_there(self._misbooked(line))]
        if not sales:
            # Told of no lot, it is refused for something else.
            return [] if back is None else [*came, *self._costed(entry, unbooked)]
        unpriced = [leg for leg in sales if leg.price is None]
        expense = expense_form(proposal, entry, unpriced) if unpriced else None
        if expense is None and (action := corporate_action(proposal, entry)) is not None and not action.price:
            return self._rewritten(line, action.postings)
        lots = came
        for leg in sales:
            at_cost = expense is not None and leg.price is None
            legs = expense.legs.get(id(leg), []) if expense is not None and at_cost else self._sale_legs(entry, leg)
            lots += _lots_named(leg.account, self.left_lots(entry, leg), legs, proposal.booking(leg.account))
        if line not in self._transfers:
            lots += self._costed(entry, unbooked)
        return lots

    def _moved_on(self, day: MarketDay, entry: Any) -> list[MovedLot]:
        """What an entry read as a market day moves once its goods name the lots they are told to."""
        booked = self._booked(entry.meta["lineno"])
        bought = [leg for leg in entry.postings if (_number(leg) or 0) > 0 and leg.meta["lineno"] not in day.lines]
        booked_as = [replace(lot, units=-lot.units) for lot in self.booked_as(entry)]
        came = [leg for leg in booked if leg.units.number > 0 and leg.meta["lineno"] in day.lines]
        self._not_there(_costed_lots(came))
        return [*day.lots, *self._costed(entry, bought), *booked_as]

    def _not_there(self, lots: Sequence[MovedLot]) -> Sequence[MovedLot]:
        """The `lots`, which the load opened for goods that a row is told other lots for, kept for `as_left`."""
        for lot in lots:
            self.opened.setdefault((lot.account, lot.currency), set()).add(lot.cost)
        return lots

    def _misbooked(self, line: int) -> list[MovedLot]:
        """What takes back out the lots that the load opened for units at a cost it worked out, in the refused
        transaction at `line`: no such lot is there once they are told theirs (w1/780)."""
        filled = [leg for leg in self._booked(line) if leg.units.number > 0 and leg.meta.get("__automatic__")]
        return [replace(lot, units=-lot.units) for lot in _costed_lots(filled)]

    def _rewritten(self, line: int, postings: Sequence[Any]) -> list[MovedLot]:
        """What the refused transaction at `line` moves once it is written as the `postings`, where there are any, that
        the load did not book."""
        booked = _costed_lots(self._booked(line)) if postings else []
        return [*_costed_lots(postings), *(replace(lot, units=-lot.units) for lot in booked)]

    def _sale_legs(self, entry: Any, sale: Any) -> Sequence[tuple[Decimal, str]]:
        """The legs that a sale is told, in the currency of its lots where its price is in another."""
        costed_in = sale_terms(self._proposal, entry, sale).costed_in
        found = self._proposal.sale_lots(entry, sale, costed_in)
        if len(found.others) == 1:
            found = self._proposal.sale_lots(entry, sale, found.others[0])
        return found.legs

    def _costed(self, entry: Any, postings: Iterable[Any]) -> Iterator[MovedLot]:
        """What the `postings` that name a lot, or open one, move in a transaction, where the load dropped them."""
        from beancount.core.position import Cost

        for leg in postings:
            units = getattr(leg.units, "number", None)
            if leg.cost is None or _empty_cost(leg) or not isinstance(units, Decimal):
                continue
            if units < 0:
                fit = [lot for lot in self.left_lots(entry, leg) if _spec_matches(leg, lot.cost)]
                yield from _lots_taken(leg.account, fit, -units, self._proposal.booking(leg.account))
                continue
            number, currency, date, label = _cost_terms(leg.cost, leg.units, entry.date)
            if number is not None and currency is not None:
                yield MovedLot(leg.account, -units, leg.units.currency, Cost(number, currency, date, label))


def _booked_at(entry: Any) -> tuple[datetime.date, int]:
    """Where one of the write's own transactions books among them."""
    return entry.date, entry.meta["lineno"]


def _gives_no_lot(posting: Any) -> bool:
    """Whether a posting gives units up at `{}`, or with neither a cost nor a price."""
    if posting.cost is not None:
        return _empty_cost(posting)
    number = getattr(posting.units, "number", None)
    return isinstance(number, Decimal) and number < 0 and posting.price is None


def _costed_lots(postings: Iterable[Any]) -> list[MovedLot]:
    """What postings take out of lots, and below zero what they bring in at a cost."""
    from beancount.core.position import Cost

    return [
        MovedLot(leg.account, -leg.units.number, leg.units.currency, leg.cost)
        for leg in postings
        if isinstance(leg.cost, Cost)
    ]


def _netted(lots: Iterable[MovedLot]) -> tuple[MovedLot, ...]:
    """The units moved of each lot, one entry each, without those that come back."""
    net: dict[MovedLot, Decimal] = {}
    for lot in lots:
        one = replace(lot, units=Decimal(0))
        net[one] = net.get(one, Decimal(0)) + lot.units
    return tuple(replace(lot, units=units) for lot, units in net.items() if units)


def _rows_named(rows: Sequence[ToldRow]) -> str:
    """`row 1`, `rows 1, 2, 3 and 4 more`, or `the transaction of 2024-02-12` where a write has no rows."""
    names = list(dict.fromkeys(str(row.row or row.date) for row in rows))
    if len(names) > _ROWS_NAMED:
        names[_ROWS_NAMED:] = [f"{len(names) - _ROWS_NAMED} more"]
    listed = f"{', '.join(names[:-1])} and {names[-1]}" if len(names) > 1 else names[0]
    plural = "s" if len(rows) > 1 else ""
    return f"row{plural} {listed}" if rows[0].row else f"the transaction{plural} of {listed}"
