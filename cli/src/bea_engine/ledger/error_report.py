"""How a refusal words the errors of the ledger with a write in it: each error's own text, and the hints on it.

Every hint is one function here, handed the report and the error it may add to. `HINTS` is their order.
"""

from __future__ import annotations

import datetime
import difflib
import shlex
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from decimal import Decimal
from functools import cached_property, partial
from pathlib import Path
from typing import Any

from bea_engine.ledger import rewrites, uncosted_covers, unheld_lots, unopened_shorts, untaken_gains
from bea_engine.ledger.assertion_hints import (
    _assertion_key,
    _balance_recovery_hints,
    _broken_assertion_hint,
    _drained_close_hint,
    _opened_after,
    _unused_pad_hint,
)
from bea_engine.ledger.corrections import Correction
from bea_engine.ledger.entry_places import _location, _meta_location, _plugin_origin, _within_original
from bea_engine.ledger.error_hints import (
    _POSTING_CURRENCY,
    _average_booking_suffix,
    _currency_widen_hint,
    _discovered_document,
    _duplicate_close_hint,
    _duplicate_commodity_hint,
    _duplicate_open_hint,
    _inactive_bounds,
    _names_plugin,
    _operating_default_balance_hint,
    _pad_leg_currency_hint,
    _plugin_behind,
    _plugin_close_hint,
    _proposed_ancestor_close,
    _root_advice,
    _unique_prices_hint,
    unknown_account_is_normalization,
)
from bea_engine.ledger.held_units import LedgerHoldings
from bea_engine.ledger.lot_advice import (
    ambiguous_sale,
    bare_sale,
    came_back,
    cost_in_another_currency,
    expensed,
    filled_short,
    lost_lot,
    made_at_cost,
    made_from_several,
    made_of,
    no_lot,
    no_short,
    or_made,
    own_once,
    own_units_of,
    priced_in_another_currency,
    rounded_purchase,
    rounded_split,
    short_origins,
    sold_above,
    sold_ahead,
    sold_for,
    stands_below,
    taken_back,
    uncosted_origins,
    unfilled_return,
    unfilled_sale,
)
from bea_engine.ledger.proposal import Proposal
from bea_engine.ledger.refusals import (
    _NOT_WRITTEN,
    _collapse_repeats,
    _ErrorRecord,
    is_invalid_pad_account,
    is_unused_open,
)
from bea_engine.ledger.rounding import _total_cost_dust
from bea_engine.ledger.sale_forms import (
    _bare_reductions,
    _interpolated_leg_hint,
    _purchase_hint,
    _purchase_legs,
)
from bea_engine.ledger.standing import _MISSED, _MISSING_COMMODITY, _UNBOOKED, _unanchored
from bea_engine.ledger.text import (
    bea_command,
    default_roots_cause,
    default_roots_hint,
    ledger_roots,
    new_account_format_problem,
    raw_checks_unpadded,
    reports_unused_accounts,
    unknown_root_message,
)
from bea_engine.ledger.uncosted_legs import _NO_POSITION, _NOT_ENOUGH_LOTS, COST_AND_PRICE_CURRENCIES
from bea_engine.query import (
    duplicate_message,
    format_error,
    is_padding,
    is_unlocated_include,
    unlocated_occurrences,
)


@dataclass(eq=False)
class Words:
    """One error as it is being worded: what its text and its place say, and what the hints have added."""

    index: int
    error: Any
    message: str
    metadata: Mapping[str, Any]
    source: Path
    lineno: Any
    #: It is on a line the write appends, and it counts as the write's (`Proposal.introduced`).
    appended: bool
    is_new: bool
    #: Where the first copy is of the entry it is about, and whether that is the write's own too.
    first_copy: tuple[str, bool] | None
    hints: list[str] = field(default_factory=list)
    #: Said once after all the errors, where the same one explains several of them (w1/702).
    note: str | None = None
    rebooking: rewrites.Told = rewrites.UNTOLD
    plugin: str | None = None
    #: What names the plugin, where no hint does.
    trigger: str | None = None
    #: The units its transaction gives up are the transaction's own, so no other lot is advised (w1/762).
    their_own: bool = False


class ErrorReport:
    """Every error of a proposal, worded in line order.

    What the hints look up is built on first use and then shared (w5/124).
    One misdated `open` makes thousands of errors, and a pass over the whole
    ledger for each took a refusal from seconds to minutes.
    """

    def __init__(self, proposal: Proposal) -> None:
        self.proposal = proposal
        self.roots = ledger_roots(proposal.options)
        self.records: list[_ErrorRecord] = []
        #: Each record's text as the loader worded it, before any hint joined it, and where its balance recovery hints
        #: sit: what a refusal swaps for the ledger's own wording (w1/376).
        self.worded: list[str] = []
        self.recovery_spans: dict[int, tuple[int, int]] = {}
        self.account_suggestions: dict[str, str] = {}
        self.per_file_hinted: set[Path] = set()
        #: Each pad hint once: two inactive accounts on one pad are two errors (w5/395).
        self.pad_hints: set[str] = set()
        #: What an entry has been told already, by its place, so that several errors of one say it once.
        self.told: set[tuple[Any, str]] = set()
        self.own_told: set[Any] = set()
        #: The last error told what the rewritten transactions do to it (w1/736).
        self.judged: int | None = None
        self.line_counts: dict[Path, int] = {}
        shown = [_unstaged(proposal, error) for error in proposal.errors]
        # Identical include errors are told apart once their paths are the real ones (w1/395).
        occurrences = unlocated_occurrences(shown)
        for index, (error, occurrence) in enumerate(zip(shown, occurrences, strict=True)):
            said = self._read(index, error, occurrence)
            for hint in HINTS:
                hint(self, said)
            kind = getattr(error, "message", str(error))
            if isinstance(error, unheld_lots.UnheldLot):
                kind = unheld_lots.NO_LOT_HELD
            elif isinstance(error, unopened_shorts.UnopenedShort):
                kind = unopened_shorts.NO_SHORT_HELD
            self.records.append(
                _ErrorRecord(
                    kind,
                    said.message,
                    said.lineno,
                    said.hints,
                    said.source,
                    said.note,
                    *said.rebooking[1:],
                )
            )
        # A transaction the write leaves without its lot that Beancount takes, and that explains no error, is said last.
        if self.judged is not None and (update := proposal.rewriting) is not None and (rest := update.unsaid()):
            self.records[self.judged] = replace(self.records[self.judged], note=rest[0])

    def _read(self, index: int, error: Any, occurrence: tuple[int, int] | None) -> Words:
        """An error in the loader's words, and where it is; one on a proposed line is said to be there."""
        proposal = self.proposal
        first_copy = _first_copy(proposal, proposal.errors[index])
        message = duplicate_message(error, error.message, first_copy[0]) if first_copy is not None else None
        if message is None:
            message = format_error(error, ledger_file=proposal.ledger, occurrence=occurrence)
        for staged, original in proposal.filenames.items():
            message = message.replace(str(staged), str(original))
        self.worded.append(message)
        metadata = error.source or {}
        source = proposal.real(metadata.get("filename", proposal.candidate))
        lineno = metadata.get("lineno")
        appended, is_new = proposal.on_appended[index], proposal.introduced[index]
        named = (
            proposal.lot_costs_at.get(lineno)
            if appended and lineno is not None and source.resolve() == proposal.target
            else None
        )
        if named is not None:
            message = f"{source}:{lineno}: Posting {named.number}, {named.account}: {named.tail}"
        # Candidate validation invents line numbers past EOF when the append
        # is rejected. Do not send agents to a line that will not exist.
        if appended and is_new:
            message = _NOT_WRITTEN + message.removeprefix(f"{source}:{lineno}: ")
        return Words(index, error, message, metadata, source, lineno, appended, is_new, first_copy)

    @property
    def locations(self) -> list[tuple[Path, int | None]]:
        """Where each error is."""
        return [(record.source, record.lineno if isinstance(record.lineno, int) else None) for record in self.records]

    @cached_property
    def messages(self) -> list[str]:
        """The errors as printed, those of one kind together."""
        return _collapse_repeats(self.records)

    @cached_property
    def new_records(self) -> list[_ErrorRecord]:
        """The errors that the write makes, where `--allow-errors` lets the others be."""
        return [record for record, is_new in zip(self.records, self.proposal.introduced, strict=True) if is_new]

    @cached_property
    def duplicate_opens(self) -> set[str]:
        """The accounts that an error says are opened twice."""
        from beancount.core.data import Open

        return {
            error.entry.account
            for error in self.proposal.errors
            if isinstance(error.entry, Open)
            and str(getattr(error, "message", "")).startswith("Duplicate open directive")
        }

    @cached_property
    def conflicting_balances(self) -> set[tuple[Any, ...]]:
        """The day, account and currency of the assertions that an error says disagree."""
        from beancount.core.data import Balance

        return {
            (error.entry.date, error.entry.account, error.entry.amount.currency)
            for error in self.proposal.errors
            if isinstance(error.entry, Balance)
            and str(getattr(error, "message", "")).startswith("Duplicate balance assertion")
        }

    @cached_property
    def root_advice(self) -> tuple[list[str], str | None]:
        """What an account that the ledger does not open is told of the ledgers around it.

        Finding an including root lexes every sibling ledger's include
        closure, so it is looked up once, on the first unknown account, not
        per error.
        """
        return _root_advice(self.proposal.ledger, self.proposal.snapshot, self.proposal.file)

    def unread_hint(self) -> str | None:
        """The ledger bea cannot read that may open the account, named instead of advising `add open` (w1/702)."""
        return self.root_advice[1]

    def accounts_for(self, said: Words) -> list[str]:
        """The accounts an error is told of.

        One on a line already in the ledger is described by the ledger as it
        is: "Did you mean" named the refused write's own account, and "opened
        at" a line never written (w5/840).
        """
        return self._accounts if said.appended else self._accounts_on_disk

    @cached_property
    def _opens(self) -> list[Any]:
        from beancount.core.data import Open

        return [entry for entry in self.proposal.entries if isinstance(entry, Open)]

    @cached_property
    def _accounts(self) -> list[str]:
        return [entry.account for entry in self._opens]

    @cached_property
    def _accounts_on_disk(self) -> list[str]:
        return [entry.account for entry in self._opens if not self.proposal.proposed(entry)]

    @cached_property
    def missing_before(self) -> set[str]:
        """The currencies check_commodity reported before the write (w5/398)."""
        return {
            found.group(1)
            for before in self.proposal.before_errors
            if _unanchored(before) and (found := _MISSING_COMMODITY.search(getattr(before, "message", "")))
        }

    @cached_property
    def inactive_bounds(self) -> tuple[dict[str, Any], dict[str, Any]]:
        """The first and the last date on which an error finds each account inactive."""
        return _inactive_bounds(self.proposal.errors)

    @cached_property
    def declarations(self) -> dict[str, list[Any]]:
        """Each currency's commodity directives."""
        from beancount.core.data import Commodity

        declared: dict[str, list[Any]] = {}
        for entry in self.proposal.entries:
            if isinstance(entry, Commodity):
                declared.setdefault(entry.currency, []).append(entry)
        return declared

    @cached_property
    def closes(self) -> dict[tuple[Any, Any, Any], Any]:
        """Each close, by its account and its place."""
        from beancount.core.data import Close

        return {
            (entry.account, entry.meta.get("filename"), entry.meta.get("lineno")): entry
            for entry in self.proposal.entries
            if isinstance(entry, Close)
        }

    @cached_property
    def correction(self) -> Correction:
        """What a write is told that takes back a transaction, or enters it again (w1/805)."""
        return Correction(self.proposal)

    def on_disk(self) -> list[_ErrorRecord]:
        """A refusal of errors the ledger already had quotes them as it holds them: read from the proposal, a failing
        assertion the refused row moved said 95.00 USD where the books hold 100.00 (w1/376).

        Where the write moves an assertion, a hint labelled as the proposal's says by how much. The other hints stay,
        except an assertion's recovery advice, which weighed the proposal's balance and is taken again from the books.
        """
        from beancount.core.data import Balance

        proposal = self.proposal
        before = proposal.before_errors
        stood = LedgerHoldings(proposal.before_entries, proposal.options)
        described = list(self.records)
        for index, position in proposal.preexisting.items():
            current, record = before[position], self.records[index]
            # An include error is already worded from the files on disk, and
            # identical ones pair last to first, so its own wording stands (w1/395).
            if is_unlocated_include(current):
                continue
            text = format_error(current, ledger_file=proposal.ledger)
            if text == self.worded[index] or self.worded[index] not in record.message:
                continue
            failing = isinstance(current.entry, Balance) and "Balance failed" in current.message
            hints = record.hints
            if index in self.recovery_spans:
                start, end = self.recovery_spans[index]
                recovery = []
                if failing:
                    recovery = _balance_recovery_hints(
                        current.entry,
                        record.source,
                        proposal.ledger,
                        proposal.before_entries,
                        proposal.options,
                        proposal.snapshot,
                        self.line_counts,
                        proposal.filenames,
                        self.unread_hint,
                        partial(_opened_by, proposal),
                        holdings=stood,
                    )
                hints = [*hints[:start], *recovery, *hints[end:]]
            if failing and "Balance failed" in record.kind:
                moved = record.kind.split("': ", 1)[-1]
                hints = [f"With the proposed write (not written), it would read: {moved}.", *hints]
            source = (current.source or {}).get("filename")
            described[index] = replace(
                record,
                kind=getattr(current, "message", str(current)),
                message=record.message.replace(self.worded[index], text, 1),
                lineno=(current.source or {}).get("lineno"),
                hints=hints,
                source=Path(source) if source else record.source,
            )
        return described


def _first_copy(proposal: Proposal, error: Any) -> tuple[str, bool] | None:
    """Where the first copy of the entry this write repeats is, and whether that copy is the write's own too
    (w1/716)."""
    first = proposal.first_copies.get(id(error))
    if first is None:
        return None
    filename, line = first
    if not proposal.appended({"filename": filename, "lineno": line}):
        return f"first entered at {filename}:{line}", False
    if (row := proposal.row(line)) is not None and line != error.source["lineno"]:
        return f"the same as {row.row}", True
    return f"the same as another {type(error.entry).__name__.lower()} in this write", True


def _duplicate_advice(proposal: Proposal, plugin: str, error: Any, own: bool) -> str:
    """Two equal charges on one day are ordinary, and valid until a ledger loads this plugin, so it is named, with
    the way to keep both (w1/716).

    Nobody needs a second equal balance or note.
    """
    from beancount.core.data import Transaction

    kind = type(error.entry).__name__.lower()
    refuses = f"The ledger's plugin {plugin} refuses a second identical {kind}"
    if not isinstance(error.entry, Transaction):
        return f"{refuses}."
    row = proposal.row(error.source["lineno"])
    text = row.field if row is not None else "narration"
    which = "one of them" if own else "the new one"
    return f"{refuses}; to keep both, give {which} another {text}."


def _breaks_held(proposal: Proposal, balance: Any, location: str) -> str | None:
    """What moved an assertion that held before the write, and the way out."""
    if _assertion_key(balance) not in proposal.held_assertions:
        return None
    again = update.again if (update := proposal.rewriting) is not None else None
    return _broken_assertion_hint(
        balance, location, proposal.changed_transactions, proposal.filenames, proposal.pads, again
    )


def _opened_by(proposal: Proposal, opened: Any) -> str | None:
    """The plugin that made an open, where the ledger does not write it."""
    return _plugin_origin(opened, "open", proposal.filenames, proposal.located_lines)


def _unstaged(proposal: Proposal, error: Any) -> Any:
    """The include walk reads the real files: a file loaded twice is quoted at its staged path, which the walk
    never reaches (w1/273)."""
    if not is_unlocated_include(error):
        return error
    unstaged = error.message
    for staged, original in proposal.filenames.items():
        unstaged = unstaged.replace(str(staged), str(original))
    return error._replace(message=unstaged)


def _name_plugin(report: ErrorReport, said: Words) -> None:
    """Which plugin reports the error, and whether the write made it do so."""
    proposal, error = report.proposal, said.error
    said.plugin = _plugin_behind(error, proposal.returned_by.get(id(proposal.errors[said.index])))
    if said.plugin is None:
        return
    if said.appended:
        if said.is_new and said.first_copy is not None:
            said.message += f" {_duplicate_advice(proposal, said.plugin, error, said.first_copy[1])}"
        elif said.is_new:
            said.trigger = f"The ledger's plugin {said.plugin} reports this error."
        return
    # A backdated entry can make a plugin fail at an existing line.
    # Keep that real location, but identify this write as the trigger
    # only when the error was absent before it (w5/666).
    if said.index in proposal.preexisting:
        return
    trigger = f"The proposed {proposal.called} (not written) triggers this error from plugin {said.plugin}."
    if _unanchored(error):
        said.trigger = trigger
    else:
        said.hints.append(trigger)


def _undeclared_commodity(report: ErrorReport, said: Words) -> None:
    """The commodity directive that check_commodity asks for."""
    proposal, error = report.proposal, said.error
    if not (_unanchored(error) and (missing := _MISSING_COMMODITY.search(said.message))):
        return
    # check_commodity reports against no line, so its place cannot tell
    # the write's own currency from one the books already lacked; the
    # ledger before the write can (w5/398).
    said.message = said.message.removeprefix(f"{said.metadata.get('filename')}:{said.lineno}: ")
    if missing.group(1) not in report.missing_before:
        said.message = f"Proposed {proposal.called} (not written): {said.message}"
    said.hints.append(
        "Plugin check_commodity requires a commodity directive for every currency the ledger uses. "
        f"Declare it first: {bea_command(proposal.ledger)} add commodity "
        f"--date YYYY-MM-DD --currency {missing.group(1)}, then retry."
    )


def _unknown_account(report: ErrorReport, said: Words) -> None:
    """The account that was meant, or how to open the one that was written."""
    proposal = report.proposal
    if "unknown account '" not in said.message:
        return
    account = said.message.split("unknown account '", 1)[1].split("'", 1)[0]
    pool = report.accounts_for(said)
    suggestion = report.account_suggestions.get(f"{said.appended}:{account}")
    if suggestion is None:
        suggestion = unknown_account_is_normalization(account, pool)
        if suggestion is None:
            matches = difflib.get_close_matches(account, pool, n=3, cutoff=0.6)
            suggestion = f" Did you mean {', '.join(matches)}?" if matches else ""
            # An `open` under a root the ledger does not use can never
            # load, so the remedy is the root, not the directive (w5/154).
            if (problem := new_account_format_problem(account)) is not None:
                suggestion += f" {problem}"
            elif account.split(":", 1)[0] in report.roots and report.unread_hint() is None:
                # Pasted, a bare `bea add open` opened the account in
                # whatever ledger cwd discovery found (w5/619).
                suggestion += (
                    f" To create it, use {bea_command(proposal.ledger)} add open "
                    f"--account {shlex.quote(account)} --date YYYY-MM-DD"
                )
                # Under `nounused` the plain command is refused: the
                # open is an error until this very write uses it.
                if reports_unused_accounts(proposal.options):
                    suggestion += (
                        " --allow-errors, then retry; this ledger's nounused plugin reports the open"
                        " until the account is used"
                    )
                suggestion += "."
            elif account.split(":", 1)[0] not in report.roots:
                suggestion += f" {unknown_root_message(account, report.roots)}"
        report.account_suggestions[f"{said.appended}:{account}"] = suggestion
    said.message += suggestion
    known, said.note = report.root_advice
    said.hints.extend(known)


def _foreign_root(report: ErrorReport, said: Words) -> None:
    """A file that is read under other root names than the ledger it is part of."""
    proposal = report.proposal
    if not (
        "Invalid account name: " in said.message
        and said.source != proposal.ledger
        and said.source not in report.per_file_hinted
    ):
        return
    account = said.message.split("Invalid account name: ", 1)[1].split()[0].rstrip(".")
    renamed = default_roots_cause(account, report.roots)
    if renamed:
        report.per_file_hinted.add(said.source)
        # Upstream checks names against the options of the file being
        # parsed, so an include reads the default roots (w5/462).
        said.hints.append(default_roots_hint(said.source, renamed))


def _average_booking(report: ErrorReport, said: Words) -> None:
    """What to edit where Beancount cannot book a reduction for the account's method."""
    proposal, error = report.proposal, said.error
    if "AVERAGE method is not supported" in said.message:
        said.message += _average_booking_suffix(error, proposal.options, proposal.lifecycles)


def _own_units_given(report: ErrorReport, said: Words) -> None:
    """The two transactions to write where the units it gives up are those it brings in (w1/762).

    Beancount looked for them among the lots held before, whatever it says it missed. An entry already in the ledger
    booked until the write gave its account others.
    """
    proposal = report.proposal
    if not (_UNBOOKED.search(said.message) and (said.appended or proposal.rewriting is None)):
        return
    typed = proposal.typed_at(said.metadata) if said.appended else proposal.written_at(said.metadata)
    if typed is None:
        return
    own = own_units_of(proposal, typed, None if said.appended else "postings")
    said.hints.extend(own_once(report.own_told, typed, own))
    said.their_own = own is not None and own.certain


def _short_of_units(report: ErrorReport, said: Words) -> None:
    """The entry that left the account short, where one gave up a part of what it brought in."""
    if (missed := _MISSED.search(said.message)) is not None:
        said.hints.extend(filled_short(report.proposal, said.error.entry, missed["currency"]))


def _no_position(report: ErrorReport, said: Words) -> None:
    """Why no lot matches: the price's currency, or the sales that opened a short beside the lot."""
    proposal, error = report.proposal, said.error
    if "No position matches " not in said.message or said.their_own:
        return
    origins = short_origins(proposal, error.entry, said.message)
    if said.appended and (repriced := priced_in_another_currency(proposal, error, said.message)) is not None:
        said.message, form = repriced
        said.hints.append(form)
    said.hints.extend(origins)
    if (found := _NO_POSITION.search(said.message)) is not None:
        said.hints.extend(uncosted_covers.origins(proposal, error.entry, found["currency"]))
        _stands_below(report, said, found["currency"])


def _stands_below(report: ErrorReport, said: Words, commodity: str) -> None:
    """The rows of the write that bring in what an entry sells beside other lots, but stand below it (w1/800)."""
    if said.appended:
        given: dict[str, list[Any]] = {}
        for leg in said.error.entry.postings:
            number = getattr(leg.units, "number", None)
            if leg.cost is not None and isinstance(number, Decimal) and number < 0 and leg.units.currency == commodity:
                given.setdefault(leg.account, []).append(leg)
        found = (stands_below(report.proposal, said.error.entry, legs, named=True) for legs in given.values())
        said.hints.extend(filter(None, found))


def _cost_and_price(report: ErrorReport, said: Words) -> None:
    """The sale to write for a lot costed in another currency than the price."""
    if said.appended and COST_AND_PRICE_CURRENCIES in said.message:
        said.hints.extend(cost_in_another_currency(report.proposal, said.metadata))


def _not_enough_lots(report: ErrorReport, said: Words) -> None:
    """The purchases that recorded units with no cost, which a sale at cost cannot reduce."""
    if "Not enough lots to reduce " in said.message and not said.their_own:
        said.hints.extend(uncosted_origins(report.proposal, said.error.entry, said.message))
        if (found := _NOT_ENOUGH_LOTS.search(said.message)) is not None:
            said.hints.extend(uncosted_covers.origins(report.proposal, said.error.entry, found["currency"]))
            _stands_below(report, said, found["currency"])
            if said.appended:
                said.hints.extend(sold_above(report.proposal, said.error.entry, found["currency"]))


def _ambiguous_lots(report: ErrorReport, said: Words) -> None:
    """The lot to name for a `{}` that several match, or none."""
    if (
        said.appended
        and not said.their_own
        and ("Ambiguous matches for " in said.message or "No position matches " in said.message)
    ):
        said.hints.extend(ambiguous_sale(report.proposal, said.error.entry, said.message))


def _left_without_lot(report: ErrorReport, said: Words) -> None:
    """What the write took from an entry of the ledger, or the lot that one of its own does not find."""
    proposal = report.proposal
    guessed = list(said.hints)  # from the entry and what its accounts hold, not from what it took before the write
    if (
        "Too many missing numbers for currency group " in said.message
        and not said.their_own
        and (said.appended or proposal.rewriting is None)
    ):
        if said.appended and (ahead := sold_ahead(proposal, said.metadata)):
            said.message = said.message.replace(said.error.message, ahead)
        else:
            said.hints.extend(
                unfilled_sale(proposal, said.metadata) if said.appended else lost_lot(proposal, said.metadata)
            )
    if said.appended or not _UNBOOKED.search(said.message):
        return
    if (update := proposal.rewriting) is not None and (lot_advice := update.advice(said.metadata)) is not None:
        said.hints.extend(lot_advice)
        report.judged = said.index
    if proposal.is_refused and said.hints == guessed:
        said.rebooking = proposal.rebooked.told(said.metadata)
        if said.rebooking != rewrites.UNTOLD:
            said.hints = list(said.rebooking.hints)
    elif proposal.is_refused and update is None:
        # Told in other words, which name no row of a batch: it left an old sale's account with no lot (w1/779).
        said.rebooking = proposal.rebooked.blamed(said.metadata)


def _goods_taken_back(report: ErrorReport, said: Words) -> None:
    """The lot that goods come back to, where a transaction turns an earlier sale round and leaves it out (w1/777)."""
    proposal = report.proposal
    if not said.appended or (entry := said.error.entry or proposal.typed_at(said.metadata)) is None:
        return
    if "Too many missing numbers for currency group " in said.message:
        said.hints.extend(unfilled_return(proposal, entry))
    elif invalid := _POSTING_CURRENCY.fullmatch(said.error.message):
        said.hints.extend(came_back(proposal, entry, invalid["currency"]))
    elif "does not balance" in said.message:
        said.hints.extend(came_back(proposal, entry))


def _none_held(report: ErrorReport, said: Words) -> None:
    """What to write for units that the account does not hold at all (w1/735), or is not short of (w1/791)."""
    if isinstance(error := said.error, unheld_lots.UnheldLot):
        said.hints.append(no_lot(report.proposal, error.filled, error.typed, error.legs, error.entry).advice)
    elif isinstance(error, unopened_shorts.UnopenedShort):
        said.hints.append(no_short(report.proposal, error.found))


def _inactive_account(report: ErrorReport, said: Words) -> None:
    """Which open or close the date misses, and which of the two to change."""
    from beancount.core.data import Close, Open

    proposal, error = report.proposal, said.error
    if "inactive account '" not in said.message:
        return
    account = said.message.split("inactive account '", 1)[1].split("'", 1)[0]
    # A plugin's open or close is not a line anyone can edit (w5/222).
    # Left as is, the remedy is for a written open dated after the entry.
    default_remedy = remedy = "edit that directive"
    moved_close = None
    for entry in proposal.lifecycles.get(account, []):
        word, state = ("open", "opened") if isinstance(entry, Open) else ("close", "closed")
        if isinstance(entry, Open) and proposal.proposed(entry):
            said.message += (
                f" The proposed open would open {account} on {entry.date}; date it on or before "
                f"{report.inactive_bounds[0][account]}."
            )
            remedy = "correct the proposed open date"
            continue
        if isinstance(entry, Close) and proposal.proposed(entry):
            said.message += (
                f" The proposed close would close {account} on {entry.date}; date it on or after "
                f"{report.inactive_bounds[1][account]}."
            )
            remedy = "correct the proposed close date"
            continue
        if isinstance(entry, Close) and (
            with_ancestor := _proposed_ancestor_close(
                entry, proposal.lifecycles, proposal.filenames, proposal.located_lines
            )
        ):
            # close_tree closes a descendant with the proposed close of
            # its ancestor, so that close's date is the one to move (w1/338).
            ancestor, closer = with_ancestor
            said.message += (
                f" The proposed close would close {ancestor.account} on {entry.date}, and {closer} "
                f"closes {account} with it; date that close on or after {report.inactive_bounds[1][account]}."
            )
            remedy = "correct the proposed close date"
            continue
        if isinstance(entry, Close) and (
            closing_hint := _plugin_close_hint(entry, proposal.lifecycles, proposal.filenames, proposal.located_lines)
        ):
            description, remedy = closing_hint
            said.message += f" Account {description}."
            continue
        origin = _plugin_origin(entry, word, proposal.filenames, proposal.located_lines)
        if origin is None:
            said.message += f" Account {state} {entry.date} at {_location(entry, proposal.filenames)}."
            if isinstance(entry, Close) and error.entry is not None and error.entry.date > entry.date:
                # The written close is what makes the entry late, so it
                # is the line to move; `bea init --date` only sets an
                # opening date and cannot move a close (w1/359).
                moved_close = (
                    f"move the close at {_location(entry, proposal.filenames)} to on or after "
                    f"{report.inactive_bounds[1][account]}"
                )
            continue
        said.message += f" Account {state} {entry.date} by {origin}, not by a line in the ledger."
        remedy = "change the ledger lines that plugin reads"
    # Named for the directive that failed: a note or a pad is no transaction (w5/393).
    # A pad's own padding transaction is the pad the user wrote, and
    # naming both alike keeps them one paragraph (w1/118).
    # A `P` flag alone does not make one: any transaction may carry
    # it, so only the one at a pad's own line is that pad's (w1/283).
    noun = type(error.entry).__name__.lower() if error.entry is not None else "directive"
    if is_padding(error.entry, proposal.pads):
        noun = "pad"
    discovered = _discovered_document(error.entry)
    if discovered is not None:
        # No directive to edit: the file was auto-discovered, so name
        # it and the option, and offer moving it instead of dating it (w5/765).
        dirs = " ".join(f'"{name}"' for name in proposal.options.get("documents") or [])
        through = f'option "documents" {dirs}'.rstrip()
        said.message += (
            f" {discovered} is auto-discovered through {through}, so the account must be open on the file's date."
        )
        fix = "Move the file out of the documents folder"
    else:
        fix = f"Correct the {noun} date"
    if moved_close is not None:
        said.message += f" {fix}, or {moved_close}."
    elif remedy == default_remedy:
        said.message += f" {fix} or {remedy}; for new books use bea init --date YYYY-MM-DD."
    else:
        # `bea init --date` sets only a new ledger's opening date: it
        # cannot move a proposed or plugin-made open or close (w1/405).
        said.message += f" {fix} or {remedy}."


def _unopened_close(report: ErrorReport, said: Words) -> None:
    """Whether the account closed opens later, under another name, or never."""
    from beancount.core.data import Close, Open

    proposal, error = report.proposal, said.error
    if not (isinstance(error.entry, Close) and error.message.endswith(" is being closed")):
        return
    # Upstream calls the account unopened whether it never was or
    # opens after the close; say which, as every other directive's
    # refusal does (w5/394).
    opened = next(
        (
            e
            for e in proposal.lifecycles.get(error.entry.account, [])
            if isinstance(e, Open) and (said.appended or not proposal.proposed(e))
        ),
        None,
    )
    if closing_hint := _plugin_close_hint(error.entry, proposal.lifecycles, proposal.filenames, proposal.located_lines):
        description, _ = closing_hint
        said.message = said.message.removeprefix(f"{said.metadata.get('filename')}:{said.lineno}: ")
        said.message += (
            f". Account {description}. Open {error.entry.account} on or before {error.entry.date}, "
            "or open it under another parent."
        )
    elif opened is not None:
        said.message += (
            f". Account opened {opened.date} at {_location(opened, proposal.filenames)}; "
            f"date the close on or after {opened.date}."
        )
    else:
        matches = difflib.get_close_matches(error.entry.account, report.accounts_for(said), n=3, cutoff=0.6)
        if matches:
            said.message += f". Did you mean {', '.join(matches)}?"
        said.note = report.unread_hint()
        if not (matches or said.note):
            said.message += f". The ledger never opens {error.entry.account}; check the account name."


def _expensed_once(report: ErrorReport, entry: Any, sales: Sequence[Any]) -> str | None:
    """`expensed`, or that the units were made into others, said in full once for all the errors of one transaction."""
    hint = expensed(report.proposal, entry, sales)
    advice = made_from_several(report.proposal, entry) or ([] if hint is None else [hint])
    return " ".join(_once(report, entry, advice)) or None


def _once(report: ErrorReport, entry: Any, advice: list[str]) -> list[str]:
    """`advice`, without what other errors of the same transaction have told it."""
    place = _meta_location(entry)
    fresh = [hint for hint in advice if (place, hint) not in report.told]
    report.told.update((place, hint) for hint in advice)
    return fresh if fresh == advice else [*fresh, "The advice above covers them too."]


def _made_once(report: ErrorReport, said: Words) -> None:
    """What a transaction that may have made its new units is told, once for all its errors (w1/776)."""
    from beancount.core.data import Transaction

    if not (said.appended and said.hints):
        return
    # An error that Beancount found in booking has the place of its transaction alone.
    entry = said.error.entry or report.proposal.typed_at(said.metadata)
    if isinstance(entry, Transaction) and made_of(report.proposal, entry) is not None:
        said.hints = _once(report, entry, said.hints)


def _refused_currency(report: ErrorReport, said: Words) -> None:
    """The posting to write, or the open to widen, for a currency its account does not take."""
    from beancount.core.data import Open, Transaction

    proposal, error = report.proposal, said.error
    if not (isinstance(error.entry, Transaction) and (invalid := _POSTING_CURRENCY.fullmatch(error.message))):
        return
    opened = next((e for e in proposal.lifecycles.get(invalid["account"], []) if isinstance(e, Open)), None)
    if invalid["account"] in report.duplicate_opens:
        # Beancount checks postings against the account's last open:
        # the proposed one, so the existing postings fail (w5/488).
        said.hints.append(f"This follows from the duplicate open of {invalid['account']} above.")
    elif opened is not None and opened.currencies:
        pad_leg = _pad_leg_currency_hint(
            error.entry,
            invalid["account"],
            invalid["currency"],
            opened,
            proposal.entries,
            proposal.filenames,
            proposal.located_lines,
            pad_from=proposal.pad_from,
        )
        if pad_leg is not None:
            said.hints.append(pad_leg)
        else:
            purchases = _purchase_legs(error.entry.postings, proposal.options)
            interpolated = _interpolated_leg_hint(
                error.entry,
                invalid["account"],
                invalid["currency"],
                opened,
                operating_defaults=proposal.operating_defaults if said.appended else None,
                purchases=purchases,
                held_at_cost=proposal.held_at_cost(error.entry),
                sale_lots=proposal.sale_lots,
                expensed=partial(_expensed_once, report),
                fetched=proposal.fetched,
                income=proposal.income,
                what=sold_for(proposal, error.entry),
            )
            own = own_units_of(proposal, error.entry) if said.appended and interpolated else None
            said.hints.extend(own_once(report.own_told, error.entry, own))
            if own is None or not own.certain:
                hint = interpolated or _currency_widen_hint(
                    invalid["currency"], opened, proposal.filenames, proposal.located_lines
                )
                # Of several commodities made into others, `interpolated` has said it all.
                told = not interpolated or made_from_several(proposal, error.entry)
                said.hints.extend([hint] if told else or_made(proposal, error.entry, [hint]))


def _told_apart(proposal: Proposal, copies: Sequence[Any], blamed: Any) -> tuple[Any | None, Any | None]:
    """The first copy that stands in the ledger's own lines, which alone the user can edit, and one that does not: the
    one an error blames, where it is such.

    Beancount blames the later-dated one, which can be the existing one (w5/658).
    """
    existing = duplicate = None
    for copy in copies:
        if _within_original(copy, proposal.filenames, proposal.lines_on_disk):
            if existing is None:
                existing = copy
        elif duplicate is None or copy is blamed:
            duplicate = copy
    return existing, duplicate


def _duplicate_open(report: ErrorReport, said: Words) -> None:
    """The open to edit instead of adding a second."""
    from beancount.core.data import Close, Open

    proposal, error = report.proposal, said.error
    if not (isinstance(error.entry, Open) and error.message.startswith("Duplicate open directive for ")):
        return
    lifecycle = proposal.lifecycles.get(error.entry.account, [])
    opens = [entry for entry in lifecycle if isinstance(entry, Open)]
    existing, duplicate = _told_apart(proposal, opens, error.entry)
    # With pre-existing duplicates, merge the newly proposed open's
    # currencies, rather than those of another persisted open.
    if duplicate is None:
        duplicate = next((entry for entry in opens if entry is not existing), None)
    if existing is not None and duplicate is not None:
        closed = next(
            (
                entry
                for entry in lifecycle
                if isinstance(entry, Close) and _within_original(entry, proposal.filenames, proposal.lines_on_disk)
            ),
            None,
        )
        said.hints.append(_duplicate_open_hint(existing, duplicate, proposal.filenames, closed))


def _duplicate_close(report: ErrorReport, said: Words) -> None:
    """The close to change instead of adding a second."""
    from beancount.core.data import Close

    proposal, error = report.proposal, said.error
    if not (isinstance(error.entry, Close) and error.message.startswith("Duplicate close directive for ")):
        return
    closes = [entry for entry in proposal.lifecycles.get(error.entry.account, []) if isinstance(entry, Close)]
    existing, duplicate = _told_apart(proposal, closes, error.entry)
    if existing is not None and duplicate is not None and proposal.proposed(duplicate):
        said.hints.append(_duplicate_close_hint(existing, duplicate, proposal.filenames))


def _duplicate_commodity(report: ErrorReport, said: Words) -> None:
    """The declaration to edit instead of adding a second."""
    from beancount.core.data import Commodity

    proposal, error = report.proposal, said.error
    if not (isinstance(error.entry, Commodity) and error.message.startswith("Duplicate commodity directives for ")):
        return
    declared = report.declarations.get(error.entry.currency, [])
    # As with opens, Beancount blames the later-dated declaration,
    # which can be the existing one (w5/658).
    existing = next((e for e in declared if _within_original(e, proposal.filenames, proposal.lines_on_disk)), None)
    proposed = next((e for e in declared if proposal.proposed(e)), None)
    if existing is not None and proposed is not None:
        said.hints.append(_duplicate_commodity_hint(existing, proposed, proposal.filenames))


def _disagreeing_prices(report: ErrorReport, said: Words) -> None:
    """The quotes that disagree, and where each is."""
    from beancount.plugins.unique_prices import UniquePricesError

    proposal, error = report.proposal, said.error
    if isinstance(error, UniquePricesError):
        said.hints.append(_unique_prices_hint(error.entry, proposal.filenames, proposal.located_lines))


def _inactive_pad(report: ErrorReport, said: Words) -> None:
    """The dates between which a pad's accounts are open."""
    proposal, error = report.proposal, said.error
    if not is_invalid_pad_account(error):
        return
    # Worded by how the pad arrived: `add balance --pad-from` wrote no
    # pad directive, and the flag is news only to who passed it (w5/395).
    if proposal.pad_from and f"'{error.entry.source_account}'" in error.message:
        pad_hint = f"The --pad-from account must be open on the pad date, {error.entry.date}" + (
            ", even with --allow-errors." if proposal.allow_errors else "."
        )
    elif proposal.pad_from and (opened_on := _opened_after(error.entry.account, error.entry.date, proposal.entries)):
        if proposal.pad_date_explicit:
            # Moving the balance cannot move a pad date the caller
            # supplied. Change that date too, keeping it before the
            # assertion (w5/688).
            pad_hint = (
                f"The pad date {error.entry.date} is before {error.entry.account} opens ({opened_on}); "
                f"pass --pad-date {opened_on} or later, with a balance --date later than the pad date."
            )
        else:
            # The pad date was derived, the day before the balance;
            # moving the balance moves both dates (w5/513).
            pad_hint = (
                f"{error.entry.account} opens {opened_on}, after the pad date {error.entry.date}: --pad-from "
                "pads the day before the balance. Date the balance after the open, for example --date "
                f"{opened_on + datetime.timedelta(days=1)}."
            )
    elif proposal.allow_errors:
        pad_hint = "Pad accounts must be active, even with --allow-errors."
    else:
        pad_hint = f"Pad accounts must be open on the pad date, {error.entry.date}."
    if pad_hint not in report.pad_hints:
        report.pad_hints.add(pad_hint)
        said.hints.append(pad_hint)


def _back_for_others(proposal: Proposal, entry: Any, purchases: Sequence[Any]) -> bool:
    """Whether the goods that read as `purchases` came back in an entry that sells others, so that nothing pays for
    them (w1/781)."""
    back = taken_back(proposal, entry)
    sells = any(leg.cost is not None and leg.units.number < 0 for leg in entry.postings)
    return back is not None and sells and {leg.units.currency for leg in purchases} <= back.named.keys()


def _unbalanced(report: ErrorReport, said: Words) -> None:
    """What a transaction that does not balance leaves out: a cost, a lot, a price, or a rounding."""
    from beancount.core import interpolate
    from beancount.core.data import Transaction

    proposal, error = report.proposal, said.error
    if not (isinstance(error.entry, Transaction) and "does not balance" in error.message and not said.their_own):
        return
    if beside := uncosted_covers.bare(proposal, error.entry):
        said.hints.extend(beside)  # Neither a purchase nor a sale of units held (w1/792).
        return
    residual = interpolate.compute_residual(error.entry.postings)  # type: ignore[no-untyped-call]
    if len(residual.currencies()) <= 1:
        # A split's `{{1000.00 USD}}` over 30 units: dust no tolerance covers (w1/556).
        dust = _total_cost_dust(error.entry, residual, proposal.written_line)
        rounded = dust or rounded_purchase(proposal, error.entry, residual, said.metadata)
        if not rounded and (gain := untaken_gains.left_over(proposal, error.entry, residual)) is not None:
            said.hints.append(gain)  # The cash of a sale is there, and its income posting is not (w1/799).
            return
        said.hints.extend(rounded or made_at_cost(proposal, error.entry) or rounded_split(proposal, error.entry))
        return
    if said.appended and proposal.operating_defaults:
        redirect = _operating_default_balance_hint(error.entry, residual, proposal.operating_defaults)
        if redirect is not None:
            said.hints.append(redirect)
            return
    held_with_cost = proposal.held_at_cost(error.entry)
    # Only a leg taking units away reduces a lot: a bare leg adding them is a
    # purchase, whose cost the hint names instead of a sale example (w1/396).
    # A price alone books a sale as a new uncosted short beside the lot, so
    # the sale form names the lot and a gains leg (w1/398).
    sales = [posting for posting in _bare_reductions(error.entry.postings) if posting.units.currency in held_with_cost]
    if told := bare_sale(proposal, error.entry, sales) if sales else made_from_several(proposal, error.entry):
        said.hints.extend(told)
        return
    purchases = _purchase_legs(error.entry.postings, proposal.options)
    if said.appended and purchases and _back_for_others(proposal, error.entry, purchases):
        return  # `_goods_taken_back` named their lots.
    if purchases:
        said.hints.append(_purchase_hint(purchases, residual))
    # A first purchase reads exactly like an exchange; more of a commodity
    # already held at cost does not.
    if not purchases or not all(posting.units.currency in held_with_cost for posting in purchases):
        said.hints.append(
            "For a currency exchange, use a price annotation with the actual exchange rate: "
            "for example, '100 EUR @ 1.08 USD' balances against '-108 USD'."
        )


def _missing_document(report: ErrorReport, said: Words) -> None:
    """Where a document's path is read from."""
    from beancount.core.data import Document

    error = said.error
    if isinstance(error.entry, Document) and "File does not exist" in error.message:
        said.hints.append(
            f"Relative document paths resolve from {said.source.parent}, the directory containing {said.source.name}."
        )


def _unused_account(report: ErrorReport, said: Words) -> None:
    """How to open an account under nounused, which reports one until it is used."""
    proposal, error = report.proposal, said.error
    if not is_unused_open(error):
        return
    if not said.appended:
        said.hints.append(
            "The account is open but nothing uses it yet, which this ledger's nounused plugin reports."
            " Add its first transaction."
        )
    elif not proposal.allow_errors:
        said.hints.append(
            "This ledger's nounused plugin reports an account until something uses it."
            " Stage the open with --allow-errors, then add the account's first transaction."
        )
    elif not said.is_new:
        said.hints.append("Staged: add the account's first transaction to clear this.")


def _unused_pad(report: ErrorReport, said: Words) -> None:
    """Why Beancount found nothing for a pad to fill."""
    from beancount.core.data import Pad

    proposal, error = report.proposal, said.error
    # A `--pad-from` pad on a date its account is not open is unused
    # because of that: the hint's "the assertion at line N already
    # holds" cited the proposed append, past the end of the file (w5/513).
    if "Unused Pad" not in said.message or (proposal.pad_from and said.appended and proposal.pad_invalid):
        return
    pad_entry = error.entry if isinstance(error.entry, Pad) else None
    # Beancount's "Unused Pad entry" has no full stop; every hint starts with a space.
    said.message = (
        said.message.rstrip(".")
        + "."
        + _unused_pad_hint(
            pad_entry,
            proposal.entries,
            proposal.errors,
            proposal.filenames,
            appended=said.appended,
            staged=not (said.appended and said.is_new),
            command=bea_command(proposal.ledger),
            into=proposal.into,
            refused=proposal.is_refused,
            proposed=proposal.proposed,
            # What stays wrong once this pad is filled, short of what a refusal keeps out.
            others=any(
                other != said.index and not (proposal.is_refused and added)
                for other, added in enumerate(proposal.on_appended)
            ),
            checks_first=raw_checks_unpadded(proposal.options),
        )
    )


def _failed_assertion(report: ErrorReport, said: Words) -> None:
    """What moved a balance assertion, or what is missing before it."""
    from beancount.core.data import Balance

    proposal, error = report.proposal, said.error
    if not (isinstance(error.entry, Balance) and "Balance failed" in error.message):
        return
    meta = error.entry.meta
    still = "Review this assertion and missing transactions before further writes; it still fails validation."
    if proposal.allow_errors and not said.is_new:
        said.hints.append(still)
    elif closing := report.closes.get((error.entry.account, meta.get("filename"), meta.get("lineno"))):
        # check_drained can inherit a close_tree close's pseudo-file;
        # the assertion still comes from check_drained (w5/666).
        said.hints.append(_drained_close_hint(error.entry, closing, error.message, proposal.options, proposal.entries))
    elif origin := _plugin_origin(error.entry, "balance", proposal.filenames, proposal.located_lines):
        # Nothing at that location is an assertion to edit (w5/222).
        said.hints.append(
            f"This assertion is generated by {origin}; it is not a balance written in the ledger. "
            f"Review the transactions on {error.entry.account} before {error.entry.date}, "
            "or the ledger line the plugin reads."
        )
    elif (error.entry.date, error.entry.account, error.entry.amount.currency) in report.conflicting_balances:
        said.hints.append(
            f"The {error.entry.date} assertions for {error.entry.account} in "
            f"{error.entry.amount.currency} disagree. Remove or correct the conflicting assertion; "
            "an opening adjustment cannot resolve conflicting same-day assertions."
        )
    elif broken := _breaks_held(proposal, error.entry, f"{said.source}:{meta.get('lineno')}"):
        if (update := proposal.rewriting) is not None:
            said.hints.extend(update.moving(error.entry))
            report.judged = said.index
        said.hints.append(broken)
        said.note = report.correction.note
    elif proposal.allow_errors:
        said.hints.append(still)
    else:
        start = len(said.hints)
        said.hints.extend(
            _balance_recovery_hints(
                error.entry,
                said.source,
                proposal.ledger,
                proposal.entries,
                proposal.options,
                proposal.snapshot,
                report.line_counts,
                proposal.filenames,
                report.unread_hint,
                partial(_opened_by, proposal),
                holdings=proposal.holdings,
            )
        )
        report.recovery_spans[said.index] = (start, len(said.hints))


def _trigger_last(report: ErrorReport, said: Words) -> None:
    """The plugin, where no hint has named it in its own advice."""
    if said.trigger is not None and not (said.plugin and _names_plugin(said.plugin, [said.message, *said.hints])):
        said.hints.append(said.trigger)


#: Every hint an error may get, in the order they are read: a later one may read what an earlier one said.
HINTS: tuple[Callable[[ErrorReport, Words], None], ...] = (
    _name_plugin,
    _undeclared_commodity,
    _unknown_account,
    _foreign_root,
    _average_booking,
    _own_units_given,  # Read by those below: what it says of an entry is said once, and no other lot is advised.
    _short_of_units,
    _no_position,
    _cost_and_price,
    _not_enough_lots,
    _ambiguous_lots,
    _left_without_lot,
    _goods_taken_back,  # Before the purchase that the two below give for the same units.
    _none_held,
    _inactive_account,
    _unopened_close,
    _refused_currency,
    _duplicate_open,
    _duplicate_close,
    _duplicate_commodity,
    _disagreeing_prices,
    _inactive_pad,
    _unbalanced,
    _missing_document,
    _unused_account,
    _unused_pad,
    _failed_assertion,
    _made_once,
    _trigger_last,  # A hint above may name the plugin in its own advice.
)
