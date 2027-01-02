"""The checks that a write must pass before it is made, and what one that passes is warned of.

A check takes the loaded `Proposal` and raises what refuses the write, or returns. `CHECKS` is their order, and so the
one place that says which refusal wins where a write has earned several.
"""

from __future__ import annotations

import shlex
from collections.abc import Callable, Collection, Iterator, Mapping, Sequence
from dataclasses import replace
from functools import cached_property, partial
from pathlib import Path
from typing import Any

from bea_engine.ledger import own_units, rewrites, uncosted_covers, unheld_lots, unopened_shorts
from bea_engine.ledger.added_costs import (
    CurrencyLessCostRejected,
    EarlySaleRejected,
    LateLotRejected,
    LotCurrencyRejected,
    SelfCostRejected,
    _booked_self_costs,
    _early_sales,
    late_lots,
)
from bea_engine.ledger.assertion_hints import _BALANCE_DATE_HINT
from bea_engine.ledger.entry_places import Dropped, _meta_location, _posting_order
from bea_engine.ledger.error_hints import _average_inheritance_warnings, _held_back_warnings
from bea_engine.ledger.error_report import ErrorReport
from bea_engine.ledger.lot_advice import (
    LotsTold,
    all_misplaced,
    at_no_currency,
    called,
    corporate_action,
    empty_cost_sale,
    empty_cost_shorts,
    filled_leg,
    held_by,
    moved_leg,
    or_came_back,
    or_corporate_action,
    or_made,
    own_at,
    own_first,
    own_units_of,
    uncosted_purchase,
    uncosted_sale,
)
from bea_engine.ledger.lot_moves import UndatedMoveRejected, _with_lot_currencies
from bea_engine.ledger.lot_specs import ToldRow, _gives_at_filled_cost
from bea_engine.ledger.market_days import market_day
from bea_engine.ledger.proposal import Gains, Inspect, Proposal
from bea_engine.ledger.refusals import (
    CandidateRejected,
    _collapse_repeats,
    _ErrorRecord,
    _preexisting_headline,
)
from bea_engine.ledger.split_cash import with_payouts
from bea_engine.ledger.standing import _in_line_order
from bea_engine.ledger.text import bea_command
from bea_engine.ledger.uncosted_legs import (
    _EMPTY_COST_SHORT,
    _FILLED_COST_SHORT,
    _UNCOSTED_PURCHASE,
    _UNCOSTED_SALE,
    UncostedLeg,
    UncostedLegRejected,
)
from bea_engine.ledger.write import LedgerSnapshot
from bea_engine.query import (
    format_error,
    unlocated_occurrences,
)


class Judged(Proposal):
    """A write with its errors worded: once, for the refusals and the warnings that quote them."""

    def __post_init__(self) -> None:
        super().__post_init__()
        self.told = LotsTold(self, market_day)

    @cached_property
    def report(self) -> ErrorReport:
        return ErrorReport(self)


# The costs the write adds.


def refuse_self_costs(proposal: Judged) -> None:
    """A posting that booked at a cost in its own commodity (w1/355)."""
    if not proposal.appended_costs:
        return
    self_costs = _booked_self_costs(proposal.entries, proposal.filenames, proposal.target, proposal.existing_lines)
    if refused := [item for item in self_costs if item.lineno not in proposal.unfound]:
        raise SelfCostRejected(refused)


def refuse_undated_moves(proposal: Judged) -> None:
    """A transaction moving lots without a price that adds them back with no date, so booking re-dates them to the move
    (w1/555). One that sells goods and takes others back is told the lots that those left (w1/781), and a split with
    money for a fraction of a share the two transactions to write (w1/782)."""
    if not proposal.appended_costs:
        return
    if moved := proposal.told.undated():
        raise UndatedMoveRejected(_with_lot_currencies(with_payouts(proposal, moved), proposal.lot_costs))


def refuse_late_lots(proposal: Judged) -> None:
    """A transaction opening or adding to a lot dated after itself (w1/549)."""
    if not proposal.appended_costs:
        return
    if late := late_lots(proposal.entries, proposal.filenames, proposal.target, proposal.existing_lines):
        raise LateLotRejected(late)


def refuse_early_sales(proposal: Judged) -> None:
    """A sale booked ahead of the purchase of its lot (w1/402).

    Judged before the load's errors are read: such a sale broke the purchase, or failed to infer its own cost, and
    upstream's words for that blamed the wrong line.
    """
    if not proposal.appended_costs:
        return

    def opens_short(entry: Any, posting: Any) -> bool:
        return unheld_lots.sells_short(entry, posting, proposal.options) and proposal.keeps_lots

    if early := _early_sales(
        proposal.entries,
        proposal.load_errors,
        proposal.filenames,
        proposal.candidate,
        proposal.target,
        proposal.existing_lines,
        opens_short,
    ):
        raise EarlySaleRejected(early, proposal.ledger)


def refuse_early_covers(proposal: Judged) -> None:
    """A cover booked ahead of the sale that opens its short (w1/796).

    Judged here for the same reason: Beancount takes it for a purchase that the sale then closes, or blames the sale.
    """
    if early := [item for item in proposal.early_covers if item.refused]:
        raise unopened_shorts.EarlyCoverRejected(early, proposal)


def refuse_currency_less_costs(proposal: Judged) -> None:
    """A posting at a cost whose currency booking found nowhere (w1/637).

    One that reduces lots is told their currency instead, among the load's errors and by its line (w1/698), and one that
    takes goods back the lot that they left (w1/780).
    """
    if not proposal.appended_costs:
        return
    if bare := [
        replace(item, made=at_no_currency(proposal, item.entry, item.entry.postings[item.number - 1]))
        for item in proposal.currency_less
        if item.lineno not in proposal.unfound and item.lineno not in proposal.lot_costs_at
    ]:
        raise CurrencyLessCostRejected(bare)


# The legs the write adds that book beside their account's lots.


def refuse_uncosted_legs(proposal: Judged) -> None:
    """The legs that give up, take in or move units their account holds at cost, naming no lot, all at once (w1/437,
    w1/457, w1/473, w1/696, w1/770), those that take goods back into no lot they left (w1/780), those that trade
    units their account is short of (w1/792), and the sales whose gain is left in the bank account given no amount
    (w1/799)."""
    told: set[Any] = set()  # the entries whose own two transactions stand for all their legs (`own_once`)
    uncosted = [*_legs_beside_lots(proposal, told), *_moves_of_no_lot(proposal), *_goods_misplaced(proposal)]
    if beside := list(_legs_beside_shorts(proposal)):
        lines = {item.lineno for item in beside}
        uncosted = [*beside, *(item for item in uncosted if item.lineno not in lines)]
    if proposal.appended_costs:
        uncosted += _empty_cost_shorts(proposal, told)
        uncosted += _filled_cost_shorts(proposal, told)
        uncosted += _gains_untaken(proposal, told, {item.lineno for item in uncosted})
    if uncosted:
        raise UncostedLegRejected(sorted(uncosted, key=lambda item: item.lineno))


def _legs_beside_lots(proposal: Proposal, told: set[Any]) -> Iterator[UncostedLeg]:
    """Those with neither a cost nor, or only, a price.

    One that sells units its account holds at cost for a price alone is refused with the sale form that reduces the lot
    (w1/437), and one that buys more of them that way, with the purchase form that records the price as the cost
    (w1/440). One with no price that a filled leg balanced is refused the same way (w1/457).
    """
    # What a payment buys is costed in the form it gets, never in the units paid (w1/703).
    paid_in = {_meta_location(move.entry): move.bought for move in proposal.moves}
    legs = [
        (entry, posting)
        for entry, posting in proposal.priced_legs
        if posting.units.number < 0 or posting.price.currency not in paid_in.get(_meta_location(entry), ())
    ]
    priced = bool(legs)
    if not priced:
        legs = [(entry, posting) for entry, posting in proposal.filled_legs if _meta_location(entry) not in paid_in]
    for entry, posting in legs:
        if proposal.brought(entry, posting) and own_at(proposal, entry, posting) is None:
            continue  # No lot is there to name, neither one held nor one it brings in.
        sale = posting.units.number < 0
        if priced:
            leg, hint = uncosted_sale(proposal, entry, posting) if sale else uncosted_purchase(proposal, entry, posting)
            tail = (_UNCOSTED_SALE if sale else _UNCOSTED_PURCHASE).format(
                currency=posting.units.currency, account=posting.account, held=held_by(proposal, entry, posting)
            )
        else:
            leg, tail, hint = filled_leg(proposal, entry, posting)
        hint = or_came_back(proposal, entry, posting.units.currency, hint)
        hint, more = own_first(proposal, told, entry, posting, hint)
        yield UncostedLeg(leg, tail, hint, *_place(proposal, entry, posting), sale, priced, more=more)


def _legs_beside_shorts(proposal: Proposal) -> Iterator[UncostedLeg]:
    """Those with neither a cost nor, or only, a price, in an account that is short of the units at a cost.

    One that takes them in is refused with the cover that names the lot, and one that gives more of them up, with
    the price as their cost (w1/792). An import is only warned of them (`warnings`).
    """
    if proposal.imported:
        return
    for told in uncosted_covers.told(proposal, proposal.beside_shorts):
        entry, posting = told.item.entry, told.item.posting
        sale, priced = posting.units.number < 0, posting.price is not None
        place = _place(proposal, entry, posting)
        yield UncostedLeg(told.leg, told.tail, told.hint, *place, sale, priced, short=True)


def _gains_untaken(proposal: Proposal, told: set[Any], answered: set[int]) -> Iterator[UncostedLeg]:
    """Those that sell at a price other than the cost of their lot, with money left to fill and no posting for the
    gain (w1/799).

    One in a transaction with a posting on an `answered` line waits for that, and one that may be of shares that vest
    in the same transaction is told the two that sell those first, as `swap_notes` does. What is less sure, and an
    import, is told of only (`gain_notes`).
    """
    for item in proposal.untaken if not proposal.imported else ():
        if not item.is_money or answered & set(_posting_order(item.entry)):
            continue
        source, line = proposal.real(item.entry.meta["filename"]), item.posting.meta["lineno"]
        sale = item.posting.units.number < 0
        hint, more = own_first(proposal, told, item.entry, item.posting, item.hint)
        yield UncostedLeg(item.leg, item.tail, hint, item.number, source, line, sale, more=more, gain=True)


def _moves_of_no_lot(proposal: Proposal) -> Iterator[UncostedLeg]:
    """Those that move, pay with or take in such units, and carry no lot.

    One that moves the units to another account is refused with the postings that carry the lot across (w1/696), one
    that pays with them for units quoted in them, with the sale form (w1/703), and one that takes more of them in for
    units quoted in them, with the purchase form (w1/706), also where a leg given no amount took some of them (w1/710).
    One that buys or sells such units at a cost as well is told to drop the price that states them twice, and what a
    sale fetched (w1/711). A return of capital, ticker change or merger that names no lot, bare or as `{}`, is refused
    with the lot, or told it after the sale form where it may be a sale (w1/705).
    """
    for move in proposal.moves:
        leg, tail, hint = moved_leg(proposal, move)
        if corporate_action(proposal, move.entry) is None:
            hint = " ".join(or_made(proposal, move.entry, [hint]))
        # A lot moved beside a purchase books no gain that a leg given no amount could take (w1/709).
        sale = move.sale if move.given else move.posting.units.number < 0
        moves = move.posting.units.currency not in move.bought and bool(move.into or not move.given)
        yield UncostedLeg(leg, tail, hint, *_place(proposal, move.entry, move.posting), sale, False, moves)


def _goods_misplaced(proposal: Proposal) -> Iterator[UncostedLeg]:
    """Those that take goods back with no cost, or at one Beancount worked out that no lot of the sales had, whether or
    not the account still holds some (w1/780)."""
    for entry, goods in all_misplaced(proposal):
        for posting, tail, hint in goods.told if goods.refused else ():
            leg = own_units.closed_up(proposal.written_line(posting))
            place = _place(proposal, entry, posting)
            yield UncostedLeg(leg, tail, hint, *place, False, posting.cost is None and posting.price is not None)


def _place(proposal: Proposal, entry: Any, posting: Any) -> tuple[int, Path, int]:
    """Which posting of its transaction one is, and its file and line."""
    line = posting.meta["lineno"]
    return _posting_order(entry).index(line) + 1, proposal.real(entry.meta.get("filename", "")), line


def _empty_cost_shorts(proposal: Proposal, told: set[Any]) -> Iterator[UncostedLeg]:
    """A `{}` sale on an account under NONE booking, every other amount stated (w1/473).

    Booking fills the cost from the other legs and dates it the sale's day, so the sale opens a short beside the lots
    instead of reducing one. It gets the advice the same sale with its gains leg left open gets (w1/472), naming that
    gains leg. One whose filled cost and date key a held lot that covers it did reduce that lot.
    """
    for entry, written, posting in empty_cost_shorts(proposal):
        if (at := posting.meta["lineno"]) in proposal.unfound:
            continue
        advice = empty_cost_sale(proposal, written, posting, proposal.fetched(written, [posting]).gains)
        if not advice:
            continue
        advice = or_made(proposal, written, or_corporate_action(proposal, written, posting, advice))
        leg = f"{posting.account} {format(posting.units.number, 'f')} {posting.units.currency} {{}}"
        if posting.price is not None:
            sign, price, currency = proposal.written_price(posting)
            leg += f" {sign} {format(price, 'f')} {currency}"
        tail = _EMPTY_COST_SHORT.format(currency=posting.units.currency, account=posting.account, date=entry.date)
        hint, more = own_first(proposal, told, written, posting, " ".join(advice))
        number = next(number for number, leg in enumerate(written.postings, 1) if leg is posting)
        source = proposal.real(entry.meta["filename"])
        yield UncostedLeg(leg, tail, hint, number, source, at, True, False, more=more)


def _filled_cost_shorts(proposal: Proposal, told: set[Any]) -> Iterator[UncostedLeg]:
    """A `{}` sale that gives up a part of what the write's own transaction brings in, under any booking that matches
    lots (w1/770).

    With none held before, booking opens a short at the cost that the other legs give, and the lot stays whole. Units
    that went at the lot's cost reduce it, and a cost off by the amounts' rounding is only warned of. One told among the
    errors that another lot is meant keeps that answer, unless the amounts say it is the entry's own.
    """
    from beancount.core.data import Booking

    answered_apart = {_meta_location(error.typed) for error in proposal.unheld}
    for entry in proposal.own_transactions:
        if (place := _meta_location(entry)) in told:
            continue
        if not (shorts := [leg for leg in entry.postings if _gives_at_filled_cost(leg)]):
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
                told,
                entry,
                posting,
                f"If they are from a lot that {posting.account} held before, record first what brought it in.",
            )
            number, source = order.index(at) + 1, proposal.real(entry.meta["filename"])
            yield UncostedLeg(leg, tail, hint, number, source, at, True, False, more=more)


# What is wrong with the ledger with the write in it.


def refuse_wrong_types_it_had(proposal: Judged) -> None:
    """A ledger that holds a value of the wrong type already, whatever the write adds beside it."""
    if proposal.allow_errors or not proposal.type_errors or proposal.unreadable or proposal.pad_invalid:
        return
    if not proposal.standing(proposal.type_errors):
        return
    report = proposal.report
    described = report.on_disk()
    raise CandidateRejected(
        f"The ledger already has {len(proposal.before_errors)} error(s); nothing was written. "
        "Pass --allow-errors to tolerate existing errors; new errors are still refused.",
        details=_collapse_repeats(described),
        locations=report.locations,
        records=described,
        preexisting_only=True,
    )


def refuse_errors_it_had(proposal: Judged) -> None:
    """A ledger with errors that the write adds nothing to, which is the case `--allow-errors` exists for, unless a
    syntax error or an inactive pad is among them (w1/282)."""
    # An error on an appended line is the write's own; only books whose
    # every error sits elsewhere are worth a load of the version before.
    if proposal.allow_errors or not proposal.errors or any(proposal.on_appended):
        return
    if len(proposal.preexisting) != len(proposal.errors):
        return
    report = proposal.report
    # The repair hints for those errors stand; advice on dating a new
    # assertion does not (w5/396).
    plain = [
        replace(record, hints=[hint for hint in record.hints if hint != _BALANCE_DATE_HINT])
        for record in report.on_disk()
    ]
    raise CandidateRejected(
        _preexisting_headline(proposal.errors, len(proposal.errors)),
        details=_collapse_repeats(plain),
        locations=report.locations,
        records=plain,
        preexisting_only=True,
    )


def refuse_invalid_ledger(proposal: Judged) -> None:
    """Any error, without `--allow-errors`."""
    if proposal.allow_errors or not proposal.errors:
        return
    report = proposal.report
    raise _rejection(proposal)(
        _slip(report.records) or "The change would leave the ledger invalid; nothing was written.",
        details=report.messages,
        locations=report.locations,
        records=report.records,
        every_error=True,
    )


def refuse_new_errors(proposal: Judged) -> None:
    """With `--allow-errors`, an error that the write itself makes, and any syntax error or inactive pad.

    The flag tolerates errors the ledger already had: a failing balance assertion stays failing. A new unknown account,
    currency violation or balance failure refuses the write even so, and an exit-0 write never leaves a ledger `check`
    rejects for reasons absent before it.

    A syntax error is text the lexer or grammar could not read. Upstream's `ParserError` is not one: it is what a
    grammar action says about text that did parse (an invalid option, a duplicate metadata key, an unbalanced pushtag),
    so an existing one is tolerated like any other and only a new one refuses (w5/200).
    """
    if not proposal.allow_errors or not proposal.is_refused:
        return
    report, new_records = proposal.report, proposal.report.new_records
    # It names what forced the refusal and not the errors the flag tolerates.
    blocking = proposal.blocking
    if new_records and (slip := _slip(new_records)):
        message = slip
    elif new_records:
        message = f"The change would introduce {len(new_records)} new ledger error(s); nothing was written."
    else:
        # Nothing the write adds is wrong: every blocking error is a syntax
        # error or an inactive pad the flag tolerated as already there, and
        # no flag writes past either (w1/282).
        message = _preexisting_headline([proposal.errors[index] for index in blocking], len(proposal.preexisting))
    # The errors the flag tolerated travel with the refusal, so a `--json`
    # caller still learns the ledger was already broken (w5/461). Nothing
    # was written, so they are the ledger's as it stands: read from the
    # proposal, an assertion the rejected row would have moved said 92
    # where the books hold 100, or vanished (w5/1058).
    standing = _in_line_order(proposal.before_errors)
    current = [
        _ErrorRecord(
            getattr(error, "message", str(error)),
            format_error(error, ledger_file=proposal.ledger, occurrence=occurrence),
            (error.source or {}).get("lineno"),
            [],
            Path((error.source or {}).get("filename", str(proposal.file))),
        )
        for error, occurrence in zip(standing, unlocated_occurrences(standing), strict=True)
    ]
    raise _rejection(proposal)(
        message,
        details=_collapse_repeats([report.records[index] for index in blocking]),
        locations=[report.locations[index] for index in blocking],
        records=[report.records[index] for index in blocking],
        ledger_errors=_collapse_repeats(current),
        preexisting_only=not new_records,
        every_error=True,
    )


def _rejection(proposal: Proposal) -> Callable[..., CandidateRejected]:
    return partial(LotCurrencyRejected, proposal.lot_costs) if proposal.lot_costs else CandidateRejected


def _slip(records: list[_ErrorRecord]) -> str | None:
    """The headline where all that is wrong is a lot given up or a short closed that is not there.

    Beancount calls that ledger valid, so it does not say anything else (w1/735).
    """
    kinds = {record.kind for record in records}
    if kinds == {unheld_lots.NO_LOT_HELD}:
        return unheld_lots.HEADLINE
    if kinds == {unopened_shorts.NO_SHORT_HELD}:
        return unopened_shorts.HEADLINE
    return unopened_shorts.BOTH if kinds == {unheld_lots.NO_LOT_HELD, unopened_shorts.NO_SHORT_HELD} else None


#: Every refusal of a loaded write, first the one that wins. Each reads only what its own flags of the request ask for,
#: so a write that cannot trip a rule pays for no walk of the entries. What the write itself does is judged before the
#: errors of the load, which can blame another line for it.
CHECKS: tuple[Callable[[Judged], None], ...] = (
    refuse_self_costs,
    # Before the late lots, which a batch writer reads from the load itself: a batch that holds both names each row.
    refuse_undated_moves,
    refuse_late_lots,
    refuse_early_sales,
    refuse_early_covers,
    refuse_currency_less_costs,
    refuse_uncosted_legs,
    refuse_wrong_types_it_had,  # Before the next, which holds too where every error is an old one.
    refuse_errors_it_had,  # Before the next, which any error trips.
    refuse_invalid_ledger,
    refuse_new_errors,
)


# What a write that passes is warned of.


def warnings(proposal: Judged) -> list[str]:
    """What is still wrong with the ledger, and what the write leaves that Beancount says nothing of."""
    return [
        *proposal.report.messages,
        *_average_inheritance_warnings(proposal.entries, proposal.options, proposal.filenames, proposal.original_lines),
        *_held_back_warnings(proposal.options, proposal.filenames, proposal.original_lines),
        *unheld_lots.stranded_warnings(
            proposal.stranded,
            proposal.entries,
            proposal.options,
            proposal.own,
            bea_command(proposal.ledger),
            proposal.filenames,
        ),
        *unopened_shorts.warnings(proposal.unopened, partial(called, proposal), proposal.written_price),
        *unopened_shorts.early_warnings(proposal),
        # A write that is no import is refused for these.
        *uncosted_covers.warnings(proposal, proposal.beside_shorts),
        *(uncosted_covers.said_of(move.entry, *moved_leg(proposal, move)) for move in proposal.misbooked),
    ]


def refigured_gains(proposal: Judged, written: bool) -> list[str]:
    """What the write does to the gains of the sales the ledger had, and the lines that keep them (w1/772)."""
    try:
        if proposal.before is not None:
            if list(rewrites.costed(proposal.before.entries)) == list(rewrites.costed(proposal.entries)):
                return []
        elif not proposal.appended_costs or not rewrites.reaches(
            proposal.entries, proposal.own, proposal.written_line, proposal.options.get("booking_method")
        ):
            return []
        told = {id(entry) for entry, *_ in proposal.stranded}  # said by `warnings`, as left with no lot
        refigured = rewrites.Refigured(proposal.update, proposal.tried, proposal.row_at, written=written, stranded=told)
        return refigured.warning()
    except Exception:  # noqa: BLE001 - the write is valid, whatever cannot be said of it
        return []


def swap_notes(proposal: Judged) -> list[tuple[int, str]]:
    """The line of each transaction giving lots up for units of another commodity with no date (w1/708), or taking an
    older lot for units that it brings in itself (w1/762), and what to say of it."""
    if not proposal.appended_costs:
        return []
    noted = [(swap.entry, swap.note) for swap in proposal.undated[1]]
    for entry in proposal.own_transactions:
        if (own := own_units_of(proposal, entry, "postings")) is not None:
            noted += [(entry.meta["lineno"], note) for note in own_units.took_others(entry, own, proposal.written_line)]
    return noted


def return_notes(proposal: Judged) -> list[tuple[int, str]]:
    """The line of each transaction that takes goods back and is written, though not in the lot they left, and that lot:
    they may be new, or only the date is another one (w1/780)."""
    return [
        (entry.meta["lineno"], f"{shlex.quote(own_units.closed_up(proposal.written_line(posting)))} {does} {hint}")
        for entry, goods in all_misplaced(proposal)
        for posting, does, hint in goods.told
    ]


def gain_notes(proposal: Judged, noted: Collection[int]) -> list[tuple[int, str]]:
    """The line of each transaction that is written though no posting takes the gain at the price typed, and what it
    would be as a sale (w1/799). One on a line that is `noted` has its answer."""
    told = ((item.entry.meta["lineno"], item.note) for item in proposal.untaken)
    return [(line, note) for line, note in told if line not in noted]


def rounded_notes(proposal: Judged) -> list[tuple[int, str]]:
    """The line of each transaction with a filled-in amount Beancount rounded too coarsely, and what to say about it
    (w1/657)."""
    from bea_engine.ledger.rounded_legs import rounded_leg_notes

    if not proposal.appended_fills:
        return []
    return [
        (entry.meta["lineno"], note)
        for entry in proposal.own_transactions
        for note in rounded_leg_notes(entry, proposal.options)
    ]


def validate_candidate(
    candidate: Path,
    file: Path,
    *,
    allow_errors: bool = False,
    snapshot: LedgerSnapshot | None = None,
    stages_pad: bool = False,
    stages_open: bool = False,
    pad_from: bool = False,
    pad_date_explicit: bool = False,
    operating_defaults: dict[int, list[str] | None] | None = None,
    inspect: Inspect | None = None,
    also: Mapping[Path, Path] | None = None,
    appended_costs: bool = False,
    appended_prices: bool = False,
    appended_fills: bool = False,
    appended_moves: bool = False,
    rounded: list[tuple[int, str]] | None = None,
    swapped: list[tuple[int, str]] | None = None,
    row_at: Callable[[int], str] | None = None,
    raw_text: bool = False,
    before: rewrites.Before | None = None,
    gains: Gains | None = None,
    absent: Sequence[ToldRow] = (),
    imported: bool = False,
    dropped: Dropped | None = None,
) -> list[str]:
    """Refuse a candidate that fails validation, naming what it would break, or say what it leaves to warn of.

    `Proposal` says what the other arguments mean, and loads the
    ledger once with the write in it; `CHECKS` is what refuses it, and
    in what order.

    `inspect` is handed the candidate's loaded entries, in the order every
    read sees them, so a caller can judge the write against the ledger as it
    would stand (which price wins a day) without loading it a second time,
    with each staged copy's path mapped to the file it stands for, and the
    load's options.

    `rounded` collects, for an append that passes, the line of each of its
    transactions with a filled-in amount Beancount rounded too coarsely, and
    what to say about it (w1/657). `swapped` does the same for those that
    `appended_costs` finds giving lots up for units of another commodity with
    no date (`UndatedSwap`, w1/708), or taking an older lot for units that
    they bring in themselves (w1/762), and for those that take goods back into
    another lot than they left (w1/780), and for those that may leave a gain
    untaken (w1/799); without it, that is in the answer.
    `gains` is given what a write that passes does to older sales, for the
    last validation of a write alone: where a lot can reach one, it costs a
    load of the ledger before the write, and more to try the lines (w1/772).

    A refusal of a batch says what each of its refused rows is `told` to take,
    which the next load of it is given for those it leaves out, as `absent`:
    the rows after them are told what they leave (w1/775).
    """
    proposal = Judged(
        candidate,
        file,
        allow_errors=allow_errors,
        snapshot=snapshot,
        also=also,
        before=before,
        appended_costs=appended_costs,
        appended_prices=appended_prices,
        appended_fills=appended_fills,
        appended_moves=appended_moves,
        stages_pad=stages_pad,
        stages_open=stages_open,
        pad_from=pad_from,
        pad_date_explicit=pad_date_explicit,
        operating_defaults=operating_defaults,
        row_at=row_at,
        raw_text=raw_text,
        absent=absent,
        imported=imported,
        dropped=dropped or {},
        previewed=gains is not None and not gains.written,
    )
    if inspect is not None:
        inspect(proposal.entries, proposal.filenames, proposal.options)
    try:
        for check in CHECKS:
            check(proposal)
    except CandidateRejected as refusal:
        refusal.told = proposal.told.rows()
        raise
    messages = warnings(proposal)
    noted = [*swap_notes(proposal), *return_notes(proposal)]
    noted += gain_notes(proposal, {line for line, _ in noted})
    if gains is not None:
        gains.said.extend(refigured_gains(proposal, gains.written))
    if rounded is not None:
        rounded.extend(rounded_notes(proposal))
    if swapped is None:
        return [*messages, *(note for _, note in noted)]
    swapped.extend(noted)
    return messages
