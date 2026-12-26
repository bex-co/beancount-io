"""Rows of an export that the ledger already has on the account this one replaced (w1/751).

A card is lost and replaced, a bank gives its customers new account numbers, or
one account is split in two. In the ledger the balance moves to a new account,
and the first download of that account often lists the rows of the old one too.
They were blocked with "Re-date that open to …", and doing so booked them a
second time beside the balance that had brought their sum over.

So each row that nothing on the source account answers is looked for on other
balance-sheet accounts: before the source account's `open` on any of them, and
after it only on an account whose balance came here later, or that was closed
later, when the file repeats that account's rows. A row found there is a
possible duplicate. One that is not found, among others that are, gets advice
that says what it does to the balance that moved.

One equal row on an account in use proves nothing, as a bank charges one fee to
two accounts. `_weigh` says what does (w1/753).

Nor does money that moved between two accounts. A card that is paid in full and
a payment provider after each payout hold nothing either, and the transfer that
opens a second account comes from one that stays. Only an account that ended
(`_Former.ended`) is taken for an old one by what the ledger says. For any
other one the file has to list its rows (w1/755).
"""

from __future__ import annotations

import datetime
import functools
import shlex
from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from decimal import Decimal
from enum import IntEnum
from pathlib import Path
from typing import Any

from bea_engine.importing import (
    _COUNTERPART_DAYS,
    _TRANSFER_DAYS,
    _at_another_time,
    _blind_key,
    _completed,
    _fingerprint,
    _has_explicit_units,
    _HashedRow,
    _identities,
    _index_twin,
    _issued_ids,
    _leg_totals,
    _legs,
    _match_text,
    _offered_by_hash,
    _opening_balances,
    _source_legs,
    _Spot,
    _spot,
    _transfer_legs_agree,
    _twins,
    _ways,
    _where,
)
from bea_engine.ledger.text import bea_command, ledger_roots
from bea_engine.ledger.writer import normalize_entry_strings


class _How(IntEnum):
    """What makes a row one of another account's entries, the strongest first."""

    BANK_ID = 0
    IMPORTED = 1
    TEXT = 2
    DAY = 3
    NEAR = 4
    #: It has what left the account in the transaction that moved the balance, or what came here.
    LEFT = 5
    CAME = 6
    OPENING = 7


@dataclass(frozen=True)
class _Handover:
    """The transaction that moved an account's balance to `to`, and how it came on from there."""

    entry: Any
    to: str
    #: Whether it left nothing there, or ended an account closed since. Otherwise it only was the first entry of `to`.
    whole: bool
    #: Whether that was so once, here and on from `to`. A card that is paid in full is left with nothing every month.
    once: bool
    #: Whether `to` began with it, and the account it came from was done (`_handover`).
    began: bool
    #: Whether only the day of the source account's `open` says so. The day that a row asks for no longer does.
    dated: bool
    then: _Handover | None

    def said(self, name: str) -> str:
        """`The balance of Liabilities:Card moved here on 2026-02-01 (at main.bean:16)`."""
        steps = []
        step: _Handover | None = self
        while step is not None:
            steps.append(
                f"{'here' if step.then is None else f'to {step.to}'} on {step.entry.date} ({_where(step.entry)})"
            )
            step = step.then
        return f"{'The' if self.whole else 'Part of the'} balance of {name} moved {' and then '.join(steps)}"


@dataclass(frozen=True)
class _Shown:
    """What a file has of the entries of one account or more, by their amounts: a fee every month is one of them."""

    #: Of the entries that are a row on their very days.
    same_day: frozenset[tuple[str, ...]] = frozenset()
    #: Of those some days off as well, unless the file has more rows of that time that are on no account.
    near: frozenset[tuple[str, ...]] = frozenset()
    #: Of the side of the transfer that left the account.
    left: frozenset[tuple[str, ...]] = frozenset()
    #: Of the entries that the file lacks.
    lacks: frozenset[tuple[str, ...]] = frozenset()
    #: Whether a row has the text or the ID of its entry.
    worded: bool = False
    #: Whether all that the accounts held came to the source account, and once.
    emptied: bool = True

    def __add__(self, other: _Shown) -> _Shown:
        return _Shown(
            self.same_day | other.same_day,
            self.near | other.near,
            self.left | other.left,
            self.lacks | other.lacks,
            self.worded or other.worded,
            self.emptied and other.emptied,
        )

    @property
    def more(self) -> int:
        """How many more of their amounts the file has than it lacks."""
        return len(self.same_day | self.near | self.left) - len(self.lacks)

    @property
    def proves(self) -> bool:
        """Whether that is no chance, although the accounts are in use.

        Two amounts beyond as many as the file lacks do, one of them with its
        text or ID. So the rent and a fee that two accounts share do not, once
        one of them has a purchase of its own. When all that was there came
        here, and once, the side of the transfer is one of the two. For any
        other account it is none: money that is passed on looks like it.
        Entries typed by hand have other words, and can be some days off. On an
        account emptied once two do without the words, and three with the near
        ones and that side.
        """
        same_day, lacks = len(self.same_day), len(self.lacks)
        if not self.emptied:
            return self.worded and same_day - lacks >= 2
        return same_day - lacks >= 2 or self.more >= 3 or (self.worded and len(self.same_day | self.left) - lacks >= 2)


@dataclass
class _Former:
    """An account that may hold rows of this file, and what the file and the ledger say of it."""

    name: str
    #: The last day a row can be one of its: the day its balance moved, or the day it was closed.
    until: datetime.date
    handover: _Handover | None = None
    closed: Any = None
    #: What the file has of its entries.
    shown: _Shown = _Shown()
    #: Whether it has none of those days but the transfer, so that the file cannot show whose rows it lists.
    unseen: bool = False
    #: Whether the file has most of its entries of those days, by their amounts at least.
    mostly: bool = False
    #: Whether that is no chance, by their number or by how little else the file has for those days.
    clearly: bool = False
    #: Whether the file lists the rows of this account, not only one that looks like one of them (`_weigh`).
    repeated: bool = False
    #: Whether its rows are held back after the `open` of the source account too.
    stays: bool = False
    #: Whether the file repeats the rows of an account whose balance came here as this one's did, or of this one.
    beside: bool = False
    #: Whether the file has enough of its rows to say so alone, also if the ledger did not say that it ended.
    proven: bool = False

    @property
    def whole(self) -> bool:
        return self.handover is not None and self.handover.whole

    @property
    def ended(self) -> bool:
        """Whether the ledger says that this account is done: it was closed, or the new one began with all it had.

        Else it is in use, whatever moved here: it can have the same fee, be
        emptied again and again, or have given a second account its first
        deposit. Then only the file can say that it lists its rows.
        """
        return self.closed is not None or (self.handover is not None and self.handover.began)

    @property
    def done(self) -> bool:
        """Whether it ended, and the file does not deny it with other rows for the days of its entries.

        Nothing denies a `close`.
        """
        return self.closed is not None or (self.ended and (self.mostly or self.unseen))

    @property
    def counted(self) -> bool:
        """Whether the balance that came here counts its entries: the file lists them, or the ledger alone says so."""
        return self.handover is not None and (self.repeated or (self.handover.whole and self.done))

    @property
    def settled(self) -> bool:
        """Whether a balance came here that counts what it had: it ended, or all it held came here once.

        Else money came here from an account in use, whose rows the file may
        list all the same. Then nothing says that they are not this one's own.
        """
        return self.ended or (self.handover is not None and self.handover.once)

    def was_closed(self) -> str:
        """`was closed 2026-02-02 (at main.bean:20)`."""
        return f"was closed {self.closed.date} ({_where(self.closed)})"


@dataclass(frozen=True)
class _Offer:
    """An entry a row may be."""

    index: int
    found: Any
    former: _Former
    how: _How
    fit: tuple[Any, ...]

    @property
    def rank(self) -> tuple[Any, ...]:
        kind = 0 if self.former.handover else 1 if self.former.closed else 2
        return self.how > _How.TEXT, kind, self.how, self.fit


@dataclass
class _Target:
    """An account of the source this file's rows post to."""

    name: str
    opened: Any
    #: Whether a plugin dated the `open`, which an older row then moves back.
    by_plugin: bool
    #: Whether the ledger does not say when the account began (`_is_undated`).
    undated: bool
    #: Whether the ledger has no entry there yet, so this is its first import.
    empty: bool
    formers: dict[str, _Former]
    #: The first day a row posts to it that is not held back.
    earliest: datetime.date | None = None
    #: The same with the rows held back that may be its own, as no balance says that they are not.
    asked_for: datetime.date | None = None


@dataclass
class OldRows:
    """What `find` made of the file's rows."""

    ledger: Path
    source: Path
    account: str
    held: dict[int, _Offer] = field(default_factory=dict)
    #: The rows before the `open` of their account, or whose account has none.
    early: dict[int, _Target] = field(default_factory=dict)
    #: The rows found nowhere that belong to the time of an older account, with those accounts.
    lacking: dict[int, list[_Former]] = field(default_factory=dict)
    #: Rows not held back that look like one entry of an account whose rows this file does not list.
    resembling: dict[int, _Offer] = field(default_factory=dict)
    #: Held rows no choice of `--duplicates` can write as the ledger stands.
    unwritable: set[int] = field(default_factory=set)
    _rows: Mapping[int, Any] = field(default_factory=dict)
    _targets: Mapping[int, _Target] = field(default_factory=dict)
    _windows: Mapping[str, tuple[Any, Any]] = field(default_factory=dict)
    #: The ledger's transactions and balance checks on each account of the balance sheet, by date.
    _book: Mapping[str, list[Any]] = field(default_factory=dict)
    _checks: Mapping[str, list[Any]] = field(default_factory=dict)
    _reviews: Callable[[str], list[str]] = lambda name: []
    #: What each older account held at the end, and the postings of the rows that each group of them lacks.
    _remains: dict[str, Mapping[str, Decimal]] = field(default_factory=dict)
    _lacks: dict[tuple[str, ...], list[Any]] = field(default_factory=dict)

    @property
    def late(self) -> set[int]:
        """The rows that are older than an `open` a line of the ledger dates."""
        return {index for index, target in self.early.items() if target.opened is not None and not target.by_plugin}

    def reason(self, index: int, included: bool = False) -> str:
        """Why a held row may be in the ledger already, and what to do about it, also once `include` was chosen."""
        offer, former = self.held[index], self.held[index].former
        row, found, target = self._rows[index], offer.found, self._targets[index]
        first = ""
        if index in self.early and target.opened is not None and not target.by_plugin:
            before = self._close_first(target, self._delete_first(target, former))
            first = (
                f"re-date the open of that account ({_where(target.opened)}) to {row.date} or earlier"
                f"{before and f'{before},'} and "
            )
        own = f" If it is another transaction, made on {target.name}, {first}record it with bea add transaction."
        if offer.how in (_How.LEFT, _How.CAME) and former.handover is not None:
            has = f"left {former.name}" if offer.how is _How.LEFT else "came"
            return (
                f"{former.handover.said(former.name)}, and this row has the amount that {has}, so it may be that side "
                f"of the transfer: leave the row out with --duplicates skip.{own}"
            )
        says, maybe = self._says(offer), "" if offer.how is _How.OPENING else ", so it may be this row"
        time = _at_another_time(row, found)
        if former.handover is not None and former.counted and former.settled:
            if index in self.early and not included:
                # Both cards can be in use later. Before the `open`, the ledger says that only the old one was.
                own = ""
            counts = "counts it" if offer.how is _How.OPENING else "counts that entry"
            return (
                f"{says}{maybe}.{time} {former.handover.said(former.name)} and {counts} already: leave the row out "
                f"with --duplicates skip.{own}"
            )
        if former.repeated:
            closed = f", which {former.was_closed()}" if former.closed else ""
            said = (
                f"{says}{maybe}.{time} {self.source.name} repeats rows of {former.name}{closed}: "
                "leave them out with --duplicates skip."
            )
            ours, writes = f"If they are {target.name}'s own", "--duplicates include writes them"
        else:
            closed = f". That account {former.was_closed()}" if former.closed else ""
            said = f"{says}{closed}{maybe}: --duplicates skip leaves it out.{time}"
            ours, writes = f"If it is a separate transaction of {target.name}", "--duplicates include writes it"
        if index not in self.early or target.opened is None or target.by_plugin:
            return f"{said} {ours}, {writes}."
        # Once the open has the day of a row, one that is like an entry of an account in use is new.
        then = f", and {writes}" if former.closed or former.repeated else ""
        redate = (
            f"{said} {ours}, re-date the open of that account ({_where(target.opened)}) to "
            f"{target.asked_for or row.date} or earlier{then}{self._delete_first(target, former)}."
        )
        return redate if former.repeated else " ".join([redate, *self._reviews(target.name)])

    @staticmethod
    def _says(offer: _Offer) -> str:
        """What an entry has of a row."""
        found, there = offer.found, f"The entry {_where(offer.found)} on {offer.former.name}"
        return {
            _How.BANK_ID: f"{there} has this row's bank ID and amount",
            _How.IMPORTED: f"{there} was imported from a row with this date, description and amount",
            _How.TEXT: f"{there} has this row's date, amount and text",
            _How.DAY: f"{there} has this row's date and amount, with another text",
            _How.NEAR: f"{there} has this row's amount and is dated {found.date}",
            _How.OPENING: f"The opening balance of {offer.former.name} dated {found.date} ({_where(found)}) counts "
            "this row",
        }[offer.how]

    def advice(self, index: int, name: str) -> str | None:
        """What to do about a row older than the `open` of `name`, or what to know before `name` has one."""
        target = self.early.get(index)
        if target is None or target.name != name or target.by_plugin:
            return None
        if index in self.held:
            return self.reason(index, included=True)
        alike = ""
        if (offer := self.resembling.get(index)) is not None:
            older = offer.former.name
            alike = f"{self._says(offer)}. If {name} replaced {older}, close {older} before the import."
        if target.opened is None:
            return alike or None
        formers, row = self.lacking.get(index, []), self._rows[index]
        named = " or ".join(former.name for former in formers)
        reviews, delete = "".join(f" {review}" for review in self._reviews(name)), self._delete_first(target)
        before = self._close_first(target, delete)
        redate = f"e-date that open to {min(row.date, target.earliest or row.date)} or earlier{before}"
        if not formers:
            return f"R{redate}.{reviews}{alike and f' {alike}'}"
        # An `open` can be later than the first rows of its account, whatever came before that.
        own = f" If it was made on {name}, r{redate}.{reviews}"
        if len(formers) > 1 and any(former.handover is not None and former.settled for former in formers):
            came = f", and they came before {name}" if all(former.settled for former in formers) else ""
            chain = any(former.handover is not None and former.handover.then is not None for former in formers)
            return (
                f"No entry on {named} is this row{came}. Record it on the one it was made on, with bea add "
                f"transaction. If the balance that moved from there leaves the row out, change "
                f"{'each' if chain else 'the'} transaction that moved it by the same amount.{own}"
            )
        former = formers[0]
        if len(formers) > 1 or former.handover is None:
            made, record = "that account", self._record(index, former)
            if len(formers) > 1:
                named, made, record = named.replace(" or ", " and "), "one of them", " with bea add transaction"
            return (
                f"{self.source.name} repeats rows of {named}, and no entry there is this row. If it was made on "
                f"{made}, record it there{record}.{own}"
            )
        moved = former.handover.said(named)
        if not former.repeated or _is_early(named, row.date, self._windows):
            return (
                f"{moved}. If that balance counts this row already, delete the row from {self.source.name}. If not, "
                f"r{redate}.{reviews}"
            )
        shown = _amounts(self._left(formers, self._currencies(index)))
        if self._counts_it(index, formers):
            return (
                f"No entry on {named} is this row. {moved} and counts it already: without it, {named} is left at "
                f"{shown}. Record it there{self._record(index, former)}.{own}"
            )
        pad = self._check(index, former)[1]
        if pad is not None:
            return (
                f"No entry on {named} is this row. {moved} and counts it already: the pad {_where(pad)} makes up for "
                f"it. Record it there{self._record(index, former)}.{own}"
            )
        if former.whole and former.stays and not (shown or delete):
            return (
                f"No entry on {named} is this row. {moved} and does not count it: {named} is left at 0 without it. "
                f"R{redate}, and the import adds the row to the balance here.{reviews}"
            )
        those = "that transaction" if former.handover.then is None else "those transactions"
        return (
            f"No entry on {named} is this row. {moved}. Record it there{self._record(index, former)}. If the balance "
            f"that moved leaves the row out, change {those} by the same amount.{own}"
        )

    def note(self, new: Collection[int]) -> str | None:
        """A note on rows written as new although the balance that came here may count them."""
        lines = []
        alike: dict[str, list[int]] = {}
        for index in sorted(self.resembling):
            # A fee that two accounts in use are charged is worth a word once, when the import first meets this one.
            former = self.resembling[index].former
            if index in new and (former.settled or self._targets[index].empty):
                alike.setdefault(former.name, []).append(index)
        for name, found in alike.items():
            offer = self.resembling[found[0]]
            former = offer.former
            if len(found) == 1:
                named, same = f"Row {found[0] + 1} is new. {self._says(offer)}", "the two are one transaction"
                delete = f"the row from {self.source.name}, or its entry once it is written"
            else:
                places = ", ".join(_where(self.resembling[index].found) for index in found)
                named = f"Rows {', '.join(str(index + 1) for index in found)} are new, and are like entries on {name}"
                named, same = f"{named} ({places})", "they are the same transactions"
                delete = f"the rows from {self.source.name}, or their entries once they are written"
            if not former.settled:
                lines.append(
                    f"{named}. If {self._targets[found[0]].name} replaced {name}, {same}: close {name} before the "
                    "import, or delete what was written for this one."
                )
                continue
            ended = former.handover.said(name) if former.handover is not None else f"{name} {former.was_closed()}"
            lines.append(f"{named}. {ended}. If {same}, delete {delete}.")
        groups: dict[tuple[tuple[str, ...], tuple[str, ...]], tuple[list[_Former], list[int]]] = {}
        for index, lacking in self.lacking.items():
            currencies = self._currencies(index)
            # An account that is still in use, with no balance that came from it, says nothing by what it holds.
            formers = [former for former in lacking if former.handover is not None or former.closed is not None]
            if index in new and any(self._left([former], currencies) for former in formers):
                names = tuple(former.name for former in formers)
                groups.setdefault((names, currencies), (formers, []))[1].append(index + 1)
        for (names, currencies), (formers, rows) in groups.items():
            said = [
                former.handover.said(former.name)
                if former.handover is not None
                else f"{former.name} {former.was_closed()}"
                for former in formers
            ]
            left = " and ".join(
                f"{former.name} is left at {_amounts(at)}"
                for former in formers
                if (at := self._left([former], currencies))
            )
            named, them = f"Row {rows[0]} is", "it"
            if len(rows) > 1:
                named, them = f"Rows {', '.join(map(str, rows))} are", "them"
            may = f"may count {them} already" if formers[0].handover is not None else f"may lack {them}"
            counts, there = f"{said[0]} and {may}", names[0]
            if len(names) > 1:
                counts, there = (
                    f"{'. '.join(said)}. They {may}",
                    f"the account {'it was' if len(rows) == 1 else 'they were'} made on",
                )
            lines.append(
                f"{named} new and on no entry of {' or '.join(names)}. {counts}, as {left}. "
                f"If so, delete the row{'s' * (len(rows) > 1)} from {self.source.name}, or what was written for "
                f"{them}, and record {them} on {there}."
            )
        return " ".join(lines) or None

    def _delete_first(self, target: _Target, but: _Former | None = None) -> str:
        """What to do before the open is re-dated, when that lets in rows held back only for being older than it.

        A row that is only asked about may be this account's own, and its own reason says what to do then.
        """
        names = {
            offer.former.name
            for index, offer in self.held.items()
            if self._targets[index] is target
            and offer.former is not but
            and not offer.former.stays
            and (offer.former.repeated or offer.former.counted)
        }
        if not names:
            return ""
        have = "has" if len(names) == 1 else "have"
        return f", after deleting the rows that {' and '.join(sorted(names))} {have} already from {self.source.name}"

    def _close_first(self, target: _Target, delete: str) -> str:
        """`delete`, and which accounts to close before the open is re-dated.

        One that was never closed can count as ended by the day of that `open`
        alone. Once it has the day of a row, only a `close` still says so, or a
        file that lists enough of its rows. Else the held rows would be new.
        """
        names = {
            former.name
            for index, offer in self.held.items()
            if self._targets[index] is target
            and (former := offer.former).stays
            and not former.proven
            and former.closed is None
            and former.handover is not None
            and former.handover.dated
        }
        if not names:
            return delete
        return f"{f'{delete} and' if delete else ', after'} closing {' and '.join(sorted(names))} with bea add close"

    def _counts_it(self, index: int, formers: list[_Former]) -> bool:
        """Whether the balances that moved are off by just this row, or by all the rows `formers` lack."""
        if not self._lacks:
            for other, those in self.lacking.items():
                self._lacks.setdefault(tuple(former.name for former in those), []).extend(self._ours(other))
        for legs in (self._ours(index), self._lacks[tuple(former.name for former in formers)]):
            short = {currency: -number for currency, number in _leg_totals(legs).items() if number}
            if short and self._left(formers, short) == short:
                return True
        return False

    def _ours(self, index: int) -> list[Any]:
        """The postings of a row to the source account."""
        return _source_legs(self._rows[index], self.account)

    def _currencies(self, index: int) -> tuple[str, ...]:
        return tuple(sorted({leg.units.currency for leg in self._ours(index)}))

    def _left(self, formers: Iterable[_Former], currencies: Collection[str]) -> dict[str, Decimal]:
        """What `formers` held of `currencies` once their balances had moved."""
        held: dict[str, Decimal] = {}
        for former in formers:
            if former.name not in self._remains:
                self._remains[former.name] = _leg_totals(
                    posting
                    for entry in self._book[former.name]
                    if entry.date <= former.until
                    for posting in entry.postings
                    if posting.account == former.name and _has_explicit_units(posting)
                )
            for currency, number in self._remains[former.name].items():
                held[currency] = held.get(currency, Decimal(0)) + number
        return {currency: number for currency, number in held.items() if number and currency in currencies}

    def _check(self, index: int, former: _Former) -> tuple[Any, Any]:
        """The first balance check of `former` that a row added there would change, and the pad that takes it up."""
        from beancount.core.flags import FLAG_PADDING

        row, currencies = self._rows[index], self._currencies(index)
        checks = [check for check in self._checks.get(former.name, ()) if check.amount.currency in currencies]
        check = next((check for check in checks if check.date > row.date), None)
        if check is None:
            return None, None
        since = max((other.date for other in checks if other.date <= row.date), default=row.date.min)
        pads = [entry for entry in self._book[former.name] if entry.flag == FLAG_PADDING]
        pad = next((entry for entry in pads if since <= entry.date < check.date), None)
        return (check, None) if pad is None else (None, pad)

    def _record(self, index: int, former: _Former) -> str:
        """The command that records a row on `former`, after a colon, or the words when the row needs a person."""
        row = self._rows[index]
        check, pad = self._check(index, former)
        if check is not None:
            return f" with bea add transaction, and add it to the balance check {_where(check)} first"
        ours, first = self._ours(index), ""
        if pad is not None and _leg_totals(p for p in pad.postings if p.account == former.name) == _leg_totals(ours):
            first = " once you have deleted that pad, which then has nothing to fill"
        others = [posting for posting in row.postings if posting not in ours]
        if (
            len(ours) != 1
            or len(others) != 1
            or not all(
                posting.cost is None and posting.price is None and _has_explicit_units(posting)
                for posting in [*ours, *others]
            )
        ):
            return f"{first} with bea add transaction"
        words = ["add", "transaction", "--date", row.date.isoformat()]
        if row.flag != "*":
            words += ["--flag", row.flag]
        for option, text in (("--payee", row.payee), ("--narration", row.narration)):
            if text:
                words += [option, text]
        amount = f"{ours[0].units.number:f} {ours[0].units.currency}"
        words += ["--posting", f"{former.name} {amount}", "--posting", others[0].account]
        return f"{first}: {bea_command(self.ledger)} {shlex.join(words)}"


def _amounts(totals: Mapping[str, Decimal]) -> str:
    return ", ".join(f"{number:f} {currency}" for currency, number in sorted(totals.items()))


def may_apply(
    entries: Iterable[Any], account: str, existing: Sequence[Any], windows: Mapping[str, Any], options: Any
) -> bool:
    """Whether some row can belong to an older account: most imports have none, and are spared the search."""
    from beancount.core.data import Transaction

    days: dict[str, set[datetime.date]] = {}
    amounts: set[Any] = set()
    for entry in entries:
        if isinstance(entry, Transaction):
            for leg in _source_legs(entry, account):
                if leg.account not in windows or entry.date < windows[leg.account][0].date:
                    return True
                days.setdefault(leg.account, set()).add(entry.date)
                if _has_explicit_units(leg):
                    amounts.add(leg.units)
    if not days:
        return False
    ours, first, last = days.keys(), min(map(min, days.values())), max(map(max, days.values()))
    roots = {name.split(":", 1)[0] for name in ours}
    if any(
        closed is not None and closed.date >= first and name not in ours and name.split(":", 1)[0] in roots
        for name, (_, closed) in windows.items()
    ):
        return True
    book: dict[str, list[Any]] = {}
    # What each other account has of the file's amounts, near its days.
    alike: dict[str, set[Any]] = {}
    margin = datetime.timedelta(_TRANSFER_DAYS)
    for entry in existing:
        if not isinstance(entry, Transaction):
            continue
        names = {posting.account for posting in entry.postings}
        if not ours.isdisjoint(names):
            if entry.date >= first and any(name not in ours and name.split(":", 1)[0] in roots for name in names):
                return True
            for name in names & ours:
                book.setdefault(name, []).append(entry)
        elif first - margin <= entry.date <= last + margin:
            for posting in entry.postings:
                if _has_explicit_units(posting) and posting.units in amounts:
                    alike.setdefault(posting.account, set()).add(posting.units)
    balance_sheet = ledger_roots(options)[:2]
    alike = {name: found for name, found in alike.items() if name.split(":", 1)[0] in balance_sheet}
    # On an account in use one is worth a note at most, in the first import of this one.
    enough = any(len(found) > 1 or (name in windows and windows[name][1]) for name, found in alike.items())
    return any(
        (enough or (alike and name not in book)) and _is_undated(windows[name][0], days[name], book.get(name, []))
        for name in ours
    )


def find(
    entries: Sequence[Any],
    rows: Mapping[int, Any],
    hashed: Mapping[int, _HashedRow],
    account: str,
    names: Iterable[str],
    keys: list[str],
    *,
    existing: Sequence[Any],
    written: Sequence[Any],
    windows: Mapping[str, tuple[Any, Any]],
    options: Any,
    opened_by: Callable[[Any], str | None],
    paired: Collection[int],
    reviews: Callable[[str], list[str]],
    ledger: Path,
    source: Path,
) -> OldRows:
    """Look for `rows`, which nothing on the source account answers, on the accounts that came before it.

    An account came before when it ended: it was closed, or this one began with
    all it had (`_handover`). That is followed further back, from card 2 to
    card 1. A closed account of the same root counts too when the file repeats
    its rows: a card paid off before it was replaced moved no balance. Any
    other account that money came from counts only once the file lists its rows
    (`_weigh`), since a payment provider is empty after each payout.

    Before the `open` of the source account a row can be on any account of the
    balance sheet, since the ledger says that this one did not exist. There a
    row is held for the date, amount and text, its bank ID or its import-id
    alone, and for the amount and a near date where the file repeats the rows
    of that account or its whole balance came here. After the `open` a row is
    held only where the file repeats them, so a coffee on the new card is new
    beside the same one on the old card, while both are in use.

    With no `open`, or one dated by the first row as the import asks for it,
    the ledger says nothing of when the account began. So its rows are judged
    alike before and after that `open`: held on an account in use only where
    the file repeats its rows, and on one that was closed for one equal row.

    The rows in `paired` may be the other side of a transfer to this account.
    Only an entry with their ID or text is a better answer.
    """
    from beancount.core.data import Balance, Transaction

    roots = ledger_roots(options)[:2]
    transactions = [entry for entry in entries if isinstance(entry, Transaction)]
    ours = {leg.account for entry in transactions for leg in _source_legs(entry, account)}
    first, last = min(entry.date for entry in transactions), max(entry.date for entry in transactions)
    book: dict[str, list[Any]] = {}
    checks: dict[str, list[Any]] = {}
    for entry in existing:
        if isinstance(entry, Transaction):
            for name in {posting.account for posting in entry.postings}:
                if name.split(":", 1)[0] in roots:
                    book.setdefault(name, []).append(entry)
        elif isinstance(entry, Balance):
            checks.setdefault(entry.account, []).append(entry)
    old = OldRows(ledger, source, account, _rows=rows, _windows=windows, _book=book, _checks=checks, _reviews=reviews)
    targets: dict[str, _Target] = {}
    of_target: dict[int, _Target] = {}
    old._targets = of_target
    days: dict[str, set[datetime.date]] = {}
    for entry in transactions:
        for leg in _source_legs(entry, account):
            days.setdefault(leg.account, set()).add(entry.date)

    def begun(name: str) -> datetime.date | None:
        """The day a person says that an account began, or None when a plugin or an import dated its `open`."""
        opened = windows[name][0] if name in windows else None
        undated = _is_undated(opened, days.get(name, ()), book.get(name, []))
        return None if opened is None or undated or opened_by(opened) is not None else opened.date

    for index, row in rows.items():
        legs = _source_legs(row, account)
        name = next((leg.account for leg in legs if _is_early(leg.account, row.date, windows)), legs[0].account)
        if name not in targets:
            opened = windows[name][0] if name in windows else None
            by_plugin = opened is not None and opened_by(opened) is not None
            targets[name] = _Target(
                name,
                opened,
                by_plugin,
                _is_undated(opened, days[name], book.get(name, [])),
                name not in book,
                _came_before(name, ours, book, windows, first, begun),
            )
        of_target[index] = targets[name]
        if _is_early(name, row.date, windows):
            old.early[index] = targets[name]
    begun_later = {target.name for target in old.early.values()}
    for target in targets.values():
        if target.name not in begun_later and not target.undated:
            continue
        # Up to the day itself, when a card can be paid off that another one replaces.
        before = last if target.undated else target.opened.date
        for name in book:
            closed = windows[name][1] if name in windows else None
            if name not in ours and name not in target.formers and (closed is None or closed.date >= first):
                until = min(before, closed.date) if closed is not None else before
                target.formers[name] = _Former(name, until, closed=closed)

    def takes(index: int, name: str) -> _Former | None:
        """The account of that name if a row of that day can be one of its."""
        former, day = of_target[index].formers.get(name), rows[index].date
        if former is None:
            return None
        early = index in old.early and (former.closed is None or day <= former.closed.date)
        return former if early or day <= former.until else None

    wanted = {name for target in targets.values() for name in target.formers}
    stands: dict[str, list[Any]] = {}
    for entry in written:
        if isinstance(entry, Transaction) and ours.isdisjoint(on := {posting.account for posting in entry.postings}):
            for name in sorted(on & wanted):
                if _completed(entry, name):
                    stands.setdefault(name, []).append(entry)
    openings: dict[str, list[Any]] = {}

    def openings_of(name: str) -> list[Any]:
        if name not in openings:
            openings[name] = _opening_balances(list(existing), list(written), name, options).get(name, [])
        return openings[name]

    def is_opening(name: str, found: Any) -> bool:
        """Whether an entry is the opening balance of an account, which no bank lists as a row."""
        if all(posting.account.split(":", 1)[0] in roots for posting in found.postings):
            return False
        return any(_spot(opening.entry) == _spot(found) for opening in openings_of(name))

    offers = [
        offer
        for offer in _offers(entries, rows, hashed, account, names, keys, stands, takes, first)
        if offer.how <= _How.TEXT or (offer.index not in paired and not is_opening(offer.former.name, offer.found))
    ]
    of_former: dict[int, list[_Offer]] = {}
    for offer in offers:
        of_former.setdefault(id(offer.former), []).append(offer)
    sides = _sides(entries, rows, account, ours, of_target, paired)

    def lacks(index: int, name: str) -> _Former | None:
        """The account of that name if a row found nowhere can be missing there."""
        former = takes(index, name) if index not in paired else None
        # On the day the balance moved the new account is in use.
        return former if former is None or index in old.early or rows[index].date < former.until else None

    unknown = rows.keys() - {offer.index for offer in [*offers, *sides]}
    # A file can leave out the transfers between the older accounts, so one it lacks is no sign.
    formers = [former for target in targets.values() for former in target.formers.values()]
    moves = {_spot(former.handover.entry) for former in formers if former.handover is not None}
    traded = {leg.units.currency for entry in transactions for leg in _source_legs(entry, account)}
    looks = functools.cache(lambda name: _looks(book.get(name, []), name))
    for target in targets.values():
        for older in target.formers.values():
            offered = of_former.get(id(older), [])
            if not offered and older.handover is None:
                continue
            listed = [offer for offer in sides if offer.former is older and offer.how is _How.LEFT]
            end = min(older.until, last)
            there = [
                entry
                for entry in stands.get(older.name, ())
                if first <= entry.date <= end
                and _spot(entry) not in moves
                and any(leg.account == older.name and leg.units.currency in traded for leg in entry.postings)
            ]
            others = sum(lacks(index, older.name) is older for index in unknown)
            _weigh(older, offered, listed, there, others, roots)
            # Once the ledger has an equal entry on both accounts, another one is no sign.
            if older.shown.more > 0 and not looks(older.name).isdisjoint(looks(target.name)):
                older.shown = _Shown()
        _weigh_together(target.formers.values())

    def allowed(offer: _Offer) -> bool:
        former, early, undated = offer.former, offer.index in old.early, of_target[offer.index].undated
        if offer.how in (_How.LEFT, _How.CAME):
            both_listed, days = offer.fit[0] == 0, offer.fit[1]
            formers = of_target[offer.index].formers.values()
            listed = both_listed or early or (days == 0 and any(other.clearly for other in formers))
            return listed and (former.repeated or former.done)
        if former.stays or (early and former.counted):
            return True
        if former.repeated:
            return offer.how <= _How.DAY
        return (early or undated) and offer.how <= _How.TEXT and (former.ended or not undated)

    old.held = _assigned(offer for offer in [*offers, *sides] if allowed(offer))
    for index, row in rows.items():
        if index in old.held:
            continue
        formers = [
            former
            for name in of_target[index].formers
            if (former := lacks(index, name)) is not None
            and (former.stays or former.beside or (index in old.early and (former.counted or former.repeated)))
        ]
        for former in formers:
            opening = next(
                (
                    opening
                    for opening in openings_of(former.name)
                    if any(opening.counts(leg.units.currency, row.date) for leg in _source_legs(row, account))
                ),
                None,
            )
            if opening is not None:
                old.held[index] = _Offer(index, opening.entry, former, _How.OPENING, ())
                break
        else:
            in_use = [former for former in formers if not _is_early(former.name, row.date, windows)]
            # What an account in use gave counts no row from before it was open.
            if in_use := in_use or [former for former in formers if former.settled][:1]:
                off_by = {currency: -number for currency, number in _leg_totals(_source_legs(row, account)).items()}
                its_own = [former for former in in_use if old._left([former], off_by) == off_by]
                old.lacking[index] = its_own[:1] or in_use
    answered = {(_spot(offer.found), offer.former.name) for offer in old.held.values()}
    old.resembling = _assigned(
        offer
        for offer in offers
        if (offer.how <= _How.TEXT or (offer.former.counted and offer.former.clearly))
        and offer.index not in old.held
        and (_spot(offer.found), offer.former.name) not in answered
    )
    _set_first_days(old, targets, entries, windows)
    return old


def _is_early(name: str, day: datetime.date, windows: Mapping[str, tuple[Any, Any]]) -> bool:
    """Whether the ledger does not open that account by that day."""
    return name not in windows or bool(day < windows[name][0].date)


def _looks(entries: Iterable[Any], name: str) -> set[tuple[Any, ...]]:
    """The day, amount and texts of an account's entries."""
    return {
        (entry.date, _blind_key(_legs(entry, name)), _match_text(text))
        for entry in entries
        if _completed(entry, name)
        for text in (entry.payee, entry.narration)
        if text
    }


def _is_imported(entry: Any) -> bool:
    return (entry.meta or {}).get("import-id") not in (None, "")


def _is_undated(opened: Any, days: Collection[datetime.date], own: Iterable[Any]) -> bool:
    """Whether the ledger does not say when an account began: it has no `open`, or one with the day of its first row.

    The import asks for just such an `open`, so it says no more than the rows
    do. `days` are those of the file's rows, and `own` the entries of the
    account: a later file no longer has the first row. An `open` before them
    all says that the account was in use, and one with the day of an entry that
    a person wrote was needed for that entry.
    """
    if opened is None:
        return True
    imported = [_is_imported(entry) for entry in own if entry.date == opened.date]
    return any(imported) if imported else opened.date in days


def _set_first_days(
    old: OldRows, targets: Mapping[str, _Target], entries: Sequence[Any], windows: Mapping[str, tuple[Any, Any]]
) -> None:
    """Set the day that "re-date that open" may name, and the held rows that ask for no day."""
    from beancount.core.data import Transaction

    for name, target in targets.items():
        days = {
            index: entry.date
            for index, entry in enumerate(entries)
            if isinstance(entry, Transaction) and any(leg.account == name for leg in _source_legs(entry, old.account))
        }
        held = [index for index in days if index in old.held and index in old.early]
        if not target.by_plugin:
            old.unwritable.update(held)
        target.earliest = min((day for index, day in days.items() if index not in held), default=None)
        moved = {
            index
            for index in held
            if (former := old.held[index].former).handover is not None and former.repeated and former.settled
        }
        target.asked_for = min((day for index, day in days.items() if index not in moved), default=None)


def _came_before(
    target: str,
    ours: Collection[str],
    book: Mapping[str, list[Any]],
    windows: Mapping[str, tuple[Any, Any]],
    first: datetime.date,
    begun: Callable[[str], datetime.date | None],
) -> dict[str, _Former]:
    """The accounts that `target` got money from, over others or not, and those closed since the file begins."""
    root = f"{target.split(':', 1)[0]}:"
    found: dict[str, _Former] = {}

    def closed(name: str) -> Any:
        return windows[name][1] if name in windows else None

    reached: list[tuple[str, _Handover | None]] = [(target, None)]
    for to, then in reached:
        for name in dict.fromkeys(posting.account for entry in book.get(to, ()) for posting in entry.postings):
            if name in ours or name in found or not name.startswith(root):
                continue
            handover = _handover(name, to, book, closed(name), then, begun(to))
            if handover is not None:
                found[name] = _Former(name, handover.entry.date, handover, closed(name))
                reached.append((name, handover))
    for name in windows:
        ended = closed(name)
        if ended is not None and ended.date >= first and name.startswith(root) and name in book:
            if name not in ours and name not in found:
                found[name] = _Former(name, ended.date, closed=ended)
    return found


def _handover(
    name: str,
    to: str,
    book: Mapping[str, list[Any]],
    closed: Any,
    then: _Handover | None,
    opened: datetime.date | None,
) -> _Handover | None:
    """The last transaction that moved all `name` held to `to`, or else the one that `to` begins with, if any.

    That alone is no sign that `to` replaced `name`: most second accounts begin
    with money from the first, and a provider holds nothing after each payout.
    It is one (`began`) when the first entry of `to` took all that was there
    and `name` had no more than one entry since, such as a late fee. Less than
    a tenth can stay behind when it had none, since a row that the ledger lacks,
    or the bank's own figure, leaves a rest. What the first entry is says
    nothing until the ledger knows `to`: its own rows were imported, or a person
    `opened` it in the time of `name`.
    """
    held: dict[str, Decimal] = {}
    entries = book[name]
    whole = part = None
    emptied: set[datetime.date] = set()
    little = False
    today: list[tuple[Any, dict[str, Decimal], bool]] = []
    for position, entry in enumerate(entries):
        ours = _leg_totals(p for p in entry.postings if p.account == name and _has_explicit_units(p))
        theirs = _leg_totals(p for p in entry.postings if p.account == to and _has_explicit_units(p))
        for currency, number in ours.items():
            held[currency] = held.get(currency, Decimal(0)) + number
        if both := {currency: number for currency, number in ours.items() if number and theirs.get(currency)}:
            # Of two cards merged into one, the one with a credit has the sign of the new one.
            today.append((entry, both, any(number * theirs[currency] < 0 for currency, number in both.items())))
        final = position + 1 == len(entries)
        if not final and entries[position + 1].date == entry.date:
            continue
        for other, both, against in today:
            if not any(held[currency] for currency in both) or (final and closed is not None):
                whole = other
                emptied.add(other.date)
            elif against and other.date == book[to][0].date:
                part = other
                little = any(10 * abs(held[currency]) < abs(number) for currency, number in both.items())
        today = []
    moved = whole or part
    if moved is None:
        return None
    since = sum(entry.date > moved.date for entry in entries)
    known = any(entry.postings[0].account == to and _is_imported(entry) for entry in book[to])
    began = (
        (known or (opened is not None and entries[0].date < opened))
        and moved.date == book[to][0].date
        and (since <= 1 if whole is not None else little and not since)
        and (then is None or then.began)
    )
    once = len(emptied) == 1 and (then is None or then.once)
    return _Handover(moved, to, whole is not None, once, began, not known if then is None else then.dated, then)


def _offers(
    entries: Sequence[Any],
    rows: Mapping[int, Any],
    hashed: Mapping[int, _HashedRow],
    account: str,
    names: Iterable[str],
    keys: list[str],
    stands: Mapping[str, Sequence[Any]],
    takes: Callable[[int, str], _Former | None],
    first: datetime.date,
) -> list[_Offer]:
    """The entries of `stands`, each account's own, that each row may be."""
    offers: list[_Offer] = []
    digests: dict[str, list[Any]] = {}
    issued: dict[str, list[tuple[str, Any]]] = {}
    amounts: dict[tuple[str, ...], list[tuple[str, Any]]] = {}
    prints: dict[str, dict[tuple[Any, ...], list[Any]]] = {}
    margin = datetime.timedelta(_TRANSFER_DAYS)
    begin = min((row.date for row in rows.values()), default=first) - margin
    end = max((row.date for row in rows.values()), default=first) + margin
    for name, found_there in stands.items():
        for stated in found_there:
            for _, kind, value in _identities(stated, name, keys):
                if kind == "digest" and not any(found is stated for found in digests.get(value, ())):
                    digests.setdefault(value, []).append(stated)
            if begin <= stated.date <= end:
                entry = normalize_entry_strings(stated)
                for value in _issued_ids(entry, keys):
                    issued.setdefault(value, []).append((name, entry))
                amounts.setdefault(_blind_key(_legs(entry, name)), []).append((name, entry))
                _index_twin(prints.setdefault(name, {}), entry, name, ledger=True)
    # Which account each entry with a row's import-id has that row on.
    placed: dict[tuple[int, int], _Former] = {}

    def stands_on(index: int, found: Any, digest: str, imported_to: str) -> str | None:
        """An entry can have moved since its import, or its account been renamed: the row is where its money moved."""
        places: list[str] = [imported_to, *(posting.account for posting in found.postings)]
        for name in dict.fromkeys(places):
            legs = [posting for posting in found.postings if posting.account == name]
            ways = _ways(rows[index], account, legs)
            if name not in stands or ways is None or ways == {False} or (former := takes(index, name)) is None:
                continue
            placed[index, id(found)] = former
            return name
        return None

    if digests:
        for fit, found, _ in _offered_by_hash(
            entries, hashed, hashed.keys() - rows.keys(), digests, digests, [account, *names], account, stands_on
        ):
            offers.append(_Offer(fit[4], found, placed[fit[4], id(found)], _How.IMPORTED, fit))
    for index, row in rows.items():
        ours = _source_legs(row, account)
        if len({leg.account for leg in ours}) != 1:
            # Cash and shares in one row: no single account has both.
            continue
        words = {_match_text(row.payee), _match_text(row.narration)} - {""}
        legs = _row_legs(row, account)
        for value in sorted(_issued_ids(row, keys)):
            for order, (name, found) in enumerate(issued.get(value, ())):
                days = abs((found.date - row.date).days)
                if days <= _TRANSFER_DAYS and _transfer_legs_agree(legs, _legs(found, name)):
                    if (former := takes(index, name)) is not None:
                        offers.append(_Offer(index, found, former, _How.BANK_ID, (days, index, order)))
        twins: dict[str, set[int]] = {}
        for order, (name, found) in enumerate(amounts.get(_blind_key(legs), ())):
            days = abs((found.date - row.date).days)
            if days > (_TRANSFER_DAYS if found.date >= first else _COUNTERPART_DAYS):
                continue
            if (former := takes(index, name)) is None or not _transfer_legs_agree(legs, _legs(found, name)):
                continue
            if name not in twins:
                there = row._replace(postings=[leg._replace(account=name) for leg in ours])
                like = _twins(prints[name], there, name, _fingerprint(there, name), {}, index)
                twins[name] = {id(other) for other in like}
            same = not words.isdisjoint({_match_text(found.payee), _match_text(found.narration)})
            how = _How.NEAR if days else _How.TEXT if id(found) in twins[name] else _How.DAY
            offers.append(_Offer(index, found, former, how, (not same, days, index, order)))
    return offers


def _row_legs(row: Any, account: str) -> tuple[Any, ...]:
    """What a row moves, whichever account under the source one it posts to."""
    return _legs(row._replace(postings=[leg._replace(account=account) for leg in _source_legs(row, account)]), account)


def _sides(
    entries: Sequence[Any],
    rows: Mapping[int, Any],
    account: str,
    ours: Collection[str],
    of_target: Mapping[int, _Target],
    paired: Collection[int],
) -> list[_Offer]:
    """The rows that have what left an account in the transaction that moved its balance here, or what came.

    A bank that lists the rows of both accounts lists both sides of that
    transfer. The side that left has the opposite sign, so it was new and took
    the balance off again. The one that came is found as any transfer is, in
    `paired`, unless the entry names this account first. `fit` says whether
    the file has both sides on one day, and then how far the days are.
    """
    from beancount.core.data import Transaction

    offers = []
    formers = {id(former): former for target in of_target.values() for former in target.formers.values()}
    for former in formers.values():
        if former.handover is None or former.handover.to not in ours:
            continue
        entry = former.handover.entry
        left, came = _legs(entry, former.name), _legs(entry, former.handover.to)
        near = {
            index: (row, _row_legs(row, account))
            for index, row in enumerate(entries)
            if isinstance(row, Transaction) and abs((row.date - entry.date).days) <= _TRANSFER_DAYS
        }
        days = {
            how: {row.date for row, legs in near.values() if _transfer_legs_agree(legs, other)}
            for how, other in ((_How.LEFT, came), (_How.CAME, left))
        }
        for index, (row, legs) in near.items():
            if index not in rows or former.name not in of_target[index].formers:
                continue
            for how, side in ((_How.LEFT, left), (_How.CAME, came)):
                if _transfer_legs_agree(legs, side) and (how is _How.LEFT or index not in paired):
                    fit = int(row.date not in days[how]), abs((row.date - entry.date).days), index
                    offers.append(_Offer(index, entry, former, how, fit))
    return offers


def _weigh(
    former: _Former,
    offers: Sequence[_Offer],
    listed: Sequence[_Offer],
    there: Sequence[Any],
    others: int,
    roots: Collection[str],
) -> None:
    """Say how many of an account's entries in the file's days (`there`) the file repeats.

    With `_weigh_together` this is the one place that decides whose rows a file
    has. A row is held back, an `open` is dated past it and a text calls it the
    other account's by what is set here.

    One equal row proves little: two cards buy one coffee on one day, and a
    bank charges one fee to two accounts. A file that lists the older rows
    has most of what the ledger has there. One alike proves it only beside no
    more than one of the `others`, the file's rows of those days that are on no
    account, and only of an account that ended with its balance coming here.

    An account in use is another account until the file shows more, in
    `_weigh_together`. A payment between two accounts says nothing there without
    the text or ID of the row, as each bank words and dates it its own way: the
    file does not lack it, and two people can pay one sum into a third account.
    The side of the transfer that left it is one of its rows, and is in `listed`.
    """
    found = _assigned(offers).values()
    met = {_spot(offer.found) for offer in found}
    same_day = [offer for offer in found if offer.how <= _How.DAY]
    worded = any(offer.how <= _How.TEXT for offer in found)

    def amounts(entries: Iterable[Any]) -> frozenset[tuple[str, ...]]:
        return frozenset(_blind_key(_legs(entry, former.name)) for entry in entries)

    def between(entry: Any) -> bool:
        """Whether an entry moves money from or to another account of the balance sheet."""
        return any(leg.account != former.name and leg.account.split(":", 1)[0] in roots for leg in entry.postings)

    telling = [offer for offer in found if offer.how <= _How.TEXT or not between(offer.found)]
    former.unseen = not there
    former.shown = _Shown(
        same_day=amounts(offer.found for offer in telling if offer.how <= _How.DAY),
        near=amounts(offer.found for offer in telling if len(found) >= others),
        left=amounts(offer.found for offer in listed),
        lacks=amounts(entry for entry in there if _spot(entry) not in met and not between(entry)),
        worded=worded,
        emptied=former.handover is not None and former.handover.once,
    )
    if not former.ended:
        return
    former.mostly = 2 * len(found) > len(there)
    former.clearly = former.mostly and (len(found) >= others or len(same_day) >= 2)
    if former.whole:
        former.stays = former.clearly and (len(same_day) >= 1 or len(found) >= 2)
    else:
        former.stays = former.mostly and len(same_day) >= 2
    former.repeated = former.stays or (former.handover is not None and former.clearly and worded)


def _weigh_together(formers: Collection[_Former]) -> None:
    """Say which accounts in use the file lists the rows of, each by itself and those that gave money here as one.

    A bank that lists the rows of one older account lists those of each, so one
    alike is enough on the next one.
    """
    gave = [former for former in formers if former.handover is not None]
    for group in (
        *([former] for former in formers if not former.ended),
        [former for former in gave if former.shown.more > 0],
    ):
        if sum((former.shown for former in group), _Shown()).proves:
            for former in group:
                former.repeated = former.mostly = former.clearly = True
                former.stays, former.proven = former.handover is not None, True
    handed_over = [former for former in gave if former.ended or former.repeated]
    shown = sum((former.shown for former in handed_over if former.mostly), _Shown())
    if any(former.stays for former in handed_over) or len(shown.same_day) >= 2:
        for former in handed_over:
            former.beside, former.stays = True, former.stays or former.mostly
            former.clearly = former.clearly or former.mostly


def _assigned(offers: Iterable[_Offer]) -> dict[int, _Offer]:
    """Each row's entry, the best fits first: an entry is one row on each of its accounts."""
    given: dict[int, _Offer] = {}
    taken: set[tuple[_Spot, str]] = set()
    for offer in sorted(offers, key=lambda offer: offer.rank):
        handover = offer.former.handover
        name = handover.to if offer.how is _How.CAME and handover is not None else offer.former.name
        place = (_spot(offer.found), name)
        if offer.index not in given and place not in taken:
            given[offer.index] = offer
            taken.add(place)
    return given
