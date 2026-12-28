"""The checks that a write must pass before it is made, as far as they have left `write.validate_candidate`.

A check takes the loaded `Proposal` and raises what refuses the write, or returns. `CHECKS` is their order, and so the
one place that says which refusal wins where a write has earned several.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

from bea_engine.ledger import own_units
from bea_engine.ledger.lot_advice import (
    empty_cost_sale,
    filled_leg,
    held_by,
    moved_leg,
    or_corporate_action,
    own_at,
    own_first,
    own_units_of,
    uncosted_purchase,
    uncosted_sale,
)
from bea_engine.ledger.proposal import Proposal
from bea_engine.ledger.write import (
    _EMPTY_COST_SHORT,
    _FILLED_COST_SHORT,
    _UNCOSTED_PURCHASE,
    _UNCOSTED_SALE,
    CurrencyLessCostRejected,
    EarlySaleRejected,
    LateLotRejected,
    SelfCostRejected,
    UncostedLeg,
    UncostedLegRejected,
    UndatedMoveRejected,
    _booked_self_costs,
    _early_sales,
    _empty_cost,
    _gives_at_filled_cost,
    _meta_location,
    _posting_order,
    _with_lot_currencies,
    late_lots,
)

# The costs the write adds.


def refuse_self_costs(proposal: Proposal) -> None:
    """A posting that booked at a cost in its own commodity (w1/355)."""
    if not proposal.appended_costs:
        return
    self_costs = _booked_self_costs(proposal.entries, proposal.filenames, proposal.target, proposal.existing_lines)
    if refused := [item for item in self_costs if item.lineno not in proposal.unfound]:
        raise SelfCostRejected(refused)


def refuse_undated_moves(proposal: Proposal) -> None:
    """A transaction moving lots without a price that adds them back with no date, so booking re-dates them to the move
    (w1/555).

    Ahead of the late lots, which a batch writer reads from the load itself, so a batch holding both names each row.
    """
    if moved := proposal.undated_moves:
        raise UndatedMoveRejected(_with_lot_currencies(moved, proposal.lot_costs))


def refuse_late_lots(proposal: Proposal) -> None:
    """A transaction opening or adding to a lot dated after itself (w1/549)."""
    if not proposal.appended_costs:
        return
    if late := late_lots(proposal.entries, proposal.filenames, proposal.target, proposal.existing_lines):
        raise LateLotRejected(late)


def refuse_early_sales(proposal: Proposal) -> None:
    """A sale booked ahead of the purchase of its lot (w1/402).

    Judged before the load's errors are read: such a sale broke the purchase, or failed to infer its own cost, and
    upstream's words for that blamed the wrong line.
    """
    if not proposal.appended_costs:
        return
    if early := _early_sales(
        proposal.entries,
        proposal.load_errors,
        proposal.filenames,
        proposal.candidate,
        proposal.target,
        proposal.existing_lines,
    ):
        raise EarlySaleRejected(early, proposal.ledger)


def refuse_currency_less_costs(proposal: Proposal) -> None:
    """A posting at a cost whose currency booking found nowhere (w1/637).

    One that reduces lots is told their currency instead, among the load's errors and by its line (w1/698).
    """
    if bare := [
        item
        for item in proposal.currency_less
        if item.lineno not in proposal.unfound and item.lineno not in proposal.lot_costs_at
    ]:
        raise CurrencyLessCostRejected(bare)


# The legs the write adds that book beside their account's lots.


def refuse_uncosted_legs(proposal: Proposal) -> None:
    """The legs that give up, take in or move units their account holds at cost, naming no lot, all at once (w1/437,
    w1/457, w1/473, w1/696, w1/770)."""
    uncosted = [*_legs_beside_lots(proposal)]
    if proposal.appended_costs:
        uncosted += _empty_cost_shorts(proposal)
        uncosted += _filled_cost_shorts(proposal)
    if uncosted:
        raise UncostedLegRejected(sorted(uncosted, key=lambda item: item.lineno))


def _legs_beside_lots(proposal: Proposal) -> Iterator[UncostedLeg]:
    """Those with neither a cost nor, or only, a price, and the moves that keep no lot.

    One that sells units its account holds at cost for a price alone is refused with the sale form that reduces the lot
    (w1/437), and one that buys more of them that way, with the purchase form that records the price as the cost
    (w1/440). One with no price that a filled leg balanced is refused the same way (w1/457). One that moves the units to
    another account is refused with the postings that carry the lot across (w1/696), one that pays with them for units
    quoted in them, with the sale form (w1/703), and one that takes more of them in for units quoted in them, with the
    purchase form (w1/706), also where a leg given no amount took some of them (w1/710). One that buys or sells such
    units at a cost as well is told to drop the price that states them twice, and what a sale fetched (w1/711). A return
    of capital, ticker change or merger that names no lot, bare or as `{}`, is refused with the lot, or told it after
    the sale form where it may be a sale (w1/705).
    """
    moved_at = {_meta_location(move.entry) for move in proposal.moves}
    # What a payment buys is costed in the form it gets, never in the units paid (w1/703).
    paid_in = {_meta_location(move.entry): move.bought for move in proposal.moves}
    unbooked = [
        (entry, posting)
        for entry, posting in proposal.priced_legs
        if posting.units.number < 0 or posting.price.currency not in paid_in.get(_meta_location(entry), ())
    ]
    priced = bool(unbooked)
    if not unbooked:
        unbooked = [
            (entry, posting) for entry, posting in proposal.filled_legs if _meta_location(entry) not in moved_at
        ]
    for entry, posting, move in [
        *((entry, posting, None) for entry, posting in unbooked),
        *((move.entry, move.posting, move) for move in proposal.moves),
    ]:
        if move is None and proposal.brought(entry, posting) and own_at(proposal, entry, posting) is None:
            continue  # No lot is there to name, neither one held nor one it brings in.
        order = _posting_order(entry)
        # A lot moved beside a purchase books no gain that a leg given no amount could take (w1/709).
        sale = move.sale if move is not None and move.given else posting.units.number < 0
        if move is not None:
            leg, tail, hint = moved_leg(proposal, move)
        elif priced:
            leg, hint = uncosted_sale(proposal, entry, posting) if sale else uncosted_purchase(proposal, posting)
            tail = (_UNCOSTED_SALE if sale else _UNCOSTED_PURCHASE).format(
                currency=posting.units.currency, account=posting.account, held=held_by(proposal, entry, posting)
            )
        else:
            leg, tail, hint = filled_leg(proposal, entry, posting)
        path = Path(str(entry.meta.get("filename", "")))
        source = proposal.filenames.get(path, path)
        written = posting.meta["lineno"]
        by_price = priced and move is None
        moves_on = move is not None and posting.units.currency not in move.bought and bool(move.into or not move.given)
        at = order.index(written) + 1
        hint, more = own_first(proposal, entry, posting, hint) if move is None else (hint, ())
        yield UncostedLeg(leg, tail, hint, at, source, written, sale, by_price, moves_on, more)


def _empty_cost_shorts(proposal: Proposal) -> Iterator[UncostedLeg]:
    """A `{}` sale on an account under NONE booking, every other amount stated (w1/473).

    Booking fills the cost from the other legs and dates it the sale's day, so the sale opens a short beside the lots
    instead of reducing one. It gets the advice the same sale with its gains leg left open gets (w1/472), naming that
    gains leg. One whose filled cost and date key a held lot that covers it did reduce that lot.
    """
    from beancount.core.data import Booking, Transaction
    from beancount.core.position import Cost

    for entry in proposal.entries:
        if not isinstance(entry, Transaction) or not proposal.own(entry):
            continue
        name = str(entry.meta["filename"])
        written = proposal.typed_entry(entry)
        if written is None:
            continue
        for number, posting in enumerate(written.postings, 1):
            at = posting.meta["lineno"]
            if at in proposal.unfound:
                continue
            booked: Any = next(
                (
                    other
                    for other in entry.postings
                    if isinstance(other.cost, Cost) and (other.meta or {}).get("lineno") == at
                ),
                None,
            )
            if booked is None or not _empty_cost(posting):
                continue
            if proposal.booking(posting.account) is not Booking.NONE:
                continue
            lots = proposal.held_lots(entry, booked, booked.cost.currency)[1]
            if any(lot.cost == booked.cost and lot.units.number >= -booked.units.number for lot in lots):
                continue
            gain_to = next(
                (other.account for other in written.postings if other.account.split(":", 1)[0] == proposal.income), None
            )
            advice = empty_cost_sale(proposal, written, posting, gain_to)
            if not advice:
                continue
            advice = or_corporate_action(proposal, written, posting, advice)
            leg = f"{posting.account} {format(posting.units.number, 'f')} {posting.units.currency} {{}}"
            if posting.price is not None:
                sign, price, currency = proposal.written_price(posting)
                leg += f" {sign} {format(price, 'f')} {currency}"
            tail = _EMPTY_COST_SHORT.format(currency=posting.units.currency, account=posting.account, date=entry.date)
            path = Path(name)
            hint, more = own_first(proposal, written, posting, " ".join(advice))
            yield UncostedLeg(leg, tail, hint, number, proposal.filenames.get(path, path), at, True, False, more=more)


def _filled_cost_shorts(proposal: Proposal) -> Iterator[UncostedLeg]:
    """A `{}` sale that gives up a part of what the write's own transaction brings in, under any booking that matches
    lots (w1/770).

    With none held before, booking opens a short at the cost that the other legs give, and the lot stays whole. Units
    that went at the lot's cost reduce it, and a cost off by the amounts' rounding is only warned of. One told among the
    errors that another lot is meant keeps that answer, unless the amounts say it is the entry's own.
    """
    from beancount.core.data import Booking, Transaction

    answered_apart = {_meta_location(error.typed) for error in proposal.unheld}
    for entry in proposal.entries:
        if (
            not isinstance(entry, Transaction)
            or not proposal.own(entry)
            or (place := _meta_location(entry)) in proposal.own_told
        ):
            continue
        legs: list[Any] = entry.postings
        if not (shorts := [leg for leg in legs if _gives_at_filled_cost(leg)]):
            continue
        own = own_units_of(proposal, entry)
        if own is None or own.rounded or (place in answered_apart and not own.certain):
            continue
        order = _posting_order(proposal.typed_entry(entry))
        for posting in shorts:
            at = posting.meta["lineno"]
            if at not in own.filled or proposal.booking(posting.account) is Booking.NONE:
                continue
            leg = own_units.closed_up(proposal.written_line(posting))
            tail = _FILLED_COST_SHORT.format(
                currency=posting.units.currency, account=posting.account, cost=own_units.about(posting.cost)
            )
            hint, more = own_first(
                proposal,
                entry,
                posting,
                f"If they are from a lot that {posting.account} held before, record first what brought it in.",
            )
            path = Path(str(entry.meta["filename"]))
            number = order.index(at) + 1
            yield UncostedLeg(leg, tail, hint, number, proposal.filenames.get(path, path), at, True, False, more=more)


#: Every refusal of a loaded write, first the one that wins. Each reads only what its own flags of the request ask for,
#: so a write that cannot trip a rule pays for no walk of the entries.
CHECKS: tuple[Callable[[Proposal], None], ...] = (
    refuse_self_costs,
    refuse_undated_moves,
    refuse_late_lots,
    refuse_early_sales,
    refuse_currency_less_costs,
    refuse_uncosted_legs,
)
