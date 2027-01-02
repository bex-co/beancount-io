"""What `bea-engine add` answers: a validated directive appended to a ledger.

Every type ends in the same place — `commit.append`, which stages a candidate,
loads it, and replaces the destination only if the whole ledger still loads. So
a rejected directive leaves the file byte-identical, and the answer says what
was written rather than what was attempted.

The request is JSON because most of these directives carry more than a flat
option list, and it holds what the customer typed rather than a pre-built
directive: a posting such as `Assets:Stock 2 AAPL {100 USD}`, a balance
tolerance, a typed metadata value, and an account name are all Beancount syntax,
and Beancount lives here. `cli/commands/add.py` keeps the option surface, the
date arithmetic, and the messages a person reads.
"""

from __future__ import annotations

import contextlib
import copy
import datetime
import functools
import itertools
import json
import math
import os
import re
import shlex
import unicodedata
import weakref
from collections.abc import (
    Callable,
    Collection,
    Container,
    Iterable,
    Iterator,
    Mapping,
    MutableMapping,
    Sequence,
)
from dataclasses import dataclass, replace
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any, NamedTuple, NoReturn, Protocol, cast

from bea_engine import protocol
from bea_engine.amounts import (
    TOO_LONG_FOR_BEANCOUNT,
    JsonFloat,
    Repeating,
    exact_decimal_form,
    grammar_spelling,
    group_separator_indexes,
    grouping_rule,
    misgrouped,
    misgrouping_name,
    parse_decimal_number,
    parse_exact,
    refuse_repeating,
    refuse_repeating_posting,
    space_name,
    written_example,
)
from bea_engine.include_glob import typed_backslash
from bea_engine.ledger import (
    added_costs,
    commit,
    entry_places,
    held_units,
    lot_moves,
    lot_specs,
    proposal,
    refusals,
    rewrites,
    rounding,
    sale_forms,
    standing,
    uncosted_legs,
    unheld_lots,
    unopened_shorts,
    write,
    writer,
)
from bea_engine.ledger.text import (
    bea_command,
    checked_operating_currencies,
    folder_document_refusal,
    is_commodity,
    ledger_roots,
    outside_ledger_tree,
    pads_fill_assertions,
    parse_account,
    raw_checks_unpadded,
    raw_mode_options,
    raw_skips,
    root_names_of,
    single_line,
    without_root_name_errors,
)
from bea_engine.paths import expand_path

TYPES = (
    "transaction",
    "transactions",
    "open",
    "close",
    "balance",
    "pad",
    "note",
    "event",
    "price",
    "commodity",
    "document",
    "custom",
)


def answer(
    file: Path,
    directive_type: str,
    request: dict[str, Any],
    *,
    into: Path | None = None,
    allow_errors: bool = False,
    strict_read: bool = False,
) -> dict[str, Any]:
    """Validate and append one request, and report what reached the ledger."""
    builders = {
        "transaction": _transaction,
        "transactions": _transactions,
        "balance": _balance,
        "close": _close,
        "price": _price,
    }
    from pydantic import ValidationError

    build = builders.get(directive_type)
    if directive_type != "transactions":
        _refuse_undecodable_arguments(request)
    try:
        if build is not None:
            # These read the ledger to decide what to write. Reading before the
            # lock made the append refuse whatever the writer it had just
            # waited for committed, so unrelated `bea` writes started together
            # mostly failed with "the ledger changed" (w5/183). Queue first; an
            # edit that takes no lock is still caught by the snapshot. The lock
            # covers the whole graph, not just root and target, so a write to
            # an include in another directory queues too (w5/718).
            with write.locked_graph(file, write.destination(file, into), deciding=True):
                if directive_type not in ("transaction", "transactions"):
                    return build(file, request, into=into, allow_errors=allow_errors, strict_read=strict_read)
                # A positive cover keeps the label of the short lot it covers.
                with writer.short_lot_labels(lambda: _batch_holdings(file)):
                    return build(file, request, into=into, allow_errors=allow_errors, strict_read=strict_read)
        if directive_type not in TYPES:
            raise protocol.UsageError(f"Unknown directive type {directive_type!r}. Use one of: {', '.join(TYPES)}.")
        # The root file's roots, for a write to the root itself: Beancount
        # applies `name_*` per file as it parses (w5/462), so an included
        # destination may accept other roots and is left to the load.
        directive = _simple(directive_type, request, root_names_of(file) if into is None else None)
        if directive_type == "document":
            _require_document_in_tree(file, into, directive.filename)
        if directive_type == "custom" and directive.type == "budget":
            return _budget(file, directive, into=into, allow_errors=allow_errors)
        if directive_type == "custom" and directive.type == "fava-option":
            _require_usable_fiscal_year_end(directive)
        if directive_type in _RETRY_SAFE:
            return _unrepeated(file, directive, into=into, allow_errors=allow_errors)
        return _appended(file, directive, allow_errors=allow_errors, into=into)
    except ValidationError as exc:
        # A typed field the models refused — a tag, link, flag or commodity that
        # is not one Beancount token — is bad input, refused before any write.
        message = (
            _HEADER_ERROR
            if directive_type == "transaction"
            else f"Invalid {directive_type} options. Nothing was written."
        )
        raise protocol.UsageError(message, details=_validation_details(exc)) from None


def _require_document_in_tree(file: Path, into: Path | None, filename: str) -> None:
    """Refuse a relative path that climbs out of the ledger tree, as `check` would.

    Beancount resolves a document path against the directory of the file that
    holds it, and `check` refuses one that lands outside the root ledger's
    directory; checking only for an absolute path let `../elsewhere.pdf` write
    a ledger the very next `check` failed. A path that names a folder is
    refused too, since `check` accepts it but no viewer can open it (w1/350).
    """
    root = Path(os.path.abspath(file)).parent
    holder = _document_folder(file, into)
    if outside_ledger_tree(holder / filename, root):
        raise protocol.UsageError(
            f"Document path {filename!r} resolves outside the ledger directory {root.resolve()}, which "
            "`bea check` refuses because copies of the ledger would lose it. Move the file under the "
            "ledger directory and pass a relative --path."
        )
    # Written on Windows: only there is `\` a folder separator, so the line
    # would name no file anywhere else, and `check` would fail it (w1/591).
    typed = None if os.path.lexists(holder / filename) else typed_backslash(filename)
    if typed is not None and os.path.isfile(holder / typed[1]):
        raise protocol.UsageError(
            f"Document path {shlex.quote(filename)} names no file here: {typed[0]}. "
            f"Pass --filename {shlex.quote(typed[1])}, "
            f"which names {os.path.normpath(holder / typed[1])} on every system. Nothing was written."
        )
    if folder := folder_document_refusal(holder, filename):
        raise protocol.UsageError(f"{folder} Nothing was written.")


def _document_folder(file: Path, into: Path | None) -> Path:
    """The folder Beancount resolves a relative document path from: the one holding the file the directive goes to.

    Beancount resolves paths beside the include as named, even when the
    include itself is a symlink to a file in another directory.
    """
    root = Path(os.path.abspath(file)).parent
    return root if into is None else Path(os.path.normpath(root / expand_path(into, "--into"))).parent


_HEADER_ERROR = (
    "Invalid transaction header (--tag, --link, --flag, --payee, --narration, or --meta). Nothing was written."
)
_OPTION_NAMES = {"tags": "--tag", "links": "--link", "flag": "--flag", "currencies": "--currency", "values": "--value"}


def _validation_details(exc: Any) -> list[str]:
    """One `--option: reason` line per refused field."""
    details = []
    for error in exc.errors(include_url=False, include_input=False):
        field = str(error["loc"][0]) if error["loc"] else ""
        option = _OPTION_NAMES.get(field, f"--{field.replace('_', '-')}" if field else "input")
        details.append(f"{option}: {str(error['msg']).removeprefix('Value error, ')}")
    return details


# --------------------------------------------------------------------------- #
# The nine directives that are just their own fields
# --------------------------------------------------------------------------- #


def _simple(directive_type: str, request: dict[str, Any], roots: tuple[str, ...] | None) -> Any:
    from bea_engine.ledger.models import (
        WRITE_INPUT,
        CloseDirective,
        CommodityDirective,
        CustomDirective,
        DocumentDirective,
        EventDirective,
        NoteDirective,
        OpenDirective,
        PadDirective,
    )

    date = _date(request)
    if directive_type == "open":
        booking = request.get("booking")
        if booking is not None:
            raw_booking, booking = booking, str(booking).strip().upper()
            if not booking:
                # An empty value is not an omitted one: it wrote an open with no
                # booking method (w5/382), the w5/239 rule for other options.
                from beancount.core.data import Booking

                choices = ", ".join(member.name for member in Booking if member is not Booking.AVERAGE)
                raise protocol.UsageError(
                    f"--booking {raw_booking!r} is blank; omit --booking for the default, or choose one of: {choices}."
                )
        raw_currencies = list(request.get("currencies") or [])
        # A repeat is written once, in first-seen order, as repeated tags and
        # links are; `-c USD -c USD` wrote `USD,USD` (w5/448).
        currencies = list(dict.fromkeys(str(item).strip() for item in raw_currencies if str(item).strip()))
        if raw_currencies and not currencies:
            raise protocol.UsageError(
                "Every --currency value is blank after trimming; supply a currency symbol or omit -c."
            )
        # One blank among others is still a lost value, `-c "$UNSET"`, not an
        # omitted one: it was dropped and the open written without it (w5/491).
        blank = next((number for number, item in enumerate(raw_currencies, start=1) if not str(item).strip()), None)
        if blank is not None:
            raise protocol.UsageError(
                f"--currency value {blank} of {len(raw_currencies)} is blank after trimming; supply a currency "
                "symbol or drop that -c. Nothing was written."
            )
        meta = _parse_metadata([str(item) for item in request.get("meta") or []])
        # The one key bea itself reads off an open: a role the cash-flow
        # report ignores was written with exit 0 and surfaced only as a note
        # on a later report (w1/329).
        from bea_engine.report import _CASH_FLOW_ROLE_KEY, cash_flow_role_refusal

        if _CASH_FLOW_ROLE_KEY in meta and (refusal := cash_flow_role_refusal(meta[_CASH_FLOW_ROLE_KEY])):
            raise protocol.UsageError(f"Invalid --meta: {refusal} Nothing was written.")
        return OpenDirective.model_validate(
            {
                "date": date,
                "account": parse_account(_text(request, "account"), roots, creating=True),
                "currencies": currencies,
                "booking": booking,
                "meta": meta,
            },
            context=WRITE_INPUT,
        )
    if directive_type == "close":
        return CloseDirective(date=date, account=parse_account(_text(request, "account"), roots))
    if directive_type == "pad":
        account = parse_account(_text(request, "account"), roots)
        source = parse_account(_text(request, "source_account"), roots)
        _refuse_self_pad(account, source)
        return PadDirective(date=date, account=account, source_account=source)
    if directive_type == "note":
        return NoteDirective(
            date=date,
            account=parse_account(_text(request, "account"), roots),
            comment=single_line(_text(request, "comment")),
        )
    if directive_type == "event":
        return EventDirective(
            date=date,
            type=single_line(_text(request, "type")),
            description=single_line(_text(request, "description")),
        )
    if directive_type == "commodity":
        return CommodityDirective.model_validate(
            {
                "date": date,
                "currency": _text(request, "currency"),
                "meta": _parse_metadata([str(item) for item in request.get("meta") or []]),
            },
            context=WRITE_INPUT,
        )
    if directive_type == "document":
        filename = _text(request, "filename")
        if Path(filename).is_absolute():
            raise protocol.UsageError(
                f"Document path {filename!r} must be relative to the destination ledger file's "
                "directory so copies of the ledger stay portable. Pass a relative --path."
            )
        return DocumentDirective.model_validate(
            {
                "date": date,
                "account": parse_account(_text(request, "account"), roots),
                "filename": filename,
                "tags": list(request.get("tags") or []),
                "links": list(request.get("links") or []),
            },
            context=WRITE_INPUT,
        )
    values = list(request.get("values") or [])
    if not values:
        raise protocol.UsageError(
            "Custom directives need at least one value "
            "(for example --value 'text:x'). An empty custom breaks Beancount's pad plugin."
        )
    for value in values:
        # Only this side knows what a valid account is, so an account-typed
        # custom value is checked here rather than where it was typed. The
        # NFC name it returns is kept, as for every other account argument:
        # the line is written NFC, and the reload check compares against it.
        if isinstance(value, dict) and value.get("kind") == "account":
            value["value"] = parse_account(str(value.get("value", "")), roots)
        if isinstance(value, dict) and value.get("kind") == "text" and isinstance(value.get("value"), str):
            value["value"] = single_line(value["value"])
    return CustomDirective.model_validate(
        {"date": date, "type": single_line(_text(request, "type")), "values": values}, context=WRITE_INPUT
    )


# --------------------------------------------------------------------------- #
# open, commodity, close, pad, note, event, document, custom: a retried write
# reports the copy already there
# --------------------------------------------------------------------------- #

# Close decides in `_close`, which reads the ledger for a balance anyway.
_RETRY_SAFE = ("open", "commodity", "pad", "note", "event", "document", "custom")
_FRESH = {"duplicate": False, "source": None}


def _unrepeated(file: Path, directive: Any, *, into: Path | None, allow_errors: bool) -> dict[str, Any]:
    """Append one directive, or report the identical one the ledger declares (w1/419, w1/430)."""
    with write.locked_graph(file, write.destination(file, into), deciding=True):
        snapshot = write.LedgerSnapshot.capture(file)
        repeat = _recorded(file, directive, into=into, snapshot=snapshot)
        if repeat is not None:
            return repeat
        # Against the ledger the decision read: a copy another writer lands
        # in between is a conflict, not a second copy appended beside it.
        written = _appended(file, directive, allow_errors=allow_errors, into=into, snapshot=snapshot) | _FRESH
        skipped = _raw_mode_warning(directive, snapshot, _document_folder(file, into))
        if skipped is not None:
            written["warnings"] = [*(written.get("warnings") or []), skipped]
        return written


def _recorded(
    file: Path, directive: Any, *, into: Path | None, snapshot: write.LedgerSnapshot
) -> dict[str, Any] | None:
    """The answer for a directive the ledger already declares exactly, or None to write it.

    A retried write (after a timeout, an exit 4 outcome-unknown, a lost turn)
    appended another exact copy of a note, event, document or custom each
    time, exit 0, and `bea check` accepts duplicates, so nothing flagged them
    (w1/419); a retried open, commodity, close or pad was refused as an invalid
    write, exit 1, though the books already held it (w1/430). `add price` and
    `add balance` already answered a repeat with the existing line. Exact is
    what Beancount reads back from the text this write would append, its
    escaping and single-line flattening applied, against what the files spell
    parsed without plugins: a directive a plugin generates is on no line to
    cite. A document's file is resolved against its own directive's folder, so
    `r.pdf` written beside an include and `inc/r.pdf` in the root name one
    file. A document the `documents` option already lists is answered at that
    option's line, and refused with a tag or link it could not carry (w1/460).
    """
    from bea_engine.ledger.reader import authored_entries, parse_authored

    target = write.destination(file, into)
    snapshot.require_target(target, into=into)
    # Named as the loader names the destination, lexically, so a relative
    # document path resolves against the folder a load would use.
    named = snapshot.root
    if into is not None:
        named = Path(os.path.normpath(snapshot.root.parent / expand_path(into, "--into")))
    parsed = parse_authored(writer.retry_safe_text(directive), str(named))
    if len(parsed) != 1:
        return None
    (wanted,) = parsed
    match = next((entry for entry in authored_entries(snapshot, type(wanted)) if _same_entry(entry, wanted)), None)
    if match is not None:
        source: dict[str, Any] = {"filename": match.meta.get("filename"), "lineno": match.meta.get("lineno")}
    elif (listed := _listed_by_documents_option(snapshot, wanted, directive)) is not None:
        source = listed
    else:
        return None
    snapshot.verify()
    return {
        "written": 0,
        "directive": _written(directive),
        "warnings": [],
        "duplicate": True,
        "source": source,
        "target": str(target),
    }


def _listed_by_documents_option(snapshot: write.LedgerSnapshot, wanted: Any, directive: Any) -> dict[str, Any] | None:
    """The `source` of the root's `option "documents"` that lists `wanted`'s file already, or None (w1/460).

    Beancount lists each `YYYY-MM-DD.*` file in an account-named folder under
    a documents folder as a document of that account and date, with no
    directive. A directive for the same file, account and date lists it a
    second time in `list document`, BQL and every journal, and `bea check`
    accepts the pair. The folder is searched as the loader searches it, for
    the directive's own account: the write references that account, so the
    loader would list the file for it afterwards. A tag or link, which the
    listed file cannot carry, is refused instead, quoting `directive`'s path
    as the caller gave it. Raw mode without `beancount.ops.documents` lists
    no folder's files, so the directive is the only thing that would list
    one: it was answered "already listed" while `list document` found none
    (w1/640).
    """
    from beancount.core.data import Document
    from beancount.ops.documents import find_documents

    from bea_engine.query import documents_options, same_file

    if not isinstance(wanted, Document) or raw_skips(_root_mode(snapshot), "beancount.ops.documents"):
        return None
    root = snapshot.root
    for line, value, _ in documents_options(root):
        found, _ = find_documents(os.path.normpath(value), str(root), {wanted.account})  # type: ignore[no-untyped-call]
        if not any(
            entry.date == wanted.date and same_file(Path(entry.filename), Path(wanted.filename)) for entry in found
        ):
            continue
        if wanted.tags or wanted.links:
            raise protocol.UsageError(
                f'option "documents" {json.dumps(value, ensure_ascii=False)} at {root}:{line} already lists '
                f"{directive.filename!r} as a document of {wanted.account} on {wanted.date}, and a document it lists "
                "carries no tag or link, so a --tag or --link directive would list the file a second time. "
                "Keep a tagged or linked document outside that dated layout: in a folder outside the "
                "option's tree, or under a name that does not start with the date. Nothing was written."
            )
        return {"filename": str(root), "lineno": line, "option": "documents"}
    return None


def _same_entry(found: Any, wanted: Any) -> bool:
    """Whether a declared directive says what `wanted` says: every field but its location.

    Tags, links and an open's currencies compare as sets, absent or empty
    alike. Custom values compare by type, then value, so `300 USD` repeats
    `300.00 USD` as an identical price quote does, and a value of another
    type is no repeat without its value being compared: Beancount's
    `Amount.__eq__` raised on `300` against `300.00 USD` (w1/439). Metadata
    counts as far as the write would add it: `found` holds every key
    `wanted` carries, at a value of the same type that compares equal (`1`
    is not `TRUE`), and keys only `found` has do not matter, since a note,
    event, document, custom, close or pad writes none.
    """
    from beancount.core.data import Custom, Document

    from bea_engine.query import same_file

    def fields(entry: Any) -> dict[str, Any]:
        values: dict[str, Any] = entry._asdict()
        del values["meta"]
        for key in ("tags", "links", "currencies"):
            if key in values:
                values[key] = frozenset(values[key] or ())
        if isinstance(entry, Document):
            del values["filename"]
        if isinstance(entry, Custom):
            # Type first: a tuple stops comparing at its first unequal item.
            values["values"] = [(value.dtype, value.value) for value in entry.values]
        return values

    if fields(found) != fields(wanted):
        return False
    for key, value in wanted.meta.items():
        if key in ("filename", "lineno") or key.startswith("__"):
            continue
        if key not in found.meta or type(found.meta[key]) is not type(value) or found.meta[key] != value:
            return False
    return (
        not isinstance(wanted, Document)
        or found.filename == wanted.filename
        or same_file(Path(found.filename), Path(wanted.filename))
    )


# --------------------------------------------------------------------------- #
# custom "budget": one the budget report reads, on an account the ledger opens
# --------------------------------------------------------------------------- #

_BUDGET_FORM = "-t budget -v account:ACCOUNT -v text:monthly -v 'amount:NUMBER CURRENCY'"


def _budget(file: Path, directive: Any, *, into: Path | None, allow_errors: bool) -> dict[str, Any]:
    """Append a `custom "budget"` that `bea report budget` and the Budget page will read (w1/410).

    Beancount never reads a custom's values, so a budget the report ignores (a
    first value that is not an account, an unknown interval, a number with no
    currency) passed every write check and surfaced only as a note on a later
    report. It is judged by the report's own parser and refused in the
    report's words. A budget on an account the ledger does not open, directly
    or as the parent of an opened one, never matches any spending: refused as
    the hosted writes refuse it, unless `--allow-errors` records it anyway,
    with a warning. Neither does one in a currency no open under its account
    allows (w1/443), nor one dated on or after the close of its account and of
    every account under it (w1/467), refused and recorded the same way; an
    account closed by then counts toward neither check. Only the exact type
    `budget` is one: Fava reads no other. Its amount is stored with the sign
    the Budget page and the app read as its direction (w1/454), before the
    repeat check, so either spelling of a stored target is a repeat.
    """
    from beancount.core.data import Close, Open

    from bea_engine.report import budget_closes, budget_live_opens, budget_refusal, budget_subtree
    from fava.modules.budgets import parse_budgets

    entry = writer.custom_entry(directive)
    customs = _budget_customs(file, entry)
    year_end = _fiscal_year_end_of(customs)
    roots = root_names_of(file)
    # Fava registers Beancount's Custom as its own abstract Custom at runtime only.
    budgets, errors = parse_budgets([cast(Any, entry)], year_end, roots)
    if errors:
        subject, why = budget_refusal(errors[0], year_end, customs)
        raise protocol.UsageError(
            f"{subject} would be ignored by bea report budget: {why}. Write a budget as {_BUDGET_FORM}. "
            "Nothing was written."
        )
    ((account, (budget,)),) = budgets.items()
    _, _, _, income_root, _ = roots
    directive, resigned = _signed_budget(directive, budget, income_root)
    if resigned:
        entry = writer.custom_entry(directive)
    unmatched: list[str] = []

    def judge(candidate: list[Any], staged: dict[Path, Path], _options: dict[str, Any]) -> None:
        opens = [entry for entry in candidate if isinstance(entry, Open)]
        closes = [entry for entry in candidate if isinstance(entry, Close)]
        # An account closed by the budget's date takes no posting it could match (w1/467).
        live = budget_live_opens(opens, closes, budget.date_start)
        unread: list[str] = []
        reason = _unopened_budget_account(account, [entry.account for entry in live])
        if reason is not None and budget_subtree(account, opens):
            ended = list(budget_closes(opens, closes).values())
            reason, remedy = _closed_budget_account(account, budget.date_start, ended, live, staged)
        elif reason is not None:
            remedy = "Budget an account the ledger opens, or a parent of one"
            # An encrypted root may open it already, so opening it here is no advice to give (w1/702).
            if hint := write.unread_root_hint(snapshot, write.destination(file, into)):
                unread = [hint]
            else:
                remedy += "; open the account first (bea add open)"
        elif (refused := _unmatched_budget_currency(account, budget.currency, live, staged)) is not None:
            reason, remedy = refused
        else:
            return
        if not allow_errors:
            raise protocol.UsageError(
                f"{reason} {remedy}; or pass --allow-errors to record the budget anyway. Nothing was written.",
                details=unread,
            )
        unmatched.extend([f"{reason} {remedy}.", *unread])

    text = writer.custom_text(entry)
    with write.locked_graph(file, write.destination(file, into), deciding=True):
        snapshot = write.LedgerSnapshot.capture(file)
        # Before the account is judged: a repeat writes nothing to refuse.
        repeat = _recorded(file, directive, into=into, snapshot=snapshot)
        if repeat is not None:
            return repeat | {"warnings": [*repeat["warnings"], *resigned]}
        validated = commit.validate_append(
            file, [text], allow_errors=allow_errors, into=into, snapshot=snapshot, inspect=judge
        )
        # Write against the ledger this decision read, without loading it again.
        answered = _appended(
            file, directive, allow_errors=allow_errors, into=into, snapshot=snapshot, validated=validated
        )
    answered["warnings"] = list(dict.fromkeys([*resigned, *answered["warnings"], *unmatched]))
    return answered | _FRESH


def _budget_customs(file: Path, entry: Any) -> list[Any]:
    """The ledger's custom lines a budget line's interval is read under, as the report reads it (w3-routine/687).

    `fiscal_year` and `fiscal_quarter` are budget intervals only under the
    ledger's own `fiscal-year-end`, so a line naming one reads the ledger's
    files for it. So does any other name the calendar intervals do not
    know: its refusal lists the fiscal names the ledger reads, judged under
    its real year end rather than 12-31 (w1/539). A calendar interval means
    the same under any year end, and reads nothing.
    """
    from beancount.core.data import Custom

    from bea_engine.ledger.reader import authored_entries
    from fava.util.date import INTERVALS

    values = entry.values
    if len(values) < 2 or str(values[1].value).lower() in INTERVALS:
        return []
    return authored_entries(write.LedgerSnapshot.capture(file), Custom)


def _fiscal_year_end_of(entries: list[Any]) -> Any:
    """The fiscal year end Fava reads from a ledger's `fava-option` lines: the last valid one, in ledger order."""
    from beancount.core.data import Custom, entry_sortkey

    from fava.core.fava_options import parse_options

    customs = sorted((entry for entry in entries if isinstance(entry, Custom)), key=entry_sortkey)
    return parse_options(cast(Any, customs))[0].fiscal_year_end


def _signed_budget(directive: Any, budget: Any, income_root: str) -> tuple[Any, list[str]]:
    """The budget with the sign that states its direction, and a note when that changed what was typed (w1/454).

    The Budget page and the app read a negative budget as an income target and
    a positive one as a spending cap, and store one on an account under the
    ledger's income root negative and any other positive, whatever sign was
    typed (`budgetAmountForAccount`). `5000.00 USD` on Income:Salary was written
    as typed, a cap they read backwards; `-200.00 USD` on Expenses:Food, an
    income target. A zero stays unsigned. `bea report budget` reads an income
    target as an amount to earn in either spelling.
    """
    number, currency, account = budget.number, budget.currency, budget.account
    income = account == income_root or account.startswith(income_root + ":")
    stored = number.copy_abs().copy_negate() if income and number else number.copy_abs()
    if stored == number:
        return directive, []
    values = list(directive.values)
    # Fava read the amount as the third value, so the third model is that amount.
    values[2] = values[2].model_copy(update={"number": stored})
    why = (
        f"an income target is stored negative, as the Budget page and the app store it, and bea report budget "
        f"reads it as {number.copy_abs():f} {currency} to earn"
        if income
        else f"a budget outside {income_root} is a spending cap, stored positive as the Budget page and the app "
        "store it; they read a negative one as an income target"
    )
    note = f"The {account} budget is stored as {stored:f} {currency}, not {number:f} {currency}: {why}."
    return directive.model_copy(update={"values": values}), [note]


def _unopened_budget_account(account: str, opened: list[str]) -> str | None:
    """Why a budget on `account` matches nothing the ledger opens; None when it is opened or a parent of one.

    Names the opened accounts beside it under its deepest opened parent, as
    the hosted writes do (`unopenedBudgetAccount` in backend-v2).
    """

    if _accounts_under(account, opened):
        return None
    return (
        f"Budget account {account} is not opened in this ledger, nor is any account under it, so bea report "
        f"budget would match no spending to it{_nearest(account, opened, 'nearest opened')}."
    )


def _accounts_under(parent: str, names: list[str]) -> list[str]:
    return [name for name in names if name == parent or name.startswith(parent + ":")]


def _nearest(account: str, names: list[str], label: str) -> str:
    """` (<label>: A, B, C)` for the accounts under `account`'s deepest parent that has any; "" when none does."""
    segments = account.split(":")
    for depth in range(len(segments) - 1, 0, -1):
        if nearest := _accounts_under(":".join(segments[:depth]), names):
            return f" ({label}: {', '.join(sorted(set(nearest))[:3])})"
    return ""


def _closed_budget_account(
    account: str, day: datetime.date, closes: list[Any], live: list[Any], staged: dict[Path, Path]
) -> tuple[str, str]:
    """Why a budget dated `day` on `account`, all of whose opens are closed by then, matches nothing (w1/467).

    Beancount refuses every posting to an account after its `close`, so the
    budget would read 0 actual against its whole amount every period from its
    date on. Names each close where it is, and the accounts still open nearby.
    """
    from bea_engine.report import budget_subtree

    first: dict[str, Any] = {}
    for entry in budget_subtree(account, closes):
        if entry.date <= day:
            first.setdefault(entry.account, entry)
    ended = [first[name] for name in sorted(first)]
    why = "so bea report budget would match no spending to it: Beancount refuses every posting to a closed account."
    if len(ended) == 1 and ended[0].account == account:
        (closed,) = ended
        reason = (
            f"Budget account {account} is closed on {closed.date} at {entry_places._location(closed, staged)}, on or "
            f"before the budget's date {day}, {why}"
        )
    else:
        named = [f"{entry.account} on {entry.date} at {entry_places._location(entry, staged)}" for entry in ended]
        more = f"; and {len(named) - 3} more" if len(named) > 3 else ""
        reason = (
            f"Every account opened at or under {account} is closed on or before the budget's date {day} "
            f"({'; '.join(named[:3])}{more}), {why}"
        )
    nearest = _nearest(account, [entry.account for entry in live], "nearest open")
    return reason, f"Budget an account still open on {day}{nearest}, or open a new one first (bea add open)"


def _unmatched_budget_currency(
    account: str, currency: str, opens: list[Any], staged: dict[Path, Path]
) -> tuple[str, str] | None:
    """Why a `currency` budget on `account` matches no spending, and the remedy; None when it can (w1/443).

    Beancount refuses every posting in a currency an account's open does not
    name, and the report never converts, so when every open at or under the
    account names currencies and none is this one, the budget reads 0 actual
    forever while the real spending sits on a `no budget` row. Names each
    limiting open where it is, as the posting-currency refusal does.
    """
    from bea_engine.report import budget_currency_bounds

    bounds = sorted(budget_currency_bounds(account, opens), key=lambda entry: entry.account)
    allowed = list(dict.fromkeys(name for entry in bounds for name in entry.currencies))
    if not bounds or currency in allowed:
        return None
    instead = allowed[0] if len(allowed) == 1 else f"{', '.join(allowed[:-1])} or {allowed[-1]}"
    if len(bounds) == 1 and bounds[0].account == account:
        (opened,) = bounds
        where = (
            f"{account} is opened at {entry_places._location(opened, staged)} for {', '.join(opened.currencies)} only"
        )
        return (
            f"{where}, so a {currency} budget on {account} would match no spending: bea report budget never converts.",
            f"Budget in {instead}, or widen that open",
        )
    named = [
        f"{entry.account} at {entry_places._location(entry, staged)} for {', '.join(entry.currencies)}"
        for entry in bounds
    ]
    more = f"; and {len(named) - 3} more" if len(named) > 3 else ""
    return (
        f"Every account opened at or under {account} allows other currencies only ({'; '.join(named[:3])}{more}), "
        f"so a {currency} budget on {account} would match no spending: bea report budget never converts.",
        f"Budget in {instead}, or widen one of those opens",
    )


# --------------------------------------------------------------------------- #
# custom "fava-option" "fiscal-year-end": one bea's fiscal periods can use
# --------------------------------------------------------------------------- #

_FISCAL_YEAR_END_FORM = "-t fava-option -v text:fiscal-year-end -v text:06-30"


def _require_usable_fiscal_year_end(directive: Any) -> None:
    """Refuse a `fiscal-year-end` Fava option that bea's fiscal periods would refuse (w1/442).

    It is the one Fava option bea reads, and Beancount never reads a custom's
    values, so `06/30`, `6-30` or a misspelled `fiscal-year-ends` passed every
    write check and surfaced only when `--time FY2026` or `--interval
    fiscal_year` refused the line just written. The option is judged alone,
    by the reports' own rules, and refused in their words. Every other Fava
    option is written unread, as before.
    """
    from beancount.core.data import new_metadata

    from bea_engine.report import fiscal_year_end_refusal
    from fava.core.fava_options import parse_options

    # Fava's parser reads the option's position, which a line not yet written lacks.
    entry = writer.custom_entry(directive)._replace(meta=new_metadata("<bea add custom>", 0))
    options, errors = parse_options([cast(Any, entry)])
    refused = fiscal_year_end_refusal([entry], errors, options.fiscal_year_end, lambda error: str(error.message))
    if refused is not None:
        problem, reasons = refused
        raise protocol.UsageError(
            f"This fiscal-year-end option {problem}: bea's fiscal periods (--time FY2026, --interval fiscal_year) "
            "cannot use it. Nothing was written.",
            details=[*reasons, f'Declare the year end as MM-DD, such as "06-30": {_FISCAL_YEAR_END_FORM}.'],
        )


def _appended(
    file: Path,
    directive: Any,
    *,
    allow_errors: bool,
    into: Path | None,
    snapshot: write.LedgerSnapshot | None = None,
    validated: list[str] | None = None,
) -> dict[str, Any]:
    """Append one model-shaped directive; which writer to call follows from its type.

    `snapshot` is the ledger a caller already decided against (balance and
    close): the write then conflicts if the ledger changed since that decision.
    `validated` is what `validate_append` already answered for the directive
    against that snapshot (close only), so the candidate is not loaded again.
    """
    name = type(directive).__name__.removesuffix("Directive").lower()
    decided: dict[str, Any] = {} if snapshot is None else {"snapshot": snapshot}
    if validated is not None:
        decided["validated"] = validated
    warnings = getattr(commit, f"write_{name}")(file, directive, allow_errors=allow_errors, into=into, **decided)
    return {
        "written": 1,
        "directive": _written(directive),
        "warnings": warnings,
        "target": str(write.destination(file, into)),
    }


def _written(directive: Any) -> dict[str, Any]:
    """A directive model as an answer reports it."""
    from bea_engine.ledger.reader import metadata_to_json

    written: dict[str, Any] = directive.model_dump(mode="json")
    # Metadata holds Beancount values, and a plain JSON dump would flatten a
    # number or a date into text. Answer with the tagged shape the rest of the
    # CLI reads and writes, so what comes back can be sent again unchanged.
    if getattr(directive, "meta", None):
        written["meta"] = metadata_to_json(directive.meta)
    return written


# --------------------------------------------------------------------------- #
# close: refuse an account that still holds a balance
# --------------------------------------------------------------------------- #


def _held_through(entries: list[Any], account: str, date: datetime.date) -> dict[str, Decimal]:
    """Units per currency in exactly `account` at the end of `date`.

    A posting dated on the close date is still allowed, so it counts; child
    accounts are separate accounts with their own close.
    """
    from beancount.core.data import Transaction

    held: dict[str, Decimal] = {}
    for entry in entries:
        if not isinstance(entry, Transaction) or entry.date > date:
            continue
        for posting in entry.postings:
            if posting.account == account and posting.units is not None and posting.units.number is not None:
                currency = posting.units.currency
                held[currency] = _added(held.get(currency), posting.units.number)
    return {currency: number for currency, number in held.items() if number != 0}


def _held_before_append(
    entries: list[Any], account: str, date: datetime.date, target: Path, start: int
) -> dict[str, Decimal]:
    """`_held_through` as a row appended to `target` from line `start` on, dated `date`, books against it.

    Beancount orders one day's entries by line number, whichever file holds
    them, so a same-day entry in another file at or past that line number
    books after the row and holds nothing for its sale, though it counts by
    the end of the day (w1/402). The target's existing lines all precede it.
    """
    ahead = _books_ahead(date, target, start)
    return _held_through([entry for entry in entries if ahead(entry)], account, date)


def _books_ahead(date: datetime.date, target: Path, start: int) -> Callable[[Any], bool]:
    """Whether an entry of the day `date` books before one appended to `target` from line `start` on."""
    resolved: dict[str, bool] = {}

    def ahead(entry: Any) -> bool:
        if entry.date != date:
            return True
        name = str(entry.meta.get("filename", ""))
        if name not in resolved:
            resolved[name] = Path(name).resolve() == target
        return resolved[name] or int(entry.meta.get("lineno") or 0) < start

    return ahead


def _append_start(file: Path, into: Path | None) -> tuple[Path, int]:
    """The resolved destination of a write and the line its first appended entry starts on."""
    target = write.destination(file, into).resolve()
    try:
        original = target.read_bytes() if target.exists() else b""
    except OSError:
        return target, 0  # The batch validation names what is wrong with the file.
    return target, write.appended_spans(original, [""])[0][0]


def _added(held: Decimal | None, number: Decimal) -> Decimal:
    """`held + number` as Beancount's inventory adds: a first value or a zero is taken as is.

    `0 + x` rounds a 29-digit token quantity to the context's 28 digits, so a
    wallet a whole-token return emptied read as +2e-18 SHIB and was refused a
    close, while one holding -2e-18 read as empty (w5/1073).
    """
    if held is None or not held:
        return number
    if not number:
        return held
    return held + number


def _drained_currencies(entries: list[Any], account: str, date: datetime.date) -> set[str]:
    """The currencies of `account` that a failing `check_drained` assertion already refuses, closing on `date`.

    Judged on the ledger as it would load, not on the plugin being listed: the
    plugin asserts zero the day after each close it sees, so one loaded before
    `close_tree` never sees a generated close, and an assertion counts the
    account's whole subtree, so an offsetting child can make a funded account's
    pass (w5/1063). Only an assertion validation will fail refuses the close,
    with the plugin's own hint (w5/888); its own assertion or an ancestor's
    covers the account, since either counts what it holds. The plugin's
    assertion carries the location of the close it follows, which tells it
    from an explicit one.
    """
    from beancount.core.data import Balance, Close

    closes = {
        (entry.account, entry.meta.get("filename"), entry.meta.get("lineno"))
        for entry in entries
        if isinstance(entry, Close) and entry.date == date
    }
    if date == datetime.date.max:
        # No day after the calendar's last one, so no assertion can cover it;
        # computing it raised OverflowError on a valid close (w5/1070).
        return set()
    after = date + datetime.timedelta(days=1)
    return {
        entry.amount.currency
        for entry in entries
        if isinstance(entry, Balance)
        and entry.date == after
        and entry.diff_amount is not None
        and entry.amount.number == 0
        and (entry.account == account or account.startswith(f"{entry.account}:"))
        and (entry.account, entry.meta.get("filename"), entry.meta.get("lineno")) in closes
    }


def _stranded_lots(entries: list[Any], account: str, date: datetime.date) -> list[str]:
    """Each lot the account still holds at the end of `date` although every commodity's units net to zero.

    Units alone cannot tell: `+1 HOOL {100 USD}` and `-1 HOOL {200 USD}` are
    two lots the inventory keeps apart, worth −100 USD at cost, however
    `_held_through` reads the shares (w5/909). The booked postings are netted
    per lot (cost number, currency, date and label), and a commodity whose
    units already show a balance is left to that report.
    """
    from beancount.core.data import Transaction

    lots: dict[tuple[str, Any], Decimal] = {}
    for entry in entries:
        if not isinstance(entry, Transaction) or entry.date > date:
            continue
        for posting in entry.postings:
            if posting.account != account or posting.units is None or posting.units.number is None:
                continue
            cost: Any = posting.cost
            key = None if cost is None else (cost.number, cost.currency, cost.date, getattr(cost, "label", None))
            slot = (posting.units.currency, key)
            lots[slot] = _added(lots.get(slot), posting.units.number)
    by_currency: dict[str, Decimal] = {}
    for (currency, _), number in lots.items():
        by_currency[currency] = _added(by_currency.get(currency), number)
    stranded = []
    for (currency, key), number in sorted(lots.items(), key=lambda item: (item[0][0], str(item[0][1]))):
        if number == 0 or by_currency[currency] != 0:
            continue
        spelled = ""
        if key is not None:
            # An inferred quantity books a lot with no date (w5/1024).
            parts = [f"{_plain(key[0])} {key[1]}", *([key[2].isoformat()] if key[2] is not None else [])]
            # An empty label is a lot of its own and a quote or backslash needs
            # escaping, or the advice names a different lot than the one held
            # (w5/982).
            if key[3] is not None:
                parts.append(f'"{writer.escape_string(key[3])}"')
            spelled = f" {{{', '.join(parts)}}}"
        stranded.append(f"{_plain(number)} {currency}{spelled}")
    return stranded


def _remaining_balance(entries: list[Any], account: str, date: datetime.date) -> tuple[dict[str, Decimal], list[str]]:
    """What `account` still holds at the end of `date`, as units and as stranded lots.

    `entries` is the ledger with the close loaded. Units a failing
    `check_drained` assertion refuses are left to it, with its own hint
    (w5/888, w5/1063); lots that cancel in units but not at cost, which no
    units check can see, are named separately (w5/909).
    """
    held = _held_through(entries, account, date)
    if held:
        covered = _drained_currencies(entries, account, date)
        held = {currency: number for currency, number in held.items() if currency not in covered}
    return held, [] if held else _stranded_lots(entries, account, date)


def _moved_closes(before: list[Any], after: list[Any]) -> list[Any]:
    """The closes in `after` that take effect only with the write: new ones, or earlier than in `before`.

    The close_tree plugin regenerates every descendant's close from the
    explicit closes on each load, so a new close over an empty ancestor can
    move a funded descendant's generated close from a later date to its own.
    An account already closed before is therefore not enough to call its close
    unchanged; its effective date is (w5/1062). A close that keeps its date,
    explicit or generated, is not the write's doing.
    """
    from beancount.core.data import Close

    closed: dict[str, datetime.date] = {}
    for entry in before:
        if isinstance(entry, Close):
            closed[entry.account] = min(entry.date, closed.get(entry.account, entry.date))
    return [
        entry
        for entry in after
        if isinstance(entry, Close) and (entry.account not in closed or entry.date < closed[entry.account])
    ]


def _referenced_after_close(entries: list[Any], closes: dict[str, datetime.date]) -> bool:
    """Whether a directive dated after an account's close in `closes` names that account where validation refuses it.

    A note, document or balance may follow a close (upstream's
    ALLOW_AFTER_CLOSE); a transaction or pad may not, and an entry on the close
    date itself sorts before the close.
    """
    from beancount.core import getters
    from beancount.core.data import Close, Open
    from beancount.ops.validation import ALLOW_AFTER_CLOSE

    allowed = (Open, Close, *ALLOW_AFTER_CLOSE)
    for entry in entries:
        if isinstance(entry, allowed):
            continue
        for account in getters.get_entry_accounts(entry):
            closed = closes.get(account)
            if closed is not None and entry.date > closed:
                return True
    return False


_FUNDED = tuple[str, datetime.date, dict[str, Decimal], list[str]]


def _holding(account: str, date: datetime.date, held: dict[str, Decimal], stranded: list[str]) -> str:
    """What `account` still holds at its close on `date`, as units or as lots that cancel only in units."""
    day = date.isoformat()
    if stranded:
        return f"{account} still holds {', '.join(stranded)} on {day}: the units cancel but the lots do not"
    amounts = ", ".join(f"{_plain(number)} {currency}" for currency, number in sorted(held.items()))
    return f"{account} still holds {amounts} on {day}"


def _funded_close_refusal(funded: list[_FUNDED], closing: str) -> protocol.LedgerError:
    """Why closing `closing` must not go ahead unforced, naming every funded account the write closes.

    Under close_tree several can be funded: one refusal names them all, so one
    attempt shows every balance to move and what --force closes with it
    (w1/312).
    """
    if len(funded) > 1:
        day = min(date for _, date, *_ in funded).isoformat()
        descendants = [account for account, *_ in funded if account != closing]
        names = descendants[0] if len(descendants) == 1 else f"{', '.join(descendants[:-1])} and {descendants[-1]}"
        moves = "Move those balances out"
        if any(stranded for *_, stranded in funded):
            moves += ", posting each stranded lot's cost,"
        count = {2: "both", 3: "all three", 4: "all four", 5: "all five"}.get(len(funded), f"all {len(funded)}")
        return protocol.LedgerError(
            " ".join(f"{_holding(*account)}." for account in funded)
            + f" The close_tree plugin closes {names} with {closing}. {moves} with transactions dated on or "
            f"before {day}, then close {closing}, or pass --force to close {count} with their balances. "
            "Nothing was written."
        )
    account, date, held, stranded = funded[0]
    own = account == closing
    day = date.isoformat()
    subject = _holding(account, date, held, stranded)
    if stranded:
        subject += "."
        remedy = (
            f"Close those lots with a transaction posting each one's cost, dated on or before {day}, then "
            f"close {closing}, or pass --force to close {'it' if own else 'them'} with them."
        )
    else:
        subject += "." if own else f", and the close_tree plugin closes it with {closing}."
        remedy = (
            f"Move that balance out of {account} with a transaction dated on or before {day}, then close "
            f"{'it' if own else closing}, or pass --force to close {'it' if own else 'them'} with the balance."
        )
    return protocol.LedgerError(f"{subject} {remedy} Nothing was written.")


def _ended_budgets(before: list[Any], after: list[Any], staged: dict[Path, Path], options: dict[str, Any]) -> list[str]:
    """A note for each budgeted account whose budget the write ends, naming its lines dated before that end (w1/469).

    `bea report budget` counts a budget only through the close of its account
    and of every account under it (`budget_end`), since Beancount refuses every
    posting after that. So a close that finishes those accounts, or moves the
    last of their closes earlier, ends every budget line on the account dated
    before then: its own, an ancestor's whose last open account it closes, and
    a descendant's the close_tree plugin closes with it. A line the report
    ignores ends nothing; one dated on or after the end already matched
    nothing (w1/467).
    """
    from beancount.core.data import Close, Custom, Open

    from bea_engine.report import budget_end
    from fava.modules.budgets import parse_budgets

    def ends(entries: list[Any]) -> Callable[[str], datetime.date | None]:
        opens = [entry for entry in entries if isinstance(entry, Open)]
        closes = [entry for entry in entries if isinstance(entry, Close)]
        return lambda account: budget_end(account, opens, closes)

    lines: dict[str, list[Any]] = {}
    year_end, roots = _fiscal_year_end_of(after), ledger_roots(options)
    for entry in after:
        if isinstance(entry, Custom) and entry.type == "budget":
            # Fava registers Beancount's Custom as its own abstract Custom at runtime only.
            budgets, _ = parse_budgets([cast(Any, entry)], year_end, roots)
            for account in budgets:
                lines.setdefault(account, []).append(entry)
    then, now = ends(before), ends(after)
    opened = [entry.account for entry in after if isinstance(entry, Open)]
    notes = []
    for account in sorted(lines):
        end = now(account)
        if end is None or ((was := then(account)) is not None and was <= end):
            continue
        dated = [entry for entry in lines[account] if entry.date < end]
        if not dated:
            continue
        where = ", ".join(entry_places._location(entry, staged) for entry in dated[:3])
        if len(dated) > 3:
            where += f" and {len(dated) - 3} more"
        one = len(dated) == 1
        subject = f"The budget on {account} at {where} ends" if one else f"The budgets on {account} at {where} end"
        own = set(_accounts_under(account, opened)) == {account}
        when = f"at its close on {end}" if own else f"on {end}, when the last account opened at or under it closes"
        it = "it" if one else "them"
        notes.append(
            f"{subject} {when}: bea report budget counts {it} through that day and shows no row for {it} after, "
            "since Beancount refuses every posting to a closed account."
        )
    return notes


def _close(
    file: Path, request: dict[str, Any], *, into: Path | None, allow_errors: bool, strict_read: bool
) -> dict[str, Any]:
    from beancount.core.data import Close

    from bea_engine import managed_load
    from bea_engine.ledger.models import CloseDirective
    from bea_engine.ledger.reader import entry_generated

    roots = root_names_of(file) if into is None else None
    directive = CloseDirective(date=_date(request), account=parse_account(_text(request, "account"), roots))
    snapshot = write.LedgerSnapshot.capture(file)
    # Before the balance is judged, forced or not: a repeat writes nothing,
    # and an account closes once (w1/430).
    repeat = _recorded(file, directive, into=into, snapshot=snapshot)
    if repeat is not None:
        return repeat
    entries, _errors, _options = managed_load.load_file(file, snapshot=snapshot, check_types=True)
    force = bool(request.get("force"))

    # A close over a balance strands it: later postings to the account are
    # refused and reports keep counting it (w2/092). What a failing
    # check_drained assertion refuses is left to validation, with its own hint
    # (w5/888), judged on the ledger as it would stand (w5/1063). The accounts
    # the close_tree plugin closes with this one are closed by the same write,
    # so they are judged the same way (w5/910), each at the date the ledger as
    # it would stand closes it: a descendant whose generated close this write
    # moves earlier is closed by it too (w5/1062). One refusal names every
    # funded account the write closes, so one attempt shows all the money to
    # move and what --force would close with it (w1/312). A posting after the
    # close date is the date's fault, not the balance's: a move-out dated on
    # or before the close would book the transfer twice, and --force reaches
    # the posting, so validation refuses it with the date the close needs
    # (w5/772, w1/338).
    def judge(candidate: list[Any], _staged: dict[Path, Path]) -> None:
        moved = sorted(
            (close.account, close.date)
            for close in _moved_closes(entries, candidate)
            if close.account != directive.account
        )
        closing = [(directive.account, directive.date), *moved]
        if _referenced_after_close(candidate, dict(closing)):
            return
        funded: list[_FUNDED] = []
        for account, date in closing:
            held, stranded = _remaining_balance(candidate, account, date)
            if held or stranded:
                funded.append((account, date, held, stranded))
        if funded:
            raise _funded_close_refusal(funded, directive.account)

    # An account closes once. When the ledger already declares this one's
    # close, the write fails as a duplicate close, whose hint names that close
    # to edit; a balance, its own or a descendant's, would send the user to a
    # move-out the close refuses or to a --force that only reaches the
    # duplicate (w1/293). A close the close_tree plugin generated is not one
    # the ledger declares: the explicit close replaces it.
    declared = any(
        isinstance(entry, Close) and entry.account == directive.account and not entry_generated(entry, "close")
        for entry in entries
    )
    # Forced or not, the close is written, and a budget it ends is named (w1/469).
    ended: list[str] = []

    def inspect(candidate: list[Any], staged: dict[Path, Path], options: dict[str, Any]) -> None:
        if not force and not declared:
            judge(candidate, staged)
        ended[:] = _ended_budgets(entries, candidate, staged, options)

    text = writer.retry_safe_text(directive)
    validated = commit.validate_append(
        file, [text], allow_errors=allow_errors, into=into, snapshot=snapshot, inspect=inspect
    )
    # Write against the ledger this decision read (w5/115), without loading it again.
    answered = _appended(file, directive, allow_errors=allow_errors, into=into, snapshot=snapshot, validated=validated)
    answered["warnings"] = [*answered["warnings"], *ended]
    return answered | _FRESH


# --------------------------------------------------------------------------- #
# balance, with or without an explicit pad
# --------------------------------------------------------------------------- #


def _refuse_self_pad(account: str, source: str) -> None:
    """Refuse a pad whose source is the padded account: no balance can complete it (w5/799)."""
    if source == account:
        raise protocol.UsageError(
            f"The pad source must be another account: {account} cannot pad itself. Nothing was written."
        )


def _conflict_refusal(
    conflict: Any, account: str, date: Any, number: Any, currency: str, tolerance: Any, *, force: bool
) -> protocol.ConflictError | None:
    """The refusal of a second, different assertion for the day, or None when `--force` can land it.

    Beancount accepts the same number again at another precision or tolerance,
    so `--force` records that. A different number fails its duplicate-balance
    validation whatever the tolerance, so it is refused forced or not, pointing
    at the line to correct (w1/366).
    """
    if conflict is None:
        return None
    same_number = conflict.amount.number == number
    if force and same_number:
        return None
    where = f"{conflict.meta.get('filename')}:{conflict.meta.get('lineno')}"
    remedy = (
        "Pass --force to record another assertion."
        if same_number
        else "Beancount allows one balance per account, currency and day, so correct or delete the "
        f"assertion at {where} instead."
    )
    return protocol.ConflictError(
        f"{account} already has a {date.isoformat()} balance of "
        f"{_balance_amount(conflict.amount.number, currency, conflict.tolerance)} "
        f"(at {where}); refusing {_balance_amount(number, currency, tolerance)}. {remedy}"
    )


def _balance(
    file: Path, request: dict[str, Any], *, into: Path | None, allow_errors: bool, strict_read: bool
) -> dict[str, Any]:
    from beancount.core.amount import Amount as BcAmount
    from beancount.core.data import Balance

    from bea_engine import managed_load
    from bea_engine.ledger.models import Amount, BalanceDirective, PadDirective
    from bea_engine.ledger.reader import authored_entries
    from bea_engine.query import format_error, format_errors

    date = _date(request)
    number, currency, tolerance = _parse_balance_amount(
        _text(request, "amount"), operating=_LedgerCurrencies(file).operating
    )
    account = parse_account(_text(request, "account"))
    directive = BalanceDirective(
        date=date, account=account, amount=Amount(number=number, currency=currency), tolerance=tolerance
    )
    pad_from = request.get("pad_from")
    if pad_from is not None:
        _refuse_self_pad(account, parse_account(str(pad_from)))
    snapshot = write.LedgerSnapshot.capture(file)
    target = write.destination(file, into)
    snapshot.require_target(target, into=into)
    before, errors, before_options = managed_load.load_file(file, snapshot=snapshot, check_types=True)
    ledger_errors = format_errors(errors, file)

    def _duplicate_answer(
        warnings: list[str], source: dict[str, Any], target_now: Path | None = None
    ) -> dict[str, Any]:
        # One shape for both duplicate exits: the early match and the one the
        # unused-pad retry finds. A second hand-built copy once lost
        # `directive` from exactly one branch's answer (w5/323). The retry
        # re-resolves its target like the other late answers do, instead of
        # reusing the pre-write one.
        return {
            "written": 0,
            "directive": directive.model_dump(mode="json"),
            "pad": None,
            "warnings": warnings,
            "duplicate": True,
            "source": source,
            "target": str(target if target_now is None else target_now),
            **({"ledger_errors": ledger_errors} if pad_from is None else {}),
        }

    def _recorded_warning(held: Decimal, source: dict[str, Any]) -> str:
        return (
            f"{_already_matches(held, number, currency, tolerance)}; "
            f"omitted the pad from --pad-from (assertion already recorded at "
            f"{source['filename']}:{source['lineno']})."
        )

    def _wrote_assertion_alone(*warnings: str) -> dict[str, Any]:
        result = _appended(file, directive, allow_errors=allow_errors, into=into, snapshot=snapshot) | {"pad": None}
        alone_warnings = list(result.get("warnings") or [])
        alone_warnings.extend(warnings)
        result["warnings"] = alone_warnings
        return result

    def _refuse_unless_refused(refusal: protocol.UsageError | None, *entries: Any) -> None:
        # A write some other fault refuses keeps that refusal, so the --force
        # this one offers always writes (w1/713).
        if refusal is None:
            return
        texts = [writer.format_entry(entry) for entry in entries]
        try:
            commit.validate_append(file, texts, allow_errors=allow_errors, into=into, snapshot=snapshot)
        except protocol.EngineError:
            return
        raise refusal

    if (
        pad_from is None
        and ledger_errors
        and strict_read
        and not all(
            "Unused Pad" in getattr(error, "message", "")
            or (refusals.is_unused_open(error) and error.entry.account == account)
            for error in errors
        )
    ):
        # The balance can complete a staged pad or be this account's first
        # use under nounused. Other errors still gate strict callers; final
        # validation must clear the transient error (w5/664).
        raise refusals.preexisting_refusal(errors, ledger_errors, ledger=snapshot, target=target)
    # A pad can make validation succeed even when the assertion is a
    # duplicate or conflicts. Decide before either write path (w5/659).
    # Judged by what the files declare, not the plugin's view of them (w5/993).
    authored = authored_entries(snapshot, Balance)
    match = _balance_match(authored, date, account, number, currency, tolerance)
    if match is not None:
        snapshot.verify()
        source = {"filename": match.meta.get("filename"), "lineno": match.meta.get("lineno")}
        warnings = list(ledger_errors)
        if pad_from is not None:
            held = held_units.book_units(before, account, currency, date)
            if abs(number - held) <= _balance_tolerance(match, before_options):
                warnings.append(_recorded_warning(held, source))
        return _duplicate_answer(warnings, source)
    conflict = _balance_conflict(authored, date, account, number, currency, tolerance)
    refusal = _conflict_refusal(conflict, account, date, number, currency, tolerance, force=bool(request.get("force")))
    if refusal is not None:
        raise refusal
    if pad_from is None:
        # A pad already in the books fills this assertion: one `add pad`
        # staged, or one an earlier assertion used. Beside lots at cost it
        # meets the refusal --pad-from does, and no flag gets past it (w1/590).
        cover = _covering_pad(before, account, date, currency)
        flipped: str | None = None
        asserted = Balance({}, date, account, BcAmount(number, currency), tolerance, None)
        if cover is not None:
            held = held_units.book_units(before, account, currency, date)
            staged_pad = _reported_unused(cover, errors)
            at_cost = _pad_at_cost_refusal(
                before,
                asserted,
                held,
                cover.source_account,
                cover.date,
                before_options,
                WriteTo(file, into, snapshot, allow_errors, errors),
                cover=cover,
                staged=staged_pad,
                force=bool(request.get("force")),
            )
            if at_cost is not None:
                raise at_cost
        if not request.get("force"):
            if cover is not None and pads_fill_assertions(before_options):
                # Before the used pad's refusal, which leads to --pad-from (w1/766).
                _refuse_unless_refused(
                    _holdings_figure_refusal(
                        before, asserted, held, before_options, file, into, cover=cover, staged=staged_pad
                    ),
                    asserted,
                )
            _refuse_used_pad_fill(before, date, account, number, currency, tolerance, before_options, cover)
        if (
            cover is not None
            and pads_fill_assertions(before_options)
            and abs(number - held) > _balance_tolerance(asserted, before_options)
        ):
            # That pad makes the assertion hold whatever its sign, so the hint
            # a failed one carries was never reached (w1/713), nor was the
            # start-of-day hint (w1/725).
            if not request.get("force"):
                _refuse_unless_refused(
                    _unsigned_figure_refusal(before, asserted, held, before_options, cover=cover, staged=staged_pad)
                    or _closing_day_refusal(before, asserted, held, before_options, cover=cover, staged=staged_pad),
                    asserted,
                )
            flipped = _padded_sign_warning(asserted, held, before_options) or _padded_beside_warning(
                before, asserted, held, before_options, bea_command(file), str(into or "")
            )
        unchecked = _unchecked_assertion_warning(before, before_options, asserted, cover)
        # The snapshot the checks above read: a writer that landed since then
        # is a conflict, not a second assertion appended beside it (w5/115).
        result = _appended(file, directive, allow_errors=allow_errors, into=into, snapshot=snapshot) | {"pad": None}
        for warning in (unchecked, flipped):
            if warning is not None:
                result["warnings"] = [*(result.get("warnings") or []), warning]
        return result

    from beancount.core.data import Pad

    padded = _date(request, "pad_date")
    # Read first, as the plain path does: the answer names what the pad
    # inserts, and a sign a statement prints is caught before it is padded (w5/611).
    held = held_units.book_units(before, account, currency, date)
    source_account = parse_account(str(pad_from))
    entries = [
        Pad({}, padded, account, source_account),
        Balance({}, date, account, BcAmount(number, currency), tolerance, None),
    ]
    # Before the refusals --force passes: no flag makes Beancount pad beside a lot (w1/557).
    at_cost = _pad_at_cost_refusal(
        before,
        entries[1],
        held,
        source_account,
        padded,
        before_options,
        WriteTo(file, into, snapshot, allow_errors, errors),
        force=bool(request.get("force")),
    )
    if at_cost is not None:
        raise at_cost
    sign = held_units.negated_credit_hint(account, number, held, currency, before_options)
    if sign is not None and not request.get("force"):
        amount = _balance_amount(number, currency, tolerance)
        if pads_fill_assertions(before_options):
            sign += (
                f" Padding to {amount} would insert {_plain(number - held)} {currency}. "
                "Pass --force to pad to it anyway."
            )
        elif not raw_checks_unpadded(before_options):
            sign += f" Pass --force to assert {amount} anyway."
        raise protocol.UsageError(f"{sign} Nothing was written.")
    unsigned: protocol.UsageError | None = None
    if not request.get("force"):
        same_day = _closing_day_refusal(before, entries[1], held, before_options)
        if same_day is not None:
            raise same_day
        unsigned = _unsigned_figure_refusal(before, entries[1], held, before_options) or _holdings_figure_refusal(
            before, entries[1], held, before_options, file, into
        )
    _refuse_unpadded_check(entries[1], held, before_options)
    unpadded = raw_skips(before_options, "beancount.ops.pad")
    alone = _raw_pad_unneeded(before, before_options, entries[0], entries[1], held) if unpadded else None
    _refuse_unless_refused(unsigned, *(entries if alone is None else entries[1:]))
    if alone is not None:
        return _wrote_assertion_alone(*alone)
    try:
        warnings = commit.append(
            file,
            [writer.format_entry(e) for e in entries],
            allow_errors=allow_errors,
            into=into,
            pad_from=True,
            pad_date_explicit=bool(request.get("pad_date_explicit")),
            snapshot=snapshot,
        )
    except protocol.LedgerError as exc:
        # Decide against one snapshot and write against the same one, as the
        # plain path does, so concurrent retries cannot each append (w5/115).
        snapshot = write.LedgerSnapshot.capture(file)
        snapshot.require_target(write.destination(file, into), into=into)
        loaded, before_errors, options = managed_load.load_file(file, snapshot=snapshot, check_types=True)
        # The plain path refuses a second, different assertion for the day
        # before writing. Here the write failed on it instead, with advice to
        # date the pad after that very day and to rerun this command (w5/487).
        authored = authored_entries(snapshot, Balance)
        conflict = _balance_conflict(authored, date, account, number, currency, tolerance)
        refusal = _conflict_refusal(
            conflict, account, date, number, currency, tolerance, force=bool(request.get("force"))
        )
        if refusal is not None:
            raise refusal from None
        # The only failure worth a retry is a pad Beancount reports unused;
        # anything else stands. Why it went unused decides what happens next.
        # `--allow-errors` takes the same path: the flag tolerates errors
        # already in the books, never an unused pad this write would add.
        if not _unused_pad_only(exc):
            raise
        staged = [
            f"{format_error(error, ledger_file=file)} "
            f"({error.entry.date} pad {error.entry.account} {error.entry.source_account})"
            for error in before_errors
            if "Unused Pad" in getattr(error, "message", "") and isinstance(error.entry, Pad)
        ]
        if staged:
            # A pad already waiting for its balance is the failure, not this
            # write; retrying without the new pad only blamed the assertion.
            raise protocol.LedgerError(
                "The ledger has a staged pad still waiting for its balance assertion; nothing was written. "
                "Complete that pair (add its balance without --pad-from) or remove the pad, then retry.",
                details=staged,
            ) from exc
        match = _balance_match(authored, date, account, number, currency, tolerance)
        if match is not None:
            source = {"filename": match.meta.get("filename"), "lineno": match.meta.get("lineno")}
            held = held_units.book_units(loaded, account, currency, date)
            return _duplicate_answer([_recorded_warning(held, source)], source, write.destination(file, into))
        book = held_units.book_units(loaded, account, currency, date)
        difference = number - book
        if abs(difference) <= _balance_tolerance(entries[1], options):
            return _wrote_assertion_alone(
                f"{_already_matches(book, number, currency, tolerance)}; omitted the pad from "
                "--pad-from and wrote the assertion alone."
            )
        # The book does not match, so the new pad went unused because an
        # existing pad fills this assertion instead (Beancount pads every
        # currency of the next assertion after the latest pad) — or the new
        # pad is needed and an existing pad would go unused instead.
        cover = _covering_pad(loaded, account, date, currency)
        if cover is None:
            stranded = _unused_existing_pads(exc, loaded)
            if not stranded:
                raise
            raise _stranded_pad_refusal(stranded, loaded, account) from exc
        pad_at = f"{cover.meta.get('filename')}:{cover.meta.get('lineno')}"
        if cover.source_account != source_account:
            used = any(
                isinstance(entry, Balance) and entry.account == account and cover.date < entry.date < date
                for entry in loaded
            )
            if used:
                # The plain path refuses a used pad's silent fill too, so
                # dropping --pad-from is no remedy here (w5/796).
                advice = (
                    f"That pad already has an assertion after it; fix the amount, record the missing "
                    f"transaction, pass --pad-from {cover.source_account} to pad explicitly, or edit that "
                    f"pad first."
                )
            else:
                advice = (
                    f"Add the balance without --pad-from to let that pad insert {_plain(difference)} {currency} "
                    f"from {cover.source_account}, or edit that pad first."
                )
            raise protocol.LedgerError(
                f"The existing pad at {pad_at} ({cover.date} from {cover.source_account}) already fills this "
                f"assertion, so a pad from {source_account} would go unused; nothing was written.",
                details=[advice],
            ) from exc
        if unsigned is not None:
            raise unsigned from None
        inserting = _padding(difference, currency, [*loaded, entries[1]], options)
        flipped = _padded_sign_warning(entries[1], book, options) or _padded_beside_warning(
            loaded, entries[1], book, options, bea_command(file), str(into or "")
        )
        return _wrote_assertion_alone(
            f"The existing pad at {pad_at} ({cover.date} from {cover.source_account}) fills this assertion, "
            f"inserting {inserting} {currency}; omitted the pad from --pad-from and wrote the assertion alone.",
            *([flipped] if flipped else []),
        )
    # The model shape every other branch and `list pad`/`list balance` use:
    # this answer was a raw-namedtuple `directives` array carrying Beancount's
    # internal `diff_amount`, so `data.directive` vanished exactly when the
    # pad was written (w5/323).
    pad = PadDirective(date=padded, account=account, source_account=source_account)
    # What the pad inserts was never said: a sign error padded twice the
    # balance with exit 0, found only by listing the padding entry (w5/611).
    inserted: dict[str, str] | None = {
        "number": _padding(number - held, currency, [*before, entries[1]], before_options),
        "currency": currency,
    }
    if unpadded:
        # Raw mode skips pad processing with the balance checks, so the pad
        # is recorded but inserts nothing and the balance never moves (w5/766).
        # No amount is reported beside that warning (w1/636).
        inserted = None
        warnings = [*warnings, _raw_pad_warning("the pad is recorded but", entries[1], held)]
    # Only an exact negation is refused, and a loan padded to +5000 added to net
    # worth in silence, where the same assertion without --pad-from flags the
    # sign (w5/827). So did a debt whose statement differs from the books (w1/713).
    # A pad that inserts nothing padded nothing: only the sign is said (w1/638).
    flipped = _padded_sign_warning(entries[1], held, before_options, padded=not unpadded, empty_equity=True)
    if flipped is None and not unpadded:
        flipped = _padded_beside_warning(before, entries[1], held, before_options, bea_command(file), str(into or ""))
    if flipped is not None:
        warnings = [*warnings, flipped]
    return {
        "written": 2,
        "directive": directive.model_dump(mode="json"),
        "pad": pad.model_dump(mode="json") | {"amount": inserted},
        "warnings": warnings,
        "duplicate": False,
        "source": None,
        "target": str(write.destination(file, into)),
    }


def _pad_at_cost_refusal(
    entries: list[Any],
    balance: Any,
    held: Decimal,
    source: str,
    padded: datetime.date,
    options: dict[str, Any],
    write_to: WriteTo,
    *,
    cover: Any | None = None,
    staged: bool = False,
    force: bool,
) -> protocol.EngineError | None:
    """Why no pad can fill `balance` beside lots held at cost, whatever the flags; or None (w1/557).

    Units the assertion day's own postings bring are not missing from the
    books: told to record them, a statement's closing 15 ACME became 20 with
    every check green. That balance is refused for its day, as one in cash is
    (w1/728). It is a wrong `--date`, so it exits 2 like that one, where a gap
    in the books exits 1. `--force` holds the day right and gets the advice
    for a gap. `cover` is the pad already in the books that would fill it.
    """
    if not _pads_beside_lots(entries, balance, held, options):
        return None
    if not force:
        same_day = _closing_day_refusal(entries, balance, held, options, cover=cover, staged=staged, at_cost=True)
        if same_day is not None:
            return same_day
    advice = _pad_at_cost_advice(
        entries, balance, held, source, padded, options, write_to, existing=cover, staged=staged
    )
    return protocol.LedgerError(f"{advice[0]} Nothing was written.", details=advice[1:])


def _lots_at_cost(entries: list[Any], account: str, date: datetime.date, currency: str) -> dict[str, list[Any]]:
    """The `currency` lots at cost that `account` and its subaccounts hold when `date` starts, by their account.

    An entry an importer returns is not booked yet: a cost it gives in full is the lot's.
    """
    from beancount.core.data import Transaction
    from beancount.core.inventory import Inventory
    from beancount.core.position import Cost, CostSpec

    prefix = f"{account}:"
    holdings: dict[str, Inventory] = {}
    for entry in entries:
        if not isinstance(entry, Transaction) or entry.date >= date:
            continue
        for posting in entry.postings:
            if (
                (posting.account == account or posting.account.startswith(prefix))
                and posting.units is not None
                and posting.units.currency == currency
            ):
                cost = posting.cost if isinstance(posting.cost, Cost) else None
                if isinstance(posting.cost, CostSpec) and isinstance(number := posting.cost.number_per, Decimal):
                    day = posting.cost.date or entry.date
                    cost = Cost(number, cast(str, posting.cost.currency), day, posting.cost.label)
                holdings.setdefault(posting.account, Inventory()).add_amount(posting.units, cost)
    return {
        holder: costed_lots
        for holder, holding in sorted(holdings.items())
        if (costed_lots := [lot for lot in holding if lot.cost is not None])
    }


def _pads_beside_lots(entries: list[Any], balance: Any, held: Decimal, options: dict[str, Any]) -> bool:
    """Whether a pad that fills `balance` would insert units beside lots at cost, which Beancount refuses."""
    if raw_skips(options, "beancount.ops.pad"):
        return False
    if abs(balance.amount.number - held) <= _balance_tolerance(balance, options):
        return False
    return bool(_lots_at_cost(entries, balance.account, balance.date, balance.amount.currency))


@dataclass(frozen=True)
class WriteTo:
    """The write that printed commands repeat, to try them against the ledger before they are printed (w1/765)."""

    file: Path
    into: Path | None
    snapshot: write.LedgerSnapshot
    allow_errors: bool
    errors: list[Any]  # those the ledger has already

    def refusal(self, texts: list[str], pad: Any | None) -> protocol.LedgerError | None:
        """What the ledger answers to `texts`, or None where it takes them. `pad` is one to be deleted before."""
        try:
            commit.validate_append(
                self.file,
                texts,
                allow_errors=self.allow_errors or pad is not None,
                into=self.into,
                snapshot=self.snapshot,
            )
        except protocol.LedgerError as refused:
            return refused
        return None

    def options(self, pad: Any | None) -> list[str]:
        """The options the commands need to write as this one would, once `pad` is deleted."""
        others = [error for error in self.errors if pad is None or not _reported_unused(pad, [error])]
        tolerated = ["--allow-errors"] if self.allow_errors and others else []
        return [*([] if self.into is None else ["--into", str(self.into)]), *tolerated]


def _pad_at_cost_advice(
    entries: list[Any],
    balance: Any,
    held: Decimal,
    source: str,
    padded: datetime.date,
    options: dict[str, Any],
    write_to: WriteTo,
    *,
    existing: Any | None = None,
    staged: bool = False,
    unread: list[Any] | None = None,
) -> list[str]:
    """Why a pad cannot fill an assertion held in lots at cost, then the commands that fix it (w1/557).

    Beancount's pad plugin refuses to pad a currency that the account, or an
    account under it, holds at cost when the assertion runs: the padding
    would be units with no cost beside lots that have one. bea relayed only
    "Attempt to pad an entry with cost for balance: (…)", listing every lot
    with its cost to 28 digits, and `--force` met the same line. This names
    the lots at the ledger's precision, says why, and gives the transaction
    that records the gap at cost, then the assertion without the pad.

    `existing` is a pad already in the books that would fill a plain
    assertion, named at its line (w1/590). A `staged` one fills nothing
    else, so once the gap is recorded Beancount reports it unused, and bea
    writes nothing while it waits: it is deleted first.

    The transaction names its lots (`_LotGap`) and is tried on the ledger
    before it is printed, with the assertion after it: `-0.123 VFIFX {}` was
    refused as ambiguous on every account with two lots (w1/765). Where the
    ledger refuses whatever could record the gap, as beside a later assertion
    that counts those units, its answer is given and no command.

    `bea import` blocks a statement's balance row with the same lines
    (w1/592). `unread` are its other rows, where they move the units asserted:
    the balance then holds only once they are imported too.
    """
    from bea_engine.scoped import _at_ledger_precision, _is_division_artifact

    account, date = balance.account, balance.date
    number, currency = balance.amount.number, balance.amount.currency
    lots = _lots_at_cost([*entries, *(unread or ())], account, date, currency)

    def shown(value: Decimal, of: str) -> Decimal:
        # A cost booking divided out of a total runs to 28 digits; anything typed stays as typed.
        if _is_division_artifact(value):
            rounded = _at_ledger_precision(value, of, options.get("dcontext"))
            if rounded is not None:
                return cast(Decimal, rounded)
        return value

    def lot_text(lot: Any) -> str:
        cost = lot.cost._replace(number=shown(lot.cost.number, lot.cost.currency))
        return f"{_plain(shown(lot.units.number, currency))} {currency} {lot_specs._lot_spec(cost)}"

    listed = "; ".join(
        ("" if holder == account else f"in {holder}: ") + ", ".join(map(lot_text, held_lots))
        for holder, held_lots in lots.items()
    )
    gap = number - held
    if gap > 0:
        effect = f"add the {_plain(gap)} {currency} missing from the books with no cost beside those lots"
        title = f"{currency} missing from the books"
    else:
        effect = f"take {_plain(-gap)} {currency} out with no cost beside those lots"
        title = f"{currency} missing from the statement"
    bea = bea_command(write_to.file)
    pad, delete = "A pad", []
    if existing is not None:
        pad_at = f"{existing.meta.get('filename')}:{existing.meta.get('lineno')}"
        pad = f"The pad at {pad_at} ({existing.date} from {existing.source_account})"
        if staged:
            delete.append(
                f"First delete the pad at {pad_at}: once the transaction records the {_plain(abs(gap))} "
                f"{currency}, the pad has nothing left to fill, and Beancount reports an unused pad as an error."
            )
    waiting = existing if staged else None
    more = write_to.options(waiting)
    amount = _balance_amount(number, currency, balance.tolerance)
    assertion = ["add", "balance", "--date", date.isoformat(), "-a", account, "--amount", amount, *more]
    if unread:
        then = "Then import the file again."
    elif existing is None:
        then = f"Then assert the balance without --pad-from: {bea} {shlex.join(assertion)}"
    else:
        then = f"Then assert the balance again: {bea} {shlex.join(assertion)}"
    # On the pad's day a lot bought since is not there, nor is a missing one that was.
    before = date - datetime.timedelta(days=1)
    days = [before] if existing is not None or padded > before else [padded, before]
    why = f"{account} holds {currency} in lots at cost ({listed}). {pad} would {effect}, which Beancount refuses."
    refused: protocol.LedgerError | None = None
    assumed = ""
    asserted = [] if unread else [writer.format_entry(balance)]
    for record in _LotGap(entries, balance, gap, source, options, write_to, lots=lots, unread=bool(unread)).records(
        days
    ):
        answer = write_to.refusal([record.text(title), *asserted], waiting)
        if answer is None:
            legs = [word for leg in record.legs for word in ("-p", leg)]
            command = shlex.join(["add", "transaction", "--date", record.date.isoformat(), title, *legs, *more])
            note = [record.note] if record.note else []
            return [why, *delete, *note, f"{record.what}: {bea} {command}", then]
        if refused is None:
            refused, assumed = answer, record.assumed
    units = f"{_plain(abs(gap))} {currency} that {'left' if gap < 0 else 'are missing from the books'}"
    if refused is None:
        # Every lot that could give them comes in with the import itself.
        named = f"to be told the lot to reduce: {bea} {shlex.join(assertion)}"
        return [why, *delete, f"Leave this row out, import the rest, then assert the balance {named}"]
    return [
        why,
        f"The ledger takes no transaction that records the {units}{assumed}: correct what it reports, then try again.",
        *(refused.details or [str(refused)]),
    ]


@dataclass(frozen=True)
class _LotHolder:
    """An account's lots of one commodity, as a transaction added to the books on a day finds them (w1/765)."""

    account: str
    booking: Any
    lots: list[Any]  # oldest first, a short's units made positive
    spare: list[Any]  # of those lots, the units that no entry after the transaction takes
    loose: Decimal  # units with no cost
    mixed: bool  # its lots, of any commodity, are costed in several currencies, so `{}` finds none
    kept: bool  # it is closed by then, or an assertion after the transaction holds only with all its units

    @property
    def total(self) -> Decimal:
        """The units it can give up at cost."""
        return sum((lot.units.number for lot in self.spare), Decimal(0))

    @property
    def picks(self) -> bool:
        """Whether the account's booking picks the lots itself."""
        from beancount.core.data import Booking

        return self.booking in (Booking.FIFO, Booking.LIFO, Booking.HIFO)

    def rank(self, units: Decimal = Decimal(0)) -> tuple[bool, datetime.date]:
        """Sorts the account with the oldest lot that covers `units` first, then the one with the oldest lot."""
        covering = [lot for lot in self.spare if lot.units.number >= units]
        return not covering, (covering or self.spare)[0].cost.date

    def give(self, units: Decimal, *, named: bool) -> list[tuple[Decimal, Any]]:
        """What each posting that takes `units` out takes, and its lot's cost: None for the `{}` that booking fills.

        The booking takes `{}` for the one lot, the whole holding, and where
        it picks lots itself, unless they are costed in several currencies.
        Otherwise a lot is `named`: the oldest that covers the units, or the
        oldest in turn until they are covered (`_lots_to_sell`).
        """
        from beancount.core.data import Booking

        empty = not (named or self.mixed)
        whole = len(self.lots) == 1 or self.spare == self.lots
        sized = self.booking is Booking.STRICT_WITH_SIZE and any(lot.units.number == units for lot in self.spare)
        if empty and (self.picks or (sized and whole)):
            return [(units, None)]
        costs = {lot_specs._lot_spec(lot.cost): lot.cost for lot in self.lots}
        if not self.picks:
            legs = sale_forms._lots_to_sell(self.spare, units, self.booking)[0]
            if legs[0][1] != "{}":
                return [(taken, costs[spec]) for taken, spec in legs]
            if empty and whole:
                return [(units, None)]
        return [(lot.units, lot.cost) for lot in lot_specs._lots_taken(self.account, self.spare, units, self.booking)]


# What a transaction takes from one lot: how many units, and the lot's cost, None for the `{}` that booking fills.
_Taken = tuple[_LotHolder, Decimal, Any]


@dataclass(frozen=True)
class _GapRecord:
    """A transaction that records the units between a statement and lots at cost, and what a person is told of it."""

    date: datetime.date
    legs: tuple[str, ...]
    what: str
    tried: tuple[str, ...]  # `legs`, with a cost and a date where they leave a placeholder
    assumed: str = ""  # that cost, in words
    note: str = ""  # what else to know before it is added

    def text(self, title: str) -> str:
        return "\n  ".join([f'{self.date} * "{title}"', *self.tried]) + "\n"


class _LotGap:
    """The units between a statement and the lots at cost an account holds, and how a transaction records them (w1/765).

    Units that left reduce the account's lots, and units missing where the
    account is short cover it. What no lot takes is written with a
    placeholder for its cost and date, which only the statement gives. The
    source takes what the units cost, unless it is an asset account that
    holds the commodity: a pad moves units between its two accounts, so the
    lots themselves are transferred.
    """

    def __init__(
        self,
        entries: list[Any],
        balance: Any,
        gap: Decimal,
        source: str,
        options: dict[str, Any],
        write_to: WriteTo,
        *,
        lots: dict[str, list[Any]],
        unread: bool,
    ) -> None:
        self._entries, self._options, self._unread = entries, options, unread
        self._account, self._date, self._currency = balance.account, balance.date, balance.amount.currency
        self._gap, self._units, self._source = gap, abs(gap), source
        self._target, self._start = _append_start(write_to.file, write_to.into)
        self._lots = lots
        # `lots` counts the rest of an import, which is not there to take.
        self._known = _lots_at_cost(entries, balance.account, balance.date, balance.amount.currency) if unread else lots
        self._moves = self._source_holds_units()

    def records(self, days: list[datetime.date]) -> Iterator[_GapRecord]:
        """The transactions to try on `days`, the best first.

        Where an account that holds the lots is closed by then, its last day
        is tried too. The lots taken are those that no later sale and no later
        assertion needs; where every lot is needed, the last one shows by whom.
        Lots that the rest of an import brings would make `{}` ambiguous, so
        the lots are named beside it.
        """
        from beancount.core.data import Close

        closed = {entry.date for entry in self._entries if isinstance(entry, Close) and entry.account in self._lots}
        tries = [*dict.fromkeys([*days, *sorted((day for day in closed if day < days[-1]), reverse=True)])]
        seen: list[_GapRecord] = []
        for day, named, free in [
            *((day, named, True) for day in tries for named in (self._unread, True)),
            (days[-1], self._unread, False),
        ]:
            moved = self._moved(day, free=free) if self._moves else None
            for record in (moved, self._booked(day, named=named, free=free)):
                if record is not None and record not in seen:
                    seen.append(record)
                    yield record

    def _source_holds_units(self) -> bool:
        from beancount.core.data import Open, Transaction

        source = self._source
        if source.split(":", 1)[0] != ledger_roots(self._options)[0] or source.startswith(f"{self._account}:"):
            return False
        opened = next((entry for entry in self._entries if isinstance(entry, Open) and entry.account == source), None)
        if opened is not None and opened.currencies:
            return self._currency in opened.currencies
        return any(
            posting.account == source and posting.units is not None and posting.units.currency == self._currency
            for entry in self._entries
            if isinstance(entry, Transaction)
            for posting in entry.postings
        )

    def _holders(self, day: datetime.date, owned: Callable[[str], bool], sign: int, *, free: bool) -> list[_LotHolder]:
        """The `owned` accounts and their long (`sign` 1) or short lots, as a transaction added on `day` finds them.

        Unless only `free` lots are taken, those that come in further down that same day count too.
        """
        from beancount.core.data import Balance, Booking, Close, Open, Transaction
        from beancount.core.inventory import Inventory
        from beancount.core.position import Cost

        ahead = _books_ahead(day, self._target, self._start) if free else bool
        opened: dict[str, Any] = {}
        ended: dict[str, datetime.date] = {}
        held: dict[str, Inventory] = {}
        later: list[tuple[str, Any, Decimal]] = []
        counted: list[str] = []
        for entry in self._entries:
            if isinstance(entry, Open) and owned(entry.account):
                opened[entry.account] = entry
            elif isinstance(entry, Close) and owned(entry.account):
                ended[entry.account] = entry.date
            elif isinstance(entry, Balance):
                if entry.date > day and entry.amount.currency == self._currency and entry.diff_amount is None:
                    counted.append(f"{entry.account}:")
            elif isinstance(entry, Transaction):
                there = entry.date < day or (entry.date == day and ahead(entry))
                for posting in entry.postings:
                    if posting.units is None or posting.units.number is None or not owned(posting.account):
                        continue
                    cost = posting.cost if isinstance(posting.cost, Cost) else None
                    if there:
                        held.setdefault(posting.account, Inventory()).add_amount(posting.units, cost)
                    elif cost is not None and posting.units.currency == self._currency:
                        later.append((posting.account, cost, sign * posting.units.number))
        holders = []
        for account, holding in sorted(held.items()):
            costed = [lot for lot in holding if lot.cost is not None]
            lots = [
                lot._replace(units=lot.units._replace(number=sign * lot.units.number))
                for lot in sorted(costed, key=lambda lot: cast(datetime.date, lot.cost.date))
                if lot.units.currency == self._currency and sign * lot.units.number > 0
            ]
            left = {lot.cost: lot.units.number for lot in lots}
            least = dict(left)
            for name, cost, number in later:
                if name == account and cost in left:
                    left[cost] += number
                    least[cost] = min(least[cost], left[cost])
            opening = opened.get(account)
            booking = (opening and opening.booking) or self._options.get("booking_method")
            # The spec of a lot with no label matches those that have one, so STRICT finds it ambiguous while one stays.
            stays = {
                lot.cost._replace(label=None)
                for lot in lots
                if lot.cost.label
                and least[lot.cost] < lot.units.number
                and booking in (Booking.STRICT, Booking.STRICT_WITH_SIZE)
            }
            holders.append(
                _LotHolder(
                    account=account,
                    booking=booking,
                    lots=lots,
                    spare=[
                        lot._replace(units=lot.units._replace(number=least[lot.cost]))
                        for lot in lots
                        if least[lot.cost] > 0 and lot.cost not in stays
                    ],
                    loose=sum(
                        (
                            lot.units.number
                            for lot in holding
                            if lot.cost is None and lot.units.currency == self._currency
                        ),
                        Decimal(0),
                    ),
                    mixed=len({lot.cost.currency for lot in costed}) > 1,
                    kept=ended.get(account, day) < day or any(f"{account}:".startswith(name) for name in counted),
                )
            )
        return holders

    def _taken(self, holders: list[_LotHolder], *, named: bool, free: bool) -> tuple[list[_Taken], Decimal]:
        """The lots that `holders` give the units from, as `_LotHolder.give` has them, and how many units they lack."""
        from beancount.core.data import Booking

        if not free:
            holders = [replace(holder, spare=holder.lots, kept=False) for holder in holders]
        # Beancount does not implement AVERAGE: it reduces no lot under it.
        giving = [
            holder
            for holder in holders
            if holder.spare and not holder.kept and not (free and holder.booking is Booking.AVERAGE)
        ]
        # `{}` finds no lot in a transaction that gives up units with no cost as well.
        named = named or sum(holder.total for holder in giving) < self._units
        left, taken = self._units, []
        whole = [holder for holder in giving if holder.total >= left]
        for holder in [min(whole, key=lambda one: one.rank(left))] if whole else sorted(giving, key=_LotHolder.rank):
            share = min(left, holder.total)
            if share:
                taken += [(holder, units, cost) for units, cost in holder.give(share, named=named)]
                left -= share
        return taken, left

    def _booked(self, day: datetime.date, *, named: bool, free: bool) -> _GapRecord | None:
        """The transaction that books what the units cost against the source; None where `day` finds other lots."""
        out = self._gap < 0
        sign = 1 if out else -1
        holders = self._holders(day, self._owned, sign, free=free)
        # A short lot is named: `{}` on units that come in reads as a purchase without its cost.
        taken, left = self._taken(holders, named=named or not out, free=free)
        held = [sign * lot.units.number for lots in self._known.values() for lot in lots]
        if free and self._units - left < min(self._units, sum(number for number in held if number > 0)):
            return None
        legs = [self._leg(holder.account, -sign * units, cost) for holder, units, cost in taken]
        loose = Decimal(0)
        for holder in holders if out else ():
            if left and holder.loose > 0 and not (free and holder.kept):
                units = min(left, holder.loose)
                legs.append(f"{holder.account} {_plain(-units)} {self._currency}")
                left, loose = left - units, loose + units
        if left and out and self._unread:
            return None
        tried, assumed = list(legs), ""
        if left:
            receiver, last = self._receiver()
            # A short is dated the day it is sold: any other date asks for a lot held.
            cost = f"PRICE {last.currency}" if out else f"COST {last.currency}, YYYY-MM-DD"
            legs.append(f"{receiver} {_plain(-sign * left)} {self._currency} {{{cost}}}")
            # Free units leave the source nothing to take, and an account that is not open goes unseen.
            example = last._replace(number=last.number or Decimal(1), date=day, label=None)
            tried.append(self._leg(receiver, -sign * left, example))
            assumed = f" at, for example, {_plain(example.number)} {example.currency}"
        # bea refuses a posting with no amount where the others leave it nothing to take.
        costless = bool(taken) and not (left or loose) and all(cost and not cost.number for _, _, cost in taken)
        other = f"{self._source} 0 {taken[0][2].currency}" if costless else self._source
        return _GapRecord(
            date=day,
            legs=(*legs, other),
            tried=(*tried, other),
            what=self._what(day, taken, holders, loose, left),
            assumed=assumed,
            note=self._sold_for_cash() if out and taken else "",
        )

    def _moved(self, day: datetime.date, *, free: bool) -> _GapRecord | None:
        """The transfer of the lots between the account and an asset source that holds them too, or None."""
        out = self._gap < 0
        holders = self._holders(day, self._owned if out else lambda name: name == self._source, 1, free=free)
        taken, left = self._taken(holders, named=True, free=free)
        if left:
            return None
        into = self._source if out else self._receiver()[0]
        legs = tuple(
            self._leg(name, units, cost)
            for holder, number, cost in taken
            for name, units in ((holder.account, -number), (into, number))
        )
        moved = f"that left as a transfer to {into}"
        if not out:
            moved = f"missing from the books as a transfer from {self._source}"
        what = f"Record the {_plain(self._units)} {self._currency} {moved} of {self._lots_named(taken, holders)}"
        return _GapRecord(day, legs, what, legs)

    def _owned(self, name: str) -> bool:
        return f"{name}:".startswith(f"{self._account}:")

    def _leg(self, account: str, units: Decimal, cost: Any) -> str:
        return f"{account} {_plain(units)} {self._currency} {'{}' if cost is None else lot_specs._lot_spec(cost)}"

    def _receiver(self) -> tuple[str, Any]:
        """The account to add units to, the one with the newest lot, and that lot's cost."""
        return max(
            ((name, lot.cost) for name, lots in self._lots.items() for lot in lots), key=lambda found: found[1].date
        )

    def _what(
        self, day: datetime.date, taken: list[_Taken], holders: list[_LotHolder], loose: Decimal, left: Decimal
    ) -> str:
        """What the transaction does, and how its lots were chosen."""
        units = f"{_plain(self._units)} {self._currency}"
        if self._gap > 0:
            # bea refuses a lot dated after its transaction.
            filling = f"filling in their cost and acquisition date{self._by(day)}"
            if taken:
                lots = self._lots_named(taken, holders, "short ")
                rest = f" and adds the other {_plain(left)}, {filling}" if left else ""
                return f"Record the {units} missing from the books as a transaction that buys back {lots}{rest}"
            account = " (name another account if the statement does)" if len(self._lots) > 1 else ""
            return f"Record the missing {self._currency} as a transaction, {filling}{account}"
        does = [f"reduces {self._lots_named(taken, holders)}"] if taken else []
        if loose:
            does.append(f"takes {_plain(loose)} held with no cost")
        if left:
            does.append(f"sells {_plain(left)} short, filling in their price")
        return f"Record the {units} that left as a transaction that {' and '.join(does)}"

    def _by(self, day: datetime.date) -> str:
        return "" if day == self._date - datetime.timedelta(days=1) else f", which is {day} or earlier"

    def _lots_named(self, taken: list[_Taken], holders: list[_LotHolder], kind: str = "") -> str:
        """`a lot` of a `kind`, and why that one where the statement may name another."""
        several = len(taken) > 1
        holding = [holder for holder in holders if holder.lots]
        lots = [lot for holder in holding for lot in holder.lots]
        first, units, cost = taken[0]
        picked = first.picks and cost is None
        whole = cost is None and units == sum(lot.units.number for lot in first.lots)
        # One `{}` reduces as many lots as the units take, except where the booking takes the lot of that size.
        spans = (picked or whole) and len(lot_specs._lots_taken("", first.lots, units, first.booking)) > 1
        what = f"the {kind}lots" if several or spans else f"a {kind}lot"
        if len(lots) == 1 or sum(lot.units.number for lot in lots) <= self._units or (picked and len(holding) == 1):
            return what
        order = lot_specs._first_taken(first.booking)
        needed = any(holder.kept or holder.spare != holder.lots for holder in holding)
        if picked:
            how = ""
        elif several and any(lot.units.number >= self._units for lot in first.spare) and not first.picks:
            how = f", {order} first, since the one that covers them has no label to tell it from one like it"
        elif several:
            spare = " that no later entry counts on" if needed else ""
            how = f", {order} first" + (
                spare and f", of those{spare}" if first.picks else f", since no one lot{spare} covers them"
            )
        elif spans:
            how = f", all that {first.account} holds"
        else:
            sized = cost is None and not whole and len(first.lots) > 1
            how = ", the one of that size" if sized else f", the {order} that covers them"
            how += " and that no later entry counts on" if needed else ""
        other = "others" if several else "another"
        if len(holding) > 1:
            other = "another account" if picked else "another lot or account"
        return f"{what}{how} (name {other} if the statement does)"

    def _sold_for_cash(self) -> str:
        """What to know of units whose cost goes to an account that holds money."""
        if self._source.split(":", 1)[0] not in ledger_roots(self._options)[:2]:
            return ""
        return (
            f"The transaction books what the units cost into {self._source}, as a sale at cost would. For a fee, name "
            "an expense account instead; for a sale, add its price, its proceeds and an income account."
        )


def _recorded_beside_lots(gap: Decimal, currency: str, date: datetime.date, bea: str = "bea") -> str:
    """What a figure that is right all the same takes beside lots at cost, where no `--force` can pad (w1/728)."""
    units = f"{_plain(abs(gap))} {currency} {'missing' if gap > 0 else 'that left'}"
    return f"record the {units} before {date} with {bea} add transaction: Beancount refuses a pad beside lots at cost"


def _reported_unused(pad: Any, errors: list[Any]) -> bool:
    """Whether the load reports this pad unused: staged, with no assertion but the next one to fill (w1/590)."""
    from beancount.core.data import Pad

    where = (pad.meta.get("filename"), pad.meta.get("lineno"))
    return any(
        "Unused Pad" in getattr(error, "message", "")
        and isinstance(getattr(error, "entry", None), Pad)
        and (error.entry.meta.get("filename"), error.entry.meta.get("lineno")) == where
        for error in errors
    )


def _without_pads_of(entries: list[Any], account: str, date: datetime.date) -> list[Any]:
    """`entries` without what the account's own pads dated `date` insert.

    Such a pad fills the assertion after the one made on `date`, so what it
    inserts follows from that one and is no posting that explains it (w1/725).
    """
    from beancount.core.data import Pad

    from bea_engine.query import is_padding, padding_locations

    pads = padding_locations(
        entry for entry in entries if isinstance(entry, Pad) and entry.date == date and entry.account == account
    )
    return [entry for entry in entries if not is_padding(entry, pads)] if pads else entries


def _day_postings(entries: list[Any], account: str, date: datetime.date, currency: str) -> list[str]:
    """Each `currency` posting `date` puts on `account` or a subaccount: `main.bean:8 Landlord: -1200.00 USD`."""
    from beancount.core.data import Transaction

    prefix = f"{account}:"
    return [
        f"{entry.meta.get('filename')}:{entry.meta.get('lineno')} "
        f"{entry.payee or entry.narration or 'transaction'}: {_plain(posting.units.number)} {currency}"
        + ("" if posting.account == account else f" in {posting.account}")
        for entry in entries
        if isinstance(entry, Transaction) and entry.date == date
        for posting in entry.postings
        if (posting.account == account or posting.account.startswith(prefix))
        and posting.units is not None
        and posting.units.currency == currency
        and posting.units.number
    ]


#: Why a pad goes once the balance it filled is asserted with its sign.
PAD_LEFT_UNUSED = (
    "the books already hold that balance, so the pad has nothing left to fill, and Beancount reports an unused pad "
    "as an error"
)


@dataclass(frozen=True)
class MetAssertion:
    """The assertion the books already meet, for a statement's figure that only a pad would make hold.

    `why` says what is wrong with the figure as asserted: its sign (w1/713), or
    its day (w1/339). `postings` are those of the assertion's day, when they
    reach the figure. `beside` is set when the figure is what the account's
    holdings are worth instead (w1/766): `balance` is then the first of the
    assertions that count them.
    """

    why: str
    balance: Any
    postings: list[str]
    beside: held_units.HoldingsBeside | None = None

    @property
    def amount(self) -> str:
        return _balance_amount(self.balance.amount.number, self.balance.amount.currency, self.balance.tolerance)

    @property
    def date(self) -> datetime.date:
        return cast(datetime.date, self.balance.date)


def closing_figure(entries: list[Any], balance: Any, held: Decimal, options: dict[str, Any]) -> MetAssertion | None:
    """`balance` a day later, when its figure is what the account holds at the end of its day; or None (w1/339).

    A statement's closing balance is the balance at the end of its last day,
    and Beancount checks an assertion at the start of its day, where the
    account holds `held`. Dated on that day with a pad, the pad absorbed
    exactly the day's transactions and counted them twice with exit 0, where
    the plain assertion fails with the start-of-day hint. Only the day's
    postings explaining the whole gap counts: a gap they leave open is still
    the adjustment a pad is for. `why` leaves its sentence open, for the
    caller to say what the pad would insert.

    `add balance` and `misstated_balances` refuse by it (w1/725). `entries` and `held`
    leave out what the pad in question inserts.
    """
    account, date = balance.account, balance.date
    number, currency = balance.amount.number, balance.amount.currency
    if date == datetime.date.max:
        return None
    allowed = _balance_tolerance(balance, options)
    following = date + datetime.timedelta(days=1)
    entries = _without_pads_of(entries, account, date)
    closing = held_units.book_units(entries, account, currency, following)
    if abs(number - closing) > allowed or abs(number - held) <= allowed:
        return None
    why = (
        f"{account} holds {_plain(held)} {currency} at the start of {date.isoformat()} and {_plain(closing)} "
        f"{currency} at its end: that day's own postings reach {_balance_amount(number, currency, balance.tolerance)}. "
        "Balance assertions run at the start of the day, before that day's transactions"
    )
    return MetAssertion(why, balance._replace(date=following), _day_postings(entries, account, date, currency))


def _closing_day_refusal(
    entries: list[Any],
    balance: Any,
    held: Decimal,
    options: dict[str, Any],
    *,
    cover: Any | None = None,
    staged: bool = False,
    at_cost: bool = False,
) -> protocol.UsageError | None:
    """Why a pad must not fill, unforced, a balance the assertion day's own postings reach; or None (w1/339).

    `cover` is a pad already in the books, which fills a plain assertion the
    same way (w1/725). On the following day the balance leaves a `staged` one
    nothing to fill, so that pad is deleted first. Where raw mode lets no pad
    fill it, nothing is said to be inserted (w1/643). `at_cost` is a gap beside
    lots at cost, which no `--force` pads (w1/728).
    """
    figure = closing_figure(entries, balance, held, options)
    if figure is None:
        return None
    gap, currency = balance.amount.number - held, balance.amount.currency
    twice = f"insert {_plain(gap)} {currency} and count them twice"
    following, details = figure.date.isoformat(), list(figure.postings)
    counted, otherwise = "", ""
    if cover is not None:
        pad_at = f"{cover.meta.get('filename')}:{cover.meta.get('lineno')}"
        counted = f", so the pad at {pad_at} ({cover.date} from {cover.source_account}) would {twice}"
        otherwise = " Pass --force to assert it on this date anyway."
        if staged:
            details.append(f"Before asserting it on {following}, delete the pad at {pad_at}: {PAD_LEFT_UNUSED}.")
    elif pads_fill_assertions(options):
        counted = f", so padding to {figure.amount} would {twice}"
        otherwise = " Pass --force to pad anyway."
    elif not raw_checks_unpadded(options):
        otherwise = " Pass --force to assert it on this date anyway."
    if at_cost:
        otherwise = (
            f" If {balance.account} really holds {figure.amount} at the start of {balance.date}, "
            f"{_recorded_beside_lots(gap, currency, balance.date)}."
        )
    return protocol.UsageError(
        f"{figure.why}{counted}. For a statement's closing balance, use the following day's date: --date {following} "
        f"needs no pad.{otherwise} Nothing was written.",
        details=details,
    )


def unsigned_figure(entries: list[Any], balance: Any, held: Decimal, options: dict[str, Any]) -> MetAssertion | None:
    """What `balance` should assert when its figure is a debt's balance with its sign dropped; or None (w1/713).

    `negated_credit_hint` reads the balance at the start of the day, which is
    `held`. A statement's closing figure is the balance at its end, so one that
    only the day's own postings reach was padded without a word: that one is
    given the following day's date as well, and names those postings.

    `add balance` and `misstated_balances` refuse by it (w1/720). `entries` and `held`
    leave out what the pad in question inserts.
    """
    account, date, tolerance = balance.account, balance.date, balance.tolerance
    number, currency = balance.amount.number, balance.amount.currency
    # Judged as if nothing were held: a card in credit when the day starts can owe the figure when it ends.
    if held_units.unsigned_credit_note(account, number, Decimal(0), currency, tolerance, options) is None:
        return None
    if abs(number - held) <= _balance_tolerance(balance, options):
        return None
    signed = balance._replace(amount=balance.amount._replace(number=number.copy_negate()))
    sign = held_units.negated_credit_hint(account, number, held, currency, options)
    if sign is not None:
        return MetAssertion(sign, signed, [])
    if date == datetime.date.max:
        return None
    following = date + datetime.timedelta(days=1)
    entries = _without_pads_of(entries, account, date)
    closing = held_units.book_units(entries, account, currency, following)
    if number != closing.copy_negate():
        return None
    sign = (
        f"{account} holds {_plain(held)} {currency} at the start of {date.isoformat()} and {_plain(closing)} "
        f"{currency} at its end: {held_units.credit_root(account, options)} balances are negative in Beancount, so a "
        f"statement's {_plain(number)} {currency} is {_plain(closing)} {currency}, which that day's own postings "
        "reach. Balance assertions run at the start of the day, before that day's transactions."
    )
    return MetAssertion(sign, signed._replace(date=following), _day_postings(entries, account, date, currency))


def _unsigned_figure_refusal(
    entries: list[Any],
    balance: Any,
    held: Decimal,
    options: dict[str, Any],
    *,
    cover: Any | None = None,
    staged: bool = False,
) -> protocol.UsageError | None:
    """Why a pad must not fill, unforced, an assertion that is a debt's balance with its sign dropped; or None (w1/713).

    `cover` is a pad already in the books, which fills a plain assertion the
    same way, so there the start of the day is judged too. Asserted with its
    sign, the balance leaves a `staged` one nothing to fill, which Beancount
    reports as an error: that pad is deleted first.
    """
    figure = unsigned_figure(entries, balance, held, options)
    if figure is None:
        return None
    number, currency = balance.amount.number, balance.amount.currency
    asserted = _balance_amount(number, currency, balance.tolerance)
    sign, details = figure.why, list(figure.postings)
    if figure.date != balance.date:
        sign += (
            " For a statement's closing balance, use the following day's date and the negative amount: "
            f"--date {figure.date.isoformat()} --amount {shlex.quote(figure.amount)} needs no pad."
        )
    if cover is not None:
        pad_at = f"{cover.meta.get('filename')}:{cover.meta.get('lineno')}"
        sign += (
            f" The pad at {pad_at} ({cover.date} from {cover.source_account}) would insert {_plain(number - held)} "
            f"{currency} to reach {asserted}. Pass --force to assert it anyway."
        )
        if staged:
            details.append(f"Before asserting {figure.amount}, delete the pad at {pad_at}: {PAD_LEFT_UNUSED}.")
    elif pads_fill_assertions(options):
        sign += f" Padding to {asserted} would insert {_plain(number - held)} {currency}. Pass --force to pad anyway."
    elif not raw_checks_unpadded(options):
        sign += f" Pass --force to assert {asserted} on this date anyway."
    return protocol.UsageError(f"{sign} Nothing was written.", details=details)


def holdings_figure(entries: list[Any], balance: Any, held: Decimal, options: dict[str, Any]) -> MetAssertion | None:
    """The units to assert when `balance` gives what the account's holdings are worth in money; or None (w1/766).

    `add balance` and `misstated_balances` refuse by it. `entries` and `held`
    leave out what the pad in question inserts.
    """
    if abs(balance.amount.number - held) <= _balance_tolerance(balance, options):
        return None
    beside = held_units.LedgerHoldings(entries, options).beside(balance)
    if beside is None or beside.worth is None:
        return None
    return MetAssertion(beside.why, beside.balances()[0], [], beside)


def _holdings_figure_refusal(
    entries: list[Any],
    balance: Any,
    held: Decimal,
    options: dict[str, Any],
    file: Path,
    into: Path | None,
    *,
    cover: Any | None = None,
    staged: bool = False,
) -> protocol.UsageError | None:
    """Why a pad must not fill, unforced, a balance that is what the account's holdings are worth; or None (w1/766).

    `cover` is a pad already in the books, which fills a plain assertion the
    same way. The units asserted instead leave a `staged` one nothing to fill,
    so that pad is deleted first.
    """
    figure = holdings_figure(entries, balance, held, options)
    if figure is None or figure.beside is None:
        return None
    number, currency = balance.amount.number, balance.amount.currency
    asserted = _balance_amount(number, currency, balance.tolerance)
    effect = f"insert {_plain(number - held)} {currency} of cash, and {balance.account} would be worth "
    effect += figure.beside.doubled
    why, *details = figure.beside.steps(bea_command(file), None if into is None else str(into))
    if cover is not None:
        pad_at = f"{cover.meta.get('filename')}:{cover.meta.get('lineno')}"
        why += f" The pad at {pad_at} ({cover.date} from {cover.source_account}) would {effect}."
        why += " Pass --force to assert it anyway."
        if staged:
            details.insert(0, f"Before asserting the units, delete the pad at {pad_at}: {PAD_LEFT_UNUSED}.")
    elif pads_fill_assertions(options):
        why += f" Padding to {asserted} would {effect}. Pass --force to pad anyway."
    elif not raw_checks_unpadded(options):
        why += f" Pass --force to assert {asserted} anyway."
    return protocol.UsageError(f"{why} Nothing was written.", details=details)


def _padded_beside_warning(
    entries: list[Any], balance: Any, held: Decimal, options: dict[str, Any], bea: str | None = None, into: str = ""
) -> str | None:
    """What a pad did that put money in an asset account which held only other units before; or None (w1/766).

    The figure may be what a statement says those units are worth, at a price
    the ledger does not have. An account that held the currency before is an
    ordinary brokerage account and is told nothing. `bea` leads the commands;
    without it the assertions are given as directives, as an importer returns them.
    """
    beside = held_units.LedgerHoldings(entries, options).beside(balance)
    if beside is None or beside.cash_before:
        return None
    currency = balance.amount.currency
    instead = f"{beside.directives()}." if bea is None else "; ".join(beside.commands(bea, into or None))
    return (
        f"The pad puts {_plain(balance.amount.number - held)} {currency} of cash beside {beside.listed}: "
        f"{balance.account} held no {currency} before {balance.date}. If {beside.asserted} is what the statement says "
        f"those units are worth, take out the pad and this balance, and assert the units instead: {instead}"
    )


def _padded_sign_warning(
    balance: Any,
    held: Decimal,
    options: dict[str, Any],
    *,
    padded: bool = True,
    empty_equity: bool = False,
    verb: str = "was",
) -> str | None:
    """What a pad did that took a liability or income account from `held` to a positive balance, or None (w1/713).

    A warning, not a refusal: a payment the books miss can really put a card
    in credit. A pad that inserts nothing (`padded` off) is told only the sign.
    An import's preview has written nothing yet: there the account `is` padded.
    """

    account, number, currency = balance.account, balance.amount.number, balance.amount.currency
    note = held_units.unsigned_credit_note(
        account, number, held, currency, balance.tolerance, options, empty_equity=empty_equity
    )
    if note is None or not padded:
        return note and f"{note}."
    _, liabilities, _, income, _ = ledger_roots(options)
    counts = {liabilities: ", which counts toward net worth", income: ", which counts against net profit"}
    effect = counts.get(account.split(":", 1)[0], "")
    return f"{note}; {account} {verb} padded to +{_plain(number)} {currency} as asserted{effect}."


@dataclass(frozen=True)
class MisstatedBalance:
    """An assertion that only `pad` makes hold, and the one the books meet without it (`misstated_balances`)."""

    balance: Any
    figure: MetAssertion
    pad: Any
    #: What the account holds without what the pad inserts.
    held: Decimal
    #: Whether the account holds lots at cost there, which no pad can fill beside, forced or not (w1/728).
    at_cost: bool
    #: Whether the pad has nothing to fill once `figure` stands for `balance`: no other currency's assertion uses it.
    unused: bool

    @property
    def asserted(self) -> str:
        return _balance_amount(self.balance.amount.number, self.balance.amount.currency, self.balance.tolerance)

    @property
    def inserts(self) -> str:
        return f"{_plain(self.balance.amount.number - self.held)} {self.balance.amount.currency}"

    def why(self, pad: str) -> str:
        """What is wrong with the figure, and what `pad`, as the caller names it, would insert to reach it."""
        pads = f"{pad} ({self.pad.date} from {self.pad.source_account}) would insert {self.inserts}"
        if (beside := self.figure.beside) is not None:
            return f"{self.figure.why} The {pads} of cash, and {self.balance.account} would be worth {beside.doubled}."
        if self.figure.amount == self.asserted:
            # The figure is right and its day is wrong (w1/725).
            return f"{self.figure.why}, so the {pads} to reach {self.asserted} and count them twice."
        return f"{self.figure.why} The {pads} to reach {self.asserted}."

    @property
    def claim(self) -> str:
        """What is true if the figure is right all the same: `Assets:Bank really holds 480.00 USD …`."""
        when = f" at the start of {self.balance.date}" if self.figure.amount == self.asserted else ""
        when = " as cash" if self.figure.beside is not None else when
        return f"{self.balance.account} really holds {self.asserted}{when}"

    def recorded(self, bea: str = "bea") -> str:
        """What to do about a `claim` that holds `at_cost`."""
        gap = self.balance.amount.number - self.held
        return _recorded_beside_lots(gap, self.balance.amount.currency, self.balance.date, bea)


def misstated_balances(
    entries: list[Any], added: Callable[[Any], bool], judged: Callable[[Any], bool], options: dict[str, Any]
) -> tuple[list[MisstatedBalance], list[tuple[Any, str]]]:
    """The `judged` assertions of a write that a pad would fill by hiding a wrong sign or a wrong day, and warnings.

    A statement prints what is owed as positive, and Beancount holds it
    negative (w1/713). It dates a closing balance on its last day, and
    Beancount checks an assertion before that day's transactions (w1/339). An
    assertion that gets either wrong fails with advice, unless a pad makes it
    hold: one written beside it, or one waiting in the ledger. A warning goes
    with any other that puts a liability or income account in credit.

    `bea import` judges its rows by this (w1/720, w1/725), and `append` its
    text (w1/724). `entries` is the ledger loaded as the write would leave it,
    and `added` says which of them the write adds. Each balance is read without
    what the pad inserts, so it counts every entry dated before the assertion.
    A misstated one is judged as the assertion the books meet from there on:
    it is what the write holds next, and the pad is spent on it.
    """
    from beancount.core.amount import Amount
    from beancount.core.data import Balance, Open, Pad, Posting, Price, Transaction
    from beancount.core.getters import get_entry_accounts

    from bea_engine.query import is_padding, padding_locations

    balances: list[Any] = [entry for entry in entries if isinstance(entry, Balance) and judged(entry)]
    if not balances or not pads_fill_assertions(options):
        return [], []
    # Read once for each balance below, so only what touches their accounts is kept, and the prices.
    prefixes = tuple({f"{balance.account}:" for balance in balances})
    entries = [
        entry
        for entry in entries
        if isinstance(entry, Price)
        or (
            isinstance(entry, Balance | Open | Pad | Transaction)
            and any(f"{name}:".startswith(prefixes) for name in get_entry_accounts(entry))
        )
    ]

    def without(pad: Any, currency: str | None = None) -> list[Any]:
        # `entries` less what `pad` inserts, in `currency` alone when one is named.
        at = padding_locations([pad])
        return [
            entry
            for entry in entries
            if not (is_padding(entry, at) and currency in (None, entry.postings[0].units.currency))
        ]

    refused: list[tuple[Any, MetAssertion, Any, Decimal, bool]] = []
    warned: list[tuple[Any, str]] = []
    for balance in balances:
        account, currency = balance.account, balance.amount.currency
        pad = _covering_pad(entries, account, balance.date, currency)
        if pad is None:
            continue
        unpadded = without(pad, currency)
        held = held_units.book_units(unpadded, account, currency, balance.date)
        gap = balance.amount.number - held
        if abs(gap) <= _balance_tolerance(balance, options):
            entries = unpadded
            continue
        figure = (
            unsigned_figure(unpadded, balance, held, options)
            or closing_figure(unpadded, balance, held, options)
            or holdings_figure(unpadded, balance, held, options)
        )
        if figure is not None and not _ledger_needs_pad(entries, added, balance, pad, options):
            refused.append((balance, figure, pad, held, bool(_lots_at_cost(unpadded, account, balance.date, currency))))
            entries = [figure.balance if entry is balance else entry for entry in unpadded]
            continue
        if refused:
            # The load padded to it with the misstated ones' padding still in the books.
            legs = [
                Posting(name, Amount(units, currency), None, None, None, None)
                for name, units in ((pad.account, gap), (pad.source_account, -gap))
            ]
            padding = Transaction(pad.meta, pad.date, "P", None, "", frozenset(), frozenset(), legs)
            entries = [*unpadded, padding]
        warning = _padded_sign_warning(balance, held, options, verb="is")
        if warning is None:
            warning = _padded_beside_warning(unpadded, balance, held, options)
        if warning is not None:
            warned.append((balance, warning))
    misstated = [
        MisstatedBalance(balance, figure, pad, held, at_cost, unused=len(without(pad)) == len(entries))
        for balance, figure, pad, held, at_cost in refused
    ]
    return misstated, warned


def _ledger_needs_pad(
    entries: list[Any], added: Callable[[Any], bool], balance: Any, pad: Any, options: dict[str, Any]
) -> bool:
    """Whether the ledger's own next assertion holds only with what `pad` inserts for the `balance` added (w1/725).

    The gap is real then: dated on the following day, `balance` would leave
    that assertion failing.
    """
    from beancount.core.data import Balance, Pad

    account, currency = balance.account, balance.amount.currency
    # Without the write's own assertions, which the pad would otherwise be spent on.
    marks = [entry for entry in entries if isinstance(entry, Pad) or (isinstance(entry, Balance) and not added(entry))]
    later: Any = next(
        (
            entry
            for entry in marks
            if isinstance(entry, Balance)
            and entry.date > balance.date
            and (entry.account, entry.amount.currency) == (account, currency)
        ),
        None,
    )
    if later is None or _covering_pad(marks, account, later.date, currency) is not pad:
        return False
    held = held_units.book_units(entries, account, currency, later.date)
    return bool(abs(later.amount.number - held) <= _balance_tolerance(later, options))


def _balance_match(
    entries: list[Any], date: Any, account: str, number: Decimal, currency: str, tolerance: Decimal | None
) -> Any | None:
    """An identical balance assertion already written in the ledger, or None.

    Only written assertions count: one a plugin synthesizes (`check_drained`
    stamps a zero balance with its `close` line) is on no line to cite.
    """
    from beancount.core.data import Balance

    from bea_engine.ledger.reader import entry_generated, shared_locations

    # With the loaded entries' shared locations, so a calculated assertion that
    # borrows an authored line is told from it (w5/938).
    shared = shared_locations(entries)
    return next(
        (
            entry
            for entry in entries
            if isinstance(entry, Balance)
            and entry.date == date
            and entry.account == account
            and entry.amount.currency == currency
            and _same_assertion(entry, number, tolerance)
            and not entry_generated(entry, "balance", shared)
        ),
        None,
    )


def _balance_conflict(
    entries: list[Any], date: Any, account: str, number: Decimal, currency: str, tolerance: Decimal | None
) -> Any | None:
    """A written same-key assertion with a different value, or None."""
    from beancount.core.data import Balance

    from bea_engine.ledger.reader import entry_generated, shared_locations

    shared = shared_locations(entries)
    return next(
        (
            entry
            for entry in entries
            if isinstance(entry, Balance)
            and entry.date == date
            and entry.account == account
            and entry.amount.currency == currency
            and not _same_assertion(entry, number, tolerance)
            and not entry_generated(entry, "balance", shared)
        ),
        None,
    )


def _same_assertion(entry: Any, number: Decimal, tolerance: Decimal | None) -> bool:
    """Whether an existing balance asserts exactly what `number`/`tolerance` would.

    Without an explicit tolerance Beancount infers one from the number's
    precision, so `10.3 USD` (within 0.05) and `10.30 USD` (within 0.005) are
    different assertions even though the Decimals compare equal.
    """
    if entry.amount.number != number or entry.tolerance != tolerance:
        return False
    return tolerance is not None or entry.amount.number.as_tuple().exponent == number.as_tuple().exponent


def _balance_amount(number: Decimal, currency: str, tolerance: Decimal | None) -> str:
    """A balance amount as the user typed it, tolerance included."""
    if tolerance is None:
        return f"{_plain(number)} {currency}"
    return f"{_plain(number)} ~ {_plain(tolerance)} {currency}"


def _padding(difference: Decimal, currency: str, entries: list[Any], options: dict[str, Any]) -> str:
    """What a pad inserts, at the places the ledger's reports print `currency` with this assertion written.

    The book it is taken from is booked: a preset ledger's omitted cash leg
    holds `-30.000 USD`, so a pad to `965.50 USD` inserts `-4.500 USD`, which
    reads `-4.50 USD`, as `list` and the reports show it (w1/576). Only
    zeros are dropped.
    """
    from bea_engine.report import reported_number, written_precision

    return _plain(reported_number(difference, written_precision(entries, options).get(currency)))


def _plain(number: Any) -> str:
    """A Decimal in the fixed-point spelling `bea` accepts back: `0.00000001`, never `1E-8`."""
    return format(number, "f")


def _already_matches(held: Decimal, number: Decimal, currency: str, tolerance: Decimal | None) -> str:
    """How the book stands against an assertion it satisfies: exactly, or only within tolerance.

    "Book balance already matches 100.01 USD" overstated a book holding
    100.004 USD, and dropped the `~ 0.004` that was typed (w5/611).
    """
    asserted = _balance_amount(number, currency, tolerance)
    if held == number:
        return f"Book balance already matches {asserted}"
    return f"The book holds {_plain(held)} {currency}, within the tolerance of the {asserted} assertion"


def _balance_tolerance(balance: Any, options: dict[str, Any]) -> Decimal:
    from beancount.ops.balance import get_balance_tolerance

    tolerance: Decimal = get_balance_tolerance(balance, options)  # type: ignore[no-untyped-call]
    return tolerance


def pad_already_used(entries: list[Any], account: str, pad_date: Any, date: Any, currency: str) -> bool:
    """Whether an assertion on this account has already used the pad dated `pad_date`.

    An assertion after the pad does, and so does one on the new assertion's own
    day in another currency: it settles against the pad's adjustments just as a
    later day's would, and counting only the days before `date` called a pad a
    USD assertion had used still staged for EUR (w5/955). Another assertion in
    `currency` on `date` is the new one's duplicate or conflict, not a use.
    """
    from beancount.core.data import Balance

    return any(
        isinstance(entry, Balance)
        and entry.account == account
        and (pad_date < entry.date < date or (entry.date == date and entry.amount.currency != currency))
        for entry in entries
    )


def _refuse_used_pad_fill(
    entries: list[Any],
    date: Any,
    account: str,
    number: Decimal,
    currency: str,
    tolerance: Decimal | None,
    options: dict[str, Any],
    cover: Any | None,
) -> None:
    """Refuse an assertion a non-staged pad would silently pad (w5/796).

    Upstream keeps a pad active for every currency it has not yet padded,
    so a pad consumed by an earlier assertion still pads a new currency's
    gap without a word. A staged pad — none of the account's balances
    between it and this assertion yet — completes silently, as the two-step
    intends. `cover` is the pad `_covering_pad` finds for this assertion.
    Where raw mode lets no pad fill an assertion, none fills this one: the
    unchecked-assertion warning or the balance check answers (w1/643).
    """
    from beancount.core.amount import Amount as BcAmount
    from beancount.core.data import Balance

    if cover is None or not pads_fill_assertions(options):
        return
    held = held_units.book_units(entries, account, currency, date)
    candidate = Balance({}, date, account, BcAmount(number, currency), tolerance, None)
    if abs(number - held) <= _balance_tolerance(candidate, options):
        return
    if not pad_already_used(entries, account, cover.date, date, currency):
        return
    pad_at = f"{cover.meta.get('filename')}:{cover.meta.get('lineno')}"
    difference = number - held
    raise protocol.LedgerError(
        f"{account} holds {_plain(held)} {currency} but asserts {_plain(number)}; the pad at {pad_at} "
        f"({cover.date} from {cover.source_account}) would silently insert the {_plain(difference)} "
        f"{currency} difference. Nothing was written.",
        details=[
            "Record the missing transaction or fix the amount; pass "
            f"--pad-from {cover.source_account} to pad explicitly, or --force to record the padded assertion."
        ],
    )


def _covering_pad(entries: list[Any], account: str, date: datetime.date, currency: str) -> Any | None:
    """The latest pad before `date` still unconsumed for `currency`, if any.

    A pad is consumed for a currency by the first assertion in it after the
    pad — even an exact one — so a consumed pad never offers to cover (w5/797).
    """
    from beancount.core.data import Balance, Pad

    for entry in reversed(entries):
        if not (isinstance(entry, Pad) and entry.account == account and entry.date < date):
            continue
        consumed = any(
            isinstance(other, Balance)
            and other.account == account
            and other.amount.currency == currency
            and entry.date < other.date < date
            for other in entries
        )
        if not consumed:
            return entry
    return None


def _unchecked_assertion_warning(
    entries: list[Any], options: dict[str, Any], balance: Any, cover: Any | None, cover_at: str | None = None
) -> str | None:
    """What an assertion Beancount will not check says when the book disagrees, or None (w1/638).

    Raw mode without `beancount.ops.balance` accepts any assertion, so one the
    book does not meet was written with no word, by a plain `add balance` or
    an import (w1/639). A pad already waiting for it fills the gap when pads
    run; when they do not, that pad is named instead, at its line or as
    `cover_at` says.
    """
    if not raw_skips(options, "beancount.ops.balance"):
        return None
    account, number, currency = balance.account, balance.amount.number, balance.amount.currency
    held = held_units.book_units(entries, account, currency, balance.date)
    if abs(number - held) <= _balance_tolerance(balance, options):
        return None
    if cover is not None:
        if not raw_skips(options, "beancount.ops.pad"):
            return None
        where = cover_at or f"at {cover.meta.get('filename')}:{cover.meta.get('lineno')}"
        return _raw_pad_warning(f"the pad {where}", balance, held)
    return (
        'option "plugin_processing_mode" "raw" skips Beancount\u2019s balance checks, so this assertion is not '
        f"checked: {account} holds {_plain(held)} {currency}, not the asserted "
        f"{_balance_amount(number, currency, balance.tolerance)}."
    )


def _raw_pad_warning(subject: str, balance: Any | None = None, held: Decimal | None = None) -> str:
    """What a pad does under `option "plugin_processing_mode" "raw"`: nothing (w5/766).

    The warning names the book the assertion leaves where it is, since no
    amount inserted is reported beside it (w1/636). A pad no assertion is
    named for, from `add pad` or an import, gets the warning alone (w1/639).
    """
    stays = ""
    if balance is not None:
        currency = balance.amount.currency
        asserted = _balance_amount(balance.amount.number, currency, balance.tolerance)
        stays = f": {balance.account} stays at {_plain(held)} {currency}, not the asserted {asserted}"
    return (
        'option "plugin_processing_mode" "raw" skips Beancount\u2019s pad processing, so '
        f'{subject} inserts nothing{stays}; list plugin "beancount.ops.pad" or drop the raw mode to pad balances.'
    )


def _raw_mode_warning(directive: Any, snapshot: write.LedgerSnapshot, folder: Path) -> str | None:
    """What a directive `_unrepeated` wrote does not do because raw mode skips the step behind it, or None.

    Under `option "plugin_processing_mode" "raw"` without `beancount.ops.pad`
    a lone `add pad` is no `Unused Pad` (the error that refuses it otherwise)
    and inserts nothing, and it was written without a word (w1/639). Without
    `beancount.ops.documents` a document whose path, resolved from `folder`,
    names no file is no `File does not exist` either (w1/640).
    """
    from bea_engine.ledger.models import DocumentDirective, PadDirective

    if isinstance(directive, PadDirective) and raw_skips(_root_mode(snapshot), "beancount.ops.pad"):
        return _raw_pad_warning("this pad")
    if isinstance(directive, DocumentDirective) and raw_skips(_root_mode(snapshot), "beancount.ops.documents"):
        return _unchecked_document_warning(directive.filename, folder)
    return None


def _root_mode(snapshot: write.LedgerSnapshot) -> dict[str, Any]:
    """The root file's `raw_mode_options` as `snapshot` holds it: a write decides on them without loading the ledger."""
    from bea_engine.ledger.reader import member_text

    return raw_mode_options(member_text(snapshot.root, snapshot.contents.get(snapshot.root, b"")) or "")


def _unchecked_document_warning(filename: str, folder: Path) -> str | None:
    """What a document raw mode does not check says when its path names no file, or None (w1/640).

    Beancount's `File does not exist` comes from `beancount.ops.documents`,
    which raw mode runs only when the ledger lists it, so `add document` and
    `bea import` wrote a path naming nothing with no word. The path resolves
    as the loader resolves it, from `folder`, the one holding the directive.
    """
    resolved = os.path.normpath(os.path.join(folder, filename))
    if os.path.exists(resolved):
        return None
    return (
        'option "plugin_processing_mode" "raw" skips Beancount\u2019s document checks, so '
        f"{json.dumps(filename, ensure_ascii=False)} is not checked: no file exists at {resolved}; "
        'list plugin "beancount.ops.documents" or drop the raw mode to check document files.'
    )


def _refuse_unpadded_check(balance: Any, held: Decimal, options: dict[str, Any]) -> None:
    """Refuse `--pad-from` where raw mode checks the assertion with nothing padded to meet it (w1/639).

    With `plugin "beancount.ops.balance"` listed and not `beancount.ops.pad`,
    or listed before it (w1/643), the write met the bare `Balance failed` and
    advice to run the same `--pad-from` again. A book that already meets the
    assertion needs no pad and is left to write it alone.
    """
    number, currency = balance.amount.number, balance.amount.currency
    if not raw_checks_unpadded(options) or abs(number - held) <= _balance_tolerance(balance, options):
        return
    asserted = _balance_amount(number, currency, balance.tolerance)
    details = [
        'List plugin "beancount.ops.pad" before plugin "beancount.ops.balance", or drop the raw mode, to pad '
        "balances; or record the missing transactions."
    ]
    owed = held_units.unsigned_credit_note(balance.account, number, held, currency, None, options, empty_equity=True)
    if owed is not None:
        details.append(f"{owed}.")
    if raw_skips(options, "beancount.ops.pad"):
        why = f'but not "beancount.ops.pad", so the pad inserts nothing and {balance.account} stays at'
    else:
        why = f'before "beancount.ops.pad", as listed, so when the assertion is checked {balance.account} is still at'
    raise protocol.LedgerError(
        f'option "plugin_processing_mode" "raw" runs plugin "beancount.ops.balance" {why} {_plain(held)} {currency}, '
        f"not the asserted {asserted}, which the balance check refuses. Nothing was written.",
        details=details,
    )


def _raw_pad_unneeded(
    entries: list[Any], options: dict[str, Any], pad: Any, balance: Any, held: Decimal
) -> list[str] | None:
    """Why `--pad-from` writes the assertion without its pad in raw mode, or None to write both (w1/636).

    In every other mode the write's retry on an unused pad decides this. Raw
    mode reports no unused pad, so a pad was appended beside the one already
    waiting for this assertion, and the ledger failed with `Unused Pad` once
    the raw mode was dropped. The same cases are decided before writing: a
    book that already matches needs no pad, and an existing pad not yet
    consumed in this currency keeps the assertion, unless an assertion
    between it and the new pad keeps that pad in use. One from another
    source is refused, as the retry refuses it.
    """
    from beancount.core.data import Balance

    account, number, currency = balance.account, balance.amount.number, balance.amount.currency
    if abs(number - held) <= _balance_tolerance(balance, options):
        return [
            f"{_already_matches(held, number, currency, balance.tolerance)}; omitted the pad from --pad-from "
            "and wrote the assertion alone."
        ]
    cover = _covering_pad(entries, account, balance.date, currency)
    if cover is None or (
        cover.date <= pad.date
        and any(
            isinstance(entry, Balance) and entry.account == account and cover.date < entry.date <= pad.date
            for entry in entries
        )
    ):
        return None
    pad_at = f"{cover.meta.get('filename')}:{cover.meta.get('lineno')}"
    if cover.source_account != pad.source_account:
        raise protocol.LedgerError(
            f"The existing pad at {pad_at} ({cover.date} from {cover.source_account}) is already waiting for this "
            f"assertion, so a pad from {pad.source_account} would leave one of them unused once Beancount "
            "processes pads; nothing was written.",
            details=["Add the balance without --pad-from to keep that pad, or edit that pad first."],
        )
    return [
        f"The existing pad at {pad_at} ({cover.date} from {cover.source_account}) is already waiting for this "
        "assertion; omitted the pad from --pad-from and wrote the assertion alone.",
        _raw_pad_warning(f"the pad at {pad_at}", balance, held),
    ]


def _unused_existing_pads(exc: protocol.LedgerError, entries: list[Any]) -> list[Any]:
    """Loaded pads an `Unused Pad` failure names (w5/797).

    The failure carries display strings, not entries, but a pad the failed
    write would have added is on no loaded line: anything matching a loaded
    pad's file and line is an existing pad the write would strand.
    """
    from beancount.core.data import Pad

    found: dict[tuple[str, int], Any] = {}
    for detail in exc.details or []:
        if "Unused Pad" not in detail:
            continue
        filename, _, lineno = detail.partition(": Unused Pad")[0].rpartition(":")
        try:
            line = int(lineno)
        except ValueError:
            continue
        for entry in entries:
            if isinstance(entry, Pad) and entry.meta.get("filename") == filename and entry.meta.get("lineno") == line:
                found[(filename, line)] = entry
    return list(found.values())


def _stranded_pad_refusal(stranded: list[Any], entries: list[Any], account: str) -> protocol.LedgerError:
    """The refusal when the new pad would strand an existing one (w5/797)."""
    from beancount.core.data import Balance

    first = min(stranded, key=lambda entry: entry.date)
    pad_at = f"{first.meta.get('filename')}:{first.meta.get('lineno')}"
    following = next(
        (
            entry
            for entry in entries
            if isinstance(entry, Balance) and entry.account == account and entry.date > first.date
        ),
        None,
    )
    why = (
        f"the book balance already matches the {following.date} assertion"
        if following is not None
        else ("nothing after it needs padding")
    )
    others = f" (and {len(stranded) - 1} more)" if len(stranded) > 1 else ""
    remove = "those pads" if len(stranded) > 1 else "that pad"
    return protocol.LedgerError(
        f"Adding this assertion would strand the existing pad at {pad_at} ({first.date} from "
        f"{first.source_account}){others}: {why}. Nothing was written.",
        details=[f"Remove {remove} first, then retry — or fix the amount if the statement is wrong."],
    )


def _unused_pad_only(exc: protocol.LedgerError) -> bool:
    details = list(exc.details or [])
    return bool(details) and all("Unused Pad" in detail for detail in details)


def _parse_balance_amount(
    text: str, *, operating: Callable[[], list[str]] = list
) -> tuple[Decimal, str, Decimal | None]:
    """`NUMBER [~ TOLERANCE] CURRENCY`, read by the parser that will read it back.

    `operating` names the ledger's operating currencies for a refusal of a
    currency sign that may stand for one (w1/602).
    """
    from beancount.core.data import Balance

    from bea_engine.ledger.models import COMMENT_HELP, comment_start
    from bea_engine.query import readable_parser_message

    if "\n" in text or "\r" in text:
        raise protocol.UsageError("Balance amount must be one line: 'NUMBER [~ TOLERANCE] CURRENCY'.")
    if comment_start(text) is not None:
        # Parsed as written, the note after `;` was dropped and the assertion
        # written without it, exit 0 (w5/511), as `add price` already refuses.
        raise protocol.UsageError(f"--amount contains a ';': {text!r}. {COMMENT_HELP} Nothing was written.")
    misplaced = misgrouped(text)
    if misplaced is not None:
        index, number = misplaced
        raise protocol.UsageError(
            f"--amount {text!r} holds {misgrouping_name(text[index])}. "
            f"{grouping_rule(text[index], number)} Nothing was written."
        )
    # `.5 USD` and `~ .5` read as 0.5, as `add price --amount` does (w1/347),
    # a pasted `−25.00` as `-25.00`, as `bea import` does (w1/397), and
    # `1<U+202F>250.00` as 1250.00 (w1/399): grouping is read before any
    # other pasted space becomes a separator.
    spelled = grammar_spelling(text)
    # Amount fields have no account or quoted label to confuse with a
    # separator. Accept pasted Unicode spaces as price/bulk amounts do.
    text, spelled = (
        "".join(" " if unicodedata.category(character) == "Zs" else character for character in typed)
        for typed in (text, spelled)
    )
    probe = "2000-01-01 balance Assets:Balance {}\n".format

    def reads(typed: str) -> bool:
        return not parse_exact(probe(grammar_spelling(typed)))[1]

    entries, errors, _ = parse_exact(probe(spelled))
    if errors or len(entries) != 1 or not isinstance(entries[0], Balance):
        raise protocol.UsageError(
            "Balance amount must be 'NUMBER [~ TOLERANCE] CURRENCY', for example '1538 ~ 1 EUR'.",
            # `12,50 €` is refused twice, for its comma and its sign, and both
            # are answered by the one sign advice (w1/603).
            details=list(
                dict.fromkeys(
                    f"--amount: {readable_parser_message(error.message, text=text, reads=reads, operating=operating)}"
                    for error in errors
                )
            ),
        )
    entry = entries[0]
    if entry.amount.number is None:
        raise protocol.UsageError("Supply a balance number, for example '1538 ~ 1 EUR'.")
    if entry.tolerance is not None and entry.tolerance < 0:
        raise protocol.UsageError("Balance tolerance must be nonnegative.")
    try:
        refuse_repeating(f"--amount {text!r}", entry.amount.number, entry.amount.currency)
    except ValueError as exc:
        raise protocol.UsageError(f"{exc} Nothing was written.") from None
    if isinstance(entry.tolerance, Repeating):
        # `~ 1/3` was written as 28 digits of tolerance at exit 0 (w1/628).
        example = f"{entry.amount.number:f} ~ {written_example(entry.tolerance):f} {entry.amount.currency}"
        raise protocol.UsageError(
            f"The tolerance in --amount {text!r} does not divide exactly: Beancount would store "
            f"~ {entry.tolerance:f} {entry.amount.currency}. Write the tolerance to the precision you mean, "
            f"such as --amount '{example}'. Nothing was written."
        )
    return entry.amount.number, entry.amount.currency, entry.tolerance


# --------------------------------------------------------------------------- #
# price — the one add that reads the ledger before deciding to write
# --------------------------------------------------------------------------- #


def one_price_per_day_plugin(options: Any) -> str | None:
    """The plugin this ledger loads that allows one price per pair and day, as a phrase, or None.

    `unique_prices` rejects a second same-day quote, so `--force` could only
    end in its bare "Disagreeing price entries" (w5/397); `pedantic` bundles
    it (w5/766). Import's advice asks the same question (w5/902).
    """
    loaded = [str(name) for name, _ in options.get("plugin") or ()]
    if any(name == "pedantic" or name.endswith(".pedantic") for name in loaded):
        return "the pedantic plugin (which bundles unique_prices)"
    if any(name.endswith("unique_prices") for name in loaded):
        return "the unique_prices plugin"
    return None


def _price(
    file: Path, request: dict[str, Any], *, into: Path | None, allow_errors: bool, strict_read: bool
) -> dict[str, Any]:
    """Append a price, or report the ledger-authored directive already recording it.

    Repeating a local quote is a no-op with its source location. A managed
    quote can be pinned or overridden in the ledger without forcing a conflict.
    """
    from beancount.core.amount import Amount as BcAmount
    from beancount.core.data import Price

    from bea_engine import managed_load
    from bea_engine.ledger.models import WRITE_INPUT, PriceDirective
    from bea_engine.ledger.prices import quote_refusal
    from bea_engine.ledger.reader import authored_entries
    from bea_engine.managed_price_cache import managed_source_for_path
    from bea_engine.query import format_errors

    currency = _text(request, "currency")
    number = _decimal(request, "number")
    amount_currency = _text(request, "amount_currency")
    directive = PriceDirective.model_validate(
        {"date": _date(request), "currency": currency, "amount": {"number": number, "currency": amount_currency}},
        context=WRITE_INPUT,
    )
    refusal = quote_refusal(currency, number, amount_currency)
    if refusal is not None:
        raise protocol.UsageError(f"{refusal} Nothing was written.")
    snapshot = write.LedgerSnapshot.capture(file)
    target = write.destination(file, into)
    snapshot.require_target(target, into=into)
    entries, errors, options = managed_load.load_file(file, snapshot=snapshot, check_types=True)
    ledger_errors = format_errors(errors, file)
    if ledger_errors and strict_read:
        raise refusals.preexisting_refusal(errors, ledger_errors, ledger=snapshot, target=target)
    local_prices: list[Price] = []
    reciprocal_prices: list[Price] = []
    managed_sources: set[str] = set()
    pair = (currency, amount_currency)
    shadowed_pairs = {pair, (amount_currency, currency)}
    for entry in entries:
        if not isinstance(entry, Price) or entry.date != directive.date:
            continue
        if (entry.currency, entry.amount.currency) not in shadowed_pairs:
            continue
        filename = entry.meta.get("filename")
        managed_source = managed_source_for_path(Path(filename)) if isinstance(filename, str) and filename else None
        if managed_source is not None:
            managed_sources.add(managed_source)
    # What the files declare, not the loaded view: a filtered quote still
    # counts and an inverted one is not the quote its file spells (w5/992).
    for entry in authored_entries(snapshot, Price):
        entry_pair = (entry.currency, entry.amount.currency)
        if entry.date == directive.date and entry_pair in shadowed_pairs:
            (local_prices if entry_pair == pair else reciprocal_prices).append(entry)

    match = next((entry for entry in local_prices if entry.amount.number == number), None)
    if match is not None:
        snapshot.verify()
        source = {"filename": match.meta.get("filename"), "lineno": match.meta.get("lineno")}
        return {
            "written": 0,
            "directive": directive.model_dump(mode="json"),
            "warnings": ledger_errors,
            "duplicate": True,
            "source": source,
            "ledger_errors": ledger_errors,
            "target": str(target),
        }
    conflict = next((entry for entry in local_prices if entry.amount.number != number), None)
    # unique_prices rejects a second quote for the day, so --force could only
    # end in its bare "Disagreeing price entries" (w5/397). pedantic bundles
    # unique_prices, so it counts too (w5/766).
    loader = one_price_per_day_plugin(options)
    if conflict is not None and (loader is not None or not request.get("force")):
        where = f"{conflict.meta.get('filename')}:{conflict.meta.get('lineno')}"
        if loader is not None:
            remedy = (
                f"This ledger loads {loader}, which allows one {currency} price in {amount_currency} "
                f"per day; edit the existing price at {where} instead."
            )
        else:
            remedy = "Pass --force to record another quote."
        raise protocol.ConflictError(
            f"{currency} already has a {directive.date.isoformat()} price of "
            f"{_plain(conflict.amount.number)} {amount_currency} (at {where}); "
            f"refusing {_plain(number)} {amount_currency}. {remedy}"
        )

    # A same-day quote in the other direction is the same rate for the day, and
    # one that disagrees made `balance` and `query` value the pair differently
    # by line order; with both, Beancount values by the inverse of the
    # direction quoted less often (w5/556). Agreement is judged at the typed
    # precision, as import judges it (w5/741).
    from bea_engine.ledger.prices import reciprocal_agrees

    crossing = next((entry for entry in reciprocal_prices if not reciprocal_agrees(number, entry.amount.number)), None)
    if crossing is not None and not request.get("force"):
        where = f"{crossing.meta.get('filename')}:{crossing.meta.get('lineno')}"
        raise protocol.ConflictError(
            f"{amount_currency} already has a {directive.date.isoformat()} price of "
            f"{_plain(crossing.amount.number)} {currency} (at {where}), the other direction of this pair, and "
            f"{_plain(number)} {amount_currency} disagrees with it. Pass --force to record both; Beancount then "
            "values the pair by the inverse of the direction quoted less often."
        )

    # The new quote can still lose its day: to a generated reciprocal
    # (implicit_prices), to a same-direction quote that sorts later (an
    # included file's line number beats the root's), or to a quote already
    # written. A write no read will use says so, naming the winner's location
    # (w5/741, w5/903), judged on the ledger as it would load.
    from bea_engine.ledger.prices import unused_quote_advisories

    entry = Price({}, directive.date, currency, BcAmount(number, amount_currency))
    text = writer.format_entry(entry)
    advisories: list[str] = []
    commit.validate_append(
        file,
        [text],
        allow_errors=allow_errors,
        into=into,
        snapshot=snapshot,
        inspect=lambda candidate, _staged, _options: advisories.extend(
            unused_quote_advisories(candidate, entries, [(directive.date, currency, amount_currency, number)])
        ),
    )
    warnings = commit.append(file, [text], allow_errors=allow_errors, into=into, snapshot=snapshot)
    warnings.extend(advisories)
    warnings.extend(f"Ledger price shadows the managed quote from {source}." for source in sorted(managed_sources))
    return {
        "written": 1,
        "directive": directive.model_dump(mode="json"),
        "warnings": warnings,
        "duplicate": False,
        "source": None,
        "ledger_errors": ledger_errors,
        "target": str(target),
    }


# --------------------------------------------------------------------------- #
# transaction — native posting syntax, inferred currency, one elided amount
# --------------------------------------------------------------------------- #


class _LedgerCurrencies:
    """The ledger's operating currencies, each account's open currencies and its lots, read once when first asked.

    Only a refusal that suggests a commodity for a currency sign asks
    (w1/602), or one of a sale priced in another currency than its cost
    (w1/707), so a write that parses never pays for the read. A ledger that
    cannot be read suggests none, and its own error stays the next command's.
    """

    def __init__(self, file: Path) -> None:
        self._file = file
        self._read: tuple[list[str], dict[str, list[str]]] | None = None
        self._entries: list[Any] = []
        self._options: dict[str, Any] = {}

    def _load(self) -> tuple[list[str], dict[str, list[str]]]:
        if self._read is None:
            from beancount.core.data import Open

            from bea_engine import managed_load

            try:
                entries, _, options = managed_load.load_file(self._file)
            except (OSError, protocol.EngineError):
                entries, options = [], {}
            operating = [str(value) for value in options.get("operating_currency") or ()]
            allowed = {entry.account: list(entry.currencies or []) for entry in entries if isinstance(entry, Open)}
            self._read = ([value for value in operating if is_commodity(value)], allowed)
            self._entries, self._options = entries, options
        return self._read

    def operating(self) -> list[str]:
        return self._load()[0]

    def bare(self, posting_text: str) -> str | None:
        """The operating currency a number alone in this posting is written in, or None.

        The choice the units take in `_transaction`: the account's only
        currency, else the sole operating currency when the account allows it.
        """
        operating, allowed = self._load()
        parts = posting_text.split()
        if parts and len(parts[0]) == 1:
            parts = parts[1:]
        choices = allowed.get(_nfc(parts[0]) if parts else "") or []
        return operating[0] if len(operating) == 1 and (not choices or operating[0] in choices) else None

    def foreign_price(self, sale: Any, date: datetime.date) -> str | None:
        """What a sale dated `date`, its cost in one currency and its price in another, is told of its lot (w1/707)."""
        self._load()
        return sale_forms.foreign_price_advice(self._entries, self._options, sale, date)

    def row_foreign_price(self, row: Any, location: Sequence[Any]) -> str | None:
        """The same for a bulk row whose `amount` at `location` the grammar refused for that (w1/707)."""
        from beancount.core.data import Transaction

        try:
            posting = row["postings"][location[1]]
            typed = f"{posting['account']} {grammar_spelling(posting['amount'])}"
            entries, _, _ = parse_exact(f"{datetime.date.fromisoformat(row['date'])} *\n  {typed}\n")
        except (LookupError, TypeError, ValueError):
            return None  # The row is refused for its date or account too.
        if len(entries) != 1 or not isinstance(entries[0], Transaction) or len(entries[0].postings) != 1:
            return None
        return self.foreign_price(entries[0].postings[0], entries[0].date)


def _refuse_misread_separator(number: int, posting_text: str) -> None:
    """Refuse a space Beancount does not read as one, or a misplaced group separator, outside a quoted label.

    A no-break space pasted from a web page or a statement between account and
    amount was read as part of the account, `Expenses:Food\xa05`, and the
    refusal offered to open that account (w5/490). Only a space or tab
    separates fields.

    Between a number's digits a no-break or thin space is a thousands
    separator, never a field separator: in threes (`1<U+202F>250.00`) it is
    read as grouping, as `bea import` reads it, and anywhere else the refusal
    shows the number without it. Retyping it as a space made two numbers of
    one (w1/399). An apostrophe between digits (`1'250.00`, `1’250.00`) is
    the Swiss thousands separator and follows the same rule: out of place, the
    lexer split the number at it and answered a raw `Invalid token` (w1/411).
    """
    grouping = group_separator_indexes(posting_text)
    misplaced = misgrouped(posting_text)
    quoted = False
    for position, character in enumerate(posting_text, start=1):
        if misplaced is not None and misplaced[0] == position - 1:
            raise protocol.UsageError(
                f"--posting {number} holds {misgrouping_name(character)} at character {position}: "
                f"{posting_text!r}. {grouping_rule(character, misplaced[1])} Nothing was written."
            )
        if character == '"':
            quoted = not quoted
        elif not quoted and character.isspace() and character not in " \t" and position - 1 not in grouping:
            raise protocol.UsageError(
                f"--posting {number} holds {space_name(character)} at character {position}: "
                f"{posting_text!r}. Beancount separates fields only with an ordinary space or tab, so it would "
                "read that character as part of a name or amount. Retype it as a space. Nothing was written."
            )


def _transaction(
    file: Path, request: dict[str, Any], *, into: Path | None, allow_errors: bool, strict_read: bool
) -> dict[str, Any]:
    del strict_read  # Only an ambiguous currency reads the ledger, and it says so itself.
    from beancount.core.data import Open, Transaction
    from beancount.core.number import MISSING

    from bea_engine import managed_load
    from bea_engine.ledger.models import COMMENT_HELP, WRITE_INPUT, TransactionHeader, comment_start
    from bea_engine.ledger.reader import metadata_to_json
    from bea_engine.query import STRAY_COMMA, readable_parser_message

    postings: list[str] = [str(posting) for posting in request.get("postings") or []]
    for number, posting_text in enumerate(postings, start=1):
        if comment_start(posting_text) is not None:
            raise protocol.UsageError(
                f"--posting {number} contains a ';': {posting_text!r}. {COMMENT_HELP} "
                "Use --meta for a transaction note. Nothing was written."
            )
        _refuse_misread_separator(number, posting_text)
        parts = posting_text.split()
        # Native posting flags are single characters; accounts never are.
        if parts and len(parts[0]) == 1:
            parts = parts[1:]
        parse_account(parts[0] if parts else "")
    header = TransactionHeader.model_validate(
        {
            "date": _date(request),
            # Only an omitted flag defaults: `--flag ''` wrote `*` while bulk
            # add refused the same empty flag (w5/382).
            "flag": "*" if request.get("flag") is None else str(request.get("flag")),
            "payee": request.get("payee"),
            "narration": request.get("narration"),
            "postings": [],
            "tags": list(request.get("tags") or []),
            "links": list(request.get("links") or []),
            "meta": _parse_metadata([str(item) for item in request.get("meta") or []]),
        },
        context=WRITE_INPUT,
    )
    header_text = writer.format_transaction(header)
    # The lines the grammar reads: `.5 USD`, `{.5 USD}` and `@ .5 USD` read as
    # 0.5, as every other `bea add` amount does (w1/347), and U+2212 as `-`, as
    # `bea import` reads it (w1/397). Messages quote what was typed.
    lines = [grammar_spelling(posting) for posting in postings]
    text = header_text + "".join(f"  {item.strip()}\n" for item in lines)
    entries, errors, _ = parse_exact(text)
    # Root names are ledger options. The full candidate validation below
    # checks them in that context; this standalone parse only checks syntax.
    errors = without_root_name_errors(errors)
    if errors or len(entries) != 1 or not isinstance(entries[0], Transaction):
        details = []
        ledger = _LedgerCurrencies(file)

        def reads(posting: str) -> bool:
            """Whether one posting, as typed, parses on its own."""
            alone = f"2000-01-01 *\n  {grammar_spelling(posting).strip()}\n"
            return not without_root_name_errors(parse_exact(alone)[1])

        # Lines as the lexer counts them, on `\n` alone: a U+2028 in the
        # narration made `splitlines` count one more header line (w5/486).
        header_lines = header_text.count("\n")
        for error in errors:
            line = error.source.get("lineno", 0)
            # A missing closing token is noticed at the end of its line, and
            # Beancount reports that EOL on the next one: the blame moved one
            # posting down, or off the last one onto the header (w5/486).
            if "unexpected EOL" in error.message:
                line -= 1
            posting_number = line - header_lines
            blamed = 0 < posting_number <= len(postings)
            location = f"--posting {posting_number}" if blamed else "Transaction options"
            scope = postings[posting_number - 1] if blamed else ""
            readable = readable_parser_message(
                error.message,
                text=scope,
                reads=reads,
                operating=ledger.operating,
                bare=functools.partial(ledger.bare, scope),
            )
            if readable.startswith(STRAY_COMMA):
                # `-p 'Expenses:Food 10 USD, Assets:Checking'` is two postings in one flag (w1/370).
                readable += " Give each posting its own --posting."
            if readable.startswith(uncosted_legs.COST_AND_PRICE_CURRENCIES) and blamed and len(entries) == 1:
                # A sale's cost is its lot's, so the price is the one to change (w1/707).
                sold = next((leg for leg in entries[0].postings if (leg.meta or {}).get("lineno") == line), None)
                if sold is not None and (advice := ledger.foreign_price(sold, entries[0].date)) is not None:
                    readable += f". {advice}"
            detail = f"{location}: {readable}"
            # `12,50 €` is refused for its comma and its sign, both answered by one advice (w1/603).
            if detail not in details:
                details.append(detail)
        if details and all(detail.startswith("Transaction options:") for detail in details):
            message = _HEADER_ERROR
        else:
            message = (
                "Invalid transaction options; use postings such as 'Assets:Checking -30 USD'. Nothing was written."
            )
        raise protocol.UsageError(message, details=details)
    entry = entries[0]
    for number, posting in enumerate(entry.postings, start=1):
        try:
            typed = postings[number - 1] if number <= len(postings) else posting.account
            line = lines[number - 1] if number <= len(postings) else typed
            refuse_repeating_posting(f"--posting {number} {typed!r}", posting, line)
        except ValueError as exc:
            raise protocol.UsageError(f"{exc} Nothing was written.") from None
        if managed_load.zero_units_at_total_cost(posting):
            # Booking divides the total by the units, and raised (w5/538).
            raise protocol.UsageError(f"--posting {number} {managed_load.ZERO_UNITS_TOTAL_COST} Nothing was written.")
        tail = managed_load.elided_units_zero_rate_tail(posting)
        if tail is not None:
            # Booking cannot infer the elided units from a zero rate, and
            # died naming no posting (w5/732).
            raise protocol.UsageError(f"--posting {number} {tail} Nothing was written.")
    # The ledger loads NFC-normalized; the parsed postings must match it before
    # currency inference compares them against the opened accounts below.
    entry = entry._replace(postings=[posting._replace(account=_nfc(posting.account)) for posting in entry.postings])
    snapshot = None
    currencies: list[str] = []
    allowed: dict[str, list[str] | None] = {}
    raw_postings: Any = entry.postings
    if any(p.units is not MISSING and p.units.currency is MISSING for p in raw_postings):
        snapshot = write.LedgerSnapshot.capture(file)
        existing, _, options = managed_load.load_file(file)
        currencies = checked_operating_currencies(options)
        # Distinct symbols: an `open ... USD, USD` already in a native file
        # allows one commodity, not two choices (w5/959).
        allowed = {e.account: list(dict.fromkeys(e.currencies or [])) for e in existing if isinstance(e, Open)}
    normalized = []
    elided = 0
    # Postings whose currency fell back to the operating currency, with what
    # the account allows: validation hints name them when a guessed currency
    # causes the failure, instead of advising an exchange never made (w5/804).
    # A forced single-currency default is not a guess and stays out.
    operating_defaults: dict[int, list[str] | None] = {}
    for number, posting in enumerate(entry.postings, start=1):
        _refuse_missing_price(lines, number, posting)
        # Beancount annotates booked postings; the parser also returns MISSING.
        units: Any = posting.units
        if units is MISSING or units.number is MISSING:
            elided += 1
        if units is not MISSING and units.currency is MISSING:
            choices = allowed.get(posting.account) or []
            from_operating = False
            if len(choices) != 1 and len(currencies) == 1 and (not choices or currencies[0] in choices):
                choices = currencies
                from_operating = True
            if len(choices) != 1:
                raise protocol.UsageError(
                    f"Currency is ambiguous for {posting.account}; specify NUMBER CURRENCY explicitly.",
                    details=write.root_ledger_hints(file),
                )
            # A commodity held at a cost in itself, or priced in itself, is
            # never what was meant: `3 {80 USD}` forgot its commodity, and
            # defaulting it wrote three dollars held at eighty dollars each,
            # exit 0 and a passing check (w5/098). A default that differs from
            # the rate's currency — an account opened for HOOL alone — stands.
            # A rate that names no currency cannot prove it differs: `3 {80}` and
            # `3 {}` defaulted the same silent way, and a price beside a cost
            # was never consulted at all (w5/800).
            rate_currencies = [
                getattr(rate, "currency", None) for rate in (posting.cost, posting.price) if rate is not None
            ]
            if rate_currencies and any(
                currency is MISSING or currency is None or currency == choices[0] for currency in rate_currencies
            ):
                if any(currency == choices[0] for currency in rate_currencies):
                    given = (
                        f"gives a cost or price in {choices[0]} but no commodity, and "
                        f"{posting.account} would default to {choices[0]} itself."
                    )
                else:
                    given = (
                        "gives a cost or price with no currency but no commodity, and "
                        f"{posting.account} would default to {choices[0]}."
                    )
                raise protocol.UsageError(
                    f"--posting {number} {given} Name the commodity: "
                    f"'{posting.account} NUMBER COMMODITY {{…}}' or '… NUMBER COMMODITY @ …'. Nothing was written."
                )
            units = units._replace(currency=choices[0])
            if from_operating:
                operating_defaults[number] = allowed.get(posting.account) or None
        # After the units are settled, so a missing commodity is named before a
        # missing total currency on a doubly bare posting (w5/800 keeps `3 {{240}}`).
        _refuse_currency_less_total(number, posting)
        # A typed commodity is judged too, not only a defaulted one (w1/278).
        self_rate = managed_load.self_rate_tail(posting._replace(units=units))
        if self_rate is not None:
            raise protocol.UsageError(f"--posting {number} {self_rate} Nothing was written.")
        # Parsed postings keep the input order, so the raw line with the `@@`
        # spelling sits at the same index; incomplete prices raised above.
        meta: dict[str, Any] = {}
        if number <= len(postings):
            total = _total_price(lines[number - 1])
            if total is not None:
                meta[writer.TOTAL_PRICE_META] = total
        normalized.append(posting._replace(units=units, meta=meta))
    if elided > 1:
        raise protocol.UsageError(_ONE_ELIDED)
    # A sale typed with its price but not its lot nets to zero beside an
    # amount-less gains leg. Whether it sells a lot is the ledger's to say, so
    # with such a leg that refusal waits for the rendered text (w1/437), and
    # so does one typed beside units that pay for others quoted in them (w1/703).
    # So does a purchase, which may close a short (w1/792).
    zero_net = elided == 1 and _inferred_leg_is_zero(normalized)
    gives_up = any(_sells_for_price(posting) for posting in normalized) or _pays_in_kind(normalized)
    if zero_net and not (
        gives_up or any(_trades_at_price(posting) or _prices_a_lot(posting) for posting in normalized)
    ):
        raise protocol.UsageError(f"{_ZERO_NET_INFERRED} Nothing was written.")
    entry = entry._replace(postings=normalized, meta=write.metadata_for_write(entry.meta))
    # The answer below is built from this entry, so it is normalized first:
    # reporting the raw label while the file holds the escaped one cannot be
    # fed back (w5/733). Rendering normalizes again, harmlessly.
    entry = writer.normalize_entry_strings(entry)
    rendered = writer.format_entry(entry)
    totals = [(posting.meta or {}).get(writer.TOTAL_PRICE_META) for posting in entry.postings]
    # The `@@` stash served the render; the JSON answer must not carry it.
    # Normalized posting metas hold nothing else, so they go back to empty.
    entry = entry._replace(postings=[posting._replace(meta={}) for posting in entry.postings])
    # Encode the answer before the write, never after: the envelope is built
    # once this function returns, and a value it could not encode used to fail
    # with the directive already appended, so every retry appended another copy.
    answered = entry._replace(
        postings=writer.with_inferred_parts(entry.postings, plain=False), meta=metadata_to_json(entry.meta)
    )
    directive = protocol.jsonable(answered)
    # A `@@` total is reported as the bulk schema's `price_total`, not as the
    # divided unit price, so feeding the answer back writes the same `@@`.
    for posting, total in zip(directive["postings"], totals, strict=True):
        posting["price_total"] = None if total is None else protocol.jsonable(total)
        if total is not None:
            posting["price"] = None
    if zero_net:
        try:
            commit.validate_append(file, [rendered], allow_errors=allow_errors, into=into, snapshot=snapshot)
        except uncosted_legs.UncostedLegRejected as refused:
            if any(_outranks_zero_net(leg, gives_up) for leg in refused.legs):
                raise _uncosted_refusal(refused) from None
        except protocol.LedgerError:
            pass
        raise protocol.UsageError(f"{_ZERO_NET_INFERRED} Nothing was written.")
    rounded: list[tuple[int, str]] = []
    try:
        warnings = commit.append(
            file,
            [rendered],
            allow_errors=allow_errors,
            into=into,
            snapshot=snapshot,
            operating_defaults=operating_defaults,
            rounded=rounded,
        )
    except added_costs.SelfCostRejected as refused:
        # `{}` on a deposit books as a lot costed in the units' own commodity,
        # the posting the typed `{USD}` above is refused for (w1/355).
        first = refused.refused[0]
        raise protocol.UsageError(f"--posting {first.number} {first.tail} Nothing was written.") from None
    except added_costs.LateLotRejected as refused:
        # `{100 USD, 2026-06-01}` on a 2025 purchase: a sale before that day
        # reported a negative holding period (w1/549).
        late = refused.late[0]
        typed = postings[late.number - 1] if late.number <= len(postings) else late.account
        raise protocol.UsageError(
            f"--posting {late.number} {typed!r} {late.tail} {late.hint} Nothing was written."
        ) from None
    except lot_moves.UndatedMoveRejected as refused:
        # `-10 VTI {}` beside `10 VTI {}`: booking dated the moved lot the
        # transfer's day, and a later sale's holding period with it (w1/555).
        move = refused.moves[0]
        typed = postings[move.number - 1] if move.number <= len(postings) else move.account
        raise protocol.UsageError(f"--posting {move.number} {typed!r} {refused.advice} Nothing was written.") from None
    except uncosted_legs.UncostedLegRejected as refused:
        raise _uncosted_refusal(refused) from None
    except added_costs.CurrencyLessCostRejected as refused:
        # `{250.00}` on a first purchase beside a leg with no amount: booking
        # found no currency and upstream said only "Failed to categorize" (w1/637).
        bare = refused.costs[0]
        raise protocol.UsageError(f"--posting {bare.number}: {bare.tail} Nothing was written.") from None
    except added_costs.LotCurrencyRejected as refused:
        # `-10 VTI {2025-01-10}` beside another such lot, in an account that also holds a fund bought in
        # another currency: booking found no currency and upstream said only "Failed to categorize" (w1/698).
        number = refused.transactions[0][0].number
        raise protocol.UsageError(f"--posting {number}: {refused.advice} Nothing was written.") from None
    return {
        "written": 1,
        "directive": directive,
        "entry": rendered,
        "warnings": [*warnings, *(note for _, note in rounded)],
        "target": str(write.destination(file, into)),
    }


_ZERO_NET_INFERRED = (
    "Refusing a zero-net transaction with an inferred balancing posting; "
    "Beancount drops that leg from list/query. Supply an explicit amount "
    "(for example 'Assets:Cash 0 USD') or use nonzero postings."
)
_ONE_ELIDED = "Only one posting may omit its amount; supply amounts for the other postings."


def _trades_at_price(posting: Any) -> bool:
    """Whether a parsed leg gives or takes units at a price with no cost."""
    number = getattr(posting.units, "number", None)
    return posting.cost is None and posting.price is not None and isinstance(number, Decimal)


def _prices_a_lot(posting: Any) -> bool:
    """Whether a leg, parsed or a bulk row's, has a cost and a price: a lot that cost nothing can still have a gain
    that no other leg takes (w1/799)."""
    return posting.cost is not None and bool(posting.price or getattr(posting, "price_total", None))


def _sells_for_price(posting: Any) -> bool:
    """Whether a parsed leg takes units away at a price with no cost: a sale, if its account holds lots (w1/437)."""
    return _trades_at_price(posting) and posting.units.number < 0


def _pays_in_kind(postings: Iterable[Any]) -> bool:
    """Whether a leg gives up units, with no cost or price, that another leg is priced or costed in (w1/703).

    `-0.1 BTC` beside `2 ETH @ 0.05 BTC` gives up a lot when its account holds
    BTC at cost. `postings` are parsed legs, or a bulk row's.
    """
    legs = [
        (posting.units, [posting.cost, posting.price, getattr(posting, "price_total", None)]) for posting in postings
    ]
    quoted = {getattr(rate, "currency", None) for _, rates in legs for rate in rates}
    return any(
        not any(rates)
        and isinstance(number := getattr(units, "number", None), Decimal)
        and number < 0
        and units.currency in quoted
        for units, rates in legs
    )


def _outranks_zero_net(leg: uncosted_legs.UncostedLeg, gives_up: bool) -> bool:
    """Whether a zero-net entry is told of `leg` instead: a lot given up, whose gain it lacks, or a price alone.

    A purchase quoted in the units received has no gain to balance, so it
    keeps the zero-net refusal, as one priced the usual way does (w1/706).
    `gives_up` says that the entry has a leg which may sell a lot. In any
    other, only a short closed at a price (w1/792), or a lot that cost nothing
    (w1/799), has a gain to take.
    """
    return leg.short or leg.gain or (gives_up and (leg.sale or leg.priced))


def _uncosted_refusal(refused: uncosted_legs.UncostedLegRejected) -> protocol.UsageError:
    """A single add's refusal of a sale priced without its lot (w1/437) or a purchase without its cost (w1/440).

    It names the posting and the form that books against the lot. The legs
    of a spread closed in one entry are all named where one covers a short,
    since what is left would be refused next (w1/792).
    """
    first = refused.legs[0]
    said = f"--posting {first.number} {shlex.quote(first.leg)} {first.tail}"
    if first.more:
        # Commands to paste follow, each on a line of its own (w1/762).
        return protocol.UsageError(f"{said} Nothing was written. {first.hint}", details=list(first.more))
    others = refused.legs[1:] if any(leg.short for leg in refused.legs) else []
    details = [
        f"--posting {leg.number} {shlex.quote(leg.leg)} {leg.tail} {' '.join([leg.hint, *leg.more])}" for leg in others
    ]
    return protocol.UsageError(f"{said} {first.hint} Nothing was written.", details=details)


def _amountless_postings(directive: Any) -> int:
    """Postings whose number booking must infer: no units, or a null or `inferred` number (w5/801, w5/1018)."""
    return sum(1 for posting in directive.postings if posting.units is None or posting.units.left_open)


def _directive_infers_zero(directive: Any) -> bool:
    """`_inferred_leg_is_zero` for a bulk row, which arrives as a model.

    The row is judged on the text it would be written as, parsed the way the
    ledger will read it; a `price_total` rides along as the exact `@@` total.
    """
    from beancount.core.amount import Amount as BcAmount
    from beancount.core.data import Transaction
    from beancount.parser import parser

    if _amountless_postings(directive) != 1:
        return False
    entries, errors, _ = parser.parse_string(writer.format_transaction(directive))
    # Renamed roots read as invalid here, which used to skip this guard entirely.
    errors = without_root_name_errors(errors)
    if errors or len(entries) != 1 or not isinstance(entries[0], Transaction):
        return False  # Ledger validation reports what is wrong with it.
    parsed = []
    if len(entries[0].postings) != len(directive.postings):
        return False
    for posting, source in zip(entries[0].postings, directive.postings, strict=True):
        total = source.price_total
        meta = {writer.TOTAL_PRICE_META: BcAmount(total.number, total.currency)} if total else {}
        parsed.append(posting._replace(meta=meta))
    return _inferred_leg_is_zero(parsed)


def _inferred_leg_is_zero(postings: list[Any]) -> bool:
    """Whether the one amount-less posting would be inferred as zero.

    Beancount balances a transaction by *weight* — a posting's cost when it
    has one, else its price, else its units — and an inferred leg of zero
    weight is dropped on read. Summing raw units instead cancelled a sale
    against a repurchase (`-1 HOOL {50 USD} @ 60 USD`, `1 HOOL {60 USD}`)
    whose weights leave a 10 USD gain to infer.

    A weight that is only known after booking — an empty `{}` reducing an
    existing lot — makes the answer unknowable here, so the guard stands
    aside and ordinary ledger validation decides.
    """
    from collections import defaultdict

    from beancount.core.number import MISSING

    weights: dict[str, Decimal] = defaultdict(lambda: Decimal(0))
    for posting in postings:
        units = posting.units
        if units is MISSING or units.number is MISSING:
            continue
        cost, price = posting.cost, posting.price
        if cost is not None:
            per = None if cost.number_per is MISSING else cost.number_per
            # A total left for booking to interpolate (`{100 # USD}`) is known
            # only after it: calling copy_sign on the MISSING sentinel crashed
            # (w5/803). An empty `{# USD}` then reads as per-None-plus-total-None,
            # which the guard below already stands aside for.
            total = None if cost.number_total is MISSING else cost.number_total
            if cost.currency is MISSING or (per is None and total is None):
                return False
            weight = units.number * (per or 0)
            if total is not None:
                weight += total.copy_sign(units.number)
            weights[cost.currency] += weight
        elif price is not None:
            total = posting.meta.get(writer.TOTAL_PRICE_META) if posting.meta else None
            if total is not None:
                weights[total.currency] += total.number.copy_sign(units.number)
            else:
                weights[price.currency] += units.number * price.number
        else:
            weights[units.currency] += units.number
    # No posting with an amount leaves nothing to balance against, so the lone
    # amount-less leg is inferred as zero as well (w5/186).
    return all(weight == 0 for weight in weights.values())


def _total_price(posting_text: str) -> Any | None:
    """The `@@` total from a raw posting line, or None without one.

    The parser has already validated the line, so a total that cannot be
    read here means the split misread the text — never a user error — and
    the posting falls back to its parsed unit price. The rendered candidate
    is fully revalidated before anything is written, so a misread could only
    ever refuse a valid line, never corrupt one.
    """
    from beancount.core.amount import Amount as BcAmount

    from bea_engine.amounts import split_total_price

    total = split_total_price(posting_text)
    if total is None:
        return None
    return BcAmount(*total)


def _refuse_missing_price(postings: list[str], number: int, posting: Any) -> None:
    """A bare `@` or `@@` names its missing part and the accepted syntax.

    The parser accepts an incomplete price and marks the absent part with the
    MISSING sentinel, which the writer would otherwise stringify into the
    ledger text as `<class 'beancount.core.number.MISSING'>` — so the mistake
    is refused here, before anything is rendered or written. Incomplete costs
    need no such guard: the printer renders a partial `{…}` back verbatim and
    the loader reports the booking failure readably.
    """
    from beancount.core.number import MISSING

    from bea_engine import protocol

    price = posting.price
    number_missing = price is MISSING or getattr(price, "number", None) is MISSING
    currency_missing = price is MISSING or getattr(price, "currency", None) is MISSING
    if not (number_missing or currency_missing):
        return
    text = postings[number - 1] if 0 < number <= len(postings) else ""
    marker = "@@" if "@@" in text else "@"
    total = "total " if marker == "@@" else ""
    if number_missing and currency_missing:
        need = f"the {total}price after {marker} is missing"
    elif number_missing:
        need = f"the {total}price after {marker} needs a number"
    else:
        need = f"the {total}price after {marker} needs a currency"
    example = f"'{posting.account} 10 HOOL {marker} 5.00 USD'"
    raise protocol.UsageError(f"--posting {number}: {need}: write {example}. Nothing was written.")


def _refuse_currency_less_total(number: int, posting: Any) -> None:
    """A total cost without a currency names the missing part (w5/805).

    `{{240}}` parses, but the writer renders it as `{0 # 240}`, which needs a
    currency and failed as "a value that is not one token". Bulk already
    refuses the same shape ("a total cost needs currency", w5/384); the flag
    path refuses it here, before anything is rendered or written. An
    interpolated total (`{100 # USD}`) is not a total cost and passes through,
    as does a per-unit cost without a currency (`{80}`): booking gives that
    the currency the other postings or the account's lots are in, and a write
    where it finds none is refused naming the cost as this one is
    (`CurrencyLessCostRejected`, w1/637).
    """
    from beancount.core.number import MISSING

    from bea_engine import protocol

    cost = posting.cost
    if cost is None or cost.number_total is None or cost.number_total is MISSING:
        return
    if cost.currency is not MISSING:
        return
    total = format(cost.number_total, "f")
    example = "'{{" + total + " USD}}'"
    raise protocol.UsageError(
        f"--posting {number}: the total cost {total} has no currency; a total cost needs one "
        f"(for example {example}). Nothing was written."
    )


def _nfc(text: str) -> str:
    """One spelling for canonically equivalent input, matching the loaded ledger."""
    return unicodedata.normalize("NFC", text)


_PLAIN_NUMBER = r"-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?"
_META_DATE = r"[0-9]{4}[-/][0-9]{1,2}[-/][0-9]{1,2}"


def _is_typed_literal(raw: str, value: Any) -> bool:
    """Whether unquoted `raw` is, in full, one literal of the kind Beancount read it as.

    The metadata grammar evaluates arithmetic (`555-1234`, `1/3`), `Decimal`
    drops a zero-padded code's zeros (`02134`), a `,` is a digit separator,
    `5USD` lexes as an amount and everything after `;` is a comment. Each of
    those parses cleanly into a value nobody typed.
    """
    from beancount.core.amount import Amount

    if isinstance(value, bool):
        return raw.lower() in {"true", "false"}
    if isinstance(value, Decimal):
        return re.fullmatch(_PLAIN_NUMBER, raw) is not None
    if isinstance(value, Amount):
        match = re.fullmatch(rf"{_PLAIN_NUMBER}[ \t]+(\S+)", raw)
        return match is not None and match.group(1) == value.currency
    if isinstance(value, datetime.date):
        return re.fullmatch(_META_DATE, raw) is not None
    return False


def _may_be_typed(raw: str) -> bool:
    """Whether `raw` has the shape of a value whose reading is Beancount's to give.

    Everything else is stored as the text typed whatever the grammar makes of
    it, so it is never handed over: upstream's parser segfaults evaluating a
    zero divisor, and the cheque number `1045/0` took the engine down with
    "the outcome is unknown" (w5/272).
    """
    from beancount.core.amount import CURRENCY_RE

    if raw.startswith('"') or raw.lower() in {"true", "false"}:
        return True
    if re.fullmatch(rf"{_PLAIN_NUMBER}|{_META_DATE}", raw):
        return True
    amount = re.fullmatch(rf"{_PLAIN_NUMBER}[ \t]+(\S+)", raw)
    return amount is not None and re.fullmatch(CURRENCY_RE, amount.group(1)) is not None


def _parse_metadata(items: list[str]) -> dict[str, Any]:
    """`key:value` pairs, with native typed values read by Beancount's own parser."""
    from beancount.core.data import Transaction
    from beancount.parser import parser

    metadata: dict[str, Any] = {}
    for item in items:
        key, separator, raw = item.partition(":")
        key, raw = key.strip(), single_line(raw).strip()
        if not separator:
            raise protocol.UsageError(
                "Each --meta must be 'key:value', such as 'receipt:IMG_1234.jpg'; use '\"\"' for empty text."
            )
        if not re.fullmatch(r"[a-z][A-Za-z0-9_-]*", key):
            raise protocol.UsageError(
                f"Invalid --meta key {key!r}; keys must match [a-z][A-Za-z0-9_-]* (start with a lowercase letter)."
            )
        if key in {"filename", "lineno"}:
            raise protocol.UsageError(
                f"Metadata key {key!r} is reserved for Beancount source location; choose another key."
            )
        if not raw:
            raise protocol.UsageError(
                "Each --meta must be 'key:value', such as 'receipt:IMG_1234.jpg'; use '\"\"' for empty text."
            )
        if len(key) < 2:
            raise protocol.UsageError(
                f"Invalid --meta key {key!r}; Beancount metadata keys need at least two characters "
                f"(for example 'id:3' or 'n{key}:3')."
            )
        if key in metadata:
            raise protocol.UsageError(f"Metadata key {key!r} was supplied more than once; use one --meta per key.")
        # Beancount booleans are TRUE/FALSE; accept the usual spellings so
        # `--meta cleared:true` matches bulk JSON bool meta instead of quoting.
        parsed_raw = raw.upper() if raw.lower() in {"true", "false"} else raw
        if not _may_be_typed(raw):
            # Text either way; the stand-in still lets Beancount judge the key.
            parsed_raw = '"x"'
        entries, errors, _ = parse_exact(f'2000-01-01 * ""\n  {key}: {parsed_raw}\n')
        errors = without_root_name_errors(errors)
        if raw.startswith('"') and not re.fullmatch(r'"((?:[^"\\]|\\.)*)"', raw):
            # A quoted literal followed by more text: the parser reads `; …`
            # as a comment and C-escapes the quotes' content, so keeping its
            # value stores text nobody typed (w5/727).
            match = re.match(r'"(?:[^"\\]|\\.)*"', raw)
            if match is None:
                raise protocol.UsageError(
                    f"Invalid --meta {key!r}; close the quoted string or supply a bare value such as '{key}:hello'.",
                    details=[str(error.message) for error in errors],
                )
            extra = raw[match.end() :].strip()
            raise protocol.UsageError(
                f"Invalid --meta {key!r}; the quoted string is closed but {extra!r} follows it. "
                "Remove the extra text, or store the value unquoted.",
            )
        if not errors and len(entries) == 1 and isinstance(entries[0], Transaction) and key in entries[0].meta:
            value = entries[0].meta[key]
            # Only the documented kinds keep the parser's reading. Unquoted
            # text the lexer happens to recognize — `#1042` as a tag, `NULL`,
            # an account — is still the text that was typed: taking the parsed
            # value dropped the `#` from a check number (w5/082).
            # The same holds for a value the grammar had to compute, normalize
            # or cut short to get there (w5/128): `2024-001` is not 2023.
            if literal := re.fullmatch(r'"((?:[^"\\]|\\.)*)"', raw):
                # One whole quoted literal is the text between its quotes.
                # The lexer's C-style escapes turned the `\t`, `\n` and `\f`
                # of a Windows path into control characters and dropped every
                # other backslash (w5/232); only `\"` and `\\` are escapes.
                metadata[key] = re.sub(r'\\(["\\])', r"\1", literal.group(1))
            else:
                metadata[key] = value if _is_typed_literal(raw, value) else raw
        elif errors and (key_errors := parser.parse_string(f'2000-01-01 * ""\n  {key}: "x"\n')[1]):
            # Judged on the key alone, with a value that cannot fail: testing
            # for `key:` inside the message blamed the key `name` for any
            # value Beancount reported as an "Invalid account name: …".
            raise protocol.UsageError(
                f"Invalid --meta key {key!r}; Beancount rejected it ({key_errors[0].message}).",
                details=[str(error.message) for error in key_errors],
            )
        elif raw.startswith('"'):
            # A whole literal the parser still rejects, such as an escape it
            # cannot read; every other quoted shape refused above (w5/727).
            raise protocol.UsageError(
                f"Invalid --meta {key!r}; close the quoted string or supply a bare value such as '{key}:hello'.",
                details=[str(error.message) for error in errors],
            )
        elif re.fullmatch(_META_DATE, raw):
            # Beancount's date grammar: a slash or unpadded spelling of an
            # impossible day used to fall through and be stored as text.
            raise protocol.UsageError(
                f"Invalid --meta date for {key!r}: {raw!r} is not a valid calendar date. "
                "Use YYYY-MM-DD (for example 2020-01-15). Nothing was written."
            )
        else:
            metadata[key] = raw
    return metadata


# --------------------------------------------------------------------------- #
# transactions — a batch that is validated whole before anything is written
# --------------------------------------------------------------------------- #


_TAGGED_META_KEYS = {
    "number": {"kind", "value"},
    "date": {"kind", "value"},
    "amount": {"kind", "number", "currency"},
}

_META_VALUE_HELP = (
    'use text, a boolean, a whole number, or a tagged object such as {"kind":"number","value":"1.25"}, '
    '{"kind":"date","value":"2026-08-03"} or {"kind":"amount","number":"5.25","currency":"USD"}.'
)


def _untagged_float_problem(value: float | JsonFloat) -> str:
    """Why an untagged JSON float is no metadata value, and the tagged number to send.

    The tagged number is `exact_decimal_form`, the one `decimal_string_hint`
    names, so the tagged path accepts it on the next run (w1/346).
    """
    if isinstance(value, float) and not math.isfinite(value):
        return f"{value!r} is not a finite number, so it has no decimal form; send it as text or leave it out."
    literal = value.literal if isinstance(value, JsonFloat) else repr(value)
    refused = f"JSON float {literal} cannot represent a decimal exactly."
    exact = exact_decimal_form(value)
    if exact is None:
        return f"{refused} {TOO_LONG_FOR_BEANCOUNT}; send it as text or leave it out."
    return f'{refused} Send a tagged number instead, such as {{"kind":"number","value":"{exact}"}}.'


def _bulk_meta_problems(location: str, meta: dict[str, Any]) -> list[str]:
    """Each bulk metadata value Beancount cannot write as asked, as `location.key: reason`.

    Write input only — listings convert loaded metadata without this check.
    Reserved source-location keys used to be dropped silently, and a value the
    printer cannot render (an array) escaped per-row handling, aborting the
    whole batch with no row number even under `--partial`. A key outside
    Beancount's grammar did the same when the batch was read back (w5/129).
    """
    problems = []
    for key, value in meta.items():
        path = f"{location}.{key}"
        if key in {"filename", "lineno"}:
            problems.append(
                f"{path}: Metadata key {key!r} is reserved for Beancount source location; choose another key."
            )
            continue
        if not re.fullmatch(r"[a-z][A-Za-z0-9_-]+", key):
            # `--meta`'s rule. The printer renders any key, so a bad one only
            # failed when the batch was read back — a usage error naming no
            # row, even under `--partial` — and a `__` key was dropped silently.
            problems.append(
                f"{path}: Invalid metadata key {key!r}; keys must match [a-z][A-Za-z0-9_-]+ "
                "(start with a lowercase letter, at least two characters)."
            )
            continue
        if isinstance(value, dict):
            kind = value.get("kind")
            expected = _TAGGED_META_KEYS.get(kind) if isinstance(kind, str) else None
            if expected is None:
                problems.append(f"{path}: Unsupported metadata value; {_META_VALUE_HELP}")
                continue
            if set(value) != expected:
                keys = ", ".join(sorted(expected))
                problems.append(f"{path}: A {kind!r} metadata object takes exactly the keys {keys}.")
                continue
            currency = value.get("currency")
            if kind == "amount" and not (isinstance(currency, str) and is_commodity(currency)):
                # Printed bare, so `usd` only failed on read-back and a
                # non-string tripped an assertion in Beancount (w5/184).
                problems.append(
                    f"{path}: Invalid 'amount' metadata for {key!r}: currency must be one commodity "
                    f"such as 'USD'; got {currency!r}."
                )
                continue
            number = value.get("value" if kind == "number" else "number")
            if kind != "date" and isinstance(number, str):
                # Amounts' spelling rule: `Decimal()` alone reads `1_000`, `1e3`
                # and non-ASCII digits that no other write path accepts.
                try:
                    parse_decimal_number(number, grouping=False)
                except ValueError:
                    problems.append(
                        f"{path}: Invalid {kind!r} metadata for {key!r}: expected a decimal string with "
                        f"ASCII digits and no exponent or underscores, such as '1.25'; got {number!r}."
                    )
                    continue
        elif isinstance(value, (float, JsonFloat)):
            # Written through `Decimal(str(value))` (w3-routine/230), a float recorded
            # its binary value: 12345678901234567890.123 became
            # 12345678901234567000, and 0.3-style values kept their noise
            # (w5/420). A JSON integer is exact and stays accepted.
            problems.append(f"{path}: {_untagged_float_problem(value)}")
            continue
        elif value is not None and not isinstance(value, str | bool | int):
            problems.append(f"{path}: Unsupported metadata value of type {type(value).__name__}; {_META_VALUE_HELP}")
            continue
        try:
            write.metadata_for_write({key: value})
        except protocol.LedgerError as exc:
            problems.append(f"{path}: {exc}")
    return problems


_SURROGATE = re.compile(r"[\ud800-\udfff]")


def _surrogate_problems(value: Any, path: str = "") -> list[str]:
    """Each string in a bulk row holding half a surrogate pair, as `field.path: reason`.

    JSON may spell a lone `\\ud83d` — what a tool leaves when it cuts text in
    the middle of an emoji — and the parser keeps it, but no UTF-8 file can
    hold one. It used to reach the first encode of the staged batch, a raw
    codec error that named no row and wrote nothing even under `--partial`.
    """

    def escaped(text: str) -> str:
        return _SURROGATE.sub(lambda match: f"\\u{ord(match[0]):04x}", text)

    if isinstance(value, str):
        found = _SURROGATE.search(value)
        if found is None:
            return []
        return [
            f"{path or 'transaction'}: Text holds an unpaired surrogate (\\u{ord(found[0]):04x}), usually half "
            "of a cut-off emoji, which cannot be written as UTF-8; send the whole character or remove it."
        ]
    if isinstance(value, dict):
        problems = []
        for key, item in value.items():
            name = str(key)
            here = f"{path}.{escaped(name)}" if path else escaped(name)
            if _SURROGATE.search(name):
                problems.extend(_surrogate_problems(name, f"{here} (key)"))
            problems.extend(_surrogate_problems(item, here))
        return problems
    if isinstance(value, list):
        return [
            problem
            for n, item in enumerate(value)
            for problem in _surrogate_problems(item, f"{path}.{n}" if path else str(n))
        ]
    return []


def _transactions(
    file: Path, request: dict[str, Any], *, into: Path | None, allow_errors: bool, strict_read: bool
) -> dict[str, Any]:
    del strict_read
    from pydantic import ValidationError

    from bea_engine.ledger.models import WRITE_INPUT, TransactionDirective

    rows = list(request.get("rows") or [])
    partial = bool(request.get("partial"))
    # A currency sign in an `amount` is named with the ledger's operating
    # currency when it may stand for it (w1/602); read only if one is.
    ledger = _LedgerCurrencies(file)
    context = {**WRITE_INPUT, "operating": ledger.operating}

    valid: list[tuple[int, Any]] = []
    rejected: list[str] = []
    rejected_rows: list[int] = []
    for index, item in enumerate(rows):
        try:
            surrogates = _surrogate_problems(item)
        except RecursionError:
            # The frontend refuses this depth first; a direct engine caller
            # gets the same usage error rather than a bare RecursionError.
            raise protocol.UsageError(f"Row {index + 1} nests JSON too deeply; send a flat array of rows.") from None
        if surrogates:
            rejected.extend(f"Row {index + 1}, {problem}" for problem in surrogates)
            rejected_rows.append(index)
            continue
        try:
            directive = TransactionDirective.model_validate(item, context=context)
        except ValidationError as exc:
            for error in exc.errors(include_url=False, include_input=False):
                location = ".".join(str(part) for part in error["loc"]) or "transaction"
                message = error["msg"]
                if uncosted_legs.COST_AND_PRICE_CURRENCIES in message and (
                    advice := ledger.row_foreign_price(item, error["loc"])
                ):
                    message += f" {advice}"
                rejected.append(f"Row {index + 1}, {location}: {message}")
            rejected_rows.append(index)
            continue
        # Typed metadata is only converted when rendered; check it here so a
        # bad value (such as a JSON float) is refused per row, not mid-batch.
        meta_errors: list[str] = []
        for location, meta in [
            ("meta", directive.meta),
            *((f"postings.{n}.meta", p.meta) for n, p in enumerate(directive.postings)),
        ]:
            meta_errors.extend(f"Row {index + 1}, {problem}" for problem in _bulk_meta_problems(location, meta))
        # The schema takes any string for an account, and the printer writes
        # it bare: `expenses:food` or `Expenses:Food Court` only failed when
        # the batch was read back (w5/184). The root is the ledger's to judge.
        for n, posting in enumerate(directive.postings):
            try:
                parse_account(posting.account)
            except protocol.UsageError as exc:
                meta_errors.append(f"Row {index + 1}, postings.{n}.account: {exc}")
        if not meta_errors:
            # Every later step renders the row; a failure there would abort
            # the whole batch and ignore --partial, so it is judged here. So
            # would text that does not read back as one transaction — a
            # keyword for a currency, say — which no field check above names.
            try:
                problem = write.one_entry_problem(writer.format_transaction(directive))
            except (protocol.LedgerError, ValueError, TypeError) as exc:
                meta_errors.append(f"Row {index + 1}: {exc}")
            else:
                if problem is not None:
                    meta_errors.append(f"Row {index + 1}: This row {problem}")
        if meta_errors:
            rejected.extend(meta_errors)
            rejected_rows.append(index)
        else:
            valid.append((index, directive))

    if rejected:
        rejected.append(
            'Example posting: {"account":"Assets:Checking","amount":"-30 USD"}. '
            "Use bea add transactions --help for a complete row."
        )

    # The single add's lost-leg refusal holds for every row too: a zero
    # inferred posting would be written, then dropped by every read. So does
    # its one-elided-posting rule: two number-less legs each infer zero, a
    # ghost transaction the checks pass (w5/801).
    kept: list[tuple[int, Any]] = []
    # A zero-net row with a leg traded at a price alone, or with units that pay
    # for others quoted in them, waits for the ledger, which says whether that
    # leg gives up a lot, as the single add does (w1/437, w1/703), or closes a
    # short (w1/792).
    zero_net: set[int] = set()
    for index, directive in valid:
        if _amountless_postings(directive) > 1:
            rejected.append(f"Row {index + 1}: {_ONE_ELIDED}")
            rejected_rows.append(index)
        elif _directive_infers_zero(directive):
            if not (
                _priced_without_cost(directive)
                or _pays_in_kind(directive.postings)
                or any(map(_prices_a_lot, directive.postings))
            ):
                rejected.append(f"Row {index + 1}: {_ZERO_NET_INFERRED}")
                rejected_rows.append(index)
                continue
            zero_net.add(index)
            kept.append((index, directive))
        else:
            kept.append((index, directive))
    valid = kept
    # What the rows refused so far are told to take, which later loads leave to them (w1/775).
    told: list[lot_specs.ToldRow] = []
    misbooked, waiting = _misbooked_rows(file, valid, zero_net, allow_errors=allow_errors, into=into, told=told)
    for index in sorted(zero_net - set(misbooked)):
        misbooked[index] = [f"Row {index + 1}: {_ZERO_NET_INFERRED}"]
    ordered = None
    if waiting:
        ordered, waiting = _order_of_open_costs(
            [row for row in valid if row[0] in waiting or row[0] not in misbooked],
            waiting,
            file=file,
            allow_errors=allow_errors,
            into=into,
        )
        misbooked = {index: lines for index, lines in misbooked.items() if index not in waiting}
        told = [row for row in told if row.row - 1 not in waiting]
    if misbooked:
        for index in misbooked:
            rejected.extend(misbooked[index])
            rejected_rows.append(index)
        valid = [(index, directive) for index, directive in valid if index not in misbooked]

    if rejected and not partial:
        _refuse_rows(rejected, rejected_rows, len(rows), len(valid))

    # Validate the entire batch first: an earlier sale may depend on a buy that
    # appears later in the input. Partial recovery leaves out the rows that the
    # load names, then those that a load of the others does (`_left_out`).
    # Rows that book in input order keep it; only a sale with no position to
    # book against moves after its same-day purchase (w5/730).
    valid = ordered or _booking_order(valid, file=file, allow_errors=allow_errors, into=into)
    trials = _Trials(file, _row_texts(valid), allow_errors=allow_errors, into=into, told=told)
    batch_error = trials.batch()
    if isinstance(batch_error, uncosted_legs.UncostedLegRejected):
        # A leg with neither a cost nor a price that a leg left without an
        # amount balanced shows only in the loaded ledger, so the batch's own
        # load finds it; its row is named by posting as a priced one is
        # (w1/457), and the rest are judged without it.
        uncosted = _uncosted_rows(file, valid, batch_error.legs, into=into)
        if uncosted:
            for index in sorted(uncosted):
                rejected.extend(uncosted[index])
                rejected_rows.append(index)
            valid = [(index, directive) for index, directive in valid if index not in uncosted]
            if not partial:
                _refuse_rows(rejected, rejected_rows, len(rows), len(valid))
            told += batch_error.told
            trials = _Trials(file, _row_texts(valid), allow_errors=allow_errors, into=into, told=told)
            batch_error = trials.batch()
    unpriced = _lot_currency_rows(file, valid, batch_error, into=into) if batch_error is not None else {}
    numbers = [index + 1 for index, _ in valid]

    def described(refused: Mapping[int, list[str]]) -> dict[int, list[str]]:
        # Refused rows' detail lines: each posting's own where a cost needs a currency (w1/698).
        told = rows_told({numbers[number]: refused[number] for number in sorted(refused)})
        return {
            number: unpriced.get(number) or [f"Row {row}: {'; '.join(said)}", *edits]
            for number, (row, (said, edits)) in zip(sorted(refused), told.items(), strict=True)
        }

    if batch_error is not None:
        if not partial:
            message = str(batch_error)
            details = list(batch_error.details)
            result: dict[str, Any] = {
                "written": 0,
                "written_rows": [],
                "unwritten_rows": sorted(index for index, _ in valid),
            }
            # The rows to correct are named, whether or not others fail because
            # of them: the refusal left the user to bisect for the row (w5/337),
            # or gave a purchase's typo no row when a sale built on it (w1/767).
            apart = _told_apart(trials, batch_error)
            recoverable = 0 if _only_preexisting(batch_error) else None
            if apart is not None:
                details = [line for lines in described(apart.at_fault).values() for line in lines]
                details += [*apart.waiting_lines(numbers), *apart.elsewhere]
                result["rejected_rows"] = [valid[number][0] for number in sorted(apart.at_fault)]
                recoverable = apart.recoverable
            if recoverable:
                noun = "row" if recoverable == 1 else "rows"
                message = f"{message} Pass --partial to append the {recoverable} valid {noun}."
            elif recoverable is None and len(valid) > 1:
                message = f"{message} Pass --partial to append the rows that validate."
            raise protocol.LedgerError(
                message, details=details, ledger_errors=list(batch_error.ledger_errors), result=result
            ) from batch_error
        if _only_preexisting(batch_error):
            # The ledger refuses every write by itself; no row is the cause,
            # so the failure is reported once, as the ledger's (w5/725).
            rejected_rows.extend(index for index, _ in valid)
            raise protocol.LedgerError(
                str(batch_error),
                details=[*rejected, *batch_error.details],
                ledger_errors=list(batch_error.ledger_errors),
                result={
                    "written": 0,
                    "written_rows": [],
                    "rejected_rows": rejected_rows,
                },
            ) from batch_error
    if batch_error is not None or rejected_rows:
        # A row refused before the ledger was read buys or sells a lot as well, which others may need.
        unread = {-1 - index: rows[index] for index in rejected_rows}
        left_out = _left_out(trials, batch_error, unread)
        # Human labels count from 1, like the schema rejections above;
        # `rejected_rows` stays a zero-based index for scripts.
        for lines in described(left_out.at_fault).values():
            rejected.extend(lines)
        rejected.extend(left_out.waiting_lines({**dict(enumerate(numbers)), **{at: -at for at in unread}}))
        out = left_out.at_fault.keys() | left_out.waiting.keys()
        rejected_rows.extend(index for number, (index, _) in enumerate(valid) if number in out)
        valid = [row for number, row in enumerate(valid) if number not in out]

    noted: list[tuple[int, str]] = []
    warnings = commit.write_transactions(file, _row_texts(valid), allow_errors=allow_errors, into=into, noted=noted)
    target = str(write.destination(file, into))
    if noted:
        warnings = [*warnings, *_noted_rows(Path(target), valid, noted)]

    if rejected:
        count = len(rejected_rows)
        noun = "row was" if count == 1 else "rows were"
        raise protocol.LedgerError(
            f"Added {len(valid)} of {len(rows)} transactions; {count} {noun} rejected.",
            details=rejected,
            ledger_errors=warnings,
            result={
                "written": len(valid),
                "written_rows": sorted(index for index, _ in valid),
                "rejected_rows": rejected_rows,
            },
        )
    return {"written": len(valid), "rejected": [], "warnings": warnings, "target": target}


def _refuse_rows(rejected: list[str], rejected_rows: list[int], total: int, valid: int) -> NoReturn:
    """Refuse the whole batch for the rows already rejected, writing nothing."""
    # `--partial` only helps when some row passed; with none, the advice
    # would cost a round trip that writes nothing.
    remedy = (
        f"Fix them, or pass --partial to try appending schema-valid rows "
        f"(ledger validation may still reject some of the {valid})."
        if valid
        else "Fix them and retry."
    )
    raise protocol.LedgerError(
        f"{len(rejected_rows)} of {total} row(s) failed validation; nothing was written. {remedy}",
        details=rejected,
        result={"written": 0, "written_rows": [], "rejected_rows": rejected_rows},
    )


def _row_texts(rows: list[tuple[int, Any]]) -> list[str]:
    """Each row's text to append, which a row repeating it is told by its number (w1/716)."""
    return [
        refusals.RowText(writer.format_transaction(directive), f"row {index + 1} of this batch", "narration", "rows")
        for index, directive in rows
    ]


def _batch_refusal(
    file: Path,
    texts: list[str],
    *,
    allow_errors: bool,
    into: Path | None,
    inspect: proposal.Inspect | None = None,
    absent: Sequence[lot_specs.ToldRow] = (),
    imported: bool = False,
) -> protocol.LedgerError | None:
    """What the ledger refuses the batch for, or None when it validates; `inspect` is handed the load, and `absent` are
    the rows it leaves out that were refused before."""
    try:
        commit.validate_append(
            file, texts, allow_errors=allow_errors, into=into, inspect=inspect, absent=absent, imported=imported
        )
    except protocol.LedgerError as error:
        return error
    return None


def _batch_holdings(file: Path | None) -> list[Any]:
    """Ledger entries a bulk add's sales book against, or none when unreadable.

    A missing ledger holds no lots to match, so the reorder then behaves as
    it did before the gate (w5/543). A ledger that fails to load fails the
    batch's own validation next; the gate must not fail first (w5/730).
    """
    if file is None:
        return []
    from bea_engine import managed_load

    try:
        entries, _, _ = managed_load.load_file(file)
    except (OSError, ValueError):
        return []
    return entries


#: What an order is worth in which rows book that leave their lot open (`_order_of_open_costs`), counted in the rows
#: that the loads of the ledger append: some 100 loads of a day of ten rows, and one of a batch of a thousand.
_ROWS_FOR_OPEN_COSTS = 1000

#: The same of an order in which no row opens the lot that it should close (`_uncrossed`), where another one books.
_ROWS_FOR_UNCROSSED = 300


class _SearchedEnough(Exception):
    """An order needs more loads of the ledger than it is worth."""


def _order_of_open_costs(
    rows: list[tuple[int, Any]], waiting: set[int], *, file: Path, allow_errors: bool, into: Path | None
) -> tuple[list[tuple[int, Any]] | None, set[int]]:
    """An order of the rows in which those `waiting` for one book, or most of them, and which these are (w1/789).

    A `{}` finds other lots where its row stands elsewhere among those of its
    day: a split that a file lists below a later purchase finds two. So the
    refusal of the file's order is final only when no order books the row. A
    file that lists the newest row first is right turned around, so that is
    tried first: where several orders book, a `{}` sale of the day takes the
    lot that it took then. The search is bounded, since a row that no order
    books is to be refused as soon as one that is wrong in every order.
    Another row may still fail in the order returned, and is told so there.
    """

    def rank(verdict: _OrderVerdict) -> tuple[bool, bool, int]:
        return not verdict.settles, bool(verdict.crossed), verdict.refused

    # A row that fails holds up the others, so they are tried once more without it.
    for _ in range(2):
        judge = _order_judge(rows, file, allow_errors=allow_errors, into=into, most=_ROWS_FOR_OPEN_COSTS)
        ordered = _days_turned(rows)
        if not judge(ordered).settles or judge(ordered).crossed:
            with contextlib.suppress(_SearchedEnough):
                found = _booking_order(rows, file=file, allow_errors=allow_errors, into=into, known=judge)
                ordered = min(ordered, found, key=lambda order: rank(judge(order)))
        refused = waiting & judge(ordered).named
        if not refused:
            trials = _Trials(file, _row_texts(ordered), allow_errors=allow_errors, into=into)
            trials.batch()
            if trials.all is None or _shorted_at_open_cost(ordered, trials.all):
                break
            refused = _on_other_lots(ordered, waiting, trials.all)
            if not refused:
                return ordered, waiting
        rows = [row for row in rows if row[0] not in refused]
        waiting = waiting - refused
        if not waiting:
            break
    return None, set()


def _days_turned(rows: list[tuple[int, Any]]) -> list[tuple[int, Any]]:
    """The rows with those of each date in the reverse of their order, in the places that the date has."""
    days: dict[datetime.date, list[tuple[int, Any]]] = {}
    for row in rows:
        days.setdefault(row[1].date, []).append(row)
    return [days[directive.date].pop() for _, directive in rows]


def _shorted_at_open_cost(rows: list[tuple[int, Any]], load: _Booked) -> bool:
    """Whether a row that leaves the lot it gives up open ends up short of it, for want of one to take.

    What the other postings say fills its cost, so no check of the write has to
    refuse it: a duplicate of a row, or the split of a purchase left out.
    """
    open_ = [number for number, (_, row) in enumerate(rows) if any(map(_gives_at_open_cost, row.postings))]
    left = _LotsLeft(load, open_)
    return any(left.short(number) for number in open_)


def _gives_at_open_cost(posting: Any) -> bool:
    """Whether a posting gives units up and leaves the lot's cost open, as `{}` does."""
    number, cost = getattr(posting.units, "number", None), posting.cost
    return number is not None and number < 0 and cost is not None and cost.number is None and cost.number_total is None


def _on_other_lots(rows: list[tuple[int, Any]], waiting: set[int], load: _Booked) -> set[int]:
    """The rows `waiting` whose blank amount hides that they gave up another lot than the one they are about.

    A return of capital with its cash left blank balances with any lot. The
    units it takes back carry the date of the right one.
    """
    found = set()
    for number, (index, row) in enumerate(rows):
        if index in waiting and _amountless_postings(row):
            lots = [leg for leg in getattr(load.rows.get(number), "postings", ()) if leg.cost is not None]
            taken, back = (
                {leg.cost.date for leg in lots if (leg.units.number < 0) is given} for given in (True, False)
            )
            if not taken <= back:
                found.add(index)
    return found


def _booking_order(
    valid: list[tuple[int, Any]],
    *,
    file: Path | None,
    allow_errors: bool,
    into: Path | None,
    known: Callable[[list[tuple[int, Any]]], _OrderVerdict] | None = None,
) -> list[tuple[int, Any]]:
    """The order the batch books in: the same-day rule's, else the first alternative that validates.

    The rule above reads signs and sets, which cannot tell whether a sale
    books: a partial holding, the wrong cost lot, and a purchase whose units
    booking infers each defeat it (w5/884). So when its order does not
    validate, the input order and the order that puts every same-day sale after
    its purchases are tried against the ledger, then one built row by row, then
    the input turned around, and the first that books wins, if possible one in
    which no row opens the lot that it should close (w1/790). When none does,
    the refusal reported is that of the order which refuses the fewest rows, the
    rule's own where they tie. `known` judges the orders for a caller that has
    judged some itself.
    """
    ordered = _same_day_purchases_first(valid, file=file, into=into)
    if file is None:
        return ordered
    # Only a batch whose same-day rows could book another way is tried at all.
    eager = _same_day_purchases_first(valid, file=file, into=into, eager=True)

    judge = known or _order_judge(valid, file, allow_errors=allow_errors, into=into)
    if _same_order(ordered, valid) and _same_order(ordered, eager):
        # The heuristics agree, which does not make the order bookable: a short
        # opened and covered the same day can be listed cover-first by every one
        # of them, and only the builder moves it (w5/1079). It can only help
        # when some date holds more than one costed row, so every other batch
        # keeps its single validation.
        costed_dates = [
            directive.date for _, directive in valid if any(posting.cost is not None for posting in directive.postings)
        ]
        if len(set(costed_dates)) == len(costed_dates):
            return ordered
    order = _settling_order(valid, ordered, eager, file=file, judge=judge)
    if not (judge(order).settles and judge(order).crossed):
        return order
    # The ledger takes it, but only because a row opens the lot that it should close, and the row that should open it
    # closes that. So look once more, with such a row as one that does not book (w1/790).
    apart = _uncrossed(judge, len(valid))
    if uncrossed := next((listed for listed in (valid, valid[::-1]) if apart(listed).settles), None):
        return uncrossed
    with contextlib.suppress(_SearchedEnough):
        uncrossed = _settling_order(valid, ordered, eager, file=file, judge=apart)
        if apart(uncrossed).settles:
            return uncrossed
    return order


def _same_order(rows: list[tuple[int, Any]], others: list[tuple[int, Any]]) -> bool:
    return [index for index, _ in rows] == [index for index, _ in others]


def _settling_order(
    valid: list[tuple[int, Any]],
    ordered: list[tuple[int, Any]],
    eager: list[tuple[int, Any]],
    *,
    file: Path,
    judge: Callable[[list[tuple[int, Any]]], _OrderVerdict],
) -> list[tuple[int, Any]]:
    """The first order that settles, as `_booking_order` tries them, or the one that refuses the fewest rows."""
    candidates = [ordered] if _same_order(ordered, valid) else [ordered, valid]
    eager_differs = not any(_same_order(eager, candidate) for candidate in candidates)
    orders = [ordered, eager]
    for candidate in candidates:
        verdict = judge(candidate)
        if verdict.settles:
            return candidate
        if verdict.hopeless or verdict.unheld:
            # A row is refused in every order, or only in this one (w1/788). In a wrong one, other rows read as mistakes
            # too: a sale of a named lot after one of the same day that took units of it with `{}` (w1/773).
            orders = [ordered, eager, _named_lots_first(ordered), _named_lots_first(eager)]
            if settled := next((order for order in orders if judge(order).settles), None):
                return settled
    # The eager order books anything with a same-day purchase of its lot first,
    # which also moves a sale that already books past its purchase and picks a
    # different LIFO/HIFO lot (w5/1002). So build the order row by row first,
    # which moves a row only as far as it must (w5/980), and keep the eager one
    # for a batch that the builder cannot place, or whose own assertions only
    # the eager order's lots meet: a gain asserted as the broker booked it (w1/662).
    built = _built_booking_order(valid, file=file, judge=judge)
    if built is not None and (not eager_differs or judge(built).settles):
        return built
    if eager_differs and judge(eager).settles:
        return eager
    # A broker's file lists the newest row first, so turned around it is the order of the day, which a search of a
    # long one can miss (w1/788).
    turned = valid[::-1]
    if judge(turned).settles:
        return turned
    return built or min(orders, key=lambda order: judge(order).refused)


def _uncrossed(
    judge: Callable[[list[tuple[int, Any]]], _OrderVerdict], size: int
) -> Callable[[list[tuple[int, Any]]], _OrderVerdict]:
    """`judge` for the `size` rows of a batch, where a row that opens the lot it should close is one that does not book.

    It judges no more parts of them once its orders have appended `_ROWS_FOR_UNCROSSED` rows.
    """
    appended: dict[tuple[int, ...], int] = {}

    def apart(rows: list[tuple[int, Any]]) -> _OrderVerdict:
        order = tuple(index for index, _ in rows)
        if len(rows) < size and order not in appended and sum(appended.values()) > _ROWS_FOR_UNCROSSED:
            raise _SearchedEnough
        appended[order] = len(rows)
        verdict = judge(rows)
        if not verdict.crossed:
            return verdict
        first = min(map(order.index, verdict.crossed))
        return replace(
            verdict, validates=False, books=False, first=first if verdict.first is None else min(first, verdict.first)
        )

    return apart


#: What the loader says of a balance assertion, or the pad that fills one, that later rows can still settle.
_UNSETTLED = ("Balance failed", "Unused Pad")


def _only_unsettled(refused: refusals.CandidateRejected, positions: Iterable[int]) -> bool:
    """Whether a refusal is nothing but assertions and pads a part of the batch has not yet settled.

    A prefix of the rows can sit before an assertion that the whole batch
    meets, or bring an account to its figure before a later row makes the pad
    needed again, so neither counts as unbookable; the complete order is
    validated when it is written (w5/1007). Read from what the loader says of
    each error, never from the detail lines: an advice line reworded or added
    there made every such prefix unbookable (w1/662).
    """
    return all(kind.startswith(_UNSETTLED) for kind in refused.kinds_at(positions))


@dataclass(frozen=True)
class _OrderVerdict:
    """What one load says about rows appended in one order."""

    validates: bool
    # It validates, or misses only balance assertions and pads the rest of the batch may still settle.
    books: bool
    # The first row an error names, when one does.
    first: int | None = None
    # How many rows it names, but for the hopeless ones.
    refused: int = 0
    # A row is refused in every order for what it says or the units it lacks, so none validates. The other rows still
    # have one, and refused in another they read as mistakes too, so such a row counts nowhere above (w1/773).
    hopeless: bool = False
    # A row names a lot that its account does not hold where the row stands in this order.
    unheld: bool = False
    # The rows that read as closing a lot and open one here, which a later row of the day then closes (w1/790).
    crossed: frozenset[int] = frozenset()
    # Every row that an error names, the hopeless ones too.
    named: frozenset[int] = frozenset()

    @property
    def settles(self) -> bool:
        """Whether no other order does better."""
        return self.validates or (self.hopeless and self.books)


def _order_judge(
    valid: list[tuple[int, Any]], file: Path, *, allow_errors: bool, into: Path | None, most: int | None = None
) -> Callable[[list[tuple[int, Any]]], _OrderVerdict]:
    """A judge of orders of the `valid` rows, or of some of them, that loads the ledger once per distinct order, and
    appends `most` rows in all where that is given."""
    seen: dict[tuple[int, ...], _OrderVerdict] = {}
    hopeless: set[int] = set()
    lots = _LotsNamed(valid, *_append_start(file, into))

    def judge(rows: list[tuple[int, Any]]) -> _OrderVerdict:
        key = tuple(index for index, _ in rows)
        if key not in seen:
            if most is not None and seen and sum(map(len, seen)) + len(key) > most:
                raise _SearchedEnough
            texts = [writer.format_transaction(directive) for _, directive in rows]
            refused = _batch_refusal(file, texts, allow_errors=allow_errors, into=into, inspect=lots.loaded)
            first, books, named, unplaced = None, refused is None, dict[int, list[int]](), list[int]()
            kinds: dict[int, list[str]] = {}
            if isinstance(refused, refusals.CandidateRejected):
                named, unplaced = _partitioned_rows(file, texts, refused, into=into)
                kinds = {rows[number][0]: refused.kinds_at(errors) for number, errors in named.items()}
                hopeless.update(
                    index for index, row in rows if index in kinds and _refused_in_any_order(row, kinds[index])
                )
            found_none = {index for index, said in kinds.items() if any(map(_NO_LOT_FOUND.match, said))}
            hopeless.update(lots.never(found_none))
            if len(rows) == len(valid):
                # A part of the rows may lack the one that opens the short. Of all of them no order has it: the lots at
                # the end of a day are the same in each, and what an unbooked row may open is not asked for (w1/791).
                hopeless.update(index for index, said in kinds.items() if unopened_shorts.NO_SHORT_HELD in said)
            # Which one of two that sell the same lot is refused is up to the order.
            lacking = {index for index in found_none - hopeless if lots.taken(index, key)}
            if isinstance(refused, refusals.CandidateRejected):
                named = {
                    number: errors for number, errors in named.items() if rows[number][0] not in hopeless | lacking
                }
                # Books already broken refuse the first row like any other.
                first = 0 if refused.preexisting_only else min(named, default=None)
                books = _only_unsettled(refused, [*unplaced, *(error for errors in named.values() for error in errors)])
            seen[key] = _OrderVerdict(
                validates=refused is None,
                books=books,
                first=first,
                refused=len(named),
                hopeless=not (hopeless | lacking).isdisjoint(key),
                unheld=any(unheld_lots.NO_LOT_HELD in said for said in kinds.values()),
                crossed=lots.crossed(key, texts),
                named=frozenset(kinds),
            )
        return seen[key]

    return judge


class _Moved(NamedTuple):
    """Units that a posting at cost of a row brings in, or gives up where they are below zero."""

    row: int
    date: datetime.date
    units: Decimal
    lot: tuple[Any, ...]
    #: Whether the units it gives up have to be held: it is no short sold on purpose.
    must: bool


def _implies(lot: tuple[Any, ...], wanted: tuple[Any, ...]) -> bool:
    """Whether what a cost names of its lot leaves no other than a `wanted` one."""
    return all(part is None or part == own for own, part in zip(lot, wanted, strict=True))


class _LotsNamed:
    """Whether a row that finds no lot in one order of a batch can find it in another (w1/788).

    A `{}` sale listed above a split takes the lot that the split names, and a
    row brings in no lot where it does not book itself. In the right order the
    lot is there. It is there in none where the ledger and the batch bring in
    too few units of it: a lot that never was, or one that two rows sell. That
    takes counting, and no load of the ledger, however many rows trade the
    commodity that day. What cannot be counted, such as units left to booking,
    is taken to be there.
    """

    def __init__(self, rows: Iterable[tuple[int, Any]], target: Path, start: int) -> None:
        self._rows = dict(rows)
        self._target, self._start = target, start
        self._load: tuple[list[Any], Mapping[Path, Path], Mapping[str, Any]] = [], {}, {}
        #: Whether each file of the load is the one that the rows are appended to.
        self._files: dict[str, bool] = {}
        #: By account and commodity, what each entry moved, and whether another one of its day can book ahead of it.
        self._ledger: dict[tuple[str, str], list[tuple[datetime.date, Decimal, tuple[Any, ...], bool]]] | None = None
        #: The rows that found no lot in the last order, and those of them that find none in any.
        self._lotless: Collection[int] = ()
        self._never: set[int] = set()

    def loaded(self, entries: list[Any], staged: Mapping[Path, Path], options: Mapping[str, Any]) -> None:
        """Take in the load of an order, which the next rows asked about are refused in."""
        self._load, self._ledger, self._files = (entries, staged, options), None, {}

    def never(self, lotless: Collection[int]) -> set[int]:
        """Which of the rows that found no lot in that order find none in any."""
        self._lotless, self._never = lotless, set()
        # What a row would bring in that never books is there for no other.
        while found := {
            row
            for row in lotless
            if row not in self._never and (self._alone(row, takes=self._may_open(row)) or self._lacks(row))
        }:
            self._never |= found
        return self._never

    def crossed(self, order: Sequence[int], texts: Sequence[str]) -> frozenset[int]:
        """The rows of the order loaded last that read as closing a lot and open one, which a later row of the day then
        closes (w1/790).

        A cover ahead of the sale that it buys back opens a long lot, which
        that sale then closes, as a transfer ahead of the purchase opens a
        short. Beancount takes either.
        """
        if not self._closing:
            return frozenset()
        early: dict[tuple[Any, ...], set[int]] = {}
        crossed: set[int] = set()
        for at, date, key, lot, units, there in self._traded(order, texts, {key for _, key, _ in self._closing}):
            if there * units < 0:
                crossed |= early.get((key, lot, date), set())
            elif at is not None and (at, key, units < 0) in self._closing:
                early.setdefault((key, lot, date), set()).add(at)
        return frozenset(crossed)

    def shorts(self, order: Sequence[int], texts: Sequence[str]) -> frozenset[int]:
        """The rows that open a short: they give units up in the order loaded last that their account does not hold, or
        another row says that it covers or moves what they sold (w1/800).

        Where neither says so, as with a vest and the shares withheld from it,
        the order alone tells (`_short_legs`), and the order is what is asked.
        """
        legs, short = self._trades
        traded = self._traded(order, texts, self._moves.keys())
        opening = {at for at, _, _, _, units, there in traded if at is not None and units < 0 and there <= 0}
        sold = [(row, leg) for row, leg in legs if leg in short and leg.units < 0]
        covers = [leg for _, leg in legs if leg in short and leg.units > 0]
        return frozenset(opening | {row for row, leg in sold if any(_says_covered(leg, by) for by in covers)})

    def _traded(
        self, order: Sequence[int], texts: Sequence[str], keys: Collection[tuple[str, str]]
    ) -> Iterator[tuple[int | None, datetime.date, tuple[str, str], tuple[Any, ...], Decimal, Decimal]]:
        """What each entry of the last load moves of each lot of these accounts and commodities, and how much was there:
        its row, its date, the account and commodity, the lot, the units, those there."""
        from beancount.core.data import Transaction

        starts: dict[int, int] = {}
        line = self._start
        for row, text in zip(order, texts, strict=True):
            starts[line] = row
            line += text.rstrip().count("\n") + 2
        held: dict[tuple[Any, ...], Decimal] = {}
        for entry in self._load[0]:
            if not isinstance(entry, Transaction):
                continue
            at = starts.get(entry.meta.get("lineno") or 0) if self._of_batch(entry) else None
            for key, lots in _lots_moved(entry).items():
                for lot, units in lots.items() if key in keys else ():
                    there = held.get((key, lot), Decimal(0))
                    held[key, lot] = there + units
                    yield at, entry.date, key, lot, units, there

    @functools.cached_property
    def _closing(self) -> set[tuple[int, tuple[str, str], bool]]:
        """The rows that say they close a lot, by its account and commodity and whether they give units up."""
        legs, short = self._trades
        return {
            (row, leg.key, leg.units < 0)
            for row, leg in legs
            if (leg.units > 0 if leg in short else leg.units < 0 and (leg.closes or leg.moved))
        }

    @functools.cached_property
    def _trades(self) -> tuple[list[tuple[int, _CostLeg]], set[_CostLeg]]:
        """The rows' postings at cost, each with its row, and those of them that open or cover a short."""
        rows = list(self._rows.items())
        days, before = _cost_legs(rows, self._load[2]), _held_before_the_day(rows, self._net)
        short = _short_legs(days, before, backwards=_goes_back(rows))
        return [(rows[leg.at[0]][0], leg) for legs in days.values() for leg in legs], short

    def _of_batch(self, entry: Any) -> bool:
        """Whether an entry of the last load is a row of the batch."""
        name, (_, staged, _) = str(entry.meta.get("filename", "")), self._load
        if (entry.meta.get("lineno") or 0) < self._start:
            return False
        if name not in self._files:
            self._files[name] = staged.get(Path(name), Path(name)).resolve() == self._target
        return self._files[name]

    def _net(self, key: tuple[str, str], date: datetime.date) -> Decimal:
        """What the ledger's own entries leave there ahead of the rows of a day."""
        return sum((units for units, _ in self._held(key, date, ahead=True)), Decimal(0))

    def elsewhere(self, row: int) -> bool:
        """Whether a row that leaves its lot open can find another one in another order (w1/789).

        Under `NONE` booking it finds none in any, and one that books ahead of
        the purchase opens a short.
        """
        from beancount.core.data import Booking

        accounts = {key[0] for key, move in self._given.get(row, []) if move.lot[0] is None}
        return (
            not self._alone(row)
            and row not in self._torn
            and all(self._methods[account] is not Booking.NONE for account in accounts)
        )

    @functools.cached_property
    def _torn(self) -> set[int]:
        """The rows that find another lot than theirs in every order, whatever the others take first.

        For strict booking these are two lots that what they leave open fits,
        with more units than they give up. Another method takes one of the lots
        first, and that is not the one that the row is about.
        """
        from beancount.core.data import Booking

        open_ = [(row, *given) for row, all_ in self._given.items() for given in all_ if given[1].lot[0] is None]
        torn = {row for row, _, _ in open_}
        while True:
            # One such row can make room for the next only where it books itself.
            left: dict[tuple[tuple[str, str], datetime.date], list[tuple[Decimal, tuple[Any, ...]]]] = {}
            still = set()
            for row, key, move in open_:
                if row not in torn:
                    continue
                if (at := (key, move.date)) not in left:
                    left[at] = self._left(*at, torn)
                fit = [(units, lot) for units, lot in left[at] if lot_specs._lot_matches(move.lot, lot)]
                if self._methods[key[0]] is not Booking.STRICT:
                    two = self._takes_another(row, key, move.date, [lot for _, lot in fit])
                else:
                    two = len(fit) > 1 and sum(units for units, _ in fit) + move.units > 0
                if two:
                    still.add(row)
            if still == torn:
                return torn
            torn = still

    def _takes_another(
        self, row: int, key: tuple[str, str], date: datetime.date, lots: Iterable[tuple[Any, ...]]
    ) -> bool:
        """Whether the account's method takes one of these lots ahead of those whose dates the row's new units carry."""
        from beancount.core.data import Booking

        method = self._methods[key[0]]
        new = [leg for leg in self._rows[row].postings if leg.cost is not None and leg.units is not None]
        dates = {leg.cost.date for leg in new if (leg.units.number or 0) > 0}
        if not dates or None in dates:
            return False
        if method is Booking.HIFO:
            costs = [lot[0] for units, lot in self._held(key, date, ahead=True) if units > 0 and lot[2] in dates]
            return bool(costs) and any(lot[0] is not None and lot[0] > max(costs) for lot in lots)
        if method is Booking.LIFO:
            return any(lot[2] > max(dates) for lot in lots)
        return method is Booking.FIFO and any(lot[2] < min(dates) for lot in lots)

    def _left(
        self, key: tuple[str, str], date: datetime.date, without: Collection[int]
    ) -> list[tuple[Decimal, tuple[Any, ...]]]:
        """The lots there on a day in every order, with the units that the rows but for `without` cannot take."""
        moves = [move for move in self._moves[key] if move.date <= date]
        if any(move.units.is_infinite() for move in moves):
            return []  # Who knows what units left to booking come to.
        there = [(units, lot) for units, lot in self._held(key, date, ahead=True) if units > 0]
        there += [(move.units, move.lot) for move in moves if move.units > 0 and move.date < date]
        taking = [move for move in moves if move.units < 0 and move.row not in without]
        left = [
            (units + sum(move.units for move in taking if lot_specs._lot_matches(move.lot, lot)), lot)
            for units, lot in there
        ]
        return [(units, lot) for units, lot in left if units > 0]

    @functools.cached_property
    def _methods(self) -> Mapping[str, Any]:
        """The booking method of each account."""
        from beancount.core.data import Booking, Open

        entries, _, options = self._load
        opened = {entry.account: entry.booking for entry in entries if isinstance(entry, Open)}
        default = options.get("booking_method") or Booking.STRICT
        return {account: opened.get(account) or default for account, _ in self._moves}

    def _alone(self, row: int, *, takes: bool = False) -> bool:
        """Whether no other row trades by its date what a row gives up, so that the order changes nothing for it.

        Nor what it `takes` in, where that is asked too: an assignment needs no
        lot of its shares where the short that it closes is there, which the
        split of the call brings in on the same day (w1/794).
        """
        given = self._given.get(row, [])
        traded = [*given, *self._taken.get(row, [])] if takes else given
        return bool(given) and all(
            other.row == row for key, move in traded for other in self._moves[key] if other.date <= move.date
        )

    def _may_open(self, row: int) -> bool:
        """Whether what a row gives up can be a short, as its account holds none of it."""
        given = self._given.get(row, [])
        return not any(units > 0 for key, move in given for units, _ in self._held(key, move.date))

    def _lacks(self, row: int) -> bool:
        """Whether too few units come in of a lot that a row gives up."""
        return any(
            move.must and self._brought(key, move.date, move.lot) + move.units < 0
            for key, move in self._given.get(row, [])
        )

    def taken(self, row: int, order: Collection[int]) -> bool:
        """Whether a row that found no lot lost it to those that did book in an order: they take more units with it than
        there are, of the lot it names or of all lots. So one of them is refused in every order."""
        beside = {row, *order} - {other for other in self._lotless if other != row}
        for key, move in self._given.get(row, []):
            for lot in (move.lot, (None,) * len(move.lot)) if move.must else ():
                taking = [
                    other
                    for other in self._moves[key]
                    if other.must and other.row in beside and other.date <= move.date and _implies(other.lot, lot)
                ]
                if self._brought(key, move.date, lot) + sum(other.units for other in taking) < 0:
                    return True
        return False

    @functools.cached_property
    def _given(self) -> dict[int, list[tuple[tuple[str, str], _Moved]]]:
        """What each row gives up."""
        return self._by_row(given=True)

    @functools.cached_property
    def _taken(self) -> dict[int, list[tuple[tuple[str, str], _Moved]]]:
        """What each row takes in."""
        return self._by_row(given=False)

    def _by_row(self, *, given: bool) -> dict[int, list[tuple[tuple[str, str], _Moved]]]:
        moved: dict[int, list[tuple[tuple[str, str], _Moved]]] = {}
        for key, all_ in self._moves.items():
            for move in all_:
                if (move.units < 0) is given:
                    moved.setdefault(move.row, []).append((key, move))
        return moved

    def _brought(self, key: tuple[str, str], date: datetime.date, lot: tuple[Any, ...]) -> Decimal:
        """How many units of a lot come in by a date, at most."""
        there = [units for units, held in self._held(key, date) if units > 0 and lot_specs._lot_matches(lot, held)]
        there += [
            other.units
            for other in self._moves[key]
            if other.units > 0 and other.date <= date and other.row not in self._never
            if lot_specs._lot_matches(lot, other.lot)
        ]
        return sum(there, Decimal(0))

    @functools.cached_property
    def _moves(self) -> dict[tuple[str, str], list[_Moved]]:
        """What the rows move at cost, by account and commodity."""
        moves: dict[tuple[str, str], list[_Moved]] = {}
        for row, directive in self._rows.items():
            for leg in directive.postings:
                if leg.cost is None or leg.units is None:
                    continue
                units = leg.units.number
                if units is None or leg.units.inferred:
                    units = Decimal("Infinity")
                lot = lot_specs._cost_terms(leg.cost, leg.units, directive.date if units > 0 else None)
                must = units < 0 and self._has_to_be_held(directive, leg, lot)
                moved = _Moved(row, directive.date, units, lot, must)
                moves.setdefault((leg.account, leg.units.currency), []).append(moved)
        # What a row gives up beside units that cover a short is that short, split or moved to another account.
        shorts = {
            key
            for key, all_ in moves.items()
            if any(units < 0 for date in {move.date for move in all_} for units, _ in self._held(key, date))
        }
        covers: set[int] = set()
        while found := {
            move.row
            for key, all_ in moves.items()
            if key in shorts or any(other.units < 0 and not other.must for other in all_)
            for move in all_
            if move.units > 0 and move.row not in covers
        }:
            covers |= found
            moves = {
                key: [move._replace(must=move.must and move.row not in covers) for move in all_]
                for key, all_ in moves.items()
            }
        return moves

    def _has_to_be_held(self, directive: Any, leg: Any, lot: tuple[Any, ...]) -> bool:
        """Whether what a posting gives up is no short, as `unheld_lots` judges: a short is sold for money on its own
        day, at the price it fetches, and books no gain."""
        options = self._load[2]
        if lot[0] is None:
            return True
        if not unheld_lots._judged_account(leg.account, lambda _: None, options):
            return False
        if unheld_lots._through_equity(directive, options):
            return False
        if lot[2] is not None and lot[2] < directive.date:
            return True
        if leg.price is None and leg.price_total is None:
            # Units for units, or a move at one cost, a fee beside it or not.
            costed = [
                posting for posting in directive.postings if posting.cost is not None and posting.units is not None
            ]
            return len(costed) == len(directive.postings) or any(
                unheld_lots._units(other) > 0
                and other.units.currency == leg.units.currency
                and lot_specs._cost_terms(other.cost, other.units)[0] == lot[0]
                for other in costed
            )
        price = leg.price.number if leg.price_total is None else leg.price_total.number / abs(leg.units.number)
        income = options.get("name_income", "Income")
        gains = any(unheld_lots._root(posting.account) == income for posting in directive.postings)
        return gains and not unheld_lots._same_rate(lot[0], price)

    def _held(
        self, key: tuple[str, str], date: datetime.date, *, ahead: bool = False
    ) -> list[tuple[Decimal, tuple[Any, ...]]]:
        """The lots that the ledger's own entries leave there on a day, short ones too; with `ahead`, those there before
        the rows of that day."""
        from beancount.core.data import Transaction

        if self._ledger is None:
            self._ledger = {}
            for entry in self._load[0]:
                if not isinstance(entry, Transaction) or self._of_batch(entry):
                    continue
                behind = (entry.meta.get("lineno") or 0) >= self._start
                for lot_key, lots in _lots_moved(entry).items():
                    of = self._ledger.setdefault(lot_key, [])
                    of += [(entry.date, units, lot, behind) for lot, units in lots.items()]
        held: dict[tuple[Any, ...], Decimal] = {}
        for day, units, lot, behind in self._ledger.get(key, ()):
            if day <= date and not (ahead and behind and units > 0 and day == date):
                held[lot] = held.get(lot, Decimal(0)) + units
        return [(units, lot) for lot, units in held.items() if units]


class _CostLeg(NamedTuple):
    """A posting of a batch's row that moves units at cost, and how far it reads as one that closes a lot (w1/790)."""

    at: tuple[int, int]  # the place of its row in the batch, and its own in the row
    key: tuple[str, str]  # its account and commodity
    units: Decimal
    lot: tuple[Any, ...]
    closes: int  # as `_closes` reads it
    gains: bool  # its row posts to income
    moved: bool  # its row gives units of the commodity up and takes some in, as a transfer or a split does


def _closes(directive: Any, leg: Any, *, gains: bool) -> int:
    """How far a posting reads as one that closes a lot: 2 by what it says, 1 by what its row does, 0 not at all.

    It says so with a cost left open, with a price that is not its cost beside
    an income account that takes the gain, or where it is given for other units
    and no money, as in a ticker change. What opens a lot costs what it is
    priced at. An exercise or an assignment has no price: the row trades the
    contract for more units, shares that are worth more.
    """
    cost, price = lot_specs._cost_terms(leg.cost, leg.units)[0], _rate(leg)
    given = leg.units.number < 0
    if cost is None or given and all(posting.cost is not None for posting in directive.postings):
        return 2
    if price is not None and not unheld_lots._same_rate(cost, price):
        return 2 if gains else 1
    others = [posting for posting in directive.postings if posting is not leg and posting.cost is not None]
    if given and gains and all(_rate(posting) is None for posting in others):
        return 1
    count, worth = _count_and_worth(leg)
    return 1 if any(count < units and worth < value for units, value in map(_count_and_worth, others)) else 0


def _rate(leg: Any) -> Decimal | None:
    """What a posting says one of its units is priced at."""
    if leg.price_total is not None:
        return Decimal(leg.price_total.number / abs(leg.units.number))
    return None if leg.price is None else Decimal(leg.price.number)


def _count_and_worth(leg: Any) -> tuple[Decimal, Decimal]:
    """How many units a posting moves, and what they cost, or are priced at where their cost is left open.

    What they are worth has no limit where neither is known.
    """
    number = getattr(leg.units, "number", None)
    if not number:
        return Decimal(0), Decimal(0)
    rate = lot_specs._cost_terms(leg.cost, leg.units)[0]
    if rate is None:
        rate = _rate(leg)
    return Decimal(abs(number)), Decimal("Infinity") if rate is None else Decimal(abs(number) * rate)


def _held_before_the_day(
    rows: Sequence[tuple[int, Any]], held: Callable[[tuple[str, str], datetime.date], Decimal]
) -> Callable[[tuple[str, str], datetime.date], Decimal]:
    """How many units at cost an account has of a commodity ahead of the rows of a day: those that the ledger has
    `held` there, and those of the batch's own earlier dates."""
    moved: dict[tuple[str, str], list[tuple[datetime.date, Decimal]]] = {}
    for _, directive in rows:
        for leg in directive.postings:
            if leg.cost is not None and leg.units is not None and leg.units.number is not None:
                moved.setdefault((leg.account, leg.units.currency), []).append((directive.date, leg.units.number))
    return lambda key, date: held(key, date) + sum(units for day, units in moved.get(key, ()) if day < date)


def _cost_legs(rows: Sequence[tuple[int, Any]], options: Mapping[str, Any]) -> dict[datetime.date, list[_CostLeg]]:
    """The postings of a batch that move units at cost, by date."""
    income = options.get("name_income", "Income")
    days: dict[datetime.date, list[_CostLeg]] = {}
    for place, (_, directive) in enumerate(rows):
        legs = [
            (number, leg)
            for number, leg in enumerate(directive.postings)
            if leg.cost is not None and leg.units is not None and leg.units.number and not leg.units.inferred
        ]
        signs = {(leg.units.currency, leg.units.number < 0) for _, leg in legs}
        gains = any(unheld_lots._root(posting.account) == income for posting in directive.postings)
        days.setdefault(directive.date, []).extend(
            _CostLeg(
                at=(place, number),
                key=(leg.account, leg.units.currency),
                units=leg.units.number,
                lot=lot_specs._cost_terms(leg.cost, leg.units),
                closes=_closes(directive, leg, gains=gains),
                gains=gains,
                moved=(leg.units.currency, leg.units.number > 0) in signs,
            )
            for number, leg in legs
        )
    return days


def _short_legs(
    days: Mapping[datetime.date, list[_CostLeg]],
    before: Callable[[tuple[str, str], datetime.date], Decimal],
    *,
    backwards: bool,
) -> set[_CostLeg]:
    """The postings at cost that open a short, and those that cover one; the others are of lots held long.

    A sign does not tell: `-1` opens a short where `+1` closes it, and closes
    a lot that `+1` opens. Of the two that a day has of one lot, the one that
    reads as closing it does. Where they read alike, as a contract sold and
    expired with no price on either, the one that is listed first opens it, or
    the one that is listed last in a file that goes `backwards`. What a row
    moves, by a transfer or a split, is the short that is there. `before` gives
    the units that an account has ahead of the rows of a day.
    """
    return {leg for date, legs in days.items() for leg in _short_legs_of_day(legs, date, before, backwards=backwards)}


def _short_legs_of_day(
    legs: list[_CostLeg],
    date: datetime.date,
    before: Callable[[tuple[str, str], datetime.date], Decimal],
    *,
    backwards: bool,
) -> set[_CostLeg]:
    """`_short_legs` of one date."""
    sides: dict[tuple[tuple[str, str], bool], dict[Decimal | None, list[_CostLeg]]] = {}
    for leg in legs:
        sides.setdefault((leg.key, leg.units < 0), {}).setdefault(leg.lot[0], []).append(leg)

    @functools.cache
    def against(leg: _CostLeg) -> list[_CostLeg]:
        # The postings that can close the lot this one opens, or open the one it closes.
        other = sides.get((leg.key, leg.units > 0), {})
        costs = other if leg.lot[0] is None else {leg.lot[0], None} & other.keys()
        return [one for cost in costs for one in other[cost] if lot_specs._lot_matches(one.lot, leg.lot)]

    short: set[_CostLeg] = set()
    trades = [leg for leg in legs if not leg.moved]
    for sold in trades:
        if sold.units > 0 or sold.closes == 2:
            continue
        taking = [leg for leg in against(sold) if not leg.moved]
        closing = [leg for leg in taking if leg.closes > sold.closes]
        if not closing:
            alike = [leg for leg in taking if leg.closes == sold.closes and leg.gains]
            closing = alike if all((sold.at > leg.at) == backwards for leg in alike) else []
        if closing:
            short.update([sold, *closing])

    rows_moving: dict[tuple[int, str], list[_CostLeg]] = {}
    for leg in legs:
        if leg.moved:
            rows_moving.setdefault((leg.at[0], leg.key[1]), []).append(leg)

    def moves_a_short(move: list[_CostLeg]) -> bool:
        # What can have sold the units that it takes in, and what trades those that it gives up.
        taken, given = [leg for leg in move if leg.units > 0], [leg for leg in move if leg.units < 0]
        sold = {leg: [one for one in against(leg) if one in short or not one.moved and one.closes < 2] for leg in taken}
        takers = [one for leg in given for one in against(leg)]
        covered = any(one in short or not one.moved and one.closes == 2 for one in takers)
        bought = any(one not in short and not one.moved and not one.closes for one in takers)
        return (
            (covered or any(sold.values()))
            and not bought
            and all(sold[leg] or before(leg.key, date) < 0 for leg in taken)
            and not any(before(leg.key, date) > 0 for leg in given)
        )

    while found := {
        leg for move in rows_moving.values() if move[0] not in short and moves_a_short(move) for leg in move
    } | {
        leg
        for leg in trades
        if leg not in short
        and (leg.closes if leg.units > 0 else leg.closes < 2)
        and any(one.moved and one in short for one in against(leg))
    }:
        short |= found
    return short


def _says_covered(sold: _CostLeg, by: _CostLeg) -> bool:
    """Whether a posting that takes units in says more than the sale does that it closes what was sold, or moves it."""
    return by.key == sold.key and (by.moved or by.closes > sold.closes) and lot_specs._lot_matches(by.lot, sold.lot)


def _refused_in_any_order(directive: Any, kinds: list[str]) -> bool:
    """Whether a row's errors hold wherever it books.

    A bad account, or amounts that do not balance by themselves. A lot its
    account does not hold on any reading of the day (w1/735) can be there in
    another order, which `_LotsNamed` tells.

    A cost that leaves its number to the lot it selects weighs what that lot
    does, and a sale that finds no lot can fail to balance for that, so an
    imbalance counts only when it is the row's one kind of error and every
    cost is stated.
    """
    if any(kind.startswith("Invalid reference to ") for kind in kinds):
        return True
    return all(kind.startswith(("Transaction does not balance", "Invalid currency ")) for kind in kinds) and all(
        posting.cost is None
        or (posting.cost.number is not None and posting.cost.number_total is None and posting.cost.currency is not None)
        for posting in directive.postings
    )


def _built_booking_order(
    valid: list[tuple[int, Any]], *, file: Path, judge: Callable[[list[tuple[int, Any]]], _OrderVerdict]
) -> list[tuple[int, Any]] | None:
    """An order found by placing each date's rows one at a time where the ledger accepts them, else None.

    Within a date, the first remaining row (in input order) that books after
    the rows already placed goes next, so a row waits only for what it needs.
    Earlier dates are placed first. Only reached when no whole-batch order
    tried above validates.

    Rows book chronologically, so a run that loads whole books row by row
    too: only the date of the first row that does not book in input order is
    searched, and the dates before and after it cost no trial each (w1/660). Nor
    do the rows of that date that trade no commodity of its (`_related`), which
    stay where they are.

    A row that books first can still strand the rest: a transfer B→C ahead of
    its purchase opens an unlabelled short in B that the A→B transfer then
    cannot fill, and a sale ahead of its split opens a short the split cannot
    reduce (w5/980). So a dead end backs up and tries the next row that books
    there, within a bounded number of validations.
    """
    from beancount.core.data import Transaction

    rows = sorted(valid, key=lambda item: item[1].date)
    # The whole batch can load where a part of it does not: a lot the ledger
    # itself trades later misses units until a later row returns them. A row
    # posting to such an account is judged itself.
    try:
        held = _batch_holdings(file)
    except protocol.LedgerError:
        return None  # The ledger does not load by itself, whatever the order.
    traded = {
        posting.account
        for entry in held
        if isinstance(entry, Transaction) and entry.date >= rows[0][1].date
        for posting in entry.postings
        if posting.cost is not None
    }
    watched = {index for index, row in rows if any(leg.account in traded for leg in row.postings)}
    mixed = _costed_in_two_currencies([*held, *(row for _, row in rows)])
    places = {index: place for place, (index, _) in enumerate(rows)}

    booked: set[tuple[int, ...]] = set()
    searched: set[int] = set()
    budget = 0

    def books(trial: list[tuple[int, Any]]) -> bool:
        return tuple(index for index, _ in trial) in booked or judge(trial).books

    def extend(placed: list[tuple[int, Any]], remaining: list[tuple[int, Any]]) -> list[tuple[int, Any]] | None:
        nonlocal budget
        if not remaining:
            return placed
        for row in remaining:
            if budget <= 0:
                return None
            budget -= 1
            if books([*placed, row]):
                found = extend([*placed, row], [other for other in remaining if other is not row])
                if found is not None:
                    return found
        return None

    start = 0
    while start < len(rows):
        if judge(rows).hopeless:
            return None  # Beside a row that no order books, an order decides only which others are named with it.
        stuck = _first_unbooked(rows, start, [at for at, (index, _) in enumerate(rows) if index in watched], judge)
        if stuck is None:
            return rows
        date = rows[stuck][1].date
        start = next(number for number, (_, row) in enumerate(rows) if row.date == date)
        end = next((number for number in range(stuck, len(rows)) if rows[number][1].date != date), len(rows))
        related = _related(rows[start:end], rows[stuck][0], mixed)
        if not searched.isdisjoint(related):
            return None
        searched |= related
        before, day = rows[:start], [row for row in rows[start:end] if row[0] in related]
        ahead = [index for index, _ in rows[:stuck] if index in related]
        booked = {(*(index for index, _ in before), *ahead[: size + 1]) for size in range(len(ahead))}
        # Enough for the row-by-row pass, n(n+1)/2 validations, with room to back up.
        budget = len(day) ** 2 + 64
        found = extend(before, day)
        if found is None:
            return None
        # A row that waits holds up no other: of the first ones left on either side, the one listed first goes next.
        moved, others = found[start:], [row for row in rows[start:end] if row[0] not in related]
        merged: list[tuple[int, Any]] = []
        while moved and others:
            merged.append((moved if places[moved[0][0]] < places[others[0][0]] else others).pop(0))
        rows = [*before, *merged, *moved, *others, *rows[end:]]
    return rows


def _costed_in_two_currencies(entries: Iterable[Any]) -> set[str]:
    """The accounts with lots in two currencies: a cost that names none is read there by all that is held (w1/698)."""
    currencies: dict[str, set[str]] = {}
    for posting in (leg for entry in entries for leg in getattr(entry, "postings", ())):
        if posting.cost is not None:
            named = posting.cost.currency or getattr(posting.price, "currency", None)
            if isinstance(named, str):  # not what a posting that did not book leaves open
                currencies.setdefault(posting.account, set()).add(named)
    return {account for account, named in currencies.items() if len(named) > 1}


def _related(day: list[tuple[int, Any]], stuck: int, mixed: Collection[str]) -> set[int]:
    """The rows of a date that can decide whether the row `stuck` books, itself included.

    Those are linked to it by a commodity that a row of the date moves at cost,
    or by a `mixed` account. What the others move, no lot of these depends on
    (w1/788).
    """
    at_cost = {leg.units.currency for _, row in day for leg in row.postings if leg.cost is not None and leg.units}
    links = at_cost.union(mixed)
    moved = {
        index: {name for leg in row.postings if leg.units for name in (leg.units.currency, leg.account)} & links
        for index, row in day
    }
    related, linked = {stuck}, set(moved.pop(stuck))
    while found := {index for index, names in moved.items() if not linked.isdisjoint(names)}:
        related |= found
        linked.update(*(moved.pop(index) for index in found))
    return related


def _first_unbooked(
    rows: list[tuple[int, Any]],
    start: int,
    watched: list[int],
    judge: Callable[[list[tuple[int, Any]]], _OrderVerdict],
) -> int | None:
    """The first position from `start` whose row does not book after the rows before it, or None.

    The first row a refusal names is tried first, which settles it in two
    loads; only errors on no row of the batch are bisected for.
    """
    low = start  # rows[:low] books
    high = len(rows)
    for number in watched:
        if number < start:
            continue
        if not judge(rows[: number + 1]).books:
            high = number + 1
            break
        low = number + 1
    if low == high:
        return None
    verdict = judge(rows[:high])
    if verdict.books:
        return None
    while high - low > 1:
        named = verdict.first
        cut = (low + high) // 2 if named is None or not low <= named < high else max(named, low + 1)
        trial = judge(rows[:cut])
        if trial.books:
            low = cut
        else:
            high, verdict = cut, trial
    return low


def _same_day_purchases_first(
    valid: list[tuple[int, Any]], *, file: Path | None = None, into: Path | None = None, eager: bool = False
) -> list[tuple[int, Any]]:
    """`valid` with each day's sales at cost after that day's purchases of the same lots (w5/543).

    Beancount books one date's entries in line-number order, whichever file
    holds them, and rows are appended in input order, so a broker export or a
    newest-first listing that put a same-day sale before the buy it closes
    found no lot: refused with `{}`, booked as a short position with an
    explicit cost. A row selling a commodity at cost that another row of the
    same date buys at cost into the same account moves after that date's
    other rows, keeping the slots each date held, and after any other moved
    row that buys a lot it sells; nothing else changes order.

    A sale that already books in input order stays where it is: the ledger
    holds the lot ahead of the appended rows, or an earlier row bought it — a
    row of the same date listed before it that stays put itself, or any
    earlier date anywhere in the input, since rows book chronologically. Only
    a sale with no position to book against moves after its same-day purchase
    (w5/730). A same-day purchase in another file that sorts after the rows
    is no such position (w1/402).

    The sale that opens a short closes no lot, and the purchase that covers it
    is the row that needs one (w1/790, `_short_legs`). Where a cover is listed
    ahead of its sale, the rows that trade with it are turned around, if that
    leaves none of them without what it needs: such a file lists the newest row
    first.

    `eager` drops that test: every sale with a same-day purchase of its lot
    moves behind it, and a purchase whose units are left to booking counts.
    """
    from collections import Counter, defaultdict

    slots: dict[Any, list[int]] = defaultdict(list)
    for position, (_, directive) in enumerate(valid):
        slots[directive.date].append(position)
    entries: list[Any] | None = None
    appended_at: tuple[Path, int] | None = None
    held_cache: dict[tuple[str, Any], dict[str, Decimal]] = {}

    def file_net(key: tuple[str, str], date: Any) -> Decimal:
        nonlocal entries, appended_at
        account, currency = key
        if (account, date) not in held_cache:
            if entries is None:
                entries = _batch_holdings(file)
            if file is None or not entries:
                held_cache[account, date] = {}
            else:
                appended_at = appended_at or _append_start(file, into)
                held_cache[account, date] = _held_before_append(entries, account, date, *appended_at)
        return held_cache[account, date].get(currency, Decimal(0))

    before = _held_before_the_day(valid, file_net)
    shorts = {leg.at: leg for leg in _short_legs(_cost_legs(valid, {}), before, backwards=_goes_back(valid))}

    def lots(position: int, *, closed: bool) -> set[tuple[Any, ...]]:
        """What a row opens or closes: a long lot by account and commodity, a short one by its cost too, or by None for
        one at any cost."""
        found: set[tuple[Any, ...]] = set()
        for number, posting in enumerate(valid[position][1].postings):
            if posting.cost is None or posting.units is None:
                continue
            key, units = (posting.account, posting.units.currency), posting.units.number
            if short := shorts.get((position, number)):
                if (short.units > 0) == closed:
                    found |= {(*key, short.lot[0])} if closed else {(*key, short.lot[0]), (*key, None)}
            # A null units number interpolates at booking, so its sign is unknown
            # here; it books no reorder either way (w5/801).
            elif (eager and not closed) if units is None else units and (units < 0) == closed:
                found.add(key)
        return found

    opens = [lots(position, closed=False) for position in range(len(valid))]
    closes = [lots(position, closed=True) for position in range(len(valid))]
    earlier: dict[Any, set[tuple[Any, ...]]] = {}
    accumulated: set[tuple[Any, ...]] = set()
    for date in sorted(slots):
        earlier[date] = set(accumulated)
        accumulated.update(lot for position in slots[date] for lot in opens[position])

    ordered = list(valid)
    for date, positions in slots.items():
        buyers = Counter(lot for position in positions for lot in opens[position])
        # The lots each row closes that another row of the date opens.
        supplied = {
            position: {lot for lot in closes[position] if buyers[lot] > (lot in opens[position])}
            for position in positions
        }
        if not any(supplied.values()):
            continue

        def held(lot: tuple[Any, ...], date: Any = date) -> bool:
            if len(lot) == 2:
                return lot in earlier[date] or file_net((lot[0], lot[1]), date) != 0
            return before((lot[0], lot[1]), date) < 0

        def in_turn(rows: list[int], supplied: dict[int, set[tuple[Any, ...]]] = supplied) -> bool:
            there: set[tuple[Any, ...]] = set()
            for position in rows:
                if any(lot not in there and not held(lot) for lot in supplied[position]):
                    return False
                there |= opens[position]
            return True

        listed = list(positions)
        for traded in [] if eager else _trading_shorts(positions, opens, closes):
            if _goes_back(valid) or not in_turn(traded):
                for place, position in zip(sorted(map(listed.index, traded)), traded[::-1], strict=True):
                    listed[place] = position
        # Only a row that stays where it is supplies the rows listed after it:
        # a sale judged to book against a transfer that then moves would be
        # written ahead of it and open a short instead (w1/302).
        there: set[tuple[Any, ...]] = set()
        staying, moved = [], []
        for position in listed:
            needed = supplied[position]
            if needed and (eager or any(lot not in there and not held(lot) for lot in needed)):
                moved.append(position)
            else:
                staying.append(position)
                there |= opens[position]
        rearranged = [*staying, *_suppliers_first(moved, opens, supplied)]
        for place, position in zip(positions, rearranged, strict=True):
            ordered[place] = valid[position]
    return ordered


def _goes_back(rows: Sequence[tuple[int, Any]]) -> bool:
    """Whether a batch lists later dates first, as a broker's file does that has the newest row on top."""
    return bool(rows) and rows[0][1].date > rows[-1][1].date


def _trading_shorts(
    day: list[int], opens: Sequence[set[tuple[Any, ...]]], closes: Sequence[set[tuple[Any, ...]]]
) -> list[list[int]]:
    """The rows of a date that trade with one that covers a short, linked by the commodities of an account."""
    left = {position: {lot[:2] for lot in opens[position] | closes[position]} for position in day}
    groups = []
    for position in day:
        if position in left and any(len(lot) == 3 for lot in closes[position]):
            group, linked = [position], left.pop(position)
            while found := [other for other, moved in left.items() if not linked.isdisjoint(moved)]:
                group += found
                linked = linked.union(*(left.pop(other) for other in found))
            groups.append(sorted(group))
    return groups


def _named_lots_first(rows: list[tuple[int, Any]]) -> list[tuple[int, Any]]:
    """`rows` with each day's sales at cost in the order of how closely they name their lot, `{}` last."""
    sales: dict[Any, list[tuple[int, int]]] = {}
    for position, (_, directive) in enumerate(rows):
        named = [
            sum(term is not None for term in (leg.cost.number, leg.cost.date, leg.cost.label))
            for leg in directive.postings
            if leg.cost is not None and leg.units is not None and (leg.units.number or 0) < 0
        ]
        if named:
            sales.setdefault(directive.date, []).append((-min(named), position))
    ordered = list(rows)
    for of_day in sales.values():
        for (_, slot), (_, position) in zip(of_day, sorted(of_day), strict=True):
            ordered[slot] = rows[position]
    return ordered


def _suppliers_first(
    moved: list[int], bought: Sequence[set[tuple[Any, ...]]], supplied: Mapping[int, set[tuple[Any, ...]]]
) -> list[int]:
    """`moved` with each row after the moved rows that buy a lot it sells, else in input order.

    The rows that move behind a date's others still depend on each other: in a
    newest-first custody chain the sale from B and the A→B transfer that
    fills B both move behind the purchase into A, and the sale must follow
    the transfer (w1/302). A cycle keeps the input order of the rows in it.
    """
    from collections import Counter

    pending = Counter(lot for number in moved for lot in bought[number])
    remaining = list(moved)
    placed: list[int] = []
    while remaining:
        ready = next(
            (
                number
                for number in remaining
                if all(pending[lot] == (lot in bought[number]) for lot in supplied[number])
            ),
            remaining[0],
        )
        remaining.remove(ready)
        pending.subtract(bought[ready])
        placed.append(ready)
    return placed


def _only_preexisting(batch_error: protocol.LedgerError) -> bool:
    """Whether the refused batch adds nothing wrong: the books were already broken (w5/725)."""
    return isinstance(batch_error, refusals.CandidateRejected) and batch_error.preexisting_only


#: Loads `told_apart` spends on the rows left over: each finds the next link of a chain of rows that build on another.
_LOADS_FOR_THE_REST = 3
#: Sums of the units of rows left out that are compared with what an assertion is off by; more of them hit it by chance.
_SUMS_TRIED = 250
#: How many rows a line of a refusal lists by number.
_ROWS_LISTED = 20


@dataclass(frozen=True)
class RefusedRows:
    """A refused batch's rows by position: those to correct, and those that fail only because of them (w1/767)."""

    #: Each row to correct, with its detail lines.
    at_fault: dict[int, list[str]]
    #: Each row that fails only because of others, with those of them that are to be corrected.
    waiting: dict[int, list[int]]
    #: Those of them that can have a fault of their own too: which lot they take hangs on what the others leave.
    unsure: set[int]
    #: Those that the ledger takes without the others, but with other lots than beside them (w1/773).
    held: set[int]
    #: What a plugin says of such a row, which may be its own fault: some name one row at a time.
    said: dict[int, list[str]]
    #: What the refusal says of the errors that no row is named for.
    elsewhere: list[str]
    #: How many rows `--partial` appends, or None where only its own search can tell.
    recoverable: int | None
    #: Whether rows that are not named here may fail for the same reason.
    more: bool

    def waiting_line(self, waiting: Sequence[int], rows: Mapping[int, int] | Sequence[int]) -> str:
        """What to say of rows that wait for the same ones, by the numbers in `rows` that their user counts them by.

        They get no reason of their own: told that its lot is missing, a user
        or an agent recorded that lot by hand (w1/767). A correction can give
        a lot another cost than such a row names, which then fails for that.
        """
        first, one = waiting[0], len(waiting) == 1
        them, causes = _numbered(rows, waiting), _numbered(rows, self.waiting[first])
        row = them[0].upper() + them[1:]
        if first in self.said:
            return f"{row} {'fails' if one else 'fail'} only without {causes}: {'; '.join(self.said[first])}"
        if first in self.held:
            takes, too = ("another lot", "it is") if one else ("other lots", "they are")
            both = "both" if one and len(self.waiting[first]) == 1 else "all of them"
            return (
                f"{row} may take {takes} without {causes}, so {too} left out too. Correct {causes}, "
                f"and send {both} again."
            )
        fails = "may fail" if first in self.unsure else "fails" if one else "fail"
        still = f"{them} only if it still fails" if one else "them only if they still fail"
        return f"{row} {fails} only because of {causes}. Correct {causes}, and change {still} then."

    def waiting_lines(self, rows: Mapping[int, int] | Sequence[int]) -> list[str]:
        """`waiting_line` for all of them, one for those that wait for the same rows."""
        together: dict[tuple[Any, ...], list[int]] = {}
        for number, causes in self.waiting.items():
            said = tuple(self.said.get(number, ()))
            together.setdefault((said, number in self.held, number in self.unsure, *causes), []).append(number)
        lines = [self.waiting_line(waiting, rows) for waiting in together.values()]
        return [*lines, "Other rows may fail for the same reason."] if self.more else lines


def _numbered(rows: Mapping[int, int] | Sequence[int], positions: Iterable[int]) -> str:
    """`row 4`, or `rows 4, 9 and 12`; of many, the first ones and how many more there are."""
    listed = [str(row) for row in sorted(rows[position] for position in positions)]
    if len(listed) > _ROWS_LISTED:
        listed[_ROWS_LISTED:] = [f"{len(listed) - _ROWS_LISTED} more"]
    last = listed.pop()
    return f"rows {', '.join(listed)} and {last}" if listed else f"row {last}"


class _Booked(NamedTuple):
    """What one load made of a batch's rows: the transaction of each, by position, among all entries in their order."""

    rows: dict[int, Any]
    entries: list[Any]
    options: Mapping[str, Any]


class _Trials:
    """Loads of the ledger with some of a batch's rows appended: which rows it refuses, and how it books the others."""

    def __init__(
        self,
        file: Path,
        texts: list[str],
        *,
        allow_errors: bool,
        into: Path | None,
        told: Iterable[lot_specs.ToldRow] = (),
        imported: bool = False,
    ) -> None:
        self.texts = texts
        #: What each refused row is told to take, by its number: a load that leaves it out counts it (w1/775).
        self._told = {row.row: row for row in told}
        self._file = file
        self._allow_errors = allow_errors
        self._into = into
        self._imported = imported
        #: How the whole batch booked, refused or not, the rows that the ledger took last, and those it refused last.
        self.all: _Booked | None = None
        self.taken: _Booked | None = None
        self.refused: _Booked | None = None
        self._last: list[int] | None = None
        self._asked: tuple[list[int], protocol.LedgerError | None, _Booked | None] | None = None
        self._placed: MutableMapping[protocol.LedgerError, tuple[dict[int, list[int]], list[int]]] = (
            weakref.WeakKeyDictionary()
        )

    def batch(self) -> protocol.LedgerError | None:
        """What the ledger refuses the whole batch for, or None when it validates."""
        rows = list(range(len(self.texts)))
        error, self.all = self._load(rows)
        self._keep(rows, error, self.all)
        return error

    def __call__(self, numbers: Collection[int]) -> tuple[protocol.LedgerError | None, dict[int, list[int]]]:
        """What the ledger refuses these rows for, and the errors of each that it names."""
        rows = sorted(numbers)
        if not rows or rows == self._last:
            if not rows:
                self.taken = None
            return None, {}
        error, booked = self._load(rows)
        self._keep(rows, error, booked)
        return error, {rows[position]: errors for position, errors in self.placed(error, rows)[0].items()}

    def look(
        self, numbers: Collection[int]
    ) -> tuple[protocol.LedgerError | None, _Booked | None, dict[int, list[int]]]:
        """How these rows book, what the ledger refuses them for, and the errors of each, for a comparison alone."""
        rows = sorted(numbers)
        if rows == self._last:
            return None, self.taken, {}
        if self._asked is None or self._asked[0] != rows:
            self._asked = rows, *self._load(rows)
        _, error, booked = self._asked
        return error, booked, {rows[at]: errors for at, errors in self.placed(error, rows)[0].items()}

    def _keep(self, rows: list[int], error: protocol.LedgerError | None, booked: _Booked | None) -> None:
        if error is None:
            self._last, self.taken = rows, booked
        else:
            self.refused = booked

    def placed(
        self, error: protocol.LedgerError | None, rows: Sequence[int] | None = None
    ) -> tuple[dict[int, list[int]], list[int]]:
        """`_partitioned_rows` of a refusal of these rows, or of the whole batch."""
        if not isinstance(error, refusals.CandidateRejected):
            return {}, []
        if error not in self._placed:
            texts = self.texts if rows is None else [self.texts[number] for number in rows]
            self._placed[error] = _partitioned_rows(self._file, texts, error, into=self._into)
        return self._placed[error]

    @functools.cached_property
    def ledger_loads(self) -> bool:
        """Whether the ledger takes a write that adds nothing."""
        return self._load([])[0] is None

    def _load(self, rows: Sequence[int]) -> tuple[protocol.LedgerError | None, _Booked | None]:
        texts = [self.texts[number] for number in rows]
        booked: _Booked | None = None

        def collect(entries: list[Any], staged: dict[Path, Path], options: dict[str, Any]) -> None:
            nonlocal booked
            target = write.destination(self._file, self._into)
            original = target.read_bytes() if target.exists() else b""
            starts = {first: row for row, (first, _) in zip(rows, write.appended_spans(original, texts), strict=True)}
            names: dict[str, bool] = {}
            found: dict[int, Any] = {}
            for entry in entries:
                name, row = str(entry.meta.get("filename", "")), starts.get(entry.meta.get("lineno", 0))
                if row is None:
                    continue
                if name not in names:
                    names[name] = staged.get(Path(name), Path(name)).resolve() == target
                if names[name]:
                    found[row] = entry
            booked = _Booked(found, entries, options)

        here = {text.number for text in texts if isinstance(text, refusals.RowText)}
        absent = [told for row, told in self._told.items() if row not in here]
        error = _batch_refusal(
            self._file,
            texts,
            allow_errors=self._allow_errors,
            into=self._into,
            inspect=collect,
            absent=absent,
            imported=self._imported,
        )
        if isinstance(error, refusals.CandidateRejected):
            self._told |= {told.row: told for told in error.told}
        return error, booked


class ImportLoad(Protocol):
    """The ledger loaded with the rows of an import in one order, and what it refuses them for."""

    @property
    def error(self) -> protocol.LedgerError | None: ...
    @property
    def entries(self) -> list[Any]: ...
    @property
    def staged(self) -> Mapping[Path, Path]: ...
    @property
    def options(self) -> Mapping[str, Any]: ...


class ImportOrder(NamedTuple):
    """The order to write the rows of an import in, by their places in the file."""

    rows: list[int]
    #: The rows of each day that are put in another order than the file's, in that order.
    moved: list[list[int]]
    #: The rows of each day that book in several orders, with other lots in each: the file has to say which it is.
    unsure: list[list[int]]


#: How often the rows of an import are put in order: a day can show only once an earlier one is right.
_ROUNDS_FOR_AN_IMPORT = 3
#: How many rows are booked to find the orders of the days of an import, how many for one day, and how many rows a day
#: has at most whose orders are tried.
_ROWS_BOOKED = 8000
_ROWS_BOOKED_FOR_A_DAY = 1500
_ROWS_OF_A_DAY = 100


def _import_order(
    file: Path,
    texts: list[str],
    turns: _RowsInTurn,
    load: Callable[[Sequence[int]], ImportLoad],
    *,
    into: Path | None,
) -> ImportOrder:
    """The order in which an import writes its rows: the file's, unless a sale stands above what it sells (w1/800).

    Beancount books the rows of one date as they stand, and a broker lists the
    newest first. So a vest with the sale for its tax was refused, and a day
    trade was booked as a short that its purchase covered, with the gain in no
    report. Any other file is written as it is, and `load` is asked once.

    `add transactions` takes an order that books (`_booking_order`). Two of
    them can sell other lots, and nobody reads each row of an import. So each
    day of such a file has to have only one: whichever way all of its rows
    book, they take the same lots. Where a day has more, no other day tells
    which it is: a file can list sales above purchases without any order.
    """
    listed = list(range(len(texts)))
    if len({entry.date for entry in turns.typed.values()}) == len(turns.typed):
        return ImportOrder(listed, [], [])
    days = _TradingDays(file, texts, turns, load, into=into)
    if not days.groups or not days.in_trouble():
        return ImportOrder(listed, [], [])

    # A refused row is missing from what the days are booked on: an order counts once the load of it gives it again.
    tried = [listed]
    while True:
        order = tried[-1]
        found, unsure = days.settled(order)
        if found == order or len(tried) > _ROUNDS_FOR_AN_IMPORT:
            break
        tried.append(found)
    books = found == order and load(order).error is None
    if books and not unsure and not days.shorted(order):
        return ImportOrder(order, days.moved(order), [])
    if load(listed).error is None:
        order = order if books else listed
        return ImportOrder(order, days.moved(order), unsure)
    # Nothing is written. What is wrong with a row shows in the order in which the most of the others book, and behind
    # them where it makes one of them fail.
    order, out, _ = min(map(days.told, [*tried, days.turned()]), key=lambda told: (len(told.out), told.early))
    if not days.refused(order) <= {*out}:
        order = days.behind(order, out)
    if load(order).error is None:
        order = listed
    return ImportOrder(order, days.moved(order), unsure)


def import_at_totals[Load: ImportLoad](
    file: Path,
    texts: list[str],
    left_open: Mapping[int, str],
    load: Callable[[list[str]], Load],
    *,
    before: Load,
    seeded: bytes,
    into: Path | None,
) -> tuple[list[str], ImportOrder, Load]:
    """What an import writes where rows state a cost by its total alone, in which order, and the load of it (w1/803).

    Beancount looks for a lot that costs exactly `total / units`. The basis
    that a broker states can be that of several lots, and it is rounded: one of
    three shares bought for 1000.00 USD cost 333.33 USD, which is no lot's. So
    a row that does not book at its total is written as `left_open` has it,
    with the lot left to the account's booking method, where the lots so taken
    cost what the broker says. Where they do not, the books would show another
    gain than the broker's: the row stays as it was, and is refused.

    A purchase so takes up the cent by which its total misses what was paid,
    and not a fee that no posting has. `before` is the ledger without the rows.
    """
    turns = _RowsInTurn(texts, left_open, target=write.destination(file, into).resolve(), seeded=seeded)
    loads = _LoadsAtTotals(texts, left_open, turns, load, before)
    placed = _import_order(file, texts, turns, loads, into=into)
    opened, loaded = loads.settled(placed.rows)
    return [left_open[at] if at in opened else text for at, text in enumerate(texts)], placed, loaded


class _LoadsAtTotals[Load: ImportLoad]:
    """The ledger loaded with the rows of an import in one order or another, each in the form in which it books so."""

    def __init__(
        self,
        texts: list[str],
        left_open: Mapping[int, str],
        turns: _RowsInTurn,
        load: Callable[[list[str]], Load],
        before: Load,
    ) -> None:
        self._texts, self._left_open, self._turns, self._ask = texts, left_open, turns, load
        #: The last load, or the ledger without the rows ahead of the first.
        self._last = before
        self._settled: dict[tuple[int, ...], tuple[frozenset[int], Load]] = {}

    def __call__(self, order: Sequence[int]) -> Load:
        return self.settled(order)[1]

    def settled(self, order: Sequence[int]) -> tuple[frozenset[int], Load]:
        """The rows that are left open in this order, and the load of it.

        The rows are booked in turn first (`_RowsInTurn`), so one load does
        however many of them wait for one another. Where an entry of the
        ledger stands among them that can be booked only by a load, that is
        looked at again in the light of each load.

        This ends for every file: the rows to leave open are looked for until
        they are those of an earlier round, and there are only so many sets of
        them. What would then be written is judged by its own load, whatever
        booking the rows in turn came to, and each further load closes a row.
        """
        key = tuple(order)
        if key not in self._settled:
            self._settled[key] = self._settle(order)
        return self._settled[key]

    def _settle(self, order: Sequence[int]) -> tuple[frozenset[int], Load]:
        opened: frozenset[int] = frozenset()
        if not self._left_open:
            return opened, self._load(order, opened)
        seen: set[frozenset[int]] = set()
        while (found := self._turns.opened(order, self._last)) not in seen:
            seen.add(found)
            opened, loaded = found, self._load(order, found)
        while loaded.error is None and (wrong := opened - self._turns.at_their_totals(opened, order, loaded)):
            opened -= wrong
            loaded = self._load(order, opened)
        return opened, loaded

    def _load(self, order: Sequence[int], opened: Collection[int]) -> Load:
        self._last = self._ask([self._left_open[at] if at in opened else self._texts[at] for at in order])
        return self._last


class _BookedRow(NamedTuple):
    """A row booked on what the accounts hold, what they hold after it, and whether its lots were left open for that."""

    entry: Any
    held: Mapping[str, Any]
    opened: bool


class _BookedDay(NamedTuple):
    """The rows of a date booked on what the accounts hold ahead of it."""

    held: Mapping[str, Any]
    #: The rows whose lots were left open for that.
    opened: set[int]
    #: The rows that are left out: those that do not book, and then those that go short for want of them.
    out: list[int]


class _RowsInTurn:
    """The rows of an import booked one after another, each on what the entries ahead of it leave (w1/812).

    A load tells of a row only how it books beside the others as they are
    written in it. Where the one ahead of it is refused, the units that it
    would bring in are not there, and what the load says of this one is the
    other's mistake: the second transfer through an account was judged while
    the shares had not arrived there, and given up.

    Here each row is booked as Beancount does it, and only once all those
    ahead of it are: at its stated totals, or with its lots left open where
    these then cost what it states. One that books in neither form is left
    out, and so is one that gives up units which that one should have brought
    in, and which Beancount would book as a short. So what is found of the
    others is what holds once those are corrected.
    """

    def __init__(self, texts: list[str], left_open: Mapping[int, str], *, target: Path, seeded: bytes) -> None:
        self._texts, self._seeded = texts, seeded
        #: The rows that trade units at cost, as they are typed, and those that state a cost by its total with it open.
        self.typed = _typed_trades(texts)
        self.left_open = _typed_trades([left_open.get(at, "") for at in range(len(texts))])
        self.rows = {position: _as_row(entry) for position, entry in self.typed.items()}
        self.start = write.appended_spans(seeded, [""])[0][0]
        self.lots = _LotsNamed(self.rows.items(), target, self.start)
        self.options: Mapping[str, Any] = {}

    def show(self, loaded: ImportLoad) -> None:
        """Take in a load, which the ledger's own entries are read from."""
        self.lots.loaded(loaded.entries, loaded.staged, loaded.options)
        self.options = loaded.options

    def opened(self, order: Sequence[int], loaded: ImportLoad) -> frozenset[int]:
        """The rows that book in this order only with their lots left open."""
        return frozenset(row for day in self.days(order, loaded) for row in day.opened)

    def days(
        self,
        order: Sequence[int],
        loaded: ImportLoad,
        arranged: Callable[[list[int], Mapping[str, Any]], list[int]] = lambda rows, held: rows,
    ) -> Iterator[_BookedDay]:
        """Book the rows of this order, date by date.

        `arranged` is asked for another order of the rows of a date, given
        what the accounts hold ahead of them.
        """
        from beancount.core.data import Transaction
        from beancount.core.inventory import Inventory

        self.show(loaded)
        turns: list[tuple[datetime.date, int, int | None, Any]] = [
            (entry.date, entry.meta.get("lineno") or 0, None, entry)
            for entry in loaded.entries
            if isinstance(entry, Transaction) and not self.lots._of_batch(entry)
        ]
        turns += [(self.typed[row].date, line, row, None) for line, row in self._lines(order) if row in self.typed]
        held: Mapping[str, Any] = {account: Inventory() for account in self.lots._methods}
        began = False
        for _, of_day in itertools.groupby(sorted(turns, key=lambda turn: turn[:2]), key=lambda turn: turn[0]):
            day = [(line, row, entry) for _, line, row, entry in of_day]
            rows = [row for _, row, _ in day if row is not None]
            if not rows:
                for *_, entry in day:
                    held = self._after(entry, held) if began else _add_lots(held, entry)
                continue
            began = True
            ahead = itertools.takewhile(lambda turn: turn[0] < self.start, day)
            turn = iter(arranged(rows, functools.reduce(lambda held, turn: self._after(turn[2], held), ahead, held)))
            booked = self._day([(line, None if row is None else next(turn), entry) for line, row, entry in day], held)
            held = booked.held
            yield booked

    def _day(self, day: Sequence[tuple[int, int | None, Any]], held: Mapping[str, Any]) -> _BookedDay:
        """The entries of a date booked on what the accounts hold."""
        short: list[int] = []
        while True:
            after, opened, early, refused = held, set(), [], []
            for _, row, entry in day:
                if row is None:
                    after = self._after(entry, after)
                elif (booked := self.book(row, after)) is None:
                    refused.append(row)
                else:
                    unheld = [(row, *lot) for lot in self._unheld(row, booked.entry, after)]
                    if unheld and row in short:
                        continue
                    early += unheld
                    after = booked.held
                    if booked.opened:
                        opened.add(row)
            # A row can stand ahead of the one of its day that brings its units in. Any other goes short for good.
            left = {row for row, account, lot in early if _units_of(after[account], lot) < 0}.difference(short)
            if not left:
                return _BookedDay(after, opened, [*refused, *(row for row in short if row not in refused)])
            short += sorted(left)

    def book(self, row: int, held: Mapping[str, Any], *, as_given: bool = False) -> _BookedRow | None:
        """How a row books on what the accounts hold: as it is given, or else, unless it has to be so, with its lots
        left open, if these then cost what it states. None where it does not book."""
        exact = self._book(self.typed[row], held)
        left_open = None if as_given else self.left_open.get(row)
        if left_open is not None and (exact is None or not self._balances(exact[0])):
            found = self._book(left_open, held)
            if found is not None and self._balances(found[0]) and _costs_as_stated(left_open, found[0]):
                return _BookedRow(*found, opened=True)
        return exact and _BookedRow(*exact, opened=False)

    def bringing_in(self, row: int) -> set[int]:
        """The rows that bring in, on the day of this one, the very lot that it gives up."""
        return {
            other.row
            for key, move in self.lots._given.get(row, ())
            for other in self._brought.get((key, move.date, move.lot[0]), ())
            if lot_specs._lot_matches(move.lot, other.lot)
        }

    @functools.cached_property
    def _brought(self) -> dict[tuple[tuple[str, str], datetime.date, Decimal | None], list[_Moved]]:
        """What the rows bring in at cost, by account and commodity, date, and the cost of a unit."""
        brought: dict[tuple[tuple[str, str], datetime.date, Decimal | None], list[_Moved]] = {}
        for key, moves in self.lots._moves.items():
            for move in moves:
                if move.units > 0:
                    brought.setdefault((key, move.date, move.lot[0]), []).append(move)
        return brought

    def _after(self, entry: Any, held: Mapping[str, Any]) -> Mapping[str, Any]:
        """What the accounts hold after an entry of the ledger, booked as its file has it: a sale of `{}` can take
        another lot beside the rows. Where that cannot be told, it is taken as the load booked it."""
        from bea_engine.ledger.reader import declared_entry

        moved = {leg.account for leg in entry.postings if leg.cost is not None}
        if moved.isdisjoint(held):
            return held
        name = Path(str(entry.meta.get("filename", "")))
        typed = declared_entry(entry._replace(meta={**entry.meta, "filename": str(self.lots._load[1].get(name, name))}))
        if isinstance(typed, type(entry)) and typed.date == entry.date and moved <= held.keys():
            if booked := self._book(typed, held):
                return booked[1]
        return _add_lots({**held, **{account: copy.copy(held[account]) for account in moved & held.keys()}}, entry)

    def _book(self, typed: Any, held: Mapping[str, Any]) -> tuple[Any, Mapping[str, Any]] | None:
        """An entry as Beancount books it, and what the accounts hold after it."""
        from beancount.core.inventory import Inventory
        from beancount.parser import booking_full

        after = {**held, **{leg.account: copy.copy(held.get(leg.account, Inventory())) for leg in typed.postings}}
        booked, errors = booking_full.book([typed], self.options, self.lots._methods, after)  # type: ignore[no-untyped-call]
        return None if errors or not booked else (booked[0], after)

    def _balances(self, entry: Any) -> bool:
        from beancount.core import interpolate

        tolerances = interpolate.infer_tolerances(entry.postings, self.options)  # type: ignore[no-untyped-call]
        return bool(interpolate.compute_residual(entry.postings).is_small(tolerances))  # type: ignore[no-untyped-call]

    def _unheld(self, row: int, booked: Any, held: Mapping[str, Any]) -> Iterator[tuple[str, Any]]:
        """The lots that a row gives up as a short, by account, though it says that they are held there."""
        from beancount.core.data import Booking
        from beancount.core.position import Cost

        must = {key for key, move in self.lots._given.get(row, ()) if move.must}
        for key, lots in _lots_moved(booked).items():
            account, commodity = key
            if key not in must or self.lots._methods[account] is Booking.NONE:
                continue
            for lot, units in lots.items():
                at = commodity, Cost(*lot)
                if units < 0 and _units_of(held[account], at) <= 0:
                    yield account, at

    def at_their_totals(self, rows: Collection[int], order: Sequence[int], loaded: ImportLoad) -> set[int]:
        """Those of `rows` whose lots cost what each of their postings states as a total, by the cent for each lot."""
        from beancount.core.data import Transaction

        self.show(loaded)
        lines = dict(self._lines(order))
        found: set[int] = set()
        for entry in loaded.entries:
            if not isinstance(entry, Transaction) or not self.lots._of_batch(entry):
                continue
            row = lines.get(entry.meta["lineno"])
            if row is not None and row in rows and _costs_as_stated(self.left_open[row], entry):
                found.add(row)
        return found

    def _lines(self, order: Sequence[int]) -> Iterator[tuple[int, int]]:
        """The first line of each row in this order, and the row."""
        spans = write.appended_spans(self._seeded, [self._texts[row] for row in order])
        return ((line, row) for (line, _), row in zip(spans, order, strict=True))


def _units_of(held: Any, lot: Any) -> Decimal:
    """How many units of a lot an account holds."""
    return held[lot].units.number if lot in held else Decimal(0)


def _add_lots(held: Mapping[str, Any], entry: Any) -> Mapping[str, Any]:
    """Add the lots that a booked entry moves to what the accounts hold."""
    from beancount.core.position import Cost

    for leg in entry.postings:
        if leg.account in held and isinstance(leg.cost, Cost) and unheld_lots._states_units(leg):
            held[leg.account].add_position(leg)
    return held


def _costs_as_stated(typed: Any, booked: Any) -> bool:
    """Whether the lots each posting books cost the total that it states; `typed` has its lines counted on their own."""
    for leg in typed.postings:
        total = getattr(leg.cost, "number_total", None)
        if not isinstance(total, Decimal):
            continue
        line = booked.meta["lineno"] + leg.meta["lineno"] - typed.meta["lineno"]
        lots = [lot for lot in booked.postings if lot.cost is not None and unheld_lots._line(lot) == line]
        cost = sum((abs(lot.units.number) * lot.cost.number for lot in lots), Decimal(0))
        if not lots or not rounding.same_to_the_cent(cost, total, leg.cost.currency, len(lots)):
            return False
    return True


def _typed_trades(texts: Sequence[str]) -> dict[int, Any]:
    """The transactions among these texts that move units at cost, by position, as they are typed: not booked."""
    from beancount.core.data import Transaction
    from beancount.parser import parser

    starts: dict[int, int] = {}
    lines: list[str] = []
    for position, text in enumerate(texts):
        if "{" in text:
            starts[len(lines) + 1] = position
            lines += [*text.rstrip().split("\n"), ""]
    if not starts:
        return {}
    entries, _, _ = parser.parse_string("\n".join(lines))
    trades = {
        starts[entry.meta["lineno"]]: entry
        for entry in entries
        if isinstance(entry, Transaction) and any(leg.cost is not None for leg in entry.postings)
    }
    return dict(sorted(trades.items()))


def _as_row(entry: Any) -> Any:
    """A transaction as it is typed, as the row of a batch that says the same."""
    from bea_engine.ledger.models import Cost, Posting, PostingPrice, TransactionDirective, Units

    def told(of: Any, part: str) -> Any:
        found = getattr(of, part, None)
        return found if isinstance(found, Decimal | str | datetime.date) else None

    def posting(leg: Any) -> Any:
        units, cost, price = leg.units, leg.cost, leg.price
        return Posting.model_construct(
            account=leg.account,
            units=Units.model_construct(number=told(units, "number"), currency=told(units, "currency"))
            if told(units, "currency")
            else None,
            cost=Cost.model_construct(
                number=told(cost, "number_per"),
                number_total=told(cost, "number_total"),
                currency=told(cost, "currency"),
                date=told(cost, "date"),
                label=told(cost, "label"),
            )
            if cost is not None
            else None,
            price=PostingPrice.model_construct(number=told(price, "number"), currency=told(price, "currency"))
            if told(price, "number") is not None
            else None,
        )

    return TransactionDirective.model_construct(date=entry.date, postings=[posting(leg) for leg in entry.postings])


class _ToldOrder(NamedTuple):
    """An order in which to tell what the rows of an import are refused for."""

    order: list[int]
    #: The rows that do not book in it, and how many stand above one that brings in the very lot that they give up.
    out: list[int]
    early: int


class _TradingDays:
    """The rows of an import that trade the same lots on one day, and how they book in an order of all rows (w1/800).

    A day here is the rows of one date that share a commodity: what the others
    of the date do, no lot of these depends on.
    """

    def __init__(
        self,
        file: Path,
        texts: list[str],
        turns: _RowsInTurn,
        load: Callable[[Sequence[int]], ImportLoad],
        *,
        into: Path | None,
    ) -> None:
        self._file, self._into = file, into
        self._texts, self._turns, self._load = texts, turns, load
        self._listed = list(range(len(texts)))
        self._rows, self._lots = turns.rows, turns.lots
        self._crossed: dict[tuple[int, ...], frozenset[int]] = {}

    @functools.cached_property
    def groups(self) -> list[list[int]]:
        """The rows of each day that can book in another way elsewhere in it, as the file lists them."""
        dates: dict[datetime.date, list[tuple[int, Any]]] = {}
        for position, row in self._rows.items():
            dates.setdefault(row.date, []).append((position, row))
        shared = [day for day in dates.values() if self._depends(day)]
        if not shared:
            return []
        mixed = _costed_in_two_currencies([*self._load(self._listed).entries, *self._rows.values()])
        groups = []
        for left in shared:
            while left:
                related = _related(left, left[0][0], mixed)
                if self._depends([row for row in left if row[0] in related]):
                    groups.append(sorted(related))
                left = [row for row in left if row[0] not in related]
        return groups

    def _depends(self, day: Sequence[tuple[int, Any]]) -> bool:
        """Whether the order of these rows of a date can decide on a lot: that one of them takes, or a later one."""
        if len(day) > 1 and any(_takes_a_lot(row) for _, row in day):
            return True
        moved = [key for _, row in day for key in {(leg.account, leg.units.currency) for leg in _at_cost(row)}]
        return any(moved.count(key) > 1 for key in self._open_after(day))

    @functools.cached_property
    def _open(self) -> dict[tuple[str, str], datetime.date]:
        """The last date on which a row leaves open which lot it takes, for each account and commodity."""
        last: dict[tuple[str, str], datetime.date] = {}
        for row in self._rows.values():
            for leg in _at_cost(row):
                if lot_specs._cost_terms(leg.cost, leg.units)[0] is None:
                    key = leg.account, leg.units.currency
                    last[key] = max(last.get(key, row.date), row.date)
        return last

    def _open_after(self, day: Sequence[tuple[int, Any]]) -> set[tuple[str, str]]:
        """The accounts and commodities of these rows from which a row of a later date takes any lot."""
        moved = {(leg.account, leg.units.currency) for _, row in day for leg in _at_cost(row)}
        return {key for key in moved if key in self._open and self._open[key] > day[0][1].date}

    def moved(self, order: Sequence[int]) -> list[list[int]]:
        """The days whose rows are not in the order of the file, each as `order` has it."""
        places = {position: place for place, position in enumerate(order)}
        days = [sorted(day, key=places.__getitem__) for day in self.groups]
        return [day for day in days if day != sorted(day)]

    def turned(self) -> list[int]:
        """The order of the file with the rows of each day the other way round, in the places that they have."""
        return self._placed(self._listed, [day[::-1] for day in self.groups])

    @staticmethod
    def _placed(order: Sequence[int], days: Iterable[Sequence[int]]) -> list[int]:
        """`order` with the rows of each of these days in the order given, in the places that they have."""
        rows = {row: next_ for day in days for next_ in [iter(day)] for row in day}
        return [next(rows[row]) if row in rows else row for row in order]

    def crossed(self, order: Sequence[int]) -> frozenset[int]:
        """The rows that open a lot that they should close (`_LotsNamed.crossed`)."""
        if (key := tuple(order)) not in self._crossed:
            self._turns.show(self._load(order))
            self._crossed[key] = self._lots.crossed(order, [self._texts[position] for position in order])
        return self._crossed[key]

    @functools.cached_property
    def _shorts(self) -> frozenset[int]:
        """The rows that open a short where the file lists them."""
        self._turns.show(self._load(self._listed))
        return self._lots.shorts(self._listed, self._texts)

    def shorted(self, order: Sequence[int]) -> bool:
        """Whether one of them books a gain, which then stands in no report of the gains."""
        options = self._load(order).options
        return any(_sells_for_a_gain(self._rows[row], options) for row in self.crossed(order))

    def in_trouble(self) -> bool:
        """Whether the file's order is not taken as it is, for a trade that another order may book."""
        if self._load(self._listed).error is None:
            return self.shorted(self._listed)
        return not self.refused(self._listed).isdisjoint(self._rows)

    def told(self, order: list[int]) -> _ToldOrder:
        """An order with the rows that do not book in it."""
        out = [row for day in self._turns.days(order, self._load(self._listed)) for row in day.out]
        places = {row: place for place, row in enumerate(order)}
        early = sum(any(places[row] < places[by] for by in self._turns.bringing_in(row)) for row in self._rows)
        return _ToldOrder(order, out, early)

    def behind(self, order: Sequence[int], last: Sequence[int]) -> list[int]:
        """`order` with these rows behind the others of their day."""
        ranks = {row: rank for rank, row in enumerate([*order, *last])}
        return self._placed(order, [sorted(day, key=ranks.__getitem__) for day in self.groups])

    def refused(self, order: Sequence[int]) -> set[int]:
        """The rows that an error names in this order, but for balances and pads: no order moves what is held in all."""
        error = self._load(order).error
        if not isinstance(error, refusals.CandidateRejected) or error.preexisting_only:
            return set()
        texts = [self._texts[position] for position in order]
        named, _ = _partitioned_rows(self._file, texts, error, into=self._into)
        return {order[position] for position, errors in named.items() if not _only_unsettled(error, errors)}

    def settled(self, order: Sequence[int]) -> tuple[list[int], list[list[int]]]:
        """`order` with each day in the one way that all of its rows book, and the days that book in more.

        These stay as the file lists them. One that books so counts only beside
        a day that does not: the file may well be right, and refused for a typo.
        """
        unsure: list[list[int]] = []
        found: list[list[int]] = []
        stuck = False
        left = _ROWS_BOOKED
        shorts = self._shorts
        places = {position: place for place, position in enumerate(order)}

        def arranged(rows: list[int], held: Mapping[str, Any]) -> list[int]:
            nonlocal left, stuck
            days = []
            for group in self._of_date.get(self._rows[rows[0]].date, ()):
                day = sorted(group, key=places.__getitem__)
                later = self._open_after([(position, self._rows[position]) for position in day])
                orders = _DayOrders(day, self._turns, shorts, later)
                try:
                    if only := orders.only(held, most=min(left, _ROWS_BOOKED_FOR_A_DAY)):
                        days.append(only)
                except _SeveralWays:
                    days.append(group)
                    unsure.append(group)
                    stuck = stuck or not orders.books(group, held)
                finally:
                    left = max(left - orders.booked, 0)
            found.extend(days)
            return self._placed(rows, days)

        for _ in self._turns.days(order, self._load(order), arranged):
            pass
        placed = self._placed(order, found)
        return placed, unsure if stuck or self.moved(placed) else []

    @functools.cached_property
    def _of_date(self) -> dict[datetime.date, list[list[int]]]:
        """The `groups` of each date."""
        dates: dict[datetime.date, list[list[int]]] = {}
        for group in self.groups:
            dates.setdefault(self._rows[group[0]].date, []).append(group)
        return dates


def _at_cost(row: Any) -> list[Any]:
    """The postings of a row that move units at cost."""
    return [leg for leg in row.postings if leg.cost is not None and leg.units is not None]


def _takes_a_lot(row: Any) -> bool:
    """Whether a row gives units at cost up, or leaves open what those that it takes in cost, as a cover may."""
    return any(
        leg.units.number is None or leg.units.number < 0 or lot_specs._cost_terms(leg.cost, leg.units)[0] is None
        for leg in _at_cost(row)
    )


def _sells_for_a_gain(row: Any, options: Mapping[str, Any]) -> bool:
    """Whether a row prices units at cost at another rate than their cost, beside an income account for the gain."""
    income = options.get("name_income", "Income")
    rates = [
        (lot_specs._cost_terms(leg.cost, leg.units)[0], leg.price.number)
        for leg in row.postings
        if leg.cost is not None and leg.price is not None
    ]
    return any(unheld_lots._root(leg.account) == income for leg in row.postings) and any(
        cost is None or not unheld_lots._same_rate(cost, price) for cost, price in rates
    )


class _SeveralWays(Exception):
    """The rows of a day book in several orders, and take other lots in each."""


class _DayOrders:
    """The orders in which the rows of one day all book, on what the accounts hold ahead of it (w1/800).

    Each row is booked here by itself, as Beancount does it, so no order costs
    a load of the ledger. An order in which a row opens the lot that it should
    close, and a later one closes it, is none of them. Nor is one in which a
    row opens a short, but for those that do so where the file lists them: a
    sale of units that nothing brings in books once the account is empty.

    Another lot can cost the same to the cent. So a row that gives up the very
    lot that one of the others brings in is not left open ahead of that one,
    unless the day books in no other order, as where the lot went out on it.
    """

    def __init__(
        self,
        day: Sequence[int],
        turns: _RowsInTurn,
        shorts: Collection[int],
        later: Collection[tuple[str, str]],
    ) -> None:
        self._turns, self._shorts = turns, shorts
        self._rows = {position: turns.typed[position] for position in day}
        closing = self._closing = turns.lots._closing
        self._methods = turns.lots._methods
        #: The accounts and commodities of which a later row takes any lot, and what the first order leaves for it.
        self._later = later
        self._left_there: Any = None
        self.booked = 0
        self._most = 0
        #: Rows that trade the same are one: which of them goes first tells nothing.
        self._alike = {
            position: (
                tuple(leg._replace(meta=None) for leg in row.postings),
                frozenset((key, given) for of, key, given in closing if of == position),
            )
            for position, row in self._rows.items()
        }
        self._takes: dict[int, Any] = {}
        self._rest: dict[Any, list[int] | None] = {}
        self._awaits = {position: turns.bringing_in(position).intersection(day) - {position} for position in day}

    def only(self, held: Mapping[str, Any], *, most: int) -> list[int] | None:
        """The order in which all rows book: the one given, the reverse of it, or the first that does; None without one.

        Raises `_SeveralWays` where another one gives a row other lots, or
        leaves them otherwise for a later one, and where more than `most` rows
        would have to be booked to tell.

        Shares withheld for the tax of a vest at its own price read as a short
        that the vest covers, unless the file runs backwards. Where no order
        opens that short, as beside an older lot, the vest brought them in.
        """
        self._most = most
        sales = {leg for leg in self._closing if leg[2]}
        for closing in [self._closing] if sales == self._closing else [self._closing, sales]:
            self._closing = closing
            for waiting in [True, False] if any(self._awaits.values()) else [False]:
                self._rest.clear()
                if order := self._first(held, waiting):
                    return order
        return None

    def _first(self, held: Mapping[str, Any], waiting: bool) -> list[int] | None:
        """The order that `only` gives, with the rows `waiting` for the one that brings their lot in, or not."""
        listed = list(self._rows)
        if len(listed) <= _ROWS_OF_A_DAY:
            with contextlib.suppress(_SearchedEnough):
                first = self._complete(tuple(listed), held, frozenset(), waiting)
                return listed[::-1] if first != listed and self.books(listed[::-1], held, waiting) else first
        # Too many to try them all. Where no row has two lots to choose from, any order that books is the same.
        if self._later or self._may_choose(held):
            raise _SeveralWays
        bought_first = sorted(listed, key=lambda position: _takes_a_lot(_as_row(self._rows[position])))
        orders = listed, listed[::-1], bought_first
        return next((order for order in orders if self.books(order, held, waiting)), None)

    def books(self, order: Sequence[int], held: Mapping[str, Any], waiting: bool = False) -> bool:
        """Whether all of the rows book in this order."""
        opened: frozenset[Any] = frozenset()
        for at, position in enumerate(order, 1):
            step = self._book(position, held, opened, order[at:] if waiting else ())
            if step is None:
                return False
            held, opened, _ = step
        return True

    def _complete(
        self, left: tuple[int, ...], held: Mapping[str, Any], opened: frozenset[Any], waiting: bool
    ) -> list[int] | None:
        """The first order of the rows `left` that books on what is `held` after the others."""
        if not left:
            there = self._as_taken(held, self._later)
            self._left_there = self._left_there or there
            if there != self._left_there:
                raise _SeveralWays
            return []
        state = left, opened, self._as_taken(held)
        if state in self._rest:
            return self._rest[state]
        first: list[int] | None = None
        tried = set()
        for position in left:
            if self._alike[position] in tried:
                continue
            tried.add(self._alike[position])
            if self.booked >= self._most:
                raise _SearchedEnough
            others = tuple(other for other in left if other != position)
            step = self._book(position, held, opened, others if waiting else ())
            if step is None:
                continue
            after, now_opened, took = step
            rest = self._complete(others, after, now_opened, waiting)
            if rest is None:
                continue
            if self._takes.setdefault(position, took) != took:
                raise _SeveralWays
            first = first or [position, *rest]
        self._rest[state] = first
        return first

    def _as_taken(self, held: Mapping[str, Any], of: Collection[tuple[str, str]] | None = None) -> tuple[Any, ...]:
        """The lots held, or those `of` some accounts and commodities, in the order in which each account's method takes
        them: of one date, as they came in."""
        from beancount.core.data import Booking

        ranks = {Booking.FIFO: "date", Booking.LIFO: "date", Booking.HIFO: "number"}
        taken: list[Any] = []
        for account, method in self._methods.items():
            lots = [
                (key, lot.units.number)
                for key, lot in held[account].items()
                if lot.cost is not None and (of is None or (account, key[0]) in of)
            ]
            if rank := ranks.get(method):
                taken.append(tuple(sorted(lots, key=lambda lot, rank=rank: getattr(lot[0][1], rank))))  # type: ignore[misc]
            else:
                taken.append(frozenset(lots))
        return tuple(taken)

    def _book(
        self, position: int, held: Mapping[str, Any], opened: frozenset[Any], awaited: Sequence[int]
    ) -> tuple[Mapping[str, Any], frozenset[Any], Any] | None:
        """What the accounts hold after a row, with the lots that rows opened which should close one, and what it took;
        None where it does not book, closes such a lot, or opens a short that it does not open in the file.

        It may not be left open ahead of those `awaited` that bring in the very lot that it gives up.
        """
        from beancount.core.position import Cost

        self.booked += 1
        booked = self._turns.book(position, held, as_given=not self._awaits[position].isdisjoint(awaited))
        if booked is None:
            return None
        sold = covered = False
        for key, lots in _lots_moved(booked.entry).items():
            for lot, units in lots.items():
                there = held[key[0]].get((key[1], Cost(*lot))) if key[0] in held else None
                if there is not None and there.units.number * units < 0:
                    if (key, lot) in opened:
                        return None
                    covered = covered or units > 0
                else:
                    sold = sold or units < 0
                    if (position, key, units < 0) in self._closing:
                        opened |= {(key, lot)}
        # A split or a move of a short takes the old one back.
        if sold and not covered and position not in self._shorts:
            return None
        return booked.held, opened, tuple(sorted((leg._replace(meta=None) for leg in booked.entry.postings), key=str))

    def _may_choose(self, held: Mapping[str, Any]) -> bool:
        """Whether a row can find two lots that fit what it says, there before the day or brought in on it."""
        there: dict[tuple[str, str, bool], set[tuple[Any, ...]]] = {}
        legs = [(row.date, leg) for row in self._rows.values() for leg in _as_row(row).postings if leg.cost is not None]
        if any(leg.units is None or leg.units.number is None for _, leg in legs):
            return True
        for account, lots in held.items():
            for lot in lots:
                if lot.cost is not None:
                    key = account, lot.units.currency, lot.units.number > 0
                    there.setdefault(key, set()).add(lot_specs._cost_terms(lot.cost, lot.units))
        for date, leg in legs:
            key = leg.account, leg.units.currency, leg.units.number > 0
            there.setdefault(key, set()).add(lot_specs._cost_terms(leg.cost, leg.units, date))
        return any(
            sum(
                lot_specs._lot_matches(lot_specs._cost_terms(leg.cost, leg.units), lot)
                for lot in there.get((leg.account, leg.units.currency, leg.units.number < 0), ())
            )
            > 1
            for _, leg in legs
        )


def told_apart(
    file: Path, texts: list[str], batch_error: protocol.LedgerError, *, allow_errors: bool, into: Path | None
) -> RefusedRows | None:
    """`_told_apart` for the rows of an import, which has loaded them itself."""
    told = batch_error.told if isinstance(batch_error, refusals.CandidateRejected) else ()
    trials = _Trials(file, texts, allow_errors=allow_errors, into=into, told=told, imported=True)
    return _told_apart(trials, batch_error)


def _told_apart(trials: _Trials, batch_error: protocol.LedgerError) -> RefusedRows | None:
    """The rows a refused batch's errors name, apart from those that fail only because of them (w1/767).

    A purchase with a typo is one row to correct, though the sale of its lot
    fails as soon as the purchase is left out. Who then corrects the sale
    books something that never happened. The batch's own errors are read with
    every row in the ledger, so a row that fails only once the rows they name
    are left out has no fault of its own. One that they name as well has none
    when all it misses is a lot that another of them would bring in, or takes
    too many of, and may have none when another would change which lots there
    are to choose from (`_RefusedLots`).

    The rows left over are confirmed with one more load, and with another for
    each link of a chain of rows that build on one another, up to
    `_LOADS_FOR_THE_REST`, however long the batch is: a trial per row cost a
    full load of the ledger each (w5/123). None means that the errors name no
    row.
    """
    judged = _JudgedRows(trials, batch_error)
    if not judged.named:
        return None
    left = [number for number in range(len(trials.texts)) if number not in judged.named]
    error, failing = trials(left)
    # The number is given where it is known: no row is taken after all once those beside it are left out, or left out
    # because it would take another lot.
    recoverable = len(left) if error is None and not judged.again and not judged.hanging(left) else None
    for load in range(1, _LOADS_FOR_THE_REST + 1):
        if not failing or not isinstance(error, refusals.CandidateRejected):
            break
        judged.rest(error, failing, left)
        left = [number for number in left if number not in failing]
        if not left:
            recoverable = 0
        if load < _LOADS_FOR_THE_REST:
            error, failing = trials(left)
    if error is not None and _only_preexisting(error):
        recoverable = 0  # The ledger refuses every write by itself.
    return judged.told(recoverable=recoverable, more=bool(left and failing))


def _left_out(trials: _Trials, batch_error: protocol.LedgerError | None, unread: Mapping[int, Any]) -> RefusedRows:
    """The rows of a refused batch that `--partial` leaves out: those to correct, and those that need them (w1/773).

    Rows are left out round by round, each time those that a load of the
    others names, until the ledger takes what is left. So it does not matter
    which way round the file lists them: a trial of the rows in input order
    refused a sale whose purchase came later in a file that lists the newest
    first, and told its user to record that lot by hand. A round leaves out at
    least one row, and all that wait for the rows before it, so a purchase with
    a typo and forty sales of its lot take two loads and not one for each.

    A row that was refused only beside another, such as a purchase after a
    sale that went short, is tried again without that one. And a row that the
    ledger takes is still left out where it would take another lot than it
    does beside the others (`_JudgedRows.hanging`): under FIFO, `{}` books at
    the cost of the next lot when the purchase before it is missing, and
    nothing says so.

    A balance assertion that only the rows left out would meet costs the last
    rows it counts (`_JudgedRows.offset`), and what else no row can be named
    for, such as an assertion that the batch breaks by itself, is searched for
    row by row (`_InOrder`). `unread` gives the rows refused before the ledger
    was read, as they were sent, by positions below zero.

    No set of rows is loaded twice: where trying rows again leads back to one,
    they are left out for good, so the rounds end.
    """
    judged = _JudgedRows(trials, batch_error, unread)
    search = _InOrder(trials)
    left = [number for number in range(len(trials.texts)) if number not in judged.named or number in judged.again]
    error, failing = trials(left) if judged.named else (batch_error, {})
    loaded = {tuple(left)}
    while True:
        if error is None:
            out = judged.hold_back(left)
            if not out:
                break
        elif failing and isinstance(error, refusals.CandidateRejected):
            out = judged.rest(error, failing, left)
        elif not (out := judged.offset(error, left)):
            counted, last = judged.counted(error, left), judged.counted_out(error, left)
            for number, refusal, errors, tried in search.refused(left, error, counted, last):
                judged.searched(number, refusal, errors, tried)
                out.add(number)
        kept = set(left) - out
        left = sorted(kept | judged.again)
        if tuple(left) in loaded:
            left = sorted(kept - judged.again)
        loaded.add(tuple(left))
        error, failing = trials(left)
    return judged.told(left, recoverable=len(left))


class _Asserted(NamedTuple):
    """A balance assertion that fails: of what, before which day, and by how many units too many."""

    account: str
    commodity: str
    day: datetime.date
    off: Decimal


class _JudgedRows:
    """Which rows of a batch are to correct, and which need others, as one refusal after another names them."""

    def __init__(
        self, trials: _Trials, error: protocol.LedgerError | None, unread: Mapping[int, Any] | None = None
    ) -> None:
        self._trials = trials
        self._lots = _RefusedLots(trials.texts, unread or {}, trials.all)
        placed, unplaced = trials.placed(error)
        self._elsewhere: list[str] = []
        #: Each row the batch's own errors name, with its detail lines.
        self.named: dict[int, list[str]] = {}
        #: The rows refused only beside others, which may be right once these are left out.
        self.again: set[int] = set()
        self._at_fault: dict[int, list[str]] = {}
        self._needs: dict[int, list[int]] = {}
        self._unsure: set[int] = set()
        self._held: set[int] = set()
        self._said: dict[int, list[str]] = {}
        self._unread = set(unread or ())
        #: The rows that did not book as they are written with all the others there.
        self._unbooked = set(self._unread)
        self._every_error = error is None
        self._broken: set[tuple[Path, int | None]] = set()
        self._undone = False
        if isinstance(error, refusals.CandidateRejected):
            self._elsewhere = error.details_at(unplaced)
            self._every_error, self._broken = error.every_error, error.entries_failed()
            #: Whether a row makes an entry of the ledger fail, so that later rows find other lots than there are.
            self._undone = any(error.undone_at(at) is not None for at in range(len(error.locations)))
            self.named = {number: error.details_at(placed[number]) for number in sorted(placed)}
            self._lots.add(error, placed)
            self._unbooked |= {number for number in placed if self._lots.misbooked(number)}
        self._first()

    def _first(self) -> None:
        """Judge the rows that the batch's own errors name."""
        named, lots, trials, needs, unsure = self.named, self._lots, self._trials, self._needs, self._unsure
        needs.update({number: givers for number in named if (givers := lots.givers(number))})
        undoing = {number for number in named if lots.undoes(number)}
        error: protocol.LedgerError | None = None
        still: dict[int, list[int]] = {}
        shown: dict[int, list[int]] = {}
        proven = False
        retold: dict[int, list[str]] = {}
        doubted = {number: others for number in named if number not in needs and (others := lots.misled_by(number))}
        if tried := {
            number: sorted({*others, *doubted.get(number, ())})
            for number in named
            if number not in needs and ((others := lots.disturbed_by(number)) or number in doubted)
        }:
            # Whether they find their lots without those rows.
            without = {other for others in tried.values() for other in others} - tried.keys()
            error, still = trials([number for number in range(len(trials.texts)) if number not in without])
            proven = error is None or getattr(error, "every_error", False)
            if isinstance(error, refusals.CandidateRejected):
                lots.add_hidden(error, {number: errors for number, errors in still.items() if number not in named})
                # What they are refused for there, and not beside an entry of the ledger that did not book, or beside a
                # row that took the lots they would undo one for.
                shown = {
                    number: errors
                    for number, errors in still.items()
                    if number in named and (number in doubted or any(map(error.causes_at, errors)))
                }
                lots.add(error, shown)
        for number in [number for number in named if number not in needs]:
            others, doubtful = tried.get(number, []), number in doubted
            finds = bool(others) and proven and number not in still
            # A short position is there because of a mistake; what else took units may be right to.
            beside_shorts = bool(others) and all(
                lots.leaves_a_short(other) or lots.only_misleads(other, number) for other in others
            )
            if finds and beside_shorts:
                needs[number] = others
                self.again.add(number)
            elif givers := lots.givers(number):
                needs[number] = givers
            elif finds or (
                others := [
                    other
                    for other in {*others, *(lots.misled_by(number) if doubtful else ())}
                    if other in still and (lots.leaves_a_short(other) or lots.undoes(other))
                ]
            ):
                # Left there, a short position hides what is wrong with a later row, or makes it fail.
                needs[number] = others
                unsure.add(number)
                self.again.add(number)
            elif others := lots.unsettled_by(number) or lots.hidden_givers(number) or lots.mended_by(number):
                needs[number] = others
                unsure.add(number)
            elif (number in shown or (beside_shorts and number in still)) and isinstance(
                error, refusals.CandidateRejected
            ):
                # Its own, and what it is shows without them: beside one, the ledger says that nothing is held. What to
                # write for an old entry was said for all the rows that undo it, though, since they are sent together.
                if number not in undoing:
                    retold[number] = error.details_at(still[number])
        self._at_fault = {number: lines for number, lines in named.items() if number not in needs | retold.keys()}
        for number, lines in retold.items():
            self._at_fault[number] = named[number] if self._clashing(number, lines) else lines
        self._along(needs)

    def _blame(self, number: int, lines: list[str]) -> None:
        """Say that a row is to correct, or that it waits for those that `lines` give other figures than."""
        if others := self._clashing(number, lines):
            self._needs[number] = others
            self._unsure.add(number)
        else:
            self._at_fault[number] = lines

    def _clashing(self, number: int, lines: list[str]) -> list[int]:
        """The rows to correct that got other words for a line of the ledger, where only one of the two can stand."""
        edits = dict(_edits(lines))
        return [
            other
            for other, said in self._at_fault.items()
            if other != number and any(edits.get(place, text) != text for place, text in _edits(said))
        ]

    def _along(self, numbers: Iterable[int]) -> None:
        """What holds for a row that brings in a lot holds for those that need it."""
        for number in sorted(numbers, key=self._lots.place):
            if not self.again.isdisjoint(self._needs[number]):
                self.again.add(number)

    def rest(
        self, error: refusals.CandidateRejected, failing: Mapping[int, list[int]], asked: Collection[int]
    ) -> set[int]:
        """Judge those of the rows `asked` for that fail, and return them."""
        self._judge(error, failing, asked)
        self._every_error = self._every_error or error.every_error
        return set(failing)

    def _judge(
        self, error: refusals.CandidateRejected, failing: Mapping[int, list[int]], asked: Collection[int]
    ) -> None:
        lots, needs = self._lots, self._needs
        lots.add(error, failing)
        tried = self._settle(asked)
        for number, errors in failing.items():
            # A row that undoes an entry does nothing to this one where it is left out.
            others = [other for other in lots.disturbed_by(number) if other in failing or not lots.undoes(other)]
            if givers := lots.givers(number):
                needs[number] = givers
            elif givers := lots.hidden_givers(number):
                needs[number] = givers
                self._unsure.add(number)
                tried.pop(number, None)  # Without the rows it was refused beside, this is what is left to correct.
            elif misleading := lots.misled_by(number, failing):
                needs[number] = misleading
                self._unsure.add(number)
                self.again.add(number)
            elif number not in tried and (
                not self._every_error or lots.at_fault(number) or self._broken & error.entries_failed(errors)
            ):
                # Its own: the batch was refused before all its errors were read, or did not book this row either,
                # or another row had been told of the ledger entry that this one makes fail as well.
                self._blame(number, error.details_at(errors))
            elif others:
                needs[number] = others
                self._unsure.add(number)
                if not failing.keys().isdisjoint(others):
                    self.again.add(number)
            elif number in tried or not (
                # The ledger is as it should be without a row that undid an entry of it.
                roots := [
                    root for root in sorted(self._at_fault.keys() | self._unread) if lots.can_leave_short(root, number)
                ]
            ):
                self._blame(number, error.details_at(errors))
            else:
                needs[number] = lots.alike(number, roots)
                if not lots.explained(number):
                    self._said[number] = [line.removeprefix(refusals._NOT_WRITTEN) for line in error.details_at(errors)]
        self._along(failing.keys() & needs.keys())
        for number, (others, unsure) in tried.items():
            # What was said of it first still holds where those rows are left out.
            if others and number in needs and not any(other in asked and other not in failing for other in others):
                needs[number] = others
                (self._unsure.add if unsure else self._unsure.discard)(number)

    def _settle(self, asked: Collection[int]) -> dict[int, tuple[list[int], bool]]:
        """Take back what was said of the rows to try again that a load was `asked` for, and return that."""
        tried = self.again.intersection(asked)
        self.again -= tried
        needed = {number: (self._needs.pop(number, []), number in self._unsure) for number in tried}
        self._unsure -= tried
        for number in tried:
            self._at_fault.pop(number, None)
            self._said.pop(number, None)
        return needed

    def searched(self, number: int, error: protocol.LedgerError, errors: list[int], tried: Collection[int]) -> None:
        """Judge a row that `_InOrder` found, by the refusal of the rows it `tried` and this one's own errors there."""
        said = error.details
        if isinstance(error, refusals.CandidateRejected):
            if errors:
                self._judge(error, {number: errors}, [number])
                return
            unplaced = self._trials.placed(error, sorted(tried))[1]
            said = error.details_at(unplaced)
            self._lots.add(error, {number: unplaced})
            if others := self._missed(error, tried):
                self._needs[number] = others
                self._said[number] = [line.removeprefix(refusals._NOT_WRITTEN) for line in said]
                return
        self._at_fault[number] = said or [str(error)]

    def offset(self, error: protocol.LedgerError | None, tried: Collection[int]) -> set[int]:
        """The rows `tried` that the ledger's assertions hold without, where rows left out broke them.

        An assertion that the whole batch meets fails once a sale with a typo
        is left out, and then holds only without the purchase of its lot, or
        without as much. No rows are given where one fails for another reason.
        """
        if not isinstance(error, refusals.CandidateRejected) or not (others := self._missed(error, tried)):
            return set()
        if not (out := self.counted_out(error, tried, others)):
            if self._trials.ledger_loads:
                return set()
            # The ledger waits for them itself, so it takes no row before they are there.
            out = set(tried)
        for number in out:
            self._lots.leave_out(number)
            self._needs[number] = others
            self._said[number] = [line.removeprefix(refusals._NOT_WRITTEN) for line in error.details]
        return out

    def counted_out(
        self, error: protocol.LedgerError, tried: Collection[int], missed: Collection[int] | None = None
    ) -> set[int]:
        """Those of the rows `tried` without which, by their units, the ledger's assertions hold again, if any.

        They are the last ones that an assertion counts. Where it fails for
        rows it `missed`, they are the fewest that follow one another, and of
        as few those with a lot that a missed row names, so that a purchase
        and its sale after them stay.
        """
        out: set[int] = set()
        for asserted in sorted(self._assertions(error, tried), key=lambda asserted: asserted.day):
            moved = {number: self._units(number, asserted, self._trials.refused) for number in tried}
            if any(unit is None for units in moved.values() for unit in units):
                return set()
            counted = {number: sum(filter(None, units), Decimal(0)) for number, units in moved.items() if units}
            off = asserted.off - sum(counted[number] for number in out & counted.keys())
            if _same(off, Decimal(0)):
                continue
            order = sorted(counted.keys() - out, key=self._lots.place)
            spans: list[tuple[int, int]] = []
            total, starts = Decimal(0), {Decimal(0): 0}
            for end, number in enumerate(order, start=1):
                total += counted[number]
                begin = starts.get(round(total - off, 2))
                if begin is not None and (missed is not None or end == len(order)):
                    spans.append((begin, end))
                starts[round(total, 2)] = end
            if not spans:
                return set()
            fewest = min(end - start for start, end in spans)
            start, end = max(
                (span for span in spans if span[1] - span[0] == fewest),
                key=lambda span: (any(self._lots.feeds(number, missed or ()) for number in order[slice(*span)]), span),
            )
            out.update(order[start:end])
        return out

    def _missed(self, error: refusals.CandidateRejected, tried: Collection[int]) -> list[int]:
        """The rows left out without which the ledger's assertions fail, where those hold with the whole batch there.

        They do where the batch was not refused for them, or where the rows
        that were not `tried` make up for what they are off by: a sale that
        does not find its lot does not count before it is corrected.
        """
        found: set[int] = set()
        held = self._every_error and not self._broken & error.entries_failed(
            self._trials.placed(error, sorted(tried))[1]
        )
        absent = (set(range(len(self._trials.texts))) | self._lots.left_out(tried)).difference(tried)
        for asserted in self._assertions(error, tried):
            units = {other: legs for other in absent if (legs := self._units(other, asserted, self._trials.all))}
            if not held and not self._make_up(units, asserted):
                return []
            if not (left := units.keys() & (self._at_fault.keys() | self._needs.keys() | self._unread)):
                return []
            found |= left
        return sorted(found)

    def _make_up(self, units: Mapping[int, list[Decimal | None]], asserted: _Asserted) -> bool:
        """Whether some rows make up for what an assertion is off by, each as typed or as would balance it.

        A purchase of 15 units for the price of 13 adds 13 once it is
        corrected, and a mistyped account can be another than the asserted one.
        """
        if any(unit is None for legs in units.values() for unit in legs):
            return False
        typed = {number: sum(filter(None, legs), Decimal(0)) for number, legs in units.items()}
        sums = {Decimal(0)}
        for number, moved in typed.items():
            right = moved - self._lots.excess(number, asserted.commodity)
            sums = {one + more for one in sums for more in (0, moved, right)}
            if len(sums) > _SUMS_TRIED:
                return False
        return any(_same(one, -asserted.off) for one in sums)

    def _units(self, number: int, asserted: _Asserted, booked: _Booked | None) -> list[Decimal | None]:
        """What a row moves of what an assertion counts, with None for an amount that is not known."""
        row = self._lots.row(number)
        # A row that finds no lot loses that posting when it is booked.
        found = booked.rows.get(number) if booked else None
        entry = found if found and len(found.postings) >= len(row.entry.postings) else row.entry
        return [
            None if (units := getattr(leg.units, "number", None)) is None else Decimal(units)
            for leg in entry.postings
            if entry.date < asserted.day
            and (
                f"{leg.account}:".startswith(f"{asserted.account}:")
                or (leg.account in row.accounts and leg.account.partition(":")[0] == asserted.account.partition(":")[0])
            )
            and getattr(leg.units, "currency", None) in (None, asserted.commodity)
        ]

    def counted(self, error: protocol.LedgerError, numbers: Collection[int]) -> set[int]:
        """Those of the rows whose units count for the assertions of the ledger that fail, where nothing else does."""
        assertions = self._assertions(error, numbers)
        return {
            number
            for number in numbers
            for asserted in assertions
            if self._units(number, asserted, self._trials.refused)
        }

    def _assertions(self, error: protocol.LedgerError, tried: Collection[int]) -> list[_Asserted]:
        """The assertions of the ledger that fail, or none where anything else does but the rows `tried`."""
        from beancount.core.data import Balance

        if not isinstance(error, refusals.CandidateRejected):
            return []
        found = []
        unplaced = self._trials.placed(error, sorted(tried))[1]
        for position, kind in zip(unplaced, error.kinds_at(unplaced), strict=True):
            said, line = _ASSERTED.match(kind), error.locations[position][1]
            if said is None or self._trials.all is None:
                return []
            days = [
                entry.date
                for entry in self._trials.all.entries
                if isinstance(entry, Balance) and (entry.account, entry.meta.get("lineno")) == (said["account"], line)
            ]
            off = Decimal(said["units"].replace(",", "")) * (1 if said["way"] == "much" else -1)
            found.append(_Asserted(said["account"], said["currency"], max(days, default=datetime.date.max), off))
        return found

    def hold_back(self, taken: list[int]) -> set[int]:
        """Those of the rows the ledger takes that are left out all the same (`hanging`)."""
        for number in self._settle(taken):
            self._lots.forget(number)
        hanging = self.hanging(taken)
        self._needs.update(hanging)
        for number in hanging:
            self._lots.leave_out(number)
            # One that the whole batch was refused for is told so, as without `--partial`.
            (self._unsure if number in self.named else self._held).add(number)
        # Beside such a row, others missed a lot that it took in place of its own.
        self.again.update(number for number in self._at_fault if self._lots.beside(number, hanging))
        return set(hanging)

    def hanging(self, taken: list[int]) -> dict[int, list[int]]:
        """Rows that take other lots only because others are left out, with those others (w1/773).

        The ledger says nothing of them: under FIFO, a `{}` sale books at the
        cost of the next lot when the purchase before it is missing, and a
        gain that is left to fill in follows. Where a row left out did book in
        the whole batch, as one whose cash is mistyped does, how this one
        booked beside it shows whether that changes. Where it did not, by a
        mistyped account or lot, the row is held back if it can.
        """
        lots, now = self._lots, self._trials.taken
        out = lots.left_out(taken)
        hanging = {number: others for number in taken if (others := lots.bought_unread(number))}
        sales = [number for number in taken if number not in hanging and lots.row(number).takes]
        moving = [number for number in taken if number not in hanging and lots.row(number).moves()]
        batch, unbooked = self._compared(out) if out and moving else (None, set())
        if batch is None or now is None:
            return hanging
        for number in moving:
            if openers := self._opening(number, out, batch):
                hanging[number] = openers
        booked = {
            number
            for number in sales
            if number not in hanging
            and len(getattr(batch.rows.get(number), "postings", ())) >= len(lots.row(number).entry.postings)
        }
        changed: dict[tuple[str, str], list[int]] = {}
        for number in sorted(booked):
            before, after = _lots_moved(batch.rows[number]), _lots_moved(now.rows.get(number))
            for key in before.keys() | after.keys():
                if before.get(key) != after.get(key):
                    changed.setdefault(key, []).append(number)
        for key, numbers in changed.items():
            # Those that took a lot of a row left out cannot book the same without it. What they do not take then is
            # what the later ones take instead, so these are looked at again once they are left out.
            brought = {
                lot
                for other in out
                for lot, units in _lots_moved(batch.rows.get(other)).get(key, {}).items()
                if units > 0
            }
            first = [
                number
                for number in numbers
                if any(units < 0 and lot in brought for lot, units in _lots_moved(batch.rows[number])[key].items())
            ]
            for number in first or numbers:
                hanging[number] = lots.moving(number, key, out) or lots.alike(number, out)
        left = _LotsLeft(now, sales)
        for number in sales:
            # Units sent there and back on one day pass for held, though the purchase they came from is left out.
            for key in left.short(number):
                if number not in hanging and (others := lots.moving(number, key, out)):
                    hanging[number] = others
        asked = {
            number: others
            for number in sales
            if number not in hanging
            and (others := lots.concerning(number, out, booked=number in booked, unbooked=unbooked))
        }
        if asked:
            gone = {other: _lots_moved(batch.rows.get(other)) for other in out - unbooked}
            for number, others in asked.items():
                shown = gone if number in booked else None
                if others := lots.reaching(number, others, left, shown, unbooked=unbooked):
                    hanging[number] = others
        return hanging

    def _opening(self, number: int, out: Collection[int], batch: _Booked) -> list[int]:
        """Those of the rows left `out` that open a short which this row closed beside them (w1/791).

        Without them, Beancount books what it closes as units bought and says nothing. A short that a sale of units not
        held left behind is none that a purchase was to close.
        """
        entry, found = batch.rows.get(number), set[int]()
        for key, lots in _lots_moved(entry).items():
            openers = [
                other
                for other in out
                if self._lots.place(other) < self._lots.place(number) and not self._lots.leaves_a_short(other)
                for lot, units in _lots_moved(batch.rows.get(other)).get(key, {}).items()
                if units < 0 < lots.get(lot, 0)
            ]
            if not openers:
                continue
            before = itertools.takewhile(lambda one: one is not entry, batch.entries)
            if sum(sum(_lots_moved(one).get(key, {}).values()) for one in before) < 0:
                found.update(openers)
        return sorted(found)

    def _compared(self, out: Collection[int]) -> tuple[_Booked | None, set[int]]:
        """The load that shows how rows book beside those left `out`, and which of these did not book.

        That is the whole batch, but for an entry of the ledger that failed in
        it: that gave back the lots it takes, which later rows then took, or
        took others. No correction leaves it so, but for a restated gain. So
        the rows that undo one are not in the load that the others are judged
        by, and count as rows that did not book (w1/779).
        """
        gone = {number for number in out if self._undone and self._lots.undoes(number)}
        if not gone or self._trials.all is None:
            return self._trials.all, self._unbooked
        error, booked, named = self._trials.look(set(range(len(self._trials.texts))) - gone)
        lots = _RefusedLots(self._trials.texts, {}, booked)
        if isinstance(error, refusals.CandidateRejected):
            lots.add(error, named)
        return booked, self._unread | gone | {number for number in named if lots.misbooked(number)}

    def told(self, left: Collection[int] = (), *, recoverable: int | None, more: bool = False) -> RefusedRows:
        """What to say of the rows but those `left`, which the ledger takes."""
        needs = {number: others for number, others in self._needs.items() if number not in left}
        waiting = self._lots.causes(needs)
        for number in waiting:  # in the order they book, so that a doubt goes along the chain
            if not self._unsure.isdisjoint(needs[number]):
                self._unsure.add(number)
        return RefusedRows(
            at_fault=self._at_fault,
            waiting=waiting,
            unsure=self._unsure,
            held=self._held,
            said=self._said,
            elsewhere=self._elsewhere,
            recoverable=recoverable,
            more=more,
        )


def _lots_moved(entry: Any | None) -> dict[tuple[str, str], dict[tuple[Any, ...], Decimal]]:
    """The units that a booked transaction brings in or takes of each lot, by account and commodity."""
    moved: dict[tuple[str, str], dict[tuple[Any, ...], Decimal]] = {}
    for leg in getattr(entry, "postings", None) or ():
        if leg.cost is not None and isinstance(getattr(leg.units, "number", None), Decimal):
            of = moved.setdefault((leg.account, leg.units.currency), {})
            lot = lot_specs._cost_terms(leg.cost, leg.units)
            of[lot] = of.get(lot, Decimal(0)) + leg.units.number
    return moved


class _LotsLeft:
    """What some of a batch's rows took in a load, and what they left of each lot (w1/773)."""

    def __init__(self, load: _Booked, numbers: Collection[int]) -> None:
        from beancount.core.data import Booking, Open, Transaction

        self._booking = load.options.get("booking_method") or Booking.STRICT
        self._methods: dict[str, Any] = {}
        self._took: dict[int, dict[tuple[str, str], dict[tuple[Any, ...], Decimal]]] = {}
        rows = {id(load.rows[number]): number for number in numbers if number in load.rows}
        self._held: dict[tuple[str, str], dict[tuple[Any, ...], Decimal]] = {}
        held = self._held
        for entry in load.entries:
            if isinstance(entry, Open):
                self._methods[entry.account] = entry.booking
            if not isinstance(entry, Transaction):
                continue
            moved = _lots_moved(entry)
            for key, lots in moved.items():
                of = held.setdefault(key, {})
                for lot, units in lots.items():
                    of[lot] = of.get(lot, Decimal(0)) + units
            if (number := rows.get(id(entry))) is not None:
                self._took[number] = {
                    key: {lot: held[key][lot] for lot, units in lots.items() if units < 0}
                    for key, lots in moved.items()
                }

    def after(self, number: int, key: tuple[str, str]) -> dict[tuple[Any, ...], Decimal]:
        """Each lot of an account and commodity that the row took units of, and how many it left."""
        return self._took.get(number, {}).get(key, {})

    def short(self, number: int) -> list[tuple[str, str]]:
        """The accounts and commodities where the row took units of a lot that ends up with less than none."""
        took = self._took.get(number, {})
        return [key for key, lots in took.items() if any(self._held[key][lot] < 0 for lot in lots)]

    def comes_before(self, account: str, lot: tuple[Any, ...], taken: Collection[tuple[Any, ...]]) -> bool:
        """Whether the account's booking method would take units of `lot` before the last of those `taken`."""
        from beancount.core.data import Booking

        method = self._methods.get(account) or self._booking
        if method in (Booking.FIFO, Booking.LIFO):
            dates = [one[2] for one in taken]
            return lot[2] is None or (lot[2] <= max(dates) if method is Booking.FIFO else lot[2] >= min(dates))
        if method is Booking.HIFO:
            return lot[0] is None or lot[0] >= min(one[0] for one in taken)
        return any(lot != one for one in taken)


#: The accounts and commodities that a refusal says a row names wrongly.
_MISNAMED = re.compile(r"Invalid reference to \w+ account '(?P<account>[^']+)'|Invalid currency (?P<currency>\S+) for ")
_UNBALANCED = "Transaction does not balance"
#: What Beancount says of a sale that finds no lot, or too few units, which no other sale can be missing for.
_MISSING = (
    unheld_lots.NO_LOT_HELD,
    "No position matches ",
    "Not enough lots to reduce ",
    "Too many missing numbers for currency group ",
)
#: What Beancount says of a posting that gives units up and finds no lot for them, or cannot tell which.
_NO_LOT_FOUND = re.compile(
    rf"{unheld_lots.NO_LOT_HELD}$"
    r'|(No position matches|Ambiguous matches for|Not enough lots to reduce) "?(-|Posting\(.*?units=-)'
    r"|Too many missing numbers for currency group "
)
#: What Beancount says of a sale that leaves its lot open, where the lots held are not the ones it was written for.
_CHOOSING = ("Ambiguous matches for ", "Too many missing numbers for currency group ", _UNBALANCED)
#: The amounts by which a transaction does not balance, and the lots of which a sale takes more units than there are.
_MISSED_BY = re.compile(rf"^{_UNBALANCED}: \((?P<amounts>.*)\)")
_TOO_FEW = re.compile(r'^Not enough lots to reduce ".*?": (?P<amounts>.*)')
#: What Beancount says of a balance assertion that fails.
_ASSERTED = re.compile(
    r"Balance failed for '(?P<account>[^']+)': expected \S+ (?P<currency>\S+) != .* \((?P<units>\S+) too (?P<way>\w+)\)"
)
#: One of them, as Beancount prints it.
_AMOUNT = re.compile(r"(?:^|, )(?P<number>-?\d[\d,]*(?:\.\d+)?(?:E[-+]?\d+)?) (?P<currency>[^\s,{]+)")


def _amounts(said: re.Pattern[str], kinds: Iterable[str]) -> list[tuple[str, Decimal]]:
    """Each amount, currency first, that errors of one sort list."""
    return [
        (amount["currency"], Decimal(amount["number"].replace(",", "")))
        for kind in kinds
        if (listed := said.match(kind))
        for amount in _AMOUNT.finditer(listed["amounts"])
    ]


def _same(one: Decimal, other: Decimal) -> bool:
    """Whether two amounts of money differ by no more than a statement's rounding."""
    return abs(one - other) < Decimal("0.01")


def _drops(kind: str) -> bool:
    """Whether an error keeps the postings of its transaction out of the ledger."""
    return standing._UNBOOKED.search(kind) is not None and not kind.startswith(_UNBALANCED)


class _Undone(NamedTuple):
    """An entry of the ledger that a row makes fail (w1/761)."""

    kind: str
    #: As typed.
    entry: Any
    #: Whether the row does so without the others of the batch.
    alone: bool

    def place(self) -> tuple[datetime.date, int]:
        return self.entry.date, self.entry.meta.get("lineno") or 0


class _Unread(NamedTuple):
    """A posting at cost whose amount cannot be read, of a row refused before the ledger was, and if it takes units."""

    account: str
    commodity: str
    takes: bool
    text: str


@dataclass(frozen=True)
class _RefusedRow:
    """A refused row as written, and what its errors say of it."""

    entry: Any
    kinds: list[str]
    #: Which load says so, as a count of them; 0 where none refused it.
    load: int
    #: The entries of the ledger that it makes fail, whose errors are not among its own.
    undone: list[_Undone]
    #: What it names that its errors call wrong.
    accounts: set[str]
    currencies: set[str]
    #: By how much it does not balance, by currency.
    off: dict[str, Decimal]
    #: How many units it finds of a lot that it takes more of.
    held: Decimal
    #: Its postings at cost that add units, and those that take some, each with the lot it names. A purchase that
    #: forgot its cost is one of them, at the cost that would make it balance.
    brings: list[tuple[Any, tuple[Any, ...]]]
    takes: list[tuple[Any, tuple[Any, ...]]]
    unread: tuple[_Unread, ...] = ()

    def misses_a_lot(self) -> bool:
        """Whether all it is refused for is a lot that it does not find as it names it.

        A sale that leaves the cost to its lot weighs what the lot does, so
        it also fails to balance when that cost is wrong. No lot is missed on
        an account that is not open.
        """
        return not self.undone and self.only_misses_lots()

    def only_misses_lots(self) -> bool:
        return not self.accounts and all(
            any(lot[0] is None for _, lot in self.takes)
            if kind.startswith(_UNBALANCED)
            else kind == unheld_lots.NO_LOT_HELD or standing._UNBOOKED.search(kind) is not None
            for kind in self.kinds
        )

    def moves(self) -> list[tuple[Any, tuple[Any, ...]]]:
        return [*self.brings, *self.takes]

    def on(self, leg: Any, account: str, commodity: str) -> bool:
        """Whether one of its postings is on an account and commodity, or names another one wrongly."""
        return (leg.account == account or leg.account in self.accounts) and (
            leg.units.currency == commodity or leg.units.currency in self.currencies
        )

    def moves_on(self, account: str, commodity: str) -> bool:
        """Whether it moves units of a commodity at cost on an account, or may mean to."""
        return (
            bool(self.hides(account, commodity))
            or self.recosts(account, commodity) is not None
            or any(self.on(leg, account, commodity) for leg, _ in self.moves())
        )

    def recosts(self, account: str, commodity: str) -> datetime.date | None:
        """The day of an entry it undoes that brings units in there at what the lots it gives up cost, if any."""
        for undone in self.undone:
            brings, takes = _lots_named(undone.entry)
            if any(lot[0] is None for _, lot in takes) and any(
                lot[0] is None and (leg.account, leg.units.currency) == (account, commodity) for leg, lot in brings
            ):
                return cast(datetime.date, undone.entry.date)
        return None

    def hides(self, account: str, commodity: str) -> list[_Unread]:
        """Its postings that cannot be read on an account and commodity, or that may be meant for it."""
        named = {account, *self.accounts}
        return [posting for posting in self.unread if posting.account in named and posting.commodity == commodity]

    def may_bring(self, account: str, commodity: str, bought: datetime.date | None = None) -> bool:
        """Whether one of these can bring in a lot, of that date if one is given."""
        dates = (None, self.entry.date)
        return any(
            not posting.takes
            and (bought in dates or self.entry.date == datetime.date.min or str(bought) in posting.text)
            for posting in self.hides(account, commodity)
        )

    def booked(self) -> bool:
        """Whether its lots move although it is refused."""
        return self.load > 0 and all(
            kind.startswith(_UNBALANCED) or not standing._UNBOOKED.search(kind) for kind in self.kinds
        )

    def chooses(self) -> bool:
        """Whether all it is refused for is which of the lots there are it takes, on an account that holds some."""
        named_right = not self.accounts and not self.currencies
        return bool(self.kinds) and named_right and all(kind.startswith(_CHOOSING) for kind in self.kinds)

    def forgets_a_cost(self) -> bool:
        return any(leg.cost is None for leg, _ in self.brings)


class _RefusedLots:
    """What a batch's refused rows bring in and take, to tell which of them fail because of another (w1/767).

    Read from their text, since booking drops a row that finds no lot.
    """

    def __init__(self, texts: list[str], unread: Mapping[int, Any], load: _Booked | None) -> None:
        from beancount.core.data import Open

        self._texts = texts
        self._load = load
        #: The accounts the ledger opens. What sells a `{}` lot of any other is refused for the lot, not for the name.
        self._open = {entry.account for entry in load.entries if isinstance(entry, Open)} if load else None
        self._rows = {number: _unread_row(item) for number, item in unread.items()}
        for row in self._rows.values():
            row.accounts.update(self._unopened(row.entry, *(posting.account for posting in row.unread)))
        self._read: dict[int, _RefusedRow] = {}
        self._loads = 0

    def _unopened(self, entry: Any, *others: str) -> set[str]:
        named = {*others, *(leg.account for leg in getattr(entry, "postings", None) or ())}
        return set() if self._open is None else named - self._open

    @functools.cached_property
    def _bought(self) -> set[str]:
        """The commodities that the ledger or a row brings in at a cost; a sale of another one names it wrongly."""
        held = {
            leg.units.currency
            for entry in (self._load.entries if self._load else ())
            for leg in getattr(entry, "postings", None) or ()
            if leg.cost is not None and leg.units.number > 0
        }
        rows = [*(self.row(number) for number in range(len(self._texts))), *self._rows.values()]
        brought = (posting.commodity for row in rows for posting in row.unread if not posting.takes)
        return held.union(brought, (leg.units.currency for row in rows for leg, _ in row.brings))

    def add(self, error: refusals.CandidateRejected, named: Mapping[int, list[int]]) -> None:
        """Take in the rows `error` names, each with the positions of its errors.

        Those of an entry of the ledger that a row makes fail are not its own.
        """
        from beancount.parser import parser

        self._loads += 1
        for number, positions in named.items():
            text = self._texts[number]
            entry: Any = next(iter(parser.parse_string(text)[0]), None)
            kinds, undone = [], []
            for at, kind in zip(positions, error.kinds_at(positions), strict=True):
                if error.causes_at(at):
                    alone = any(text is one for one in error.alone_at(at))
                    undone.append(_Undone(kind, error.undone_at(at), alone))
                else:
                    kinds.append(kind)
            misnamed = [found for kind in kinds for found in _MISNAMED.finditer(kind)]
            off = dict(_amounts(_MISSED_BY, kinds))
            brings, takes = _lots_named(entry, off)
            self._rows[number] = _RefusedRow(
                entry,
                kinds,
                load=self._loads,
                undone=undone,
                accounts={found["account"] for found in misnamed if found["account"]} | self._unopened(entry),
                currencies={found["currency"] for found in misnamed if found["currency"]}
                | ({leg.units.currency for leg, _ in takes} - self._bought if self._load else set()),
                off=off,
                held=sum((units for _, units in _amounts(_TOO_FEW, kinds)), Decimal(0)),
                brings=brings,
                takes=takes,
            )

    def row(self, number: int) -> _RefusedRow:
        """A row as written, with what a load refused it for."""
        from beancount.parser import parser

        if number in self._rows:
            return self._rows[number]
        if number not in self._read:
            entry: Any = next(iter(parser.parse_string(self._texts[number])[0]), None)
            self._read[number] = _RefusedRow(entry, [], 0, [], set(), set(), {}, Decimal(0), *_lots_named(entry))
        return self._read[number]

    def leave_out(self, number: int) -> None:
        """Take in a row that the ledger does not refuse."""
        self._rows[number] = self.row(number)

    def beside(self, number: int, others: Collection[int]) -> bool:
        """Whether a refused row misses a lot where one of `others`, before it, takes units."""
        return self.row(number).misses_a_lot() and any(
            other in others for other in self._beside(number, lambda row: True, lambda row: row.takes)
        )

    def forget(self, number: int) -> None:
        """Take a row back that the ledger accepts without those it was refused beside."""
        self._rows.pop(number, None)

    def left_out(self, taken: Collection[int]) -> set[int]:
        return self._rows.keys() - set(taken)

    def add_hidden(self, error: refusals.CandidateRejected, named: Mapping[int, list[int]]) -> None:
        """Take in those of the rows only this later load names that a short position kept an error of unsaid before.

        The others were accepted with every row in the ledger, so nothing failed for them.
        """
        self.add(error, named)
        accepted = [
            number
            for number in named
            if not any(
                self.leaves_a_short(other)
                for other in self._beside(number, lambda row: row.load < self._loads, lambda row: row.takes)
            )
        ]
        for number in accepted:
            del self._rows[number]

    def undoes(self, number: int) -> bool:
        """Whether it makes an entry of the ledger fail (w1/761)."""
        return bool(self._rows[number].undone)

    def misled_by(self, number: int, among: Collection[int] | None = None) -> list[int]:
        """The rows that make an entry of the ledger fail, where that may be why this one is refused (w1/779).

        An entry that does not book gives back the lots it takes and brings
        none in, so what comes after it finds others than there are. That is
        not the fault of a row which only misses a lot, or makes a later entry
        fail, or the same one but not by itself.
        """
        row = self._rows[number]
        if not (row.kinds or row.undone) or not row.only_misses_lots():
            return []
        places = [one.place() for one in row.undone]
        first = min([*places, *([(row.entry.date, math.inf)] if row.kinds else [])])
        alone = any(one.alone for one in row.undone if one.place() == first)
        mine = _commodities(row.entry)
        return [
            other
            for other, that in self._rows.items()
            if other != number
            and (among is None or other in among)
            and any(
                (one.place() < first or (one.place() == first and one.alone and not alone))
                and not mine.isdisjoint(_commodities(one.entry))
                for one in that.undone
            )
        ]

    def only_misleads(self, other: int, number: int) -> bool:
        """Whether all that a row does to a later one is to make an entry of the ledger before it fail."""
        that, row = self._rows[other], self._rows[number]
        moved = {(leg.account, leg.units.currency) for leg, _ in row.moves()}
        return self.undoes(other) and not (row.kinds and any(that.moves_on(*key) for key in moved))

    def can_leave_short(self, other: int, number: int) -> bool:
        """Whether a row can fail for want of another: where one of them undoes an entry, only for the lots it moves."""
        that, row = self.row(other), self._rows[number]
        sold = any(that.on(leg, own.account, own.units.currency) for leg, _ in that.takes for own, _ in row.brings)
        if not (that.undone or row.undone) or self._supplies(that, row) or sold:
            return True
        choosing = bool(row.kinds) and not any(kind.startswith(_MISSING) for kind in row.kinds)
        return choosing and any(that.moves_on(leg.account, leg.units.currency) for leg, _ in row.moves())

    @staticmethod
    def _supplies(other: _RefusedRow, row: _RefusedRow) -> bool:
        """Whether one row brings in what another takes, or may mean to."""
        return any(
            other.may_bring(leg.account, leg.units.currency)
            or any(other.on(bought, leg.account, leg.units.currency) for bought, _ in other.brings)
            for leg, _ in row.takes
        )

    def mended_by(self, number: int) -> list[int]:
        """The rows that did not book as written and may bring in the units that the entries it makes fail lack."""
        row, found = self._rows[number], set[int]()
        for one in row.undone:
            others = [
                other
                for other, that in self._rows.items()
                if _drops(one.kind)
                and that.entry.date <= one.entry.date
                and self.misbooked(other)
                and self._supplies(that, row)
            ]
            if row.kinds or not others:
                return []
            found.update(others)
        return sorted(found)

    def at_fault(self, number: int) -> bool:
        """Whether an error is its own whatever the other rows are: what it names, or its amounts."""
        row = self._rows[number]
        return not row.misses_a_lot() and bool(row.accounts or row.currencies or row.off)

    def givers(self, number: int) -> list[int]:
        """The rows before this one that would bring in a lot it misses, were they right; none for its own fault."""
        row = self._rows[number]
        if not row.misses_a_lot():
            return []
        return [
            other
            for other in self._before(number, lambda other: bool(other.brings), giving=True)
            if any(
                self._gives(self._rows[other], *brought, row, *taken)
                for brought in self._rows[other].brings
                for taken in row.takes
            )
        ]

    def hidden_givers(self, number: int) -> list[int]:
        """The rows before this one that may bring in a lot it misses, in a posting that cannot be read.

        A row whose account holds none at all is told to record its lot. Where
        another that no load has shown brings some in, that would book them
        twice, though the two name the lot differently. One that closes a short
        its account does not have gets those that may open it (w1/791).

        A transfer that misses a lot itself may state a wrong cost. So it also
        may bring in a lot that this row states another cost for (w1/812).
        """
        row, none_held = self._rows[number], self.leaves_a_short(number)
        if set(row.kinds) == {unopened_shorts.NO_SHORT_HELD} and not row.undone:
            wanted = {(leg.account, leg.units.currency) for leg, _ in row.brings}
            return self._before(
                number,
                lambda other: any(
                    any(posting.takes for posting in other.hides(*key))
                    or any(other.on(leg, *key) for leg, _ in other.takes)
                    for key in wanted
                ),
            )
        if not row.misses_a_lot():
            return []

        def gives(other: _RefusedRow) -> bool:
            return any(
                other.may_bring(leg.account, leg.units.currency, None if none_held else lot[2])
                or (none_held and not other.load)
                and any(other.on(bought, leg.account, leg.units.currency) for bought, _ in other.brings)
                for leg, lot in row.takes
            )

        def states_another_cost(other: _RefusedRow) -> bool:
            return other.misses_a_lot() and any(
                other.on(bought, leg.account, leg.units.currency) and lot_specs._lot_matches(lot[1:], brought[1:])
                for bought, brought in other.brings
                for leg, lot in row.takes
                if lot[0] is not None
            )

        return self._before(number, gives) or self._before(number, states_another_cost, giving=True)

    @staticmethod
    def _gives(
        giver: _RefusedRow, bought: Any, lot: tuple[Any, ...], row: _RefusedRow, sold: Any, wanted: tuple[Any, ...]
    ) -> bool:
        misnamed = bought.account != sold.account, bought.units.currency != sold.units.currency
        if misnamed[0] and bought.account not in giver.accounts:
            return False
        if misnamed[1] and bought.units.currency not in giver.currencies:
            return False
        if not lot_specs._lot_matches(wanted[1:], lot[1:]):
            return False
        missed = row.off.get(lot[1], Decimal(0))
        if bought.cost is None:
            cost = lot[0] if wanted[0] is None else wanted[0]
            return not missed and _same(cost * bought.units.number, lot[0] * bought.units.number)
        # Where the lot was there as the purchase has it, only a mistake in its cost explains the sale's error: what
        # its cost per unit is off by, if that is why the purchase does not balance.
        together = giver.load == row.load
        there = together and giver.booked() and not any(misnamed)
        off = giver.off.get(lot[1], Decimal(0)) / bought.units.number
        if wanted[0] is not None and lot[0] is not None:
            return (
                not there
                if wanted[0] == lot[0]
                else _same(lot[0] * bought.units.number, (off + wanted[0]) * bought.units.number)
            )
        if there:
            return bool(missed) and _same(missed, sold.units.number * off)
        return not missed or not together

    def feeds(self, number: int, others: Iterable[int]) -> bool:
        """Whether a row brings in a lot that one of `others` names."""
        return any(
            (bought.account, bought.units.currency) == (sold.account, sold.units.currency)
            and lot_specs._lot_matches(wanted, lot)
            for bought, lot in self.row(number).brings
            for other in others
            for sold, wanted in self.row(other).takes
        )

    def excess(self, number: int, commodity: str) -> Decimal:
        """How many units of a commodity too many a row moves, if that is why it does not balance."""
        off = self.row(number).off
        at_cost = (
            off[lot[1]] / lot[0]
            for leg, lot in self.row(number).moves()
            if leg.units.currency == commodity and lot[0] and lot[1] in off
        )
        return off[commodity] if commodity in off else next(at_cost, Decimal(0))

    def disturbed_by(self, number: int) -> list[int]:
        """The rows before this one that take units although they are refused, on an account it misses a lot of.

        One that sold what was not held leaves a short position, where a later
        purchase does not book, and one that took too many leaves too few.
        """
        if not self._rows[number].misses_a_lot():
            return []
        return self._beside(number, _RefusedRow.booked, lambda other: other.takes)

    def leaves_a_short(self, number: int) -> bool:
        return unheld_lots.NO_LOT_HELD in self._rows[number].kinds

    def misbooked(self, number: int) -> bool:
        """Whether a refused row's lots did not move as it says, so that the load shows nothing of its effect."""
        row = self._rows[number]
        return (
            not row.booked()
            or self.leaves_a_short(number)
            or any(leg.account in row.accounts or leg.units.currency in row.currencies for leg, _ in row.moves())
        )

    def unsettled_by(self, number: int) -> list[int]:
        """The rows before this one that did not book as meant, where that decides which lot it takes, or how much.

        A `{}` sale takes the one lot there is, or the first: a refused sale
        or transfer that leaves its lot behind makes it ambiguous, or gives it
        another cost. One that is ambiguous as well does not: each of them is
        to name its lot. And a purchase may miss the units a sale finds too few.
        """
        row = self._rows[number]
        if not (row.takes and row.misses_a_lot()):
            return []
        if row.chooses():
            return self._beside(number, lambda other: not other.chooses() or other.forgets_a_cost(), _RefusedRow.moves)
        return self._before(number, lambda other: self._lacks(row, other))

    @staticmethod
    def _lacks(sale: _RefusedRow, purchase: _RefusedRow) -> bool:
        """Whether a purchase would balance with the units more that a sale of its lot finds too few."""
        return any(
            (bought.account, bought.units.currency) == (sold.account, sold.units.currency)
            and lot[0] is not None
            and lot_specs._lot_matches(wanted, lot)
            and purchase.off.get(lot[1], Decimal(0)) - (sale.held + sold.units.number) * lot[0] < Decimal("0.01")
            for bought, lot in purchase.brings
            for sold, wanted in sale.takes
        )

    def _beside(
        self, number: int, wanted: Callable[[_RefusedRow], bool], legs: Callable[[_RefusedRow], list[Any]]
    ) -> list[int]:
        """The `wanted` rows before this one with one of these `legs` on an account and commodity of it at cost."""
        moved = [leg for leg, _ in self._rows[number].moves()]
        return [
            other
            for other in self._before(number, wanted)
            if (row := self._rows[other])
            and any(
                row.hides(own.account, own.units.currency)
                or any(row.on(leg, own.account, own.units.currency) for leg, _ in legs(row))
                for own in moved
            )
        ]

    def alike(self, number: int, rows: Iterable[int]) -> list[int]:
        """Those of `rows` that a row which fails without them has a commodity at cost or an account in common with.

        Only the rows before it change what it finds, so a later one is given only where there is none.
        """

        def at_cost(row: _RefusedRow) -> set[str]:
            return {posting.units.currency for posting, _ in row.moves()}

        def accounts(row: _RefusedRow) -> set[str]:
            named = (getattr(part, "account", "") for part in getattr(row.entry, "postings", None) or [row.entry])
            return {account for account in named if account}

        among = [other for other in rows if self.place(other) < self.place(number)] or list(rows)
        for shared in (at_cost, accounts):
            if found := [other for other in among if shared(self.row(other)) & shared(self.row(number))]:
                return found
        return among

    def explained(self, number: int) -> bool:
        """Whether its errors are what a row left out causes: no lot, too few units, or another balance."""
        return all(
            kind == unheld_lots.NO_LOT_HELD or kind.startswith(_UNSETTLED) or standing._UNBOOKED.search(kind)
            for kind in self._rows[number].kinds
        )

    def bought_unread(self, number: int) -> list[int]:
        """The rows refused before the ledger was read that have at a cost what this one moves without any.

        Beside such a purchase, a sale for a price alone is refused with the
        form that takes the lot. Without it, nothing is wrong with it (w1/437).
        """
        found = []
        for other, row in self._rows.items():
            bought = {
                (leg.account, leg.units.currency) for leg, lot in row.brings if lot[1] not in (None, leg.units.currency)
            }
            named = {of for _, of in bought} | {posting.commodity for posting in row.unread}
            if other >= 0 or not any(commodity in self._texts[number] for commodity in named):
                continue
            if self.place(other) < self.place(number) and any(
                (key := (leg.account, getattr(leg.units, "currency", ""))) in bought or row.may_bring(*key)
                for leg in self.row(number).entry.postings
                if leg.cost is None
            ):
                found.append(other)
        return found

    def moving(self, number: int, key: tuple[str, str], others: Collection[int]) -> list[int]:
        """Those of `others` before this row that move units of a commodity at cost on an account, or may mean to."""
        return self._before(number, lambda row: row.moves_on(*key), others)

    def concerning(self, number: int, others: Collection[int], *, booked: bool, unbooked: Collection[int]) -> list[int]:
        """Those of `others` that may move what this row takes, where no load shows how it books beside them.

        That is all of them for a row that the whole batch was refused for,
        and for one that `booked` those that did not themselves, or that bring
        in a lot at a cost which does not balance. A later one of the same day
        concerns it too where it finds too few units of its lot: in another
        order of that day it takes them first.
        """
        place = self.place(number)
        keys = {(leg.account, leg.units.currency) for leg, _ in self.row(number).takes}
        return [
            other
            for other in others
            if (row := self._rows[other]) and any(row.moves_on(*key) for key in keys)
            if (self.place(other) < place and (not booked or other in unbooked or row.off))
            or (place < self.place(other) and self.place(other)[0] == place[0] and row.misses_a_lot())
        ]

    def reaching(
        self,
        number: int,
        others: Collection[int],
        left: _LotsLeft,
        shown: Mapping[int, dict[tuple[str, str], dict[tuple[Any, ...], Decimal]]] | None,
        *,
        unbooked: Collection[int],
    ) -> list[int]:
        """Those of `others` that may change which lots this row takes once they are corrected.

        `shown` is what the other rows left out moved in the load that booked
        this one beside them, or None where none did.
        """
        booked = shown is not None
        found: set[int] = set()
        for leg, wanted in self.row(number).takes:
            account, commodity = leg.account, leg.units.currency
            taken = left.after(number, (account, commodity))
            pinned = wanted[0] is not None and wanted[2] is not None
            if wanted[0] is None:
                # A lot whose cost follows from the lots that a row left out moves (w1/779).
                days = {lot[2] for lot in taken}
                found.update(other for other in others if self._rows[other].recosts(account, commodity) in days)
            if not taken or (pinned and booked):
                continue
            giving: dict[tuple[Any, ...], list[tuple[int, Decimal]]] = {}
            for other in others:
                row, as_typed = self._rows[other], not booked or other in unbooked
                if self.place(other) < self.place(number) and not pinned:
                    if row.hides(account, commodity) or self._brings_first(row, leg, wanted, taken, left, as_typed):
                        found.add(other)
                # One that the ledger took is left out to take another lot, not the one that a sale names.
                gives = as_typed and not (pinned and other >= 0 and not row.kinds)
                for given, named in row.takes if gives else ():
                    for lot in taken:
                        if row.on(given, account, commodity) and self._may_be(lot, named, row.entry.date):
                            giving.setdefault(lot, []).append((other, given.units.number))
            # Units that they would take from a lot are missing there only where this row leaves too few.
            for lot, units in giving.items():
                units += [
                    (other, moved[account, commodity][lot])
                    for other, moved in (shown or {}).items()
                    if lot in moved.get((account, commodity), ()) and self.place(other) < self.place(number)
                ]
                if taken[lot] + sum(number for _, number in units) < 0:
                    found.update(other for other, _ in units)
        return sorted(found, key=self.place)

    @staticmethod
    def _may_be(lot: tuple[Any, ...], named: tuple[Any, ...], date: datetime.date) -> bool:
        """Whether a sale or transfer of that day can mean the lot, though it names the cost or the date wrongly."""
        there = lot[2] <= date or date == datetime.date.min
        return there and (None in (named[0], named[2]) or named[0] == lot[0] or named[2] == lot[2])

    @staticmethod
    def _brings_first(
        row: _RefusedRow,
        sold: Any,
        wanted: tuple[Any, ...],
        taken: Collection[tuple[Any, ...]],
        left: _LotsLeft,
        as_typed: bool,
    ) -> bool:
        """Whether a sale would take units of a lot that the row brings in before the last of those it took."""

        def first(lot: tuple[Any, ...]) -> bool:
            return lot_specs._lot_matches(wanted, lot) and left.comes_before(sold.account, lot, taken)

        for bought, lot in row.brings:
            if row.on(bought, sold.account, sold.units.currency):
                # Where it did book, the sale booked beside the lot as typed, but not at the cost that would balance.
                typed, off = first(lot), row.off.get(lot[1])
                balanced = (lot[0] - off / bought.units.number, *lot[1:]) if off and lot[0] is not None else lot
                if (typed and as_typed) or first(balanced) != typed:
                    return True
        return False

    def causes(self, needs: Mapping[int, list[int]]) -> dict[int, list[int]]:
        """Each row that needs others, with those at the start of the chain: the ones to correct."""
        found: dict[int, list[int]] = {}
        for number in sorted(needs, key=self.place):
            starts: set[int] = set()
            seen, following = {number}, list(needs[number])
            while following:  # a purchase and its sale need each other where an assertion counts both
                row = following.pop()
                if row in found:
                    starts.update(found[row])
                elif row not in needs:
                    starts.add(row)
                elif row not in seen:
                    seen.add(row)
                    following.extend(needs[row])
            found[number] = sorted(starts or needs[number])
        return found

    def place(self, number: int) -> tuple[Any, int]:
        # Beancount books by date, and one day's rows in the order they are appended.
        return getattr((self._rows.get(number) or self.row(number)).entry, "date", datetime.date.max), number

    def _before(
        self,
        number: int,
        wanted: Callable[[_RefusedRow], bool],
        among: Collection[int] | None = None,
        *,
        giving: bool = False,
    ) -> list[int]:
        """The `wanted` rows that book before this one, or would when `giving` it a lot.

        A purchase of the same day goes before the sales of its lot, but one
        whose account is mistyped is not known to be that and stays where it is.
        """
        place = self.place(number)
        return [
            other
            for other, row in self._rows.items()
            if (among is None or other in among)
            and wanted(row)
            and (
                self.place(other) < place
                or (giving and self.place(other)[0] == place[0] and bool(row.accounts or row.currencies))
            )
        ]


def _commodities(entry: Any) -> set[str]:
    """The commodities that a transaction moves at a cost."""
    return {leg.units.currency for leg in getattr(entry, "postings", None) or () if leg.cost is not None and leg.units}


def _lots_named(
    entry: Any, off: Mapping[str, Decimal] | None = None
) -> tuple[list[tuple[Any, tuple[Any, ...]]], list[tuple[Any, tuple[Any, ...]]]]:
    """A row's postings at cost that add units, and those that take some, each with the lot it names.

    `off` is by how much it does not balance, by currency: a purchase that
    forgot its cost adds units at the one that would make it balance.
    """
    off = off or {}
    legs = [
        (posting, posting.cost, posting.units)
        for posting in getattr(entry, "postings", None) or []
        if isinstance(getattr(posting.units, "number", None), Decimal)
    ]
    at_cost = [(leg, cost, units) for leg, cost, units in legs if cost is not None]
    bought = [(leg, lot_specs._cost_terms(cost, units, entry.date)) for leg, cost, units in at_cost if units.number > 0]
    forgot = [
        (leg, (-paid / off[units.currency], currency, entry.date, None))
        for leg, cost, units in legs
        if cost is None and units.number > 0 and off.get(units.currency, Decimal(0)) > 0
        for currency, paid in off.items()
        if currency != units.currency
    ]
    return bought + forgot, [
        (leg, lot_specs._cost_terms(cost, units)) for leg, cost, units in at_cost if units.number < 0
    ]


#: A commodity, as it stands before a cost.
_COMMODITY_AT_COST = re.compile(r"([A-Z][A-Z0-9'._-]*)\s*\{")


def _unread_row(item: Any) -> _RefusedRow:
    """What can be made out of a row that was refused before the ledger was read, from the JSON it was sent as (w1/773).

    Its postings are read one by one, so that a mistyped date or cash leg does
    not hide which lot it buys.
    """
    from beancount.parser import parser
    from pydantic import ValidationError

    from bea_engine.ledger.models import WRITE_INPUT, TransactionDirective

    item = item if isinstance(item, dict) else {}
    try:
        date = datetime.date.fromisoformat(str(item.get("date")))
    except ValueError:
        date = None
    legs: list[Any] = []
    unread: list[_Unread] = []
    sent = item.get("postings")
    for posting in sent if isinstance(sent, list) else []:
        if not isinstance(posting, dict):
            continue
        leg = {field: posting[field] for field in ("account", "amount", "units", "cost") if field in posting}
        header = {"date": (date or datetime.date.min).isoformat(), "narration": "", "postings": [leg]}
        try:
            text = writer.format_transaction(TransactionDirective.model_validate(header, context=dict(WRITE_INPUT)))
            entry: Any = next(iter(parser.parse_string(text)[0]), None)
        except (ValidationError, protocol.LedgerError, ValueError, TypeError):  # such as half a surrogate pair
            entry = None
        if entry is not None and entry.postings:
            legs.extend(entry.postings)
        else:
            account, amount = str(posting.get("account")), str(posting.get("amount"))
            cost, units = posting.get("cost"), posting.get("units")
            named = [(of, amount, amount) for of in _COMMODITY_AT_COST.findall(amount)]
            if cost and isinstance(units, dict):
                named.append((str(units.get("currency")), str(units.get("number")), str(cost)))
            unread += [_Unread(account, of, number.startswith("-"), text) for of, number, text in named]
    from beancount.core.data import EMPTY_SET, Transaction

    entry = Transaction({}, date or datetime.date.min, "*", None, "", EMPTY_SET, EMPTY_SET, legs)
    brings, takes = _lots_named(entry)
    if date is None:
        brings = [(leg, (*lot[:2], getattr(leg.cost, "date", None), lot[3])) for leg, lot in brings]
    return _RefusedRow(entry, [], 0, [], set(), set(), {}, Decimal(0), brings, takes, tuple(unread))


def _edits(lines: Iterable[str]) -> list[tuple[str, tuple[str, ...]]]:
    """Each line to edit by hand that a refusal gives, with what to write there."""
    places: list[tuple[str, tuple[str, ...]]] = []
    for line in lines:
        if line.startswith(rewrites.EDIT_AT):
            places.append((line.partition(", in the ")[0].removesuffix(", write:"), ()))
        elif places and line.startswith("  "):
            places[-1] = places[-1][0], (*places[-1][1], line)
    return places


def rows_told(refused: Mapping[int, list[str]]) -> dict[int, tuple[list[str], list[str]]]:
    """What each refused row is told, by the number its user counts it by, and apart from it the lines to edit by hand.

    Those lines stay lines, to be copied. Rows that together make a
    transaction of the ledger fail have the same ones, given once (w1/761).
    """
    told: dict[int, tuple[list[str], list[str]]] = {}
    given: dict[tuple[str, tuple[str, ...]], int] = {}
    for row, lines in refused.items():
        at = next((n for n, line in enumerate(lines) if line.startswith(rewrites.EDIT_AT)), len(lines))
        said, edits = lines[:at], lines[at:]
        places = _edits(edits)
        if places and all(place in given for place in places):
            rows = sorted({given[place] for place in places})
            named = f"row{'s' * (len(rows) > 1)} {' and '.join(map(str, rows))}"
            said, edits = [*said[:-1], f"The edits under {named} are for this row too."], []
        for place in places:
            given.setdefault(place, row)
        told[row] = said, edits
    return told


class _InOrder:
    """The search for the rows behind an error that names none, such as an assertion of the ledger that a batch breaks.

    Rows are taken in the order Beancount books them, by date and those of one
    day as they are appended. Every leading run that loads is kept and the row
    that breaks it is refused, which keeps a row a later kept row offsets even
    when it fails alone (row 1 of w5/720's four-row case). A trial per row
    would instead judge each row alone after the rows kept before it, but
    those trials cost a full load per row over a growing batch. Bisecting for
    the first refused row costs a load per halving while bad rows are few
    (w5/537); the loads spent past the rows decided accumulate, and once they
    pass one round's worth — bisection then costs more per row than judging in
    order, k·log n past n in aggregate — the rest are judged in order (w5/720).
    A batch that adds nothing wrong to already-broken books never reaches the
    search (w5/725); one that adds its own errors to them would bisect down to
    every row, so it keeps one trial per row.
    """

    def __init__(self, trials: _Trials) -> None:
        self._trials = trials
        self._halvings = math.ceil(math.log2(max(len(trials.texts), 2)))
        self._overspent = 0
        #: The rows searched last, and the leading ones of them that are known to load.
        self._searched: set[int] = set()
        self._kept: list[int] = []

    def refused(
        self, rows: Collection[int], error: protocol.LedgerError, counted: Collection[int], last: Collection[int]
    ) -> list[tuple[int, protocol.LedgerError, list[int], list[int]]]:
        """The first of `rows` to refuse, or all of them where a trial for each costs less.

        Only those `counted` can be behind an assertion that fails, so where
        there are some, all the others are there in every trial: a purchase
        whose sale meets another assertion is not refused for that one. By
        their units, the rows load without the `last` of them, so that is
        tried first. Each row comes with the refusal it met, the positions of
        its own errors in that, and the rows tried.
        """
        order = sorted(counted or rows, key=lambda number: (self._trials.texts[number][:10], number))
        others = sorted(set(rows).difference(order))
        if not self._searched.issuperset(order):
            self._kept = []
        self._searched = set(order)
        low = next((at for at, kept in enumerate(self._kept) if order[at : at + 1] != [kept]), len(self._kept))
        if self._overspent > self._halvings + 1:
            return self._each(others, order, low)
        known, high, loads = low, len(order), 0
        likely = [end for at, number in enumerate(order) if number in last for end in (at, at + 1)][:2]
        errors: list[int] = []
        while high - low > 1:
            middle = next((at for at in likely if low < at < high), (low + high) // 2)
            found, named = self._trials([*others, *order[:middle]])
            loads += 1
            if self._loads(found, named, others):
                low = middle
            else:
                assert found is not None
                high, error, errors = middle, found, named.get(order[middle - 1], [])
        self._kept = order[:low]
        # Loads spent past the rows decided, floored: a sparse head must not
        # subsidize a dense tail's halving searches (w5/720).
        self._overspent = max(0, self._overspent + loads + 1 - (low + 1 - known))
        return [(order[low], error, errors, [*others, *order[:high]])]

    def _each(
        self, others: list[int], order: list[int], low: int
    ) -> list[tuple[int, protocol.LedgerError, list[int], list[int]]]:
        kept, refused = [*others, *order[:low]], []
        for number in order[low:]:
            error, named = self._trials([*kept, number])
            if error is None or self._loads(error, named, others):
                kept.append(number)
            else:
                refused.append((number, error, named.get(number, []), [*kept, number]))
        return refused

    @staticmethod
    def _loads(error: protocol.LedgerError | None, named: Mapping[int, list[int]], others: Collection[int]) -> bool:
        """Whether rows load, or are refused only for some of `others`, which then wait for one that is not tried."""
        return error is None or (
            isinstance(error, refusals.CandidateRejected)
            and error.every_error
            and named.keys() <= set(others)
            and {position for errors in named.values() for position in errors} >= set(range(len(error.locations)))
        )


def _partitioned_rows(
    file: Path, texts: list[str], batch_error: refusals.CandidateRejected, *, into: Path | None
) -> tuple[dict[int, list[int]], list[int]]:
    """Positions in `texts` whose appended lines carry an error, and the errors that went unplaced.

    An error is given by its position in the batch error's `locations`. That
    of an entry in the ledger is that of the rows whose lots it fails for
    (w1/761). One the spans cannot place (a balance assertion the batch
    breaks, or a location outside the appended blocks) no longer sinks the
    placed ones: the caller drops the named rows and searches only the
    remainder (w5/720).
    """
    locations = batch_error.locations
    target = write.destination(file, into)
    try:
        original = target.read_bytes() if target.exists() else b""
        content = write.appended_content(original, texts)
    except (OSError, UnicodeDecodeError):
        return {}, list(range(len(locations)))
    spans = _appended_spans(content, texts)
    rows: dict[int, list[int]] = {}
    unplaced: list[int] = []
    for position, (source, lineno) in enumerate(locations):
        lines = batch_error.causes_at(position)
        if not lines and lineno is not None and Path(source).resolve() == target:
            lines = (lineno,)
        hits = [number for number, (first, last) in enumerate(spans) if any(first <= line <= last for line in lines)]
        if not hits:
            unplaced.append(position)
        for number in hits:
            rows.setdefault(number, []).append(position)
    return rows, unplaced


def _appended_spans(content: str, texts: list[str]) -> list[tuple[int, int]]:
    """Each text's first and last line in `content`, the target with `texts` appended."""
    # Blocks are appended one after another, each after one separating line;
    # walking back from the end gives every block's line span.
    spans: list[tuple[int, int]] = []
    end = content.count("\n")
    for text in reversed(texts):
        size = text.rstrip().count("\n") + 1  # the lexer's line count: `\n` only (w1/136)
        spans.append((end - size + 1, end))
        end -= size + 1
    spans.reverse()
    return spans


def _misbooked_rows(
    file: Path,
    rows: list[tuple[int, Any]],
    zero_net: set[int],
    *,
    allow_errors: bool,
    into: Path | None,
    told: list[lot_specs.ToldRow],
) -> tuple[dict[int, list[str]], set[int]]:
    """Rows that book other than they read, with their details, and those of them that another order may book right.

    `inferred` units whose stated number booking does not interpolate are
    written number-less, so the number would be silently dropped: an edited
    listing must not book something else (w5/1018). A cost that names no
    currency (`{}`) beside another leg in the units' own commodity books as a
    lot costed in itself, the posting a typed `{USD}` is refused for (w1/355).
    A leg sold for a price alone, where its account holds lots of its
    commodity, books as a new short beside them and is told the sale form
    (w1/437); one bought that way books with no cost basis beside them and
    is told the purchase form (w1/440). Units that pay for others quoted in
    them, beside a leg left to take a gain that never comes, are told the sale
    form too (w1/703), and units received for others quoted in them the
    purchase form, except in a `zero_net` row, which has its own refusal
    (w1/706). A purchase whose lot is dated after the row is named at its `cost.date` (w1/549), and a move that adds its
    lots back with no date at that posting's `cost` (w1/555), as is a
    purchase at a cost whose currency booking finds nowhere (w1/637). The batch is
    loaded once, as it would stand, and only when a row has one of those shapes; each marked
    posting is read back from its own line. One that does not book (the
    batch is refused for that) stands aside; ledger validation reports it.
    Judged before the booking order is searched, which a refused row would
    send through every order it tries. A row that gives units up at an open
    cost can find another lot in another order, so it has a short search of
    its own (`_order_of_open_costs`, w1/789). `told` collects what the refused
    rows are told to take (w1/775).
    """
    from beancount.core.data import Transaction
    from beancount.parser import parser

    texts = _row_texts(rows)
    # (row position, posting index, line in the rendered text) for each stated inference.
    marked: list[tuple[int, int, int]] = []
    for position, (_, directive) in enumerate(rows):
        stated = [
            n
            for n, posting in enumerate(directive.postings)
            if posting.units is not None and posting.units.inferred and posting.units.number is not None
        ]
        if not stated:
            continue
        parsed, _, _ = parser.parse_string(texts[position])
        if len(parsed) != 1 or not isinstance(parsed[0], Transaction):
            continue
        lines = [int((posting.meta or {}).get("lineno") or 0) for posting in parsed[0].postings]
        if len(lines) == len(directive.postings):
            marked.extend((position, n, lines[n]) for n in stated)
    if not marked and not any(
        _may_cost_in_itself(d)
        or _priced_without_cost(d)
        or (_amountless_postings(d) and _pays_in_kind(d.postings))
        or index in zero_net
        or _lot_after_row(d)
        or _may_move_undated(d)
        or _may_leave_cost_currency(d)
        for index, d in rows
    ):
        return {}, set()
    target = write.destination(file, into)
    try:
        original = target.read_bytes() if target.exists() else b""
        spans = _appended_spans(write.appended_content(original, texts), texts)
    except (OSError, UnicodeDecodeError):
        return {}, set()  # The batch validation names what is wrong with the file.
    booked: dict[int, Any] = {}
    late: list[added_costs.LateLot] = []
    lots = _LotsNamed(rows, *_append_start(file, into))

    def collect(entries: list[Any], staged: dict[Path, Path], options: dict[str, Any]) -> None:
        lots.loaded(entries, staged, options)
        # Read from the load itself, so a row the ledger refuses for another
        # reason first still has its lot date named (w1/549).
        if spans:
            late.extend(added_costs.late_lots(entries, staged, target.resolve(), spans[0][0] - 1))
        for entry in entries:
            if not isinstance(entry, Transaction):
                continue
            path = Path(entry.meta.get("filename", ""))
            if staged.get(path, path).resolve() != target:
                continue
            for posting in entry.postings:
                line = (posting.meta or {}).get("lineno")
                if isinstance(line, int) and posting.units is not None:
                    booked[line] = posting.units

    self_costs: list[added_costs.SelfCost] = []
    uncosted: list[uncosted_legs.UncostedLeg] = []
    moves: list[lot_moves.UndatedMove] = []
    bare: list[added_costs.CurrencyLessCost] = []
    refused = _batch_refusal(file, texts, allow_errors=allow_errors, into=into, inspect=collect)
    if isinstance(refused, refusals.CandidateRejected):
        told += refused.told
    if isinstance(refused, added_costs.SelfCostRejected):
        self_costs = refused.refused
    elif isinstance(refused, lot_moves.UndatedMoveRejected):
        moves = refused.moves
    elif isinstance(refused, added_costs.CurrencyLessCostRejected):
        bare = refused.costs
    elif isinstance(refused, uncosted_legs.UncostedLegRejected):
        uncosted = refused.legs
    # Any other is judged again, and reported, by the batch validation.
    problems = _placed_uncosted(rows, spans, uncosted, zero_net)
    for item in self_costs:
        placed = next((p for p, (first, last) in enumerate(spans) if first <= item.lineno <= last), None)
        if placed is not None:
            index = rows[placed][0]
            problems.setdefault(index, []).append(
                f"Row {index + 1}, postings.{item.number - 1}: the posting {item.tail}"
            )
    for lot in late:
        placed = next((p for p, (first, last) in enumerate(spans) if first <= lot.lineno <= last), None)
        if placed is not None:
            index = rows[placed][0]
            problems.setdefault(index, []).append(
                f"Row {index + 1}, postings.{lot.number - 1}.cost.date: the posting {lot.tail} {lot.hint}"
            )
    for move in moves:
        placed = next((p for p, (first, last) in enumerate(spans) if first <= move.lineno <= last), None)
        if placed is not None:
            index = rows[placed][0]
            problems.setdefault(index, []).append(
                f"Row {index + 1}, postings.{move.number - 1}.cost: the posting {move.tail} {move.hint}"
            )
    for cost in bare:
        placed = next((p for p, (first, last) in enumerate(spans) if first <= cost.lineno <= last), None)
        if placed is not None:
            index = rows[placed][0]
            problems.setdefault(index, []).append(f"Row {index + 1}, postings.{cost.number - 1}.cost: {cost.tail}")
    for position, n, line in marked:
        index, directive = rows[position]
        units = booked.get(spans[position][0] + line - 1)
        stated = directive.postings[n].units
        if units is None or not isinstance(units.number, Decimal) or units.number == stated.number:
            continue
        problems.setdefault(index, []).append(
            f"Row {index + 1}, postings.{n}.units: states {_plain(stated.number)} {stated.currency} "
            f"as inferred, but booking infers {_plain(units.number)} {units.currency} from the other postings. "
            'Give the inferred number, or drop "inferred" to write the stated one.'
        )
    postings = [*((leg.lineno, leg.number) for leg in uncosted), *((move.lineno, move.number) for move in moves)]
    open_ = [_open_cost_row(rows, spans, *posting) for posting in postings]
    waiting = {
        index
        for index, lines in problems.items()
        if index not in zero_net and open_.count(index) == len(lines) and lots.elsewhere(index)
    }
    return problems, waiting


def _open_cost_row(rows: list[tuple[int, Any]], spans: list[tuple[int, int]], lineno: int, number: int) -> int | None:
    """The row of a refused posting that gives units up and leaves the lot's cost open.

    Which lot that is depends on what books ahead of the row. One with no
    cost at all takes no lot, wherever it books (w1/789).
    """
    for (index, directive), (first, last) in zip(rows, spans, strict=True):
        if first <= lineno <= last:
            return index if _gives_at_open_cost(directive.postings[number - 1]) else None
    return None


def _placed_uncosted(
    rows: list[tuple[int, Any]],
    spans: list[tuple[int, int]],
    legs: list[uncosted_legs.UncostedLeg],
    zero_net: Container[int] = (),
) -> dict[int, list[str]]:
    """Each row's legs with no cost its account holds lots against, named by posting (w1/437, w1/440, w1/457).

    A `zero_net` row keeps only those that outrank that refusal (w1/706).
    """
    problems: dict[int, list[str]] = {}
    for leg in legs:
        placed = next((p for p, (first, last) in enumerate(spans) if first <= leg.lineno <= last), None)
        if placed is not None:
            index = rows[placed][0]
            if index in zero_net and not _outranks_zero_net(leg, _row_gives_up(rows[placed][1])):
                continue
            problems.setdefault(index, []).append(
                f"Row {index + 1}, postings.{leg.number - 1}: {shlex.quote(leg.leg)} {leg.tail} "
                + " ".join([leg.hint, *leg.more])
            )
    return problems


def _lot_currency_rows(
    file: Path, rows: list[tuple[int, Any]], error: protocol.LedgerError, *, into: Path | None
) -> dict[int, list[str]]:
    """Each position in `rows` that `error` refuses for costs with no currency, with what to write in each (w1/698)."""
    if not isinstance(error, added_costs.LotCurrencyRejected):
        return {}
    texts = [writer.format_transaction(directive) for _, directive in rows]
    target = write.destination(file, into)
    try:
        original = target.read_bytes() if target.exists() else b""
        spans = _appended_spans(write.appended_content(original, texts), texts)
    except (OSError, UnicodeDecodeError):
        return {}
    return {
        number: [f"Row {rows[number][0] + 1}, postings.{item.number - 1}.cost: {item.tail}" for item in items]
        for items in error.transactions
        for number, (first, last) in enumerate(spans)
        if first <= items[0].lineno <= last
    }


def _noted_rows(target: Path, rows: list[tuple[int, Any]], noted: list[tuple[int, str]]) -> list[str]:
    """What `noted` says about the batch just appended to `target`, each by its row (w1/657, w1/708)."""
    try:
        content = target.read_bytes().decode("utf-8", "replace")
    except OSError:
        return [note for _, note in noted]  # The rows are written: a retry would book them twice.
    texts = [writer.format_transaction(directive) for _, directive in rows]
    return rows_noted(content, [(index + 1, text) for (index, _), text in zip(rows, texts, strict=True)], noted)


def rows_noted(content: str, rows: list[tuple[int, str]], noted: list[tuple[int, str]]) -> list[str]:
    """The notes `noted` by line, each named by the row whose text holds that line at the end of `content`."""
    spans = _appended_spans(content, [text for _, text in rows])
    return [
        f"Row {number}: {note}"
        for (number, _), (first, last) in zip(rows, spans, strict=True)
        for line, note in noted
        if first <= line <= last
    ]


def _uncosted_rows(
    file: Path, rows: list[tuple[int, Any]], legs: list[uncosted_legs.UncostedLeg], *, into: Path | None
) -> dict[int, list[str]]:
    """`_placed_uncosted` for a batch of `rows` that the ledger refused for `legs`; empty when unplaceable."""
    texts = [writer.format_transaction(directive) for _, directive in rows]
    target = write.destination(file, into)
    try:
        original = target.read_bytes() if target.exists() else b""
        spans = _appended_spans(write.appended_content(original, texts), texts)
    except (OSError, UnicodeDecodeError):
        return {}
    return _placed_uncosted(rows, spans, legs)


def _priced_without_cost(directive: Any) -> list[Any]:
    """A bulk row's legs with a price and no cost: a sale (w1/437) or purchase (w1/440), if their account holds lots."""
    return [
        posting
        for posting in directive.postings
        if posting.cost is None
        and (posting.price is not None or posting.price_total is not None)
        and posting.units is not None
        and posting.units.number is not None
    ]


def _row_gives_up(directive: Any) -> bool:
    """Whether a bulk row takes units away at a price with no cost, a sale if its account holds lots (w1/437), or
    pays with them for others quoted in them (w1/703)."""
    sells = any(posting.units.number < 0 for posting in _priced_without_cost(directive))
    return sells or _pays_in_kind(directive.postings)


def _lot_after_row(directive: Any) -> bool:
    """Whether a bulk row dates a lot after itself, which only a purchase is refused for (w1/549)."""
    return any(
        posting.cost is not None and posting.cost.date is not None and posting.cost.date > directive.date
        for posting in directive.postings
    )


def _may_move_undated(directive: Any) -> bool:
    """Whether a bulk row adds a commodity at a cost with no date beside a priceless leg of it at cost (w1/555)."""
    return any(
        posting.cost is not None
        and posting.cost.date is None
        and posting.units is not None
        and any(
            other is not posting
            and other.cost is not None
            and other.price is None
            and other.price_total is None
            and other.units is not None
            and other.units.currency == posting.units.currency
            for other in directive.postings
        )
        for posting in directive.postings
    )


def _may_leave_cost_currency(directive: Any) -> bool:
    """Whether a bulk row adds units at a cost with no currency that its other legs may not settle (w1/637).

    Booking files each posting under its cost's currency, else its price's,
    else its units' when it has neither, and gives a posting with none the
    one currency the others are filed under when it is the only such posting.
    Otherwise it looks at the account's lots, which only the ledger knows.
    """
    stated: set[str] = set()
    unknown: list[Any] = []
    for posting in directive.postings:
        price = posting.price or posting.price_total
        if (posting.units is None or posting.units.number is None) and price is None:
            continue  # Left for booking to fill.
        if posting.cost is not None and posting.cost.currency is not None:
            stated.add(posting.cost.currency)
        elif price is not None:
            stated.add(price.currency)
        elif posting.cost is None and posting.units is not None:
            stated.add(posting.units.currency)
        else:
            unknown.append(posting)
    adds = any(posting.units is not None and (posting.units.number or 0) > 0 for posting in unknown)
    return adds and (len(unknown) != 1 or len(stated) != 1)


def _may_cost_in_itself(directive: Any) -> bool:
    """Whether booking could cost a posting in its own commodity: a currency-less cost beside that commodity.

    Booking gives a cost with no currency the one currency the other legs
    weigh in, so only a row where another leg names the units' commodity can
    book it in itself; a sale `-5 AAPL {}` beside dollars cannot (w1/355).
    """
    for posting in directive.postings:
        if posting.cost is None or posting.cost.currency is not None or posting.units is None:
            continue
        named = {
            getattr(part, "currency", None)
            for other in directive.postings
            if other is not posting
            for part in (other.units, other.cost, other.price, other.price_total)
        }
        if posting.units.currency in named:
            return True
    return False


# --------------------------------------------------------------------------- #
# request field access — a bad request is a usage failure, not a traceback
# --------------------------------------------------------------------------- #


#: The `bea add` option each request field comes from. A blank value named
#: the internal field (`Request field 'currency'`) instead of the `-c` the
#: user typed (w5/425).
_OPTION_FOR_FIELD = {
    "account": "-a/--account",
    "amount": "--amount",
    "amount_currency": "--amount",
    "comment": "-m/--comment",
    "currency": "-c/--currency",
    "description": "-d/--description",
    "filename": "--filename",
    "source_account": "-s/--source",
    "type": "-t/--type",
}


#: What the user typed for each request field `add` builds from its command line.
_ARGUMENT_FOR_FIELD = {
    **_OPTION_FOR_FIELD,
    "narration": "The narration",
    "payee": "--payee",
    "postings": "-p/--posting",
    "tags": "--tag",
    "links": "--link",
    "meta": "--meta",
    "flag": "--flag",
    "path": "--path",
}


def _refuse_undecodable_arguments(request: dict[str, Any]) -> None:
    """Refuse a command-line value holding a byte that is not UTF-8, naming where it was typed.

    Python hands an argv byte it cannot decode — a Latin-1 `é` from an old
    script or terminal — over as a lone surrogate (U+DC80-U+DCFF). It reached
    Beancount's parser, which failed with a raw `UnicodeEncodeError` filed as a
    validation failure (w5/650); bulk rows already refused it (w5/185).
    """
    for field, value in request.items():
        for text in value if isinstance(value, list) else [value]:
            found = _SURROGATE.search(text) if isinstance(text, str) else None
            if found is None:
                continue
            label = _ARGUMENT_FOR_FIELD.get(field, f"The {field!r} value")
            code = ord(found[0])
            if 0xDC80 <= code <= 0xDCFF:
                raise protocol.UsageError(
                    f"{label} is not valid UTF-8 (byte 0x{code - 0xDC00:02x} at position {found.start()}); "
                    "re-type it in a UTF-8 terminal."
                )
            raise protocol.UsageError(
                f"{label} holds an unpaired surrogate (\\u{code:04x}), which cannot be written as UTF-8; "
                "send the whole character or remove it."
            )


def _text(request: dict[str, Any], field: str) -> str:
    value = request.get(field)
    if not isinstance(value, str):
        raise protocol.UsageError(f"The request is missing its {field!r}.")
    if not value.strip():
        option = _OPTION_FOR_FIELD.get(field)
        if option is not None:
            raise protocol.UsageError(f"{option} must not be empty; give it a value.")
        raise protocol.UsageError(f"Request field {field!r} must be a non-empty string.")
    return value


def _date(request: dict[str, Any], field: str = "date") -> datetime.date:
    try:
        return datetime.date.fromisoformat(_text(request, field))
    except ValueError:
        raise protocol.UsageError(f"Request field {field!r} must be a date in YYYY-MM-DD form.") from None


def _decimal(request: dict[str, Any], field: str) -> Decimal:
    try:
        return Decimal(_text(request, field))
    except InvalidOperation:
        raise protocol.UsageError(f"Request field {field!r} must be a number.") from None
