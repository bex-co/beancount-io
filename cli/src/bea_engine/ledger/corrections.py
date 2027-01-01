"""What a write is told that takes a transaction back to enter it right, where a balance assertion stands on it."""

from __future__ import annotations

import datetime
import shlex
from collections import Counter, defaultdict
from collections.abc import Collection, Sequence
from decimal import Context, Decimal
from functools import cached_property
from operator import itemgetter
from typing import TYPE_CHECKING, Any

from bea_engine.ledger import rewrites, unheld_lots
from bea_engine.ledger.entry_places import _location, _plugin_origin
from bea_engine.ledger.lot_specs import _lot_spec
from bea_engine.ledger.text import bea_command
from bea_engine.query import is_padding, padding_locations

if TYPE_CHECKING:
    from bea_engine.ledger.proposal import Proposal


#: How many transactions a write may correct are named, and how many postings of one are turned round.
_NAMED, _TURNED = 3, 6
#: The digits in which amounts are compared: booking writes 27.07 as 27.06999999999999999999999999 after a `@@`.
_DIGITS = Context(prec=20)


def _number(leg: Any) -> Decimal:
    return _DIGITS.plus(leg.units.number)


def _legs(entry: Any) -> list[Any]:
    """The postings that have an amount: a plugin can leave one without."""
    return [leg for leg in entry.postings if leg.units is not None and isinstance(leg.units.number, Decimal)]


def _units(entry: Any) -> dict[tuple[str, str], Decimal]:
    """What a transaction moves of each commodity on each account."""
    units: dict[tuple[str, str], Decimal] = defaultdict(Decimal)
    for leg in _legs(entry):
        units[leg.account, leg.units.currency] += _number(leg)
    return {key: number for key, number in units.items() if number}


def _negated(units: dict[tuple[str, str], Decimal]) -> dict[tuple[str, str], Decimal]:
    return {key: number.copy_negate() for key, number in units.items()}


def _words(entry: Any) -> tuple[str, ...]:
    """Payee and narration, on one line each, as `bea add` writes them."""
    return tuple(" ".join((text or "").split()) for text in (entry.payee, entry.narration))


def _accounts(entry: Any) -> frozenset[str]:
    return frozenset(leg.account for leg in entry.postings)


def _lots_moved(entry: Any) -> Counter[tuple[Any, ...]]:
    """The postings of a transaction, whatever their order."""
    return Counter((leg.account, leg.units.currency, _number(leg), leg.cost, leg.price) for leg in _legs(entry))


class Correction:
    """What a write is told that puts a transaction right with a second one while an assertion stands on it (w1/805).

    `bea update` changes no date, payee, price, amount or lot, so such a
    mistake is taken back and entered again. Before a balance assertion each
    half alone breaks it, and "date it later" left an undone sale out of the
    books: the right one could not be written any more. One batch of both
    passes, so this names it, beside the advice for an entry that corrects
    nothing: nobody but its author knows a refund from an undoing.

    The transaction is named where the write turns all of it round, or where
    every assertion that held still holds with the two exchanged: one of the
    same day and accounts, or one of another day with the same words and
    amounts. Several that fit equally well are all named for an undoing, and
    none for an entry that may just as well be the next one of its kind.
    """

    def __init__(self, proposal: Proposal) -> None:
        self._proposal = proposal

    @cached_property
    def note(self) -> str | None:
        """The way on, said once for all the assertions that the write breaks."""
        if not (self._may_correct and self._only_assertions() and self._moving):
            return None
        if not self._undoings:
            return self._replacing() if len(self._proposal.own_transactions) == 1 else None
        undoings = {id(entry) for entry, _ in self._undoings}
        if self._right_entries or not undoings.issuperset(map(id, self._moving)):
            return self._both()
        # Shares that were sold since leave a batch to work only with the very lot bought again.
        held = all(self._lots_stay([(other, -1, other.date)]) for _, stood in self._undoings for other in stood)
        return self._taking_back() if held else None

    @property
    def _may_correct(self) -> bool:
        """Whether its author wrote the transactions one by one: a statement's rows put none right, nor does a pad."""
        proposal = self._proposal
        if proposal.imported or proposal.raw_text or proposal.rewriting is not None:
            return False
        return not any(is_padding(entry, proposal.pads) for entry in proposal.own_transactions)

    @cached_property
    def _new_errors(self) -> list[Any]:
        standing = self._proposal.preexisting
        return [error for index, error in enumerate(self._proposal.errors) if index not in standing]

    def _only_assertions(self) -> bool:
        """Whether assertions are all that the write breaks: a sale that lost its lot needs more than the two."""
        from beancount.core.data import Balance

        return all(isinstance(error.entry, Balance) and "Balance failed" in error.message for error in self._new_errors)

    # What the write and the ledger hold.

    @cached_property
    def _moving(self) -> list[Any]:
        """The write's transactions that move an account before an assertion on it that the write breaks."""
        broken = [(error.entry.date, error.entry.account, error.entry.amount.currency) for error in self._new_errors]
        return [
            entry
            for entry in self._proposal.own_transactions
            if any(
                entry.date < day and currency == commodity and rewrites._within(account, name)
                for account, commodity in _units(entry)
                for day, name, currency in broken
            )
        ]

    @cached_property
    def _stood(self) -> list[Any]:
        from beancount.core.data import Transaction

        return [entry for entry in self._proposal.before_entries if isinstance(entry, Transaction)]

    @cached_property
    def _pads(self) -> frozenset[tuple[Any, Any]]:
        """Where the ledger's own pads are, by the files they stand in."""
        return padding_locations(self._proposal.before_entries)

    def _typed(self, entry: Any) -> bool:
        """Whether a line of the ledger is this transaction: no padding, and none that a plugin made."""
        proposal = self._proposal
        if is_padding(entry, self._pads) or len(_legs(entry)) != len(entry.postings):
            return False
        return _plugin_origin(entry, "transaction", proposal.filenames, proposal.located_lines) is None

    @cached_property
    def _alike(self) -> dict[frozenset[Any], list[tuple[int, Any]]]:
        """The ledger's transactions by what they move, each with its place among them."""
        alike: dict[frozenset[Any], list[tuple[int, Any]]] = defaultdict(list)
        for place, entry in enumerate(self._stood):
            alike[frozenset(_units(entry).items())].append((place, entry))
        return alike

    def _pairs(self, units: dict[tuple[str, str], Decimal]) -> tuple[list[Any], list[tuple[Any, Any]]]:
        """The ledger's transactions that move `units`, and those among them that a later one takes back, with that:
        the last before it, so one of its own day where there is any."""
        there, back = (self._alike.get(frozenset(moved.items()), []) for moved in (units, _negated(units)))
        alive: list[Any] = []
        undone: list[tuple[Any, Any]] = []
        for _, forth, entry in sorted(
            [*((n, True, e) for n, e in there), *((n, False, e) for n, e in back)], key=itemgetter(0)
        ):
            if forth:
                alive.append(entry)
            elif alive:
                undone.append((alive.pop(), entry))
        return alive, undone

    @cached_property
    def _undoings(self) -> list[tuple[Any, list[Any]]]:
        """The write's transactions that turn one of the ledger round, each with those it may be: of its day, if any."""
        found = []
        for entry in self._proposal.own_transactions:
            units = _units(entry)
            if not units:
                continue
            stood = [
                other
                for other in self._pairs(_negated(units))[0]
                if other.date <= entry.date and _accounts(other) == _accounts(entry)
            ]
            stood = [other for other in stood if other.date == entry.date] or stood
            if stood and all(map(self._typed, stood)):
                found.append((entry, stood))
        return found

    @cached_property
    def _right_entries(self) -> list[Any]:
        """The write's other transactions on an account of one that it takes back: what may stand in its place."""
        undoings = {id(entry) for entry, _ in self._undoings}
        accounts = {account for entry, _ in self._undoings for account in _accounts(entry)}
        return [
            entry
            for entry in self._proposal.own_transactions
            if id(entry) not in undoings and not accounts.isdisjoint(_accounts(entry))
        ]

    # What it is told.

    def _at(self, entry: Any) -> str:
        return f"{_location(entry, self._proposal.filenames)}{rewrites._title(entry)} dated {entry.date}"

    @cached_property
    def _command(self) -> str | None:
        """The command that writes both, or None where the write is a batch already."""
        proposal = self._proposal
        if proposal.row(proposal.own_transactions[0].meta["lineno"]) is not None:
            return None
        into = f" --into {shlex.quote(proposal.into)}" if proposal.into is not None else ""
        # The two together leave every older error, also one that this half alone would mend.
        flag = " --allow-errors" if proposal.before_errors else ""
        return f"{bea_command(proposal.ledger)} add transactions --from FILE{into}{flag}"

    def _turned(self, entry: Any, only: Collection[int] = ()) -> str:
        """The postings that take a transaction back, or those at the places `only`, each naming its lot."""
        blank = [leg for leg in entry.postings if (leg.meta or {}).get("__automatic__")]
        texts = []
        for place, leg in enumerate(entry.postings):
            if only and place not in only:
                continue
            if len(blank) == 1 and leg is blank[0] and leg.cost is None:
                texts.append(leg.account)
                continue
            text = f"{leg.account} {leg.units.number.copy_negate():f} {leg.units.currency}"
            if leg.cost is not None:
                text += f" {_lot_spec(leg.cost)}"
            if leg.price is not None:
                # A total is that of a whole line, which booking may have split into several lots.
                alone = sum(
                    (other.meta or {}).get("lineno") == (leg.meta or {}).get("lineno") for other in entry.postings
                )
                sign, number, currency = (
                    self._proposal.written_price(leg) if alone == 1 else ("@", leg.price.number, leg.price.currency)
                )
                text += f" {sign} {number:f} {currency}"
            texts.append(text)
        return unheld_lots._and([shlex.quote(text) if " " in text else f"'{text}'" for text in texts])

    def _taking_back(self) -> str:
        """For a write that takes transactions back and holds no right ones."""
        found = {id(other): other for _, stood in self._undoings for other in stood}
        many = len(self._undoings) > 1
        command = self._command
        write = "this batch" if command is None else "this entry"
        if len(found) > _NAMED:
            which = f"{'some' if many else 'one'} of the {len(found)} transactions it turns round"
        else:
            places = [self._at(other) for other in found.values()]
            listed = (
                places[0] if len(places) == 1 else f"{', '.join(places[:-1])} {'and' if many else 'or'} {places[-1]}"
            )
            which = f"the transaction{'s' if many else ''} at {listed}"
        if all(other.date == entry.date for entry, stood in self._undoings for other in stood):
            steps = ["keep the dates" if many else "keep that date"]
        elif many:
            steps = ["date each on the day of the one it takes back"]
        else:
            steps = [
                f"date it {next(iter(found.values())).date}" if len(found) == 1 else "date it on the day of that one"
            ]
        if not many and len(found) == 1:
            ((entry, (other,)),) = self._undoings
            written = _lots_moved(entry)
            if missed := [
                place
                for place, leg in enumerate(other.postings)
                if (leg.cost is not None or leg.price is not None)
                and (leg.account, leg.units.currency, -_number(leg), leg.cost, leg.price) not in written
            ]:
                steps.append(f"post {self._turned(other, missed)}")
        them, right = ("them", "the right ones") if many else ("it", "the right entry")
        steps.append(
            f"have {right} in the same batch"
            if command is None
            else f"write it in one batch ahead of {right}: {command}"
        )
        told = f"If {write} takes back {which} to correct {them}, {unheld_lots._and(steps)}"
        return f"{told}." if command is None else told

    def _both(self) -> str | None:
        """For a batch of one undoing and one right entry that do not move the assertion alike."""
        if len(self._undoings) != 1 or len(self._right_entries) != 1 or len(self._undoings[0][1]) != 1:
            return None
        ((undoing, (other,)),), (right,) = self._undoings, self._right_entries
        if _accounts(right) != _accounts(undoing) or not {id(undoing), id(right)}.issuperset(map(id, self._moving)):
            return None
        steps = []
        if undoing.date != other.date:
            steps.append(f"date the entry that takes it back {other.date}")
        if not self._hold([(right, 1, right.date), (other, -1, other.date)]):
            steps.append("compare the amount and the date of the right entry with the statement")
        if not steps:
            return None
        return (
            f"If this batch corrects the transaction at {self._at(other)}, {unheld_lots._and(steps)}: the balance held "
            "with that one as it stands."
        )

    def _replacing(self) -> str | None:
        """For one transaction that may be the right form of one the ledger has."""
        (entry,) = self._proposal.own_transactions
        words, units, accounts = _words(entry), _units(entry), _accounts(entry)
        its_day: list[Any] = []
        other_days: list[Any] = []
        for other in self._stood:
            same_day, same_words = other.date == entry.date, _words(other) == words
            if not (same_day or same_words) or _accounts(other) != accounts:
                continue
            if same_day:
                if same_words and _lots_moved(other) == _lots_moved(entry):
                    return None  # It is there already, and is no other than this one.
                its_day.append(other)
            elif _units(other) == units:
                other_days.append(other)
        found = self._replaced(entry, its_day)
        # One of several with the same words and amounts is a payment that comes again.
        if not found and len(other_days) == 1:
            found = self._replaced(entry, other_days)
        if len(found) != 1 or not all(self._typed(stood) for stood in found[0] if stood is not None):
            return None
        ((other, taken),) = found
        command = self._command
        what = f"If {'this batch' if command is None else 'this entry'} replaces the transaction at {self._at(other)}"
        if taken is not None:
            return (
                f"{what} and the one at {self._at(taken)} was written to take that back, change its date to "
                f"{other.date} in the file, then add this again."
            )
        how = self._turned(other) if len(other.postings) <= _TURNED else "its postings turned round"
        back = f"an entry dated {other.date} that takes that one back ({how})"
        if command is None:
            return f"{what}, have {back} ahead of its row."
        return f"{what}, write it in one batch after {back}: {command}"

    def _replaced(self, entry: Any, others: Sequence[Any]) -> list[tuple[Any, Any | None]]:
        """Those of the ledger's transactions whose place `entry` can take, each with the one that took it back."""
        found = []
        for other in others:
            if not (moved := _units(other)):
                continue
            alive, undone = self._pairs(moved)
            taken = next((back for stood, back in undone if stood is other), None)
            if taken is None and any(stood.date != back.date >= other.date for stood, back in undone):
                continue  # That one may have been written to take `other` back.
            if (taken is not None or any(stood is other for stood in alive)) and self._exchanged(entry, other, taken):
                found.append((other, taken))
        return found

    # Whether the two exchanged leave the ledger as sound as it was.

    def _exchanged(self, entry: Any, other: Any, taken: Any | None) -> bool:
        """Whether `entry` can stand in the place of `other`: taken back on its day, or there already and not yet on
        that day."""
        if taken is not None:
            return self._hold([(entry, 1, entry.date), (taken, -1, taken.date), (taken, 1, other.date)])
        changes = [(entry, 1, entry.date), (other, -1, other.date)]
        return self._hold(changes) and self._lots_stay(changes)

    def _hold(self, changes: Sequence[tuple[Any, int, datetime.date]]) -> bool:
        """Whether every assertion that held does so with these transactions added, or taken out where below zero."""
        legs = [
            (leg.account, leg.units.currency, sign * _number(leg), date)
            for entry, sign, date in changes
            for leg in _legs(entry)
        ]
        return not any(
            sum(
                units
                for name, commodity, units, date in legs
                if commodity == currency
                and date < day
                and rewrites._within(name, account)
                and not any(
                    date < filled <= day
                    and unit == currency
                    and rewrites._within(name, pad)
                    and rewrites._within(pad, account)
                    for pad, unit, filled in self._filled
                )
            )
            for day, account, _, currency in self._proposal.held_assertions
        )

    @cached_property
    def _filled(self) -> list[tuple[str, str, datetime.date]]:
        """Each account that a pad fills, in what, and the day of the assertion that it meets, whatever came before."""
        from beancount.core.data import Balance

        filled: list[tuple[str, str, datetime.date]] = []
        waiting: set[tuple[str, str]] = set()
        for entry in self._proposal.before_entries:
            if is_padding(entry, self._pads):
                waiting.add((entry.postings[0].account, entry.postings[0].units.currency))
            elif waiting and isinstance(entry, Balance):
                met = {
                    pad
                    for pad in waiting
                    if pad[1] == entry.amount.currency and rewrites._within(entry.account, pad[0])
                }
                filled += [(*pad, entry.date) for pad in met]
                waiting -= met
        return filled

    def _lots_stay(self, changes: Sequence[tuple[Any, int, datetime.date]]) -> bool:
        """Whether no lot that they move is given up by more than it then holds, as one sold since would be."""
        lots = {
            (leg.account, leg.units.currency, leg.cost)
            for entry, sign, _ in changes
            for leg in _legs(entry)
            if sign < 0 and leg.cost is not None
        }
        if not lots:
            return True
        days: dict[Any, dict[datetime.date, Decimal]] = {lot: defaultdict(Decimal) for lot in lots}
        long: dict[Any, bool] = {}
        for entry, sign, date in [*((entry, 1, entry.date) for entry in self._stood), *changes]:
            for leg in _legs(entry):
                if leg.cost is not None and (lot := (leg.account, leg.units.currency, leg.cost)) in days:
                    long.setdefault(lot, leg.units.number > 0)
                    days[lot][date] += sign * _number(leg)
        for lot, moved in days.items():
            held = Decimal(0)
            for date in sorted(moved):
                held += moved[date]
                if held and (held > 0) != long[lot]:
                    return False
        return True
