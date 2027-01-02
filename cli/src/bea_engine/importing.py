"""Preview and apply bank-export entries — the accounting side of `bea import`.

The frontend owns option parsing, remembered importer/CSV paths, and the human
preview table. This module loads the ledger, runs a CSV mapper or configured
Beangulp importer, deduplicates, validates, and optionally appends.
"""

from __future__ import annotations

import ast
import copy
import datetime
import functools
import hashlib
import importlib.util
import inspect
import io
import os
import re
import runpy
import shlex
import sys
import unicodedata
from collections import Counter, deque
from collections.abc import Callable, Collection, Iterable, Iterator, Mapping, Sequence
from contextvars import ContextVar
from dataclasses import dataclass, field, replace
from decimal import Context, Decimal, InvalidOperation
from pathlib import Path
from types import MappingProxyType
from typing import TYPE_CHECKING, Any, Literal, NamedTuple

from bea_engine.ledger import commit, entry_places, error_hints, held_units, proposal, refusals
from bea_engine.ledger import write as ledger_write
from bea_engine.ledger.lot_specs import _exponent
from bea_engine.ledger.prices import quote_refusal, reciprocal_agrees
from bea_engine.ledger.rounding import cent, half_digit, same_to_the_cent
from bea_engine.ledger.text import (
    BANK_ID_KEYS,
    IMPORT_ID_KEYS,
    OPENED_ACCOUNTS,
    bea_command,
    checked_operating_currencies,
    folder_document_refusal,
    ledger_roots,
    new_account_format_problem,
    pads_fill_assertions,
    raw_skips,
    reports_unused_accounts,
    unified_file_diff,
    unknown_root_message,
)
from bea_engine.ledger.writer import (
    _SHORT_LOT_LABELS,
    BATCH_SHORT_LABELS,
    format_entry,
    held_short_lots,
    nfc_entry_accounts,
    normalize_entry_strings,
    with_inferred_parts,
)
from bea_engine.paths import expand_path
from bea_engine.protocol import ConflictError, EngineError, LedgerError, PluginExited, UsageError, capturing
from bea_engine.query import format_errors

if TYPE_CHECKING:
    from bea_engine.csv_mapper import CsvImporter, CsvRule, ReversedSigns, UnbookedFees
    from bea_engine.ledger.adding import MisstatedBalance, WriteTo
    from bea_engine.remembered import Remembered

#: The guide a refusal points to, by its public URL: an installed bea carries no `docs/` folder.
_IMPORTING_GUIDE = "https://github.com/bex-co/beancount-io/blob/main/cli/docs/IMPORTING.md"

_IDENTITY_KINDS = {
    "bank_id": "bank",
    "fitid": "ofx",
    "transaction_id": "bank",
    "imported_id": "bank",
}


def _exited(exc: SystemExit, logs: io.StringIO) -> EngineError:
    """An importer configuration that called `sys.exit`, as the importer failure it is.

    A Beangulp ingest script reused as `--config` runs `Ingest(...)()`
    when it is loaded, and Click exits. `SystemExit` is no `Exception`, so it
    passed the importer guard, the engine answered nothing, and the frontend
    said the engine "did not answer" and, for `--apply`, that the outcome was
    unknown, though nothing had been written (w5/634).
    """
    status = "" if exc.code is None else f": {exc.code}"
    return _with_output(
        LedgerError(
            f"Importer failed (SystemExit{status}): the configuration called sys.exit, as an unguarded "
            'beangulp.Ingest(...)() does. Put that call under if __name__ == "__main__": to use the '
            "script with --config.",
            traceback=_traceback(exc),
        ),
        logs,
    )


def _method_exited(exc: SystemExit, method: str) -> LedgerError:
    """An importer method that called `sys.exit`, named as the method it is.

    The configuration's own `Ingest(...)()` hint was given for any exit,
    though a method exiting has nothing to do with how the module runs (w5/852).
    """
    status = "" if exc.code is None else f" ({exc.code})"
    return LedgerError(
        f"Importer {method} called sys.exit{status}; an importer method must return its answer or raise an "
        "exception, not exit.",
        traceback=_traceback(exc),
    )


def _with_output(error: EngineError, logs: io.StringIO) -> EngineError:
    """Attach what the importer printed before it failed to the failure.

    The prints leading up to an exception are what an importer author needs to
    find the bad row, and the capture that keeps them out of the envelope was
    also the only copy: they reached neither stderr nor `--debug` (w5/143).
    They travel as `result.importer_output`, the field a preview carries.
    """
    if printed := logs.getvalue():
        error.result = {"importer_output": printed, **(error.result or {})}
    return error


_METADATA_KEY = re.compile(r"[a-z][A-Za-z0-9_-]+")


def _effective_id_keys(id_keys: list[str] | None, *, csv_id_mapped: bool = False) -> list[str]:
    """Resolve `--id-key` values to metadata keys the CSV mapper actually writes.

    CSV `id=` always lands in `bank_id` metadata. Agents often pass `--id-key id`
    after naming the column that way; treat that alias as `bank_id` so bank-ID
    dedupe stays on instead of falling back to content hashes.

    The alias ignores case: a metadata key starts lowercase, so `ID` (the usual
    header spelling) can name nothing else. And a mapping with `id=` keeps
    `bank_id` whatever keys were typed, since that is the only key its rows
    carry: a list without it would turn the mapped ids off (w5/254).

    The default keys fold case the same way, so `FITID`, as OFX spells it,
    is `fitid`. Any other key a metadata key cannot be — shorter than two
    characters, or not starting lowercase — is refused: it would replace the
    defaults with a key no entry carries and turn native-ID matching off (w5/469).
    """
    if not id_keys:
        return list(BANK_ID_KEYS)
    resolved: list[str] = []
    seen: set[str] = set()
    for key in [*id_keys, *(["bank_id"] if csv_id_mapped else [])]:
        folded = key.lower()
        # Only a spelling that cannot be a key folds: `fitId` and `bank_ID` are
        # keys a ledger may use, and folding them turned their matching off (w5/604).
        if folded == "id":
            mapped = "bank_id"
        elif _METADATA_KEY.fullmatch(key) or folded not in BANK_ID_KEYS:
            mapped = key
        else:
            mapped = folded
        if not _METADATA_KEY.fullmatch(mapped):
            raise UsageError(
                f"--id-key {key!r} is not a metadata key; a key needs at least two characters, starts with a "
                f"lowercase ASCII letter, and then holds ASCII letters, digits, '-' or '_', "
                f"such as {', '.join(BANK_ID_KEYS)}."
            )
        if mapped not in seen:
            seen.add(mapped)
            resolved.append(mapped)
    return resolved


def _with_short_lots[**P, R](function: Callable[P, R]) -> Callable[P, R]:
    """Run an import knowing nothing of its ledger until it is loaded, then forget what it learned.

    Short-lot labels and opened accounts are both read from the ledger the
    import loads; neither may leak into the next call in this process.
    """

    @functools.wraps(function)
    def wrapped(*args: P.args, **kwargs: P.kwargs) -> R:
        token = _SHORT_LOT_LABELS.set(lambda _date: frozenset())
        opened = OPENED_ACCOUNTS.set(frozenset())
        batch = BATCH_SHORT_LABELS.set(None)
        signs = _HELD_SIGNS.set({})
        try:
            return function(*args, **kwargs)
        finally:
            _HELD_SIGNS.reset(signs)
            BATCH_SHORT_LABELS.reset(batch)
            OPENED_ACCOUNTS.reset(opened)
            _SHORT_LOT_LABELS.reset(token)

    return wrapped


@_with_short_lots
def answer(
    file: Path,
    source: Path,
    *,
    csv_mapping: str | None = None,
    csv_account: str | None = None,
    ofx: bool = False,
    date_format: str | None = None,
    delimiter: str | None = None,
    encoding: str | None = None,
    decimal: str | None = None,
    skip: int = 0,
    rules_file: Path | None = None,
    default_account: str | None = None,
    config: Path | None = None,
    importer_name: str | None = None,
    apply: bool = False,
    duplicates: str = "review",
    id_keys: list[str] | None = None,
    into: Path | None = None,
    allow_errors: bool = False,
    config_source: str = "--config",
    delimiter_source: str = "--delimiter",
    time_per_row: bool = False,
    headerless: bool = False,
    recalled_settings: str | None = None,
    remembered: str | None = None,
    sign_advice: str | None = None,
) -> dict[str, Any]:
    """Extract, review, optionally write, and answer with the preview payload.

    `duplicates` is `review`, `skip`, or `include`. Exact stable-ID matches are
    always skipped. Nothing is written unless `--apply` is set and the preview
    is free of conflicts / unresolved possible duplicates / validation errors.
    """
    from beancount.core.data import Balance, Close, Document, Open, Price, Transaction

    from bea_engine import managed_load, replaced
    from bea_engine.csv_mapper import (
        CsvImporter,
        label_hint,
        listed_lines,
        misread_rules,
        parse_decimal,
        parse_delimiter,
        parse_encoding,
        parse_mapping,
        reversed_signs,
    )
    from bea_engine.ledger.reader import (
        declared_entry,
        entry_generated,
        forget_source_lines,
        shared_locations,
        written_forms,
    )
    from bea_engine.ofx_importer import OfxImporter
    from bea_engine.remembered import (
        Remembered,
        closed_source,
        gone_source,
        holders,
        renamed_advice,
        unread_part,
    )

    if duplicates not in {"review", "skip", "include"}:
        raise UsageError(f"--duplicates must be review, skip, or include; got {duplicates!r}.")
    if csv_mapping is not None and config is not None:
        raise UsageError("Pass --csv or --config, not both.")
    if ofx and (csv_mapping is not None or config is not None):
        raise UsageError("Pass only one of --csv, --config, or --ofx.")
    # Refused before the ledger loads or the importer's extract() runs, which
    # may have side effects of its own (w5/604).
    _effective_id_keys(id_keys)

    file = Path(os.path.abspath(file))
    source = expand_path(source, "import source").resolve()
    if not source.is_file():
        raise UsageError(f"Export file not found: {source}")

    source_bytes = source.read_bytes()
    snapshot = ledger_write.LedgerSnapshot.capture(file)
    target = ledger_write.destination(file, into)
    original = snapshot.require_target(target, into=into)
    existing, errors, options = managed_load.load_file(file, snapshot=snapshot)
    # A positive cover keeps the label of the short lot it covers, in the rows
    # an importer returns as well (w5/925).
    _SHORT_LOT_LABELS.set(held_short_lots(existing))
    BATCH_SHORT_LABELS.set(set())
    # An account the ledger already opens stays usable by name even where its
    # root is one the main file renamed and an include kept (w5/928).
    OPENED_ACCOUNTS.set(
        frozenset(unicodedata.normalize("NFC", entry.account) for entry in existing if isinstance(entry, Open))
    )
    # Appended rows cannot repair unreadable existing text. Refuse it before
    # extracting rows or calling any ready, even under --allow-errors.
    # An account staged under nounused can still be cleared by this import.
    if any(refusals.is_syntax_error(error) for error in errors) or (
        not allow_errors and not all(refusals.is_unused_open(error) for error in errors)
    ):
        raise refusals.preexisting_refusal(errors, format_errors(errors, file), ledger=snapshot, target=target)

    logs = io.StringIO()
    notes: list[str] = []
    roots = ledger_roots(options)
    # Asked for only by a row or setting that needs an account the ledger does not open.
    unread_root = functools.cache(lambda: ledger_write.unread_root_hint(snapshot, target))
    csv_mode = csv_mapping is not None
    ofx_mode = ofx
    nocode_mode = csv_mode or ofx_mode
    open_currencies = _open_currencies(existing, Open)
    windows = _active_windows(existing)
    # Settings kept from an earlier run can name an account the ledger has since renamed or closed. Opening the
    # old name again, as a typed one is told to, booked the month on both (w1/748). Under `auto_accounts` that
    # happened without a word, so a name an earlier run saw open is not opened by this one either.
    memory = Remembered.parse(remembered)
    gone = [name for name, _ in memory.accounts if name not in open_currencies and name not in memory.unseen]
    unread = unread_part(errors)
    kept_source = memory.named_by("--account")
    if kept_source in gone:
        if unread is not None:
            raise UsageError(
                f"{memory.settings} are for {kept_source}, which is not open in the part of this ledger that could "
                f"be read. Fix this first, or pass --account with the account {source.name} belongs to. Nothing was "
                "written.",
                details=format_errors([unread], file),
            )
        if hint := unread_root():
            raise UsageError(
                f"{memory.settings} are for {kept_source}, which is not open in this ledger. {hint} "
                "Nothing was written."
            )
        raise UsageError(
            gone_source(
                memory,
                kept_source,
                source,
                holders(existing, [kept_source])[kept_source],
                [name for name in memory.others if name in windows and windows[name][1] is None],
            )
        )
    skipped_blank = 0
    skipped_pending = 0
    skipped_no_money = 0
    csv_id_mapped = False
    # The accounts the run names itself (`--account`, an explicit
    # `--default-account`), which the frontend would remember as settings.
    named_settings: list[str] = []
    csv_importer: CsvImporter | None = None
    rules: list[CsvRule] | None = None
    if csv_mode:
        if csv_account is None or csv_mapping is None:
            raise UsageError("--csv needs --account ACCOUNT, naming the account the export belongs to.")
        mapping = parse_mapping(csv_mapping)
        csv_id_mapped = mapping.column("id") is not None
        csv_account, default_account, rules = _nocode_settings(
            csv_account, default_account, rules_file, roots, named_settings, notes, memory
        )
        resolved_date_format = "%Y-%m-%d" if date_format is None else date_format
        resolved_delimiter = parse_delimiter(delimiter) if delimiter is not None else None
        resolved_encoding = parse_encoding(encoding) if encoding is not None else "utf-8"
        resolved_decimal = parse_decimal(decimal) if decimal is not None else None
        operating = options.get("operating_currency") or []
        importer: Any = CsvImporter(
            account=csv_account,
            mapping=mapping,
            date_format=resolved_date_format,
            rules=rules,
            default_account=default_account,
            currency=_row_currency(existing, csv_account, options, checked="currency" not in mapping.columns),
            known_currencies=_known_currencies(existing, operating),
            source_open=csv_account in open_currencies,
            source_currencies=open_currencies.get(csv_account),
            delimiter=resolved_delimiter,
            encoding=resolved_encoding,
            account_roots=roots,
            forced_decimal_comma=(resolved_decimal == "comma") if resolved_decimal is not None else None,
            skip=skip,
            delimiter_source=delimiter_source,
            ledger=file,
            unread_root=unread_root,
            time_per_row=time_per_row,
            headerless=headerless,
            recalled_settings=recalled_settings,
        )
        csv_importer = importer
        preview_config = csv_mapping
        account, entries = _extracted_rows(importer, source, existing, logs)
        skipped_blank = importer.skipped_blank_rows
        skipped_pending = len(importer.skipped_pending) + len(importer.skipped_unposted)
        if importer.skipped_pending:
            pending = "; ".join(importer.skipped_pending[:3]) + ("; …" if len(importer.skipped_pending) > 3 else "")
            notes.append(
                f"Left out {len(importer.skipped_pending)} pending row(s) ({pending}); import them from the "
                "export they post in."
            )
        if importer.skipped_unposted:
            # Declined or reverted charges never post: no export will bring them (w5/831).
            unposted = "; ".join(importer.skipped_unposted[:3]) + ("; …" if len(importer.skipped_unposted) > 3 else "")
            notes.append(
                f"Left out {len(importer.skipped_unposted)} row(s) whose status says they never posted "
                f"({unposted}): declined, failed or reverted charges have no amount to book."
            )
        if importer.skipped_no_money:
            skipped_no_money = len(importer.skipped_no_money)
            notes.append(
                f"Left out {skipped_no_money} row(s) that move no money, as column {mapping.column('direction')!r} "
                f"says: {listed_lines(importer.skipped_no_money)}."
            )
        if importer.unread_statuses:
            # A bank's word for a hold that bea does not know would book the
            # hold and, later, the posted charge: say so (w1/597).
            unread = list(importer.unread_statuses)
            named = ", ".join(repr(value) for value in unread[:3]) + (", …" if len(unread) > 3 else "")
            notes.append(
                f"Column {importer.status_column!r} holds {named}, which bea does not read as pending or posted; "
                "those rows are imported as posted."
            )
        if importer.pending_column is not None:
            column, count = importer.pending_column
            notes.append(
                f"Column {column!r} marks {count} row(s) pending, and they are imported as they are: a pending "
                f"charge that is listed again when it posts is then booked twice. Add status={column} to the --csv "
                "mapping to leave pending rows out until they post."
            )
        notes += importer.currency_notes
        if importer.ambiguous_dot_amounts is not None:
            notes.append(importer.ambiguous_dot_amounts)
        if importer.skipped_repeated_headers:
            lines = "; ".join(str(line) for line in importer.skipped_repeated_headers[:3])
            if len(importer.skipped_repeated_headers) > 3:
                lines += "; …"
            count = len(importer.skipped_repeated_headers)
            notes.append(f"Skipped {count} repeated header line(s) ({lines}); they are page breaks, not data.")
        misread = misread_rules(rules or [], importer.ruled_rows)
        if importer.rejected_categories:
            labels = list(importer.rejected_categories)[:3]
            examples = ", ".join(map(repr, labels))
            count = sum(importer.rejected_categories.values())
            notes.append(
                f"{count} row(s) carry a category that is not an account name ({examples}); they post to "
                f"{default_account} with flag '!'. Categorize them with --rules{label_hint(labels, misread)}, or map "
                "a column of full account names with --csv category=Column."
            )
        if importer.source_categories:
            notes.append(
                f"{importer.source_categories} row(s) carry the category {csv_account}, the account being imported, "
                f"so they post to {default_account} with flag '!' instead of cancelling out. Categorize them with "
                "--rules."
            )
        if importer.textless_rows:
            # Written as asked, but said: such a row has nothing to tell it
            # from another of its day and amount (w1/616).
            count = len(importer.textless_rows)
            sampled = ", ".join(map(str, importer.textless_rows[:5])) + (", …" if count > 5 else "")
            advice = (
                ""
                if "narration" in mapping.columns
                else " Add narration=COLUMN to the --csv mapping, naming the column that describes them."
            )
            notes.append(
                f"{count} row(s) have no payee and no narration ({'row' if count == 1 else 'rows'} {sampled}), so "
                f"they are written with no text and only their date and amount tell them apart.{advice}"
            )
        notes += misread
    elif ofx_mode:
        if csv_account is None:
            raise UsageError("--ofx needs --account ACCOUNT, naming the account the export belongs to.")
        csv_account, default_account, rules = _nocode_settings(
            csv_account, default_account, rules_file, roots, named_settings, notes, memory
        )
        importer = OfxImporter(account=csv_account, rules=rules, default_account=default_account)
        preview_config = "ofx"
        account, entries = _extracted_rows(importer, source, existing, logs)
        if importer.missing_fitids:
            sampled = ", ".join(f"row {number}" for number in importer.missing_fitids[:5])
            if len(importer.missing_fitids) > 5:
                sampled += "; …"
            notes.append(
                f"{len(importer.missing_fitids)} OFX row(s) carry no FITID ({sampled}), so their import-ids are "
                "content hashes: a reworded memo re-imports them as new rows."
            )
        notes += misread_rules(rules or [], importer.ruled_rows)
    else:
        if config is None:
            raise UsageError(
                "Choose a Python importer with --config FILE, a column mapping with --csv, "
                "or an OFX/QFX file with --ofx."
            )
        config = expand_path(config, "--config").resolve()
        preview_config = str(config)
        sys.path.insert(0, str(config.parent))
        try:
            with capturing(logs):
                importer = _importer(config, source, importer_name, remembered=config_source == "remembered")
                # NFC like the row accounts `_writable` normalizes, so an NFD
                # source account still finds its own legs (w5/530).
                try:
                    named = importer.account(str(source))
                except SystemExit as exc:
                    raise _method_exited(exc, f"{_name(importer)} account()") from exc
                account = unicodedata.normalize("NFC", str(named))
                entries = _extracted(importer, source, existing)
        except EngineError as exc:
            _with_output(exc, logs)
            raise
        except ImportError as exc:
            failed = _first_choice(exc)
            if not _is_missing_dependency(failed, config.parent):
                # A wrong name or a relative import is a mistake in the
                # configuration; nothing is missing, so nothing is to install.
                shadow = config.parent / config.stem
                if shadow.is_dir() and not (shadow / "__init__.py").exists() and config.stem in str(failed):
                    # A same-named `.py` wins over a folder with no
                    # `__init__.py`, so the config imports itself (w5/781).
                    raise LedgerError(
                        f"Importer failed ({type(failed).__name__}): {failed}. The configuration "
                        f"{config.name} shadows the {shadow.name}/ folder beside it: Python imports "
                        "the configuration file itself instead of the folder. Rename the config or "
                        f"add {shadow.name}/__init__.py.",
                        traceback=_traceback(exc),
                    ) from exc
                raise LedgerError(
                    f"Importer failed ({type(failed).__name__}): {failed}. The configuration runs as a script, so "
                    "a module beside it is imported by its plain name ('import helper'), not relatively.",
                    traceback=_traceback(exc),
                ) from exc
            if _lacks_beancount_part(failed):
                raise _with_output(
                    UsageError(_beancount_part_refusal(failed, config), traceback=_traceback(exc)), logs
                ) from exc
            # This handler runs inside the engine, so the module is missing from
            # the engine's environment — not from whatever launched `bea`.
            # Installing it beside the frontend changes nothing here.
            raise _with_output(
                UsageError(
                    f"Importer dependency is unavailable: {failed}. Importer configurations are executed by the "
                    "managed engine, not the environment you run bea from, so the package has to be installed "
                    "there; 'bea engine status' prints which engine serves and where it lives. "
                    f"See {_IMPORTING_GUIDE}#python-dependencies-and-metadata.",
                    traceback=_traceback(exc),
                ),
                logs,
            ) from exc
        except SystemExit as exc:
            raise _exited(exc, logs) from exc
        except Exception as exc:
            raise _with_output(
                LedgerError(f"Importer failed ({type(exc).__name__}): {exc}.", traceback=_traceback(exc)), logs
            ) from exc
        finally:
            sys.path.pop(0)

    entries = [_writable(entry, index + 1, importer, logs) for index, entry in enumerate(entries)]
    if not nocode_mode:
        # On rows proven to be directives, as the ledger would read them.
        _deduplicate(importer, entries, existing, logs)
    transactions = [entry for entry in entries if isinstance(entry, Transaction)]
    statement_account = _statement_account(transactions, account)
    first = min((entry.date for entry in transactions), default=None)

    def closed_before_the_file(name: str) -> bool:
        closed = windows[name][1] if name in windows else None
        return closed is not None and first is not None and first > closed.date

    if kept_source is not None and first is not None and closed_before_the_file(kept_source):
        raise UsageError(closed_source(memory, kept_source, source, windows[kept_source][1].date, first))
    # The header row's other accounts that can take no row of this file; nothing is said of them without rows.
    others = [name for name in memory.others if name != statement_account] if first is not None else []
    idle = [
        name
        for name in others
        if unread is None and name not in memory.unseen and (name not in windows or closed_before_the_file(name))
    ]
    if memory.chose and len(idle) < len(others):
        in_use = [name for name in others if name not in idle]
        raise UsageError(
            f"This file could also be from {' or '.join(in_use)}; nothing was written.",
            result={"accounts_in_use": in_use},
        )
    # The importer's own verdicts, a hook's or `extract()`'s, which bea reviews
    # rather than trusts: possible duplicates unless its own matching says more.
    marks = _importer_marks(entries)
    for index, entry in enumerate(entries):
        if isinstance(entry, Transaction) and not all(_has_explicit_units(p) for p in _source_legs(entry, account)):
            raise _with_output(
                LedgerError(
                    f"Importer {_name(importer)} row {index + 1} cannot be written as a ledger entry: its "
                    f"{account} posting has no amount. The importer must supply explicit source amounts."
                ),
                logs,
            )
    keys = _effective_id_keys(id_keys, csv_id_mapped=csv_id_mapped)
    _note_held_signs(existing, entries, Transaction)
    identities: dict[tuple[str, str, str], Any] = {}
    fingerprints: dict[tuple[Any, ...], list[Any]] = {}
    # The ledger's entries that record a purchase day apart from their date
    # (an OFX row's DTUSER), filed under that day (w1/548).
    purchases: dict[tuple[Any, ...], list[Any]] = {}
    # Only what the ledger writes can be a duplicate: a forecast plugin's
    # projected copy made every real payment it predicted a "possible
    # duplicate" cited at the template's line, and `--duplicates skip` then
    # dropped them all (w5/325).
    forget_source_lines()
    lifecycles = entry_places._lifecycles(existing, snapshot.contents)
    shared = shared_locations(existing)
    # A stable ID on a transaction the ledger writes is that transaction's,
    # whatever a plugin did to its header: requiring the plugin-free payee and
    # narration for the ID index too made a payee normalizer hide every
    # written row, and the same export imported twice (w5/866). Content
    # matches — twins, transfer counterparts — need the declaration, or a
    # forecast's rewritten same-date copy reads as a real payment (w5/662); a
    # transaction a plugin edited or dropped takes part as its lines write it,
    # or the row that repeats it was booked again with no word (w1/726).
    on_disk = [entry for entry in existing if not entry_generated(entry, type(entry).__name__.lower(), shared)]
    declared = {
        id(entry)
        for entry in on_disk
        if not isinstance(entry, Transaction)
        or not entry_generated(entry, "transaction", shared, require_declaration=True)
    }
    written = [entry for entry in on_disk if id(entry) in declared]
    changed = {key: entry for key, entry in written_forms(options).items() if isinstance(entry, Transaction)}
    if changed:
        written = _written_once(existing, declared, changed, account)
    opening_balances = _opening_balances(existing, written, account, options)
    # Bank ids another account issued, reached here only through a transfer's
    # counter leg: never an exact match for this account's rows (w5/598).
    transfer_ids: dict[tuple[str, str, str], list[Any]] = {}
    # Every entry under one bank id, not only the last: a reused reference
    # (w5/599) names several, and a row is the one nearest its date.
    dated: dict[tuple[str, str, str], list[Any]] = {}
    # Transfers another account's import wrote, by the amounts they post here:
    # each bank words its side differently, so only date and amount pair them (w5/600).
    counterparts: dict[tuple[str, ...], list[Any]] = {}
    normalized: dict[int, Any] = {}
    for loaded in on_disk:
        entry = normalized[id(loaded)] = normalize_entry_strings(loaded)
        if isinstance(entry, Transaction) and _source_legs(entry, account):
            elsewhere = _issued_elsewhere(entry, account, roots[:2])
            # A transfer's `import-id-2` is its second balance-sheet leg's own
            # id, so importing that account matches it exactly; scoped to the
            # first leg's account, a migrated transfer's savings row was held
            # as its other side, and `include` booked it twice (w5/818).
            second = (entry.meta or {}).get("import-id-2") if elsewhere else None
            for identity in _declared_identities(entry, account, keys):
                if elsewhere and _is_native_identity(identity) and identity != (account, "import-id", str(second)):
                    transfer_ids.setdefault(identity, []).append(entry)
                else:
                    identities[identity] = entry
                    dated.setdefault(identity, []).append(entry)
    for stated in written:
        entry = normalized.get(id(stated)) or normalize_entry_strings(stated)
        if isinstance(entry, Transaction) and _source_legs(entry, account):
            if _issued_elsewhere(entry, account, roots[:2]):
                counterparts.setdefault(_blind_key(_fingerprint(entry, account)[3]), []).append(entry)
            _index_twin(fingerprints, entry, account, ledger=True)
            if (purchased := _purchase_day(entry)) is not None:
                _index_twin(purchases, entry, account, ledger=True, day=purchased)
    if source.read_bytes() != source_bytes:
        raise ConflictError("The export changed during extraction; nothing was written. Retry.")
    source_hash = hashlib.sha256(source_bytes).hexdigest()
    other_entries = _authored_directive_keys(snapshot)
    from bea_engine.ledger.reader import authored_entries

    recorded_balances = authored_entries(snapshot, Balance)
    quotes = _written_quotes(snapshot)
    price_conflicts = False
    rows: list[dict[str, Any]] = []
    padded_rows = 0
    # Balance rows no pad can fill, beside lots at cost (w1/592).
    costed_rows = 0
    conflicts = False
    # Which side a conflicting id came from: the ledger, or an earlier row of
    # this same export (banks do reuse ids within one file).
    ledger_conflicts = False
    # Each ID an earlier row of this export already carried, and whether the
    # importer wrote it as its own `import-id` rather than reading a key.
    batch_repeats: dict[str, bool] = {}
    plugins_ran = bool(options.get("plugin"))
    written_index: tuple[dict[tuple[str, str, str], list[Any]], dict[tuple[str, str, str], list[Any]]] | None = None

    def written_source(key: tuple[str, str, str], *, open_lots: bool = False) -> list[Any]:
        # Parsed on first need: most imports never disagree with the view.
        nonlocal written_index
        if written_index is None:
            written_index = _written_identities(snapshot, account, keys, roots[:2], options)
        return written_index[1 if open_lots else 0].get(key, [])

    hashed = _hash_rows(entries, account, keys, Transaction, prefix="ofx" if ofx_mode else "csv")
    claimed, owners, doubtful = _claim_payeeless_ids(hashed, identities, account)
    column_claims = _claim_payee_column_ids(hashed, identities, account, claimed, owners)
    batch_rows: dict[int, int] = {}
    # What earlier rows of this export met, by `id()`: of two equal entries,
    # two rows are each shown one (w1/741).
    met: set[int] = set()
    reused_here = _reused_references(entries, account, keys)
    # The spelled reference without its namespace: raw rows key a bank
    # reference under `bank` while stamped rows look it up under `import-id`,
    # so the full tuples never meet and the partial-overlap guard below stayed
    # shut for CSV/OFX references against hand-written ledger entries.
    reused_spellings = {(name, value) for name, _, value in reused_here}
    identified = _identified_rows(entries, account, keys)
    # Rows without such an ID that one row with an ID was asked about already, by `id()`.
    asked_about: set[int] = set()

    def opened_by(opened: Any) -> str | None:
        """The plugin that dated this `open`, or None for one a ledger file or a row of this import holds.

        Its line has to open that account on that day: a plugin can point its
        open at a line it read, such as an entry's or the parent account's open.
        """
        row = _import_row(opened)
        stated = declared_entry(opened) if row is None else entries[row - 1]
        if isinstance(stated, Open) and stated.date == opened.date:
            if normalize_entry_strings(stated).account == normalize_entry_strings(opened).account:
                return None
        if row is not None:
            return f"a plugin reading row {row} of this import"
        if stated is not None:
            return f"a plugin reading the {type(stated).__name__.lower()} {_where(opened)}"
        return entry_places._plugin_origin(opened, "open", {}, {}) or "a plugin"

    # Each transfer another account's import wrote has one other side here, and
    # each row is the other side of at most one transfer (w5/821, w5/882).
    def paired(found: Any) -> int | None:
        return pairs.get(_spot(found))

    def reserved_for(row: int) -> Callable[[Any], bool]:
        return lambda found: paired(found) == row

    @functools.cache
    def carriers() -> dict[tuple[str, str, str], list[int]]:
        """The rows of this import under each ID that a bank or an importer gave."""
        carried: dict[tuple[str, str, str], list[int]] = {}
        for index, raw in enumerate(entries):
            entry = normalize_entry_strings(raw)
            if isinstance(entry, Transaction) and _source_legs(entry, account):
                for key in filter(_is_native_identity, _identities(entry, account, keys)):
                    carried.setdefault(key, []).append(index)
        return carried

    def but_for_rounding(key: tuple[str, str, str], index: int, entry: Any, found: Any) -> bool:
        """Whether a ledger entry is row `index` under a bank's ID, with its cost rounded in another way (w1/811).

        Where only the line of the entry states that cost, and its lot took
        another one, the two must move the same money. Nor is it this row where
        another row of the ID is nearer to it: two fills of one order have the
        order's ID.
        """
        loaded = next((other for other in dated.get(key, []) if _spot(other) == _spot(found)), found)

        def fit(row: Any, at: int) -> tuple[int, int, Decimal, int] | None:
            days = abs((row.date - found.date).days)
            if _legs_agree(_legs(row, account), _legs(found, account), booked=True):
                return days, 0, Decimal(0), at
            near = _near(row, found, account)
            if near is not None and (
                _costs_as_booked(row, loaded, account) or _pays_the_same(row, found, account, roots[:2])
            ):
                return days, 1, near.by, at
            return (days, 2, Decimal(0), at) if _as_0_6_0_read_it(row, found, account) else None

        if not _completed(found, account) or (ours := fit(entry, index)) is None:
            return False
        others = [at for at in carriers().get(key, ()) if again.get(at, at) != again.get(index, index)]
        fits = (fit(normalize_entry_strings(entries[at]), at) for at in others)
        return all(theirs is None or ours < theirs for theirs in fits)

    def look_up(index: int, entry: Any, fingerprint: tuple[Any, ...]) -> _Lookup:
        """Row `index`'s ids, stamped on `entry`, and the entries that hold them: the ledger's, then accepted rows'."""
        legacy_ids: list[str] = []
        id_source = _stamp_own_id(entry, keys)
        if id_source is None:
            entry.meta["import-id"] = hashed[index].canonical
            legacy_ids = claimed.get(index, [])
            id_source = "hash"
        ids = _identities(entry, account, keys)
        legacy_keys = [(account, "import-id", value) for value in legacy_ids]
        legacy_keys += [(account, "digest", value.rsplit(":", 1)[1]) for value in legacy_ids]
        ids.extend(legacy_keys)
        lookup_only = set(legacy_keys)
        ids.append((account, "file", hashlib.sha256(f"{account}:{source_hash}:{index}".encode()).hexdigest()))
        # Found under its `payee=` cell, the row is compared with the payee
        # the import that wrote that id gave it (w1/571).
        claim_print = (
            (fingerprint[0], hashed[index].column_payee, *fingerprint[2:]) if index in column_claims else fingerprint
        )

        def same_row(key: tuple[str, str, str], found: Any) -> bool:
            booked = id(found) not in batch_rows
            return _same_row(key, found, account, claim_print, lookup_only=key in lookup_only, booked=booked) or (
                booked and _is_native_identity(key) and but_for_rounding(key, index, entry, found)
            )

        # An older generated id is lookup-only *and* content-checked: that
        # format was lossy enough to hand two genuinely different rows one
        # digest, so a hit on it means "already imported" only when the
        # date and source amounts agree. Dropping the rest here, rather than
        # letting them reach the conflict test, is what keeps a reused
        # native id with changed source amounts a conflict.
        hits = [
            (key, found, same)
            for key in ids
            if (
                found := _under_id(
                    key,
                    identities,
                    dated,
                    entry,
                    account,
                    functools.partial(same_row, key),
                    away=lambda found: _moved_away(entry, found, account, roots[:2]),
                    # The view proves a key only as far as plugins and the
                    # loader left it alone; without either, a new key is new.
                    source=written_source if key in identities or plugins_ran else None,
                    open_lots=plugins_ran,
                )
            )
            is not None
            # A stored narration-only id belongs to the row that claimed its
            # entry, whichever other row's own id happens to spell it.
            and not (id_source == "hash" and _is_generated_identity(key) and owners.get(_spot(found), index) != index)
            and ((same := same_row(key, found)) or key not in lookup_only)
        ]
        if hits:
            # A canonical digest proves the original source row even if
            # a retained file/native ID disagrees with later ledger edits.
            canonical = next(
                (hit for hit in hits if hit[0] not in lookup_only and _is_generated_identity(hit[0])), None
            )
            if canonical is not None:
                hits = [canonical]
        return _Lookup(id_source, ids, hits)

    def under_reference(entry: Any, fingerprint: tuple[Any, ...], hits: list[_Hit]) -> tuple[Any, int, bool]:
        """The ledger entry nearest a row under its bank reference, the days between them, and whether it is reused.

        A date corrected in the ledger moves it days, not weeks, and stays the
        same row (w5/599). A reference this statement itself carries on several
        dates is no unique id: the ledger entry on another date is that other
        occurrence, not this row corrected, whatever the distance (w5/948).
        """
        found = _nearest(dated.get(hits[0][0], [hits[0][1]]), entry, account, fingerprint, batch_rows)
        days = abs((entry.date - found.date).days)
        statement_reuses = any((name, value) in reused_spellings for (name, _, value), _, _ in hits)
        return found, days, days >= _REUSED_REFERENCE_DAYS or (days > 0 and statement_reuses)

    def under_own_id(index: int) -> bool:
        """Whether the ledger holds row `index` under the ID its bank gave it, rather than a reused reference."""
        entry = normalize_entry_strings(entries[index])
        fingerprint = _fingerprint(entry, account)
        hits = look_up(index, entry, fingerprint).hits
        settles = any(not same or not _is_native_identity(key) for key, _, same in hits)
        return settles or (bool(hits) and not under_reference(entry, fingerprint, hits)[2])

    # Rows that are an earlier row of this export again, by index.
    again = _listed_again(entries, account, keys, transfer_ids)

    def hashed_with(ids: Literal["generated", "bank"]) -> dict[int, _HashedRow]:
        rows = _hash_rows(entries, account, keys, Transaction, ids=ids)
        return {index: row for index, row in rows.items() if index not in again}

    banked: dict[int, _HashedRow] = {}
    if any(kind == "digest" for _, kind, _ in dated):
        banked = {index: row for index, row in hashed_with("bank").items() if not under_own_id(index)}
    balance_sheet = [name for name in open_currencies if name.split(":", 1)[0] in roots[:2]]
    given_ids = hashed_with("generated")
    by_hash = _claim_by_hash(
        entries,
        {**hashed, **given_ids},
        banked,
        dated,
        account,
        [*balance_sheet, *memory.former],
        claimed,
        owners,
        doubtful,
        keys,
        roots[:2],
    )

    def answered_rows() -> tuple[dict[_Spot, set[datetime.date]], dict[_Spot, set[str]], dict[int, _OpenById]]:
        """Each entry that is a row by its ID or its hash, with the dates of its rows, and the rows that have none.

        Between them, the entries that are a row by an ID that names one
        transaction, with every such ID of theirs. Read before the preview
        accepts any row, so every id found here is the ledger's.
        """
        settled: dict[_Spot, set[datetime.date]] = {}
        named: dict[_Spot, set[str]] = {}
        open_rows: dict[int, _OpenById] = {}
        for index, raw in enumerate(entries):
            entry = normalize_entry_strings(raw)
            if not isinstance(entry, Transaction) or not _source_legs(entry, account):
                continue
            try:
                fingerprint = _fingerprint(entry, account)
                looked = look_up(index, entry, fingerprint)
            except LedgerError:
                # The preview reports it, at its row.
                continue
            hits = looked.hits
            holders = [found for _, found, _ in hits]
            resembled: list[Any] = []
            if hits and all(same for _, _, same in hits):
                if _is_generated_identity(hits[0][0]) and _clock(entry) is not None:
                    found, _, same = _timed_duplicate(
                        entry, hits[0][1], hits[0][0], dated, account, hashed.get(index), owners, index
                    )
                    # Another time of day only may be this row (w1/416).
                    holders, resembled = ([found], []) if same else ([], [found])
                elif all(_is_native_identity(key) for key, _, _ in hits):
                    found, _, reused = under_reference(entry, fingerprint, hits)
                    # A reused reference says nothing of which entry this row is.
                    holders = [] if reused else [*holders, found]
            if index in by_hash:
                holders = [by_hash[index].entry]
            exact = index in identified and all(same for _, _, same in hits)
            for found in holders:
                settled.setdefault(_spot(found), set()).add(entry.date)
                if exact and identified[index] & (issued := _issued_ids(found, keys).keys()):
                    named.setdefault(_spot(found), set()).update(identified[index], issued)
            if not holders and index not in again:
                # A line listed again is its first row, so it is no second
                # candidate: it took the next transfer from that one's own row.
                open_rows[index] = entry, fingerprint, looked.ids, resembled
        return settled, named, open_rows

    settled_at, settled_ids, open_by_id = answered_rows()
    near_twins = _near_twins(
        fingerprints,
        {index: (entry, fingerprint) for index, (entry, fingerprint, *_) in open_by_id.items()},
        account,
        owners,
        settled_at,
        roots[:2],
    )

    def unanswered_rows() -> dict[int, _OpenRow]:
        """The rows the ledger does not settle by an ID of theirs, and the entries each may be.

        A row whose own id finds its entry is that entry, never the
        other side of another transfer: left in, last month's row of an
        overlapping export took this month's transfer, and the row that was
        its other side was booked again with exit 0 (w1/654).
        """
        rows: dict[int, _OpenRow] = {}
        for index, (entry, fingerprint, ids, resembled) in open_by_id.items():
            resembled = [*resembled, *_twins(fingerprints, entry, account, fingerprint, owners, index)]
            if (purchased := _purchase_day(entry)) is not None:
                bought = entry._replace(date=purchased)
                resembled += _twins(fingerprints, bought, account, fingerprint, owners, index)
            resembled += _twins(purchases, entry, account, fingerprint, owners, index)
            resembled += [near_twins[index]] if index in near_twins else []
            if marks.get(index) is not None:
                resembled.append(marks[index])
            # An entry another row settles is that row, so it is no evidence about this one.
            spots = frozenset(_spot(found) for found in resembled) - settled_at.keys()
            rows[index] = _OpenRow(entry, fingerprint, ids, spots)
        return rows

    from_old = replaced.may_apply(entries, account, existing, windows, options)
    unanswered = unanswered_rows() if from_old or counterparts or transfer_ids else {}
    pairs = _assign_counterparts(counterparts, transfer_ids, unanswered, account, settled_at)
    # A replaced card's first download lists the old card's rows, which the balance that came here counts (w1/751).
    old_rows = (
        replaced.find(
            entries,
            {index: row.entry for index, row in unanswered.items() if not row.resembles},
            {**hashed, **given_ids, **hashed_with("bank")},
            account,
            [*balance_sheet, *memory.former],
            keys,
            existing=existing,
            written=written,
            windows=windows,
            options=options,
            opened_by=opened_by,
            paired=set(pairs.values()),
            reviews=lambda name: [opening.review() for opening in opening_balances.get(name, [])],
            ledger=file,
            source=source,
        )
        if from_old
        else replaced.OldRows(file, source, account)
    )
    if old_rows.held:
        # A transfer offered to one of them goes to the row that is left.
        unanswered = {index: row for index, row in unanswered.items() if index not in old_rows.held}
        pairs = _assign_counterparts(counterparts, transfer_ids, unanswered, account, settled_at)
    # What `add open` and "re-date that open" name: the first row that asks for it, or the line is no help to that row
    # (w1/753). A row held back as another account's asks for none, until `include` says that it is this one's.
    left_out = old_rows.unwritable if duplicates != "include" else set()
    first_uses = _first_uses([entry for index, entry in enumerate(entries) if index not in left_out], Transaction)

    def repeated(
        index: int, entry: Any, ids: list[tuple[str, str, str]], fingerprint: tuple[Any, ...]
    ) -> tuple[Any, str] | None:
        """The entry row `index` may repeat by anything but its own ID, and why.

        For a row whose ID nothing holds, and for one whose ID is only a reused reference.
        """
        if index in by_hash:
            held = by_hash[index]
            twins = _twins(fingerprints, entry, account, fingerprint, owners, index) if held.first == account else []
            # With the bank's date and text still on it, the entry gets the answer any such entry gets.
            twin = next((found for found in twins if _spot(found) == _spot(held.entry)), None)
            if twin is not None:
                return twin, _twin_reason(entry, twin, None, keys=keys)
            parts = _what_parts(entry, held.entry, account) if held.rounded else None
            return held.entry, held.reason(entry, account) + _sentence(parts)
        if index in old_rows.held and (index in old_rows.early or counted(entry) is None):
            return old_rows.held[index].found, old_rows.reason(index)

        def taken(found: Any) -> bool:
            # One entry was one row, so it is not a second one that has an ID of its own: an export that started inside
            # the day the last one ended in had a new sale held as the one before it, and `skip` lost it (w1/760). Nor
            # is one that was re-dated, and is another row by its ID, an equal row of its new day (w1/754).
            spot = _spot(found)
            if index in banked and owners.get(spot, index) != index:
                return True
            if index in identified and spot in settled_ids and not identified[index] & settled_ids[spot]:
                return True
            return spot in settled_at and found.date not in settled_at[spot]

        def answered(found: Any) -> bool:
            # The rows with IDs are as many transactions, so one row without an ID can be one of them (w1/758).
            return index in identified and id(found) in asked_about

        other_side = _transfer_side(ids, transfer_ids, entry, account, fingerprint, owns=reserved_for(index))
        if other_side is not None:
            (_, _, shared_id), transfer = other_side
            return transfer, (
                f"Stable ID {shared_id} is on the other side of a transfer from {transfer.postings[0].account} "
                f"dated {_relative_days(transfer.date, entry.date)}, for the same amount; a bank that shares one "
                "reference across both legs makes this that transfer."
            )
        twin = _possible_twin(
            fingerprints,
            entry,
            account,
            fingerprint,
            owners,
            index,
            met,
            skip=lambda found: taken(found) or answered(found),
            identified=index in identified,
        )
        if twin is not None:
            if index in identified and id(twin) in batch_rows:
                asked_about.add(id(twin))
            return twin, _twin_reason(entry, twin, batch_rows.get(id(twin)), keys=keys)
        if (near := near_twins.get(index)) is not None and not taken(near):
            parts = _what_parts(entry, near, account)
            return near, _twin_reason(entry, near, None, keys=keys, parts=parts)
        counterpart = _transfer_counterpart(counterparts, entry, account, fingerprint, paired, index)
        if counterpart is not None:
            return counterpart, (
                f"A transfer from {counterpart.postings[0].account} dated "
                f"{_relative_days(counterpart.date, entry.date)} already posts {_source_amounts(entry, account)} "
                f"to {account}; this row may be its other side, worded by this bank."
            )
        if (purchased := _purchase_day(entry)) is not None:
            # An OFX row is booked on its DTPOSTED day, but the card's CSV
            # or a receipt dates the purchase by DTUSER (w1/545). Only the
            # ledger's entries count: another row of the statement is
            # another transaction the bank listed.
            bought = entry._replace(date=purchased)
            twin = _possible_twin(
                fingerprints,
                bought,
                account,
                fingerprint,
                owners,
                index,
                met,
                skip=lambda found: id(found) in batch_rows or taken(found),
            )
            if twin is not None:
                return twin, _twin_reason(entry, twin, None, purchase_day="row", keys=keys)
        # The other order: the card's QFX entry is already in the ledger on its
        # DTPOSTED day with the DTUSER day noted, and the card's CSV dates this
        # purchase by that day (w1/548).
        twin = _possible_twin(purchases, entry, account, fingerprint, owners, index, met, skip=taken)
        if twin is not None:
            return twin, _twin_reason(entry, twin, None, purchase_day="entry", keys=keys)
        return None

    def as_written(found: Any) -> Any:
        """A matched entry as its lines write it, though its ID may have found the one a plugin edited."""
        stated = changed.get(managed_load.written_at(found)) if changed else None
        return found if stated is None else normalize_entry_strings(stated)

    def counted(entry: Any) -> _Opening | None:
        """The opening balance that already counts a row, or None (w1/738).

        None too for a row older than the `open` a ledger line gives that
        account: it is blocked, and the reason names the opening beside it.
        """
        found = next(
            (
                opening
                for leg in _source_legs(entry, account)
                for opening in opening_balances.get(leg.account, [])
                if opening.counts(leg.units.currency, entry.date)
            ),
            None,
        )
        if found is not None and any(
            name in opening_balances and opened_by(opened) is None for name, opened in _late_opens(entry, windows)
        ):
            return None
        return found

    renamed = {name: renamed_advice(memory, name, option) for name, option in memory.accounts if name in gone}
    rule_accounts = {rule.account for rule in rules or []} if memory.rules is not None else set()
    stage_opens = reports_unused_accounts(options)
    # Blocked rows with what they were before the block, for the second look below.
    held: list[tuple[dict[str, Any], Any, str, str | None, str | None]] = []
    balance_rows: list[tuple[dict[str, Any], Any]] = []
    # Every row with the entry it proposes, for what raw mode leaves undone.
    row_entries: list[tuple[dict[str, Any], Any]] = []
    for index, entry in enumerate(entries):
        entry = normalize_entry_strings(entry)
        status, reason, match = "new", None, None
        id_source: str | None = None
        if isinstance(entry, Transaction):
            if not _source_legs(entry, account):
                posted = ", ".join(dict.fromkeys(p.account for p in entry.postings)) or "no account"
                raise LedgerError(
                    f"Importer row {index + 1} has no posting to its source account {account} or to an account "
                    f"under it; it posts to {posted}. The importer's account() must return an account the row "
                    "posts to, or a parent of one."
                )
            fingerprint = _fingerprint(entry, account)
            looked = look_up(index, entry, fingerprint)
            id_source, ids, hits = looked.id_source, looked.ids, looked.hits
            earlier = again.get(index)
            if earlier is not None and not (hits and rows[earlier]["status"] in {"duplicate", "conflict"}):
                # Whatever became of its first row: remembered only when that
                # one was written, a row skipped as a transfer's other side
                # came back as `new` and was booked (w1/727). What the ledger
                # says of the ID, it says of both rows.
                status, reason = "duplicate", f"Repeats row {earlier + 1} of this import."
                match = row_entries[earlier][1]
            elif hits:
                (_, kind, matched_value), match, _ = hits[0]
                # Why the ID is only a reused reference, when it is.
                reference: str | None = None
                # The ID as the entries spell it: a digest key holds only its hash.
                spelled = (
                    next(
                        (
                            str(value)
                            for value in (match.meta.get(key) for key in IMPORT_ID_KEYS)
                            if str(value or "").endswith(f":sha256:{matched_value}")
                        ),
                        f"sha256:{matched_value}",
                    )
                    if kind == "digest"
                    else matched_value
                )
                if not all(same for _, _, same in hits):
                    status, conflicts = "conflict", True
                    if id(match) in batch_rows:
                        # Named, so a long export need not be searched by hand (w1/588).
                        batch_repeats.setdefault(spelled, id_source == "importer" and kind == "import-id")
                        reason = (
                            f"Stable ID {spelled} repeats row {batch_rows[id(match)]} of this import with "
                            "different transaction data."
                        )
                    else:
                        ledger_conflicts = True
                        reason = "Stable ID matches an entry with different transaction data."
                        reason += _sentence(_what_parts(entry, match, account))
                elif kind == "file":
                    status, reason = "duplicate", "Previously imported source row matches."
                else:
                    status, reason = "duplicate", f"import-id {spelled} is already in the ledger."
                if status == "duplicate" and _is_generated_identity(hits[0][0]) and _clock(entry) is not None:
                    # The digest hashes the date alone: a 15:30 purchase in a
                    # later export matched the 09:15 one imported before and
                    # was skipped with exit 0 (w1/416). A row stating its time
                    # repeats an entry at that time, or one stating none.
                    match, stored_id, same = _timed_duplicate(
                        entry, match, hits[0][0], dated, account, hashed.get(index), owners, index
                    )
                    if not same:
                        status = "possible_duplicate"
                        reason = (
                            f"import-id {stored_id} is already on the entry at {_quote_origin(match, batch_rows)}, "
                            f"timed {str(match.meta['time']).strip()}, but this row is timed "
                            f"{str(entry.meta['time']).strip()}: the same date, description and amount at another "
                            "time of day may be a separate transaction."
                        )
                        if index in by_hash:
                            match, reason = by_hash[index].entry, by_hash[index].reason(entry, account)
                    elif id(match) not in batch_rows:
                        reason = f"import-id {stored_id} is already in the ledger."
                if (
                    status == "duplicate"
                    and _is_generated_identity(hits[0][0])
                    and _paid_in(entry, match, account, roots[:2])
                ):
                    status = "possible_duplicate"
                    reason = (
                        f"import-id {spelled} is already on the entry {_where(match)}, but that entry moves the "
                        f"money the other way on {account}. It may be this row with its sign corrected, or a "
                        "transfer first imported to the wrong account; this row is then a separate transaction."
                    )
                if status == "duplicate" and id(match) in batch_rows:
                    # The match is an earlier row of this export, so nothing is
                    # "already in the ledger". Two bank lines sharing a native
                    # ID on different dates — a monthly autopay reference — are
                    # evidence the column is not a unique transaction ID:
                    # review them, never drop one (w5/075). A same-day repeat
                    # with a tidier description stays one transaction.
                    earlier = batch_rows[id(match)]
                    reused = kind in {"bank", "import-id"} and not _is_generated_identity(hits[0][0])
                    if reused and match.date != entry.date:
                        status = "possible_duplicate"
                        reference = (
                            f"{matched_value} repeats row {earlier} of this import on a different date; "
                            "a reference shared by separate transactions is not a unique ID."
                        )
                    else:
                        reason = f"Repeats row {earlier} of this import."
                elif status == "duplicate" and all(_is_native_identity(key) for key, _, _ in hits):
                    # Across exports too: a monthly autopay arrives one month
                    # per file, and February's rent was dropped as January's
                    # with exit 0 (w5/599).
                    match, days, reused = under_reference(entry, fingerprint, hits)
                    if reused:
                        status = "possible_duplicate"
                        reference = (
                            f"{matched_value} is already in the ledger on {match.date}, {days} days from this row; "
                            "a reference reused on other dates, such as a monthly autopay's, is not a unique ID."
                        )
                if reference is not None:
                    # The ID says nothing of which entry this row is, and the
                    # hit hid the one it does repeat, a twin or a transfer's
                    # other side: `--duplicates include` then booked that one
                    # twice (w5/822, w1/655).
                    reason = f"Stable ID {reference}"
                    if (found := repeated(index, entry, ids, fingerprint)) is not None:
                        match, repeats = found
                        reason = f"{repeats} Its ID {reference}"
            elif (found := repeated(index, entry, ids, fingerprint)) is not None:
                status, (match, reason) = "possible_duplicate", found
            elif index in marks:
                status, reason, match = _marked_duplicate(importer, marks[index])
            tails = ((p.account, managed_load.self_rate_tail(p)) for p in entry.postings)
            self_rate = next((f"{name} {tail}" for name, tail in tails if tail is not None), None)
            if self_rate is not None and status in {"new", "possible_duplicate"}:
                # The posting `add transaction` refuses: it balances by weight,
                # and the books stop summing to zero (w1/278).
                status, reason, match = "invalid", self_rate, None
            if status == "new" and (opening := counted(entry)) is not None:
                # Its ID and text meet nothing: the entries they were on are
                # summed up in the opening, which `PRINT FROM OPEN ON` makes.
                # January's download booked December's last rows again (w1/738).
                status, reason, match = "possible_duplicate", opening.reason(), opening.entry
            if status == "new" or (status == "possible_duplicate" and duplicates == "include"):
                for identity in ids:
                    identities[identity] = entry
                    dated.setdefault(identity, []).append(entry)
                _index_twin(fingerprints, entry, account, ledger=False, distinct=index in identified or status != "new")
            # Held back or not, a later row that lists it again names it.
            batch_rows[id(entry)] = index + 1
            met.add(id(match))
        rule = entry.meta.pop("_csv_rule", None) if isinstance(entry, Transaction) else None
        currency_column = entry.meta.pop("_csv_currency_column", None) if isinstance(entry, Transaction) else None
        if isinstance(entry, Transaction):
            entry.meta.pop("_csv_payee_column", None)
        text = format_entry(entry) if isinstance(entry, Transaction) else _directive_text(entry)
        if isinstance(entry, Price):
            # One quote per commodity and day, by value, as `add price` keeps
            # it: the text test wrote `111.00` beside a recorded `110.00`, and
            # `110.0` as if new, but skipped a quote `implicit_prices` made up
            # (w5/302).
            key = (entry.date, entry.currency, entry.amount.currency)
            recorded = quotes.setdefault(key, [])
            match = next((quote for quote in recorded if quote.amount.number == entry.amount.number), None)
            other = next((quote for quote in recorded if quote.amount.number != entry.amount.number), None)
            refusal = quote_refusal(entry.currency, entry.amount.number, entry.amount.currency)
            if refusal is not None:
                # The quote `add price` refuses: a negative one parses and
                # values the holding below zero (w1/277).
                status, reason, match = "invalid", refusal, None
            elif match is not None:
                status, reason = "duplicate", f"Price already recorded at {_quote_origin(match, batch_rows)}."
            elif other is not None:
                status, conflicts, price_conflicts = "conflict", True, True
                match = other
                reason = (
                    f"{entry.currency} already has a {entry.date} price of {_plain_amount(other.amount)} at "
                    f"{_quote_origin(other, batch_rows)}; refusing {_plain_amount(entry.amount)}."
                )
            else:
                # A disagreeing same-day quote in the other direction is the
                # conflict `add price` refuses; an agreeing one is written,
                # as `add price` writes it (w5/741). Recorded quotes and
                # earlier rows of this import both count.
                crossed = next(
                    (
                        quote
                        for quote in quotes.get((entry.date, entry.amount.currency, entry.currency), [])
                        if not reciprocal_agrees(entry.amount.number, quote.amount.number)
                    ),
                    None,
                )
                if crossed is not None:
                    status, conflicts, price_conflicts = "conflict", True, True
                    match = crossed
                    reason = (
                        f"{entry.amount.currency} already has a {entry.date} price of "
                        f"{_plain_amount(crossed.amount)} at {_quote_origin(crossed, batch_rows)}, the other "
                        f"direction of this pair; refusing {_plain_amount(entry.amount)}."
                    )
                elif index in marks:
                    status, reason, match = _marked_duplicate(importer, marks[index])
                else:
                    recorded.append(entry)
                    batch_rows[id(entry)] = index + 1
        elif not isinstance(entry, Transaction):
            directive_key = _directive_key(entry, target.parent)
            if directive_key in other_entries:
                status, reason = "duplicate", "Identical directive already exists."
            elif isinstance(entry, Document) and (folder := folder_document_refusal(target.parent, entry.filename)):
                # The attachment `add document` refuses: Beancount loads a
                # folder as a document, and the ledger lists it (w1/350).
                status, reason, match = "invalid", folder, None
            elif isinstance(entry, Balance):
                # A different assertion for the same day, account and currency is
                # the conflict `add balance` refuses, judged against what the
                # files declare and the rows already accepted, whatever a plugin
                # shows of them (w5/1008).
                clash = _balance_conflict(recorded_balances, entry.date, entry.account, entry.amount.currency)
                if clash is not None:
                    status, conflicts = "conflict", True
                    match = clash
                    reason = (
                        f"{entry.account} already has a {entry.date} balance of "
                        f"{_balance_declaration(clash)} at {_quote_origin(clash, batch_rows)}; "
                        f"refusing {_balance_declaration(entry)}."
                    )
                elif index in marks:
                    status, reason, match = _marked_duplicate(importer, marks[index])
                else:
                    recorded_balances.append(entry)
                    batch_rows[id(entry)] = index + 1
            elif index in marks:
                status, reason, match = _marked_duplicate(importer, marks[index])
            other_entries.add(directive_key)
        include = status == "new" or (status == "possible_duplicate" and duplicates == "include")
        unblocked = (status, reason)
        if include and _entry_accounts(entry):
            blocked_reason = _blocked_reason(
                entry,
                open_currencies,
                roots,
                first_uses,
                stage_opens,
                ledger=file,
                unread_root=unread_root,
                source=account if nocode_mode else None,
                currency_column=currency_column,
                csv_importer=csv_importer,
                windows=windows,
                lifecycles=lifecycles,
                opening_balances=opening_balances,
                opened_by=opened_by,
                renamed=renamed,
                rules=(memory.rules, rule_accounts),
                of_old=functools.partial(old_rows.advice, index),
            )
            if blocked_reason is not None:
                status, reason, include = "blocked", blocked_reason, False
        row_dict: dict[str, Any] = {
            "row": index + 1,
            "status": status,
            "reason": reason,
            "id_source": id_source,
            "include": include,
            "entry": text,
            "accounts": list(dict.fromkeys(name for name, _ in _entry_accounts(entry))),
            "date": entry.date.isoformat(),
            "payee": entry.payee if isinstance(entry, Transaction) else None,
            "narration": entry.narration if isinstance(entry, Transaction) else None,
            "amount": _source_amounts(entry, account) if isinstance(entry, Transaction) else "",
            "match": {
                "filename": match.meta.get("filename"),
                "lineno": match.meta.get("lineno"),
                "row": batch_rows.get(id(match)),
                "entry": format_entry(as_written(match)),
            }
            if match
            else None,
        }
        if nocode_mode:
            row_dict["rule"] = rule
        rows.append(row_dict)
        row_entries.append((row_dict, entry))
        if include and isinstance(entry, Balance):
            balance_rows.append((row_dict, entry))
        if status == "blocked":
            held.append((row_dict, entry, *unblocked, currency_column))

    # The ledger before the import is not the whole answer to "is this account
    # open": `auto_accounts` opens whatever a transaction posts to, and an
    # importer may return the `open` beside its first transaction. Blocking on
    # the earlier ledger alone refused every row of a first import into such a
    # ledger, with an `add open` remedy its convention never writes, while
    # `bea add transaction` to the same account succeeded (w5/134). So the
    # accounts are read again from the ledger as the import would leave it.
    # So is the day a plugin opened one: `auto_accounts` dates it by the first
    # entry there is, which an older row moves back. Last year's export was
    # refused with "re-date that open", at a line in no file (w1/722).
    opened_after = open_currencies

    def before_plugins_open(entry: Any) -> bool:
        return any(opened_by(opened) is not None for _, opened in _late_opens(entry, windows))

    # A close would move that open back too, but the ledger uses the account
    # after it: the row stays blocked, and closes nothing for the others.
    unsettled = [row for row in held if not (isinstance(row[1], Close) and before_plugins_open(row[1]))]
    if any(
        before_plugins_open(entry) or any(name not in open_currencies for name, _ in _entry_accounts(entry))
        for _, entry, *_ in unsettled
    ):
        reviewed = {row["row"] for row, *_ in unsettled}
        proposed_rows = [row for row in rows if row["include"] or row["row"] in reviewed]
        entries_after = _entries_after(
            snapshot, target, original, [row["entry"] for row in proposed_rows], [row["row"] for row in proposed_rows]
        )
        # A plugin that fails on these rows opens nothing: its accounts are read as they stand.
        after = {**open_currencies, **_open_currencies(entries_after, Open)}
        after = {name: allowed for name, allowed in after.items() if name not in gone}
        windows_after = {**windows, **_active_windows(entries_after)}
        lifecycles_after = entry_places._lifecycles(entries_after, snapshot.contents)
        opened_after = after
        for row_dict, entry, was, why, currency_column in unsettled:
            still = _blocked_reason(
                entry,
                after,
                roots,
                first_uses,
                stage_opens,
                ledger=file,
                unread_root=unread_root,
                source=account if nocode_mode else None,
                currency_column=currency_column,
                csv_importer=csv_importer,
                windows=windows_after,
                lifecycles=lifecycles_after,
                opening_balances=opening_balances,
                opened_by=opened_by,
                renamed=renamed,
                rules=(memory.rules, rule_accounts),
                of_old=functools.partial(old_rows.advice, row_dict["row"] - 1),
            )
            if still is None:
                row_dict.update(status=was, reason=why, include=True)
            else:
                row_dict["reason"] = still

    # In the order of the file, which the rows that are written may leave (w1/800).
    shown = [row for row in rows if row["include"] or row["status"] == "blocked"]
    proposed = ledger_write.decoded_append(target, original, [row["entry"] for row in shown])
    # A pad passes the validation below, so a debt a statement prints as a
    # positive figure was padded into an asset with no word (w1/720), and a
    # closing balance dated on its own day counted that day twice (w1/725).
    misstated, flipped = _misstated_balances(
        row_entries, existing, errors, options, snapshot=snapshot, target=target, original=original, ledger=file
    )
    for row in rows:
        if row["row"] in misstated:
            row.update(status="invalid", reason=misstated[row["row"]], include=False)

    # Written through the batch validation, which a pad passes: a wrong
    # statement amount in a currency an already used pad has not padded was
    # filled with a backdated adjustment, exit 0 (w5/871). Judged against the
    # whole batch, not the rows visited before it: a newest-first export lists
    # the assertion before the receipts it follows, and booked a stale 200 EUR
    # as true while blocking the correct 250 EUR (w5/951). So the rows the
    # second look let in count too.
    from bea_engine.ledger.adding import WriteTo

    write_to = WriteTo(file, into, snapshot, allow_errors, errors)
    included = [entry for row, entry in row_entries if row["include"]]
    for row_dict, balance in balance_rows:
        if not row_dict["include"]:
            continue
        padded = _padded_balance_reason(balance, existing, included, errors, options, write_to=write_to)
        if padded is None:
            continue
        reason, at_cost = padded
        included = [entry for entry in included if entry is not balance]
        row_dict.update(status="blocked", reason=reason, include=False)
        if at_cost:
            costed_rows += 1
        else:
            padded_rows += 1

    kept = [row for row in rows if row["include"]]

    def row_text(row: Mapping[str, Any], text: str) -> str:
        return refusals.RowText(text, f"row {row['row']} of this import", "description", "chained")

    texts = [row_text(row, row["entry"]) for row in kept]
    refused_rows = [f"Row {row['row']}: {row['reason']}" for row in rows if row["status"] == "invalid"]
    validation_errors: list[str] = []
    validation_warnings: list[str] = []
    # The shared refusal's headline when no row is the cause: the ledger
    # already had an inactive pad, which `--allow-errors` cannot pass (w1/282).
    ledger_refusal: str | None = None
    # Quotes this import writes that no read of the result would use: a
    # generated reciprocal, a later-sorting quote or a written one wins the day
    # (w5/903). Judged on the candidate ledger the validation already loads.
    from bea_engine.ledger.prices import unused_quote_advisories

    wanted = [
        (item.date, item.currency, item.amount.currency, item.amount.number)
        for item in included
        if isinstance(item, Price) and item.amount.number is not None
    ]
    closes = [item for item in included if isinstance(item, Close)]

    from bea_engine.ledger.adding import ImportOrder, import_at_totals, import_order, rows_noted, rows_told, told_apart

    seeded = ledger_write.new_include_seed(snapshot, target) + original

    def settled(written: list[str]) -> tuple[ImportOrder, _Checked]:
        """The order to write these texts of the rows in, and what the ledger says of them so."""
        checked: dict[tuple[int, ...], _Checked] = {}

        def check(order: Sequence[int]) -> _Checked:
            """What the ledger says of the rows written in this order; it is loaded once for each."""
            key = tuple(order)
            if key not in checked:
                # Told by the preview too, before anything is written (w1/772).
                found = checked[key] = _Checked(gains=proposal.Gains(written=apply))
                try:
                    found.warnings = commit.validate_append(
                        file,
                        [written[position] for position in key],
                        allow_errors=allow_errors,
                        into=into,
                        snapshot=snapshot,
                        inspect=found.take,
                        swapped=found.swapped,
                        gains=found.gains,
                        imported=True,
                    )
                except LedgerError as refused:
                    found.error = refused
            return checked[key]

        # The ledger is held once, whatever other orders were tried.
        placed = import_order(file, written, check, seeded=seeded, into=into)
        return placed, check(placed.rows)

    of_row = {id(row): entry for row, entry in row_entries}
    left_open = {
        position: (opened, row_text(row, format_entry(opened)))
        for position, row in enumerate(kept)
        if (opened := _lots_left_open(of_row[id(row)])) is not None
    }
    exact = texts
    texts, placed, judged = import_at_totals(
        file, exact, {at: text for at, (_, text) in left_open.items()}, settled, seeded=seeded, into=into
    )
    gains, rejected = judged.gains, judged.error
    unsure = [_unsure_line([kept[position] for position in day]) for day in placed.unsure]
    reopened = [position for position in left_open if texts[position] is not exact[position]]
    for position in reopened:
        opened = left_open[position][0]
        kept[position].update(entry=str(texts[position]), amount=_source_amounts(opened, account))
    if rejected is None and placed.moved:
        notes.append(_order_note([[kept[position] for position in day] for day in placed.moved]))
        in_file, in_turn = {id(row) for row in kept}, iter([kept[position] for position in placed.rows])
        shown = [next(in_turn) if id(row) in in_file else row for row in shown]
    if reopened or (rejected is None and placed.moved):
        proposed = ledger_write.decoded_append(target, original, [row["entry"] for row in shown])
    kept, texts = [kept[position] for position in placed.rows], [texts[position] for position in placed.rows]
    if rejected is None:
        validation_warnings = [*judged.warnings, *unsure]
        if wanted or closes:
            validation_warnings += unused_quote_advisories(judged.entries, existing, wanted)
            validation_warnings += _funded_close_advisories(judged.entries, existing)
        if judged.swapped:
            numbered = [(row["row"], row["entry"]) for row in kept]
            noted = rows_noted(ledger_write.appended_content(seeded, texts), numbered, judged.swapped)
            validation_warnings = [*validation_warnings, *noted]
    else:
        # Only a validation failure belongs in the preview as text. Catching
        # every EngineError here flattened the class away, so a concurrent edit
        # — a ConflictError carrying category "conflict" and exit 4 — came back
        # as "Import would leave the ledger invalid" at exit 1, with "retry"
        # demoted to a details line. Worse, it was a coin flip: the same race
        # caught at the `append` call below propagates intact, so identical
        # commands reported the same situation two different ways and a retry
        # wrapper keyed on exit 4 worked about half the time. An auth or usage
        # failure from the same call loses its category the same way.
        validation_errors = rejected.details or [str(rejected)]
        # What `--allow-errors` tolerated still travels with the failure (w5/461).
        validation_warnings = list(rejected.ledger_errors)
        if isinstance(rejected, refusals.CandidateRejected) and rejected.preexisting_only:
            ledger_refusal = str(rejected)
        # Errors the appended rows carry are those rows', as bulk add names
        # them: an unbalanced row previewed as `new`, counted ready, and
        # `--apply` refused the import naming no row (w5/638).
        # A row that fails only because of them is not ready either, and is told so (w1/767).
        apart = told_apart(file, texts, rejected, allow_errors=allow_errors, into=into)
        if apart is not None:
            numbers = [row["row"] for row in kept]
            told = rows_told({numbers[position]: _unlocated(lines) for position, lines in apart.at_fault.items()})
            refused = [row for row in kept if row["row"] in told]
            _add_cost_hints([(row["row"], of_row[id(row)], told[row["row"]][0]) for row in refused], existing)
            for position, row in enumerate(kept):
                if row["row"] in told:
                    reason = " ".join(line.strip() for lines in told[row["row"]] for line in lines)
                    row.update(status="invalid", include=False, reason=reason)
                elif position in apart.waiting:
                    row.update(status="invalid", include=False, reason=apart.waiting_line([position], numbers))
            texts = [text for text, row in zip(texts, kept, strict=True) if row["include"]]
            waiting = {numbers[position] for position in apart.waiting}
            validation_errors = []
            for row in rows:
                if row["status"] == "invalid" and row["row"] not in waiting:
                    said, edits = told.get(row["row"], ([row["reason"]], []))
                    validation_errors += [f"Row {row['row']}: {' '.join(said)}", *edits]
            validation_errors += [*apart.waiting_lines(numbers), *apart.elsewhere]
        validation_errors = [*validation_errors, *unsure]
    validation_warnings = [*validation_warnings, *_raw_mode_warnings(row_entries, existing, options, file, into)]
    for row in rows:
        if row["include"] and (warning := flipped.get(row["row"])) is not None:
            row["reason"] = " ".join(filter(None, (row["reason"], warning)))
            validation_warnings.append(f"Row {row['row']}: {warning}")
    # A run that chose among them asked who holds the entries of the gone ones when it first did.
    held_now = holders(existing, [name for name in idle if name not in windows] if not memory.chose else [])
    summed = _summed_transfers(row_entries, existing, written, account, windows, options, source)
    if summed is not None:
        notes.append(summed)
    uncounted = old_rows.note({row["row"] - 1 for row in rows if row["status"] == "new"})
    if uncounted is not None:
        notes.append(uncounted)
    booked_before = sum(row["status"] == "duplicate" for row in rows)
    if (
        csv_importer is not None
        and sign_advice is not None
        and account.split(":", 1)[0] == roots[1]
        and (turned := reversed_signs(csv_importer.signed_rows)) is not None
    ):
        booked = apply or booked_before > 0
        notes.append(_sign_question(turned, source, account, sign_advice, booked=booked))
    if csv_importer is not None and (fees := csv_importer.unbooked_fees) is not None:
        unbooked = _unbooked_fees_note(fees, account, {row["row"] for row in rows if row["include"]})
        if unbooked is not None:
            notes.append(unbooked)

    validation_errors = [*refused_rows, *(error for error in validation_errors if error not in refused_rows)]
    preview: dict[str, Any] = {
        "source": str(source),
        "config": preview_config,
        "config_source": config_source,
        "into": str(target),
        "importer": _name(importer),
        "account": account,
        # For the frontend's import memory only; it takes these three out of the answer.
        "source_account": statement_account,
        # Of the accounts the run was set up with, those open in the ledger as it stands, or as `--apply` leaves it.
        "opened_settings": sorted(
            name
            for name in {statement_account, *named_settings}
            if name in open_currencies or (apply and name in opened_after)
        ),
        # The header row's other accounts that can take none of these rows, with those that hold a gone one's entries.
        "idle_accounts": {name: held_now.get(name, []) for name in idle},
        "rows": rows,
        "ready": len(texts),
        "written": 0,
        "duplicates": booked_before,
        "possible_duplicates": sum(row["status"] == "possible_duplicate" for row in rows),
        # Conflicts were tracked only as the boolean that gates exit 4, so the
        # one status that forces a human to look was the one counted nowhere:
        # an all-conflict preview tallied as `0 ready, 0 … 0 …` and read as an
        # empty file to anything skimming the summary.
        "conflicts": sum(row["status"] == "conflict" for row in rows),
        "blocked": sum(row["status"] == "blocked" for row in rows),
        "invalid": sum(row["status"] == "invalid" for row in rows),
        "skipped_blank": skipped_blank,
        "skipped_pending": skipped_pending,
        "skipped_no_money": skipped_no_money,
        # Accounts a row posts to that the ledger still does not open after
        # this import — duplicates included, whose new text would carry them
        # too — so the frontend never remembers a mistyped `--account` or
        # `--default-account` as a source of this header (w5/452).
        # Settings the run names count too, used or not: a pending-only export
        # or a default every rule overrides posts to neither, and its typo was
        # remembered beside the right account (w5/958). A ledger that
        # auto-opens accounts opens them on first use, so none is unopened.
        "unopened_accounts": sorted(
            {
                posting.account
                for entry in entries
                if isinstance(entry, Transaction)
                for posting in entry.postings
                if posting.account not in opened_after
            }
            | (
                set()
                if any("auto_accounts" in str(name) for name, _ in options.get("plugin") or ())
                else {name for name in named_settings if name not in opened_after}
            )
        ),
        "validation_errors": validation_errors,
        "validation_warnings": validation_warnings,
        "importer_output": logs.getvalue(),
        "notes": notes,
        "diff": unified_file_diff(original.decode("utf-8"), proposed, str(target)),
    }
    if apply:
        blocked = preview["blocked"]
        if conflicts or (preview["possible_duplicates"] and duplicates == "review") or blocked:
            review = [
                f"Row {row['row']} ({row['status']}): {row['reason']}"
                for row in rows
                if row["status"] == "conflict"
                or (row["status"] == "possible_duplicate" and duplicates == "review")
                or row["status"] == "blocked"
            ]
            fixes = []
            if ledger_conflicts:
                fixes.append(
                    "a stable ID already matches a ledger entry with different data — edit or remove that "
                    "entry, change the bank ID, or drop the row"
                )
            if batch_repeats:
                fixes.append(_batch_repeat_fix(batch_repeats, source, csv=csv_mode, ofx=ofx_mode))
            if price_conflicts:
                from bea_engine.ledger.adding import one_price_per_day_plugin

                loader = one_price_per_day_plugin(options)
                fixes.append(
                    "a price differs from the quote already recorded for that commodity and day — drop the row, "
                    + (
                        f"or edit the recorded quote at the location the row names ({loader} allows one price "
                        "per pair and day, so a second quote cannot be recorded)"
                        if loader is not None
                        else "or record a second quote deliberately with bea add price --force"
                    )
                )
            conflict_fix = "; ".join(fixes)
            if conflicts and not (preview["possible_duplicates"] and duplicates == "review"):
                guidance = f"Import needs review; nothing was written. {conflict_fix[:1].upper()}{conflict_fix[1:]}."
            elif conflicts:
                guidance = (
                    f"Import needs review; nothing was written. Resolve ID conflicts ({conflict_fix}) and choose "
                    "--duplicates skip/include for possible duplicates."
                )
            elif preview["possible_duplicates"] and duplicates == "review":
                guidance = (
                    "Import needs review; nothing was written. Choose --duplicates skip/include "
                    "for possible duplicates."
                )
            else:
                guidance = "Import needs review; nothing was written."
            early_rows = sum(row["status"] == "blocked" and row["row"] - 1 in old_rows.late for row in rows)
            guidance += _blocked_summary(blocked, padded_rows, costed_rows, early_rows)
            # Invalid rows were dropped from the refusal it raised first, so
            # fixing everything it listed met the next refusal (w5/858).
            if validation_errors:
                invalid = preview["invalid"]
                if invalid:
                    rows_word = "1 row would" if invalid == 1 else f"{invalid} rows would"
                    guidance += f" {rows_word} also leave the ledger invalid; correct the source."
                else:
                    guidance += " The import would also leave the ledger invalid."
            raise ConflictError(
                guidance,
                details=review + validation_errors,
                ledger_errors=validation_warnings,
                result=preview,
            )
        if validation_errors:
            raise LedgerError(
                ledger_refusal
                if ledger_refusal is not None and not refused_rows
                else "Import would leave the ledger invalid; nothing was written.",
                details=validation_errors,
                ledger_errors=validation_warnings,
                result=preview,
            )
        snapshot.verify()
        # The preview's validation was of these texts against this snapshot,
        # which `append` verifies unchanged under the lock (w5/577).
        commit.append(
            file,
            texts,
            allow_errors=allow_errors,
            expected=original,
            into=into,
            snapshot=snapshot,
            validated=validation_warnings,
        )
        preview["written"] = len(texts)
    preview["validation_warnings"] = [*validation_warnings, *gains.said]
    return preview


def _sign_question(turned: ReversedSigns, source: Path, account: str, advice: str, *, booked: bool) -> str:
    """The note on a card's file whose rows look signed the other way round (w32/002).

    A question: a file of refunds alone, or a loan's, can look the same. With
    the signs turned, bea no longer knows a row that is `booked` as read, and
    following the advice would book it a second time.
    """
    one = turned.found == 1
    if turned.payments:
        rows = "Its 1 row worded as a payment is" if one else f"All {turned.found} rows worded as payments are"
        seen = f"{rows} negative, and bea books a negative amount on {account} as a purchase"
        then = "it is a payment" if one else "they are payments"
    else:
        rows = f"{turned.found} of its {turned.total} amount{'' if turned.total == 1 else 's'} {'is' if one else 'are'}"
        seen = f"{rows} positive, and bea books a positive amount on {account} as a payment or a refund"
        then = "it is a purchase" if one else "they are purchases"
    first = (
        " Take the entries already booked from this file out of the ledger first, or they are booked twice."
        if booked
        else ""
    )
    return (
        f"Does {source.name} list purchases as positive amounts? {seen}. If {then}, pass --csv {advice} to turn the "
        f"sign of every row.{first}"
    )


def _unbooked_fees_note(fees: UnbookedFees, account: str, booked: Collection[int]) -> str | None:
    """The note on fees that the rows this import books leave out (w32/004).

    Only of those rows: the fee of one that is in the ledger already may have been booked since.
    """
    charged = [cost for row, cost in fees.costs.items() if row in booked]
    totals: dict[str, Decimal] = {}
    for currency, cost in charged:
        totals[currency] = totals.get(currency, Decimal()) + cost
    missing = ", ".join(f"{total:f} {currency}" for currency, total in totals.items() if total)
    if not missing:
        return None
    return (
        f"The amounts leave out the fees in column {fees.column!r}, as column {fees.balance!r} shows: it moves by the "
        f"amount less the fee. {len(charged)} row(s) here have a fee that this import does not book. Still to be "
        f"booked, from {account} to an expense account: {missing}."
    )


def _raw_mode_warnings(
    row_entries: list[tuple[dict[str, Any], Any]], existing: list[Any], options: Any, file: Path, into: Path | None
) -> list[str]:
    """What the rows an import writes leave undone because raw mode skips the step behind them (w1/639).

    Under `option "plugin_processing_mode" "raw"` Beancount runs only the
    plugins the ledger lists. Without `beancount.ops.balance` a balance row
    the book does not meet was previewed `new` and written with no word, and
    without `beancount.ops.pad` a pad row that inserts nothing, where
    `add balance` and `add pad` warn; without `beancount.ops.documents` a
    document row whose path names no file, where `add document` warns
    (w1/640). Each row is told in their words, judged against the ledger and
    every row this import writes.
    """
    from beancount.core.data import Balance, Document, Pad

    from bea_engine.ledger.adding import (
        _covering_pad,
        _document_folder,
        _raw_pad_warning,
        _unchecked_assertion_warning,
        _unchecked_document_warning,
    )

    unpadded = raw_skips(options, "beancount.ops.pad")
    undocumented = raw_skips(options, "beancount.ops.documents")
    if not unpadded and not undocumented and not raw_skips(options, "beancount.ops.balance"):
        return []
    kept = [(row, entry) for row, entry in row_entries if row["include"]]
    entries = [*existing, *(entry for _, entry in kept)]
    numbers = {id(entry): row["row"] for row, entry in kept}
    warnings = []
    for row, entry in kept:
        warning = None
        if isinstance(entry, Pad) and unpadded:
            warning = _raw_pad_warning("this pad")
        elif isinstance(entry, Document) and undocumented:
            warning = _unchecked_document_warning(entry.filename, _document_folder(file, into))
        elif isinstance(entry, Balance):
            cover = _covering_pad(entries, entry.account, entry.date, entry.amount.currency)
            padded_by = numbers.get(id(cover))
            at = None if padded_by is None else f"in row {padded_by}"
            warning = _unchecked_assertion_warning(entries, options, entry, cover, at)
        if warning is not None:
            warnings.append(f"Row {row['row']}: {warning}")
    return warnings


def _funded_close_advisories(candidate: list[Any], existing: list[Any]) -> list[str]:
    """A warning for each account the import newly closes while it still holds money once the whole batch is booked.

    Native validation accepts a funded close, and later postings to the account
    are then refused, so the money cannot be moved out afterwards; `add close`
    refuses it. An import keeps its native behavior and says so instead
    (w5/913). Judged on the candidate, so a same-day drain in the same import
    keeps it quiet. The candidate's own closes are read rather than the
    imported rows: `close_tree` closes a parent's funded descendants with it,
    and an empty parent alone warned for none of them. A close the ledger
    already had on the same or an earlier date is not this import's doing; a
    generated close the import moves earlier is, and is judged at its new date
    (w5/1062).
    """
    from bea_engine.ledger.adding import _moved_closes, _plain, _remaining_balance

    advisories = []
    for close in _moved_closes(existing, candidate):
        held, stranded = _remaining_balance(candidate, close.account, close.date)
        left = [f"{_plain(number)} {currency}" for currency, number in sorted(held.items())] or stranded
        if left:
            advisories.append(
                f"{close.account} is closed on {close.date.isoformat()} while it still holds {', '.join(left)}; "
                f"later transactions cannot move it out. Move the money on or before {close.date.isoformat()}, "
                "or review the close."
            )
    return advisories


@dataclass
class _Checked:
    """What the ledger says of the rows of an import in one order."""

    gains: proposal.Gains
    error: LedgerError | None = None
    warnings: list[str] = field(default_factory=list)
    swapped: list[tuple[int, str]] = field(default_factory=list)
    entries: list[Any] = field(default_factory=list)
    staged: Mapping[Path, Path] = field(default_factory=dict)
    options: Mapping[str, Any] = field(default_factory=dict)

    def take(self, entries: list[Any], staged: dict[Path, Path], options: dict[str, Any]) -> None:
        """Keep the ledger that these rows are judged in."""
        self.entries, self.staged, self.options = entries, staged, options


#: How many days a note names whose rows it has put in order, and how many rows of each.
_DAYS_NAMED = 3
_ROWS_NAMED = 12


def _order_note(days: Sequence[Sequence[Mapping[str, Any]]]) -> str:
    """What to say of days whose rows are not written as the file lists them, each day in the order it is written."""
    listed = []
    for day in days[:_DAYS_NAMED]:
        numbers = [str(row["row"]) for row in day[:_ROWS_NAMED]]
        if len(day) > _ROWS_NAMED:
            numbers.append(f"{len(day) - _ROWS_NAMED} more")
        listed.append(f"rows {', '.join(numbers)} of {day[0]['date']}")
    if len(days) > _DAYS_NAMED:
        listed.append(f"those of {(more := len(days) - _DAYS_NAMED)} more day{'s' * (more > 1)}")
    return (
        "Some rows are written in another order than the file lists them, since a row that gives units up has to stand "
        f"below the one that brings them in: {'; '.join(listed)}."
    )


def _unsure_line(day: Sequence[Mapping[str, Any]]) -> str:
    """What to say of the rows of a day that book in several orders, each with other lots."""
    numbers = [str(row["row"]) for row in day[:_ROWS_NAMED]]
    last = f"{len(day) - _ROWS_NAMED} more" if len(day) > _ROWS_NAMED else numbers.pop()
    return (
        f"Rows {', '.join(numbers)} and {last} of {day[0]['date']} trade the same units, and which lot a sale takes "
        "depends on their order: list them in the order of trading, or name the lot of each sale by its cost and date."
    )


def _unlocated(lines: list[str]) -> list[str]:
    """Refusal lines without the location of a row that was never written."""
    return [re.sub(r"^Proposed append \(not written\): ", "", line) for line in lines]


def _native_units_as_none(entry: Any) -> Any:
    """An entry whose omitted posting amounts are `None`, as the rest of the import reads them.

    Beancount's own parser marks an omitted amount with its `MISSING` sentinel,
    not `None`, so an importer returning parsed entries failed on the first
    attribute read (w5/926). An amount with a stated number and an omitted
    currency is kept: the number is real, and the printer spells it.
    """
    from beancount.core.number import MISSING

    postings = getattr(entry, "postings", None)
    if not postings or not any(posting.units is MISSING for posting in postings):
        return entry
    return entry._replace(
        postings=[posting._replace(units=None) if posting.units is MISSING else posting for posting in postings]
    )


def _nocode_settings(
    csv_account: str,
    default_account: str | None,
    rules_file: Path | None,
    roots: tuple[str, ...],
    named_settings: list[str],
    notes: list[str],
    memory: Remembered,
) -> tuple[str, str, Any]:
    """Validated source account, default account, and rules for a no-code import.

    Shared by the `--csv` and `--ofx` paths: the built-in default follows the
    ledger's expenses root, and a counter posting to the source account
    cancels the bank movement, so such a default is refused and such a rule
    is left out of this import with a note in ``notes``.
    """
    from bea_engine.csv_mapper import load_rules
    from bea_engine.remembered import renamed_advice, rules_advice

    # Before the preview, not after: an invalid name would otherwise block
    # every row with the wrong diagnosis instead of failing on the typo.
    csv_account = _valid_account(csv_account, "--account", roots)
    # The built-in fallback follows the ledger's expenses root: the literal
    # `Expenses:` name is refused on a ledger that sets `name_expenses`.
    if default_account is None:
        default_account = f"{roots[-1]}:Uncategorized"
        fallback = f"the built-in default account {default_account}"
    else:
        try:
            default_account = _valid_account(default_account, "--default-account", roots)
        except UsageError as exc:
            kept = unicodedata.normalize("NFC", default_account)
            if kept != memory.named_by("--default-account"):
                raise
            raise UsageError(f"{exc} {renamed_advice(memory, kept, '--default-account')}") from None
        fallback = f"--default-account {default_account}"
        named_settings.append(default_account)
    named_settings.append(csv_account)
    # A counter posting to the source account cancels the bank movement:
    # `-100 USD` and `+100 USD` on Assets:Checking, written with exit 0
    # and gone from its balance (w5/468).
    if default_account == csv_account:
        raise UsageError(
            f"{fallback} is the --account being imported; an uncategorized row would post against its "
            "own source and cancel out. Name the account its money goes to or comes from."
        )
    try:
        rules = load_rules(Path(rules_file), roots) if rules_file is not None else None
    except UsageError as exc:
        if memory.rules is None:
            raise
        raise UsageError(f"{exc} {rules_advice(memory)}") from None
    # One rules file serves a whole ledger: the card export's rule for its
    # payment names the checking account, and the checking export's rule for
    # the same payment names the card. A rule naming the account being
    # imported can never categorize a row of its export, so it sits this
    # import out instead of refusing the file (w1/619).
    own = [
        f"rule {listed.number} (match {listed.pattern!r})" for listed in rules or [] if listed.account == csv_account
    ]
    if own:
        one = len(own) == 1
        listing = own[0] if one else f"{', '.join(own[:-1])} and {own[-1]}"
        notes.append(
            f"{listing[:1].upper()}{listing[1:]} {'names' if one else 'name'} {csv_account}, the account being "
            f"imported; {'it was' if one else 'they were'} not applied to this import, since a row "
            f"{'it' if one else 'they'} matched would post against its own source and cancel out."
        )
        rules = [listed for listed in rules or [] if listed.account != csv_account]
    return csv_account, default_account, rules


def _extracted_rows(importer: Any, source: Path, existing: Any, logs: io.StringIO) -> tuple[str, list[Any]]:
    """A no-code importer's account and rows, with its failures located."""
    try:
        account = str(importer.account(str(source)))
        with capturing(logs):
            entries = _extracted(importer, source, existing)
    except EngineError as exc:
        _with_output(exc, logs)
        raise
    except Exception as exc:
        raise _with_output(
            LedgerError(f"Importer failed ({type(exc).__name__}): {exc}.", traceback=_traceback(exc)), logs
        ) from exc
    return account, entries


def _extracted(importer: Any, source: Path, existing: Any) -> list[Any]:
    """The importer's rows, refusing a return value that is not a list of directives.

    `list()` of a returned string split it into characters, which then failed
    as `'str' object has no attribute '_replace'`, and a returned `None`
    failed as "not iterable" — neither saying what the importer got wrong
    (w5/319).
    """
    from beancount.core.data import ALL_DIRECTIVES

    try:
        result = importer.extract(str(source), existing)
    except SystemExit as exc:
        raise _method_exited(exc, f"{_name(importer)} extract()") from exc
    # One directive is a namedtuple, so `list()` took its fields for rows:
    # "row 1 is a dict" (w5/639).
    # Nor is a number a list: `list(0)` escaped as "'int' object is not iterable" (w5/857).
    if (
        result is None
        or isinstance(result, str | bytes | dict)
        or isinstance(result, ALL_DIRECTIVES)
        or not isinstance(result, Iterable)
    ):
        single = "; return [entry] for one" if isinstance(result, ALL_DIRECTIVES) else ""
        raise LedgerError(
            f"Importer {_name(importer)} extract() returned {_type_name(result)} instead of a list of "
            f"Beancount directives{single}."
        )
    # A generator's body runs here, not in the call above: an exit inside it is
    # still the method's, not the configuration's (w5/953).
    try:
        rows = list(result)
    except SystemExit as exc:
        raise _method_exited(exc, f"{_name(importer)} extract()") from exc
    return [_native_units_as_none(entry) for entry in copy.deepcopy(rows)]


#: The metadata key a Beangulp importer marks a row it finds in the ledger with.
_DUPLICATE = "__duplicate__"


def _deduplicate(importer: Any, entries: list[Any], existing: Sequence[Any], logs: io.StringIO) -> None:
    """Run the importer's own duplicate rule over its rows, as `bea ingest extract -e` does.

    Beangulp's `deduplicate()` marks a row its `cmp()` matches with
    `__duplicate__`; `bea import` never called it, so a row the importer's
    author wrote `cmp` to recognize, a pending charge posted under another
    description, was booked twice (w1/611). Only an importer that overrides
    one of them is asked: Beangulp's default comparator meets different payees
    with the same amount within two days, which bea's own matching rules out.
    """
    modern, _ = _importer_classes()
    if not any(
        (own := inspect.getattr_static(importer, method, None)) is not None
        and own is not inspect.getattr_static(modern, method, None)
        for method in ("cmp", "deduplicate")
    ) or not callable(getattr(importer, "deduplicate", None)):
        return
    try:
        with capturing(logs):
            # A copy: Beangulp sorts the list it is given.
            importer.deduplicate(entries, list(existing))
    except SystemExit as exc:
        raise _with_output(_method_exited(exc, f"{_name(importer)} deduplicate()"), logs) from exc
    except Exception as exc:
        raise _with_output(
            LedgerError(
                f"Importer {_name(importer)} deduplicate() raised {type(exc).__name__}: {exc}.",
                traceback=_traceback(exc),
            ),
            logs,
        ) from exc


def _importer_marks(entries: Sequence[Any]) -> dict[int, Any]:
    """Each row's `__duplicate__` mark, taken off the row: its index and the entry it repeats.

    A mark that is a directive names that entry; `True` names none (None).
    The loader's dunder keys are never written or refused, so a mark the
    importer's `extract()` set itself was dropped unread (w1/611).
    """
    from beancount.core.data import ALL_DIRECTIVES

    marks: dict[int, Any] = {}
    for index, entry in enumerate(entries):
        mark = entry.meta.pop(_DUPLICATE, None) if isinstance(entry.meta, dict) else None
        # Truthy, as Beangulp's own printer reads it.
        if mark:
            marks[index] = mark if isinstance(mark, ALL_DIRECTIVES) else None
    return marks


def _marked_duplicate(importer: Any, repeated: Any) -> tuple[str, str, Any]:
    """The status, reason and match of a row the importer's duplicate rule marks.

    Only possible: bea cannot check the importer's rule, so the row waits for a
    `--duplicates` choice instead of being skipped.
    """
    rule = f"The duplicate rule of importer {_name(importer)}"
    if repeated is None:
        return "possible_duplicate", f"{rule} marks this row as already in the ledger, naming no entry.", None
    filename, lineno = (repeated.meta or {}).get("filename"), (repeated.meta or {}).get("lineno")
    if not filename or lineno is None:
        return "possible_duplicate", f"{rule} matches an entry dated {repeated.date}.", None
    return "possible_duplicate", f"{rule} matches the entry at {filename}:{lineno}.", repeated


def _type_name(value: Any) -> str:
    return "None" if value is None else f"a {type(value).__name__}"


def _refuse_skipped_metadata(entry: Any, unwritable: str, logs: io.StringIO) -> None:
    """Refuse the metadata values Beancount's printer passes over without raising.

    A `dict` or `Inventory` value printed fine and vanished from the written
    entry, so the import reported success while losing data (w5/728).
    Dunder keys are the loader's own bookkeeping (`__tolerances__` is a
    dict on entries that round-trip fine), so only payload keys refuse.
    """
    from beancount.core.inventory import Inventory

    def skipped(key: Any, value: Any) -> str | None:
        if isinstance(key, str) and key.startswith("__"):
            return None
        # Inventory subclasses dict, so it is named first.
        if isinstance(value, Inventory):
            return "an Inventory"
        if isinstance(value, dict):
            return "a dict"
        return None

    for key, value in (entry.meta or {}).items():
        if (kind := skipped(key, value)) is not None:
            raise _with_output(
                LedgerError(f"{unwritable}: metadata {key!r} is {kind}, which Beancount cannot print."), logs
            )
    for number, posting in enumerate(getattr(entry, "postings", None) or []):
        for key, value in (posting.meta or {}).items():
            if (kind := skipped(key, value)) is not None:
                raise _with_output(
                    LedgerError(
                        f"{unwritable}: posting {number + 1} metadata {key!r} is {kind}, which Beancount cannot print."
                    ),
                    logs,
                )


class _ReadNumber(Decimal):
    """A number of a cost that an importer did not give as a Decimal; `given` is what it gave."""

    given: Any


def _with_read_cost(posting: Any) -> Any:
    """A posting whose cost holds what the printer writes of it: Decimals, and None for what it leaves out.

    Nothing checks the fields of a `CostSpec`, and the printer passes over a
    number that is no Decimal. `CostSpec(120, None, "USD", ...)` was written as
    `{USD}`, and an `Amount` as `{}`, which a sale takes from any lot, though
    Beancount books that entry from the lot at 120 (w1/803).
    """
    from beancount.core.amount import Amount
    from beancount.core.number import MISSING
    from beancount.core.position import Cost, CostSpec

    cost = posting.cost
    if cost is None:
        return posting
    if isinstance(cost, Amount):
        cost = CostSpec(cost.number, None, cost.currency, None, None, None)
    if not isinstance(cost, Cost | CostSpec):
        raise ValueError(f"the cost of its {posting.account} posting is {_type_name(cost)}, not a CostSpec")
    read: dict[str, Any] = {name: None for name in ("date", "label", "merge") if getattr(cost, name, None) is MISSING}
    for name in cost._fields:
        given = getattr(cost, name)
        if not name.startswith("number") or given is None or given is MISSING or isinstance(given, Decimal):
            continue
        text = str(given).strip()
        if re.fullmatch(r"\d{1,3}(,\d{3})+(\.\d+)?", text):
            text = text.replace(",", "")
        try:
            read[name] = number = _ReadNumber(text) if text else None
        except ArithmeticError:
            number = _ReadNumber("NaN")
        if number is not None:
            if not number.is_finite():
                raise ValueError(f"the cost of its {posting.account} posting has {given!r} as its {name}, not a number")
            number.given = given
    return posting._replace(cost=cost._replace(**read))


def _with_given_costs(entry: Any) -> Any:
    """The entry with each cost number as its importer gave it, for its id.

    Ids passed over what is no Decimal when it was not written either. Counted
    now, an older import of the same sale would be booked once more (w1/803).
    """

    def given(posting: Any) -> Any:
        numbers = {
            name: number.given
            for name in getattr(posting.cost, "_fields", ())
            if isinstance(number := getattr(posting.cost, name), _ReadNumber)
        }
        return posting._replace(cost=posting.cost._replace(**numbers)) if numbers else posting

    return entry._replace(postings=[given(posting) for posting in entry.postings])


def _total_alone(cost: Any) -> bool:
    """Whether a cost states what all of the units cost and nothing for each, as a broker's basis does."""
    return isinstance(getattr(cost, "number_total", None), Decimal) and not cost.number_per


def _lots_left_open(entry: Any) -> Any | None:
    """The transaction with the lots of each total cost left to booking, as `{# 1000.00 USD}`; None without one."""
    from beancount.core.number import MISSING

    legs = getattr(entry, "postings", None) or []
    if not any(_total_alone(posting.cost) for posting in legs):
        return None
    return entry._replace(
        postings=[
            posting._replace(cost=posting.cost._replace(number_per=MISSING)) if _total_alone(posting.cost) else posting
            for posting in legs
        ]
    )


#: The one amount that a refused row misses, where nothing more is said of it.
_OFF_BY = re.compile(r"Transaction does not balance: \((-?[\d.]+) ([^\s,)]+)\)\Z")
#: A lot, as the list of what an account holds prints it.
_HELD_LOT = re.compile(r"([\d.]+) (\S+) \{([\d.]+) ([^\s,}]+), (\d{4}-\d\d-\d\d)")
#: How many entries of the ledger a hint names.
_ENTRIES_NAMED = 3


def _cost_numbers(cost: Any) -> tuple[Decimal, Decimal]:
    """What a cost states for each unit, and for all of them; 0 where it states none."""
    each, total = getattr(cost, "number_per", getattr(cost, "number", None)), getattr(cost, "number_total", None)
    return each if isinstance(each, Decimal) else Decimal(0), total if isinstance(total, Decimal) else Decimal(0)


def _money(number: Decimal, currency: str) -> str:
    return f"{number.quantize(cent(currency)):f} {currency}"


@dataclass(frozen=True)
class _Purchase:
    """Shares bought in the ledger whose lot took all that was paid, as bea 0.6.0 and earlier wrote an import's."""

    entry: Any
    posting: Any
    paid: Decimal
    #: The total that the entry states, `{# 1000.00 USD}`, less than was paid; None where it states no cost, `{USD}`.
    stated: Decimal | None

    @property
    def at(self) -> str:
        return f"{self.entry.meta['filename']}:{self.entry.meta['lineno']}"


def _purchases(existing: Sequence[Any]) -> list[_Purchase]:
    """The purchases in the ledger whose lots cost more than is stated, or may: `{USD}` leaves it open."""
    from bea_engine.ledger.reader import _written_posting

    found = []
    for entry in existing:
        for posting in getattr(entry, "postings", None) or []:
            if posting.cost is None or not posting.units or posting.units.number <= 0:
                continue
            cost = getattr(_written_posting(posting), "cost", None)
            if cost is None or isinstance(cost.number_per, Decimal):
                continue
            paid, total = posting.units.number * posting.cost.number, cost.number_total
            if isinstance(total, Decimal):
                if paid - total > cent(posting.cost.currency):
                    found.append(_Purchase(entry, posting, paid, total))
            elif len(entry.postings) == 2:
                found.append(_Purchase(entry, posting, paid, None))
    return found


def _add_cost_hints(rows: Sequence[tuple[int, Any, list[str]]], existing: Sequence[Any]) -> None:
    """Add to what the refused rows of an import are told of their costs, each given by its number and entry.

    The same advice is given once: an importer that leaves out the fee has
    every purchase of a file refused.
    """
    purchases = functools.cache(lambda: _purchases(existing))
    advised: dict[str, int] = {}
    for number, entry, said in rows:
        if (hint := _cost_hint(entry, said, purchases) if said else None) is None:
            continue
        given, advice = hint
        if advice and (first := advised.setdefault(advice, number)) != number:
            given, advice = f"{given}: see row {first}", ""
        said[-1] = f"{said[-1].rstrip()}. {given}. {advice}".rstrip()


def _cost_hint(entry: Any, said: Sequence[str], purchases: Callable[[], list[_Purchase]]) -> tuple[str, str] | None:
    """What the importer gives as a refused row's cost beside what the ledger has, and what to do about it.

    Only where nothing but Beancount's message, which ends in a list, is said
    of the row. `purchases` are those of the ledger, looked up when they are
    needed.
    """
    words = " ".join(said).rstrip()
    if off := _OFF_BY.search(words):
        return _paid_hint(entry, Decimal(off[1]), off[2], purchases)
    if "No position matches " not in words or not words.endswith(")"):
        return None
    sold = [
        leg
        for leg in entry.postings
        # A label names the lot whatever it costs.
        if f" in {leg.account};" in words
        and not getattr(leg.cost, "label", None)
        and any(isinstance(getattr(leg.cost, name, None), Decimal) for name in ("number_per", "number_total"))
    ]
    # Of several lots sold in one row, the one whose units it names.
    sold.sort(key=lambda leg: f"No position matches {leg.units} " not in words)
    return _lot_hint(sold[0], words.rpartition("; it holds ")[2], purchases) if sold else None


def _paid_hint(
    entry: Any, off: Decimal, currency: str, purchases: Callable[[], list[_Purchase]]
) -> tuple[str, str] | None:
    """What to do where the cost of shares is not what was paid: a later sale looks for the lot at the broker's basis.

    So both ways are right, each for another broker, and only its user can
    see which (w1/809).
    """
    traded = [
        (posting, *numbers)
        for posting in entry.postings
        if getattr(posting.cost, "currency", None) == currency
        and _has_explicit_units(posting)
        and any(numbers := _cost_numbers(posting.cost))
    ]
    bought = [trade for trade in traded if trade[0].units.number > 0]
    if not traded:
        return None
    cost = sum((abs(posting.units.number) * each + total for posting, each, total in bought or traded), Decimal(0))
    shares = [
        f"{abs(posting.units.number):f} {posting.units.currency} in {posting.account}"
        for posting, *_ in bought or traded
    ]
    given = f"The importer gives {_money(cost, currency)} as the cost of {' and '.join(shares)}"
    if not bought:
        return (given, "Give what else was paid, such as a fee, a posting of its own.") if off < 0 else None
    given += f", and the other postings pay {_money(cost - off, currency)}"
    # A price for each, rounded to its last digit, is off by half of that for every share.
    digits = [posting.units.number * half_digit(each, currency) for posting, each, _ in bought if each]
    if same_to_the_cent(off, Decimal(0), currency, printed=sum(digits, Decimal(0))):
        return given, "If your broker shows that as the cost basis, give it as the total cost."
    rest = "the rest, such as a fee," if off < 0 else "the difference"
    earlier, last = "", ""
    if off < 0:
        accounts = {posting.account for posting in entry.postings}
        took = [
            purchase.at
            for purchase in purchases()
            # An importer that gave such a cost as an `int` had `{USD}` written for it.
            if (digits or purchase.stated is not None)
            and purchase.posting.cost.currency == currency
            and any(posting.account in accounts for posting in purchase.entry.postings)
        ]
        if took:
            earlier = f", also in the earlier purchases whose lots took all that was paid: {_places_named(took)}"
            last = " and leave those entries as they are"
    return given, (
        f"If your broker shows the first as the cost basis, give {rest} a posting of its own{earlier}. "
        f"If it shows the second, give that as the cost{last}."
    )


def _places_named(places: Sequence[str]) -> str:
    named = list(places[:_ENTRIES_NAMED])
    last = f"{len(places) - len(named)} more" if len(places) > len(named) else named.pop()
    return f"{', '.join(named)} and {last}" if named else last


def _lot_hint(posting: Any, held: str, purchases: Callable[[], list[_Purchase]]) -> tuple[str, str] | None:
    """Why no lot `held` is the one whose cost a sale states, and what to do, as far as the ledger shows either.

    A cost for each share that no lot has is told by Beancount's message, so
    of that only what a purchase explains is said.
    """
    units, currency = abs(posting.units.number), posting.cost.currency
    each, total = _cost_numbers(posting.cost)
    cost = units * each + total
    shares = f"{units:f} {posting.units.currency}"
    given = f"The importer gives {_money(cost, currency)} as the cost of {shares} in {posting.account}"
    if not cost:
        return given, "Where the file states no cost, leave the number out of the CostSpec."
    lots = sorted(
        (datetime.date.fromisoformat(day), Decimal(price), Decimal(number))
        for number, commodity, price, money, day in _HELD_LOT.findall(held)
        if (commodity, money) == (posting.units.currency, currency) and day == f"{posting.cost.date or day}"
    )

    def taken(among: Sequence[Any], prices: Mapping[Any, Decimal]) -> int:
        """How many of these lots, taken in turn, cost that for the units; 0 where they cost something else."""
        left, come_to = units, Decimal(0)
        for count, lot in enumerate(among, 1):
            part = min(left, lot[2])
            left, come_to = left - part, come_to + part * prices[lot]
            if not left:
                return count if same_to_the_cent(come_to, cost, currency, count) else 0
        return 0

    unmatched = f"{given}, which is the cost of no lot and not of the lots that the account's booking method takes"
    alone = _total_alone(posting.cost)
    booked = {lot: lot[1] for lot in lots}
    for day in {lot[0] for lot in lots} if alone else ():
        of_day = [lot for lot in lots if lot[0] == day]
        # The cheapest and the dearest of that day's lots: whichever the booking method takes then cost that.
        if taken(of_day, booked) and taken(of_day[::-1], booked):
            return unmatched, (
                "Where the file names the day on which the lot was bought, give that as the date of the CostSpec."
            )

    sources: dict[Any, list[_Purchase]] = {lot[:2]: [] for lot in lots}
    for purchase in purchases() if lots else ():
        theirs = purchase.posting
        if (theirs.account, theirs.units.currency) == (posting.account, posting.units.currency):
            sources.get((theirs.cost.date, theirs.cost.number), []).append(purchase)
    # What each lot would cost if its purchase had what was paid beyond the cost in a posting of its own.
    stated = {
        lot: next((of.stated / of.posting.units.number for of in sources[lot[:2]] if of.stated is not None), lot[1])
        for lot in lots
    }
    for among in (*([lot] for lot in lots), lots, lots[::-1]):
        beyond = [of for lot in among[: taken(among, stated)] for of in sources[lot[:2]] if of.stated is not None]
        if beyond:
            return given, _mend_line(beyond, currency)
    near = [lot for lot in lots if lot[2] == units] or [lot for lot in lots if lot[2] > units]
    if len(near) == 1:
        unmatched = f"{given}, and {shares} of the lot of {near[0][0]} cost {_money(units * near[0][1], currency)}"
    dearer = [lot for lot in near or lots if units * lot[1] > cost]
    if silent := [of.at for lot in dearer for of in sources[lot[:2]] if of.stated is None]:
        return unmatched, (
            f"No cost is stated at {_places_named(silent)}, so what was bought there took all that was paid: if a fee "
            "is in that, give the fee a posting of its own there."
        )
    return (unmatched, "") if lots and alone else None


def _mend_line(purchases: Sequence[_Purchase], currency: str) -> str:
    """What to do about the purchases whose lots a sale misses by what was paid beyond the cost."""
    if len(purchases) > 1:
        return (
            f"The purchases at {_places_named([purchase.at for purchase in purchases])} state less than was paid, and "
            "their lots took all of it: give the rest, such as a fee, a posting of its own in each."
        )
    (one,) = purchases
    stated = one.stated or Decimal(0)
    return (
        f"The purchase at {one.at} states {_money(stated, currency)} and pays {_money(one.paid, currency)}, and its "
        f"lot took all of that: give the other {_money(one.paid - stated, currency)}, such as a fee, a posting of its "
        "own there."
    )


def _writable(entry: Any, row: int, importer: Any, logs: io.StringIO) -> Any:
    """One importer row with integer metadata as numbers, proven printable.

    An importer builds its entries in Python, where `check_number=1042` is an
    `int`; Beancount's printer writes only `Decimal` numbers, so the row failed
    as a bare `ValueError: Unexpected value: '1042'` (w5/227). A non-boolean
    integer is the number it says, as `bea add transactions` already reads it.
    Whatever still cannot be printed — a float, an object, a `custom` whose
    values are plain tuples — is the importer's to fix, so the failure names
    the importer and the row instead of reaching the generic handler. A
    `dict` or `Inventory` metadata value never reaches the printer's error:
    it passes over them, so they are refused by name (w5/728).
    """

    def numbers(meta: Any) -> Any:
        if not isinstance(meta, dict):
            return meta
        return {
            key: Decimal(value)
            if isinstance(value, int) and not isinstance(value, bool) and key != "lineno" and not key.startswith("__")
            else value
            for key, value in meta.items()
        }

    import datetime

    from beancount.core.data import ALL_DIRECTIVES, Transaction
    from beancount.core.number import MISSING

    if not isinstance(entry, ALL_DIRECTIVES):
        raise _with_output(
            LedgerError(
                f"Importer {_name(importer)} row {row} is {_type_name(entry)}, not a Beancount directive; "
                "extract() must return a list of directives."
            ),
            logs,
        )
    unwritable = f"Importer {_name(importer)} row {row} cannot be written as a ledger entry"
    # A string or a datetime failed later as a bare AttributeError or
    # TypeError naming no row (w5/638).
    if type(entry.date) is not datetime.date:
        raise _with_output(
            LedgerError(f"{unwritable}: its date is {_type_name(entry.date)} ({entry.date!r}), not a datetime.date."),
            logs,
        )
    _refuse_skipped_metadata(entry, unwritable, logs)
    # Beancount prints no cost beside missing units, so the lot was dropped
    # and the cash booked into the stock account, exit 0 (w5/855). `add
    # transactions` refuses the same posting (w5/212).
    for posting in getattr(entry, "postings", None) or []:
        if posting.cost is not None and (posting.units is None or posting.units is MISSING):
            raise _with_output(
                LedgerError(
                    f"{unwritable}: its {posting.account} posting has a cost but no units, and a cost cannot be "
                    "written without them; give that posting its units."
                ),
                logs,
            )
    if isinstance(entry, Transaction):
        try:
            entry = entry._replace(postings=[_with_read_cost(posting) for posting in entry.postings])
        except ValueError as exc:
            raise _with_output(LedgerError(f"{unwritable}: {exc}."), logs) from exc
    try:
        # Accounts as the ledger reads them, NFC: an NFD `Expenses:Café` from a
        # PDF or a macOS file name was "not open", with a duplicate `add open`
        # as the remedy (w5/530).
        entry = nfc_entry_accounts(entry._replace(meta=numbers(entry.meta)))
        if hasattr(entry, "postings"):
            entry = entry._replace(
                postings=[posting._replace(meta=numbers(posting.meta)) for posting in entry.postings]
            )
        text = format_entry(entry) if isinstance(entry, Transaction) else _directive_text(entry)
    except EngineError as exc:
        _with_output(exc, logs)
        raise
    except Exception as exc:
        raise _with_output(
            LedgerError(f"{unwritable} ({type(exc).__name__}): {exc}.", traceback=_traceback(exc)), logs
        ) from exc
    # Printable is not readable: an uppercase metadata key, a NaN amount or a
    # tag with a space prints, then reads back as no directive. The batch
    # check that caught it numbered only the ready rows and stopped the
    # preview with a usage error (w5/638).
    if _invalid_name(entry) is not None:
        # Blocked with `add`'s own words for the name, and never written (w5/637).
        return entry
    notes = {"_csv_rule", "_csv_currency_column", "_csv_payee_column"}
    if isinstance(entry, Transaction) and not notes.isdisjoint(entry.meta):
        # The column mapper's notes of the rule it applied, the column that
        # named the commodity and a `payer=` row's `payee=` cell, taken off
        # before the row is written.
        meta = {k: v for k, v in entry.meta.items() if k not in notes}
        text = format_entry(entry._replace(meta=meta))
    problem = ledger_write.one_entry_problem(text)
    if problem is not None:
        raise _with_output(LedgerError(f"{unwritable}: it {problem}"), logs)
    return entry


def _is_missing_dependency(exc: ImportError, beside: Path) -> bool:
    """Whether `exc` reports a module that cannot be found, rather than a
    module beside the configuration that was imported the wrong way."""
    if not isinstance(exc, ModuleNotFoundError):
        return False
    top = (exc.name or "").partition(".")[0]
    return not top or not ((beside / f"{top}.py").is_file() or (beside / top).is_dir())


def _lacks_beancount_part(exc: BaseException) -> bool:
    """Whether an import failed inside `beancount`, a package the engine has.

    Nothing can be installed to add such a module: Beancount 2 had it and
    Beancount 3 dropped it, or the name is wrong (w1/742).
    """
    return isinstance(exc, ModuleNotFoundError) and (exc.name or "").startswith("beancount.")


def _first_choice(exc: ImportError) -> ImportError:
    """The import to report when a file tries Beangulp and falls back to Beancount 2's own part.

    `try: from beangulp import importer / except ImportError: from
    beancount.ingest import importer` serves both versions, so what is missing
    here is its first choice.
    """
    while _lacks_beancount_part(exc) and isinstance(exc.__context__, ImportError):
        exc = exc.__context__
    return exc


#: What replaced the parts of Beancount 2 that importer files use and Beancount 3 dropped:
#: the project, the engine feature that adds it (None where the engine always has it), and
#: the import to write. Only the wording comes from here; that a part is missing is the
#: engine's own answer.
_SUCCESSORS: dict[str, tuple[str, str | None, str]] = {
    "beancount.ingest": ("Beangulp", "beangulp", "import from beangulp instead of beancount.ingest"),
    "beancount.prices": ("Beanprice", "beanprice", "import from beanprice instead of beancount.prices"),
    "beancount.query": ("beanquery", None, "import from beanquery instead of beancount.query"),
    "beancount.utils.csv_utils": ("Beangulp", "beangulp", "import from beangulp.csv_utils"),
    "beancount.utils.date_utils": (
        "Beangulp",
        "beangulp",
        "import parse_date from beangulp.date_utils in place of parse_date_liberally",
    ),
    "beancount.utils.file_type": ("Beangulp", "beangulp", "import from beangulp.file_type"),
}


def _beancount_part_refusal(exc: ImportError, config: Path) -> str:
    """The refusal for a file that imports a part of Beancount this engine does not have, with the way on.

    The advice for a missing package said to install `beancount.ingest`, which
    no package for Beancount 3 provides (w1/742).
    """
    from beancount import __version__

    missing = str(exc.name)
    successor, feature, instead = _SUCCESSORS.get(missing, (None, None, None))
    file = _importing_file(exc, config)
    installed = _installed_path(file)
    if installed is not None:
        subject = f"{installed.as_posix()}, which {config.name} loads from an installed package,"
    else:
        subject = str(file.relative_to(config.parent) if file.is_relative_to(config.parent) else file)
    if successor is not None:
        subject += " was written for Beancount 2: it"
    said = [
        f"{subject} imports {missing}, which Beancount {__version__}, the one bea runs, does not have, "
        "and no package can be installed to add it."
    ]
    if missing == "beancount.ingest":
        # First, because it is less work than porting, and because Beancount 2's configured
        # CSV importer returns the bank's side alone, which no port makes a balanced row.
        said.append(
            "A CSV, OFX or QFX export may need no importer: in place of --config, pass --csv auto --account ACCOUNT, "
            "or --ofx --account ACCOUNT."
        )
    if installed is not None:
        # Not the user's file to edit.
        package = installed.parts[0].removesuffix(".py")
        said.append(f"Look for a release of {package} made for Beancount 3, or leave it out of {config.name}.")
    elif instead is None:
        said.append("Check that the name is spelled right; Beancount 3 dropped some modules Beancount 2 had.")
    else:
        steps = [instead]
        if feature is not None and importlib.util.find_spec(feature) is None:
            steps.insert(0, f"run 'bea engine enable {feature}'")
        if missing == "beancount.ingest":
            steps.append("wrap each importer in CONFIG as beangulp.Adapter(...)")
        said.append(f"The successor of {missing} is {successor}: {', then '.join(steps)}.")
    said.append(f"See {_IMPORTING_GUIDE}#python-dependencies-and-metadata.")
    return " ".join(said)


def _importing_file(exc: BaseException, config: Path) -> Path:
    """The file whose import failed: the configuration, or a module it loads."""
    found, step = config, exc.__traceback__
    while step is not None:
        name = step.tb_frame.f_code.co_filename
        # The import machinery's own frames, frozen or `importlib.import_module`.
        if not name.startswith("<") and Path(name).parent.name != "importlib":
            found = Path(name)
        step = step.tb_next
    return found


def _installed_path(file: Path) -> Path | None:
    """A file of an installed package by its path inside the environment, or None for the user's own file."""
    for position in range(len(file.parts) - 1, 0, -1):
        if file.parts[position - 1] in ("site-packages", "dist-packages"):
            return Path(*file.parts[position:])
    return None


def recognized(config: Path, source: Path) -> bool | None:
    """Whether an importer of `config` recognizes the export, or None when the configuration cannot say.

    It reads no ledger and extracts nothing. Why a configuration cannot say (a
    package it lacks, an `identify()` that raises) is left to the import with it.
    """
    config = expand_path(config, "--config").resolve()
    sys.path.insert(0, str(config.parent))
    try:
        with capturing(io.StringIO()):
            return bool(_recognizing(_configured(config, None), source))
    except (Exception, SystemExit):  # noqa: BLE001 - whatever the user's code raises
        return None
    finally:
        sys.path.pop(0)


def _configured(config: Path, name: str | None) -> list[tuple[str, Any]]:
    """The importers of a configuration, or those `name` selects, each with the selector it answers to."""
    if not config.is_file():
        raise UsageError(f"Importer configuration not found: {config}")
    namespace = runpy.run_path(str(config))
    configured = namespace.get("CONFIG")
    if not isinstance(configured, list | tuple):
        raise UsageError(_no_config(config, namespace))
    # Two instances of one class share a name, so each also answers to NAME#N,
    # its position among the importers of that name.
    selectors = _selectors(configured)
    chosen = list(zip(selectors, configured, strict=True))
    if name is not None:
        named = [pair for pair in chosen if _name(pair[1]) == name] or [pair for pair in chosen if pair[0] == name]
        if not named:
            raise UsageError(f"No importer named {name!r}; available: {', '.join(selectors) or '(none)'}.")
        chosen = named
    return chosen


def _recognizing(chosen: list[tuple[str, Any]], source: Path) -> list[tuple[str, Any]]:
    """Those of the chosen importers that recognize the export."""
    matches = []
    for selector, importer in chosen:
        try:
            claimed = importer.identify(str(source))
        except EngineError:
            raise
        except SystemExit as exc:
            raise _method_exited(exc, f"{selector} identify()") from exc
        except Exception as exc:
            # A raising identify is a bug in that importer, not a declined
            # claim: name it and the phase, as an extract failure does (w5/780).
            raise LedgerError(
                f"Importer {selector} identify() raised {type(exc).__name__}: {exc}.",
                traceback=_traceback(exc),
            ) from exc
        if claimed:
            matches.append((selector, importer))
    return matches


def _importer(config: Path, source: Path, name: str | None, *, remembered: bool = False) -> Any:
    """The one importer that recognizes the export; `remembered` says memory, not the command line, named `config`."""
    matches = _recognizing(_configured(config, name), source)
    if not matches and remembered:
        selected = (
            f"Importer {name!r} in {config} does not recognize" if name else f"No importer in {config} recognizes"
        )
        raise UsageError(
            f"{selected} {source.name}. bea remembers that configuration for this ledger; pass --config FILE to use "
            "another one.",
            result={"config": str(config), "config_source": "remembered", "recognized": False},
        )
    if not matches:
        selected = f"Importer {name!r} does not recognize" if name else "No configured importer recognizes"
        raise UsageError(f"{selected} {source.name}. Check --config and the export format.")
    if len(matches) > 1:
        if all(selector == _name(importer) for selector, importer in matches):
            raise UsageError("Multiple importers match; choose one with --importer.", details=[s for s, _ in matches])
        raise UsageError(
            "Multiple importers match and share a name; choose one with --importer NAME#N as listed, "
            "or give each importer a distinct name.",
            details=[_described(selector, importer, source) for selector, importer in matches],
        )
    return matches[0][1]


def _no_config(config: Path, namespace: dict[str, Any]) -> str:
    """The refusal for a configuration without a `CONFIG` list, with the line that adds one.

    A Beangulp ingest script names its list whatever it likes, `importers` in
    Beangulp's own signature, and `bea ingest` runs it as it is; the same
    script given to `--config` was refused with the bare contract and a
    `docs/IMPORTING.md` the installed CLI does not ship (w1/612). The list is
    named rather than adopted, since `CONFIG` is the documented contract.
    """
    lists: dict[int, str] = {}
    for name, value in namespace.items():
        if (
            name != "CONFIG"
            and isinstance(value, list | tuple)
            and value
            and all(_importer_like(item) for item in value)
        ):
            lists.setdefault(id(value), name)
    if len(lists) == 1:
        (name,) = lists.values()
        return (
            f"{config.name} keeps its importers in {name!r}, but bea import reads them from CONFIG: "
            f"add CONFIG = {name} after that list."
        )
    if not lists and "CONFIG" not in namespace and _calls_ingest(config):
        return (
            f"{config.name} builds its importer list inside the beangulp.Ingest(...) call, where bea import cannot "
            "read it: bind the list at module level, CONFIG = [importer, ...], and pass CONFIG to beangulp.Ingest."
        )
    return (
        "Importer configuration must export CONFIG = [importer, ...]. "
        f"See {_IMPORTING_GUIDE}#a-python-importer---config."
    )


def _importer_like(value: Any) -> bool:
    """Whether a value has the methods an ingest script's importers have, asked without running them."""
    try:
        return callable(getattr(value, "identify", None)) and callable(getattr(value, "extract", None))
    except Exception:
        return False


def _calls_ingest(config: Path) -> bool:
    """Whether the configuration's code calls Beangulp's `Ingest`, not merely mentions it in a comment."""
    try:
        tree = ast.parse(config.read_bytes())
    except (OSError, SyntaxError, ValueError):
        return False
    return any(
        isinstance(node, ast.Call)
        and (getattr(node.func, "id", None) == "Ingest" or getattr(node.func, "attr", None) == "Ingest")
        for node in ast.walk(tree)
    )


def _selectors(configured: Sequence[Any]) -> list[str]:
    names = [_name(importer) for importer in configured]
    for position, importer in enumerate(configured, start=1):
        _require_interface(importer, position)
    # A declared name wins over a generated selector, so a selector another
    # importer already declares is skipped: `bank#1` listed beside the Cash
    # importer chose a third importer declared as `bank#1` (w5/226).
    taken = set(names)
    seen: dict[str, int] = {}
    selectors = []
    for name in names:
        if names.count(name) == 1:
            selectors.append(name)
            continue
        while True:
            seen[name] = seen.get(name, 0) + 1
            selector = f"{name}#{seen[name]}"
            if selector not in taken:
                break
        taken.add(selector)
        selectors.append(selector)
    return selectors


#: The methods `bea import` calls on every configured importer.
_IMPORTER_METHODS = ("identify", "account", "extract")


def _require_interface(importer: Any, position: int) -> None:
    """Refuse a CONFIG entry that is not an importer before any importer runs.

    `None`, a factory or a string got as far as `identify` and failed as a bare
    `AttributeError` naming no entry, blocking the working importer beside it
    (w5/857).
    """
    missing = [method for method in _IMPORTER_METHODS if not callable(getattr(importer, method, None))]
    if not missing:
        return
    factory = (
        " It is callable: if it builds an importer, list what it returns, CONFIG = [factory()]."
        if callable(importer)
        else ""
    )
    raise UsageError(
        f"CONFIG entry {position} is {_type_name(importer)}, not an importer: it has no "
        f"{'/'.join(missing)} method{'s' if len(missing) > 1 else ''}. List importer instances, "
        f"CONFIG = [Importer(...)].{factory}"
    )


def _importer_classes() -> tuple[Any, Any]:
    """beangulp's current `Importer` and legacy `ImporterProtocol`, or None where beangulp is absent."""
    try:
        from beangulp.importer import Importer, ImporterProtocol
    except ImportError:
        return None, None
    return Importer, ImporterProtocol


def _described(selector: str, importer: Any, source: Path) -> str:
    """The selector with the account it files under, which is what tells two
    instances of one class apart."""
    try:
        account = importer.account(str(source))
    except Exception:
        return selector
    return f"{selector} ({account})" if isinstance(account, str) and account else selector


def _name(importer: Any) -> str:
    """The importer's name, or a refusal naming the CONFIG entry and its fix.

    "Use the current Beangulp Importer interface" named neither which entry
    nor what to do, so one legacy importer beside a working one blocked the
    whole configuration without a clue (w5/639).
    """
    if isinstance(importer, type):
        raise UsageError(
            f"CONFIG lists the class {importer.__name__}, not an importer; list an instance, {importer.__name__}(...)."
        )
    kind = type(importer).__name__
    name = getattr(importer, "name", kind)
    if callable(name):
        # Adapter asserts it wraps an ImporterProtocol, so suggesting it for
        # anything else failed as a bare AssertionError (w5/857).
        modern, legacy = _importer_classes()
        if modern is not None and isinstance(importer, modern):
            raise UsageError(
                f"CONFIG entry {kind} is a beangulp.Importer whose name is a method; beangulp reads it as a "
                f"property: add @property above {kind}.name."
            )
        if legacy is not None and isinstance(importer, legacy):
            raise UsageError(
                f"CONFIG entry {kind} is a Beancount v2 importer (its name is a method); wrap it as "
                f"beangulp.Adapter({kind}(...)), or port it to the current Beangulp Importer interface "
                "(a name property and file paths)."
            )
        raise UsageError(
            f"CONFIG entry {kind} has a name method, as a Beancount v2 importer does; make name a property "
            "and give it the current Beangulp methods identify/account/extract taking file paths, or subclass "
            f"beangulp.importer.ImporterProtocol and wrap it as beangulp.Adapter({kind}(...))."
        )
    if not isinstance(name, str):
        raise UsageError(f"CONFIG entry {kind} has a name that is {_type_name(name)}; its name must be a str.")
    return name


def _has_explicit_units(posting: Any) -> bool:
    units = posting.units
    return units is not None and isinstance(getattr(units, "number", None), Decimal)


def _source_legs(entry: Any, account: str) -> list[Any]:
    """The postings of an entry that belong to the importer's source account.

    Beangulp defines `account()` as where the document is filed, so a brokerage
    importer returns one root (`Assets:Broker`) and posts to `Assets:Broker:Cash`
    and `Assets:Broker:HOOL`. Matching the name exactly refused that whole
    batch (w5/223). A posting to the account itself still decides alone when
    there is one, so a row that also moves money to a sub-account keeps the
    source amounts, and the generated id, it always had.
    """
    exact = [p for p in entry.postings if p.account == account]
    return exact or [p for p in entry.postings if p.account.startswith(f"{account}:")]


def _statement_account(entries: Sequence[Any], account: str) -> str:
    """The one account every row of an importer's statement posts to, or its `account()` when no single one is.

    `account()` may name only the parent the document is filed under, while a
    column mapping remembered for the same statement names the account itself
    (w1/745). A brokerage's rows share its cash account, whatever they bought.
    """
    shared: set[str] | None = None
    for entry in entries:
        if legs := {posting.account for posting in _source_legs(entry, account)}:
            shared = legs if shared is None else shared & legs
    return next(iter(shared)) if shared is not None and len(shared) == 1 else account


def _opens_a_lot(posting: Any) -> bool:
    """Whether nothing held in the posting's account and commodity is in the other direction.

    A labelled or negative cost with an open part may select a lot booking
    reduces; with no such lot to reduce it can only open one, and its cash
    determines the cost (w5/1089).
    """
    count = getattr(posting.units, "number", None)
    held = _HELD_SIGNS.get(None)
    if held is None or not isinstance(count, Decimal) or not count:
        return False
    return (-1 if count > 0 else 1) not in held.get((posting.account, posting.units.currency), ())


def _note_held_signs(existing: Sequence[Any], entries: Sequence[Any], transaction: type[Any]) -> None:
    """Record which directions the ledger's lots and this export's rows hold, per account and commodity."""
    from beancount.core.inventory import Inventory

    held = _HELD_SIGNS.get(None)
    if held is None:
        return
    books: dict[str, Inventory] = {}
    for entry in existing:
        if not isinstance(entry, transaction):
            continue
        for posting in entry.postings:
            if posting.units is not None and isinstance(posting.units.number, Decimal) and posting.cost is not None:
                books.setdefault(posting.account, Inventory()).add_position(posting)
    for account, inventory in books.items():
        for position in inventory:
            if position.cost is not None and position.units.number:
                held.setdefault((account, position.units.currency), set()).add(1 if position.units.number > 0 else -1)
    for entry in entries:
        if not isinstance(entry, transaction):
            continue
        for posting in entry.postings:
            number = getattr(posting.units, "number", None)
            if posting.cost is not None and isinstance(number, Decimal) and number:
                held.setdefault((posting.account, posting.units.currency), set()).add(1 if number > 0 else -1)


def _source_postings(entry: Any, account: str) -> list[Any]:
    # A cost whose per-unit or total part booking infers is compared at the
    # lot it books, not with the open part taken as zero (w5/950); so is a
    # `{USD}` or `{10}` acquisition, whose number or currency booking infers
    # (w5/994), and an `@ USD` or `@@ USD` price (w5/995). An id written
    # before that is spelled with all of them open.
    completed = entry.postings if _OPEN_INFERENCE.get() else with_inferred_parts(entry.postings, opening=_opens_a_lot)
    if completed is not entry.postings:
        entry = entry._replace(postings=completed)
    return [p for p in _source_legs(entry, account) if _has_explicit_units(p)]


_Lot = tuple[Decimal | None, str | None, str | None, datetime.date | None]


def _lot_stated(
    posting: Any,
) -> tuple[Decimal | None, Decimal | None, Decimal | None, str | None, str | None, datetime.date | None] | None:
    """A source posting's cost as stated: per-unit, total, units, currency, label, acquisition date.

    None for a posting held at no cost. Each field is None unless stated in
    that type; Cost and CostSpec spell the per-unit field differently.
    """
    cost = posting.cost
    if cost is None:
        return None
    per = getattr(cost, "number_per", None) if hasattr(cost, "number_per") else getattr(cost, "number", None)
    total = getattr(cost, "number_total", None)
    units = posting.units.number
    return (
        per if isinstance(per, Decimal) else None,
        total if isinstance(total, Decimal) else None,
        units if isinstance(units, Decimal) else None,
        cost.currency if isinstance(cost.currency, str) else None,
        # An explicit empty label stays "": it is a lot of its own beside one
        # with no label, and folding both to None gave two purchases one id
        # (w5/981).
        _comparable_label(label) if isinstance(label := getattr(cost, "label", None), str) else None,
        cost.date if isinstance(getattr(cost, "date", None), datetime.date) else None,
    )


def _comparable_label(label: str) -> str:
    """A cost label as the loader reads it (NFC), unless an older id's raw spelling is being rebuilt (w5/999)."""
    return label if _RAW_LABELS.get() else unicodedata.normalize("NFC", label)


def _lot(posting: Any) -> _Lot | None:
    """The per-unit number, currency and label a source posting's cost states.

    None for a posting held at no cost. A field the cost leaves open is None:
    an importer's `{}` or `{USD}` states less than the ledger's copy of the
    same entry, whose booking filled the rest in. The lot date is left out,
    since booking always fills it in. A compound cost states per-unit and
    total, and the lot it names is their sum: `{100 # 5 USD}` on 5 units is
    101 per unit, as booking books it (w5/742).
    """
    stated = _lot_stated(posting)
    if stated is None:
        return None
    per, total, units, currency, label, acquired = stated
    if per is not None and total is not None and units:
        # Beancount combines the total with per * |units| before it divides, and
        # the order changes the last digits (-3 + 10/3 against (10 - 9)/3), so a
        # manual entry's own cost is the native one only if computed the same
        # way (w5/1003). Ids written before kept the other order.
        per = per + total / abs(units) if _FORMER_COMPOUND.get() else (total + per * abs(units)) / abs(units)
    elif per is None and total is not None and units:
        per = total / abs(units)
    return (per, currency, label, acquired)


def _lot_per_only(posting: Any) -> _Lot | None:
    """The pre-w5/742 lot: number_per alone, or the total split when per is missing.

    Compound rows imported before the fix carry ids hashed this way; the
    spelling stays a lookup-only key so re-imports still match (lot-gated,
    like the units-only spellings).
    """
    stated = _lot_stated(posting)
    if stated is None:
        return None
    per, total, units, currency, label, acquired = stated
    if per is None and total is not None and units:
        per = total / abs(units)
    return (per, currency, label, acquired)


def _price_text(posting: Any) -> str:
    price = posting.price
    if price is not None and isinstance(price.number, Decimal) and isinstance(price.currency, str):
        return f" @ {_exact_amount(price.number, price.currency)}"
    return ""


def _lot_text(posting: Any, *, per_only: bool = False, historic: bool = False) -> str:
    """A source posting's cost or price, as it bears on which source row this is.

    Two same-day buys of `10 AAPL` at 100 and 120 USD are two rows; hashing
    units alone gave them one id, and the second was skipped as an exact
    duplicate with exit 0 (w5/349). Whatever a cost states belongs here: a
    number, a currency, an acquisition date and a label each pick a lot, so
    sales selecting `{"X"}` and `{"Y"}`, or `{100}` and `{120}`, are two rows
    (w5/897, w5/899). A cost that states nothing (`{}`) adds nothing, and
    stays open against the lot booking chose.

    `historic` is the spelling before the date and partial constraints
    counted: a cost only when it stated both number and currency, never a
    date. Ids written then are still looked up by it.
    """
    lot = _lot_per_only(posting) if per_only else _lot(posting)
    cost = ""
    if lot is not None:
        number, currency, label, acquired = lot
        if historic:
            if number is not None and currency is not None:
                tag = f', "{label}"' if label else ""
                cost = f" {{{_exact_amount(number, currency)}{tag}}}"
        else:
            parts = []
            if number is not None and currency is not None:
                parts.append(_exact_amount(number, currency))
            elif number is not None:
                parts.append(_exact_amount(number, "").strip())
            elif currency is not None:
                parts.append(currency)
            if acquired is not None:
                parts.append(acquired.isoformat())
            if label is not None and (label or not _EMPTY_LABEL_HIDDEN.get()):
                parts.append(f'"{label}"')
            if parts:
                cost = f" {{{', '.join(parts)}}}"
    return cost + _price_text(posting)


#: A source posting: its units and price as text, its stated lot, and the child account it posts to
#: when an importer files its rows under a parent (empty for the account itself) (w5/912).
_Leg = tuple[str, _Lot | None, str]


def _legs(entry: Any, account: str) -> tuple[_Leg, ...]:
    """Each source posting's units and price as text, beside its stated lot."""
    return tuple(
        (
            _exact_amount(p.units.number, p.units.currency) + _price_text(p),
            _lot(p),
            "" if p.account == account else p.account,
        )
        for p in _source_postings(entry, account)
    )


def _lots_agree(ours: _Lot | None, theirs: _Lot | None) -> bool:
    if ours is None or theirs is None:
        return ours is theirs
    # An explicit empty label is a statement, not an open field: it is not the
    # lot that has no label (w5/981). The other way round stays open.
    if ours[2] == "" and theirs[2] is None:
        return False
    return all(a is None or b is None or a == b for a, b in zip(ours, theirs, strict=True))


def _states_no_value(legs: Sequence[_Leg]) -> bool:
    """Whether a row states neither a price nor anything of a lot, as a bank's row does."""
    return all(" @" not in text and (lot is None or all(field is None for field in lot)) for text, lot, _ in legs)


def _legs_agree(ours: Sequence[_Leg], theirs: Sequence[_Leg], *, booked: bool = False) -> bool:
    """Whether two rows move the same source amounts out of the same lots.

    A cost field either side leaves open agrees with any value. An importer
    that sells `-4 HOOL {}` describes the entry the ledger holds as
    `-4 HOOL {150 USD}` once booked, and comparing the two as text made a
    hand-entered twin new and bea's own write a conflict (w5/467). Lots both
    sides state at 100 and 120 USD still differ (w5/349).

    How either row groups its units into postings is no part of that: two
    `{}` fills over three lots (w5/896), a `-104 USD` withdrawal against
    `-100` and `-4`, or a written `-4 HOOL` against a `{}` fill of one and a
    dated fill of three (w5/998). So each of our legs draws its units from the
    legs of theirs it is compatible with, as a flow: the rows agree when every
    leg of ours is met in full and every leg of theirs is used up. Matching
    whole legs to subsets made thirteen lots bought one day, listed by cost,
    match neither of the two fills that sold them (w5/998). A leg moving the
    other way, at another price, for another owner, or from a lot the other
    states differently never supplies it (w5/979). Zero amounts carry no units
    to share, so they pair off one for one.

    With `booked`, theirs is an entry the ledger holds. Its price or cost is
    then no difference to a row of ours that states neither: a bank says only
    what it moved, and the `-1000.00 USD @@ 920.00 EUR` someone typed was
    booked a second time from its statement (w1/741). A row that states
    either is compared as written.
    """
    from decimal import MAX_PREC, localcontext

    units_only = booked and _states_no_value(ours)

    def links(mine: Sequence[_Leg], other: Sequence[_Leg]) -> list[list[int]]:
        return [[j for j, leg in enumerate(other) if _supplies(leg, wanted, units_only)] for wanted in mine]

    zero = [leg for leg in ours if _units_of(leg[0])[0] == 0]
    zero_theirs = [leg for leg in theirs if _units_of(leg[0])[0] == 0]
    ours = [leg for leg in ours if _units_of(leg[0])[0] != 0]
    theirs = [leg for leg in theirs if _units_of(leg[0])[0] != 0]
    with localcontext() as exact:
        exact.prec = MAX_PREC
        return _transported(
            [abs(_units_of(text)[0]) for text, _, _ in ours],
            [abs(_units_of(text)[0]) for text, _, _ in theirs],
            links(ours, theirs),
        ) and _transported([Decimal(1)] * len(zero), [Decimal(1)] * len(zero_theirs), links(zero, zero_theirs))


def _supplies(leg: _Leg, wanted: _Leg, units_only: bool) -> bool:
    """Whether a booked leg can supply units to an incoming one.

    Same owner, commodity, price and direction, and a lot that agrees. With
    `units_only` the booked price does not count, nor its lot unless the
    incoming leg asks for one, as an open `{}` does.
    """
    (number, currency, price), (count, unit, quoted) = _units_of(leg[0]), _units_of(wanted[0])
    return (
        leg[2] == wanted[2]
        and currency == unit
        and (units_only or price == quoted)
        and (number > 0) == (count > 0)
        and ((units_only and wanted[1] is None) or _lots_agree(wanted[1], leg[1]))
    )


class _Each(NamedTuple):
    """A cost or price for one unit: None where it is left open, and how far its printed digits may put it off."""

    number: Decimal | None
    currency: str | None
    off: Decimal = Decimal(0)


@dataclass(frozen=True)
class _Moved:
    """Units that a row or an entry moves in one direction, with what one of them costs and is priced at."""

    units: Decimal
    #: The direction, the commodity and the child account: legs that differ in these are never one.
    kind: tuple[bool, str, str]
    #: The lots they are of; empty for units held at no cost.
    lots: tuple[_Lot, ...]
    cost: _Each | None
    price: _Each | None


def _moved(posting: Any, account: str) -> _Moved:
    units, price = posting.units, posting.price
    stated, lot = _lot_stated(posting), _lot(posting)

    def each(number: Decimal | None, currency: str | None, *, printed: bool = True) -> _Each:
        return _Each(number, currency, half_digit(number, currency or "") if printed and number else Decimal(0))

    return _Moved(
        abs(units.number),
        (units.number > 0, units.currency, "" if posting.account == account else posting.account),
        () if lot is None else (lot,),
        # A cost that is given for all units together is rounded to the cent alone.
        None if stated is None or lot is None else each(lot[0], lot[1], printed=stated[1] is None),
        each(price.number, price.currency)
        if price is not None and isinstance(price.number, Decimal) and isinstance(price.currency, str)
        else None,
    )


def _as_one(legs: Sequence[_Moved]) -> _Moved:
    """Legs of one kind and price together, at what their units cost on average: a sale over several lots."""
    if len(legs) == 1:
        return legs[0]
    units = sum((leg.units for leg in legs), Decimal(0))
    costs = [(leg.units, leg.cost) for leg in legs if leg.cost is not None]
    average = None
    if costs:
        numbers = [count * cost.number for count, cost in costs if cost.number is not None]
        number = sum(numbers, Decimal(0)) / units if len(numbers) == len(legs) else None
        average = _Each(number, costs[0][1].currency, max(cost.off for _, cost in costs))
    return replace(legs[0], units=units, lots=tuple(lot for leg in legs for lot in leg.lots), cost=average)


def _row_moves(row: Any, account: str) -> list[_Moved]:
    """What an importer's row moves at a cost or price; nothing where it states neither, or has a leg of no units."""
    legs = [_moved(posting, account) for posting in _source_postings(row, account)]
    return [] if _states_no_value(_legs(row, account)) or any(not leg.units for leg in legs) else legs


class _Readings(NamedTuple):
    """What the source postings of a ledger entry move, each time as a list of legs."""

    booked: list[_Moved]
    #: The lots that one line takes together, since an importer gives one cost for them.
    by_line: list[_Moved]
    #: The same at the cost that the line states, which can be another one: 0.6.0 put a fee into the lot.
    stated: list[_Moved]
    #: With nothing of the lot but what the line states.
    typed: list[_Moved]


def _entry_readings(entry: Any, account: str) -> _Readings:
    from bea_engine.ledger.reader import _written_posting

    postings = _source_postings(entry, account)
    booked = []
    lines: dict[Any, list[int]] = {}
    for at, posting in enumerate(postings):
        leg = _moved(posting, account)
        # Booking computed this cost, so its digits are not those that somebody typed.
        booked.append(leg if leg.cost is None else replace(leg, cost=leg.cost._replace(off=Decimal(0))))
        line = (posting.meta or {}).get("lineno")
        lines.setdefault((leg.kind, leg.price, line, at if line is None else 0), []).append(at)
    by_line, stated, typed = [], [], []
    for places in lines.values():
        one = _as_one([booked[at] for at in places])
        by_line.append(one)
        first = postings[places[0]]
        written = _written_posting(first) if first.cost is not None else None
        if written is not None and written.cost is not None:
            units = first.units._replace(number=one.units if one.kind[0] else -one.units)
            line = _moved(written._replace(units=units), account)
            typed.append(replace(line, price=one.price))
            stated.append(replace(one, cost=line.cost))
        else:
            typed.append(one)
            stated.append(one)
    return _Readings(booked, by_line, stated, typed)


def _but_for_rounding(ours: _Moved, theirs: _Moved, *, loosely: bool) -> bool:
    """Whether the units that two legs share come to the same cost and price, each rounded in its own way.

    What either side leaves open agrees with anything, as in `_lots_agree`.
    But a cost that the line of an entry leaves open says nothing of the lot
    that its sale took, so it agrees only `loosely`, as does a cost or price
    that is off by more than cents for the digits it is printed to.
    """
    units, lots = min(ours.units, theirs.units), max(len(ours.lots), len(theirs.lots), 1)

    def same(one: _Each | None, other: _Each | None) -> bool:
        if one is None or other is None:
            return one is other
        if one.currency and other.currency and one.currency != other.currency:
            return False
        if one.number is None or other.number is None:
            return loosely or one.number is None
        off = units * (one.off + other.off) if loosely else Decimal(0)
        currency = one.currency or other.currency or ""
        return same_to_the_cent(units * one.number, units * other.number, currency, lots, printed=off)

    return (
        ours.kind == theirs.kind
        and same(ours.cost, theirs.cost)
        and same(ours.price, theirs.price)
        and all(_lots_agree((None, *mine[1:]), (None, *lot[1:])) for mine in ours.lots for lot in theirs.lots)
    )


def _parted_by_rounding(ours: Sequence[_Moved], theirs: Sequence[_Moved], *, loosely: bool) -> bool:
    """Whether the legs of a row and of an entry are the same trade but for how costs and prices are rounded.

    Legs pair off as in `_legs_agree`. Where one leg stands for several, as a
    sale over two lots at one total does, what they come to together counts.
    """
    for kind in {leg.kind for leg in (*ours, *theirs)}:
        mine, other = ([leg for leg in legs if leg.kind == kind] for legs in (ours, theirs))
        demand, supply = [leg.units for leg in mine], [leg.units for leg in other]
        if sum(demand, Decimal(0)) != sum(supply, Decimal(0)):
            return False
        links = [
            [at for at, leg in enumerate(other) if _but_for_rounding(wanted, leg, loosely=loosely)] for wanted in mine
        ]
        if _transported(demand, supply, links):
            continue
        if not loosely and len(mine) > 1 and len(other) > 1:
            return False
        if any(len({leg.price for leg in legs}) > 1 for legs in (mine, other)):
            return False
        if not _but_for_rounding(_as_one(mine), _as_one(other), loosely=loosely):
            return False
    return True


class _Near(NamedTuple):
    """How a row is the trade of an entry but for rounding; the less, the nearer."""

    #: Whether more than a cent for each lot parts them, or the line of the entry leaves the cost open.
    loosely: bool
    by: Decimal


def _near(row: Any, entry: Any, account: str) -> _Near | None:
    """Whether a row is the trade of a ledger entry, with its cost or price typed, computed or rounded in another way.

    A broker gives 711.67 USD as the cost of 7 shares, and the lot they are
    of has 101.666… USD for each. An importer that gives the lot's day now, or
    the total in place of the price, or its numbers as Decimals, gave its rows
    another ID, and each was booked again (w1/811). So the two are the same
    where each leg comes to the same cost and price to the cent for each lot
    (`same_to_the_cent`), by the lots that the entry booked or by what its
    lines state.
    """
    moves = _row_moves(row, account)
    return _nearness(moves, _entry_readings(entry, account)) if moves else None


def _costs_as_booked(row: Any, entry: Any, account: str) -> bool:
    """Whether the cost of a row is what booking took for an entry, and not only what a line of the entry states."""
    moves, readings = _row_moves(row, account), _entry_readings(entry, account)
    return any(_parted_by_rounding(moves, legs, loosely=False) for legs in readings[:2])


def _nearness(
    ours: Sequence[_Moved], theirs: _Readings, *, loosely: Callable[[], bool] = lambda: False
) -> _Near | None:
    """How near the legs of a row are to those of an entry, in any of its readings, or None.

    Where `loosely` allows it, a looser match counts too: a cost or price that
    is rounded to the digits it is printed to, such as a rate of 0.9194, one
    that the entry's line leaves open, a lot of another day than the line
    asks for, and other lots that cost the same together.
    """
    from decimal import localcontext

    with localcontext() as wide:
        wide.prec = 100
        loose = not any(_parted_by_rounding(ours, legs, loosely=False) for legs in theirs[:3])
        if loose and not (loosely() and any(_parted_by_rounding(ours, legs, loosely=True) for legs in theirs)):
            return None
        # Without the last of the 28 digits that Beancount divides to.
        apart = (
            sum((abs(one - other) for _, one, other, _ in _worths(ours, legs)), Decimal(0)).quantize(Decimal("1e-12"))
            for legs in (theirs.booked, theirs.stated)
        )
        return _Near(loose, min(apart))


def _pays_the_same(row: Any, entry: Any, account: str, balance_roots: Collection[str]) -> bool:
    """Whether an entry moves each amount of money that a row moves on the balance sheet beside its source account.

    Two fills of a day can be 100 shares at 10.00 and at 10.004 USD. Only what
    was paid tells them from one fill whose price is printed in two ways.
    """
    source = {leg.account for leg in _source_legs(row, account)}

    def paid(of: Any) -> Counter[tuple[Decimal, str]]:
        return Counter(
            (leg.units.number, leg.units.currency)
            for leg in of.postings
            if _has_explicit_units(leg)
            and leg.cost is None
            and leg.account not in source
            and leg.account.split(":", 1)[0] in balance_roots
        )

    return not paid(row) - paid(entry)


def _worths(ours: Sequence[_Moved], theirs: Sequence[_Moved]) -> Iterator[tuple[str, Decimal, Decimal, str]]:
    """What the legs of each kind cost, and come to at their prices, for a row and an entry that both state it."""

    def total(legs: Sequence[_Moved], figures: Sequence[_Each | None]) -> tuple[Decimal, str] | None:
        """Nothing where a leg leaves it open, or where two are in different currencies."""
        stated = [each for each in figures if each is not None and each.number is not None]
        currencies = {each.currency for each in stated}
        if not stated or len(stated) != len(legs) or len(currencies) != 1:
            return None
        come_to = sum((leg.units * (each.number or 0) for leg, each in zip(legs, stated, strict=True)), Decimal(0))
        return come_to, currencies.pop() or ""

    for kind in dict.fromkeys(leg.kind for leg in ours):
        mine, other = ([leg for leg in legs if leg.kind == kind] for legs in (ours, theirs))
        for figure, one, two in (
            ("cost", total(mine, [leg.cost for leg in mine]), total(other, [leg.cost for leg in other])),
            ("price", total(mine, [leg.price for leg in mine]), total(other, [leg.price for leg in other])),
        ):
            if one is not None and two is not None and one[1] == two[1]:
                yield figure, one[0], two[0], one[1]


def _what_parts(row: Any, entry: Any, account: str) -> str | None:
    """`the cost is 711.67 USD in this row and 711.667 USD in the entry`; None where no cost or price differs.

    Only for a row and an entry that move the same units.
    """
    from decimal import localcontext

    ours, theirs = ([_moved(posting, account) for posting in _source_postings(of, account)] for of in (row, entry))
    if _blind_key(_legs(row, account)) != _blind_key(_legs(entry, account)):
        return None
    said = []
    with localcontext() as wide:
        wide.prec = 100
        for figure, one, other, currency in _worths(ours, theirs):
            last = cent(currency)
            # As many digits as it takes to tell the two apart. What is the same in ten more is not told.
            steps = (last.scaleb(-digits) for digits in range(10))
            shown = ([number.quantize(step) for number in (one, other)] for step in steps)
            if (apart := next((pair for pair in shown if pair[0] != pair[1]), None)) is not None:
                here, there = (_to_the_cent_at_least(number, currency) for number in apart)
                what = "the cost is" if figure == "cost" else "the price comes to"
                said.append(f"{what} {here} in this row and {there} in the entry")
    return ", and ".join(said) or None


def _to_the_cent_at_least(number: Decimal, currency: str) -> str:
    """`711.667 USD`, and `711.60 USD` for 711.6000."""
    return f"{number.quantize(min(cent(currency), Decimal(1).scaleb(_exponent(number.normalize())))):f} {currency}"


def _gives_no_decimal(entry: Any) -> bool:
    """Whether an importer gave a cost of a row as an `int`, a `float` or text."""
    return any(
        isinstance(getattr(posting.cost, name), _ReadNumber)
        for posting in entry.postings
        for name in getattr(posting.cost, "_fields", ())
    )


def _as_0_6_0_read_it(row: Any, entry: Any, account: str) -> bool:
    """Whether bea 0.6.0 and earlier knew a row for the entry that they had written of it, whatever its cost.

    They passed over a cost that is no Decimal, and wrote `{USD}`. Read now,
    such a number can differ from the lot that the sale took, and one row that
    they had imported held back the whole of a monthly export (w1/811).
    """
    from bea_engine.ledger.reader import _written_posting

    if not _gives_no_decimal(row):
        return False
    lines = [_written_posting(leg) for leg in _source_legs(entry, account) if leg.cost is not None]
    return all(
        line is not None
        and line.cost is not None
        and not isinstance(line.cost.number_per, Decimal)
        and not isinstance(line.cost.number_total, Decimal)
        for line in lines
    ) and _legs_agree(_legs(_with_given_costs(row), account), _legs(entry, account), booked=True)


def _transported(demand: list[Decimal], supply: list[Decimal], links: list[list[int]]) -> bool:
    """Whether every demand can be met in full from the supplies it links to, using each supply up exactly.

    A maximum flow from the demands to the supplies (Edmonds-Karp): the rows
    hold a handful of legs, and shortest augmenting paths end whatever the
    amounts are.
    """
    total = sum(demand, Decimal(0))
    if total != sum(supply, Decimal(0)):
        return False
    count = len(demand)
    source, sink = count + len(supply), count + len(supply) + 1
    residual: dict[int, dict[int, Decimal]] = {node: {} for node in range(sink + 1)}

    def connect(start: int, end: int, amount: Decimal) -> None:
        residual[start][end] = residual[start].get(end, Decimal(0)) + amount
        residual[end].setdefault(start, Decimal(0))

    for index, amount in enumerate(demand):
        connect(source, index, amount)
        for other in links[index]:
            connect(index, count + other, total)
    for index, amount in enumerate(supply):
        connect(count + index, sink, amount)
    moved = Decimal(0)
    while moved < total:
        came: dict[int, int] = {source: source}
        queue = deque([source])
        while queue and sink not in came:
            node = queue.popleft()
            for following, room in residual[node].items():
                if room > 0 and following not in came:
                    came[following] = node
                    queue.append(following)
        if sink not in came:
            return False
        path = []
        node = sink
        while node != source:
            path.append((came[node], node))
            node = came[node]
        step = min(residual[start][end] for start, end in path)
        for start, end in path:
            residual[start][end] -= step
            residual[end][start] += step
        moved += step
    return True


def _units_of(text: str) -> tuple[Decimal, str, str]:
    """A leg's units number, currency and price, from the text `_legs` writes."""
    units, _, price = text.partition(" @ ")
    number, currency = units.split(" ", 1)
    return Decimal(number), currency, price


def _fingerprint(entry: Any, account: str) -> tuple[Any, ...]:
    if any(not _has_explicit_units(p) for p in _source_legs(entry, account)):
        raise LedgerError(f"The importer must supply explicit source amounts for {account} before duplicate matching.")
    # The same rendering the generated id uses, so "is this the same amount"
    # has one answer in this module. `str(number.normalize())` would say
    # `1E+2` where the id says `100`; both sides of a comparison are built the
    # same way, so that was consistent rather than wrong — but two spellings of
    # one rule is how they drift apart. The legs compare with `_legs_agree`,
    # never `==`, so an open cost matches the lot booking chose.
    # Ledger text loads NFC-normalized but an export's rows arrive in whatever
    # form the bank wrote, so an accented description would otherwise compare
    # unequal to the identical entry already in the ledger.
    return (
        entry.date,
        _match_text(entry.payee),
        _match_text(entry.narration),
        _legs(entry, account),
    )


def _written_quotes(snapshot: Any) -> dict[tuple[Any, str, str], list[Any]]:
    """The ledger's own price directives by day and pair, as `add price` counts them.

    Read from the files, so a plugin that filters or inverts a quote changes
    neither the duplicate nor the conflict decision (w5/992). A price a plugin
    such as `implicit_prices` generates, or one from the managed quote cache,
    is no quote the ledger records.
    """
    from beancount.core.data import Price

    from bea_engine.ledger.reader import authored_entries

    quotes: dict[tuple[Any, str, str], list[Any]] = {}
    for entry in authored_entries(snapshot, Price):
        quotes.setdefault((entry.date, entry.currency, entry.amount.currency), []).append(entry)
    return quotes


def _balance_conflict(recorded: Sequence[Any], date: datetime.date, account: str, currency: str) -> Any | None:
    """A recorded assertion for the same day, account and currency (the caller has ruled out an identical one)."""
    return next(
        (
            other
            for other in recorded
            if other.date == date and other.account == account and other.amount.currency == currency
        ),
        None,
    )


def _quote_origin(quote: Any, batch_rows: dict[int, int]) -> str:
    row = batch_rows.get(id(quote))
    if row is not None:
        return f"row {row} of this import"
    return f"{quote.meta.get('filename')}:{quote.meta.get('lineno')}"


def _plain_amount(amount: Any) -> str:
    return f"{format(amount.number, 'f')} {amount.currency}"


def _balance_declaration(balance: Any) -> str:
    """A balance's amount with its tolerance, as `add balance` names it: the tolerance is what two
    otherwise equal assertions can differ by (w5/1091)."""
    tolerance = balance.tolerance
    if tolerance is None:
        return _plain_amount(balance.amount)
    return f"{format(balance.amount.number, 'f')} ~ {format(tolerance, 'f')} {balance.amount.currency}"


def _directive_text(entry: Any) -> str:
    """A non-transaction directive as it prints once it is in the ledger.

    This text is both what is appended and what "identical directive" compares,
    so it has to survive a reload unchanged. The loader reads ledger text as
    NFC, and a balance that currently fails loads with its computed difference
    attached, which the printer would append as a `; Diff:` comment (w5/224).
    """
    if getattr(entry, "diff_amount", None) is not None:
        entry = entry._replace(diff_amount=None)
    return unicodedata.normalize("NFC", format_entry(entry))


def _directive_key(entry: Any, base: Path | None = None) -> str:
    """What "identical directive" compares: the printed text with order made irrelevant.

    Metadata is a mapping, so reordering its keys does not change the directive,
    and an opening's allowed currencies are a set, so their order and repeats do
    not either; the text appended keeps the order it was given (w5/916). Values,
    types, booking, balance precision and tolerance all still count.

    A document's relative filename becomes absolute, against the file that holds
    the directive, when the ledger loads, so a loaded document is compared with
    the importer's spelling resolved against the destination file (`base`) the
    same lexical way (w5/917).
    """
    from beancount.core.amount import Amount
    from beancount.core.data import Balance, Document, Open

    def unsigned(value: Any) -> Any:
        # The parser drops a zero's sign, so `-0.00` written comes back `0.00`
        # and an unchanged balance, tolerance or note conflicted with, or was
        # appended beside, its own copy (w5/1023), an Amount's number too
        # (w5/1067). Its precision still counts.
        if isinstance(value, Amount) and isinstance(value.number, Decimal):
            return Amount(unsigned(value.number), value.currency)
        return value.copy_abs() if isinstance(value, Decimal) and value.is_zero() else value

    meta = getattr(entry, "meta", None)
    if meta:
        entry = entry._replace(meta={key: unsigned(meta[key]) for key in sorted(meta)})
    if isinstance(entry, Balance):
        amount = entry.amount
        if isinstance(amount, Amount):
            amount = Amount(unsigned(amount.number), amount.currency)
        entry = entry._replace(amount=amount, tolerance=unsigned(entry.tolerance))
    if isinstance(entry, Open) and entry.currencies:
        entry = entry._replace(currencies=sorted(set(entry.currencies)))
    if isinstance(entry, Document) and base is not None:
        joined = (
            entry.filename if os.path.isabs(entry.filename) else os.path.join(os.path.abspath(base), entry.filename)
        )
        entry = entry._replace(filename=os.path.normpath(joined))
    return _directive_text(entry)


def _match_text(value: str | None) -> str:
    """Text as duplicate matching compares it: case, spacing and Unicode form aside.

    So is one leading `'`, a spreadsheet's text guard: `bea import` booked
    NatWest's `'BRITISH GAS` with it until w1/577, and the same row read
    without it must meet that entry rather than be booked again.
    """
    text = unicodedata.normalize("NFC", " ".join((value or "").casefold().split()))
    return text[1:].lstrip() if text.startswith("'") else text


def _declared_identities(entry: Any, account: str, keys: list[str]) -> list[tuple[str, str, str]]:
    """The stable IDs a loaded entry carries that its own line also writes (w5/1014).

    A plugin that copies a row, or rewrites one in place, under another
    reference makes no ledger record of it: taking the reference on its word
    called a real, different B2 payment already imported while the file
    holds only B1. An entry whose line cannot be read keeps what it carries.
    """
    from bea_engine.ledger.reader import declared_entry

    carried = _identities(entry, account, keys)
    spelled = declared_entry(entry)
    if spelled is None or type(spelled) is not type(entry):
        return carried
    written = set(_identities(normalize_entry_strings(spelled), account, keys))
    return [identity for identity in carried if identity in written]


def _identities(entry: Any, account: str, keys: list[str]) -> list[tuple[str, str, str]]:
    """The stable identifiers an entry carries, as lookup keys.

    The loader reads ledger text as NFC while an incoming row keeps the form it
    was typed in, so a decomposed `référence` never found the composed one the
    ledger holds: an unchanged row fell through to fuzzy matching and a changed
    amount was written as new. Both sides are keyed in NFC (w5/919); the text
    that is written keeps the authored bytes.
    """

    def nfc(value: Any) -> str:
        # A number is keyed as the ledger reads it back: written fixed-point,
        # `Decimal('1E+3')` reloads as 1000 and `-0.00` as 0.00, so the
        # unchanged row searched for a key the ledger no longer held and a
        # changed amount under its own ID was written as new (w5/943).
        if isinstance(value, Decimal) and value.is_finite():
            return format(value.copy_abs() if value.is_zero() else value, "f")
        return unicodedata.normalize("NFC", str(value))

    meta = entry.meta or {}
    identities = []
    # The `import-id` a bank reference is written under (`bank:<ref>`) is that
    # reference, not a content hash, even when the reference itself reads
    # `sha256:0123…`: keyed by its spelling, it proved the row unchanged and a
    # corrected amount was skipped, or matched another namespace's reference
    # (w5/1020). So such an alias is keyed only as the native ID it names, and
    # one in a configured native namespace whose own key a cleanup removed is
    # keyed as that native ID too.
    native_kinds = {_IDENTITY_KINDS.get(key, key) for key in keys}
    alias = _native_import_id(meta, keys)
    for key in ["import-id", *keys]:
        value = meta.get(key)
        if value in (None, ""):
            continue
        if key == "import-id":
            text = nfc(value)
            hashlike = _GENERATED_ID.fullmatch(text) is not None
            if not (hashlike and alias is not None and text == nfc(alias)):
                identities.append((account, "import-id", text))
            if hashlike and text.partition(":")[0] in native_kinds and (account, "bank", text) not in identities:
                identities.append((account, "bank", text))
        elif (account, "bank", text := f"{_IDENTITY_KINDS.get(key, key)}:{nfc(value)}") not in identities:
            identities.append((account, "bank", text))
    if meta.get("import-id-2") not in (None, ""):
        identities.append((account, "import-id", nfc(meta["import-id-2"])))
    if meta.get("bea_import_id"):
        identities.append((account, "file", nfc(meta["bea_import_id"])))
    # beancount-migrate writes the same digest under its source's prefix
    # (`monarch:sha256:…`), so a later bank import of that row must find it.
    for value in (meta.get(key) for key in IMPORT_ID_KEYS):
        if (match := _GENERATED_ID.fullmatch(str(value or ""))) is not None and not (
            alias is not None and value == meta.get("import-id") and nfc(value) == nfc(alias)
        ):
            identities.append((account, "digest", match.group(1)))
    return identities


# The generated ids skills/.../beancount-import/references/dedup.md defines:
# `bea import` writes `csv:`, beancount-migrate `mint:`/`monarch:`/`qbo:`, and
# `<source>:` for any other source (`ynab:`, `actual:`). Listing four missed
# the generic path, and every overlap row after such a migration was written
# again (w5/601). A source name may hold `_` as well as `-` (`lunch_money:`),
# and leaving it out wrote such a migration's overlap rows again (w5/823).
_GENERATED_ID = re.compile(r"[a-z][a-z0-9_-]*:sha256:([0-9a-f]{16})")


def _is_generated_identity(key: tuple[str, str, str]) -> bool:
    return key[1] == "digest" or (key[1] == "import-id" and _GENERATED_ID.fullmatch(key[2]) is not None)


def _clock(entry: Any) -> datetime.time | str | None:
    """The time of day an entry's `time` metadata states, or None when it states none (w1/416)."""
    value = (entry.meta or {}).get("time")
    text = str(value).strip() if value is not None else ""
    if not text:
        return None
    try:
        return datetime.time.fromisoformat(text)
    except ValueError:
        return text


def _same_clock(ours: datetime.time | str | None, theirs: datetime.time | str | None) -> bool:
    """Whether two stated times of day are one: `09:15` is `09:15:00`, and an offset counts only when both state one."""
    if isinstance(ours, datetime.time) and isinstance(theirs, datetime.time):
        offsets = (ours.utcoffset(), theirs.utcoffset())
        return ours.replace(tzinfo=None) == theirs.replace(tzinfo=None) and (
            None in offsets or offsets[0] == offsets[1]
        )
    return ours is not None and ours == theirs


def _timed_duplicate(
    entry: Any,
    match: Any,
    key: tuple[str, str, str],
    dated: dict[tuple[str, str, str], list[Any]],
    account: str,
    row: _HashedRow | None,
    owners: dict[_Spot, int],
    index: int,
) -> tuple[Any, str, bool]:
    """The entry a timed row repeats under a generated id, its stored id, and whether it is that row (w1/416).

    The id binds date, amount, description and account, and only an
    occurrence suffix within one file tells identical rows apart, so a later
    export's 15:30 coffee has the id of an earlier export's 09:15 one. The
    row repeats an entry at its own time: under its id, or under another
    occurrence of its digest input, where a file listing both coffees put
    the second one. An entry under its id that states no time was written
    from a date-only export, or before times were kept, and still matches.
    When every candidate states another time, the row is a possible
    duplicate of `match`, which is returned with False.
    """
    clock = _clock(entry)
    own = key[2].rsplit(":", 1)[-1]
    digests = {own}
    under_id = [*dated.get(key, []), *dated.get((account, "digest", own), [])]
    # The hit itself already passed the caller's ownership check.
    mine = {id(match): match} | {id(found): found for found in under_id if owners.get(_spot(found), index) == index}
    others: list[Any] = []
    # Occurrences are numbered without gaps within a file, so the first one
    # nothing holds ends the search.
    occurrence = 1
    while row is not None:
        digest = _digest(row.base, occurrence)
        found_here = dated.get((account, "digest", digest), [])
        if not found_here:
            break
        digests.add(digest)
        others.extend(found for found in found_here if owners.get(_spot(found), index) == index)
        occurrence += 1

    def stored(found: Any) -> str:
        return next(
            (
                str(value)
                for value in (found.meta.get(name) for name in IMPORT_ID_KEYS)
                if (spelled := _GENERATED_ID.fullmatch(str(value or ""))) is not None and spelled.group(1) in digests
            ),
            str(found.meta.get("import-id")),
        )

    candidates = [*mine.values(), *others]
    same = next((found for found in candidates if _same_clock(clock, _clock(found))), None)
    if same is None:
        same = next((found for found in mine.values() if _clock(found) is None), None)
    return (same, stored(same), True) if same is not None else (match, stored(match), False)


def _sentence(said: str | None) -> str:
    """A clause as a sentence that follows another one; nothing for None."""
    return f" {said[0].upper()}{said[1:]}." if said else ""


def _twin_reason(
    entry: Any,
    twin: Any,
    earlier: int | None,
    *,
    keys: list[str],
    purchase_day: Literal["row", "entry"] | None = None,
    parts: str | None = None,
) -> str:
    """Why a row may repeat `twin`, naming only the bank IDs that exist.

    Two same-day charges with no ID column read "different bank IDs do not
    rule out a duplicate", about IDs neither row had (w5/615). Both rows are
    judged alike: an importer's own generated `csv:sha256:` id is no bank ID
    on either side (w5/832). `purchase_day` says the two met on an OFX
    purchase date rather than the dates they are booked on: the row's own
    (w1/545) or the ledger entry's (w1/548), so both dates are named.
    `parts` says in which cost or price the two differ (`_what_parts`).
    """
    ours, theirs = _carries_bank_id(entry.meta or {}, keys), _carries_bank_id(twin.meta or {}, keys)
    if shared := _issued_ids(entry, keys).keys() & _issued_ids(twin, keys).keys():
        # Such as a transfer whose issuer's reference another row took (w1/727).
        ids = f"both carry the bank ID {min(shared)}"
    elif ours and theirs and earlier is not None:
        # IDs that no other transaction shares tell two rows of one import apart (w1/758).
        ids = "their bank IDs differ, but another transaction of this import has one of them too"
    elif ours and theirs:
        ids = "their bank IDs differ, which does not rule out a duplicate"
    elif ours or theirs:
        ids = "only one of them carries a bank ID"
    else:
        ids = "neither row has a bank ID" if earlier is not None else "neither has a bank ID"
    if purchase_day == "row":
        where = f" the entry dated {twin.date}, this row's purchase date (DTUSER; it posted {entry.date})"
    elif purchase_day == "entry":
        where = f" the entry dated {twin.date}, whose purchase date (DTUSER) is this row's {entry.date}"
    else:
        where = f" row {earlier} of this import" if earlier is not None else ""
    # The fields that met on both sides: a row with a payee meets a
    # payee-less entry on their narrations, and a narration-only row meets
    # an entry on its payee, so the row alone cannot name them (w5/824).
    payee, narration = _match_text(entry.payee), _match_text(entry.narration)
    amount, but = ("units", f", but {parts}") if parts else ("source amount", "")
    if payee and payee == _match_text(twin.payee):
        return f"Date, payee and {amount} match{where}{but}; {ids}."
    if narration == _match_text(twin.narration):
        return f"Date, narration and {amount} match{where}{but}; {ids}."
    other = where.lstrip() or "the ledger entry"
    if not _match_text(twin.payee) and not _match_text(twin.narration):
        return f"Date and {amount} match {other}, which has no payee or narration{but}; {ids}."
    field, its = ("payee", "narration") if payee and payee == _match_text(twin.narration) else ("narration", "payee")
    return f"Date and {amount} match {other}, and this row's {field} is its {its}{but}; {ids}."


def _carries_bank_id(meta: dict[str, Any], keys: list[str]) -> bool:
    """Whether a row's metadata holds an ID a bank issued, not one generated from its content."""
    stored = meta.get("import-id")
    return _native_import_id(meta, keys) is not None or (
        _supplied(stored) and _GENERATED_ID.fullmatch(str(stored)) is None
    )


def _issued_ids(entry: Any, keys: list[str]) -> dict[str, str]:
    """The IDs from a bank or an importer that an entry carries, as issued and as spelled.

    `T1` for a `bank_id` and for `bank:T1`, both spelled `bank:T1`.
    """
    kinds = {*_IDENTITY_KINDS.values(), *(_IDENTITY_KINDS.get(key, key) for key in keys)}
    issued = {}
    for identity in _identities(entry, "", keys):
        if _is_native_identity(identity):
            kind, _, value = identity[2].partition(":")
            issued[value if kind in kinds and value else identity[2]] = identity[2]
    return issued


def _is_native_identity(key: tuple[str, str, str]) -> bool:
    """A bank's or importer's own id, unique only within the account that issued it."""
    return key[1] in {"bank", "import-id"} and not _is_generated_identity(key)


#: How far apart the two sides of one transfer may post and still read as one.
_TRANSFER_DAYS = 7

#: How far a ledger entry's date may sit from its row's under one bank id and
#: still be that row with its date corrected, rather than the id reused (w5/599).
_REUSED_REFERENCE_DAYS = 7


def _nearest(entries: list[Any], entry: Any, account: str, fingerprint: tuple[Any, ...], batch: Collection[int]) -> Any:
    """Of the entries under one bank id, the one with this row's source amounts dated nearest it.

    `batch` holds the `id()` of those that are earlier rows of this import. On
    one date an entry that agrees as written comes before one that does but
    for rounding (w1/811).
    """
    written = {
        id(found)
        for found in entries
        if _legs_agree(fingerprint[3], _fingerprint(found, account)[3], booked=id(found) not in batch)
    }
    agreeing = [
        found
        for found in entries
        if id(found) in written or (id(found) not in batch and _near(entry, found, account) is not None)
    ]
    return min(agreeing or entries, key=lambda found: (abs((entry.date - found.date).days), id(found) not in written))


def _issued_elsewhere(entry: Any, account: str, balance_roots: tuple[str, ...]) -> bool:
    """Whether another account issued the native ids of an entry that posts to `account`.

    bea writes the source posting first, so an entry whose first posting is
    another balance-sheet account is that account's import, a transfer, and
    its bank id is scoped there: checking's `1001` deduped savings' own
    `1001`, a different deposit, as an exact duplicate (w5/598). An income or
    expense leg first is no such evidence: some importers list it first. Nor
    is a first posting anywhere under `account`: a brokerage importer filed
    under `Assets:Broker` lists its `Assets:Broker:HOOL` leg first, and its own
    re-import was held as the other side of a transfer (w5/818).
    """
    first = entry.postings[0] if entry.postings else None
    if first is None or first.account == account or first.account.startswith(f"{account}:"):
        return False
    return first.account.split(":", 1)[0] in balance_roots


#: The file and line of an entry.
type _Spot = tuple[Any, Any]


def _spot(entry: Any) -> _Spot:
    """Where the ledger writes an entry: one transaction, however it was read.

    Its ID may find it as a plugin left it and its content as its lines write
    it (w1/726), so claims on an entry are kept by this, never by object.
    """
    meta = entry.meta or {}
    return meta.get("filename"), meta.get("lineno")


#: A row's id, the entry already under it, and whether that entry is the same source row.
type _Hit = tuple[tuple[str, str, str], Any, bool]


@dataclass(frozen=True)
class _Lookup:
    """A row's identifier source, its ids, and what already holds them."""

    id_source: str
    ids: list[tuple[str, str, str]]
    hits: list[_Hit]


@dataclass(frozen=True)
class _OpenRow:
    """A row no ledger entry's id settles, and where the entries it may repeat are written."""

    entry: Any
    fingerprint: tuple[Any, ...]
    ids: list[tuple[str, str, str]]
    resembles: frozenset[_Spot]


#: Such a row as its ids leave it: the entry, its fingerprint, its ids, and what it may be at another time of day.
type _OpenById = tuple[Any, tuple[Any, ...], list[tuple[str, str, str]], list[Any]]


def _transfer_side(
    ids: list[tuple[str, str, str]],
    transfer_ids: dict[tuple[str, str, str], list[Any]],
    entry: Any,
    account: str,
    fingerprint: tuple[Any, ...],
    owns: Callable[[Any], bool] | None = None,
) -> tuple[tuple[str, str, str], Any] | None:
    """A transfer whose other side may be this row: its issuer's id, the same amount here, days apart at most.

    Some banks give both legs of a transfer one reference, so the id is kept
    as evidence, but only for review: the same id on another date or amount
    is another transaction.

    Every transfer under an id is kept, nearest first: a reference reused by
    one issuer, or two issuers' transfers, used to leave only the last one
    written, and a receiving row dated near an earlier transfer found nothing
    (w5/975). `owns` is the batch's reservation: a transfer is offered only to the row the
    whole statement pairs it with, so a gift sharing its reference is not it (w5/976).
    """
    for key in ids:
        for found in sorted(transfer_ids.get(key, []), key=lambda other: abs((other.date - entry.date).days)):
            if (
                (owns is None or owns(found))
                and abs((found.date - entry.date).days) <= _TRANSFER_DAYS
                and _is_other_side(entry, fingerprint[3], found, _fingerprint(found, account)[3], account)
            ):
                return key, found
    return None


#: How far apart two banks may date one transfer's sides when only the amount pairs them.
_COUNTERPART_DAYS = 3


def _blind_key(legs: Sequence[_Leg]) -> tuple[str, ...]:
    """The source amounts summed by currency alone, the price and lot a leg states left out (w5/931).

    One sale booked across lots is one amount (w5/603).
    """
    totals: dict[str, Decimal] = {}
    for text, _, _ in legs:
        number, currency, _price = _units_of(text)
        totals[currency] = totals.get(currency, Decimal(0)) + number
    return tuple(sorted(_exact_amount(number, currency) for currency, number in totals.items()))


def _transfer_legs_agree(ours: Sequence[_Leg], theirs: Sequence[_Leg]) -> bool:
    """Whether a statement row is the other side of a booked transfer's cash movement.

    A bank states the units it moved, not the exchange price or lot the other
    side's booking attached to them, so a row that states neither agrees with
    any price or cost on the booked posting: the booked `100 EUR @ 1.10 USD`
    is the 100 EUR the receiving statement lists, and booking it again doubled
    the cash. A row that does state a price or lot is compared as written
    (w5/931). `_legs_agree` with `booked` is the same rule for an entry that is
    this row, where the account a leg posts to counts too.
    """
    if _blind_key(ours) != _blind_key(theirs):
        return False
    return _states_no_value(ours) or _legs_agree(ours, theirs)


def _is_other_side(row: Any, ours: Sequence[_Leg], found: Any, theirs: Sequence[_Leg], account: str) -> bool:
    """Whether a booked transfer moves what a row does, or shares whose cost the row rounds in another way (w1/811)."""
    if _blind_key(ours) != _blind_key(theirs):
        return False
    return _transfer_legs_agree(ours, theirs) or _near(row, found, account) is not None


def _transfer_counterpart(
    counterparts: dict[tuple[str, ...], list[Any]],
    entry: Any,
    account: str,
    fingerprint: tuple[Any, ...],
    paired: Callable[[Any], int | None],
    index: int,
) -> Any:
    """A transfer another account's import wrote that posts this row's amount here, days apart at most.

    "TRANSFER TO SAVINGS" and "TRANSFER FROM CHECKING" share no word, so the
    second side of every transfer imported from both banks was booked again
    with exit 0 (w5/600). For review only: the same amount near the same day
    can be a separate payment. A transfer has one other side, so it is offered
    only to row `index` when `paired` names that row: one transfer taken for
    every same-amount row near it cost a deposit beside it under `--duplicates
    skip` (w5/821). The nearest transfer comes first.
    """
    near = [
        found
        for found in reversed(counterparts.get(_blind_key(fingerprint[3]), []))
        if abs((found.date - entry.date).days) <= _COUNTERPART_DAYS
        and _is_other_side(entry, fingerprint[3], found, _fingerprint(found, account)[3], account)
    ]
    near.sort(key=lambda found: abs((found.date - entry.date).days))
    return next((found for found in near if paired(found) == index), None)


def _assign_counterparts(
    counterparts: dict[tuple[str, ...], list[Any]],
    transfer_ids: dict[tuple[str, str, str], list[Any]],
    rows: dict[int, _OpenRow],
    account: str,
    settled: Collection[_Spot],
) -> dict[_Spot, int]:
    """Which row of this import is each transfer's other side, one to one: the transfer's `_spot` to row index.

    Only `rows` no ledger entry settles take part, and no transfer written at
    a `settled` place: a row's own id already found it (w1/654).

    A transfer sharing its issuer's reference with a row is that row's other
    side whatever else sits nearer, so those pairs are fixed first. The rest
    pair by date, nearest first, and the earlier row and transfer when two
    are as near; a transfer and a row are each used once. Picking each
    transfer's nearest row alone sent two transfers to one row and left the
    other row booked as a third transfer, and a same-day deposit took the
    transfer its shared reference already named (w5/882).

    In both passes a row that posts to the transfer's own source account comes
    before one that does not: a transfer from savings was offered to a nearer
    row booked to a brokerage, which was dropped, and the savings row was
    booked a second time (w1/656). It is an order, not a filter, so a row no
    rule matched is still offered the transfer when nothing fits better.

    In the second pass, before both, a row that repeats the transfer's own
    date and text comes first, since it is reported as that transfer whatever
    is paired here, and a row that may be some other ledger entry, such as a
    deposit entered by hand, comes last: that entry accounts for it, as it
    does for one row only (w1/654).
    """
    transfers = {
        id(found): found for found_list in counterparts.values() for found in found_list if _spot(found) not in settled
    }
    transfer_spots = {_spot(found) for found in transfers.values()}

    accounted: dict[_Spot, int] = {}
    for index, row in rows.items():
        other = next((spot for spot in sorted(row.resembles - transfer_spots, key=str) if spot not in accounted), None)
        if other is not None:
            accounted[other] = index
    explained = set(accounted.values())

    def rank(index: int, found: Any) -> int:
        if index in explained:
            return 2
        return 0 if _spot(found) in rows[index].resembles else 1

    def posts_elsewhere(row: _OpenRow, found: Any) -> bool:
        """Whether none of the row's postings is to the transfer's source account; such rows sort last."""
        source = found.postings[0].account
        return all(posting.account != source for posting in row.entry.postings)

    assigned: dict[_Spot, int] = {}
    taken: set[int] = set()
    # Rows sharing a transfer's reference compete for it: the row that posts
    # to the transfer's own source account is its other side, then the nearer
    # date, then the earlier row. Handing it to whichever row came first gave
    # a gift that reused the reference the transfer, and skipped the gift
    # (w5/976).
    shared: list[tuple[bool, int, int, int, Any]] = []
    for index, row in rows.items():
        for key in row.ids:
            for found in transfer_ids.get(key, []):
                days = abs((found.date - row.entry.date).days)
                if (
                    days <= _TRANSFER_DAYS
                    and _spot(found) not in settled
                    and _is_other_side(row.entry, row.fingerprint[3], found, _fingerprint(found, account)[3], account)
                ):
                    shared.append((posts_elsewhere(row, found), rank(index, found), days, index, found))
    for _elsewhere, _rank, _days, index, found in sorted(shared, key=lambda item: item[:4]):
        if index not in taken and _spot(found) not in assigned:
            assigned[_spot(found)] = index
            taken.add(index)
    candidates: list[tuple[int, bool, int, int, int, Any]] = []
    for order, found in enumerate(transfers.values()):
        if _spot(found) in assigned:
            continue
        legs = _fingerprint(found, account)
        for index, row in rows.items():
            days = abs((found.date - row.entry.date).days)
            if index in taken or days > _COUNTERPART_DAYS:
                continue
            if _is_other_side(row.entry, row.fingerprint[3], found, legs[3], account):
                candidates.append((rank(index, found), posts_elsewhere(row, found), days, index, order, found))
    for _rank, _elsewhere, _days, index, _order, found in sorted(candidates, key=lambda item: item[:5]):
        if index not in taken and _spot(found) not in assigned:
            assigned[_spot(found)] = index
            taken.add(index)
    return assigned


def _relative_days(written: Any, row: Any) -> str:
    days = (row - written).days
    if days == 0:
        return "the same day"
    return f"{abs(days)} day{'s' if abs(days) != 1 else ''} {'earlier' if days > 0 else 'later'}"


def _under_id(
    key: tuple[str, str, str],
    identities: dict[tuple[str, str, str], Any],
    dated: dict[tuple[str, str, str], list[Any]],
    entry: Any,
    account: str,
    same: Callable[[Any], bool],
    *,
    away: Callable[[Any], bool],
    source: Callable[..., list[Any]] | None = None,
    open_lots: bool = False,
) -> Any:
    """The entry a native ID names for this row: the nearest one under it that agrees (`same`), else the latest.

    A reused reference names several entries, and judging the row against the
    latest alone made January's re-import a conflict with February's
    different amount, which held back every other row of the file (w5/822).

    The loaded entries are the ledger after its plugins and the loader's
    arithmetic: a filtered transaction is gone, a stripped price or an
    allocated template differs, a wide negative amount is rounded. When none
    of them agrees, the transactions the files spell decide (w5/881), so a
    row already written is a duplicate, and a real change still conflicts.

    A generated ID names one entry, but not one put on another account since
    (`away`): that is no longer a row of this one.
    """
    found = identities.get(key)
    if found is not None and not _is_native_identity(key):
        if not away(found):
            return found
        return next((other for other in reversed(dated.get(key, [])) if not away(other)), None)

    def spelled(identity: tuple[str, str, str], **kwargs: bool) -> list[Any]:
        assert source is not None
        return source(identity, **kwargs)

    def stated(rows: list[Any]) -> list[Any]:
        # A row whose source amount even booking could not complete has
        # nothing to compare an explicit incoming amount with; it still owns
        # its ID (w5/974).
        return [other for other in rows if _completed(other, account)]

    agreeing = [other for other in dated.get(key, []) if same(other)]
    written: list[Any] = []
    if not agreeing and source is not None:
        written = spelled(key)
        agreeing = [other for other in written if same(other)]
    if agreeing and _is_native_identity(key) and source is not None:
        # A plugin's rewrite of the written row can agree with a different bank
        # amount, so the file's own row under the ID has the last word: when
        # it exists and nothing it spells agrees, the row is a change (w5/996).
        written = stated(spelled(key))
        if written and not any(same(other) for other in written):
            return min(written, key=lambda other: abs((entry.date - other.date).days))
    if agreeing:
        return min(agreeing, key=lambda other: abs((entry.date - other.date).days))
    # A plugin may have filtered the written row out of the loaded view. The
    # file still holds it under this ID, so a changed row is a conflict with
    # it, as it is with a row the view keeps (w5/973).
    if found is None and written:
        return min(written, key=lambda other: abs((entry.date - other.date).days))
    # A written sale with an open cost selector (`{USD}`) is not in the index
    # above, since its booked lot is only known to the loaded view. When that
    # view has nothing under the ID at all, nothing contradicts it, and it is
    # the row already imported (w5/974).
    if found is None and open_lots and source is not None:
        unselected = spelled(key, open_lots=True)
        agreeing = [other for other in unselected if same(other)]
        pool = agreeing or unselected
        if pool:
            return min(pool, key=lambda other: abs((entry.date - other.date).days))
    return found


def _completed(entry: Any, account: str) -> bool:
    """Whether every source posting of a row states its units, as booking leaves them."""
    return all(_has_explicit_units(leg) for leg in _source_legs(entry, account))


def _authored_directive_keys(snapshot: Any) -> set[str]:
    """What the ledger's files declare besides transactions and prices, as comparable keys.

    Read from the files, not the loaded view: a plugin that filters or
    rewrites a note, event or custom directive made an identical authored one
    append every run, and a change matching only the rewritten view read as
    already there (w5/1000).
    """
    from beancount.core.data import Price, Transaction
    from beancount.parser import parser

    from bea_engine.ledger.reader import member_text

    keys: set[str] = set()
    for path, content in sorted(snapshot.contents.items()):
        # An encrypted member is read decrypted, as the loader reads it (w1/503).
        text = member_text(path, content)
        if text is None:
            continue
        parsed, _, _ = parser.parse_string(unicodedata.normalize("NFC", text), report_filename=str(path))
        base = Path(path).parent
        keys.update(_directive_key(entry, base) for entry in parsed if not isinstance(entry, Transaction | Price))
    return keys


def _written_identities(
    snapshot: Any, account: str, keys: list[str], balance_roots: tuple[str, ...], options: Any
) -> tuple[dict[tuple[str, str, str], list[Any]], dict[tuple[str, str, str], list[Any]]]:
    """The ledger's own transactions by stable ID, read from the files without plugins or rounding.

    Two indexes: rows whose lots are stated, and rows with an open cost
    selector, which agree with any lot and so are only evidence where the
    loaded view holds nothing under the ID (w5/974).

    Every literal is read exactly (`parse_authored`): the default 28 digits
    rounded a wide negative amount on reload, so an unchanged re-import read
    as changed data.

    A row that leaves a source amount to booking is held as the files book
    it, before any plugin runs: summing the other postings missed the
    tolerance booking rounds to (w5/1005), the lot an open selector takes,
    and a missing amount booking splits by currency (w5/974).
    """
    from beancount.core.data import Transaction

    from bea_engine.ledger.reader import member_text, parse_authored

    index: dict[tuple[str, str, str], list[Any]] = {}
    open_index: dict[tuple[str, str, str], list[Any]] = {}
    authored: list[Any] = []
    incomplete: list[tuple[Any, list[tuple[str, str, str]], bool]] = []
    for path, content in sorted(snapshot.contents.items()):
        # A BOM before the first directive is no part of it, and left in, the
        # parser read that transaction as nothing, so an unchanged repeat
        # import was written again (w5/972). An encrypted member is read
        # decrypted, as the loader reads it (w1/503).
        text = member_text(path, content)
        if text is None:
            continue
        parsed = parse_authored(text, str(path))
        authored.extend(parsed)
        for raw in parsed:
            if not isinstance(raw, Transaction) or not _source_legs(raw, account):
                continue
            # An open lot (`{}`) agrees with any value; the booked entry knows
            # which lot it took, so only the loaded view can tell a changed one.
            has_open_lot = any(
                (stated := _lot_stated(leg)) is not None and stated[0] is None and stated[1] is None
                for leg in raw.postings
                if _has_explicit_units(leg)
            )
            written = normalize_entry_strings(raw)
            elsewhere = _issued_elsewhere(written, account, balance_roots)
            owned = [
                identity
                for identity in _identities(written, account, keys)
                if not (elsewhere and _is_native_identity(identity))
            ]
            if owned and not _completed(written, account):
                incomplete.append((written, owned, has_open_lot))
                continue
            for identity in owned:
                (open_index if has_open_lot else index).setdefault(identity, []).append(written)
    booked = _booked_by_line(authored, options) if incomplete else {}
    for written, owned, has_open_lot in incomplete:
        twin = booked.get((written.meta.get("filename"), written.meta.get("lineno")))
        held = normalize_entry_strings(twin) if twin is not None else written
        for identity in owned:
            (open_index if has_open_lot else index).setdefault(identity, []).append(held)
    return index, open_index


def _booked_by_line(authored: list[Any], options: Any) -> dict[tuple[Any, Any], Any]:
    """The authored transactions as native booking completes them, by file and line.

    Booking runs before any plugin, so the files alone decide it. A row
    booking refuses has no entry here.
    """
    from beancount.core import data
    from beancount.parser import booking

    entries, errors = booking.book(data.sorted(authored), options)  # type: ignore[no-untyped-call]
    refused = {
        (entry.meta.get("filename"), entry.meta.get("lineno"))
        for error in errors
        if (entry := getattr(error, "entry", None)) is not None
    }
    return {
        line: entry
        for entry in entries
        if isinstance(entry, data.Transaction)
        and (line := (entry.meta.get("filename"), entry.meta.get("lineno"))) not in refused
    }


def _same_row(
    key: tuple[str, str, str],
    found: Any,
    account: str,
    fingerprint: tuple[Any, ...],
    *,
    lookup_only: bool,
    booked: bool,
) -> bool:
    """Whether an id hit names the same source row rather than changed data.

    Canonical hashes already identify the original source row; mutable ledger
    fields cannot invalidate that proof. Older lookup-only hashes retain the
    date/amount guard against lossy collisions. Native IDs compare exact source
    amounts and commodities, allowing date and description cleanup. Pre-release
    file identities retain their full-content comparison. `booked` says the
    ledger holds the entry, rather than an earlier row of this import.
    """
    generated = _is_generated_identity(key)
    if generated and not lookup_only:
        return True
    if not _completed(found, account):
        return False
    found_print = _fingerprint(found, account)
    if not _legs_agree(fingerprint[3], found_print[3], booked=booked):
        return False
    if generated:
        # An earlier row of this import can hold the id that the claim found in the ledger.
        return bool(found_print[0] == fingerprint[0]) and _same_texts(found_print[1:3], fingerprint[1:3])
    if key[1] in {"bank", "import-id"}:
        return True
    return found_print[:3] == fingerprint[:3]


def _valid_account(name: str, option: str, roots: tuple[str, ...]) -> str:
    """Validate an account name the way the loader will, saying which option named it.

    Import used to skip this check entirely. An unopenable name — a space, a
    lowercase root, an illegal character — is trivially absent from the set of
    opened accounts, so every row came back `blocked` with "is not open" and a
    `bea add open` remedy that `add` itself refuses. A name no `open` directive
    could ever make valid is a usage error, not an unopened account, and this
    is the validator `add` has always used for it.
    """
    from bea_engine.ledger.text import parse_account

    try:
        return parse_account(name, roots)
    except UsageError as exc:
        raise UsageError(f"{option}: {exc}") from None


def _row_currency(existing: list[Any], account: str, options: Any, *, checked: bool = True) -> str | None:
    """The commodity an imported row posts when no currency column names one.

    The source account decides before the ledger does: an account opened for a
    single currency *is* the commodity its statement is denominated in, and
    reaching for the ledger's single `operating_currency` instead booked every
    euro line of a euro account as dollars — exit 0, green `bea check`, wrong
    money. The operating currency stays the fallback for an account opened for
    any commodity; `None` leaves the row to the currency column or a refusal.
    """
    from beancount.core.data import Open

    opened: set[str] | None = set()
    for entry in existing:
        if isinstance(entry, Open) and entry.account == account:
            if not entry.currencies:
                opened = None
                break
            opened = (opened or set()) | set(entry.currencies)
    if opened is not None and len(opened) == 1:
        return next(iter(opened))
    # Checked only when nothing else can name the row's commodity: a mapped
    # currency column makes this fallback one no row may need.
    operating = checked_operating_currencies(options) if checked else list(options.get("operating_currency") or ())
    return operating[0] if len(operating) == 1 else None


def _known_currencies(existing: list[Any], operating: list[str]) -> frozenset[str]:
    """Commodities the ledger names: declared, opened for, posted, priced, or operating."""
    from beancount.core.data import Commodity, Open, Price, Transaction

    known = set(operating)
    for entry in existing:
        if isinstance(entry, Commodity):
            known.add(entry.currency)
        elif isinstance(entry, Open):
            known.update(entry.currencies or ())
        elif isinstance(entry, Price):
            known.update((entry.currency, entry.amount.currency))
        elif isinstance(entry, Transaction):
            known.update(posting.units.currency for posting in entry.postings if posting.units is not None)
    return frozenset(currency for currency in known if isinstance(currency, str))


def _posting_currency(posting: Any, entry: Any) -> str | None:
    """The currency a posting carries, or the one Beancount will infer for an amountless leg.

    An importer may leave the categorized leg without an amount. Interpolation
    fills it with the balancing weight, so its currency is the single weight
    currency of the other legs; with several, it cannot be told before booking.
    """
    from beancount.core.number import MISSING

    if posting.units is not None and posting.units.currency is not MISSING:
        return str(posting.units.currency)
    weights = set()
    for other in entry.postings:
        if other.units is None or other.units.currency is MISSING:
            continue
        if other.cost is not None and getattr(other.cost, "currency", None):
            weights.add(other.cost.currency)
        elif other.price is not None:
            weights.add(other.price.currency)
        else:
            weights.add(other.units.currency)
    return str(next(iter(weights))) if len(weights) == 1 else None


def _open_currencies(entries: list[Any], open_type: Any) -> dict[str, set[str] | None]:
    """Per opened account, the currencies its `open` directives allow; None for any."""
    opened: dict[str, set[str] | None] = {}
    for entry in entries:
        if not isinstance(entry, open_type):
            continue
        entry = normalize_entry_strings(entry)
        if not entry.currencies:
            opened[entry.account] = None
        else:
            previous = opened.get(entry.account, set())
            if previous is not None:
                opened[entry.account] = previous | set(entry.currencies)
    return opened


def _active_windows(entries: list[Any]) -> dict[str, tuple[Any, Any]]:
    """Each account's `open` and, if any, `close`: the dates a posting to it is valid."""
    from beancount.core.data import Close, Open

    windows: dict[str, tuple[Any, Any]] = {}
    for entry in entries:
        if isinstance(entry, Open) and entry.account not in windows:
            windows[normalize_entry_strings(entry).account] = (entry, None)
        elif isinstance(entry, Close):
            account = normalize_entry_strings(entry).account
            if account in windows:
                windows[account] = (windows[account][0], entry)
    return windows


_IMPORT_ROW = "__bea_import_row__"
"""Meta key on a reloaded directive the import's own rows wrote: that row's number."""


def _entries_after(
    snapshot: ledger_write.LedgerSnapshot, target: Path, original: bytes, texts: list[str], rows: list[int]
) -> list[Any]:
    """The ledger's entries with `texts` (rows `rows`) appended, plugins applied; nothing is written.

    Errors are not this load's business: an account nothing opens is simply
    absent from the result, and the append is validated on its own afterwards.

    Each entry names its real file, and one the appended rows wrote names its
    row: a blocked row's reason cited the open as `.bea-<hex>.tmp:9`, a
    staging file gone when the command returned (w5/636). A plugin that ends
    this load refuses the import as validating it would, at the ledger's own
    plugin line (w1/526).
    """
    from bea_engine import managed_load

    ledger_write.refuse_cache_over_ledger(target, snapshot.contents, snapshot.patterns)
    with ledger_write.candidate_file(target, ledger_write.decoded_append(target, original, texts)) as candidate:
        try:
            with snapshot.staged(candidate, target) as (root, staged):
                entries, _, _ = managed_load.load_file(root)
        except PluginExited as exc:
            raise LedgerError(
                "Import would leave the ledger invalid; nothing was written.", details=exc.details
            ) from None
    back = {str(copy): str(source) for copy, source in staged.items()}
    spans = list(zip(ledger_write.appended_spans(original, texts), rows, strict=True))
    # Every name the destination goes by: the load names it as the root was
    # spelled, through a linked directory, while `target` is resolved, so no
    # appended row matched and a blocked row cited a line only the staged
    # copy has (w5/856).
    written = {os.path.normpath(target)} | {
        os.path.normpath(path) for path in snapshot.contents if snapshot._stands_for(path, target)
    }
    result = []
    for entry in entries:
        entry = managed_load._remap_entry(entry, back)
        meta = getattr(entry, "meta", None) or {}
        if os.path.normpath(str(meta.get("filename"))) in written and isinstance(meta.get("lineno"), int):
            row = next((row for (first, last), row in spans if first <= meta["lineno"] <= last), None)
            if row is not None:
                entry = entry._replace(meta={**meta, _IMPORT_ROW: row})
        result.append(entry)
    return result


def _blocked_summary(blocked: int, padded: int, costed: int = 0, early: int = 0) -> str:
    """The apply refusal's sentence about blocked rows, naming each cause that applies (w5/873, w1/592)."""
    if not blocked:
        return ""
    causes = []
    if early:
        causes.append(f"an account that opens after {'it' if early == 1 else 'them'}")
    if (other := blocked - padded - costed - early) > 0:
        causes.append(
            "an unopened account or a currency mismatch" if other == 1 else "unopened accounts or currency mismatches"
        )
    if padded:
        causes.append(
            "a pad that would silently fill the gap" if padded == 1 else "pads that would silently fill the gap"
        )
    if costed:
        causes.append(
            "a pad that cannot fill lots held at cost" if costed == 1 else "pads that cannot fill lots held at cost"
        )
    named = causes[-1] if len(causes) == 1 else f"{', '.join(causes[:-1])} and {causes[-1]}"
    rows = "1 row is" if blocked == 1 else f"{blocked} rows are"
    return f" {rows} blocked by {named}; resolve {'it' if blocked == 1 else 'them'} first."


def _batch_repeat_fix(repeats: dict[str, bool], source: Path, *, csv: bool, ofx: bool) -> str:
    """The apply refusal's fix for IDs one export repeats with different data, in the importer's terms (w1/588).

    Only a CSV mapping has an id column to change. An OFX row's ID is always
    its FITID, so the fix is in the file; a `--config` importer's ID is read
    from the keys `--id-key` names, unless the importer writes its own
    `import-id`. `repeats` maps each repeated ID to whether the importer wrote it.
    """
    fix = (
        "a stable ID repeats within this export with different data — correct or drop one of those rows in the "
        "source file"
    )
    if ofx:
        fitids = [
            value.removeprefix("ofx:")
            for value in repeats
            if value.startswith("ofx:") and not _GENERATED_ID.fullmatch(value)
        ]
        if not fitids:
            return fix
        named = ", ".join(fitids[:5]) + (", …" if len(fitids) > 5 else "")
        sent, rows = (
            (f"FITID {named}", "one of those <STMTTRN> rows")
            if len(fitids) == 1
            else (f"each of FITIDs {named}", "one of the <STMTTRN> rows sharing each")
        )
        return (
            f"the bank sent {sent} for different transactions in {source.name} — correct or remove {rows} in the file"
        )
    if csv:
        return f"{fix}, or map a different id column"
    if all(repeats.values()):
        return f"{fix}, or have the importer write an import-id unique to each transaction"
    return f"{fix}, or read the ID from a metadata key unique to each transaction with --id-key"


def _padded_balance_reason(
    balance: Any,
    existing: list[Any],
    included: list[Any],
    errors: list[Any],
    options: Any,
    *,
    write_to: WriteTo,
) -> tuple[str, bool] | None:
    """Why a pad would fill this imported assertion's gap, and whether it is beside lots at cost; or None.

    The rule `add balance` refuses by (w5/796): a pad an earlier assertion
    already used still pads a currency it has not padded yet. A staged pad,
    no assertion on the account between it and this one, completes silently
    as the two-step intends.

    Beside lots at cost no pad can fill the gap, staged or used, and the row
    is blocked with what `add balance` says for that ledger (w1/590): the
    transaction that records the gap at cost, then the assertion. The used
    pad's `--pad-from` led only to that explanation one run later (w1/592).
    A pad the ledger reports unused is to be deleted first, unless another
    balance row of this import comes after it and may need it. The lots to
    reduce are the ledger's: rows of this import that move the same units are
    not there yet, so the balance is then left to the next import (w1/765).

    Where raw mode lets no pad fill an assertion there is no silent fill:
    `_raw_mode_warnings` or the balance check answers for the row (w1/643).
    """
    from beancount.core.data import Balance, Transaction

    from bea_engine.ledger.adding import (
        _balance_tolerance,
        _covering_pad,
        _pad_at_cost_advice,
        _pads_beside_lots,
        _plain,
        _reported_unused,
        pad_already_used,
    )

    ledger, entries = write_to.file, [*existing, *included]
    account, date = balance.account, balance.date
    number, currency = balance.amount.number, balance.amount.currency
    cover = _covering_pad(entries, account, date, currency)
    if cover is None:
        return None
    held = held_units.book_units(entries, account, currency, date)
    staged = _reported_unused(cover, errors) and not any(
        isinstance(other, Balance) and other is not balance and other.account == account and other.date > cover.date
        for other in included
    )
    if _pads_beside_lots(entries, balance, held, options):
        at_cost = _pad_at_cost_advice(
            existing,
            balance,
            held,
            cover.source_account,
            cover.date,
            options,
            write_to,
            existing=cover,
            staged=staged,
            unread=[
                entry
                for entry in included
                if isinstance(entry, Transaction)
                and entry.date < date
                and any(
                    f"{name}:".startswith(f"{account}:") and moved == currency for name, moved in _entry_accounts(entry)
                )
            ],
        )
        if any(entry is cover for entry in included):
            at_cost.append("Have the importer leave that pad out: the books then hold the balance without it.")
        return " ".join(at_cost), True
    if abs(number - held) <= _balance_tolerance(balance, options):
        return None
    if not pads_fill_assertions(options) or not pad_already_used(entries, account, cover.date, date, currency):
        return None
    pad_at = f"{cover.meta.get('filename')}:{cover.meta.get('lineno')}"
    reason = (
        f"{account} holds {_plain(held)} {currency} on {date} but this row asserts {_plain(number)}; the pad at "
        f"{pad_at} ({cover.date} from {cover.source_account}) would silently insert the {_plain(number - held)} "
        f"{currency} difference. Fix the statement amount or record the missing transaction; "
        f"{bea_command(ledger)} add balance --account {shlex.quote(account)} --date {date.isoformat()} "
        f"--amount {shlex.quote(f'{_plain(number)} {currency}')} --pad-from {shlex.quote(cover.source_account)} "
        "pads it explicitly."
    )
    return reason, False


def _misstated_balances(
    row_entries: list[tuple[dict[str, Any], Any]],
    existing: list[Any],
    errors: list[Any],
    options: Any,
    *,
    snapshot: ledger_write.LedgerSnapshot,
    target: Path,
    original: bytes,
    ledger: Path,
) -> tuple[dict[int, str], dict[int, str]]:
    """Rows to refuse because a pad would hide a wrong sign (w1/720) or a wrong day (w1/725), and rows to warn of.

    A balance row that gets either wrong fails with advice, unless a pad makes
    it hold: one the importer returns beside it, or one waiting in the ledger.
    Then 520.00 owed was padded by 1,040.00 and counted toward net worth, or
    the closing day's own transactions were counted twice, exit 0. The rows are
    judged as `add balance` judges its figure (`misstated_balances`), which may
    also be what the account's holdings are worth, not cash (w1/766).

    The balance is read from the ledger as the import would leave it. That
    load is made only for a row a pad may fill that is a positive figure
    on a liability or income account, whose account a transaction moves on
    the assertion's own day, or is an asset account that another commodity was
    posted to. A pad row left with nothing to fill is refused with the balance
    it was for.
    """
    from beancount.core.data import Balance, Pad, Transaction

    from bea_engine.ledger.adding import _covering_pad, _reported_unused, misstated_balances

    if not pads_fill_assertions(options):
        return {}, {}
    kept = [(row, entry) for row, entry in row_entries if row["include"]]
    before = [*existing, *(entry for _, entry in kept)]
    marks = [entry for entry in before if isinstance(entry, Balance | Pad)]
    judged: dict[int, Any] = {
        row["row"]: entry
        for row, entry in kept
        if isinstance(entry, Balance)
        and _covering_pad(marks, entry.account, entry.date, entry.amount.currency) is not None
    }
    days = {balance.date for balance in judged.values()}
    moves = [
        (entry.date, f"{name}:", currency)
        for entry in before
        if isinstance(entry, Transaction) and entry.date in days
        for name, currency in _entry_accounts(entry)
    ]
    assets = f"{ledger_roots(options)[0]}:"
    held = {
        (f"{name}:", currency)
        for entry in (before if judged else ())
        if isinstance(entry, Transaction)
        for name, currency in _entry_accounts(entry)
        if name.startswith(assets)
    }

    def suspect(balance: Any) -> bool:
        currency = balance.amount.currency
        return (
            held_units.unsigned_credit_note(
                balance.account, balance.amount.number, Decimal(0), currency, balance.tolerance, options
            )
            is not None
            or any(
                day == balance.date and name.startswith(f"{balance.account}:") and moved in (None, currency)
                for day, name, moved in moves
            )
            or any(name.startswith(f"{balance.account}:") and unit not in (None, currency) for name, unit in held)
        )

    if not any(map(suspect, judged.values())):
        return {}, {}
    try:
        entries = _entries_after(
            snapshot, target, original, [row["entry"] for row, _ in kept], [row["row"] for row, _ in kept]
        )
    except (EngineError, InvalidOperation):
        # The validation loads the same text, and says why it cannot.
        return {}, {}
    misstated, warned = misstated_balances(
        entries, lambda entry: _import_row(entry) is not None, lambda entry: _import_row(entry) in judged, options
    )
    reasons: dict[int, str] = {}
    for item in misstated:
        staged = item.unused and _reported_unused(item.pad, errors)
        reasons[_import_row(item.balance)] = _misstated_reason(item, staged, ledger=ledger)
        if item.unused and (pad_row := _import_row(item.pad)) is not None:
            reasons[pad_row] = (
                f"This pad has nothing to fill without the balance in row {_import_row(item.balance)}, which is "
                "refused, and Beancount reports an unused pad as an error."
            )
    return reasons, {_import_row(balance): warning for balance, warning in warned}


def _misstated_reason(item: MisstatedBalance, staged: bool, *, ledger: Path) -> str:
    """A refused row's reason: `add balance`'s explanation, then what an import can do about it (w1/720).

    The importer returns the figure and usually the pad, so both are fixed
    there; a `staged` pad is in the ledger and is deleted. An import has no
    `--force`: a figure that is right all the same goes through `add balance`,
    or beside lots at cost, where that pads nothing either, through `add
    transaction` (w1/728).
    """
    from bea_engine.ledger.adding import PAD_LEFT_UNUSED

    balance, figure, pad = item.balance, item.figure, item.pad
    pad_row = _import_row(pad)
    where = f"in row {pad_row}" if pad_row is not None else f"at {pad.meta.get('filename')}:{pad.meta.get('lineno')}"
    remedy = f"Have the importer return {figure.amount}"
    if figure.beside is not None:
        remedy = f"Have the importer return {figure.beside.directives()} instead"
    elif figure.date != balance.date:
        remedy += f" dated {figure.date} (the following day)"
    forced = ["--date", balance.date.isoformat(), "--account", balance.account, "--amount", item.asserted]
    left_out = "this row"
    if pad_row is not None and item.unused:
        remedy += f" and leave out that pad: {PAD_LEFT_UNUSED}"
        forced += ["--pad-from", pad.source_account, "--pad-date", pad.date.isoformat()]
        left_out = "both rows"
    elif pad_row is None and staged:
        remedy += f", and delete that pad before importing: {PAD_LEFT_UNUSED}"
    bea = bea_command(ledger)
    right = item.recorded(bea) if item.at_cost else f"run {bea} add balance {shlex.join(forced)} --force"
    return f"{item.why(f'pad {where}')} {remedy}. If {item.claim}, leave {left_out} out of the import and {right}."


def _import_row(entry: Any) -> Any:
    """The row of this import that wrote `entry`, as `_entries_after` names it, or None."""
    return (entry.meta or {}).get(_IMPORT_ROW)


def _entry_accounts(entry: Any, *, active_only: bool = False) -> list[tuple[str, str | None]]:
    """Each account an imported directive needs open, with the currency it puts there when known.

    Only transactions were checked, so an importer's closing `balance` or a
    `note` on a never-opened account was counted ready and then failed the
    whole `--apply` with exit 1 (w5/351). A note or document may follow a
    close, as Beancount allows, so `active_only` leaves them out.
    """
    from beancount.core.data import Balance, Close, Document, Note, Pad, Transaction

    if isinstance(entry, Transaction):
        return [(posting.account, _posting_currency(posting, entry)) for posting in entry.postings]
    if isinstance(entry, Balance):
        return [(entry.account, entry.amount.currency)]
    if isinstance(entry, Pad):
        return [(entry.account, None), (entry.source_account, None)]
    if isinstance(entry, Close):
        return [(entry.account, None)]
    if isinstance(entry, Note | Document) and not active_only:
        return [(entry.account, None)]
    return []


def _first_uses(entries: list[Any], transaction: Any) -> dict[str, tuple[Any, list[str] | None]]:
    """Per account, the earliest date any row of this import posts to it, and the currencies posted.

    A blocked row's `add open` remedy has to fix the import it was printed
    for. Dated per row, the first suggestion of a newest-first export opened
    the account after the older rows, and the retry failed on an inactive
    account that only a hand edit could clear (w5/076). The currencies are
    None when any posting's cannot be told before booking.
    """
    uses: dict[str, tuple[Any, list[str] | None]] = {}
    for entry in entries:
        posts = isinstance(entry, transaction)
        for name, currency in _entry_accounts(entry):
            date, currencies = uses.get(name, (entry.date, []))
            # Only a posting's unknown currency leaves the constraint open; a
            # note or document names no currency at all.
            if posts and (currency is None or currencies is None):
                currencies = None
            elif currency is not None and currencies is not None and currency not in currencies:
                currencies = [*currencies, currency]
            uses[name] = (min(date, entry.date), currencies)
    return uses


def _blocked_reason(
    entry: Any,
    open_currencies: dict[str, set[str] | None],
    roots: tuple[str, ...],
    first_uses: dict[str, tuple[Any, list[str] | None]],
    stage_opens: bool = False,
    *,
    ledger: Path,
    unread_root: Callable[[], str | None],
    source: str | None = None,
    currency_column: str | None = None,
    csv_importer: CsvImporter | None = None,
    windows: dict[str, tuple[Any, Any]] | None = None,
    lifecycles: dict[str, list[Any]] | None = None,
    opening_balances: dict[str, list[_Opening]] | None = None,
    opened_by: Callable[[Any], str | None] = lambda opened: None,
    renamed: Mapping[str, str] = MappingProxyType({}),
    rules: tuple[str | None, Collection[str]] = (None, ()),
    of_old: Callable[[str], str | None] = lambda name: None,
) -> str | None:
    """Why a transaction cannot be written, or None when its accounts allow it.

    Names each unopened account with the `bea add open` line that fixes it,
    and each currency the account's open directive does not allow. The line is
    one command per account, dated and constrained for every row of the import
    that posts there. `stage_opens` is a ledger loading `nounused`, where the
    open is refused until used unless staged with `--allow-errors`. An account
    under a root the ledger does not use (from a Python importer) gets no
    `add open` remedy: that command would refuse it too. Nor does one that
    `unread_root`, an encrypted ledger nearby, may open (w1/702). `currency_column`
    is the CSV column that named this row's commodity, if one did, and
    `csv_importer` the CSV run's importer, which writes the options to paste.
    An account in `renamed` came from memory and was open before: its advice
    there replaces the `add open`, which put one account's money on two
    (w1/748). `rules` is a remembered rules file with the accounts it names.
    `of_old` says what to do about a row of the time before the source account
    opened, when it belongs to the one that account replaced (w1/751).
    """
    invalid = _invalid_name(entry)
    if invalid is not None:
        chose = (
            "Correct the rule, category column or --default-account that chose it."
            if source is not None
            else "The importer has to return a valid one."
        )
        return f"{invalid.rstrip('.')}. {chose}"
    referenced = _entry_accounts(entry)
    missing = sorted({name for name, _ in referenced if name not in open_currencies})
    foreign = [name for name in missing if name.split(":", 1)[0] not in roots]
    if foreign:
        return unknown_root_message(foreign[0], roots)
    reasons = []
    if missing:
        for name in missing:
            if (problem := new_account_format_problem(name)) is not None:
                return problem
        remedies = {}
        flag = " --allow-errors" if stage_opens else ""
        bea = bea_command(ledger)
        for name in missing:
            opened, currencies = first_uses.get(name, (entry.date, None))
            # Quoted so the line survives a paste into a shell. Valid account
            # names hold no spaces, so this is belt-and-braces now that invalid
            # names are refused up front — but a suggestion that only sometimes
            # pastes cleanly is worse than one that always does.
            constraint = "".join(f" -c {currency}" for currency in sorted(currencies or ()))
            remedies[name] = (
                f"{bea} add open --account {shlex.quote(name)} --date {opened.isoformat()}{constraint}{flag}"
            )
        rules_file, ruled = rules
        for name in [name for name in missing if name in renamed or (rules_file is not None and name in ruled)]:
            missing.remove(name)
            advice = renamed.get(name) or (
                f"If it was renamed, change it in the remembered rules {rules_file}. If it is a new account, run: "
                f"{remedies[name]}."
            )
            reasons.append(f"Account '{name}' is not open. {unread_root() or advice}")
        if missing:
            quoted = ", ".join(f"'{name}'" for name in missing)
            noun = "Account" if len(missing) == 1 else "Accounts"
            verb = "is" if len(missing) == 1 else "are"
            remedy = unread_root() or f"Run: {'; '.join(remedies[name] for name in missing)}."
            reasons.append(f"{noun} {quoted} {verb} not open. {remedy}")
            reasons += [said for name in missing if (said := of_old(name)) is not None]
    inactive = _inactive_reason(
        entry, windows or {}, first_uses, source, lifecycles, opening_balances or {}, opened_by, of_old
    )
    if inactive is not None:
        reasons.append(inactive)
    if reasons:
        return " ".join(reasons)
    for name, currency in referenced:
        allowed = open_currencies.get(name)
        # A currency that cannot be told before booking is validation's to judge.
        if allowed is not None and currency is not None and currency not in allowed:
            choices = ", ".join(sorted(allowed))
            instead = choices if len(allowed) == 1 else f"one of {choices}"
            # Widening the open directive is the last remedy offered, not the
            # first: following it relabels foreign money as the wrong commodity.
            # `currency=` sets every posting's commodity, so it is the fix only
            # on a CSV run's source account; a Python importer cannot take
            # `--csv` at all, and on a category account it moved the block to
            # the source account (w5/318).
            blocked = f"Cannot post {currency} to '{name}' (open for {choices} only)."
            widen = f"or add {currency} to its open directive"
            if source is not None and name == source and (currency_column is not None or csv_importer is None):
                # The export states the row's currency itself: `currency=CODE`
                # would relabel that money, not correct it (w1/280). An OFX
                # export always does, and takes no `--csv` at all.
                stated = "" if currency_column is None else f"{currency_column} column "
                other = "--account ACCOUNT" if csv_importer is None else csv_importer.other_account(currency)
                return (
                    f"{blocked} The export's {stated}names {currency} for this row; import "
                    f"{currency} rows into an account open for {currency} with {other}, {widen}."
                )
            if csv_importer is not None and name == source:
                naming = csv_importer.naming(choices if len(allowed) == 1 else None)
                return f"{blocked} Post {instead} instead — {naming} — {widen}."
            if source is not None:
                return (
                    f"{blocked} Book the row to an account open for {currency} — change the rule, category "
                    f"column or --default-account that chose '{name}' — {widen}."
                )
            return (
                f"{blocked} The importer posts {currency} there: have it post {instead}, or book the row "
                f"to an account open for {currency} — {widen}."
            )
    return None


def _invalid_name(entry: Any) -> str | None:
    """`add`'s refusal for the first account or commodity no ledger can hold, or None.

    Only membership in the ledger's opens was asked, so an importer's
    `Expenses:food stuff` or `usd` was "not open", with an `add open` or
    widen-the-open remedy that `add` refuses (w5/637, the importer side of
    w3-routine/386). These are the validators `add` uses.
    """
    from beancount.core.data import Balance, Transaction

    from bea_engine.ledger.text import parse_account, require_commodity

    for name, _ in _entry_accounts(entry):
        try:
            parse_account(name)
        except UsageError as exc:
            return str(exc)
    currencies: list[Any] = []
    if isinstance(entry, Transaction):
        for posting in entry.postings:
            currencies += [getattr(value, "currency", None) for value in (posting.units, posting.cost, posting.price)]
    elif isinstance(entry, Balance):
        currencies.append(entry.amount.currency)
    for currency in currencies:
        if isinstance(currency, str):
            try:
                require_commodity(currency)
            except ValueError as exc:
                return str(exc)
    return None


#: The recurrence marker a forecast template's narration ends in, as in `Rent [MONTHLY UNTIL 2026-12-31]`.
_RECURRENCE = re.compile(r"\[(?:DAILY|WEEKLY|MONTHLY|YEARLY)\b[^\]]*\]")


def _written_once(
    existing: Sequence[Any], declared: Collection[int], changed: dict[Any, Any], account: str
) -> list[Any]:
    """The ledger's transactions to compare rows with by content, in order: each written one once (w1/726).

    The loaded entry serves while it reads as its line does (`declared`, by
    `id`) and no plugin edited it. One a plugin edited or dropped serves as its
    lines write it (`changed`, by `written_at`), and never beside its loaded
    form, or one payment would answer for two. Compared as loaded, an entry
    whose payee a plugin tidied met no row, and the export that held it was
    booked again with no word. A schedule (`_is_schedule`) answers for none.

    A plugin may also rename the source account, and the import names it as
    loaded: the entry then keeps its own text and takes the loaded postings.
    """
    from beancount.core.data import Transaction, entry_sortkey

    from bea_engine.managed_load import written_at

    transactions = [(entry, written_at(entry)) for entry in existing if isinstance(entry, Transaction)]
    lines = {key[:2] for key in changed}
    left: dict[Any, list[Any]] = {}
    for entry, key in transactions:
        if key is not None and key[:2] in lines:
            left.setdefault(key[:2], []).append(entry)

    def as_stated(key: Any) -> list[Any]:
        stated, there = changed[key], left.get(key[:2], [])
        same_day = [entry for entry in there if entry.date == stated.date]
        if not _source_legs(stated, account) and len(same_day or there) == 1:
            stated = stated._replace(postings=(same_day or there)[0].postings)
        read_as_written = any(id(entry) in declared for entry in same_day)
        return [stated] if read_as_written or not _is_schedule(stated, there, account) else []

    found: list[Any] = []
    met: set[Any] = set()
    for entry, key in transactions:
        if key not in changed:
            if id(entry) in declared:
                found.append(entry)
        elif key not in met:
            met.add(key)
            found += as_stated(key)
    dropped = [stated for key in changed if key not in met for stated in as_stated(key)]
    return sorted([*found, *dropped], key=entry_sortkey) if dropped else found


def _is_schedule(stated: Any, left: Sequence[Any], account: str) -> bool:
    """Whether the ledger's plugins read a written transaction as payments to come, not as one that was made.

    `left` is what they left at its line. A forecast's template is a plan, so
    the real payment on its own date is new (w5/662), whatever its flag: a
    plugin took the recurrence marker off its narration, dropped it flagged
    `#`, or posts its whole amount on two dates or more. An amortized purchase
    is no plan, as its copies share the amount out, nor is a payment a plugin
    only dated anew.
    """
    if _RECURRENCE.search(stated.narration or "") and not any(
        _RECURRENCE.search(str(entry.narration or "")) for entry in left
    ):
        return True
    if stated.flag == "#" and not left:
        return True
    whole = _posted(stated, account)
    return len({entry.date for entry in left if _posted(entry, account) == whole}) > 1


def _posted(entry: Any, account: str) -> dict[str, Decimal]:
    """What a transaction posts to the source account, by currency."""
    return _leg_totals(_source_legs(entry, account))


def _leg_totals(legs: Iterable[Any]) -> dict[str, Decimal]:
    """What some postings of a transaction add up to, by currency."""
    totals: dict[str, Decimal] = {}
    for leg in legs:
        totals[leg.units.currency] = totals.get(leg.units.currency, Decimal(0)) + leg.units.number
    return totals


@dataclass(frozen=True)
class _Opening:
    """An opening balance of one account, which counts what happened there before it (w1/738)."""

    account: str
    entry: Any
    #: The currencies it states; None for a summarizing entry, which counts whatever the account held.
    currencies: frozenset[str] | None
    #: Of those, the ones a `balance` on the next day repeats, so its own day is counted too.
    closing: frozenset[str] = frozenset()
    #: The first `balance` that holds this entry to its amount.
    check: Any = None

    def counts(self, currency: str, date: datetime.date) -> bool:
        """Whether a row of that day, posting that currency to the account, is in this balance already."""
        day: datetime.date = self.entry.date
        if self.currencies is None:
            return date <= day
        return currency in (self.closing if date == day else self.currencies) and date <= day

    def reason(self) -> str:
        """Why a row this balance counts is held back, and when to write it after all."""
        said = f"The opening balance of {self.account} dated {self.entry.date} ({_where(self.entry)})"
        if self.currencies is None:
            return (
                f"{said} sums the account through that day, so it already counts this row. "
                "Write the row only if that balance misses it."
            )
        return (
            f"{said} already counts this row. Leave the row out, or move that transaction to the row's date or "
            f"earlier, with the balance the account had then.{self._unchecked()}"
        )

    def review(self) -> str:
        """What to do about this balance before older rows are written beside it (w5/692)."""
        named = repr(self.entry.narration) if self.entry.narration else "opening"
        return (
            f"Review the {named} transaction dated {self.entry.date} ({_where(self.entry)}): "
            "move or restate it to describe the balance before the imported history and avoid "
            f"counting that history twice.{self._unchecked()}"
        )

    def _unchecked(self) -> str:
        """What an import needs once this balance is moved: it refuses a ledger with an error, such as this check's."""
        if self.check is None:
            return ""
        return f" The balance check {_where(self.check)} then fails until the rows are in, so pass --allow-errors."


def _opening_balances(existing: list[Any], written: list[Any], source: str, options: Any) -> dict[str, list[_Opening]]:
    """The opening balances of the source account and those under it, by account.

    Told by its accounts, never by its words, which are in the user's language:
    it posts balance-sheet accounts against the equity account the ledger keeps
    openings in (`account_previous_balances`, or the one `bea init` opens), and
    is the account's first entry. After an older one it is a correction. A `pad`
    is no opening: it adjusts itself to an older row.

    Beancount flags `S` what it sums up for `OPEN ON`, whatever equity account
    the old ledger named. That entry counts its own day too, and still counts
    beside an older entry, such as a row it missed and the user wrote after a
    review. It does not beside the old year's own entries, which bring the
    account to that balance, or to zero with a closing entry.
    """
    from beancount.core.data import Balance, Transaction
    from beancount.core.flags import FLAG_PADDING, FLAG_SUMMARIZE
    from beancount.parser.options import get_previous_accounts

    roots = ledger_roots(options)
    held_in = (get_previous_accounts(options)[1], f"{roots[2]}:OpeningBalances")  # type: ignore[no-untyped-call]

    def opens(entry: Any) -> bool:
        others = [
            posting.account
            for posting in entry.postings
            if posting.account.split(":", 1)[0] not in roots[:2] and not f"{posting.account}:".startswith(f"{source}:")
        ]
        if any(name.split(":", 1)[0] != roots[2] for name in others):
            return False
        if entry.flag == FLAG_SUMMARIZE:
            return bool(others)
        return any(f"{name}:".startswith(f"{equity}:") for name in others for equity in held_in)

    transactions = [entry for entry in written if isinstance(entry, Transaction)]
    found: dict[str, list[Any]] = {}
    for entry in transactions:
        if (legs := _source_legs(entry, source)) and opens(entry):
            for name in dict.fromkeys(leg.account for leg in legs):
                found.setdefault(name, []).append(entry)
    if not found:
        return {}

    def posted(name: str, entries: list[Any]) -> dict[str, Decimal]:
        totals: dict[str, Decimal] = {}
        for entry in entries:
            for leg in entry.postings:
                if leg.account == name and _has_explicit_units(leg):
                    totals[leg.units.currency] = totals.get(leg.units.currency, Decimal(0)) + leg.units.number
        return {currency: number for currency, number in totals.items() if number}

    # A plugin that drops an opening leaves nothing to count a row twice in.
    loaded = {_spot(entry) for entry in existing if isinstance(entry, Transaction)}
    padding = [entry for entry in existing if isinstance(entry, Transaction) and entry.flag == FLAG_PADDING]
    history = list({id(entry): entry for entry in (*transactions, *padding)}.values())
    openings: dict[str, list[_Opening]] = {}
    for name, entries in found.items():
        uses = [entry for entry in history if any(posting.account == name for posting in entry.postings)]
        first = min(entry.date for entry in uses)
        checks = [entry for entry in existing if isinstance(entry, Balance) and entry.account == name]
        for entry in entries:
            if _spot(entry) not in loaded:
                continue
            amounts, shown = posted(name, [entry]), normalize_entry_strings(entry)
            if entry.flag == FLAG_SUMMARIZE:
                others = [other for other in uses if other is not entry and other.date <= entry.date]
                if not others or posted(name, others) not in ({}, amounts):
                    openings.setdefault(name, []).append(_Opening(name, shown, None))
            elif entry.date == first:
                stated = frozenset(leg.units.currency for leg in entry.postings if leg.account == name)
                later = [check for check in checks if check.date > first and check.amount.currency in stated]
                closing = frozenset(
                    check.amount.currency
                    for check in later
                    if (check.date - first).days == 1 and check.amount.number == amounts.get(check.amount.currency, 0)
                )
                opening = _Opening(name, shown, stated, closing, later[0] if later else None)
                openings.setdefault(name, []).append(opening)
    return openings


def _summed_transfers(
    row_entries: list[tuple[dict[str, Any], Any]],
    existing: list[Any],
    written: list[Any],
    account: str,
    windows: dict[str, tuple[Any, Any]],
    options: Any,
    source: Path,
) -> str | None:
    """A note on the new rows whose transfer the other account's opening balance may count already (w1/740).

    A transfer under way over the year end is booked on both accounts on the
    day its first bank dates it, and `PRINT FROM OPEN ON` sums both up: the
    second bank's January row then meets no entry, and booked the money again.
    A transfer made in those first days looks the same and is more common, so
    the row stays `new`. Only an `S` entry is such a sum. A balance typed from a
    statement has a transfer under way on one side at most, so there the row
    may be the half that is missing.
    """
    from beancount.core.data import Transaction
    from beancount.core.flags import FLAG_SUMMARIZE

    balance_roots = ledger_roots(options)[:2]
    summed = {
        posting.account
        for entry in written
        if isinstance(entry, Transaction) and entry.flag == FLAG_SUMMARIZE
        for posting in entry.postings
    }
    openings: dict[str, _Opening | None] = {}
    found: dict[str, tuple[_Opening, list[int]]] = {}
    for row, entry in row_entries:
        if row["status"] != "new" or not isinstance(entry, Transaction):
            continue
        legs = _source_legs(entry, account)
        moved = {leg.units.currency for leg in legs}
        # An account opened since the older ledger ended, or by this import, was in none of its transfers.
        opened = max(windows[leg.account][0].date if leg.account in windows else entry.date.max for leg in legs)
        for name in dict.fromkeys(
            posting.account
            for posting in entry.postings
            if posting.account in summed
            and posting.account.split(":", 1)[0] in balance_roots
            and not f"{posting.account}:".startswith(f"{account}:")
            # Shares bought with the row's money: no other bank lists them.
            and (posting.cost is None or getattr(posting.units, "currency", None) in moved)
        ):
            if name not in openings:
                stated = _opening_balances(existing, written, name, options).get(name, [])
                openings[name] = next((opening for opening in stated if opening.currencies is None), None)
            opening = openings[name]
            if opening is None or opened > opening.entry.date:
                continue
            if (entry.date - opening.entry.date).days <= _COUNTERPART_DAYS:
                found.setdefault(name, (opening, []))[1].append(row["row"])
    if not found:
        return None
    named = "; ".join(
        f"{'row' if len(rows) == 1 else 'rows'} {', '.join(map(str, rows))} with {name}, which opens with the sum of "
        f"an older ledger through {opening.entry.date} ({_where(opening.entry)})"
        for name, (opening, rows) in found.items()
    )
    count = len({number for _, rows in found.values() for number in rows})
    return (
        f"{count} row(s) are transfers that an opening balance may already count: {named}. Look in that ledger for the "
        "same transfer between the two accounts within a few days of the row's date. If it is there, the row books it "
        f"twice: delete the row from {source.name}, or its entry once it is written. If not, keep the row."
    )


def _late_opens(entry: Any, windows: dict[str, tuple[Any, Any]]) -> list[tuple[str, Any]]:
    """Each account of the row that must be active on its date and opens after it, with that open."""
    names = dict.fromkeys(name for name, _ in _entry_accounts(entry, active_only=True))
    return [(name, windows[name][0]) for name in names if name in windows and entry.date < windows[name][0].date]


def _opening_reviews(name: str, opened: Any, opening_balances: dict[tuple[str, Any], list[Any]]) -> list[str]:
    """The opening transactions on the day `name` opens, which may count an older row's amount already (w5/692)."""
    return [
        f"Review the 'Opening balances' transaction dated {balance.date} ({_where(balance)}): "
        "move or restate it to describe the balance before the imported history and avoid "
        "counting that history twice."
        for balance in opening_balances.get((name, opened.date), [])
    ]


def _inactive_reason(
    entry: Any,
    windows: dict[str, tuple[Any, Any]],
    first_uses: dict[str, tuple[Any, list[str] | None]],
    source: str | None,
    lifecycles: dict[str, list[Any]] | None,
    opening_balances: dict[str, list[_Opening]],
    opened_by: Callable[[Any], str | None],
    of_old: Callable[[str], str | None],
) -> str | None:
    """Why a posting's account cannot take this row's date, though it is opened.

    Only "is there an `open`" was asked, so a rule account closed before the
    row, or opened after it, previewed the row as ready and then failed the
    whole `--apply` with exit 1, valid rows and all (w5/339).

    An open that `opened_by` says a plugin dated is on no line to re-date, so
    the reason names the plugin, as `add` does (w1/722). Re-dating the open is
    not the advice for a row that `of_old` has some for.
    """
    reasons = []
    for name in dict.fromkeys(name for name, _ in _entry_accounts(entry, active_only=True)):
        window = windows.get(name)
        if window is None:
            continue
        opened, closed = window
        if entry.date < opened.date:
            if plugin := opened_by(opened):
                reasons.append(
                    f"Account '{name}' opens {opened.date} by {plugin}, not by a line in the ledger, after this "
                    f"row's {entry.date}. Correct the row date, change the ledger lines that plugin reads, or "
                    "import into an account that is open by then."
                )
            else:
                earliest = first_uses.get(name, (entry.date, None))[0]
                advice = of_old(name)
                reasons.append(
                    f"Account '{name}' opens {opened.date} ({_where(opened)}), after this row's {entry.date}. "
                    + (advice or f"Re-date that open to {min(earliest, entry.date)} or earlier.")
                )
                if advice is not None:
                    continue
            reasons += [opening.review() for opening in opening_balances.get(name, [])]
        if closed is not None and entry.date > closed.date:
            # close_tree's child close has no editable ledger line. Share
            # add's attribution and point to the written parent's close.
            if hint := error_hints._plugin_close_hint(closed, lifecycles or {}, {}, {}):
                description, edit = hint
                reasons.append(
                    f"Account '{name}' was {description}, before this row's {entry.date}. "
                    f"Correct the row date, {edit}, or import into an account that is still open."
                )
                continue
            remedy = (
                "Re-date the close, or import into an account that is still open."
                if name == source
                else "Point the rule, category or --default-account at an open account, or re-date the close."
            )
            reasons.append(
                f"Account '{name}' was closed {closed.date} ({_where(closed)}), before this row's "
                f"{entry.date}. {remedy}"
            )
    return " ".join(reasons) or None


def _where(directive: Any) -> str:
    row = directive.meta.get(_IMPORT_ROW)
    if row is not None:
        return f"row {row} of this import"
    return f"at {directive.meta.get('filename')}:{directive.meta.get('lineno')}"


def _reused_references(entries: list[Any], account: str, keys: list[str]) -> set[tuple[str, str, str]]:
    """The bank-issued ids that rows of one statement carry on more than one date."""
    from beancount.core.data import Transaction

    dates: dict[tuple[str, str, str], set[Any]] = {}
    for raw in entries:
        entry = normalize_entry_strings(raw)
        if not isinstance(entry, Transaction) or not _source_legs(entry, account):
            continue
        for key in _identities(entry, account, keys):
            if _is_native_identity(key):
                dates.setdefault(key, set()).add(entry.date)
    return {key for key, found in dates.items() if len(found) > 1}


def _identified_rows(entries: list[Any], account: str, keys: list[str]) -> dict[int, set[str]]:
    """The rows of this import, by index, with their IDs from the bank or the importer that name one transaction.

    Two of them are two transactions, however equal they are (w1/758), and an
    entry that one of them is by such an ID is not the other. An ID that rows
    of other dates or amounts carry too is a branch, a type or a day's
    counter, and does not tell its row from an equal one. Nor does one that
    rows carry under two keys, such as `bank_id` and `fitid`.
    """
    from beancount.core.data import Transaction

    issued: dict[int, dict[str, str]] = {}
    named: dict[str, set[tuple[Any, ...]]] = {}
    for index, raw in enumerate(entries):
        entry = normalize_entry_strings(raw)
        if not isinstance(entry, Transaction) or not _source_legs(entry, account):
            continue
        issued[index] = _issued_ids(entry, keys)
        for value, spelled in issued[index].items():
            amounts = _blind_key(_fingerprint(entry, account)[3])
            named.setdefault(value, set()).add((entry.date, amounts, spelled))
    telling = {index: {value for value in ids if len(named[value]) == 1} for index, ids in issued.items()}
    return {index: values for index, values in telling.items() if values}


def _listed_again(
    entries: list[Any], account: str, keys: list[str], transfer_ids: dict[tuple[str, str, str], list[Any]]
) -> dict[int, int]:
    """Each row that is an earlier row of this import again, by index: its ID, date, text and amounts (w1/727).

    An export joined from two overlapping downloads lists a line twice. Only an
    ID the export carries says so: bea numbers equal rows without one apart. A
    row that shares the ID but not the rest is another payment, such as a gift
    under the reference of the transfer beside it (w5/976), and so is one at
    another time under an ID hashed from the rest (w1/416). When the ledger
    holds two transfers of one day under the ID, two such lines are those two.
    """
    from beancount.core.data import Transaction

    # Each line's first row and how often it was listed, under every ID its rows carry.
    lines: dict[tuple[Any, ...], list[int]] = {}
    again: dict[int, int] = {}
    for index, raw in enumerate(entries):
        entry = normalize_entry_strings(raw)
        if not isinstance(entry, Transaction) or not _source_legs(entry, account):
            continue
        if _stamp_own_id(entry, keys) is None:
            continue
        fingerprint, ids = _fingerprint(entry, account), _identities(entry, account, keys)
        spelled = [(key, fingerprint, _clock(entry) if _is_generated_identity(key) else None) for key in ids]
        line = next((lines[key] for key in spelled if key in lines), [index, 0])
        for key in spelled:
            lines.setdefault(key, line)
        line[1] += 1
        if line[1] == 1:
            continue
        booked = {
            _spot(found): found.date
            for key in ids
            for found in transfer_ids.get(key, [])
            if abs((found.date - entry.date).days) <= _TRANSFER_DAYS
            and _transfer_legs_agree(fingerprint[3], _fingerprint(found, account)[3])
        }
        if line[1] > max(Counter(booked.values()).values(), default=1):
            again[index] = line[0]
    return again


def _supplied(value: Any) -> bool:
    """Whether an importer set this identifier: anything but absent or empty, a numeric zero included (w5/943)."""
    return value not in (None, "")


def _native_import_id(meta: dict[str, Any], keys: list[str]) -> str | None:
    for key in keys:
        value = meta.get(key)
        if _supplied(value):
            return f"{_IDENTITY_KINDS.get(key, key)}:{value}"
    return None


def _stamp_own_id(entry: Any, keys: list[str]) -> str | None:
    """Whose ID a row carries, `importer` or `bank`, written as its `import-id`; None when it carries none."""
    if _supplied(entry.meta.get("import-id")):
        return "importer"
    native = _native_import_id(entry.meta, keys)
    if native is None:
        return None
    entry.meta["import-id"] = native
    return "bank"


def _exact_amount(number: Decimal, currency: str) -> str:
    """One source amount, rendered so equal values render identically.

    `normalize()` collapses the spellings of one value — `1.50`, `1.5` and
    `1.500` are the same amount and must hash the same — and `:f` keeps the
    result out of scientific notation, which `normalize()` otherwise produces
    for trailing zeros before the point (`100` becomes `1E+2`).

    It normalizes under a context as precise as the number itself. The
    default context keeps 28 significant digits, so `1.00…001` and
    `1.00…002` (29+ digits, written exactly to the ledger) rounded to one
    rendering, shared an id, and the second row was skipped as a duplicate.

    The currency is part of the identity. Without it, `1 ETH` and `1 BTC` on
    one date with one description shared a digest.
    """
    value = _exactly_normalized(number)
    if not value:
        # Zero has no sign as money: `-0.00` and `0.00` are one amount. The ids
        # written before this kept the sign, which a legacy spelling still finds
        # (w5/920).
        value = Decimal("-0") if _NEGATIVE_ZERO.get() else Decimal(0)
    return f"{value:f} {currency}"


#: Set while an older release's spelling of a signed zero is rebuilt for a lookup-only id.
_NEGATIVE_ZERO: ContextVar[bool] = ContextVar("negative_zero", default=False)
#: Spells an explicit empty cost label as no label, as the ids written before it counted were (w5/981).
_EMPTY_LABEL_HIDDEN: ContextVar[bool] = ContextVar("empty_label_hidden", default=False)
#: Spells a cost label as the importer typed it, as the ids written before labels compared canonically were (w5/999).
_RAW_LABELS: ContextVar[bool] = ContextVar("raw_labels", default=False)
#: Computes a compound cost in the order ids were written with before Beancount's own (w5/1003).
_FORMER_COMPOUND: ContextVar[bool] = ContextVar("former_compound", default=False)
#: Leaves open the cost parts and prices booking infers, as ids written before booking completed them were
#: (w5/994, w5/995).
_OPEN_INFERENCE: ContextVar[bool] = ContextVar("open_inference", default=False)
#: The lot directions the ledger and this export hold per account and commodity, filled once the ledger is
#: loaded: a labelled or negative cost with an open part is an opening only if no lot of the other direction
#: exists for it to reduce (w5/1089).
_HELD_SIGNS: ContextVar[dict[tuple[str, str], set[int]]] = ContextVar("held_signs")


def _exactly_normalized(number: Decimal) -> Decimal:
    """`number.normalize()` without rounding to the ambient context's precision."""
    return number.normalize(Context(prec=max(len(number.as_tuple().digits), 1)))


def _amounts_rounded(amounts: list[tuple[Decimal, str]]) -> str:
    """The exact-amount rendering as written before it stopped rounding to 28 digits."""
    return "+".join(f"{number.normalize():f} {currency}" for number, currency in amounts)


def _amounts_exact(amounts: list[tuple[Decimal, str]]) -> str:
    """The current rendering: every source amount, exact, with its commodity."""
    return "+".join(_exact_amount(number, currency) for number, currency in amounts)


def _amounts_two_decimal(amounts: list[tuple[Decimal, str]]) -> str:
    """The pre-exactness rendering, kept only to recognize ids already written.

    A lone amount was printed to two decimals with no commodity at all, so
    `-0.001 ETH` and `-0.002 ETH` both became `-0.00` and reordering an export
    swapped which row owned which digest.
    """
    if len(amounts) == 1:
        return f"{amounts[0][0]:.2f}"
    return "+".join(f"{number} {currency}" for number, currency in amounts)


def _hash_base(date: str, amount: str, description: str, account: str) -> str:
    """The string a generated import id is the digest of."""
    return f"{date}|{amount}|{description}|{account}"


def _digest(base: str, occurrence: int = 1) -> str:
    """The 16 hex digits of a generated import id, under whatever source prefix it is stored."""
    digest_input = base if occurrence == 1 else f"{base}|{occurrence}"
    return hashlib.sha256(digest_input.encode("utf-8")).hexdigest()[:16]


def _digest_import_id(base: str, occurrence: int, *, prefix: str = "csv") -> str:
    return f"{prefix}:sha256:{_digest(base, occurrence)}"


@dataclass(frozen=True)
class _HashedRow:
    """One hashed row's generated ids.

    `canonical` is written. `narration_only` are the ids that may already be
    stored for the row under the narration-only base (`group`): the canonical
    id itself for a row with one description, and every older spelling. Older
    spellings numbered occurrences over every row sharing that base, so which
    stored id belongs to which row is settled for the whole group by
    `_claim_payeeless_ids`, not by row order.
    """

    canonical: str
    # The digest input before its occurrence suffix: every identical row of
    # any export shares it, numbered 1, 2, … within its own file.
    base: str
    group: str
    narration_only: tuple[str, ...]
    payee: str
    narration: str
    date: Any
    legs: tuple[_Leg, ...]
    # A row `--csv payer=` named the payee of: the ids it had with its payee
    # read from its `payee=` cell instead, and that payee (w1/571).
    payee_column: tuple[str, ...] = ()
    column_payee: str = ""
    # Each spelling's digest input up to the account it ends in, and its
    # occurrence, the written one first: with another account's name after it,
    # the id the row had if it was first imported to that one (w1/749).
    stems: tuple[tuple[str, int], ...] = ()


def _hash_rows(
    entries: list[Any],
    account: str,
    keys: list[str],
    transaction: type[Any],
    *,
    prefix: str = "csv",
    ids: Literal["none", "generated", "bank"] = "none",
) -> dict[int, _HashedRow]:
    """Generated ids for every row that gets one, numbered in export order.

    The decision mirrors the preview loop: a transaction posting to the source
    account with neither an importer-supplied `import-id` nor a native bank id.
    Hashing ahead of the loop lets a group of rows claim stored ids together.

    `ids` asks for the rows that came with an id instead, hashed as bea would
    without it: `generated`, those whose importer wrote a generated one, and
    `bank`, those with a bank's. Both only to be looked up, never written.
    """
    # Rows with a `|` or `\\` in a payee or narration number their ids twice: with
    # the fields framed (the canonical id) and as older releases wrote them,
    # which stays a lookup-only spelling (w5/900).
    seen: tuple[dict[str, int], dict[str, int]] = ({}, {})
    # Rows `payer=` named the payee of are numbered again as an import of the
    # export with `payee=` alone numbered them (w1/571).
    column_seen: tuple[dict[str, int], dict[str, int]] = ({}, {})

    def hashed_row(raw: Any, counts: tuple[dict[str, int], dict[str, int]]) -> _HashedRow:
        entry = normalize_entry_strings(raw)
        framed = _needs_framing(raw.narration, raw.payee, entry.narration, entry.payee)
        row = _hash_import_ids(
            entry, account, counts[0], raw_narration=raw.narration, raw_payee=raw.payee, framed=framed, prefix=prefix
        )
        if not framed:
            return row
        older = _hash_import_ids(
            entry, account, counts[1], raw_narration=raw.narration, raw_payee=raw.payee, prefix=prefix
        )
        return replace(
            row,
            narration_only=tuple(dict.fromkeys([*row.narration_only, older.canonical, *older.narration_only])),
            stems=tuple(dict.fromkeys([*row.stems, *older.stems])),
        )

    hashed: dict[int, _HashedRow] = {}
    for index, raw in enumerate(entries):
        entry = normalize_entry_strings(raw)
        if not isinstance(entry, transaction) or not _source_legs(entry, account):
            continue
        given = "generated" if _supplied(entry.meta.get("import-id")) else "none"
        if ids != ("bank" if _carries_bank_id(entry.meta, keys) else given):
            continue
        row = hashed_row(raw, seen)
        if (cell := (raw.meta or {}).get("_csv_payee_column")) is not None:
            column = hashed_row(raw._replace(payee=cell or None), column_seen)
            known = {row.canonical, *row.narration_only}
            row = replace(
                row,
                payee_column=tuple(
                    value for value in dict.fromkeys([column.canonical, *column.narration_only]) if value not in known
                ),
                column_payee=column.payee,
                stems=tuple(dict.fromkeys([*row.stems, *column.stems])),
            )
        hashed[index] = row
    return hashed


def _claim_payeeless_ids(
    hashed: dict[int, _HashedRow], identities: dict[tuple[str, str, str], Any], account: str
) -> tuple[dict[int, list[str]], dict[_Spot, int], dict[_Spot, int]]:
    """Give each stored narration-only id to the row it was written for.

    Ids written before payees were hashed number identical narrations in
    export order, so with a reordered export occurrence K is a different row:
    `PEETS` then `STARBUCKS`, both `CARD PURCHASE -5.00`, would have `PEETS`
    match the id stored for `STARBUCKS`. Every stored entry any row of a group
    reaches is therefore claimed by a row of the group with that entry's payee
    first — the row that reached it when that is one, so a row keeps the entry
    its own id names. An entry with no payee goes to a row with no payee the
    same way, never to a payee-bearing row that merely shares its narration.
    An entry whose payee no row has (edited later) keeps the meaning the old
    id had — the row at its occurrence — or, if that row was claimed, the next
    unclaimed row in export order. A row left without a claim has no older id
    at all. A payee-bearing row whose own id the ledger holds needs none.

    Returns each row's claimed older ids, and the claiming row of every stored
    entry by its `_spot`: no other row of the batch may match that entry through a
    generated id. An entry whose date was edited takes part last, and is returned
    apart with the row it would have had: `_claim_by_hash` holds a row back for it
    (w1/752). So is one that an older id does not prove, because a text with a
    `|` or `\\` was edited (`_same_texts`): its row was booked again (w1/754).
    """
    groups: dict[str, list[int]] = {}
    # The groups of the rows that each entry has the own ids of. Unframed, a text with a `|` can spell another group's.
    named: dict[int, set[str]] = {}
    for index, row in hashed.items():
        groups.setdefault(row.group, []).append(index)
        if (found := _stored(identities, account, row.canonical)) is not None:
            named.setdefault(id(found), set()).add(row.group)
    claimed: dict[int, list[str]] = {}
    owners: dict[_Spot, int] = {}
    doubtful: dict[_Spot, int] = {}
    for indices in groups.values():
        stored: list[tuple[Any, str, int]] = []
        # The `id()` of each entry with another date than the rows, unless a row's own id names it.
        late: set[int] = set()
        # A row's own id reaches first, so an older spelling — numbered
        # differently — cannot take an entry from the row it is canonical for.
        for own in (True, False):
            for index in indices:
                row = hashed[index]
                for value in row.narration_only:
                    if (value == row.canonical) is not own:
                        continue
                    found = _stored(identities, account, value)
                    if found is None or any(found is entry for entry, _, _ in stored):
                        continue
                    if named.get(id(found), {row.group}) != {row.group} or _other_split(row, _texts(found)):
                        continue
                    found_print = _fingerprint(found, account)
                    if _legs_agree(row.legs, found_print[3], booked=True):
                        stored.append((found, value, index))
                        if found_print[0] != row.date and not own:
                            late.add(id(found))
        stored.sort(key=lambda hit: id(hit[0]) in late)
        unclaimed = [
            index
            for index in indices
            if hashed[index].canonical in hashed[index].narration_only
            or _stored(identities, account, hashed[index].canonical) is None
        ]
        leftover: list[tuple[Any, str, int]] = []
        for legacy in (False, True):
            for found, value, reached_by in leftover if legacy else stored:
                payee = _match_text(found.payee)
                candidates = unclaimed if legacy else [index for index in unclaimed if hashed[index].payee == payee]
                # Without a payee, a late one names no row: it takes one that the others leave.
                if not candidates or (not legacy and not payee and id(found) in late):
                    if not legacy:
                        leftover.append((found, value, reached_by))
                    continue
                owner = reached_by if reached_by in candidates else candidates[0]
                unclaimed.remove(owner)
                row = hashed[owner]
                proven = value == row.canonical or _same_texts((row.payee, row.narration), _texts(found))
                if found.date != row.date or not proven:
                    doubtful[_spot(found)] = owner
                    continue
                owners[_spot(found)] = owner
                if value != row.canonical:
                    claimed[owner] = [value]
    return claimed, owners, doubtful


def _claim_payee_column_ids(
    hashed: dict[int, _HashedRow],
    identities: dict[tuple[str, str, str], Any],
    account: str,
    claimed: dict[int, list[str]],
    owners: dict[_Spot, int],
) -> set[int]:
    """Give a row `--csv payer=` named the payee of the entry it was imported as under its `payee=` cell.

    An import of the export before `payer=` existed booked every incoming row
    to its `payee=` cell, the account holder on DKB's export, so the row came
    back as new under who paid and was booked twice (w1/571). That id is
    lookup-only and, like the narration-only ones, names the row only when the
    date and source amounts agree, and so do texts with a `|` or `\\`
    (`_same_texts`). It never takes an entry another row's own
    id names or another claim owns: with every import made with `payer=`, the
    account holder's own transfer in keeps the entry its id names.

    Adds each claim to `claimed` and `owners`, and returns the claiming rows.
    """
    own = {index: _stored(identities, account, row.canonical) for index, row in hashed.items()}
    named = {id(found) for found in own.values() if found is not None}
    taken = set(owners.values())
    claims: set[int] = set()
    for index, row in hashed.items():
        # A row already found under its own id, or given an entry above, needs no other.
        if not row.payee_column or index in taken or own[index] is not None:
            continue
        for value in row.payee_column:
            found = _stored(identities, account, value)
            if found is None or id(found) in named or _spot(found) in owners or not _completed(found, account):
                continue
            found_print = _fingerprint(found, account)
            agrees = found_print[0] == row.date and _same_texts((row.column_payee, row.narration), found_print[1:3])
            if agrees and _legs_agree(row.legs, found_print[3], booked=True):
                owners[_spot(found)] = index
                claimed[index] = [value]
                claims.add(index)
                break
    return claims


@dataclass(frozen=True)
class _HeldByHash:
    """An entry on the source account that was first imported to `first`, from a row equal to one of this file.

    `banked` says that the row of this file has a bank's ID, and `rounded`
    that its cost is the entry's but for rounding (w1/811).
    """

    entry: Any
    first: str
    banked: bool
    rounded: bool

    def reason(self, row: Any, account: str) -> str:
        """Why `row` may be this entry, for a person to decide."""
        to, since = "", ""
        if self.first != account:
            to, since = f" to {self.first},", f", and is on {account} now"
        elif self.banked:
            since = " but no bank ID"
        elif self.entry.date != row.date:
            since = f", and is dated {self.entry.date} now"
        elif not _same_texts(_texts(row), _texts(self.entry)):
            since = ", and has another payee or narration now"
        return (
            f"The entry {_where(self.entry)} was first imported{to} from a row with this date, description and amount"
            f"{since}, so it may be this row.{_at_another_time(row, self.entry)}"
        )


def _at_another_time(row: Any, found: Any) -> str:
    """A sentence on the times of day that a row and the entry it may be state, when they differ."""
    ours, theirs = _clock(row), _clock(found)
    if ours is None or theirs is None or _same_clock(ours, theirs):
        return ""
    return (
        f" It is timed {str(found.meta['time']).strip()} and this row {str(row.meta['time']).strip()}, "
        "so this row may also be a separate transaction."
    )


def _claim_by_hash(
    entries: Sequence[Any],
    rows: dict[int, _HashedRow],
    banked: dict[int, _HashedRow],
    dated: dict[tuple[str, str, str], list[Any]],
    account: str,
    names: Collection[str],
    claimed: Collection[int],
    owners: dict[_Spot, int],
    doubtful: Mapping[_Spot, int],
    keys: list[str],
    balance_roots: tuple[str, ...],
) -> dict[int, _HeldByHash]:
    """Give a row whose own id finds nothing the entry an equal row became, on another account or without a bank ID.

    A generated id is a digest that ends in the account of its import. An entry
    put on the right account since, by `bea update` or by a rename in an
    editor, keeps it, so the row was found by its text alone and booked again
    once a payee or a date was tidied (w1/749). Here its id is worked out
    again under each of `names`, the accounts it can have been imported to, and
    looked for among the entries that post to `account` now.

    `banked` are the rows with a bank's ID that no entry is held under. Once a
    bank adds an ID column, or its CSV gives way to its QFX, the ledger holds
    the rows of the overlap under their hashes alone, and booked a tidied one
    again (w1/750). So these are looked for under `account` too, among the
    entries that have no bank ID: one with another ID is another transaction.

    The other `rows` are looked for there by their older ids alone, which name no
    payee, or that of another column. `_claim_payeeless_ids` and
    `_claim_payee_column_ids` settle those whose entry kept its date, and its
    text if that has a `|` or `\\`. Once a rent paid in January was dated
    February, or a `DINER\\OAKLAND` was reworded, a new Merchant column booked it
    again (w1/752, w1/754). `doubtful` names the row such an entry was given, so
    the id of another one does not take it.

    Such an entry was made from a row of the same date, text and amount, which
    can still be another account's: two accounts of a bank charge one fee on
    one day. Or it is another of the day's equal rows, when the file lists only
    some of them. So the row is only a possible duplicate. An entry is given to
    one row, and none that a row's own id already names. Equal rows are numbered
    as `_hash_rows` numbers them, and a row takes the entry of its own number
    first, then one that no other row takes.

    Adds each claim to `owners`. An entry that the id of another row names, which
    is `passed` over for the time it states, stays that row's there.
    """
    held = {value: found for (_, kind, value), found in dated.items() if kind == "digest"}
    settled = set(claimed)
    reached: set[_Spot] = set()
    # The entries a row's own id names, when the row is another one instead, at the row's time.
    passed: dict[_Spot, int] = {}
    # The rows whose own id names only entries at another time, and those: that is their answer (w1/416).
    elsewhen: dict[int, set[_Spot]] = {}
    for index, row in rows.items() if held else ():
        own = str(entries[index].meta.get("import-id") or row.canonical).rsplit(":", 1)[1]
        mine = [
            found
            for found in held.get(own, [])
            if owners.get(_spot(found), doubtful.get(_spot(found), index)) == index
            and not _moved_away(entries[index], found, account, balance_roots)
        ]
        if mine and _clock(entries[index]) is not None:
            key = (account, "digest", own)
            found, _, same = _timed_duplicate(entries[index], mine[0], key, dated, account, row, owners, index)
            if same:
                passed |= {_spot(other): index for other in mine if other is not found}
            else:
                elsewhen[index] = {_spot(found) for found in mine}
            mine = [found] if same else []
        if mine:
            settled.add(index)
            reached.update(_spot(found) for found in mine)
    named = {*owners.keys() - passed.keys(), *reached}
    waiting = {
        value: unnamed for value, found in held.items() if (unnamed := [e for e in found if _spot(e) not in named])
    }
    if not waiting or (len(settled) == len(rows) and not banked):
        return {}
    rows = {**rows, **banked}

    def on_account(index: int, found: Any, digest: str, name: str) -> str | None:
        if index in banked and _has_bank_id(found, digest, account, keys, balance_roots):
            return None
        if name == account:
            fits = not _moved_away(entries[index], found, account, balance_roots)
        else:
            fits = _moved_here(entries[index], found, account, name)
        return account if fits else None

    given: dict[int, _HeldByHash] = {}
    ranked = []
    for rank, found, name in _offered_by_hash(
        entries, rows, settled, held, waiting, [account, *names], account, on_account
    ):
        older, times, other_payee, number, index, occurrence = rank
        by_older_id = name == account and index not in banked
        row, texts = rows[index], _texts(found)
        if by_older_id and not older:
            # The current id under another number is an equal row's, unless its entry is one of the `doubtful`.
            if _spot(found) not in doubtful:
                continue
            older, other_payee = True, texts[0] != row.payee
        if by_older_id and _other_split(row, texts):
            continue
        answered = by_older_id and index in elsewhen
        # One more entry at another time tells such a row nothing.
        if answered and times == 2:
            continue
        # An edited entry answers for a row that nothing else does, or that has its payee. A re-dated one goes last.
        edited = 0
        if by_older_id and found.date != row.date:
            edited = 2
        elif by_older_id:
            edited = int(not any(_same_texts((payee, row.narration), texts) for payee in (row.payee, "")))
        rounded = rank[0] and not _legs_agree(row.legs, _legs(found, account), booked=True)
        fit = (answered, rounded, older, times, other_payee, edited, number, index, occurrence)
        ranked.append((fit, index, found, name))
    for (answered, rounded, *_), index, found, name in sorted(ranked, key=lambda offer: offer[0]):
        # A row at the time of its entry can have taken that one, and left it the entry that is at its own (w1/754).
        if answered and not elsewhen[index] <= {_spot(held.entry) for held in given.values()}:
            continue
        if index not in given and _spot(found) not in named:
            given[index] = _HeldByHash(found, name, index in banked, rounded)
            named.add(_spot(found))
            owners.setdefault(_spot(found), passed.get(_spot(found), index))
    return given


def _offered_by_hash(
    entries: Sequence[Any],
    rows: Mapping[int, _HashedRow],
    settled: Collection[int],
    held: Collection[str],
    waiting: Mapping[str, Sequence[Any]],
    names: Iterable[str],
    account: str,
    stands_on: Callable[[int, Any, str, str], str | None],
) -> list[tuple[tuple[bool, int, bool, bool, int, int], Any, str]]:
    """Each entry of `waiting` that has the id a row would have under one of `names`: how well it fits, best least.

    `stands_on` takes a row's index, an entry, the digest and the name it was made for. It answers with the account
    the entry has the row on now, or None when it is not this row. `held` are all the digests of the ledger there:
    a file numbers equal rows without a gap, so the first number nothing holds ends the search.
    """
    accounts = dict.fromkeys(unicodedata.normalize("NFC", name) for name in names)
    if any(leg.account != account for index in rows for leg in _source_legs(entries[index], account)):
        # An importer that files under a parent hashes the parent's name, which the ledger need not open.
        accounts |= dict.fromkeys(name.rsplit(":", 1)[0] for name in [*accounts] if name.count(":") > 1)
    # The rows of each digest input: which row, its number among the equal ones, and whether an older release wrote it.
    lines: dict[str, list[tuple[int, int, bool]]] = {}
    for index, row in rows.items():
        for position, (stem, number) in enumerate(row.stems):
            lines.setdefault(stem, []).append((index, number, position > 0))
    offers: list[tuple[tuple[bool, int, bool, bool, int, int], Any, str]] = []
    for stem, places in lines.items():
        if all(index in settled for index, _, _ in places):
            continue
        equal = max(number for _, number, _ in places)
        # The child account a row was filed under is part of the amount, under the parent's name.
        child = f" [{account}:" in stem
        for name in accounts:
            base = (stem.replace(f" [{account}:", f" [{name}:") if child else stem) + name
            occurrence = 1
            while (digest := _digest(base, occurrence)) in held or occurrence <= equal:
                for found in waiting.get(digest, ()):
                    for index, number, older in places:
                        row = rows[index]
                        if index in settled or (on := stands_on(index, found, digest, name)) is None:
                            continue
                        if older and not _legs_agree(row.legs, _legs(found, on), booked=True):
                            # An older ID with a cost in it proves the row, though the lot has another last digit.
                            if on != account or _near(entries[index], found, account) is None:
                                continue
                        clocks = _clock(entries[index]), _clock(found)
                        times = 0 if clocks[0] == clocks[1] or _same_clock(*clocks) else 1 if None in clocks else 2
                        other_payee = older and _match_text(found.payee) != row.payee
                        rank = (older, times, other_payee, occurrence != number, index, occurrence)
                        offers.append((rank, found, name))
                occurrence += 1
    return offers


def _has_bank_id(found: Any, digest: str, account: str, keys: list[str], balance_roots: tuple[str, ...]) -> bool:
    """Whether an entry that holds `digest` also has an ID from the bank of `account`, so no row with another ID is it.

    A merged transfer has two ids. When its hash is in `import-id-2`, the other
    ones, in `import-id` and its key, are from the bank of its first account.
    """
    second = not str(found.meta.get("import-id") or "").endswith(f":sha256:{digest}")
    return _carries_bank_id(found.meta, keys) and not (second and _issued_elsewhere(found, account, balance_roots))


def _moved_here(row: Any, found: Any, account: str, name: str) -> bool:
    """Whether an entry first imported to `name`, from a row equal to `row`, is on `account` in its place now.

    A transfer posts to both accounts, and its amounts say whose row it is: it
    moves money on that account the way the row does, and on the other one the
    opposite way. The entry of checking's `TRANSFER -300.00` puts 300.00 on
    savings, so an equal row of savings, another 300.00 that left, is new.
    """
    ours = {leg.account for leg in _source_legs(row, account)}
    there = [
        leg
        for leg in found.postings
        if leg.account not in ours and (leg.account == name or leg.account.startswith(f"{name}:"))
    ]
    here = _ways(row, account, [leg for leg in found.postings if leg.account in ours])
    return here is not None and here != {False} and (not there or _ways(row, account, there) == {False})


def _moved_away(row: Any, found: Any, account: str, balance_roots: tuple[str, ...]) -> bool:
    """Whether an entry holding the id of `account`'s row `row` was put on another account, and only pays into this one.

    January's checking rows, imported to savings and moved, include transfers
    to savings. They keep the ids of savings' rows and still post to it, so a
    row of savings with the same date, text and amount was skipped as one of
    them, exit 0 (w1/749). The first posting says whose import an entry is, as
    for every transfer (`_issued_elsewhere`).
    """
    return _issued_elsewhere(found, account, balance_roots) and _paid_in(row, found, account, balance_roots)


def _paid_in(row: Any, found: Any, account: str, balance_roots: tuple[str, ...]) -> bool:
    """Whether an entry moves money the way of `account`'s row `row` on another balance-sheet account, not on this one.

    With `account` first, the entry is that account's own import with its sign
    corrected by hand, or one `_moved_away` with its postings in another
    order. Nothing tells the two apart, so the row is only a possible duplicate.
    """
    names = {leg.account for leg in _source_legs(found, account)}
    legs = [leg for leg in found.postings if _has_explicit_units(leg)]
    ours = [leg for leg in legs if leg.account in names]
    others = [leg for leg in legs if leg.account not in names and leg.account.split(":", 1)[0] in balance_roots]
    return _ways(row, account, ours) == {False} and _ways(row, account, others) == {True}


def _ways(row: Any, account: str, legs: list[Any]) -> set[bool] | None:
    """For each currency of a row, whether these postings move money the way it does; None without postings."""
    totals = _leg_totals(legs)
    return (
        {
            (number > 0) == (totals[currency] > 0)
            for currency, number in _posted(row, account).items()
            if number and totals.get(currency)
        }
        if legs
        else None
    )


def _stored(identities: dict[tuple[str, str, str], Any], account: str, value: str) -> Any:
    """The ledger entry holding a generated id, under its full spelling or its digest."""
    return identities.get((account, "import-id", value)) or identities.get((account, "digest", value.rsplit(":", 1)[1]))


def _frame(text: str, framed: bool) -> str:
    """A description field with the separator and its escape made literal, so field boundaries are unambiguous."""
    return text.replace("\\", "\\\\").replace("|", "\\|") if framed else text


def _needs_framing(*fields: str | None) -> bool:
    """Whether a payee or narration holds the hash separator `|` or the backslash that escapes it (w5/900)."""
    return any(char in (field or "") for field in fields for char in "|\\")


def _texts(entry: Any) -> tuple[str, str]:
    """An entry's payee and narration as duplicate matching compares them."""
    return _match_text(entry.payee), _match_text(entry.narration)


def _same_texts(ours: tuple[str, str], theirs: tuple[str, str]) -> bool:
    """Whether an older id proves its row, as far as the payee and narration of the row and the entry say.

    Older ids joined a payee and a narration without framing a `|` in either,
    so one can name a different split of the same text. With a `|` or `\\` in
    any of the four, the two have to agree (w5/900).
    """
    return ours == theirs or not _needs_framing(*ours, *theirs)


def _other_split(row: _HashedRow, theirs: tuple[str, str]) -> bool:
    """Whether an entry divides the text of a row that has a payee and a narration at another `|`.

    An older id is the same for both, and they are two transactions (w5/900).
    Nobody edits an entry into that. But a person does divide a single text at
    its `|`, so for a row with one description it proves nothing (w1/754).
    """
    ours = row.payee, row.narration
    return all(ours) and ours != theirs and "|".join(ours) == "|".join(filter(None, theirs))


def _hash_import_ids(
    entry: Any,
    account: str,
    seen: dict[str, int],
    *,
    raw_narration: str | None,
    raw_payee: str | None,
    framed: bool = False,
    prefix: str = "csv",
) -> _HashedRow:
    """The canonical import id, plus every older spelling to also match on.

    The canonical digest hashes the exact amount with its commodity, and hashes
    the description NFC-normalized, so one bank row keeps one id across exports
    that differ only in Unicode normalization or in how many decimal places
    they print.

    Older releases wrote different digests, so those are returned alongside as
    lookup-only keys and no re-hash pass is needed. They are listed newest
    first, and only formats that a released `bea` actually wrote are listed:
    releases since 0.3.1 hashed the description after control-character
    escaping, so those spellings lead; NFC normalization shipped before exact
    amounts, so a ledger may predate exactness, or predate both, but there is
    no exact-amount/un-normalized combination in the wild to look for.

    Older spellings stay numbered over every row sharing the narration-only
    base, as the releases that wrote them numbered it: the older spelling of
    the K-th such row is that format's digest at occurrence K.

    A row with both a payee and a narration hashes both
    (`date|amount|payee|narration|account`): `STARBUCKS / CARD PURCHASE` and
    `PEETS / CARD PURCHASE` are different rows, and the occurrence suffix is
    only for identical ones. A row with one description is numbered among the
    one-description rows alone, so a payee-bearing row ahead of it in the
    export does not change its id. Either way the narration-only spellings are
    returned for the group-wide claim instead of as plain lookups.
    """
    entry = _with_given_costs(entry)
    # A row an importer files under a parent account is its child postings, and
    # which child each posts to is part of what the row is (w5/912).
    legs = sorted(
        (p.units.number, p.units.currency, _lot_text(p) + ("" if p.account == account else f" [{p.account}]"))
        for p in _source_postings(entry, account)
    )
    blind_legs = sorted((p.units.number, p.units.currency, _lot_text(p)) for p in _source_postings(entry, account))

    def spelled_with_older_lot_spellings(*older_spellings: ContextVar[bool]) -> str:
        # An id written when several changes had not landed carries them all;
        # each alone leaves the others' differences in the hash (w5/1009).
        # The single-spelling wrappers below delegate here so the historic
        # rebuild stays one copy: five copies drifted only by their flag, and
        # a fix to the rebuild in one but not the others would mint different
        # lookup ids for the same row.
        tokens = [(spelling, spelling.set(True)) for spelling in older_spellings]
        try:
            rebuilt = sorted(
                (p.units.number, p.units.currency, _lot_text(p) + ("" if p.account == account else f" [{p.account}]"))
                for p in _source_postings(entry, account)
            )
            return "+".join(_exact_amount(number, currency) + lot for number, currency, lot in rebuilt)
        finally:
            for spelling, token in reversed(tokens):
                spelling.reset(token)

    def spelled_with_negative_zero() -> str:
        # The release before zero lost its sign printed every zero amount, cost
        # and price as `-0` for a `-0.00` source, and an export that now reads
        # `0.00` must still find that id (w5/920).
        return spelled_with_older_lot_spellings(_NEGATIVE_ZERO)

    def spelled_without_empty_labels() -> str:
        # Ids written before an explicit empty label counted printed none; a
        # row with one must still find that id (w5/981).
        return spelled_with_older_lot_spellings(_EMPTY_LABEL_HIDDEN)

    def spelled_with_former_compound() -> str:
        return spelled_with_older_lot_spellings(_FORMER_COMPOUND)

    def spelled_with_raw_labels() -> str:
        # Ids written before labels compared as the loader reads them hashed
        # the label as typed; a decomposed `Café` must still find that id (w5/999).
        return spelled_with_older_lot_spellings(_RAW_LABELS)

    per_legs = sorted(
        (p.units.number, p.units.currency, _lot_text(p, per_only=True, historic=True))
        for p in _source_postings(entry, account)
    )
    undated_legs = sorted(
        (p.units.number, p.units.currency, _lot_text(p, historic=True)) for p in _source_postings(entry, account)
    )
    amounts = [(number, currency) for number, currency, _ in legs]
    # The digest hashes the description before `single_line` escapes it: a tab
    # is whitespace to collapse (as IMPORTING.md and dedup.md define), not the
    # literal `\x09` the ledger stores (w5/756).
    raw_description = " ".join(str(raw_narration or raw_payee or "").upper().split())
    # Normalize after upper(): uppercasing NFD text can itself emit a
    # non-canonical form, and the digest has to be stable byte-for-byte.
    description = _frame(unicodedata.normalize("NFC", raw_description), framed)
    escaped = _frame(
        unicodedata.normalize("NFC", " ".join(str(entry.narration or entry.payee or "").upper().split())), framed
    )
    escaped_payee = _frame(unicodedata.normalize("NFC", " ".join(str(entry.payee or "").upper().split())), framed)
    nfc_account = unicodedata.normalize("NFC", account)
    date = entry.date.isoformat()
    units_only = _amounts_exact(amounts)
    exact = "+".join(_exact_amount(number, currency) + lot for number, currency, lot in legs)
    per_only = "+".join(_exact_amount(number, currency) + lot for number, currency, lot in per_legs)
    undated = "+".join(_exact_amount(number, currency) + lot for number, currency, lot in undated_legs)
    blind = "+".join(_exact_amount(number, currency) + lot for number, currency, lot in blind_legs)
    negative_zero = spelled_with_negative_zero()
    unlabelled = spelled_without_empty_labels()
    raw_labelled = spelled_with_raw_labels()
    former_compound = spelled_with_former_compound()
    both_older = spelled_with_older_lot_spellings(_RAW_LABELS, _FORMER_COMPOUND)
    unlabelled_compound = spelled_with_older_lot_spellings(_EMPTY_LABEL_HIDDEN, _FORMER_COMPOUND)
    open_costs = spelled_with_older_lot_spellings(_OPEN_INFERENCE)

    single_base = _hash_base(date, exact, description, nfc_account)
    seen[single_base] = seen.get(single_base, 0) + 1
    occurrence = seen[single_base]

    two_decimal = _amounts_two_decimal(amounts)
    known = {single_base}
    older: list[tuple[str, int]] = []
    escaped_base = _hash_base(date, exact, escaped, nfc_account)
    if escaped_base != single_base:
        # Numbered over the escaped base as the releases that wrote it
        # numbered it, so the K-th such row reproduces its stored id.
        counter = f"escaped\\0{escaped_base}"
        seen[counter] = seen.get(counter, 0) + 1
        known.add(escaped_base)
        older.append((escaped_base, seen[counter]))
    rounded_base = _hash_base(date, _amounts_rounded(amounts), description, nfc_account)
    if rounded_base != single_base:
        # Amounts past 28 significant digits were hashed rounded, and those
        # rows were numbered among every row rounding to the same base.
        counter = f"rounded\0{rounded_base}"
        seen[counter] = seen.get(counter, 0) + 1
        known.add(rounded_base)
        older.append((rounded_base, seen[counter]))
    for base in (
        _hash_base(date, two_decimal, description, nfc_account),  # before exact amounts
        _hash_base(date, two_decimal, raw_description, account),  # and before NFC
    ):
        if base in known:
            continue
        known.add(base)
        older.append((base, occurrence))
    if exact != units_only:
        # Written before a lot or price was part of the id: lookup-only, and
        # content-checked like every older spelling, so it matches the same
        # lot and never a different one.
        units_base = _hash_base(date, units_only, description, nfc_account)
        counter = f"units\0{units_base}"
        seen[counter] = seen.get(counter, 0) + 1
        older.append((units_base, seen[counter]))
    if negative_zero != exact:
        negative_base = _hash_base(date, negative_zero, description, nfc_account)
        negative_counter = f"negzero\0{negative_base}"
        seen[negative_counter] = seen.get(negative_counter, 0) + 1
        older.append((negative_base, seen[negative_counter]))
    if both_older not in (exact, former_compound, raw_labelled):
        both_base = _hash_base(date, both_older, description, nfc_account)
        both_counter = f"rawlabel-formercompound\0{both_base}"
        seen[both_counter] = seen.get(both_counter, 0) + 1
        older.append((both_base, seen[both_counter]))
    if unlabelled_compound not in (exact, former_compound, unlabelled):
        empty_compound_base = _hash_base(date, unlabelled_compound, description, nfc_account)
        empty_compound_counter = f"unlabelled-formercompound\0{empty_compound_base}"
        seen[empty_compound_counter] = seen.get(empty_compound_counter, 0) + 1
        older.append((empty_compound_base, seen[empty_compound_counter]))
    if open_costs != exact:
        # Written before a `{USD}`, `{10}`, open compound part or `@ USD` price
        # was completed as booking completes it: lookup-only and lot-gated like
        # every older spelling, so a trade at another cash price never matches
        # (w5/994, w5/995).
        open_base = _hash_base(date, open_costs, description, nfc_account)
        open_counter = f"opencosts\0{open_base}"
        seen[open_counter] = seen.get(open_counter, 0) + 1
        older.append((open_base, seen[open_counter]))
    if former_compound != exact:
        compound_base = _hash_base(date, former_compound, description, nfc_account)
        compound_counter = f"formercompound\0{compound_base}"
        seen[compound_counter] = seen.get(compound_counter, 0) + 1
        older.append((compound_base, seen[compound_counter]))
    if raw_labelled != exact:
        raw_base = _hash_base(date, raw_labelled, description, nfc_account)
        raw_counter = f"rawlabel\0{raw_base}"
        seen[raw_counter] = seen.get(raw_counter, 0) + 1
        older.append((raw_base, seen[raw_counter]))
    if unlabelled != exact:
        unlabelled_base = _hash_base(date, unlabelled, description, nfc_account)
        unlabelled_counter = f"unlabelled\0{unlabelled_base}"
        seen[unlabelled_counter] = seen.get(unlabelled_counter, 0) + 1
        older.append((unlabelled_base, seen[unlabelled_counter]))
    if blind != exact:
        # Written before the child account a parent-filed row posts to was part
        # of the id: lookup-only and content-checked like every older spelling,
        # so it matches the same child distribution and never another's (w5/912).
        blind_base = _hash_base(date, blind, description, nfc_account)
        blind_counter = f"blind\0{blind_base}"
        seen[blind_counter] = seen.get(blind_counter, 0) + 1
        older.append((blind_base, seen[blind_counter]))
    if undated != exact:
        # Written before the acquisition date an importer states was part of
        # the id: lookup-only and lot-gated like every older spelling, so it
        # matches the same lot and never a different dated one (w5/897).
        undated_base = _hash_base(date, undated, description, nfc_account)
        undated_counter = f"undated\0{undated_base}"
        seen[undated_counter] = seen.get(undated_counter, 0) + 1
        older.append((undated_base, seen[undated_counter]))
    per_base = _hash_base(date, per_only, description, nfc_account)
    # Numbered over every row sharing the per-only base, as the releases that
    # wrote it numbered it — including rows whose spelling did not change — so
    # a mixed export reproduces the stored occurrence.
    per_counter = f"per\0{per_base}"
    seen[per_counter] = seen.get(per_counter, 0) + 1
    if per_only != exact:
        # Written before a compound cost counted its total: lookup-only, and
        # lot-gated like every older spelling, so it matches the same lot
        # and never a different one (w5/742).
        older.append((per_base, seen[per_counter]))
    single = _digest_import_id(single_base, occurrence)

    payee = _frame(unicodedata.normalize("NFC", " ".join(str(raw_payee or "").upper().split())), framed)
    if payee and str(raw_narration or "").strip():
        base = _hash_base(date, exact, f"{payee}|{description}", nfc_account)
        paired_escaped = _hash_base(date, exact, f"{escaped_payee}|{escaped}", nfc_account)
        if paired_escaped != base:
            paired_counter = f"escaped-paired\\0{paired_escaped}"
            seen[paired_counter] = seen.get(paired_counter, 0) + 1
            older.append((paired_escaped, seen[paired_counter]))
        # Keyed apart from the narration-only counter, so a paired base can never
        # share an occurrence count with a narration that happens to contain `|`.
        counter = f"paired\0{base}"
        if exact != units_only:
            units_paired = _hash_base(date, units_only, f"{payee}|{description}", nfc_account)
            units_counter = f"paired-units\0{units_paired}"
            seen[units_counter] = seen.get(units_counter, 0) + 1
            older.append((units_paired, seen[units_counter]))
        if negative_zero != exact:
            negative_paired = _hash_base(date, negative_zero, f"{payee}|{description}", nfc_account)
            negative_paired_counter = f"paired-negzero\0{negative_paired}"
            seen[negative_paired_counter] = seen.get(negative_paired_counter, 0) + 1
            older.append((negative_paired, seen[negative_paired_counter]))
        if both_older not in (exact, former_compound, raw_labelled):
            both_paired = _hash_base(date, both_older, f"{payee}|{description}", nfc_account)
            both_paired_counter = f"paired-rawlabel-formercompound\0{both_paired}"
            seen[both_paired_counter] = seen.get(both_paired_counter, 0) + 1
            older.append((both_paired, seen[both_paired_counter]))
        if unlabelled_compound not in (exact, former_compound, unlabelled):
            empty_compound_paired = _hash_base(date, unlabelled_compound, f"{payee}|{description}", nfc_account)
            empty_compound_paired_counter = f"paired-unlabelled-formercompound\0{empty_compound_paired}"
            seen[empty_compound_paired_counter] = seen.get(empty_compound_paired_counter, 0) + 1
            older.append((empty_compound_paired, seen[empty_compound_paired_counter]))
        if open_costs != exact:
            open_paired = _hash_base(date, open_costs, f"{payee}|{description}", nfc_account)
            open_paired_counter = f"paired-opencosts\0{open_paired}"
            seen[open_paired_counter] = seen.get(open_paired_counter, 0) + 1
            older.append((open_paired, seen[open_paired_counter]))
        if former_compound != exact:
            compound_paired = _hash_base(date, former_compound, f"{payee}|{description}", nfc_account)
            compound_paired_counter = f"paired-formercompound\0{compound_paired}"
            seen[compound_paired_counter] = seen.get(compound_paired_counter, 0) + 1
            older.append((compound_paired, seen[compound_paired_counter]))
        if raw_labelled != exact:
            raw_paired = _hash_base(date, raw_labelled, f"{payee}|{description}", nfc_account)
            raw_paired_counter = f"paired-rawlabel\0{raw_paired}"
            seen[raw_paired_counter] = seen.get(raw_paired_counter, 0) + 1
            older.append((raw_paired, seen[raw_paired_counter]))
        if unlabelled != exact:
            unlabelled_paired = _hash_base(date, unlabelled, f"{payee}|{description}", nfc_account)
            unlabelled_paired_counter = f"paired-unlabelled\0{unlabelled_paired}"
            seen[unlabelled_paired_counter] = seen.get(unlabelled_paired_counter, 0) + 1
            older.append((unlabelled_paired, seen[unlabelled_paired_counter]))
        if blind != exact:
            blind_paired = _hash_base(date, blind, f"{payee}|{description}", nfc_account)
            blind_paired_counter = f"paired-blind\0{blind_paired}"
            seen[blind_paired_counter] = seen.get(blind_paired_counter, 0) + 1
            older.append((blind_paired, seen[blind_paired_counter]))
        if undated != exact:
            undated_paired = _hash_base(date, undated, f"{payee}|{description}", nfc_account)
            undated_paired_counter = f"paired-undated\0{undated_paired}"
            seen[undated_paired_counter] = seen.get(undated_paired_counter, 0) + 1
            older.append((undated_paired, seen[undated_paired_counter]))
        per_paired = _hash_base(date, per_only, f"{payee}|{description}", nfc_account)
        per_paired_counter = f"paired-per\0{per_paired}"
        seen[per_paired_counter] = seen.get(per_paired_counter, 0) + 1
        if per_only != exact:
            older.append((per_paired, seen[per_paired_counter]))
    else:
        # Numbered apart from payee-bearing rows. Releases that counted those
        # too wrote `single`, which stays one of the spellings to look for.
        base, counter = single_base, f"single\0{single_base}"
    seen[counter] = seen.get(counter, 0) + 1
    # Only the canonical id carries the prefix: every older spelling above
    # stays `csv:`, the only content-hash prefix a released bea ever wrote,
    # so a row imported before keeps matching under its stored id.
    canonical = _digest_import_id(base, seen[counter], prefix=prefix)
    inputs = dict.fromkeys([(base, seen[counter]), (single_base, occurrence), *older])
    return _HashedRow(
        canonical=canonical,
        base=base,
        group=single_base,
        narration_only=tuple(
            dict.fromkeys(
                [
                    *([canonical] if base == single_base else []),
                    single,
                    *(_digest_import_id(*spelled) for spelled in older),
                ]
            )
        ),
        payee=_match_text(entry.payee),
        narration=_match_text(entry.narration),
        date=entry.date,
        # The fingerprint's legs, lot included, so a claim's content check
        # compares like with like (w5/349).
        legs=_legs(entry, account),
        stems=tuple(
            (spelled.removesuffix(nfc_account), number)
            for spelled, number in inputs
            if spelled.endswith(f"|{nfc_account}")
        ),
    )


def _candidate_key(entry: Any, account: str) -> tuple[Any, ...]:
    """Date, who was paid, and source amounts: what may flag a possible duplicate.

    The amounts leave prices and lots out; `_twins` compares those. The payee
    names who was paid. A row with no payee — the documented
    one-description CSV mapping puts the bank text in `narration` — is named
    by its narration instead; otherwise every same-day same-amount row would
    collapse onto date + amount and `--duplicates skip` would drop real ones.
    """
    fingerprint = _fingerprint(entry, account)
    return fingerprint[0], fingerprint[1] or fingerprint[2], _blind_key(fingerprint[3])


def _narration_key(entry: Any, account: str) -> tuple[Any, ...]:
    fingerprint = _fingerprint(entry, account)
    return "narration", fingerprint[0], fingerprint[2], _blind_key(fingerprint[3])


def _index_twin(
    fingerprints: dict[tuple[Any, ...], list[Any]],
    entry: Any,
    account: str,
    *,
    ledger: bool,
    day: datetime.date | None = None,
    distinct: bool = False,
) -> None:
    """File an entry under who was paid, and a ledger entry also under its narration.

    Rows of one export that differ in whether they name a payee are rows the
    bank listed apart (w5/140), so only the ledger's entries meet across it.
    So are two that differ in whether they state a price (w1/741): an earlier
    row is filed as "listed", apart from the entries. A ledger entry with
    neither text is filed under its date and amounts alone too (`_blank_key`).
    `day` files the entry under that date instead of its own, still as itself.
    A `distinct` row of the import cannot be another row that has an ID of its
    own: it has one too, or it is asked about as something else.
    """
    keyed = entry if day is None else entry._replace(date=day)
    if not ledger:
        kind = "distinct" if distinct else "listed"
        fingerprints.setdefault((kind, *_candidate_key(keyed, account)), []).append(entry)
    else:
        fingerprints.setdefault(_candidate_key(keyed, account), []).append(entry)
        fingerprints.setdefault(_narration_key(keyed, account), []).append(entry)
        if not _match_text(entry.payee) and not _match_text(entry.narration):
            fingerprints.setdefault(_blank_key(keyed, account), []).append(entry)


def _blank_key(entry: Any, account: str) -> tuple[Any, ...]:
    """Date and source amounts: where a ledger entry with no payee and no narration is filed.

    Such an entry has no text to disagree with any row's. A mapping that
    dropped a tied narration booked a Wise statement's transfers blank, and
    the corrected re-import met them on no text and booked each again (w1/574).
    """
    fingerprint = _fingerprint(entry, account)
    return "blank", fingerprint[0], _blind_key(fingerprint[3])


def _purchase_day(entry: Any) -> datetime.date | None:
    """The OFX `DTUSER` purchase day an entry or row records apart from its date, if any.

    Only a date counts: another importer's `dtuser` text is not one to match on.
    """
    from bea_engine.ofx_importer import PURCHASE_DATE_META

    day = (entry.meta or {}).get(PURCHASE_DATE_META)
    return day if type(day) is datetime.date and day != entry.date else None


def _entries_like(
    fingerprints: dict[tuple[Any, ...], list[Any]],
    entry: Any,
    account: str,
    fingerprint: tuple[Any, ...],
    owners: dict[_Spot, int],
    index: int,
) -> list[Any]:
    """The ledger's entries of the row's day, text and source amounts, whatever they cost, the latest first."""
    by_narration = [
        found
        for found in fingerprints.get(_narration_key(entry, account), [])
        if owners.get(_spot(found), index) == index and (not fingerprint[1] or not _match_text(found.payee))
    ]
    blank = [
        found for found in fingerprints.get(_blank_key(entry, account), []) if owners.get(_spot(found), index) == index
    ]
    by_payee = fingerprints.get(_candidate_key(entry, account), [])
    return [*reversed(by_payee), *reversed(by_narration), *reversed(blank)]


def _near_twins(
    fingerprints: dict[tuple[Any, ...], list[Any]],
    rows: Mapping[int, tuple[Any, tuple[Any, ...]]],
    account: str,
    owners: dict[_Spot, int],
    settled: Collection[_Spot],
    balance_roots: Collection[str],
) -> dict[int, Any]:
    """The entry that each row may be with its cost or price rounded in another way, for rows that none agrees with.

    `rows` are those that no ID settles, each with its fingerprint. An entry
    answers one row: the one that its ID names, then one that agrees with it
    as written, then the nearest. So the second fill of an order, at a cent
    more for its 100 shares, is new beside the first one, and of three sales
    of a day two can be in the ledger (w1/811).
    """
    offers: dict[int, list[tuple[_Near, _Spot]]] = {}
    entries: dict[_Spot, Any] = {}
    as_written = _Near(False, Decimal(0))
    agreeing: set[int] = set()
    # Rows and entries that are equal in all that is compared here have one number, so that of a thousand equal
    # trades in a day one pair is judged, and not each of a million.
    kinds: dict[Any, int] = {}
    read: dict[_Spot, tuple[int, Sequence[_Leg], _Readings]] = {}
    judged: dict[tuple[int, int], tuple[bool, _Near | None]] = {}

    def kind(of: Any, *facts: Any) -> int:
        money = tuple((leg.account, leg.units) for leg in of.postings if _has_explicit_units(leg) and leg.cost is None)
        return kinds.setdefault((money, *facts), len(kinds))

    for index, (row, fingerprint) in rows.items():
        if _states_no_value(fingerprint[3]) or not (moves := _row_moves(row, account)):
            continue
        ours = kind(row, fingerprint[3], *moves)
        for found in _entries_like(fingerprints, row, account, fingerprint, owners, index):
            if (spot := _spot(found)) in settled:
                continue
            if spot not in read:
                legs, readings = _fingerprint(found, account)[3], _entry_readings(found, account)
                read[spot] = kind(found, legs, *map(tuple, readings)), legs, readings
            theirs, legs, readings = read[spot]
            if (ours, theirs) not in judged:
                agrees = _legs_agree(fingerprint[3], legs, booked=True)
                same_money = functools.partial(_pays_the_same, row, found, account, balance_roots)
                judged[ours, theirs] = (
                    agrees,
                    (as_written if agrees else _nearness(moves, readings, loosely=same_money)),
                )
            agrees, near = judged[ours, theirs]
            if agrees:
                agreeing.add(index)
            if near is not None:
                offers.setdefault(index, []).append((near, spot))
                entries[spot] = found
    if not offers.keys() - agreeing:
        return {}
    spots: dict[int, list[_Spot]] = {}
    for index, (row, fingerprint) in rows.items():
        if index not in offers:
            twins = _twins(fingerprints, row, account, fingerprint, owners, index)
            spots[index] = [spot for spot in map(_spot, twins) if spot not in settled]
    for index in sorted(offers, key=lambda index: (min(offers[index])[0], index)):
        # A row that agrees with an entry as written is not moved to one that is only near to it.
        nearest = sorted((near, at, spot) for at, (near, spot) in enumerate(offers[index]))
        spots[index] = [spot for near, _, spot in nearest if index not in agreeing or near == as_written]
    given = _paired_off(spots)
    return {index: entries[spot] for index, spot in given.items() if index not in agreeing}


def _paired_off(offers: Mapping[int, Sequence[_Spot]]) -> dict[int, _Spot]:
    """An entry for as many of the rows as can have one, and none of them for two rows.

    In the order of the rows each has the first one of its entries that is
    free. Where none is, a row before it that can have another one leaves it its own.
    """
    given: dict[int, _Spot] = {}
    holder: dict[_Spot, int] = {}
    settled: set[_Spot] = set()
    for start in offers:
        came: dict[_Spot, int] = {}
        waiting = deque([start])
        free: _Spot | None = None
        while waiting and free is None:
            index = waiting.popleft()
            for spot in offers[index]:
                if spot in came or spot in settled:
                    continue
                came[spot] = index
                if spot not in holder:
                    free = spot
                    break
                waiting.append(holder[spot])
        if free is None:
            # None of the rows that hold these can have another one, nor could they later.
            settled.update(came)
        while free is not None:
            index = came[free]
            before = given.get(index)
            given[index], holder[free] = free, index
            free = before
    return given


def _twins(
    fingerprints: dict[tuple[Any, ...], list[Any]],
    entry: Any,
    account: str,
    fingerprint: tuple[Any, ...],
    owners: dict[_Spot, int],
    index: int,
    identified: bool = False,
) -> list[Any]:
    """The entries sharing the row's candidate key whose lots agree with it, the latest first.

    An entry that agrees only but for a price or cost the row does not state
    comes after every one that agrees as written.

    Payee meets payee. When either side names none, narration meets
    narration: an entry keyed by its payee never met a one-description row
    of the same text, so a bank export of rows beancount-migrate had written
    as payee + statement text was booked again (w5/602). A ledger entry with
    neither text meets any row on its date and amounts, last (w1/574). An
    entry another row of this import owns by its id is that row's, not this
    one's twin. An `identified` row has an ID of its own, so an earlier row
    that has one too is another transaction: equal sales of one day were asked
    about, and `skip` lost all but the first (w1/758).
    """
    key = _candidate_key(entry, account)
    kinds = ("listed",) if identified else ("distinct", "listed")
    listed = [found for kind in kinds for found in reversed(fingerprints.get((kind, *key), []))]
    agreeing = [found for found in listed if _legs_agree(fingerprint[3], _fingerprint(found, account)[3])]
    valued: list[Any] = []
    for found in _entries_like(fingerprints, entry, account, fingerprint, owners, index):
        legs = _fingerprint(found, account)[3]
        if _legs_agree(fingerprint[3], legs):
            agreeing.append(found)
        elif _legs_agree(fingerprint[3], legs, booked=True):
            valued.append(found)
    return [*agreeing, *valued]


def _possible_twin(
    fingerprints: dict[tuple[Any, ...], list[Any]],
    entry: Any,
    account: str,
    fingerprint: tuple[Any, ...],
    owners: dict[_Spot, int],
    index: int,
    met: Collection[int],
    *,
    skip: Callable[[Any], bool],
    identified: bool = False,
) -> Any:
    """The latest of the row's `_twins` that `skip` lets stand, if any, and one no earlier row `met` first."""
    twins = _twins(fingerprints, entry, account, fingerprint, owners, index, identified)
    twins = [found for found in twins if not skip(found)]
    return next((found for found in twins if id(found) not in met), twins[0] if twins else None)


def _source_amounts(entry: Any, account: str) -> str:
    # `:f` keeps the digits as written and out of scientific notation, which
    # `str()` chooses below one millionth (`-5.0E-7`) — a spelling input refuses.
    return ", ".join(
        f"{p.units.number:f} {p.units.currency}{_open_part(p) or _lot_text(p)}"
        for p in _source_postings(entry, account)
    )


def _open_part(posting: Any) -> str | None:
    """A cost of which booking finds out one part, `{# 2400 USD}`, as it is written; None for any other.

    A sale takes any lot at such a cost, whatever its number says. The preview
    named the lot at 120 USD for 20 shares sold so (w1/803).
    """
    from beancount.core.number import MISSING

    cost = posting.cost
    per, total = getattr(cost, "number_per", None), getattr(cost, "number_total", None)
    if MISSING not in (per, total) or not isinstance(total if per is MISSING else per, Decimal):
        return None
    amounts = [_exact_amount(number, "").strip() if isinstance(number, Decimal) else "" for number in (per, total)]
    parts = [
        " ".join(filter(None, (amounts[0], "#", amounts[1], cost.currency if isinstance(cost.currency, str) else "")))
    ]
    parts += [cost.date.isoformat()] if cost.date else []
    parts += [f'"{cost.label}"'] if cost.label is not None else []
    return f" {{{', '.join(parts)}}}{_price_text(posting)}"


def _traceback(exc: BaseException) -> str:
    import traceback

    return "".join(traceback.format_exception(exc))
