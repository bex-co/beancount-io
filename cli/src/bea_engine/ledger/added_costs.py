"""The costs a write adds that Beancount books as something the user did not mean, each a refusal of its own."""

from __future__ import annotations

import datetime
import heapq
import itertools
import math
import os
import shlex
from collections import defaultdict
from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

from bea_engine.ledger.entry_places import _meta_location
from bea_engine.ledger.lot_specs import (
    MovedLot,
    _cost_spec_text,
    _cost_terms,
    _lot_matches,
    _lots_taken,
    _spec_matches,
    _taken_in_order,
)
from bea_engine.ledger.refusals import CandidateRejected, _collapse_repeats, _ErrorRecord
from bea_engine.ledger.text import lexer_lines
from bea_engine.query import format_error


@dataclass(frozen=True)
class SelfCost:
    """A new posting booked at a cost in its own commodity: `self_rate_tail`'s words for it, and where it is."""

    account: str
    tail: str
    number: int  # 1-based, in the transaction's posting order
    source: Path
    lineno: int


class SelfCostRejected(CandidateRejected):
    """New postings that booked at a cost in their own commodity, which a write refuses (w1/355).

    `self_rate_tail` judges a parsed posting, where `{}`, `{2026-01-10}` and
    `{"lbl"}` name no currency yet. Booking then takes it from the other legs,
    and on a deposit or a card charge that is the units' own: the account
    held a USD lot at 1 USD beside its cash, which `report holdings` listed as
    an investment and no later plain posting reduced. The locations place each
    posting for a batch writer; `refused` lets a single write word it as it
    words the typed `{USD}`.
    """

    def __init__(self, refused: list[SelfCost]) -> None:
        records = [
            _ErrorRecord(
                item.tail, f"Proposed append (not written): {item.account} {item.tail}", item.lineno, [], item.source
            )
            for item in refused
        ]
        super().__init__(
            "A new posting would be held at a cost in its own commodity; nothing was written.",
            details=_collapse_repeats(records),
            locations=[(item.source, item.lineno) for item in refused],
            records=records,
        )
        self.refused = refused


def _booked_self_costs(entries: list[Any], filenames: dict[Path, Path], target: Path, lines: int) -> list[SelfCost]:
    """The postings appended past `target`'s first `lines` lines that booked at a cost in their own commodity."""
    from beancount.core.data import Transaction
    from beancount.core.position import Cost

    from bea_engine import managed_load

    refused: list[SelfCost] = []
    for entry in entries:
        path = Path(entry.meta.get("filename", ""))
        source = filenames.get(path, path)
        line = entry.meta.get("lineno")
        if not isinstance(entry, Transaction) or not isinstance(line, int) or line <= lines:
            continue
        if source.resolve() != target:
            continue
        # Booking may regroup the postings by currency; their lines keep the order they were written in.
        order = sorted({at for posting in entry.postings if isinstance(at := (posting.meta or {}).get("lineno"), int)})
        for posting in entry.postings:
            at = (posting.meta or {}).get("lineno")
            if isinstance(posting.cost, Cost) and isinstance(at, int):
                tail = managed_load.self_rate_tail(posting)
                if tail is not None:
                    refused.append(SelfCost(posting.account, tail, order.index(at) + 1, source, at))
    return refused


@dataclass(frozen=True)
class LateLot:
    """A new posting that opens or adds to a lot dated after its own transaction (w1/549)."""

    account: str
    number: int  # 1-based, in the transaction's posting order
    lot: datetime.date
    date: datetime.date
    adds: bool
    source: Path
    lineno: int

    @property
    def tail(self) -> str:
        """What the posting does wrong, worded to follow the posting's name."""
        return (
            f"{'adds to' if self.adds else 'opens'} a lot dated {self.lot}, after its transaction's date "
            f"{self.date}. A lot's date is the day its units were acquired, so a sale before {self.lot} "
            "would report a negative holding period."
        )

    @property
    def hint(self) -> str:
        """Both ways to write it: the lot without its date, or the transaction on the lot's day."""
        return f"Drop the lot's date so booking dates it {self.date}, or date the transaction {self.lot}."


class LateLotRejected(CandidateRejected):
    """New postings that open or add to a lot dated after their own transaction, which a write refuses (w1/549).

    A lot dated before its entry is a transfer-in that keeps the original
    purchase date; one dated after the entry that buys it cannot happen, so
    it is almost always a mistyped year. Beancount accepts it, and a sale
    before that date then reported a negative holding period, filed under
    "One year or less". The locations place each posting for a batch writer.
    """

    def __init__(self, late: list[LateLot]) -> None:
        records = [
            _ErrorRecord(
                "lot dated after its transaction",
                f"Proposed append (not written): {item.account} {item.tail}",
                item.lineno,
                [item.hint],
                item.source,
            )
            for item in late
        ]
        super().__init__(
            "A new lot would be dated after the transaction that acquires it; nothing was written.",
            details=_collapse_repeats(records),
            locations=[(item.source, item.lineno) for item in late],
            records=records,
        )
        self.late = late


def late_lots(entries: list[Any], filenames: Mapping[Path, Path], target: Path, lines: int) -> list[LateLot]:
    """The postings appended past `target`'s first `lines` lines that open or add to a lot dated after their entry.

    Booking keeps an augmenting posting's own lot date, so one later than
    the entry's is the date as typed. A reduction takes the date of the lot
    it selects, whatever that is, and stays: as Beancount's booking does, a
    posting reduces when its account holds that commodity with the opposite
    sign before it, the transaction's earlier postings included.
    """
    from beancount.core.data import Transaction
    from beancount.core.inventory import Inventory
    from beancount.core.position import Cost

    def own(entry: Any) -> bool:
        line = entry.meta.get("lineno")
        if not isinstance(entry, Transaction) or not isinstance(line, int) or line <= lines:
            return False
        path = Path(entry.meta.get("filename", ""))
        return filenames.get(path, path).resolve() == target

    def lot_date(entry: Any, posting: Any) -> datetime.date | None:
        # The lot date booking kept, when it is later than the entry's own.
        cost = posting.cost
        if isinstance(cost, Cost) and isinstance(cost.date, datetime.date) and cost.date > entry.date:
            return cost.date
        return None

    watched = {
        (posting.account, posting.units.currency)
        for entry in entries
        if own(entry)
        for posting in entry.postings
        if lot_date(entry, posting) is not None
    }
    if not watched:
        return []
    held: dict[tuple[str, str], Inventory] = {}
    late: list[LateLot] = []
    for entry in entries:
        if not isinstance(entry, Transaction):
            continue
        mine = own(entry)
        postings: list[Any] = entry.postings
        # Booking may regroup the postings by currency; their lines keep the order they were written in.
        order = sorted({at for posting in postings if isinstance(at := (posting.meta or {}).get("lineno"), int)})
        for posting in postings:
            units = posting.units
            key = (posting.account, getattr(units, "currency", None))
            if key not in watched or not isinstance(units.number, Decimal):
                continue
            lots = held.setdefault(key, Inventory())
            at = (posting.meta or {}).get("lineno")
            lot = lot_date(entry, posting) if mine else None
            if lot is not None and isinstance(at, int) and not lots.is_reduced_by(units):  # type: ignore[no-untyped-call]
                path = Path(entry.meta.get("filename", ""))
                adds = lots.get((units.currency, posting.cost)) is not None
                late.append(
                    LateLot(posting.account, order.index(at) + 1, lot, entry.date, adds, filenames.get(path, path), at)
                )
            lots.add_position(posting)
    return late


@dataclass(frozen=True)
class CurrencyLessCost:
    """A new posting adding units at a cost that names no currency, which booking found nowhere else (w1/637)."""

    account: str
    number: int  # 1-based, in the transaction's posting order
    cost: Any  # the parsed `CostSpec`: `{250.00}`, `{}` or `{250.00, "lot"}`
    currency: str  # the currency the refusal writes the cost in
    stated: tuple[str, ...]  # the currencies the other postings state
    others: tuple[int, ...]  # the other postings at a cost that names no currency either
    amountless: tuple[str, ...]  # the accounts of the postings left without an amount
    purchase: bool  # no other posting takes the commodity out, so the posting buys it
    entry: Any  # the transaction, as written
    source: Path
    lineno: int
    made: str = ""  # what to write instead, where the units may be made of others that the transaction gives up

    @property
    def why(self) -> str:
        """What is missing, and why the other postings do not give it."""
        if self.others:
            numbers = " and ".join(str(number) for number in self.others)
            if len(self.others) > 1:
                why = f"the costs on postings {numbers} name none either"
            else:
                why = f"the cost on posting {numbers} names none either"
        elif self.stated:
            why = f"the other postings state more than one ({', '.join(self.stated)})"
        else:
            why = "no other posting states one"
            if self.amountless:
                why += f" ({' and '.join(self.amountless)} {'have' if len(self.amountless) > 1 else 'has'} no amount)"
        return f"the cost {_cost_spec_text(self.cost)} has no currency, and {why}"

    @property
    def tail(self) -> str:
        """What is missing and what to write, worded to follow the posting's name and a colon."""
        if self.made:
            return f"{self.why}. {self.made}"
        alone = not self.stated and not self.others
        remedy = f"write '{_cost_spec_text(self.cost, self.currency)}'"
        if not isinstance(self.cost.number_per, Decimal):
            remedy = f"{'a purchase records its cost, so ' if self.purchase else ''}{remedy} with the cost per unit"
        if alone and self.amountless:
            own = "their amounts" if len(self.amountless) > 1 else "its amount"
            remedy += f", or give {' and '.join(self.amountless)} {own}"
        return f"{self.why}: {remedy}."


class CurrencyLessCostRejected(CandidateRejected):
    """New postings whose cost names no currency that booking could take from anywhere, which a write refuses (w1/637).

    A per-unit or empty cost with no currency (`{250.00}`, `{}`) takes the one
    the transaction's other postings state, or the one the account's lots are
    held in. On a first purchase beside a leg left without an amount there is
    neither, and upstream said only "Failed to categorize posting 1". The
    locations place each posting for a batch writer.
    """

    def __init__(self, costs: list[CurrencyLessCost]) -> None:
        records = [
            _ErrorRecord(
                "cost with no currency",
                f"Proposed append (not written): {item.account}: {item.tail}",
                item.lineno,
                [],
                item.source,
            )
            for item in costs
        ]
        super().__init__(
            "A new posting's cost names no currency, and nothing else gives one; nothing was written.",
            details=_collapse_repeats(records),
            locations=[(item.source, item.lineno) for item in costs],
            records=records,
        )
        self.costs = costs


def currency_less_costs(
    entries: list[Any],
    errors: list[Any],
    options: Mapping[str, Any],
    filenames: Mapping[Path, Path],
    target: Path,
    lines: int,
) -> list[CurrencyLessCost]:
    """The postings appended past `target`'s first `lines` lines that add units at a cost booking gave no currency.

    Booking takes a missing cost currency from the transaction's other
    postings, when they state one currency and no other posting needs it, or
    from the lots the account holds, and drops the transaction with "Failed to
    categorize posting N" when neither gives one. Only a posting adding units
    is named here; one that gives them up is `lot_currencies`' to answer.
    """
    from beancount.core.data import Open
    from beancount.core.number import MISSING

    found: list[CurrencyLessCost] = []
    opened: dict[str, list[str]] | None = None
    for entry, number, source in _currency_less_postings(errors, filenames, target, lines):
        postings: list[Any] = list(entry.postings)
        posting = postings[number - 1]
        cost, units = posting.cost, posting.units
        if units.number <= 0:
            continue
        stated: list[str] = []
        others: list[int] = []
        amountless: list[str] = []
        for n, other in enumerate(postings, start=1):
            if n == number:
                continue
            currency = _bucket_currency(other)
            if isinstance(currency, str):
                stated.append(currency)
            elif other.units is MISSING and other.price is None:
                amountless.append(other.account)
            elif other.cost is not None:
                others.append(n)
        if opened is None:
            opened = {entry.account: list(entry.currencies or []) for entry in entries if isinstance(entry, Open)}
        allowed = [opened.get(account) or [] for account in amountless]
        operating = list(options.get("operating_currency") or [])
        suggested = [
            *stated,
            *(currencies[0] for currencies in allowed if len(currencies) == 1),
            *operating,
            "USD",
        ][0]
        purchase = not any(
            other is not posting
            and getattr(other.units, "currency", None) == units.currency
            and isinstance(getattr(other.units, "number", None), Decimal)
            and other.units.number < 0
            for other in postings
        )
        found.append(
            CurrencyLessCost(
                posting.account,
                number,
                cost,
                suggested,
                tuple(dict.fromkeys(stated)),
                tuple(others),
                tuple(amountless),
                purchase,
                entry,
                source,
                posting.meta["lineno"],
            )
        )
    return found


def _currency_less_postings(
    errors: list[Any], filenames: Mapping[Path, Path], target: Path, lines: int
) -> Iterator[tuple[Any, int, Path]]:
    """Each posting appended past `target`'s first `lines` lines whose cost booking found no currency for.

    It comes as its transaction as written, its 1-based number there and its
    file. A total cost with no currency is refused before it is written.
    """
    from beancount.core.number import MISSING
    from beancount.parser.booking_full import CategorizationError

    for error in errors:
        if not isinstance(error, CategorizationError):
            continue
        meta = error.source or {}
        at = meta.get("lineno")
        path = Path(str(meta.get("filename", "")))
        source = filenames.get(path, path)
        if not isinstance(at, int) or at <= lines or source.resolve() != target:
            continue
        for number, posting in enumerate(error.entry.postings, start=1):
            if (posting.meta or {}).get("lineno") != at:
                continue
            cost: Any = posting.cost
            if (
                cost is not None
                and cost.currency is MISSING
                and not isinstance(cost.number_total, Decimal)
                and isinstance(getattr(posting.units, "number", None), Decimal)
            ):
                yield error.entry, number, source
            break


@dataclass(frozen=True)
class LotCurrency:
    """What to write in one posting of a transaction that reduces lots at a cost naming no currency (w1/698)."""

    account: str
    number: int  # 1-based, in the transaction's posting order
    tail: str  # what is missing and what to write, worded to follow the posting's name and a colon
    also: str  # the same after the transaction's first such posting, worded to follow "In posting N, "
    entry: Any  # the transaction, as written
    source: Path
    lineno: int


class LotCurrencyRejected(CandidateRejected):
    """A refused candidate where new postings reduce lots at a cost whose currency booking found nowhere (w1/698).

    Booking looks for the currency in everything the account holds, so in an
    account with a US fund and a euro fund two lots selected by date
    (`-10 VTI {2025-01-10}`) got upstream's bare "Failed to categorize
    posting 1". It carries every error the load found, as `CandidateRejected`
    does: another order of a batch's rows can still book it.
    """

    def __init__(self, transactions: list[list[LotCurrency]], message: str, **refused: Any) -> None:
        super().__init__(message, **refused)
        self.transactions = transactions

    @property
    def advice(self) -> str:
        """What to write in each such posting of the first transaction, worded to follow the first one's name."""
        first, *others = self.transactions[0]
        return " ".join([first.tail, *(f"In posting {item.number}, {item.also}" for item in others)])


#: How many ways to complete one transaction's costs are booked to find the ones that write.
_COST_TRIALS = 64


def _cost_choices(
    columns: Sequence[list[Any]], writes: Callable[[Sequence[Any]], bool]
) -> tuple[list[list[Any]], set[int]]:
    """The costs in each of `columns` a transaction `writes` with, one from every column; empty when none do.

    Any of the costs given for one column writes with any given for the
    others: `{USD}` or `{EUR}` for a sale either fits. Where that would not
    hold, as for two sales that cannot both take one lot, each column has
    the first cost that writes, and the positions of those with others left
    come back too.
    """
    first: Sequence[Any] | None = next(
        filter(writes, itertools.islice(itertools.product(*columns), _COST_TRIALS)), None
    )
    if first is None:
        return [], set()
    choices = [
        [cost for cost in column if writes((*first[:at], cost, *first[at + 1 :]))] for at, column in enumerate(columns)
    ]
    if math.prod(map(len, choices)) <= _COST_TRIALS and all(map(writes, itertools.product(*choices))):
        return choices, set()
    return [[cost] for cost in first], {at for at, costs in enumerate(choices) if len(costs) > 1}


def lot_currencies(
    entries: list[Any],
    errors: list[Any],
    options: Mapping[str, Any],
    filenames: Mapping[Path, Path],
    target: Path,
    lines: int,
    added: Iterable[CurrencyLessCost],
) -> list[list[LotCurrency]]:
    """What to write in each new transaction that reduces lots at a cost booking found no currency for (w1/698).

    Each such posting is matched to the lots of its own commodity, and gets
    the currency they are held in, or the whole cost of each lot it could
    take where the currency alone would not tell them apart. The transaction
    is booked with those costs, against what its accounts hold where it
    sorts, and only the ones it balances with are given. When none do, the
    refusal says what is still wrong. A posting that adds units at such a
    cost in the same transaction (one of `added`, or a short moved) takes a
    lot's own cost, as a transfer does, or its currency beside the number it
    states. A transaction whose every such posting adds units is
    `currency_less_costs`' to answer.

    A transaction after a refused one is judged as if that one were written
    with its costs, so a batch's next reduction is given the next lot.
    """
    from beancount.core.data import Booking, Open, Transaction, entry_sortkey
    from beancount.core.inventory import Inventory
    from beancount.core.position import Cost, CostSpec
    from beancount.ops import validation
    from beancount.parser import booking_full

    failed: dict[tuple[Any, Any], tuple[Any, Path, list[int]]] = {}
    for entry, number, source in _currency_less_postings(errors, filenames, target, lines):
        if entry.postings[number - 1].units.number:
            failed.setdefault(_meta_location(entry), (entry, source, []))[2].append(number)
    if not failed:
        return []
    additions = {item.lineno: item for item in added}
    default = options.get("booking_method") or Booking.STRICT
    methods: dict[str, Any] = defaultdict(lambda: default)
    held: dict[str, Any] = defaultdict(Inventory)

    def booked(entry: Any, costs: Mapping[int, Any]) -> tuple[list[Any], str | None]:
        # The entry's postings with these costs, by number, and what keeps it from writing.
        legs = [leg._replace(cost=costs.get(n, leg.cost)) for n, leg in enumerate(entry.postings, start=1)]
        balances = defaultdict(Inventory, {leg.account: Inventory(held[leg.account]) for leg in legs})
        try:
            loaded, wrong = booking_full.book([entry._replace(postings=legs)], options, methods, balances)  # type: ignore[no-untyped-call]
            wrong = wrong or validation.validate_check_transaction_balances(loaded, options)  # type: ignore[no-untyped-call]
        except InvalidOperation:
            return [], "it has to calculate an amount wider than the 28 significant digits Beancount keeps"
        if not wrong:
            return loaded[0].postings, None
        place = wrong[0].source or {}
        text = format_error(wrong[0]).removeprefix(f"{place.get('filename')}:{place.get('lineno')}: ")
        return [leg for one in loaded for leg in one.postings], text.rstrip(".")

    def whole(lot: MovedLot) -> Any:
        return CostSpec(lot.cost.number, None, lot.cost.currency, lot.cost.date, lot.cost.label, False)

    def selectors(entry: Any, leg: Any, lots: list[MovedLot]) -> list[Any]:
        # The costs that could select a posting's lots: as typed with each
        # currency they are in, or lot by lot where that would be ambiguous.
        # NONE booking matches nothing, so there the whole cost is the lot.
        found: list[Any] = []
        for currency in dict.fromkeys(lot.cost.currency for lot in lots):
            cost = leg.cost._replace(currency=currency)
            if methods[leg.account] is not Booking.NONE:
                if not booking_full.book_reductions(entry, [leg._replace(cost=cost)], held, methods)[1]:  # type: ignore[no-untyped-call]
                    found.append(cost)
                    continue
            group = [lot for lot in lots if lot.cost.currency == currency]
            found += map(whole, [lot for lot in group if lot.units >= abs(leg.units.number)] or group)
        return found

    def reducible(leg: Any) -> list[MovedLot]:
        # The lots of a posting's commodity that it could reduce, in the order its account's booking takes them.
        if leg.cost is None or not isinstance(getattr(leg.units, "number", None), Decimal):
            return []
        lots = [
            lot._replace(units=lot.units._replace(number=abs(lot.units.number)))
            for lot in held[leg.account]
            if lot.cost is not None
            and lot.units.currency == leg.units.currency
            and (lot.units.number > 0) != (leg.units.number > 0)
        ]
        return _lots_taken(leg.account, lots, Decimal("Infinity"), methods[leg.account])

    def judge(entry: Any, source: Path, numbers: list[int]) -> tuple[list[LotCurrency], list[Any]]:
        # The entry's refusal, empty when each such posting adds units, and its postings as they would book.
        legs = {number: entry.postings[number - 1] for number in numbers}
        sides = {number: lots for number, leg in legs.items() if (lots := reducible(leg))}
        matching = {n: [lot for lot in lots if _spec_matches(legs[n], lot.cost)] for n, lots in sides.items()}
        # Units added at a cost no short is held at are a purchase, not a cover.
        sides = {n: lots for n, lots in sides.items() if matching[n] or legs[n].units.number < 0}
        if not sides and all(leg.units.number > 0 for leg in legs.values()):
            return [], []
        taken = [lot for leg in entry.postings for lot in reducible(leg) if _spec_matches(leg, lot.cost)]
        stated = [currency for leg in entry.postings if (currency := _bucket_currency(leg)) is not None]

        def completed(number: int, leg: Any) -> list[Any]:
            # The costs a posting could have: a reduction's lots, or the lots the units it adds came from.
            if number in sides:
                return selectors(entry, leg, matching[number])
            own = [lot for lot in taken if lot.currency == leg.units.currency]
            if not isinstance(leg.cost.number_per, Decimal):
                return list(dict.fromkeys(whole(lot) for lot in own if _spec_matches(leg, lot.cost)))
            if not own and leg.units.number < 0:
                return []  # A sale from the wrong account, more likely than a short opened.
            currencies = dict.fromkeys([*(lot.cost.currency for lot in own or taken), *stated])
            return [leg.cost._replace(currency=currency) for currency in currencies]

        def writes(costs: Sequence[Any]) -> bool:
            return booked(entry, dict(zip(numbers, costs, strict=True)))[1] is None

        columns = [completed(number, leg) for number, leg in legs.items()]
        choices, ordered = _cost_choices(columns, writes)
        notes = [
            _taken_in_order(leg.account, len(sides[n]), leg.units.currency, methods[leg.account], "it takes")
            for at, (n, leg) in enumerate(legs.items())
            if at in ordered and n in sides
        ]
        if not choices and all(columns):
            # Something else is wrong too: only the currencies are given, with what that is.
            choices = [
                [leg.cost._replace(currency=c) for c in dict.fromkeys(lot.cost.currency for lot in matching[n])]
                if n in sides and methods[leg.account] is not Booking.NONE
                else column
                for (n, leg), column in zip(legs.items(), columns, strict=True)
            ]
        choices = choices or columns
        postings: list[Any] = []
        if all(choices):
            postings, wrong = booked(entry, {n: costs[0] for n, costs in zip(numbers, choices, strict=True)})
            if wrong is not None:
                notes.append(f"Beancount would still refuse the transaction: {wrong}.")

        def words(number: int, leg: Any, costs: list[Any]) -> tuple[str, str]:
            # What the first of the entry's postings is told, and what a later one is.
            account, commodity = leg.account, leg.units.currency
            unnamed = f"the cost {_cost_spec_text(leg.cost)} names no currency"
            write = f"write {' or '.join(shlex.quote(_cost_spec_text(cost)) for cost in costs)}"
            write += ", whichever lot it takes." if len(costs) > 1 else "."
            if number in sides and not costs:
                lots = " or ".join(dict.fromkeys(shlex.quote(lot.spec) for lot in sides[number]))
                none = f"{unnamed} and matches none of the {commodity} lots {account} holds"
                none += f": name the lot it takes, {lots}."
                return none, none
            if number in sides:
                held_in = dict.fromkeys(lot.cost.currency for lot in held[account] if lot.cost is not None)
                return f"{unnamed}, and {account} holds lots in {' and '.join(held_in)}: {write}", write
            if (item := additions.get(leg.meta["lineno"])) is not None:
                return (f"{item.why}: {write}", write) if costs else (item.tail, item.tail)
            none = f"{unnamed}, and {account} holds no {commodity} lots to take one from"
            if costs:
                return f"{none}: {write}", write
            none += (
                ": name the account that holds them, or write the cost with its number and currency to open a short."
            )
            return none, none

        said = [words(*leg, costs) for leg, costs in zip(legs.items(), choices, strict=True)]
        first, later = said[-1]
        said[-1] = " ".join([first, *dict.fromkeys(notes)]), " ".join([later, *dict.fromkeys(notes)])
        return [
            LotCurrency(leg.account, number, tail, also, entry, source, leg.meta["lineno"])
            for (number, leg), (tail, also) in zip(legs.items(), said, strict=True)
        ], postings

    watched = {leg.account for entry, _, _ in failed.values() for leg in entry.postings}
    found: list[list[LotCurrency]] = []
    dropped = sorted((entry for entry, _, _ in failed.values()), key=entry_sortkey)
    for entry in heapq.merge(entries, dropped, key=entry_sortkey):
        if isinstance(entry, Open) and entry.booking:
            methods[entry.account] = entry.booking
        if not isinstance(entry, Transaction):
            continue
        postings: Iterable[Any] = entry.postings
        if (place := _meta_location(entry)) in failed:
            items, postings = judge(*failed[place])
            if items:
                found.append(items)
        for leg in postings:
            counted = isinstance(getattr(leg.units, "number", None), Decimal)
            if leg.account in watched and isinstance(leg.cost, Cost | None) and counted:
                held[leg.account].add_position(leg)
    return found


def _bucket_currency(posting: Any) -> str | None:
    """The currency booking files a parsed posting under before it infers any, as upstream's categorizing does."""
    from beancount.core.number import MISSING

    cost = posting.cost.currency if posting.cost is not None else None
    price = posting.price.currency if posting.price is not None and posting.price is not MISSING else None
    if isinstance(cost, str):
        return cost
    if isinstance(price, str):
        return price
    if cost is None and price is None and posting.units is not MISSING:
        currency = posting.units.currency
        return currency if isinstance(currency, str) else None
    return None


@dataclass(frozen=True)
class EarlySale:
    """A new sale that books ahead of a same-day purchase of its lot, where it finds too little to sell (w1/402)."""

    account: str
    currency: str
    date: datetime.date
    source: Path
    lineno: int
    purchase: Path
    purchase_line: int


class EarlySaleRejected(CandidateRejected):
    """New sales that would book before a same-day purchase in another file, which a write refuses (w1/402).

    Beancount orders one day's transactions by line number alone, whatever
    file holds them, so a sale appended at line 5 of a short root books before
    a purchase at line 5 or later of an include. A full sale then opened a
    short that the purchase covered: exit 0, a passing check, and a
    capital-gains report that listed no sale and asked for a price on the
    purchase. A partial sale broke the purchase instead, and `{}` failed with
    a bare "Too many missing numbers". `--into` the purchase's file appends
    after it, which is the remedy; the destination is never picked silently.
    """

    def __init__(self, early: list[EarlySale], root: Path) -> None:
        records = []
        for item in early:
            into = os.path.relpath(item.purchase, root.parent)
            records.append(
                _ErrorRecord(
                    "early sale",
                    f"Proposed append (not written): The sale of {item.currency} from {item.account} on "
                    f"{item.date} would book ahead of that day's purchase at "
                    f"{item.purchase}:{item.purchase_line}. Beancount books one day's transactions by line "
                    "number, whichever file holds them, so the sale finds too little of the lot to sell there.",
                    item.lineno,
                    [f"Append it after that purchase: rerun with --into {shlex.quote(into)}."],
                    item.source,
                )
            )
        super().__init__(
            "A sale would book before a purchase made the same day in another file; nothing was written.",
            details=_collapse_repeats(records),
            locations=[(item.source, item.lineno) for item in early],
            records=records,
        )


def _early_sales(
    entries: list[Any],
    errors: list[Any],
    filenames: Mapping[Path, Path],
    candidate: Path,
    target: Path,
    lines: int,
    opens_short: Callable[[Any, Any], bool],
) -> list[EarlySale]:
    """The sales appended past `target`'s first `lines` lines that book ahead of a same-day purchase of their lot.

    One is refused when a transaction of the same date in another file sorts
    after it, buying into the account and commodity it sells at a cost its own
    can match, and the matching lots held before it come to less than it
    sells: a sale the earlier holdings cover books the same wherever it lands
    (w5/730), and a purchase of another lot could not fill it. Booking drops a
    posting group it could not book, so each side is read as written: the
    appended transactions from `candidate`'s new lines, an existing one from
    the entry a load error names, when there is one.

    What covers a short is no purchase, and what opens one sells no lot
    (w1/795). `opens_short` says of a booked posting that it reads as such a
    sale and leaves the ledger's own postings the lots they had.
    """
    from beancount.core.data import Transaction
    from beancount.parser import parser

    appended: dict[int, Any] = {}
    tail = b"\n".join(lexer_lines(candidate.read_bytes())[lines:]).decode("utf-8", errors="replace")
    for entry in parser.parse_string(tail)[0]:
        if isinstance(entry, Transaction):
            appended[lines + int(entry.meta["lineno"])] = entry
    if not appended:
        return []
    resolved: dict[str, Path] = {}

    def source(entry: Any) -> Path:
        name = str(entry.meta.get("filename", ""))
        if name not in resolved:
            path = Path(name)
            resolved[name] = filenames.get(path, path).resolve()
        return resolved[name]

    def key(entry: Any) -> tuple[str, Any]:
        return str(entry.meta.get("filename", "")), entry.meta.get("lineno")

    written: dict[tuple[str, Any], Any] = {}
    for error in errors:
        named = getattr(error, "entry", None)
        if isinstance(named, Transaction):
            written.setdefault(key(named), named)

    def own(entry: Any) -> bool:
        return entry.meta.get("lineno") in appended and source(entry) == target

    def at_cost(entry: Any, negative: bool) -> list[Any]:
        # The entry's postings at cost that sell (negative) or buy, as written.
        as_written = appended[entry.meta["lineno"]] if own(entry) else written.get(key(entry), entry)
        return [
            posting
            for posting in as_written.postings
            if posting.cost is not None
            and isinstance(number := getattr(posting.units, "number", None), Decimal)
            and number
            and (number < 0) == negative
        ]

    transactions = [entry for entry in entries if isinstance(entry, Transaction)]
    sales = [
        (at, entry, sold) for at, entry in enumerate(transactions) if own(entry) and (sold := at_cost(entry, True))
    ]
    if not sales:
        return []
    dates = {entry.date for _, entry, _ in sales}
    # Same-day transactions in load order, then any an error alone still holds.
    position: dict[tuple[str, Any], int] = {}
    same_day: dict[tuple[str, Any], Any] = {}
    for at, entry in enumerate(transactions):
        if entry.date in dates:
            position[key(entry)] = at
            same_day[key(entry)] = entry
    for found, entry in written.items():
        if entry.date in dates:
            same_day.setdefault(found, entry)

    def sorts_after(other: Any, at: int, sale: Any) -> bool:
        placed = position.get(key(other))
        if placed is not None:
            return placed > at
        return int(other.meta.get("lineno") or 0) > int(sale.meta["lineno"])

    def buys(other: Any, sold: Any, wanted: tuple[Any, ...]) -> bool:
        return any(
            bought.account == sold.account
            and bought.units.currency == sold.units.currency
            and _lot_matches(wanted, _cost_terms(bought.cost, bought.units, other.date))
            for bought in at_cost(other, False)
        )

    # Each sold posting a same-day purchase of its lot sorts after, with the
    # last such purchase: appending after it books the sale after them all.
    pending: list[tuple[int, Any, Any, tuple[Any, ...], Any]] = []
    for at, sale, sold in sales:
        later = [
            other
            for other in same_day.values()
            if other.date == sale.date and not own(other) and sorts_after(other, at, sale)
        ]
        for posting in sold:
            wanted = _cost_terms(posting.cost, posting.units)
            buyers = [other for other in later if buys(other, posting, wanted)]
            if buyers:
                last = max(buyers, key=lambda other: (position.get(key(other), -1), int(other.meta.get("lineno") or 0)))
                pending.append((at, sale, posting, wanted, last))
    if not pending:
        return []
    # The booked lots in the accounts and commodities sold.
    watched = {(posting.account, posting.units.currency) for _, _, posting, _, _ in pending}
    history: dict[tuple[str, str], list[tuple[int, Any, datetime.date]]] = {}
    for at, entry in enumerate(transactions):
        for posting in entry.postings:
            lot = (posting.account, getattr(posting.units, "currency", ""))
            if (
                posting.cost is not None
                and lot in watched
                and isinstance(getattr(posting.units, "number", None), Decimal)
            ):
                history.setdefault(lot, []).append((at, posting, entry.date))

    def shorts(at: int, sale: Any, lots: list[tuple[int, Any, datetime.date]]) -> bool:
        # Whether the sale opens a short, and nothing after it brings in more of its lot than the ledger was short of.
        sold = [lot for placed, lot, _ in lots if placed == at]
        if not sold or not all(opens_short(sale, lot) for lot in sold):
            return False
        left = {lot.cost: Decimal(0) for lot in sold}
        for placed, lot, _ in lots:
            if lot.cost in left and not own(transactions[placed]):
                left[lot.cost] += lot.units.number
                if placed > at and left[lot.cost] > 0:
                    return False
        return True

    early: list[EarlySale] = []
    for at, sale, posting, wanted, purchase in pending:
        lots = history.get((posting.account, posting.units.currency), [])
        held = sum(
            (
                lot.units.number
                for placed, lot, day in lots
                if placed < at and _lot_matches(wanted, _cost_terms(lot.cost, lot.units, day))
            ),
            Decimal(0),
        )
        if held < -posting.units.number and not shorts(at, sale, lots):
            early.append(
                EarlySale(
                    posting.account,
                    posting.units.currency,
                    sale.date,
                    source(sale),
                    int(sale.meta["lineno"]),
                    source(purchase),
                    int(purchase.meta["lineno"]),
                )
            )
    return early
