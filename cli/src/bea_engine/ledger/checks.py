"""The checks that a write must pass before it is made, as far as they have left `write.validate_candidate`.

A check takes the loaded `Proposal` and raises what refuses the write, or returns. `CHECKS` is their order, and so the
one place that says which refusal wins where a write has earned several.
"""

from __future__ import annotations

from collections.abc import Callable

from bea_engine.ledger.proposal import Proposal
from bea_engine.ledger.write import (
    CurrencyLessCostRejected,
    EarlySaleRejected,
    LateLotRejected,
    SelfCostRejected,
    UndatedMoveRejected,
    _booked_self_costs,
    _early_sales,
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


#: Every refusal of a loaded write, first the one that wins. Each reads only what its own flags of the request ask for,
#: so a write that cannot trip a rule pays for no walk of the entries.
CHECKS: tuple[Callable[[Proposal], None], ...] = (
    refuse_self_costs,
    refuse_undated_moves,
    refuse_late_lots,
    refuse_early_sales,
    refuse_currency_less_costs,
)
