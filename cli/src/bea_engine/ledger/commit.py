"""Append entries to a ledger: judge them with `checks`, then write them under its lock."""

from __future__ import annotations

import bisect
import os
import re
import shlex
from collections.abc import Callable, Iterable, Sequence
from contextlib import ExitStack
from functools import cache
from pathlib import Path

from beancount.core.amount import Amount as BcAmount
from beancount.core.data import (
    Balance,
    Price,
)

from bea_engine import stopping
from bea_engine.ledger import checks
from bea_engine.ledger import write as ledger_write
from bea_engine.ledger.lot_specs import ToldRow
from bea_engine.ledger.models import (
    BalanceDirective,
    CloseDirective,
    CommodityDirective,
    CustomDirective,
    DocumentDirective,
    EventDirective,
    NoteDirective,
    OpenDirective,
    PadDirective,
    PriceDirective,
    TransactionDirective,
)
from bea_engine.ledger.proposal import Gains, Inspect
from bea_engine.ledger.refusals import preexisting_refusal
from bea_engine.ledger.write import (
    _COMMITS,
    _HELD_DIRECTORIES,
    _HELD_LOCKS,
    _OPEN_ACCOUNT,
    IncompleteRootSearch,
    LedgerSnapshot,
    _unread_clause,
    _unread_roots,
    appended_spans,
    candidate_file,
    claim_new_file,
    decoded_append,
    destination,
    lock_files,
    locked_graph,
    new_include_seed,
    one_entry_problem,
    open_pushes,
    replace_checked,
    require_writable,
    respelled_account_notes,
    sweep_abandoned_candidates,
)
from bea_engine.ledger.writer import format_entry, format_transaction, retry_safe_text
from bea_engine.protocol import (
    AuthError,
    ConflictError,
    UsageError,
)


def _row_finder(original: bytes, texts: list[str]) -> Callable[[int], str]:
    """Which of `texts`, appended to `original`, holds a line of the result; the spans are read on first use."""
    firsts = cache(lambda: [first for first, _ in appended_spans(original, texts)])
    return lambda line: texts[max(bisect.bisect_right(firsts(), line) - 1, 0)]


def _unread_open_notes(texts: Iterable[str], ledger: LedgerSnapshot) -> list[str]:
    """Say when a root bea cannot read may already open an account that new text opens (w1/702).

    `ledger` is the one before the write, which may leave it lacking no open.
    """
    opened = list(dict.fromkeys(name.decode() for text in texts for name in _OPEN_ACCOUNT.findall(text.encode())))
    if not opened:
        return []
    try:
        unread = _unread_roots(ledger, writing=True)
    except IncompleteRootSearch:
        return []
    if not unread:
        return []
    more = f" and {len(opened) - 3} more" if len(opened) > 3 else ""
    return [
        f"{_unread_clause(ledger.root, unread)}, it may already open {', '.join(opened[:3])}{more}, and a second open "
        f"of an account is an error. To check, run bea --file {shlex.quote(str(unread[0]))} check."
    ]


def _appended_or_report(target: Path, original: bytes, texts: list[str]) -> str:
    """The append candidate, refusing invalid UTF-8, original lexer errors or an open push."""
    content = decoded_append(target, original, texts)
    _refuse_unsafe_append_context(target, original)
    return content


def _refuse_unsafe_append_context(target: Path, original: bytes) -> None:
    """Refuse original lexer errors or a `pushtag`/`pushmeta` the file never closes.

    An appended quote can close an original unterminated string, shifting its
    lexer error into the proposed entry (w5/711). An open push silently gives
    the entry tags or metadata nobody asked for (w5/464). Neither is safe even
    under `--allow-errors`; scan the original without parsing or loading it.
    """
    from beancount.parser import lexer

    builder = lexer.LexBuilder()
    pushes = open_pushes(original.decode("utf-8"), builder=builder)
    if builder.errors:
        details = [f"{target}:{error.source.get('lineno', 0)}: {error.message}" for error in builder.errors]
        raise preexisting_refusal(builder.errors, details)
    if not pushes:
        return
    named = ", ".join(f"`{directive}` at line {line}" for line, directive in pushes)
    raise UsageError(
        f"{target} ends inside {named}, so an entry appended there would silently inherit it. "
        "Nothing was written. Close it first (`poptag #tag` or `popmeta key:`), or write to another file."
    )


def require_one_entry_each(texts: list[str]) -> None:
    """Refuse a rendered directive that reads back as anything but one directive.

    Every writer renders one requested directive per text. A field that slipped
    a line break or a second token past its own validation would print as
    extra directives — or an option, include or plugin — that a whole-ledger
    check happily accepts, since the injected text is itself valid. Reading
    each text back on its own is the last line of defence: it costs one parse
    per directive and never consults the ledger.
    """
    for number, text in enumerate(texts, start=1):
        problem = one_entry_problem(text)
        if problem is not None:
            raise UsageError(f"Directive {number} of {len(texts)} {problem} Nothing was written.")


def validate_append(
    file: Path,
    texts: list[str],
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: LedgerSnapshot | None = None,
    one_entry_each: bool = True,
    stages_pad: bool = False,
    inspect: Inspect | None = None,
    swapped: list[tuple[int, str]] | None = None,
    gains: Gains | None = None,
    absent: Sequence[ToldRow] = (),
    imported: bool = False,
) -> list[str]:
    """Validate the append without writing; returns the errors `allow_errors` tolerated.

    Each text is one requested directive unless `one_entry_each` is off, which
    only raw directive text (`bea-engine append`) does: it counts its own.
    `stages_pad` is the staged-pad carve-out, and only `add pad` passes it: a
    pad-only batch from anywhere else — an import, a raw append — introduced
    its unused pad like any other error (w5/798). `swapped`, `gains`,
    `absent` and `imported` are `validate_candidate`'s.
    """
    if one_entry_each:
        require_one_entry_each(texts)
    snapshot = snapshot or LedgerSnapshot.capture(file)
    target = destination(file, into)
    original = snapshot.require_target(target, into=into)
    seeded = new_include_seed(snapshot, target) + original
    with candidate_file(target, _appended_or_report(target, seeded, texts)) as candidate:
        warnings = checks.validate_candidate(
            candidate,
            target,
            allow_errors=allow_errors,
            snapshot=snapshot,
            stages_pad=stages_pad,
            stages_open=_only_opens(texts),
            inspect=inspect,
            appended_costs=_holds_cost(texts),
            appended_prices=_holds_price(texts),
            appended_fills=_leaves_amount(texts),
            appended_moves=_moves_units(texts),
            swapped=swapped,
            row_at=_row_finder(seeded, texts) if texts else None,
            raw_text=not one_entry_each,
            gains=gains,
            absent=absent,
            imported=imported,
        )
    snapshot.verify()
    return warnings + _unread_open_notes(texts, snapshot) + respelled_account_notes(texts, snapshot)


_OPEN_TEXT = re.compile(r"\s*\d{4}[-/]\d+[-/]\d+\s*open\b")


def _holds_cost(texts: list[str]) -> bool:
    """Whether appended text may book a cost: only a `{` opens one."""
    return any("{" in text for text in texts)


def _holds_price(texts: list[str]) -> bool:
    """Whether appended text may price a leg: only an `@` writes a price."""
    return any("@" in text for text in texts)


# An indented line whose first token (after a flag) holds a colon, and what
# follows it up to a comment: a posting's account and amount, or a metadata
# line, which only costs the check a walk.
_POSTING_REST = re.compile(r"^[ \t]+(?:[!&#?%*A-Z][ \t]+)?\S*:\S*(?P<rest>[^;\n]*)", re.MULTILINE)


def _leaves_amount(texts: list[str]) -> bool:
    """Whether appended text may leave a posting's amount for Beancount to fill: no number after its account."""
    return any(
        not any(char.isdigit() for char in found["rest"]) for text in texts for found in _POSTING_REST.finditer(text)
    )


def _moves_units(texts: list[str]) -> bool:
    """Whether appended text may move units with neither a cost nor a price: a `-` or no amount after an account.

    Beside a price, any amount may: units bought by a leg quoted in them (w1/706).
    """
    return any(
        "{" not in rest and "@" not in rest and ("-" in rest or "@" in text or not any(char.isdigit() for char in rest))
        for text in texts
        for rest in (found["rest"] for found in _POSTING_REST.finditer(text))
    )


def _only_opens(texts: list[str]) -> bool:
    """Whether a request appends opens and nothing else — an account staged ahead of its first use."""
    return bool(texts) and all(_OPEN_TEXT.match(text) for text in texts)


def append(
    file: Path,
    texts: list[str],
    *,
    allow_errors: bool = False,
    expected: bytes | None = None,
    into: Path | None = None,
    snapshot: LedgerSnapshot | None = None,
    one_entry_each: bool = True,
    pad_from: bool = False,
    pad_date_explicit: bool = False,
    validated: list[str] | None = None,
    stages_pad: bool = False,
    operating_defaults: dict[int, list[str] | None] | None = None,
    rounded: list[tuple[int, str]] | None = None,
    swapped: list[tuple[int, str]] | None = None,
    gains: bool = True,
) -> list[str]:
    """Append `texts` to the ledger, validated and written under the lock.

    `stages_pad` is the staged-pad carve-out, passed only by `add pad` (w5/798).
    `operating_defaults` maps 1-based posting numbers to what their account
    allows (None when unconstrained), for postings whose currency fell back
    to the operating currency; hints name them when the guess fails (w5/804).
    `rounded` collects the filled-in amounts booking rounded, and `swapped`
    the lots given up for units with no date (see `validate_candidate`).

    What the write does to the gains of older sales is answered with the
    warnings, unless `gains` is off for a caller that has asked (w1/772).

    `validated` is the answer `validate_append` already gave for these texts
    against this same `snapshot`. The snapshot is verified unchanged here, so
    that answer still holds and the candidate is not loaded a second time: an
    `import --apply` validated it twice, three full loads for one row (w5/577).
    """
    if not texts:
        return []
    if one_entry_each:
        require_one_entry_each(texts)
    file = Path(os.path.abspath(file))
    target = destination(file, into)
    with ExitStack() as stack:
        if not _HELD_LOCKS and not _HELD_DIRECTORIES:
            # Outermost writer: no deciding lock above us. Lock the whole
            # graph this write reads in one ordered pass, so a `bea` write
            # to an include in another directory queues instead of tripping
            # the verify below with exit 4 (w5/718). A snapshot handed in
            # may predate the locks: re-verify it, adopting the fresh one
            # when this call still owns validation, and refusing like
            # before when the caller pre-validated (import re-decides
            # under its own lock).
            fresh = stack.enter_context(locked_graph(file, target, deciding=True))
            if snapshot is not None:
                try:
                    snapshot.verify()
                except ConflictError:
                    if validated is not None:
                        raise
                    snapshot = fresh
            else:
                snapshot = fresh
        else:
            stack.enter_context(lock_files([file, target]))
        snapshot = snapshot or LedgerSnapshot.capture(file)
        # Every directory the write stages into, not just the target's: the
        # validation stages a copy beside each includer too, and orphaned
        # copies in an unswept directory would never be cleared (w5/719).
        for directory in dict.fromkeys([target.parent, *(path.parent for path in snapshot.contents)]):
            sweep_abandoned_candidates(directory)
        original = snapshot.require_target(target, into=into)
        snapshot.verify()
        original_stat = target.stat() if target.exists() else None
        if original_stat is not None:
            require_writable(target)
        if expected is not None and original != expected:
            raise ConflictError("The ledger changed since the preview was prepared; nothing was written. Retry.")
        seeded = new_include_seed(snapshot, target) + original
        older = Gains(written=True)
        with candidate_file(target, _appended_or_report(target, seeded, texts)) as candidate:
            if validated is None:
                warnings = checks.validate_candidate(
                    candidate,
                    target,
                    allow_errors=allow_errors,
                    snapshot=snapshot,
                    stages_pad=stages_pad,
                    stages_open=_only_opens(texts),
                    pad_from=pad_from,
                    pad_date_explicit=pad_date_explicit,
                    operating_defaults=operating_defaults,
                    appended_costs=_holds_cost(texts),
                    appended_prices=_holds_price(texts),
                    appended_fills=_leaves_amount(texts),
                    appended_moves=_moves_units(texts),
                    rounded=rounded,
                    swapped=swapped,
                    row_at=_row_finder(seeded, texts),
                    gains=older if gains else None,
                )
            snapshot.verify()
            if original_stat is None:
                stopping.check()
                try:
                    claim_new_file(candidate, target)
                except FileExistsError as exc:
                    raise ConflictError(f"Already exists: {target}; nothing was overwritten.") from exc
                except PermissionError as exc:
                    raise AuthError(f"The filesystem refused to create {target}; nothing was written.") from exc
            else:
                replace_checked(target, candidate, original, original_stat)
            _COMMITS[0] += 1
    if validated is not None:
        return validated
    return [*warnings, *older.said, *_unread_open_notes(texts, snapshot), *respelled_account_notes(texts, snapshot)]


def _append(
    file_path: Path,
    *texts: str,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
    stages_pad: bool = False,
    validated: list[str] | None = None,
    noted: list[tuple[int, str]] | None = None,
) -> list[str]:
    return append(
        file_path,
        list(texts),
        allow_errors=allow_errors,
        into=into,
        snapshot=snapshot,
        stages_pad=stages_pad,
        validated=validated,
        rounded=noted,
        swapped=noted,
    )


def write_transaction(
    file_path: Path, directive: TransactionDirective, *, allow_errors: bool = False, into: Path | None = None
) -> list[str]:
    return _append(file_path, format_transaction(directive), allow_errors=allow_errors, into=into)


def write_transactions(
    file_path: Path,
    texts: list[str],
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    noted: list[tuple[int, str]] | None = None,
) -> list[str]:
    """Append a batch, each as `format_transaction` gives it. Byte-identical to writing them one at a time.

    `noted` collects what `append` says of one of them, by its line: its `rounded` and `swapped`.
    """
    return _append(file_path, *texts, allow_errors=allow_errors, into=into, noted=noted)


def write_open(
    file_path: Path,
    directive: OpenDirective,
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
) -> list[str]:
    return _append(file_path, retry_safe_text(directive), allow_errors=allow_errors, into=into, snapshot=snapshot)


def write_close(
    file_path: Path,
    directive: CloseDirective,
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
    validated: list[str] | None = None,
) -> list[str]:
    return _append(
        file_path,
        retry_safe_text(directive),
        allow_errors=allow_errors,
        into=into,
        snapshot=snapshot,
        validated=validated,
    )


def write_balance(
    file_path: Path,
    directive: BalanceDirective,
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
) -> list[str]:
    entry = Balance(
        meta={},
        date=directive.date,
        account=directive.account,
        amount=BcAmount(directive.amount.number, directive.amount.currency),
        tolerance=directive.tolerance,
        diff_amount=None,
    )
    return _append(file_path, format_entry(entry), allow_errors=allow_errors, into=into, snapshot=snapshot)


def write_pad(
    file_path: Path,
    directive: PadDirective,
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
) -> list[str]:
    return _append(
        file_path, retry_safe_text(directive), allow_errors=allow_errors, into=into, snapshot=snapshot, stages_pad=True
    )


def write_note(
    file_path: Path,
    directive: NoteDirective,
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
) -> list[str]:
    return _append(file_path, retry_safe_text(directive), allow_errors=allow_errors, into=into, snapshot=snapshot)


def write_event(
    file_path: Path,
    directive: EventDirective,
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
) -> list[str]:
    return _append(file_path, retry_safe_text(directive), allow_errors=allow_errors, into=into, snapshot=snapshot)


def write_price(
    file_path: Path, directive: PriceDirective, *, allow_errors: bool = False, into: Path | None = None
) -> list[str]:
    entry = Price(
        meta={},
        date=directive.date,
        currency=directive.currency,
        amount=BcAmount(directive.amount.number, directive.amount.currency),
    )
    return _append(file_path, format_entry(entry), allow_errors=allow_errors, into=into)


def write_commodity(
    file_path: Path,
    directive: CommodityDirective,
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
) -> list[str]:
    return _append(file_path, retry_safe_text(directive), allow_errors=allow_errors, into=into, snapshot=snapshot)


def write_document(
    file_path: Path,
    directive: DocumentDirective,
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
) -> list[str]:
    return _append(file_path, retry_safe_text(directive), allow_errors=allow_errors, into=into, snapshot=snapshot)


def write_custom(
    file_path: Path,
    directive: CustomDirective,
    *,
    allow_errors: bool = False,
    into: Path | None = None,
    snapshot: ledger_write.LedgerSnapshot | None = None,
    validated: list[str] | None = None,
) -> list[str]:
    return _append(
        file_path,
        retry_safe_text(directive),
        allow_errors=allow_errors,
        into=into,
        snapshot=snapshot,
        validated=validated,
    )
