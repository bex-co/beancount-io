"""Lots that move or are swapped at their cost, and the postings that keep their dates."""

from __future__ import annotations

import datetime
import itertools
import shlex
from collections import Counter
from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from contextlib import suppress
from dataclasses import dataclass, field, replace
from decimal import Decimal, InvalidOperation, localcontext
from fractions import Fraction
from functools import partial
from pathlib import Path
from typing import Any

from bea_engine.ledger.added_costs import LotCurrency
from bea_engine.ledger.lot_specs import (
    _DUST,
    MovedLot,
    _cost_terms,
    _exact_quotient,
    _exponent,
    _left_over,
    _lot_spec,
    _names_no_lot,
    _redated,
    _spec_matches,
    _to_cents,
    _total_cost_legs,
    _trimmed,
)
from bea_engine.ledger.refusals import CandidateRejected, _collapse_repeats, _ErrorRecord
from bea_engine.ledger.text import lexer_lines


@dataclass(frozen=True)
class UndatedMove:
    """A new posting that adds a commodity at a cost with no date beside a priceless reduction of it (w1/555)."""

    account: str
    currency: str
    number: int  # 1-based, in the transaction's posting order
    date: datetime.date
    lots: tuple[MovedLot, ...]
    legs: tuple[str, ...]  # the postings that keep the moved lots' dates
    source: Path
    lineno: int
    entry: int  # its transaction's line, which the entry's other such postings share
    uneven: tuple[str, ...] = ()  # totals the legs split in two, as `1000.00 USD over 30 VTI` (w1/556)
    restated: tuple[str, ...] = ()  # stated costs the legs replace, and what they missed by (w1/558)
    # Under NONE booking, the moving postings to write with their lot's date too,
    # or the lots none of them names alone, each a sentence (w1/565).
    sources: tuple[str, ...] = ()
    unmatched: tuple[str, ...] = ()
    given: tuple[MovedLot, ...] = ()  # all that its transaction takes out of lots
    sales: tuple[str, ...] = ()  # `sources` and `unmatched`, where the transaction sells those lots
    # What it is told where that is so and it takes other units back, or `either` that or a lot moved (w1/781).
    back: str = ""
    either: bool = False
    payout: str = ""  # the same where money pays for a fraction of a share, or `either` may (w1/782)

    def taken_back(self, said: str, either: bool) -> UndatedMove:
        """The same told that its units came back."""
        if either:
            return replace(self, back=said, either=True)
        return replace(self, back=said, sources=self.sales, unmatched=())

    @property
    def returns(self) -> bool:
        """Whether its units came back, and are no lot that moves."""
        return bool(self.back) and not self.either

    @property
    def tail(self) -> str:
        """What the posting does wrong, worded to follow the posting's name."""
        if self.returns:
            return (
                f"takes {self.currency} in at a cost with no date while the same transaction sells goods. Beancount "
                "takes a cost and its date from a lot only for units that leave it, so booking would open a new lot, "
                f"dated {self.date}."
            )
        said = (
            f"adds {self.currency} at a cost with no date while the same transaction moves {self.currency} out of "
            f"its lots without a price, so booking would date the new lot {self.date}, the transaction's own day, "
            "and a sale would count its holding period from that day."
        )
        dates = sorted({lot.cost.date.isoformat() for lot in self.lots if lot.cost.date})
        if not dates:
            return said
        when = dates[0] if len(dates) == 1 else f"{', '.join(dates[:-1])} and {dates[-1]}"
        moved = ", ".join(f"{format(lot.units, 'f')} {lot.currency} {lot.spec} from {lot.account}" for lot in self.lots)
        return f"{said} The moved units were acquired on {when}: {moved}."

    @property
    def hint(self) -> str:
        """The postings that keep the lots' dates, and how to start a new holding period on purpose."""
        return self.advice()

    def advice(self, others: Sequence[UndatedMove] = ()) -> str:
        """`hint`, with what to write for the `others` its transaction holds, so none is left half advised (w1/701)."""
        moves = [self, *others]
        other = self.back or self.payout
        said = [other] if other and not self.either else self._kept(moves)
        said += dict.fromkeys(line for move in moves if not move.unmatched for line in move.sources)
        said += [other] if self.either else []
        return " ".join([*said, f"To date the lot {self.date} on purpose, write that date in its cost."])

    def _kept(self, moves: Sequence[UndatedMove]) -> list[str]:
        """The postings that keep the dates of the lots that `moves` do, this one first, and why they cost what they
        do."""
        said = list(dict.fromkeys(line for move in moves for line in move.unmatched))
        for move in moves:
            legs = ", ".join(shlex.quote(leg) for leg in move.legs)
            if move is not self:
                too = f"Posting {move.number} leaves its lot's date out too"
                said.append(f"{too}: write {legs}." if legs else f"{too}.")
            elif self.uneven:
                whose = "the lot's date" if len(self.lots) == 1 else "the lots' dates"
                said.append(f"Write it as {len(self.legs)} postings to keep {whose}: {legs}.")
            elif len(self.legs) == 1:
                said.append(f"Write the posting with the lot's date to keep it: {legs}.")
            elif legs:
                said.append(f"Write it as {len(self.legs)} postings, one per lot, to keep their dates: {legs}.")
        return said + _rewritten_costs(
            [total for move in moves for total in move.uneven], [cost for move in moves for cost in move.restated]
        )


def _rewritten_costs(uneven: Sequence[str], restated: Sequence[str]) -> list[str]:
    """Why `_dated_legs` wrote other costs than the ones stated: its totals and what the stated ones missed by."""
    why = []
    if restated:
        cost = "cost per unit" if all(" at " in missed for missed in restated) else "cost"
        why.append(f"{' and '.join(restated)}, so the {cost} as stated would leave the transaction unbalanced.")
    if uneven:
        why.append(
            f"{' and '.join(uneven)} does not divide evenly, so those are lots whose costs sum to the "
            "total exactly; in the total-cost form, Beancount's 28-digit cost per unit would miss it and the "
            "transaction would not balance."
        )
    return why


def _with_lot_currencies(moves: list[UndatedMove], lots: list[list[LotCurrency]]) -> list[UndatedMove]:
    """`moves`, each told the currency its transaction's other costs need where booking found them none (w1/698)."""
    dated = {move.lineno for move in moves}
    needed: dict[int, list[str]] = {}
    for items in lots:
        others = [f"In posting {item.number}, {item.also}" for item in items if item.lineno not in dated]
        if others:
            told = ["Give the other costs a currency too, since booking finds none for them here.", *others]
            needed |= {leg.meta["lineno"]: told for leg in items[0].entry.postings}
    return [replace(move, sources=(*move.sources, *needed.get(move.lineno, ()))) for move in moves]


class UndatedMoveRejected(CandidateRejected):
    """Postings that move lots and re-date them to the move, which a write refuses (w1/555).

    A lot's date is the day its units were acquired, and an in-kind transfer
    or a split keeps it. Booking dates an augmentation whose cost names no
    date on its transaction's day, so `-10 VTI {}` beside `10 VTI {}` wrote
    at exit 0 and every later sale counted its holding period from the move.
    Into an account holding none of the commodity, the same move failed
    with upstream's bare "Failed to categorize posting 2" instead. Out of an
    account under NONE booking, which matches no lot, the moving posting
    needs the lot's date too, or it opens a short beside the lot (w1/565).
    The locations place each posting for a batch writer.
    """

    def __init__(self, moves: list[UndatedMove]) -> None:
        records = [
            _ErrorRecord(
                "goods back in a new lot" if item.returns else "lot re-dated by a move",
                f"Proposed append (not written): {item.account} {item.tail}",
                item.lineno,
                [item.hint],
                item.source,
            )
            for item in moves
        ]
        super().__init__(
            "Goods that come back would open a new lot, and not go back into the one they left; nothing was written."
            if all(item.returns for item in moves)
            else "A move would date its lot on the transaction's day instead of the day the units were acquired; "
            "nothing was written.",
            details=_collapse_repeats(records),
            locations=[(item.source, item.lineno) for item in moves],
            records=records,
        )
        self.moves = moves

    @property
    def advice(self) -> str:
        """What the first posting does wrong, and the postings to write for all its transaction's (w1/701)."""
        first, *rest = self.moves
        return f"{first.tail} {first.advice([move for move in rest if move.entry == first.entry])}"


@dataclass(frozen=True)
class UndatedSwap:
    """New units with no lot date, for lots of another commodity given up at cost, in an entry that writes (w1/708).

    `-10 FB {}` beside `10 META {100.00 USD}` is a ticker change, which keeps
    the lot's date, or a swap at exactly the lot's cost, which does not.
    Nothing in the entry says which, so it writes and is told both. Where
    several commodities became one, or one several, they may be goods made
    from parts, which are new (w1/776).
    """

    entry: int  # its transaction's line
    date: datetime.date
    undated: tuple[Any, ...]  # the postings that add them
    lots: tuple[MovedLot, ...]  # given up
    legs: tuple[str, ...]  # the postings that keep the lots' dates; none where the entry leaves open which take which
    uneven: tuple[str, ...]  # as in `UndatedMove`
    several: bool = False  # commodities on a side, with none on both

    @property
    def note(self) -> str:
        """What the entry does, and what to write if its new units keep the old ones' dates."""

        def listed(items: Iterable[str]) -> str:
            *most, last = items
            return f"{', '.join(most)} and {last}" if most else last

        one = len(self.undated) == 1
        added = listed(f"{format(abs(leg.units.number), 'f')} {leg.units.currency}" for leg in self.undated)
        given = listed(dict.fromkeys(lot.currency for lot in self.lots))
        dates = "date" if len({lot.cost.date for lot in self.lots}) == 1 else "dates"
        said = [
            f"The cost of the {added} added has no date, so {'the lot is' if one else 'those lots are'} dated "
            f"{self.date}, the transaction's own day, and a sale counts the holding period from then.",
            "If this is a ticker change, a merger or a spin-off that carries the holding period over, the new units "
            f"keep the {dates} of the {given} given up:",
        ]
        if self.several:
            said = [
                f"The {'lot of' if one else 'lots of'} {added} {'is' if one else 'are'} dated {self.date}, which is "
                "right for goods made that day.",
                f"Shares that replace others, as in a merger or a split-up, keep the {dates} of the {given} given up:",
            ]
        if self.legs:
            said.append(f"replace the posting{'' if one else 's'} with {listed(map(shlex.quote, self.legs))}.")
            said += _rewritten_costs(self.uneven, [])
        else:
            lots = listed(f"{format(lot.units, 'f')} {lot.currency} {lot.spec}" for lot in self.lots)
            said.append(f"write a posting for the units each lot became, with that lot's date. The lots are {lots}.")
        return " ".join(said)


def undated_moves(
    entries: list[Any],
    filenames: Mapping[Path, Path],
    candidate: Path,
    target: Path,
    lines: int,
    options: Mapping[str, Any],
    failed: Iterable[int] = (),
) -> tuple[list[UndatedMove], list[UndatedSwap]]:
    """The postings appended past `target`'s first `lines` lines that re-date the lots their transaction moves.

    A transaction moves a commodity when a posting with no price reduces
    lots of it, and one that also adds it at a cost whose date it leaves
    out would have booking date the new lot on the transaction's day. A
    reduction with a price is a sale, so buying the commodity back beside it
    is a purchase, as it is at another cost with the difference booked as
    income (`_books_difference`), which no return of capital or spin-off
    books (w1/704); a reduction of another commodity is a swap; a date in the
    cost, even the transaction's own, is the date meant. Each appended
    transaction is read as written, from `candidate`'s new lines, and its
    reductions are booked as Beancount books them, against what each account
    holds where it sorts among the loaded entries. That also judges one
    booking dropped: with nothing in the destination, `{}` there names no
    cost currency and upstream said only "Failed to categorize posting 2".
    A transaction with a line in `failed` has an error from the load, which
    says what is wrong with units that come back at another cost.

    Booking matches no lot in an account under NONE, so there a posting
    with no price reduces the account's net holding of the commodity
    (`_NoneMove`), the lot it moves being the one held at its cost number,
    and label or date when written, as `report capital-gains` reads such a
    reduction (w1/565). A `{}` takes the cost the other legs fill, when its
    entry booked. Such a posting cancels the lot only with the lot's date,
    so the refusal gives it dated too, or says that no one lot matches.

    Beside them come the transactions that give lots up the same way for units
    of another commodity (`_undated_swap`), which are no error (w1/708).
    """
    from beancount.core import data
    from beancount.core.data import Booking, Open, Transaction
    from beancount.core.inventory import Inventory
    from beancount.core.position import Cost
    from beancount.parser import booking_full, parser

    def suspects(entry: Any) -> bool:
        # A posting at a cost with no date, beside another of that commodity
        # at a cost with no price.
        return any(
            posting.cost is not None
            and posting.cost.date is None
            and any(
                other is not posting
                and other.cost is not None
                and other.price is None
                and getattr(other.units, "currency", None) == getattr(posting.units, "currency", None)
                for other in entry.postings
            )
            for posting in entry.postings
        )

    income, expenses = options.get("name_income", "Income"), options.get("name_expenses", "Expenses")

    def swaps_at_cost(entry: Any) -> bool:
        # Every posting is at a cost, one with no date among them, and none is a gain or an expense.
        return all(
            posting.cost is not None and posting.account.split(":", 1)[0] not in (income, expenses)
            for posting in entry.postings
        ) and any(posting.cost.date is None for posting in entry.postings)

    tail = b"\n".join(lexer_lines(candidate.read_bytes())[lines:]).decode("utf-8", errors="replace")
    written: list[Any] = []
    for entry in parser.parse_string(tail)[0]:
        if isinstance(entry, Transaction) and (suspects(entry) or swaps_at_cost(entry)):
            written.append(entry._replace(meta={**entry.meta, "lineno": lines + int(entry.meta["lineno"])}))
    if not written:
        return [], []
    source = next((real for staged, real in filenames.items() if real.resolve() == target), target)
    watched = {posting.account for entry in written for posting in entry.postings if posting.cost is not None}
    methods: dict[str, Any] = {}
    for entry in entries:
        if isinstance(entry, Open) and entry.booking:
            methods[entry.account] = entry.booking
    default = options.get("booking_method") or Booking.STRICT
    balances: dict[str, Any] = {}
    moves: list[UndatedMove] = []
    swaps: list[UndatedSwap] = []
    typed = tail.split("\n")
    filled: dict[int, Any] | None = None

    def filled_leg(at: int) -> Any:
        # The appended posting on line `at` as booking filled it, which for a
        # `{}` the other legs do; None when its entry did not book.
        nonlocal filled
        if filled is None:
            legs: dict[int, Any] = {}
            ours: dict[str, bool] = {}
            for entry in entries:
                name = str(entry.meta.get("filename", ""))
                if not isinstance(entry, Transaction) or entry.meta.get("lineno", 0) <= lines:
                    continue
                if name not in ours:
                    ours[name] = filenames.get(Path(name), Path(name)).resolve() == target
                if ours[name]:
                    for posting in entry.postings:
                        where = (posting.meta or {}).get("lineno")
                        if isinstance(posting.cost, Cost) and isinstance(where, int):
                            legs[where] = posting
            filled = legs
        return filled.get(at)

    def with_cost(posting: Any) -> Any:
        # `posting`, a `{}` at the cost booking gave it, if any.
        leg = filled_leg(lines + posting.meta["lineno"]) if _stated_cost(posting) is None else None
        if leg is None or not leg.cost.number:
            return posting
        return posting._replace(cost=posting.cost._replace(number_per=leg.cost.number, currency=leg.cost.currency))

    def none_moves(entry: Any, group: list[Any]) -> dict[str, _NoneMove]:
        # The postings with no price in accounts under NONE booking that reduce
        # the account's net holding of their commodity, which booking leaves
        # unmatched, each with the one held lot it names (w1/565). One larger
        # than the holding still opens a short, and is written as before.
        found: dict[str, _NoneMove] = {}
        held: dict[str, Any] = {}
        # Booking fills one missing number from the other legs, so a date alone names the lot once (w1/701).
        blank = [
            posting
            for posting in entry.postings
            if not isinstance(getattr(posting.units, "number", None), Decimal)
            or (posting.cost is not None and posting.cost.date and _stated_cost(posting) is None)
        ]
        for posting in group:
            if posting.price is not None or methods.get(posting.account, default) is not Booking.NONE:
                continue
            spec, units, account = posting.cost, posting.units, posting.account
            inventory = held.setdefault(account, Inventory(balances[account] if account in balances else None))
            named = spec.currency if isinstance(spec.currency, str) and spec.currency else None
            positions = [
                position
                for position in inventory
                if position.units.currency == units.currency
                and position.cost is not None
                and named in (None, position.cost.currency)
            ]
            net = sum((position.units.number for position in positions), Decimal(0))
            if not net or (net > 0) == (units.number > 0) or abs(units.number) > abs(net):
                continue
            lots = sorted(
                (position for position in positions if (position.units.number > 0) == (net > 0)),
                key=lambda position: (position.cost.date or datetime.date.min, position.cost.number),
            )
            if all(position.cost.date == entry.date for position in lots):
                continue  # Acquired that day, the date booking gives the new lot.
            line = posting.meta["lineno"]
            number = booking_full.compute_cost_number(spec, units)  # type: ignore[no-untyped-call]
            empty = number is None
            if empty and (leg := filled_leg(lines + line)) is not None:
                number = leg.cost.number
            matches = [
                position
                for position in lots
                if (number is None or position.cost.number == number)
                and (not spec.date or position.cost.date == spec.date)
                and (not spec.label or position.cost.label == spec.label)
            ]
            if (
                not matches
                and spec.date in (None, entry.date)
                and any(
                    other.account == account
                    and other.units.currency == units.currency
                    and (other.units.number > 0) != (units.number > 0)
                    and other.cost.date in (None, entry.date)
                    and (other.cost.currency, other.cost.label) == (spec.currency, spec.label)
                    and booking_full.compute_cost_number(other.cost, other.units) == number  # type: ignore[no-untyped-call]
                    for other in group
                )
            ):
                continue  # It gives up units the entry brings in, whose lot the same cost and day key (w1/762).
            move = found.setdefault(units.currency, _NoneMove(units.number > 0))
            move.lines.add(line)
            move.filled |= empty
            commodity = units.currency
            quoted = shlex.quote(" ".join(typed[line - 1].split()))
            count = f"{len(lots)} {commodity} lot{'' if len(lots) == 1 else 's'}"
            leads = [
                f"NONE booking never fills {{}} from a held lot, so a {it} names the lot it reduces, and {account} "
                f"holds {count}"
                if empty
                else f"{account} is booked NONE, which matches no lot, so a {it} names the lot it reduces by its "
                "cost and date"
                for it in ("move", "sale")
            ]
            if len(matches) == 1 and abs(matches[0].units.number) >= abs(units.number):
                lot = matches[0].cost
                inventory.add_amount(units, lot)
                move.lots[line] = MovedLot(account, abs(units.number), commodity, lot)
                if not spec.date or (number is None and len(blank) > 1):
                    dated = shlex.quote(f"{account} {format(units.number, 'f')} {commodity} {_lot_spec(lot)}")
                    short = "short" if units.number < 0 else "position"
                    opens = f", and {quoted} opens a {commodity} {short} dated {entry.date} beside the lot instead"
                    moves_it, sells_it = (f"{lead}{'' if empty else opens}: {dated}." for lead in leads)
                    move.sources.append(moves_it)
                    move.sales.append(sells_it)
                continue
            if number is None:
                move.unknown = True
            else:
                # Only its number and currency count there, and every lot held is in that currency.
                move.costs.append(MovedLot(account, abs(units.number), commodity, lots[0].cost._replace(number=number)))
            listing = ", ".join(
                f"{format(position.units.number, 'f')} {commodity} {_lot_spec(position.cost)}" for position in lots
            )
            how = "none of" if not matches else f"{len(matches)} of" if len(matches) > 1 else "only a smaller one of"
            holds = "" if empty else f", and {quoted} matches {how} the {commodity} lots {account} holds"
            there, both = (quoted, f"{quoted} and in this posting") if empty else ("it", "that posting and in this one")
            moves_it, sells_it = (f"{lead}{holds}: {listing}. Write the cost and date of the lot it" for lead in leads)
            move.unmatched.append(f"{moves_it} moves in {both}, one posting per lot.")
            move.sales.append(f"{sells_it} takes in {there}, one posting per lot.")
        return found

    def swapped(entry: Any, reductions: list[Any], unbooked: dict[str, _NoneMove], moving: set[int]) -> None:
        # The new units with no date, where the entry gives up lots with no price and takes in units at cost alone.
        if any(none.unmatched for none in unbooked.values()):
            return
        given: dict[int, list[Any]] = {}
        arriving: dict[int, tuple[Any, Any]] = {}
        for posting in entry.postings:
            line = posting.meta["lineno"]
            if line in moving:
                given[line] = [leg for leg in reductions if leg.meta["lineno"] == line]
                given[line] += [
                    posting._replace(cost=none.lots[line].cost) for none in unbooked.values() if line in none.lots
                ]
                if posting.price is not None:
                    return
            elif (leg := filled_leg(lines + line)) is not None:
                cost = posting.cost._replace(currency=leg.cost.currency)
                arriving[line] = leg, posting._replace(units=leg.units, cost=cost)
            else:
                return
        if (swap := _undated_swap(entry, given, arriving, options)) is not None:
            swaps.append(swap)

    def judge(entry: Any) -> None:
        # Booking skips a posting with no number, so only the costed ones with one go in; one of 0 units moves none.
        group = [
            posting
            for posting in entry.postings
            if posting.cost is not None
            and isinstance(getattr(posting.units, "number", None), Decimal)
            and posting.units.number
        ]
        accounts = {posting.account for posting in group}
        try:
            booked, errors = booking_full.book_reductions(  # type: ignore[no-untyped-call]
                entry,
                group,
                {account: balances[account] for account in accounts if account in balances},
                {account: methods.get(account, default) for account in accounts},
            )
        except Exception:  # noqa: BLE001 - a reduction upstream cannot book is the load's to report
            return
        if errors:
            return
        # A reduction books as one posting per lot it takes, each keeping its line.
        reducing = {posting.meta["lineno"] for posting in booked if isinstance(posting.cost, Cost)}
        order = [posting.meta["lineno"] for posting in entry.postings]
        reduced: dict[str, list[Any]] = {}
        for posting in booked:
            if isinstance(posting.cost, Cost) and posting.price is None:
                reduced.setdefault(posting.units.currency, []).append(posting)
        ours = {entry.meta["lineno"], *(lines + line for line in order)}
        unbooked = none_moves(entry, group)
        given = [lot for none in unbooked.values() for lot in none.lots.values()]
        given += [
            MovedLot(leg.account, -leg.units.number, leg.units.currency, leg.cost)
            for leg in booked
            if isinstance(leg.cost, Cost)
        ]
        if swaps_at_cost(entry):
            taken = [leg for legs in reduced.values() for leg in legs]
            swapped(entry, taken, unbooked, reducing.union(*(none.lines for none in unbooked.values())))
        for currency in dict.fromkeys([*reduced, *unbooked]):
            reductions = reduced.get(currency, [])
            none = unbooked.get(currency, _NoneMove(False))
            lots = [*(_merged_lots(reductions) if reductions else []), *none.lots.values()]
            out = reductions[0].units.number > 0 if reductions else none.out
            moving = reducing | none.lines
            # What the move adds back: the other postings of the commodity, the other way.
            added = [
                posting
                for posting in group
                if posting.units.currency == currency
                and posting.meta["lineno"] not in moving
                and (posting.units.number < 0 if out else posting.units.number > 0)
            ]
            if not added:
                continue
            # What else is wrong with the entry is said first, in its own words (w1/704).
            told = none.filled or not ours.isdisjoint(failed)
            # With a lot no posting names alone, the refusal lists the lots held instead of legs.
            moved: list[MovedLot] = []
            sold = [*lots, *none.costs]
            bought: list[Any] = []
            if not none.unmatched:
                # In the order they leave, as the postings are written; one posting's lots oldest first.
                leaving = [
                    *(
                        (leg.meta["lineno"], MovedLot(leg.account, abs(leg.units.number), currency, leg.cost))
                        for leg in reductions
                    ),
                    *none.lots.items(),
                ]
                leaving.sort(key=lambda item: (item[0], item[1].cost.date or datetime.date.min))
                added = _whole_lots(added)
                if not told and _recosted(added, [lot for _, lot in leaving]):
                    leaving = _not_spent(entry, leaving, expenses)
                sold = moved = [lot for _, lot in leaving]
                if not (told or (none.sources and not _recosted(added, moved))):
                    bought = _bought_beside([with_cost(posting) for posting in added], moved) if moved else added
                    beside = {posting.meta["lineno"] for posting in bought}
                    added = [posting for posting in added if posting.meta["lineno"] not in beside]
                    if all(posting.cost.date for posting in added):
                        continue  # The postings that write a date take the moved units back.
                added, moved = _without_trades(entry, added, moved)
                places = {(lot.account, lot.cost) for lot in moved}
                lots = [lot for lot in lots if (lot.account, lot.cost) in places]
                if all(lot.cost.date == entry.date for lot in moved):
                    continue  # The units were acquired that day, the date booking gives the new lot.
            costed = [*(moved or lots), *none.costs]
            if none.unknown and any(
                booking_full.compute_cost_number(posting.cost, posting.units) is not None  # type: ignore[no-untyped-call]
                for posting in added
            ):
                continue  # A `{}` that names no lot alone, beside a stated cost: no telling what it moved.
            recosted = bool(costed) and _recosted(added, costed)
            if recosted and (told or _books_difference(entry, booked, added, sold, bought, income, expenses)):
                continue  # Bought back at another cost: a gain realized, as a sale with a price would.
            dated = [([], [], [])] * len(added) if none.unmatched else _dated_legs(added, moved, recosted=recosted)
            for posting, (keeping, uneven, restated) in zip(added, dated, strict=True):
                if posting.cost.date is None:
                    moves.append(
                        UndatedMove(
                            posting.account,
                            currency,
                            order.index(posting.meta["lineno"]) + 1,
                            entry.date,
                            tuple(lots),
                            tuple(keeping),
                            source,
                            lines + int(posting.meta["lineno"]),
                            entry.meta["lineno"],
                            tuple(uneven),
                            tuple(restated),
                            tuple(none.sources),
                            tuple(none.unmatched),
                            tuple(given),
                            sales=tuple(none.sales),
                        )
                    )

    pending = sorted(written, key=data.entry_sortkey)
    for entry in entries:
        if not isinstance(entry, Transaction):
            continue
        while pending and data.entry_sortkey(pending[0]) <= data.entry_sortkey(entry):
            judge(pending.pop(0))
        for posting in entry.postings:
            if posting.account in watched:
                balances.setdefault(posting.account, Inventory()).add_position(posting)
    for entry in pending:
        judge(entry)
    return moves, swaps


@dataclass
class _NoneMove:
    """What a transaction's postings with no price take out of accounts under NONE booking, in one commodity (w1/565).

    Booking matches no lot there, so these are judged by the lot each names.
    """

    out: bool  # the postings add units, reducing a short
    lines: set[int] = field(default_factory=set)  # each one's line, in the transaction as written
    lots: dict[int, MovedLot] = field(default_factory=dict)  # the one held lot each names, by line
    sources: list[str] = field(default_factory=list)  # each written with no date: the posting with the lot's
    unmatched: list[str] = field(default_factory=list)  # each naming no one lot that holds its units: the lots held
    sales: list[str] = field(default_factory=list)  # the same of both, where the postings sell the units (w1/781)
    costs: list[MovedLot] = field(default_factory=list)  # those, at their own cost number, for `_recosted`
    unknown: bool = False  # one of those is a `{}` booking never filled
    filled: bool = False  # one of the postings is a `{}`, refused for taking its cost from the other legs (w1/473)


def _merged_lots(reductions: list[Any]) -> list[MovedLot]:
    """Each lot the reductions take units from, once per account and cost, in the order booking took them."""
    merged: dict[tuple[str, Any], Decimal] = {}
    for posting in reductions:
        place = (posting.account, posting.cost)
        merged[place] = merged.get(place, Decimal(0)) + abs(posting.units.number)
    currency = reductions[0].units.currency
    return [MovedLot(account, units, currency, cost) for (account, cost), units in merged.items()]


def _cost_currency(posting: Any) -> str | None:
    """The currency a posting's cost names, if it names one."""
    currency = posting.cost.currency
    return currency if isinstance(currency, str) and currency else None


def _stated_cost(posting: Any) -> tuple[Decimal, Decimal] | None:
    """What a posting's units cost as its cost states it, and half that number's last digit; None for no number."""
    spec, units = posting.cost, abs(posting.units.number)
    per = spec.number_per if isinstance(spec.number_per, Decimal) else None
    total = spec.number_total if isinstance(spec.number_total, Decimal) else None
    if per is None and total is None:
        return None
    # `{{1000.00 USD}}` parses with a per-unit 0 beside its total.
    numbers = [(per, units)] if per is not None and (per or total is None) else []
    numbers += [(total, Decimal(1))] if total is not None else []
    return (
        sum((number * count for number, count in numbers), Decimal(0)),
        sum((count * Decimal(1).scaleb(_exponent(number)) / 2 for number, count in numbers), Decimal(0)),
    )


def _recosted(added: list[Any], lots: list[MovedLot], off: Decimal = Decimal(0)) -> bool:
    """Whether the postings adding the moved commodity back state another total cost than the lots carried.

    A transfer or a split keeps the total; one bought back at another cost
    realizes the difference, as a sale with a price and a repurchase does.
    A cost left for booking to fill takes it from the other legs, so only
    stated numbers count, each within half its last digit, and all within what
    the units that a split's were rounded from may put them `off` (w1/783).
    """
    moved: dict[str, Decimal] = {}
    for lot in lots:
        moved[lot.cost.currency] = moved.get(lot.cost.currency, Decimal(0)) + lot.units * lot.cost.number
    stated: dict[str, Decimal] = {}
    slack: dict[str, Decimal] = {}
    for posting in added:
        currency = _cost_currency(posting) or next(iter(moved))
        if (cost := _stated_cost(posting)) is None:
            return False
        stated[currency] = stated.get(currency, Decimal(0)) + cost[0]
        slack[currency] = slack.get(currency, off) + cost[1]
    return any(
        abs(stated.get(currency, Decimal(0)) - moved.get(currency, Decimal(0))) > slack.get(currency, Decimal(0))
        for currency in {*moved, *stated}
    )


def _books_difference(
    entry: Any,
    booked: Iterable[Any],
    added: list[Any],
    lots: list[MovedLot],
    bought: list[Any],
    income: str,
    expenses: str,
) -> bool:
    """Whether an entry books as income what its units come back at over the cost of the `lots` that left (w1/704).

    Then the lots were sold and bought back. That difference is what selling
    them at the cost their units come back at realizes, and an income account
    takes it, or a loss an expense account: at least half of it, as the sale
    may be at another price than the purchase, or net of a fee. When cash,
    another lot or equity takes most of it, nothing is realized, and the
    units keep their dates: a return of capital, a spin-off, a cost restated.
    A dividend, a fee or the gain on a fraction beside one takes little of
    it, or goes the other way, and a dividend that pays for the units
    `bought` beside it takes none.

    `booked` is the entry's postings at cost, its reductions with their lots'.
    """

    def states(leg: Any) -> bool:
        # Asked of the leg, not by looking it up in a list: Beancount cannot
        # compare one given no amount with another of its account (w1/712).
        return isinstance(getattr(leg.units, "number", None), Decimal)

    legs = [*booked, *(leg for leg in entry.postings if leg.cost is None)]
    numbered = [leg for leg in legs if states(leg)]
    default = lots[0].cost.currency
    currencies = {lot.cost.currency for lot in lots} | {_cost_currency(posting) or default for posting in added}
    out, back = sum(lot.units for lot in lots), sum(posting.units.number for posting in added)
    cost = sum((_stated_cost(posting) or (Decimal(0),))[0] for posting in added)
    realized = Fraction(cost) * Fraction(out) / abs(Fraction(back))
    realized -= sum(Fraction(lot.units) * Fraction(lot.cost.number) for lot in lots)
    if back < 0:
        realized = -realized  # A short: bought back at more than it was sold for is a loss.
    paid = [stated for posting in bought if (stated := _stated_cost(posting))]
    for roots in ((income,), (income, expenses)):
        gains: dict[str, Decimal] = {}
        for leg in legs:
            if leg.account.split(":", 1)[0] not in roots:
                continue
            # A leg given no amount takes what the others leave.
            taken = _left_over([leg] if states(leg) else numbered)
            if taken is None:
                return True  # A cost or price left for booking to work out: no telling what the leg takes.
            for currency, number in taken.items():
                gain = -number if states(leg) else number
                digit = Decimal(1).scaleb(_exponent(number))
                if not any(abs(gain - price) <= slack + digit for price, slack in paid):
                    gains[currency] = gains.get(currency, Decimal(0)) + gain
        if len(currencies) > 1:
            if any(gains.values()):
                return True  # Bought back in another currency: no one difference to compare.
        elif realized and Fraction(gains.get(default, 0)) / realized >= Fraction(1, 2):
            return True
    return False


def _whole_lots(added: list[Any]) -> list[Any]:
    """`added` with the two postings `_total_cost_legs` writes for a lot read as that lot (w1/701).

    The costs of `29 VTI {33.33 USD, 2025-01-10}` and `1 VTI {33.43 USD,
    2025-01-10}` are no lot's; the 1000.00 USD they come to is.
    """
    from beancount.core.amount import Amount
    from beancount.core.position import Cost, CostSpec

    whole: list[Any] = []
    for posting in added:
        pair, spec = [*whole[-1:], posting], posting.cost
        costs = [cost[0] for leg in pair if (cost := _stated_cost(leg)) is not None]
        if len(costs) == 2 and spec.date and _cost_currency(posting):
            units, total = sum((leg.units.number for leg in pair), Decimal(0)), sum(costs, Decimal(0))
            # The cost per unit is rounded to the total's last digit, so it says how the total was written.
            with suppress(InvalidOperation, TypeError):
                total = total.quantize(pair[0].cost.number_per) if total else total
            lot = Cost(Decimal(0), spec.currency, spec.date, spec.label)
            legs = _total_cost_legs(posting.account, units, posting.units.currency, lot, total) if units else []
            if [(leg.account, leg.units, leg.cost) for leg in _booked_legs(legs)] == [
                (leg.account, leg.units, Cost(leg.cost.number_per, leg.cost.currency, leg.cost.date, leg.cost.label))
                for leg in pair
            ]:
                spec = CostSpec(None, total, spec.currency, spec.date, spec.label, False)
                whole[-1] = posting._replace(units=Amount(units, posting.units.currency), cost=spec)
                continue
        whole.append(posting)
    return whole


def _rounded_off(added: Sequence[Any], moved: Decimal | Fraction) -> list[Fraction]:
    """How far each posting's share of the old units `moved` may be from the ones it stands for in a split (w1/783).

    `9.333333` and `34.666667` for 7 and 26 at 4 for 3 are 6.99999975 and
    26.00000025 of the 33: a broker rounds every posting's units, or cuts them
    all, so each is less than a last digit off, and its share by what the
    others are off as well.
    """
    units = [Fraction(abs(posting.units.number)) for posting in added]
    whole = sum(units, Fraction(0))
    digit = Fraction(10) ** min(_exponent(posting.units.number) for posting in added) * Fraction(moved) / whole
    return [digit * max(1 - number / whole, number / whole * (len(units) - 1)) for number in units]


def _slivers(
    added: Sequence[Any], parts: Sequence[Mapping[Any, Decimal | Fraction]], held: Mapping[Any, Decimal] | None = None
) -> int:
    """How many parts of a lot that a split cuts up are finer than the units its postings give (w1/783).

    `parts` is the old units each posting takes of a lot. One cut in two on
    purpose has parts that the new units tell; 0.00000025 of it is what those
    were rounded by. A lot is cut by several postings that take of it, or by
    one that leaves some of what is `held`.
    """
    units = [abs(posting.units.number) for posting in added]
    whole, moved = Fraction(sum(units, Decimal(0))), sum((Fraction(sum(part.values())) for part in parts), Fraction(0))
    digits = whole / moved / Fraction(10) ** min(map(_exponent, units))
    takers = Counter(lot for part in parts for lot in part)
    return sum(
        (Fraction(taken) * digits).denominator != 1
        for part in parts
        for lot, taken in part.items()
        if takers[lot] > 1 or (held and held[lot] != taken)
    )


#: How many mixes of lots are tried for the one a posting's cost averages.
_LOT_MIXES = 1000


@dataclass
class _LotShares:
    """The moved lots as they are handed out to the postings that add the commodity back (w1/701)."""

    added: list[Any]
    lots: list[MovedLot]  # in the order they leave
    left: list[Fraction]  # the units of each not handed out yet
    parts: list[dict[int, Fraction]]  # the units each posting takes, by lot
    transfer: bool  # each unit that arrives is one that left, as in a split it is not
    stated: list[tuple[Decimal, Decimal] | None]  # each posting's `_stated_cost`
    near: Fraction = Fraction(0)  # how near a lot is to the units a posting stands for, as a part of those, to be them
    off: Sequence[Fraction] = ()  # the same in units, by posting: how far the rounding of new units may put it off

    @classmethod
    def of(cls, added: list[Any], lots: list[MovedLot], transfer: bool | None = None) -> _LotShares:
        """None handed out yet, in a transfer when as many units arrive as leave or `transfer` says so."""
        if transfer is None:
            transfer = sum(lot.units for lot in lots) == sum(abs(posting.units.number) for posting in added)
        left = [Fraction(lot.units) for lot in lots]
        return cls(added, lots, left, [{} for _ in added], transfer, [_stated_cost(posting) for posting in added])

    def readings(self) -> list[_LotShares]:
        """A transfer as it is; a split with its new units as typed, and as rounded in their last digit (w1/783).

        A share of those that does not end is rounded either way, so a lot
        all but used up is.
        """
        ways: list[dict[str, Any]] = [{}]
        if not self.transfer:
            off = _rounded_off(self.added, sum(self.left, Fraction(0)))
            ways = [{"near": Fraction(1, 100_000)}, {"off": off}]
        return [replace(self, left=list(self.left), parts=[{} for _ in self.added], **way) for way in ways]

    def whole(self) -> _LotShares:
        """These shares, for a split with the parts of a lot that leave in several postings put together (w1/783)."""
        if self.transfer:
            return self
        lots: dict[tuple[str, Any], MovedLot] = {}
        for lot in self.lots:
            place = (lot.account, lot.cost)
            lots[place] = replace(lot, units=lots[place].units + lot.units) if place in lots else lot
        return replace(self, lots=list(lots.values()), left=[Fraction(lot.units) for lot in lots.values()])

    def needs(self) -> dict[int, Fraction]:
        """The old units each posting with no lot yet stands for: its own units, or in a split its share of the rest."""
        asked = {at: Fraction(abs(self.added[at].units.number)) for at, taken in enumerate(self.parts) if not taken}
        if self.transfer:
            return asked
        ratio = sum(self.left) / (sum(asked.values()) or Fraction(1))
        return {at: units * ratio for at, units in asked.items()}

    def taken(self, part: Mapping[int, Fraction]) -> list[MovedLot]:
        """The lots in `part`, each of the size it takes."""
        sizes = {
            lot: self.lots[lot].units if units == self.lots[lot].units else Decimal(units.numerator) / units.denominator
            for lot, units in part.items()
        }
        return [replace(self.lots[lot], units=units) for lot, units in sizes.items()]

    def missed(self, at: int, part: Mapping[int, Fraction]) -> Fraction:
        """By how much a posting's stated cost, if it states one, misses what those units cost."""
        owed = sum((units * Fraction(self.lots[lot].cost.number) for lot, units in part.items()), Fraction(0))
        cost = self.stated[at]
        return Fraction(0) if cost is None else abs(Fraction(cost[0]) - owed)

    def costs(self, at: int, part: Mapping[int, Fraction]) -> bool:
        """Whether a posting's stated cost is what those units cost, within its last digit."""
        cost, currency = self.stated[at], _cost_currency(self.added[at])
        return (
            cost is not None
            and self.missed(at, part) <= cost[1]
            and all(currency in (None, self.lots[lot].cost.currency) for lot in part)
        )

    def named(self, at: int, lot: int) -> bool:
        """Whether a lot has the date and label a posting names, if it names any."""
        spec, held = self.added[at].cost, self.lots[lot].cost
        return (not spec.date or spec.date == held.date) and (not spec.label or spec.label == held.label)

    def close(self, at: int, need: Fraction) -> Fraction:
        """How near a lot is to the `need` of a posting that stands for all of it."""
        return need * self.near + (self.off[at] if self.off else 0)

    def is_all(self, at: int, need: Fraction, lot: int) -> bool:
        """Whether the `need` of a split's posting is all that is left of a lot, by units that were rounded (w1/783)."""
        left = self.left[lot]
        return bool(self.off) and left > 0 and abs(left - need) <= self.close(at, need)

    def draw(self, at: int, need: Fraction, order: Iterable[int]) -> dict[int, Fraction]:
        """`need` units for a posting from the lots in `order`, by lot; none when they hold too few."""
        close = self.close(at, need)
        part: dict[int, Fraction] = {}
        for lot in order:
            if units := self.left[lot]:
                part[lot] = units if abs(units - need) <= close else min(need, units)
                need -= part[lot]
            if need <= close:
                break
        return {} if need > close else part

    def give(self, at: int, part: dict[int, Fraction]) -> None:
        """Hand a posting those units, if any."""
        self.parts[at] = part
        for lot, units in part.items():
            self.left[lot] -= units

    def give_named(self) -> None:
        """Hand out the lots that postings name by cost, date or label, and those a cost averages."""
        every = range(len(self.lots))
        dated = {at for at, posting in enumerate(self.added) if posting.cost.date or posting.cost.label}
        for by_cost, by_date in ((True, True), (True, False), (False, True)):
            needs = self.needs()
            found = {
                at: [
                    lot
                    for lot in every
                    if (self.costs(at, {lot: need}) if by_cost else at in dated)
                    and (self.named(at, lot) or not by_date)
                ]
                for at, need in needs.items()
            }
            # A date tells more than a cost, and the posting with the fewest lots to choose from goes first.
            for at in sorted(found, key=lambda at: (at not in dated, len(found[at]), at)):
                # Lots the cost cannot tell apart within its last digit stay in order, but for one it is exactly, and
                # one that the units are.
                missed = {lot: self.missed(at, {lot: needs[at]}) for lot in found[at]}
                apart = {
                    lot: (bool(off) if by_cost else off, not self.is_all(at, needs[at], lot))
                    for lot, off in missed.items()
                }
                self.give(at, self.draw(at, needs[at], sorted(apart, key=apart.__getitem__)))
        # A broker rounds a split's new units, so a total may be a whole lot's where the units are not its share.
        for at in self.needs():
            whole = [lot for lot in every if self.left[lot] == self.lots[lot].units]
            paid = [lot for lot in whole if self.costs(at, {lot: self.left[lot]})]
            if paid and not self.transfer:
                lot = min(paid, key=lambda lot: not self.named(at, lot))
                self.give(at, {lot: self.left[lot]})
        for at, need in self.needs().items():
            if self.stated[at] is None:
                continue
            mixes = itertools.chain.from_iterable(itertools.combinations(every, size) for size in every[2:])
            orders = itertools.chain((every[start:] for start in every), itertools.islice(mixes, _LOT_MIXES))
            parts = (self.draw(at, need, order) for order in orders)
            self.give(at, next((part for part in parts if part and self.costs(at, part)), {}))

    def give_sized(self) -> None:
        """Hand each posting with no lot yet the one that its rounded units are at the ratio of them all (w1/783)."""
        for at, need in self.needs().items():
            if fits := [lot for lot in range(len(self.lots)) if self.is_all(at, need, lot)]:
                lot = min(fits, key=lambda lot: abs(self.left[lot] - need))
                self.give(at, {lot: self.left[lot]})

    def give_rest(self) -> None:
        """Hand out what is left in the order it leaves."""
        for at, need in self.needs().items():
            self.give(at, self.draw(at, need, range(len(self.lots))))
        self.give_spare()

    def give_spare(self) -> None:
        """Hand a split's posting that is most short the lots too small for units of their own (w1/783).

        A dividend's 0.0012 shares are none of the 1.50 and 1.00 typed for 30 and 20 at 1 for 20.
        """
        if self.transfer or not any(self.left) or not all(self.parts):
            return
        units = [Fraction(abs(posting.units.number)) for posting in self.added]
        ratio = sum(Fraction(lot.units) for lot in self.lots) / sum(units)
        short = [number * ratio - sum(part.values()) for number, part in zip(units, self.parts, strict=True)]
        at = short.index(max(short))
        self.parts[at] |= {lot: self.parts[at].get(lot, 0) + units for lot, units in enumerate(self.left) if units}
        self.left = [Fraction(0)] * len(self.left)

    def give_ranked(self, whole_first: bool) -> None:
        """Hand out the lots postings name by date or label, then the cheapest to the posting at the least per unit.

        A cut per unit, or in proportion, leaves the lots in that order
        (w1/704). With `whole_first`, a posting takes a lot of just its units
        before others.
        """
        ranked = sorted(range(len(self.lots)), key=lambda lot: self.lots[lot].cost.number)
        for at, need in self.needs().items():
            if self.added[at].cost.date or self.added[at].cost.label:
                self.give(at, self.draw(at, need, [lot for lot in ranked if self.named(at, lot)]))
        needs = self.needs()
        # Per unit that arrives: the old units a posting stands for are none once a dated one took them all (w1/783).
        units = [Fraction(abs(posting.units.number)) for posting in self.added]
        for at in sorted(needs, key=lambda at: Fraction((self.stated[at] or (0,))[0]) / units[at]):
            need = needs[at]
            order = sorted(ranked, key=lambda lot: self.left[lot] != need) if whole_first else ranked
            self.give(at, self.draw(at, need, order))

    @property
    def strain(self) -> Fraction:
        """How far the costs stated are from the lots', least where each unit's cost changed by the same amount."""
        return sum(
            (self.missed(at, part) ** 2 / sum(part.values()) for at, part in enumerate(self.parts) if part), Fraction(0)
        )

    @property
    def pieces(self) -> list[list[MovedLot]]:
        """The old units behind each posting, as the lots they come out of, oldest first."""
        pieces: list[list[MovedLot]] = []
        for part in self.parts:
            merged: dict[tuple[str, Any], MovedLot] = {}
            for lot in self.taken(part):
                place = (lot.account, lot.cost)
                merged[place] = replace(lot, units=merged[place].units + lot.units) if place in merged else lot
            pieces.append(sorted(merged.values(), key=lambda lot: lot.cost.date or datetime.date.min))
        return pieces

    @property
    def slivers(self) -> int:
        """How many of a split's parts of a lot are what its new units were rounded by."""
        if self.transfer or not any(self.parts):
            return 0
        parts: list[dict[Any, Fraction]] = [{} for _ in self.parts]
        for part, taken in zip(parts, self.parts, strict=True):
            for lot, units in taken.items():
                place = self.lots[lot].account, self.lots[lot].cost
                part[place] = part.get(place, Fraction(0)) + units
        return _slivers(self.added, parts)

    @property
    def agreement(self) -> tuple[bool, int, int, int]:
        """How well the shares fit what the postings state: each takes a lot, at its cost, of its date, to the digit."""
        places = list(enumerate(self.parts))
        return (
            all(self.parts),
            sum(self.stated[at] is None or self.costs(at, part) for at, part in places),
            sum(all(self.named(at, lot) for lot in part) for at, part in places),
            sum(not self.missed(at, part) for at, part in places),
        )


def _best_shares(added: list[Any], lots: list[MovedLot], transfer: bool | None = None) -> _LotShares:
    """The moved `lots`, which come in the order they leave, handed out to the postings that add the commodity (w1/701).

    They go out in that order unless another way agrees better with the
    costs, dates and labels the postings state. That way, a posting takes the
    lot it names, or those its cost averages, and the ones that name none
    share the rest in order. Either way, a split's new units are read as they
    leave the fewest `_slivers` of a lot and no posting without one, whatever
    costs were worked out from the rounded units (w1/783).
    """
    start = _LotShares.of(added, lots, transfer)
    in_order, by_name = start.readings(), start.whole().readings()
    for shares in in_order:
        shares.give_rest()
    for shares in by_name:
        shares.give_named()
        shares.give_sized()
        shares.give_rest()
    ways = [max(read, key=lambda shares: (all(shares.parts), -shares.slivers)) for read in (in_order, by_name)]
    return max(ways, key=lambda shares: (shares.agreement, -shares.slivers))


def _not_spent(entry: Any, leaving: list[tuple[int, MovedLot]], expenses: str) -> list[tuple[int, MovedLot]]:
    """`leaving`, lots by the line of the posting that gives them up, less those an expense takes at cost (w1/704).

    A fee paid in the coin beside a purchase of it, or shares given away: they
    are gone, so what the entry adds does not bring them back.
    """
    spent = [
        leg.units.number
        for leg in entry.postings
        if leg.cost is None and leg.price is None and isinstance(getattr(leg.units, "number", None), Decimal)
        if leg.account.split(":", 1)[0] == expenses
    ]
    worth: dict[int, Decimal] = {}
    for line, lot in leaving:
        worth[line] = worth.get(line, Decimal(0)) + lot.units * lot.cost.number
    gone = {
        line
        for line, cost in worth.items()
        if any(abs(cost - number) <= Decimal(1).scaleb(_exponent(number)) / 2 for number in spent)
    }
    return [(line, lot) for line, lot in leaving if line not in gone]


def _nearest_shares(added: list[Any], lots: list[MovedLot]) -> _LotShares:
    """The moved `lots` handed out to postings that bring them back at other costs, each to the one nearest (w1/704).

    They go out in the order they leave unless a posting names its lot's date
    or label, or the lots taken by cost come nearer the costs stated.
    """
    start = _LotShares.of(added, lots)
    ways: list[_LotShares] = []
    for hand_out in (
        _LotShares.give_rest,
        partial(_LotShares.give_ranked, whole_first=True),
        partial(_LotShares.give_ranked, whole_first=False),
    ):
        read = start.readings()
        for shares in read:
            hand_out(shares)
        ways.append(max(read, key=lambda shares: (all(shares.parts), shares.agreement[2], -shares.slivers)))
    return max(ways, key=lambda shares: (all(shares.parts), shares.agreement[2], -shares.strain))


def _bought_beside(added: list[Any], lots: list[MovedLot]) -> list[Any]:
    """The undated postings of `added` that buy units beside the move of `lots` (w1/704).

    A posting that writes a date stands for units that moved, or is a lot
    dated on purpose. Of the others, the ones that are part of the move are
    those with which the entry reads best: every posting costs what its lots
    did (a transfer or a split); else as many units come back as left, or one
    posting for each of several lots, all in one ratio; and of such readings,
    the one whose costs are nearest the lots'. Where there is none, a posting
    with a date leaves the others bought, and so does a cost above the lots';
    a split beside a return of capital costs less.
    """
    undated = [posting for posting in added if not posting.cost.date]
    whole, recosted = sum(lot.units for lot in lots), _recosted(added, lots)
    if (
        not undated
        or any(_stated_cost(posting) is None for posting in added)
        or (not recosted and sum(abs(posting.units.number) for posting in added) == whole)
    ):
        return []
    held: dict[tuple[str, Any], Decimal] = {}
    for lot in lots:
        held[lot.account, lot.cost] = held.get((lot.account, lot.cost), Decimal(0)) + lot.units

    def even(back: list[Any]) -> bool:
        units = sorted(abs(posting.units.number) for posting in back)
        ratios = {Fraction(new) / Fraction(old) for new, old in zip(units, sorted(held.values()), strict=False)}
        return sum(units) == whole or (len(units) == len(held) > 1 and len(ratios) == 1)

    def over(back: list[Any]) -> Decimal:
        stated = sum(cost[0] for posting in back if (cost := _stated_cost(posting)))
        return stated - sum((lot.units * lot.cost.number for lot in lots), Decimal(0))

    def reads(back: list[Any]) -> tuple[bool, bool, Fraction]:
        shares = _nearest_shares(back, lots)
        costs = enumerate(shares.stated)
        fits = all(cost and shares.missed(at, shares.parts[at]) <= 2 * cost[1] for at, cost in costs)
        return fits, even(back), -shares.strain

    if reads(added)[0]:
        return []
    ways = itertools.chain.from_iterable(itertools.combinations(undated, size) for size in range(len(added)))
    tried = [
        (bought, [posting for posting in added if not any(posting is other for other in bought)])
        for bought in itertools.islice(ways, _LOT_MIXES)
    ]
    clear = [(bought, back) for bought, back in tried if even(back) or not _recosted(back, lots)]
    # Each reading hands out every lot, so of many only those that cost about what the lots did are read.
    clear.sort(key=lambda way: abs(over(way[1])))
    limit = 1 + 100 * _LOT_MIXES // (len(added) * len(lots))
    readings = [(reads(back), bought) for bought, back in clear[:limit]]
    best, bought = max(readings, key=lambda reading: reading[0], default=((False, False), ()))
    if any(best[:2]):
        return list(bought)
    if not recosted:
        return []  # A split whose costs are rounded further than their digits.
    cheaper = [(reads(back), bought) for bought, back in tried[:limit] if over(back) <= 0]
    if not cheaper or len(undated) < len(added):
        return undated
    return list(max(cheaper, key=lambda reading: reading[0])[1])


def _without_trades(entry: Any, added: list[Any], lots: list[MovedLot]) -> tuple[list[Any], list[MovedLot]]:
    """`added` and `lots` less the units a transaction buys, or gives up for good, beside its move (w1/701).

    Counted in, they made the move a split: `10 VTI {}` beside `5 VTI {200.00
    USD}` bought for cash was told to carry two thirds of its lot's cost. A
    posting is a purchase when its cost is no moved lot's and either its date
    is none's too or the units arrive in full without it. Where fewer units
    arrive in other accounts than left, at costs that do not make up for it,
    and the legs without a cost take the difference, the rest is given up.
    """
    adding = sum((abs(posting.units.number) for posting in added), Decimal(0))
    over = sum((lot.units for lot in lots), Decimal(0)) - adding
    if not over:
        return added, lots
    shares = _best_shares(added, lots)
    strange = [
        posting
        for at, posting in enumerate(added)
        if shares.stated[at] is not None
        and not shares.costs(at, shares.parts[at])
        and posting.cost.date not in {lot.cost.date for lot in lots}
        and not any(shares.costs(at, {lot: Fraction(abs(posting.units.number))}) for lot in range(len(shares.lots)))
    ]
    undated = [posting for posting in strange if not posting.cost.date]
    for bought in ([posting for posting in strange if posting.cost.date], undated):
        rest = [posting for posting in added if not any(posting is other for other in bought)]
        whole = over + sum(abs(posting.units.number) for posting in bought) == 0
        if bought and rest and (whole or bought is not undated):
            return _without_trades(entry, rest, lots)
    if over < 0 or not _pays_out(entry) or {leg.account for leg in added} & {lot.account for lot in lots}:
        return added, lots
    kept = _best_shares(added, lots, transfer=True)
    if (kept.agreement, -kept.strain) < (shares.agreement, -shares.strain):
        return added, lots  # The costs stated are a split's, or nearer one's.
    moved = [
        replace(lot, units=lot.units - Decimal(left.numerator) / left.denominator)
        for lot, left in zip(lots, kept.left, strict=True)
        if left != lot.units
    ]
    if all(not left or left == lot.units for lot, left in zip(lots, kept.left, strict=True)):
        return added, moved
    # What no posting takes is part of a lot, though whole lots may come to the difference: those are given up.
    every = range(len(lots))
    spent = itertools.chain.from_iterable(itertools.combinations(every, size) for size in every[1:])
    moves = [
        [lot for at, lot in enumerate(lots) if at not in gone]
        for gone in itertools.islice(spent, _LOT_MIXES)
        if sum(lots[at].units for at in gone) == over
    ]
    tried = moves[: _LOT_MIXES // len(lots)]
    return added, max(tried, key=lambda whole: _best_shares(added, whole).agreement, default=moved)


def _pays_out(entry: Any) -> bool:
    """Whether a transaction's legs with no cost take in or give out anything on their own."""
    totals: dict[str, Decimal] = {}
    for posting in entry.postings:
        if posting.cost is None:
            number = getattr(posting.units, "number", None)
            if posting.price is not None or not isinstance(number, Decimal):
                return True
            totals[posting.units.currency] = totals.get(posting.units.currency, Decimal(0)) + number
    return any(totals.values())


def _shared_costs(added: list[Any], lots: list[MovedLot], pieces: list[list[MovedLot]]) -> list[list[Decimal]]:
    """What each of the `pieces` cost, so that those of one lot sum to what it cost.

    A posting's share of a lot need not end: 20 of the 30 new units of a
    3-for-1 split stand for 6.67 of 10 old ones. Such a cost is rounded to
    the lot's last digit, or kept as the posting states it when that is as
    near, and the last posting with none takes the rest (w1/701).
    """
    costs = [[lot.units * lot.cost.number for lot in taken] for taken in pieces]
    places: dict[tuple[str, Any], list[tuple[int, int]]] = {}
    for at, taken in enumerate(pieces):
        for part, lot in enumerate(taken):
            places.setdefault((lot.account, lot.cost), []).append((at, part))
    for (account, cost), shares in places.items():
        if all(_exponent(pieces[at][part].units) > -20 for at, part in shares):
            continue
        owed = _trimmed(sum(lot.units for lot in lots if (lot.account, lot.cost) == (account, cost)) * cost.number)
        digit = Decimal(1).scaleb(max(_exponent(owed), -10))
        kept = {
            (at, part): cost_stated[0]
            for at, part in shares
            if len(pieces[at]) == 1
            and (cost_stated := _stated_cost(added[at])) is not None
            and abs(cost_stated[0] - costs[at][part]) < digit * len(shares)
        }
        if len(kept) == len(shares) and sum(kept.values()) != owed:
            kept = {place: stated for place, stated in kept.items() if added[place[0]].cost.date}
        *rounded, last = [place for place in shares if place not in kept] or [shares[-1]]
        kept |= {(at, part): costs[at][part].quantize(digit) for at, part in rounded}
        kept.setdefault(last, owed - sum(kept.values()))
        for (at, part), number in kept.items():
            costs[at][part] = number
    return costs


def _shared_units(posting: Any, taken: list[MovedLot], places: int | None = None) -> list[Decimal]:
    """A posting's units shared out over the lots it takes, in proportion to what it takes of each.

    A share that does not end is rounded to `places`, by default six past the
    units' own or the 18 decimals that a token has, but to no more digits than
    Beancount counts with and no fewer than three of the smallest share:
    0.00000088 of 3.36 is not nothing (w1/783).
    """
    units = abs(posting.units.number)
    with localcontext(prec=100):  # Of coins with 18 decimals, the products are longer than what is told of them.
        old, parts = sum((lot.units for lot in taken), Decimal(0)), [units * lot.units for lot in taken]
        own = min(_exponent(units), 0)
        places = min(own, max(own - 6, -18)) if places is None else places
        shares, last = [part / old for part in parts], units.adjusted() - 27
        digit = Decimal(1).scaleb(min(max(places, last), min(share.adjusted() for share in shares) - 2))
        # One that does not end is 100 digits long.
        ended = [share if _exponent(share) >= last else share.quantize(digit) for share in shares[:-1]]
        return [*ended, units - sum(ended, Decimal(0))]


def _dated_legs(
    added: list[Any], lots: list[MovedLot], *, recosted: bool = False
) -> list[tuple[list[str], list[str], list[str]]]:
    """For each posting that adds the moved commodity, the postings that keep the moved lots' costs and dates.

    `_best_shares` says which of the `lots`, given in the order they leave,
    are behind each posting. A transfer adds what it moved, so each leg names
    its lot's cost per unit; a split adds another number of units for the
    same total, so each leg names that total in the total-cost form, or two
    lots whose costs sum to it where it does not divide evenly into the units
    (w1/556); those totals come back beside the legs. A posting that takes
    one lot and states its own cost keeps that cost, with the lot's date,
    unless it misses what the moved units cost, as `30 VTI {33.3333 USD}`
    misses 1000.00 USD by 0.0010: then the legs carry the lot's own cost, and
    what the stated one came to comes back beside them (w1/558). When the
    move is `recosted`, by a return of capital or a spin-off, each leg keeps
    the cost stated instead (w1/704).
    """
    if recosted:
        shares = _nearest_shares(added, lots)
        return [_recosted_legs(posting, taken) for posting, taken in zip(added, shares.pieces, strict=True)]
    shares = _best_shares(added, lots)
    transfer, pieces = shares.transfer, shares.pieces
    legs: list[tuple[list[str], list[str], list[str]]] = []
    for posting, taken, costs in zip(added, pieces, _shared_costs(added, lots, pieces), strict=True):
        commodity = posting.units.currency
        written: list[str] = []
        uneven: list[str] = []
        restated: list[str] = []
        for lot, owed, share in zip(taken, costs, _shared_units(posting, taken), strict=True):
            signed = -share if posting.units.number < 0 else share
            cost, total = lot.cost, None if transfer else owed
            typed = _typed_cost(posting.cost, lot.cost) if len(taken) == 1 else None
            if typed is not None:
                spec, whole = typed
                stated = spec.number * share if whole is None else whole
                # Booking spreads a total over the units, and that is the cost a lot bought for a total has.
                spread = whole is not None and whole / share * share == owed
                if spec.currency == lot.cost.currency and (stated == owed or (transfer and spread)):
                    cost, total = typed
                    if transfer and total is not None:
                        written.append(f"{posting.account} {format(signed, 'f')} {commodity} {_lot_spec(cost, total)}")
                        continue
                else:
                    cost = spec._replace(number=lot.cost.number, currency=lot.cost.currency)
                    how = f"at {format(spec.number, 'f')} {spec.currency} come to" if whole is None else "come to"
                    if spec.currency != lot.cost.currency or not spread:
                        restated.append(
                            f"{format(share, 'f')} {commodity} {how} {format(stated, 'f')} {spec.currency}"
                            f"{'' if whole is None else ' in all'}, not the {format(owed, 'f')} {lot.cost.currency} "
                            "the moved units cost"
                        )
            if total is None:
                written.append(f"{posting.account} {format(signed, 'f')} {commodity} {_lot_spec(cost)}")
                continue
            split = _total_cost_legs(posting.account, signed, commodity, cost, total)
            if len(split) > 1:
                uneven.append(f"{format(total, 'f')} {cost.currency} over {format(share, 'f')} {commodity}")
            written.extend(split)
        legs.append((written, uneven, restated))
    return legs


def _recosted_legs(posting: Any, taken: list[MovedLot]) -> tuple[list[str], list[str], list[str]]:
    """`_dated_legs` for one posting that states another cost than its lots `taken` had: that cost, with their dates."""
    spec, commodity = posting.cost, posting.units.currency
    (total, _), units = _stated_cost(posting) or (Decimal(0), None), abs(posting.units.number)
    given = Decimal(0)
    written: list[str] = []
    uneven: list[str] = []
    for lot, share in zip(taken, _shared_units(posting, taken), strict=True):
        cost = lot.cost._replace(
            currency=_cost_currency(posting) or lot.cost.currency, label=spec.label or lot.cost.label
        )
        signed = -share if posting.units.number < 0 else share
        if isinstance(spec.number_per, Decimal) and not isinstance(spec.number_total, Decimal):
            cost = cost._replace(number=spec.number_per)
            written.append(f"{posting.account} {format(signed, 'f')} {commodity} {_lot_spec(cost)}")
            continue
        owed = total - given if lot is taken[-1] else (total * share / units).quantize(total)
        given += owed
        split = _total_cost_legs(posting.account, signed, commodity, cost, owed)
        if len(split) > 1:
            uneven.append(f"{format(owed, 'f')} {cost.currency} over {format(share, 'f')} {commodity}")
        written.extend(split)
    return written, uneven, []


def _undated_swap(
    entry: Any, given: Mapping[int, list[Any]], arriving: Mapping[int, tuple[Any, Any]], options: Mapping[str, Any]
) -> UndatedSwap | None:
    """What `entry`, which gives lots up with no price for units at cost, is told of the dates of those units (w1/708).

    By line, `given` is what each posting takes out of its lots as booked, and
    `arriving` each other posting as booked and as written.

    None when every new unit of another commodity has a date or takes the
    place of a lot of the entry's own day, and when money is on either side: a
    currency held at cost, or units that cost exactly one each, as a money
    market fund or a stablecoin does. That is a purchase or a sale.
    """
    from beancount.core.interpolate import compute_residual, infer_tolerances

    from bea_engine.csv_mapper import _iso_currencies

    leaving = [leg for legs in given.values() for leg in sorted(legs, key=lambda leg: leg.cost.date)]
    old, new = {leg.units.currency for leg in leaving}, {leg.units.currency for leg, _ in arriving.values()}
    written = {line: leg for line, (_, leg) in arriving.items()}
    undated = [line for line, leg in written.items() if leg.units.currency not in old and not leg.cost.date]
    ways = [{leg.units.number.compare(0) for leg in legs} for legs in (leaving, written.values())]
    if (
        not undated
        or ways not in ([{-1}, {1}], [{1}, {-1}])
        or any(leg.cost.number == 1 for leg in (*leaving, *(leg for leg, _ in arriving.values())))
        or not (old | new).isdisjoint({*(options.get("operating_currency") or ()), *_iso_currencies()})
    ):
        return None
    lots: dict[tuple[Any, ...], MovedLot] = {}
    for leg in leaving:
        place = (leg.account, leg.units.currency, leg.cost)
        lot = MovedLot(leg.account, abs(leg.units.number), leg.units.currency, leg.cost)
        lots[place] = replace(lot, units=lot.units + lots[place].units) if place in lots else lot
    legs: list[str] = []
    uneven: list[str] = []
    # Of numbers too wide to share out, the lots alone are named.
    with suppress(ArithmeticError):
        shares = _swap_shares(list(lots.values()), written, undated)
        if shares is not None:
            if all(cost.date == entry.date for share in shares.values() for cost, _, _ in share):
                return None
            offered = {line: _carrying_legs(written[line], shares[line]) for line in undated}
            # In place of the postings typed, they balance as those do, to the last digit of a cost.
            postings: list[Any] = []
            for line in (posting.meta["lineno"] for posting in entry.postings):
                postings += given.get(line) or (
                    _booked_legs(offered[line][0]) if line in offered else [arriving[line][0]]
                )
            tolerances = infer_tolerances(postings, options)  # type: ignore[no-untyped-call]
            if compute_residual(postings).is_small(tolerances):  # type: ignore[no-untyped-call]
                legs = [leg for own, _ in offered.values() for leg in own]
                uneven = [total for _, totals in offered.values() for total in totals]
    return UndatedSwap(
        entry.meta["lineno"],
        entry.date,
        tuple(written[line] for line in undated),
        tuple(lots.values()),
        tuple(legs),
        tuple(uneven),
        old.isdisjoint(new) and len(old) + len(new) > 2,
    )


# A lot behind new units, as its cost, with how many of the units are its own and what those cost in all.
_LotShare = tuple[Any, Decimal, Decimal]


def _swap_shares(
    lots: list[MovedLot], arriving: Mapping[int, Any], undated: Collection[int]
) -> dict[int, list[_LotShare]] | None:
    """The lots behind each of a swap's `undated` postings, by line; None where the entry does not say (w1/708).

    Each cost currency balances on its own, and where each account does too,
    as in one ticker change written for several accounts, its lots stay there.
    """
    shares: dict[int, list[_LotShare]] = {}
    for currency in {lot.cost.currency for lot in lots}:
        held = [lot for lot in lots if lot.cost.currency == currency]
        taken = {line: leg for line, leg in arriving.items() if leg.cost.currency == currency}
        sides = [
            (
                [lot for lot in held if lot.account == account],
                {line: leg for line, leg in taken.items() if leg.account == account},
            )
            for account in {lot.account for lot in held}
        ]
        if sum(len(legs) for _, legs in sides) < len(taken) or not all(_evens_out(*side) for side in sides):
            sides = [(held, taken)]
        for given, legs in sides:
            new = [line for line in legs if line in undated]
            found = _carried_shares(
                given, [leg for line, leg in legs.items() if line not in new], [legs[line] for line in new]
            )
            if found is None:
                return None
            shares |= zip(new, found, strict=True)
    return shares if len(shares) == len(undated) else None


def _evens_out(lots: list[MovedLot], arriving: Mapping[int, Any]) -> bool:
    """Whether units cost what `lots` did, within a last digit; one whose cost is left open takes the difference."""
    costs = [_stated_cost(leg) for leg in arriving.values()]
    off = sum((lot.units * lot.cost.number for lot in lots), Decimal(0)) - sum(cost[0] for cost in costs if cost)
    return bool(costs) and (None in costs or abs(off) <= sum(cost[1] for cost in costs if cost))


def _carried_shares(lots: list[MovedLot], dated: list[Any], undated: list[Any]) -> list[list[_LotShare]] | None:
    """`_swap_shares` for `lots` given up for `dated` and `undated` units that cost the same in all.

    Lots of one date give it to every posting. Otherwise the cost that comes
    back with a lot's date, as the old shares' does in a spin-off, is that
    lot's, and the rest of each lot goes over to the undated units: to the
    posting whose cost says so, or to them all alike, since each old share is
    given what the next one is.
    """
    stated = [_stated_cost(leg) for leg in undated]
    rest = [lot.units * lot.cost.number for lot in lots]
    returned = [(leg, _stated_cost(leg)) for leg in dated]
    # Booking fills the one cost left open with what the others leave.
    others = [cost for cost in [*stated, *(cost for _, cost in returned)] if cost]
    left = _to_cents(sum(rest, Decimal(0)) - sum(cost[0] for cost in others))
    totals = [left if cost is None else cost[0] for cost in stated]
    if len({lot.cost.date for lot in lots}) > 1:
        back = [Decimal(0)] * len(lots)
        beside: list[set[str]] = [set() for _ in lots]
        for leg, cost in returned:
            fits = [at for at, lot in enumerate(lots) if lot.cost.date == leg.cost.date]
            if len(fits) > 1:
                fits = [
                    at
                    for at in fits
                    if lots[at].account == leg.account and leg.cost.label in (None, lots[at].cost.label)
                ]
            if len(fits) != 1 or cost is None:
                return None
            rest[fits[0]] -= cost[0]
            beside[fits[0]].add(leg.units.currency)
            if leg.units.currency == lots[fits[0]].currency:
                back[fits[0]] += abs(leg.units.number)
        if min(rest) < -_DUST:
            return None
        kept = [at for at, cost in enumerate(rest) if cost > _DUST]
        alike = {(lots[at].currency, Fraction(back[at]) / Fraction(lots[at].units)) for at in kept}
        shared = any(leg.units.currency in beside[at] for at in kept for leg in undated)
        lots, rest = [lots[at] for at in kept], [rest[at] for at in kept]
        if len({lot.cost.date for lot in lots}) > 1 and (len(alike) > 1 or shared):
            return None
    if not lots:
        return None  # New units that cost nothing.
    if len({lot.cost.date for lot in lots}) == 1:
        cost = lots[0].cost if len(lots) == 1 else lots[0].cost._replace(label=None)
        return [[(cost, abs(leg.units.number), total)] for leg, total in zip(undated, totals, strict=True)]
    commodities = {leg.units.currency for leg in undated}
    if len(commodities) == 1 < len(undated):
        per = [_exact_quotient(cost, lot.units) for lot, cost in zip(lots, rest, strict=True)]
        if all(per):
            own = [replace(lot, cost=lot.cost._replace(number=number)) for lot, number in zip(lots, per, strict=True)]
            shares = _best_shares(undated, own)
            if shares.agreement[:2] == (True, len(undated)):
                pieces = shares.pieces
                costs = _shared_costs(undated, own, pieces)
                return [
                    [(lot.cost, *share) for lot, *share in zip(taken, _shared_units(leg, taken), paid, strict=True)]
                    for leg, taken, paid in zip(undated, pieces, costs, strict=True)
                ]
    elif len(commodities) < len(undated):
        return None
    split: list[list[Decimal]] = []
    for at, total in enumerate(totals):
        owed = [cost - sum(paid[lot] for paid in split) for lot, cost in enumerate(rest)]
        if at < len(totals) - 1:
            digit = Decimal(1).scaleb(max(-10, min(_exponent(total), -2)))
            owed = [(cost * total / sum(rest)).quantize(digit) for cost in rest[:-1]]
            owed.append(total - sum(owed))
        split.append(owed)
    if min(map(min, split)) <= 0:
        return None
    return [
        [(lot.cost, *share) for lot, *share in zip(lots, _shared_units(leg, lots), paid, strict=True)]
        for leg, paid in zip(undated, split, strict=True)
    ]


def _carrying_legs(leg: Any, shares: list[_LotShare]) -> tuple[list[str], list[str]]:
    """`leg` written once for each lot whose `shares` it is, with that lot's date, and the totals split in two (w1/708).

    One lot leaves the cost as typed.
    """
    written: list[str] = []
    uneven: list[str] = []
    for lot, units, total in shares:
        cost = lot._replace(label=leg.cost.label or lot.label)
        signed = f"{leg.account} {'-' if leg.units.number < 0 else ''}{format(units, 'f')} {leg.units.currency}"
        if len(shares) == 1 and (typed := _typed_cost(leg.cost, cost)) is not None:
            written.append(f"{signed} {_lot_spec(*typed)}")
            break
        total = _to_cents(total)
        each = _exact_quotient(total, units)
        if each is not None and _exponent(each.normalize()) >= -10:
            places = min(_exponent(each.normalize()), max(_exponent(total), -2))
            own = [f"{signed} {_lot_spec(cost._replace(number=each.quantize(Decimal(1).scaleb(places))))}"]
        else:
            own = _total_cost_legs(leg.account, units.copy_sign(leg.units.number), leg.units.currency, cost, total)
            if len(own) > 1:
                uneven.append(f"{format(total, 'f')} {cost.currency} over {format(units, 'f')} {leg.units.currency}")
        written += own
    if leg.price is not None and isinstance(leg.price.number, Decimal):
        written = [f"{posting} @ {format(leg.price.number, 'f')} {leg.price.currency}" for posting in written]
    return written, uneven


@dataclass(frozen=True)
class _SharedLots:
    """Which lots each posting of a move takes (w1/697)."""

    given: list[MovedLot]
    parts: list[dict[Any, Decimal]]  # the units of each that the postings take, by account
    ordered: set[str]  # the accounts whose lots were picked in their booking's order, no posting naming them
    strayed: bool  # a posting names a lot that holds too few of the units it takes

    @property
    def into(self) -> list[tuple[Any, Decimal]]:
        """What each account takes, lot by lot, as `_move_legs` reads it."""
        return [taker for part in self.parts for taker in part.items()]

    def pieces(self, count: int) -> list[list[MovedLot]]:
        """What each of `count` postings takes of the lots, where the accounts are their places in order (w1/783)."""
        lots = list(zip(self.given, self.parts, strict=True))
        return [[replace(lot, units=part[at]) for lot, part in lots if at in part] for at in range(count)]


def _share_lots(
    gives: list[Any],
    takes: list[Any],
    lots: list[MovedLot],
    *,
    opened_first: bool = True,
    off: Mapping[Any, Fraction] | None = None,
) -> _SharedLots | None:
    """Share the `lots` held out to the postings that take a move's units in; None when they do not cover it.

    A posting that names a lot takes that lot while it lasts. The others take
    from the lots the move already opened, so a fee comes out of the lot its
    transfer moved, and then in the order given (`opened_first` False leaves
    only that order). A posting that names a cost no lot is held at buys the
    units back rather than moving them, and gets None.

    `off` is how far rounding may put the units asked for off, by the posting's
    account: one that is nearer to all that is left of a lot, or of the units
    given up, takes that. What no posting reaches then goes to the one most
    short (w1/783).
    """
    left = [lot.units for lot in lots]
    owed = [-posting.units.number for posting in gives]
    parts: list[dict[str, Decimal]] = [{} for _ in lots]
    near = off or {}
    short: dict[str, Decimal] = {}
    sources = sorted(range(len(gives)), key=lambda at: _names_no_lot(gives[at].cost))
    ordered: set[str] = set()

    def draw(taker: Any, need: Decimal, allowed: Callable[[MovedLot], bool], close: Fraction | int = 0) -> Decimal:
        # Takes up to `need` units for `taker` from the allowed lots; what is still missing.
        for source in sources:
            posting = gives[source]
            fit = [
                at
                for at, lot in enumerate(lots)
                if left[at] and lot.account == posting.account and _spec_matches(posting, lot.cost) and allowed(lot)
            ]
            for at in sorted(fit, key=lambda at: opened_first and not parts[at]):
                whole = min(owed[source], left[at])
                if need <= 0 or whole <= 0:
                    break
                if abs(need - whole) < close:
                    short[taker.account], need = need - whole, whole
                count = min(need, whole)
                if len(fit) > 1 and not parts[at]:
                    ordered.add(posting.account)
                parts[at][taker.account] = parts[at].get(taker.account, Decimal(0)) + count
                left[at] -= count
                owed[source] -= count
                need -= count
        return need

    rest: list[tuple[Any, Decimal]] = []
    strayed = False
    for posting in sorted(takes, key=lambda posting: _names_no_lot(posting.cost)):
        need = posting.units.number
        if not _names_no_lot(posting.cost):
            if not any(_spec_matches(posting, lot.cost) for lot in lots):
                return None
            close = near.get(posting.account, 0)
            need = draw(posting, need, lambda lot, posting=posting: _spec_matches(posting, lot.cost), close)  # type: ignore[misc]
            strayed |= need > 0
        rest.append((posting, need))
    if any(draw(posting, need, lambda lot: True, near.get(posting.account, 0)) for posting, need in rest if need):
        return None
    if short and (spare := sum(owed, Decimal(0))):
        most = max(rest, key=lambda taker: short.get(taker[0].account, Decimal(0)))[0]
        if draw(most, spare, lambda lot: True):
            return None
    shared = _SharedLots([], [], ordered, strayed)
    for lot, taken in zip(lots, parts, strict=True):
        if taken:
            units = sum(taken.values(), Decimal(0))
            # As typed where it can be: `4`, not the `4.0` that 3.9 and a fee of 0.1 add up to.
            typed = (-posting.units.number for posting in gives)
            shared.given.append(replace(lot, units=next((number for number in typed if number == units), units)))
            shared.parts.append(taken)
    return shared


def _split_lots(
    gives: list[Any], takes: list[Any], lots: list[MovedLot]
) -> tuple[_SharedLots, list[str], list[str]] | None:
    """The `lots` a split in one account takes, the postings that keep them, and notes on those (w1/699).

    A split gives up old units and takes new ones for the same total cost, so
    the old units behind each new posting are its share of them all. Where a
    broker rounded the new units, that is the lot, or what is given up of it,
    that is as near as the rounding allows (w1/783), else the share to the old
    units' last digit, or the old posting of the same rank. None when no lots
    cost what the new units do: units bought back at another cost, which is a
    sale beside a purchase.
    """
    if not lots:
        return None  # A commodity that the account does not hold.
    out, back = [-leg.units.number for leg in gives], [leg.units.number for leg in takes]
    moved, adding = sum(out, Decimal(0)), sum(back, Decimal(0))

    def slivers(found: tuple[_SharedLots, list[str], list[str]]) -> int:
        parts = [{lot.cost: lot.units for lot in piece} for piece in found[0].pieces(len(takes))]
        return _slivers(takes, parts, {lot.cost: lot.units for lot in lots})

    exact = [_exact_quotient(units * moved, adding) for units in back]
    typed = _split_by(gives, takes, [units for units in exact if units], lots) if all(exact) else None
    if any(off := _rounded_off(takes, moved)):
        # Rounded units may end as a share of the old ones, and are no more exact for it: 6.99999975 is 7.
        parts = [Fraction(units) * Fraction(moved) / Fraction(adding) for units in back]
        rounded = _split_by(gives, takes, [Decimal(part.numerator) / part.denominator for part in parts], lots, off)
        if rounded and (typed is None or slivers(rounded) < slivers(typed)):
            return rounded
    if typed:
        return typed
    digit = Decimal(1).scaleb(max(-12, min(_exponent(units) for units in (*out, *(lot.units for lot in lots)))))
    ways = [[(units * moved / adding).quantize(digit) for units in back]]
    if len(out) == len(back):
        ranks = {at: rank for rank, at in enumerate(sorted(range(len(back)), key=back.__getitem__))}
        ways.append([sorted(out)[ranks[at]] for at in range(len(back))])
    for shares in ways:
        if all(shares) and sum(shares) == moved and (found := _split_by(gives, takes, shares, lots)):
            return found
    return None


def _split_by(
    gives: list[Any], takes: list[Any], olds: list[Decimal], lots: list[MovedLot], off: Sequence[Fraction] = ()
) -> tuple[_SharedLots, list[str], list[str]] | None:
    """`_split_lots` with the old units behind each new posting given, each `off` by less than that.

    Each new posting is read as a transfer of its old units, at the cost of
    the lot its own cost and date name, so `_share_lots` picks the lots. It
    keeps the cost typed, dated as its lot is; one that averages several lots
    becomes one posting per lot, each at its own lot's cost. Of units that are
    `off`, none may leave a part of a lot finer than the old units are.
    """
    from beancount.core.amount import Amount
    from beancount.core.interpolate import compute_residual

    near = [Decimal(part.numerator) / part.denominator for part in off] or [Decimal(0)] * len(takes)
    asked = [
        leg._replace(
            account=at, units=Amount(units, leg.units.currency), cost=_split_source(leg, units, lots, near[at])
        )
        for at, (leg, units) in enumerate(zip(takes, olds, strict=True))
    ]
    asked.sort(key=lambda leg: sum(part is None for part in _cost_terms(leg.cost, None)))
    shared = _share_lots(gives, asked, lots, opened_first=False, off=dict(enumerate(off)))
    if shared is None:
        return None
    finest = min(_exponent(units) for units in (*(leg.units.number for leg in gives), *(lot.units for lot in lots)))
    if off and any(_exponent(units) < finest for _, units in shared.into):
        return None
    pieces = shared.pieces(len(takes))
    dearest = max(lot.cost.number for lot in lots)
    if any(_recosted([leg], taken, part * dearest) for leg, taken, part in zip(takes, pieces, near, strict=True)):
        return None
    legs: list[str] = []
    notes: list[str] = []
    uneven: list[str] = []
    restated: list[str] = []
    for given in shared.given:
        legs.append(f"{given.account} -{format(given.units, 'f')} {given.currency} {given.spec}")
        for leg, taken in zip(takes, pieces, strict=True):
            if taken[-1].cost != given.cost:
                continue
            written, odd, missed = _new_units(leg, taken)
            legs += written
            uneven += odd
            restated += missed
            notes += _redated(leg, sorted({lot.cost.date for lot in taken}))
    if not compute_residual(_booked_legs(legs)).is_empty():  # type: ignore[no-untyped-call]
        return None  # Costs so long that no posting carries them exactly.
    # A posting whose lot holds too few of its units took others at the same cost, so none strayed.
    return replace(shared, strayed=False), legs, [*_rewritten_costs(uneven, restated), *notes]


def _new_units(leg: Any, taken: list[MovedLot]) -> tuple[list[str], list[str], list[str]]:
    """`leg`, a split's new posting, written for each of the old lots `taken`, with `_dated_legs`' notes on the costs.

    The cost typed is kept where it is what the lot's old units cost to the
    last digit. Otherwise the posting carries that cost.
    """
    from beancount.core.amount import Amount
    from beancount.core.position import CostSpec

    legs: list[str] = []
    uneven: list[str] = []
    restated: list[str] = []
    per, total, commodity = leg.cost.number_per, leg.cost.number_total, leg.units.currency
    for lot, units in zip(taken, _shared_units(leg, taken, places=-6), strict=True):
        cost = lot.cost
        part = leg._replace(units=Amount(units, commodity))
        owed = _trimmed(lot.units * cost.number)
        stated, how = (
            (per * units, f" at {format(per, 'f')} {cost.currency}") if isinstance(per, Decimal) else (None, "")
        )
        if isinstance(total, Decimal):
            stated, how = None if per or len(taken) > 1 else total, ""
        if stated != owed:
            if stated is not None and (len(taken) == 1 or not _recosted([part], [lot])):
                restated.append(
                    f"{format(units, 'f')} {commodity}{how} come to {format(stated, 'f')} {cost.currency}, not the "
                    f"{format(owed, 'f')} {cost.currency} the old units cost"
                )
            # Per unit where that is exact and short: a bulk row's `amount` cannot spell a total.
            each = cost.number if units == lot.units else _exact_quotient(owed, units)
            if each is not None and units != lot.units:
                places = min(_exponent(each), _exponent(owed))
                each = each.quantize(Decimal(1).scaleb(places)) if places >= -10 else None
            whole = owed if each is None else None
            part = part._replace(cost=CostSpec(each, whole, cost.currency, None, leg.cost.label, False))
        written, odd, _ = _dated_legs([part], [lot])[0]
        legs += written
        uneven += odd
    return legs, uneven, restated


def _split_source(leg: Any, units: Decimal, lots: list[MovedLot], off: Decimal) -> Any:
    """The cost that names the lot behind a split's new posting, `units` being the old units it stands for.

    The posting's total cost, to its last digit, says what those cost. Of the
    lots at such a cost, its date and label name one that has them, and then
    one that holds the units goes before one that does not. The units are `off`
    by less than that, so those of a lot as near are all of it, and a total
    worked out from the new ones is as far off. None when it names no lot: no
    cost is stated, nor a lot's date, or it averages several.
    """
    from beancount.core.position import CostSpec

    def stands_for(lot: MovedLot) -> Decimal:
        return lot.units if abs(lot.units - units) < off else units

    if _names_no_lot(leg.cost):
        # Units say which lot it is where rounding leaves no other.
        alike = [lot.cost for lot in lots if abs(lot.units - units) < off]
        if len(alike) == 1:
            return CostSpec(alike[0].number, None, alike[0].currency, alike[0].date, alike[0].label, False)
    number, _, day, label = _cost_terms(leg.cost, leg.units)
    slack = off * max(lot.cost.number for lot in lots)
    fits = [lot for lot in lots if not _recosted([leg], [replace(lot, units=stands_for(lot))], slack)]
    if not fits:
        return None
    if dated := [lot for lot in fits if lot.cost.date == day]:
        fits = dated
    else:
        day = None
    if label and (labeled := [lot for lot in fits if lot.cost.label == label]):
        fits = labeled
    else:
        label = None
    currency = None
    if number is not None:
        total = number * leg.units.number
        near = min(
            fits, key=lambda lot: (lot.units < stands_for(lot), abs(total - stands_for(lot) * lot.cost.number))
        ).cost
        number, currency = near.number, near.currency
    return CostSpec(number, None, currency, day, label, False)


def _booked_legs(legs: Iterable[str]) -> list[Any]:
    """The postings `legs` write, each with a cost that names its number, currency and date, as booking reads them."""
    from beancount.core.position import Cost
    from beancount.parser import booking_full, parser

    entry: Any = parser.parse_string('2000-01-01 * ""\n' + "".join(f"  {leg}\n" for leg in legs))[0][0]
    booked = []
    for leg in entry.postings:
        number = booking_full.compute_cost_number(leg.cost, leg.units)  # type: ignore[no-untyped-call]
        booked.append(leg._replace(cost=Cost(number, leg.cost.currency, leg.cost.date, leg.cost.label)))
    return booked


def _split_form(legs: Sequence[str], count: int, what: str = "a split", new: str = "its date") -> str:
    """The advice to write a split of `count` lots, or `what` else, as `legs` (w1/699, w1/705).

    `new` is what the legs give the new units, empty when they are only the old ones.
    """
    *written, last = [shlex.quote(leg) for leg in legs]
    named = "the lot on the old units" if count == 1 else "each lot on its old units"
    named += f" and {new} on the new ones" if new else ""
    return f"For {what}, name {named}: {', '.join(written)}{' and ' if written else ''}{last}."


def _typed_cost(typed: Any, lot: Any) -> tuple[Any, Decimal | None] | None:
    """A cost spec as typed, with the moved `lot`'s date, and its total if typed so; None when it states no number."""
    per = typed.number_per if isinstance(typed.number_per, Decimal) else None
    total = typed.number_total if isinstance(typed.number_total, Decimal) else None
    if total is not None and not per:
        per = None  # `{{1000.00 USD}}` parses with a per-unit 0 beside its total.
    if (per is None) == (total is None):
        return None
    cost = lot._replace(
        number=per if per is not None else lot.number,
        currency=typed.currency if isinstance(typed.currency, str) and typed.currency else lot.currency,
        label=typed.label or lot.label,
    )
    return cost, total
