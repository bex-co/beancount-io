"""Preview and apply entries extracted by configured Beangulp importers.

Extraction, deduplication, validation, and writes run in `bea-engine import`.
This module owns option parsing, remembered importer/CSV paths, preview display,
and apply/duplicate decisions that the customer types on the command line.
"""

from __future__ import annotations

import errno
import hashlib
import json
import os
import re
import shlex
import stat
import unicodedata
from collections.abc import Callable, Collection, Iterator, Sequence
from contextlib import contextmanager
from enum import StrEnum
from itertools import groupby
from pathlib import Path
from typing import TYPE_CHECKING, Annotated, Any, NamedTuple, TypeGuard

import typer

from cli import context, output
from cli.completion import fixed_values
from cli.config import config_dir
from cli.errors import BeaError, UsageError
from cli.paths import expand_path, held_descriptor, is_descriptor_path
from cli.utils import IntoPath, NonEmptyPath, atomic_write, exclusive_lock, inert_diff

if TYPE_CHECKING:
    # Imported where used at run time: the CSV mapper is not loaded for other imports.
    from cli.csv_mapper import CsvMapping, FirstTransaction, HeaderRecord, HeaderRow


class Duplicates(StrEnum):
    review = "review"
    skip = "skip"
    include = "include"


def _is_record(record: Path) -> bool:
    """Whether a memory record exists; one that cannot be probed reads as no memory."""
    try:
        return record.is_file()
    except OSError:
        return False


def _stored_spelling(file: Path) -> Path:
    """The resolved path, each name spelled the way its directory stores it.

    `resolve()` keeps the caller's spelling on a case- and
    normalization-insensitive volume (macOS's default), so `Books/main.bean`
    and `books/main.bean` named one ledger with two memories (w5/205). A name
    its directory does not list exactly is replaced by the one listed name that
    folds to it and is the same file; on a case-sensitive volume the typed
    name is listed, so two ledgers there never share a memory. The write
    lock's directory inode is not used: a memory has to outlive a remount.
    """
    resolved = file.resolve()
    spelled = Path(resolved.anchor)
    for part in resolved.parts[1:]:
        try:
            names = os.listdir(spelled)
        except OSError:
            names = [part]
        if part not in names:
            folded = unicodedata.normalize("NFD", part).casefold()
            matches = [name for name in names if unicodedata.normalize("NFD", name).casefold() == folded]
            try:
                if len(matches) == 1 and os.path.samefile(spelled / matches[0], spelled / part):
                    part = matches[0]
            except OSError:
                pass
        spelled /= part
    return spelled


def _record(file: Path, prefix: str, *, reading: bool = False) -> Path:
    """Where this root ledger's memory is kept, however its path is spelled.

    A record saved before w5/205 is keyed by the spelling that was typed; a
    read falls back to it until the next successful import rewrites the
    memory under the stored spelling.
    """
    directory = config_dir() / "importers"
    typed = file.resolve()
    record = directory / f"{prefix}{hashlib.sha256(str(_stored_spelling(typed)).encode()).hexdigest()}.json"
    if reading and not _is_record(record):
        legacy = directory / f"{prefix}{hashlib.sha256(str(typed).encode()).hexdigest()}.json"
        if _is_record(legacy):
            return legacy
    return record


def _config_record(file: Path, *, reading: bool = False) -> Path:
    return _record(file, "", reading=reading)


def _memory_unreadable(file: Path) -> str | None:
    """The note for an import-memory directory this user cannot search (w5/215).

    Memory is a convenience: an import that cannot read it runs on its flags
    or the header row, and remembers
    nothing, instead of stopping on the directory's permissions.
    """
    record = _csv_record(file)
    try:
        record.is_file()
        _config_record(file).is_file()
    except OSError as exc:
        return (
            f"Cannot read remembered import settings in {record.parent} ({exc.strerror or exc}); "
            "continuing without them, and this run is not remembered. "
            "Make that directory readable and writable to restore them."
        )
    return None


def _config_available(
    file: Path, notes: list[str], *, builtin: str = "--csv auto (the header row)"
) -> tuple[Path, str] | None:
    """The Python importer this ledger already selects, if it selects one.

    A remembered path whose file was moved or deleted selects nothing: it is
    named in `notes` and the data-only fallbacks apply (w5/141). `builtin` is
    what a refusal offers to read the export with in place of an importer.
    """
    record = _config_record(file, reading=True)
    if _is_record(record):
        try:
            # Bytes: invalid UTF-8 is a corrupt record, which `read_text`
            # raised as a pathless codec error that blocked the import (w5/820).
            text = record.read_bytes()
        except OSError as exc:
            # Unreadable is not corrupt: it may still name the importer this
            # ledger relies on, so it is not guessed past (w5/215). But it is
            # named, with remedies that work for a CSV too (w5/592).
            raise UsageError(
                f"Cannot read the remembered importer record {record} ({exc.strerror or type(exc).__name__}). "
                "Make it readable, or delete it to forget the importer; or choose for this run with "
                f"--config FILE (a Python importer) or {builtin}."
            ) from exc
        explicitly_selected = False
        try:
            settings = json.loads(text.decode("utf-8"))
            remembered: Path | None = Path(settings["config"])
            explicitly_selected = settings.get("explicitly_selected") is True
        except (ValueError, KeyError, TypeError, RecursionError):
            # Corrupt memory selects nothing, as a moved importer does: stale
            # local state must not block an import (w1/105, w5/592).
            remembered = None
            corrupt = (
                f"The remembered importer record {record} is not valid; ignoring it. "
                "Pass --config FILE to select a Python importer again."
            )
            if corrupt not in notes:
                notes.append(corrupt)
        if remembered is not None and is_descriptor_path(remembered):
            # Records written before descriptors stopped being remembered
            # still hold them; never opened (w5/792).
            stale = (
                f"The remembered importer {remembered} names a file descriptor, not a file; ignoring it. "
                "Pass --config FILE to select a Python importer again."
            )
            if stale not in notes:
                notes.append(stale)
        elif remembered is not None:
            if not remembered.is_file():
                reason = "is missing"
            elif not explicitly_selected:
                reason = "was saved without a record of explicit selection"
            else:
                return remembered, "remembered"
            note = _ignored_importer(remembered, reason)
            if note not in notes:
                notes.append(note)
    return None


def _ignored_importer(importer: Path, reason: str = "is missing") -> str:
    return f"The remembered importer {importer} {reason}; ignoring it. Pass --config FILE to select it again."


def _config_path(
    file: Path,
    supplied: Path | None,
    notes: list[str],
    *,
    source: Path,
    account: str | None,
    delimiter: str | None = None,
    encoding: str = "utf-8",
    skip: int = 0,
) -> tuple[Path, str]:
    if supplied is not None:
        return expand_path(supplied, "--config").resolve(), "--config"
    available = _config_available(file, notes)
    if available is not None:
        return available
    raise UsageError(
        "Choose a Python importer with --config FILE. "
        "Use a trusted file; the selected path is remembered for this ledger. "
        + _unread_header_hint(source, account, delimiter=delimiter, encoding=encoding, skip=skip),
        details=notes,
    )


def _unread_header_hint(
    source: Path, account: str | None, *, delimiter: str | None, encoding: str, skip: int = 0
) -> str:
    """The `--csv` command for an export bea found no columns in, from what was typed and read.

    A fixed `--account Assets:Checking` and `Date,Amount,Description` sent a
    pasted command's savings rows into checking, on columns no file had
    (w5/470). The typed account is kept, and the header bea read is listed.
    """
    from cli.csv_mapper import (
        detect_delimiter,
        direction_word_columns,
        find_header_record,
        first_transaction,
        read_header,
        shown_header,
    )

    # A QIF, OFX, MT940, HTML, JSON or PDF file's first line is no column
    # list: it was read as "its columns" (w5/627, w1/593).
    not_csv = _not_csv(source)
    if not_csv is not None:
        return not_csv
    try:
        headers = read_header(source, delimiter=delimiter, encoding=encoding, skip=skip)
        used = delimiter if delimiter is not None else detect_delimiter(source, encoding=encoding, skip=skip)
    except UsageError:
        headers, used = None, ","
    # Before the one-column advice: that column can be a quoted title above the header (w1/747).
    found = find_header_record(source, delimiter=delimiter, encoding=encoding, skip=skip)
    if found is not None and (found.skip, found.delimiter) != (skip, used):
        where, keys = _header_reading(found, "")
        lead = f"{where[:1].upper()}{where[1:]} of {source.name} looks like the header row."
        if found.reads:
            return f"{lead} Pass --csv {_start_spec(found, keys, skip)} to start there."
        # No mapping reads off it, so a bare skip= would be refused again (w1/609).
        shown = ", ".join(shown_header(cell) for cell in found.cells)
        directions = direction_word_columns(source, delimiter=found.delimiter, encoding=encoding, skip=found.skip)
        return f"{lead} Its columns are: {shown}. " + _name_them(
            found.cells, account, keys=keys, skip=found.skip, directions=directions
        )
    unsplit = _unsplit_header(headers, used)
    if unsplit is not None:
        return (
            f"{source.name}'s header was read as one column ({unsplit[0]!r}) with delimiter "
            f"{_display_delimiter(used)}, but it looks {_SEPARATOR_NAMES[unsplit[1]]}-separated: pass --delimiter "
            f"{_display_delimiter(unsplit[1])}, or omit --delimiter so bea detects it."
        )
    transaction = first_transaction(source, delimiter=used, encoding=encoding, skip=skip, account=account)
    if transaction is not None:
        # Not "its columns": they are the first row's values, and naming them
        # read that row as the header and never imported it (w1/540).
        return _no_header_advice(transaction, account, name=source.name)
    # Headers print escaped: anything normalization left unprintable must
    # still be visible enough to type back or report (w5/716).
    shown = ", ".join(shown_header(header) for header in headers) if headers else ""
    columns = f" Its columns are: {shown}." if headers and len(headers) > 1 else ""
    lead = f"For a CSV export whose header row bea could not read, map the columns directly.{columns}"
    return f"{lead} {_name_them(headers, account, skip=skip)}"


def _header_reading(found: HeaderRecord, keys: str) -> tuple[str, str]:
    """The line of a header row the search found, and the `keys` its `--csv` line carries beside `skip=`.

    Both name the separator only when a run with that `skip=` would detect another one.
    """
    if found.detected:
        return f"line {found.line}", keys
    return (
        f"read as {_SEPARATOR_NAMES[found.delimiter]}-separated, line {found.line}",
        ",".join(filter(None, (keys, f"delimiter={_SEPARATOR_NAMES[found.delimiter]}"))),
    )


def _start_spec(found: HeaderRecord, keys: str, skip: int) -> str:
    """The `--csv` value that starts the header at a record the search found, in place of a typed `skip`."""
    return _keyed_spec("", keys, found.skip if found.skip or skip else None)


def _name_them(
    headers: list[str] | None,
    account: str | None,
    *,
    keys: str = "",
    skip: int = 0,
    directions: Collection[str] = (),
) -> str:
    """The `--csv` line a header refusal ends with: the columns the header names, `COLUMN` in the rest.

    Read the way the import reads the header (`refusal_roles`), with
    `directions` (`direction_word_columns`) kept out of the text roles. The
    line carries the typed `keys` (`_reading_keys`), and for a header further
    down the `skip=` that reaches it, found or typed (w1/609).
    """
    from cli.csv_mapper import names_amount, refusal_roles

    target = f"--account {shlex.quote(account) if account else 'ACCOUNT'}"
    roles = refusal_roles(headers, directions)
    spec = _keyed_spec(",".join(f"{role}={column}" for role, column in roles.items()), keys, skip or None)
    if "debit" in roles:
        return f"Money out and in are separate columns, so name them with --csv {spec} {target}."
    line = f"Name them with --csv {spec} {target}."
    if roles["amount"] == "COLUMN" and not names_amount(headers):
        line += (
            " When money out and in are separate columns, map them with debit=COLUMN,credit=COLUMN in place of "
            "amount=COLUMN."
        )
    return line


def _no_header_advice(
    transaction: FirstTransaction, account: str | None, *, name: str, keys: str = "", skip: int = 0
) -> str:
    """That a file has no header row, its first line being a transaction, and the positional `--csv` reading it."""
    from cli.csv_mapper import shown_header

    shown = ", ".join(shown_header(cell) for cell in transaction.cells)
    if keys and "debit=" in transaction.example:
        # The two columns already say which way the money goes, and `sign=ledger` would turn it around.
        keys = _strip_spec_keys(keys, {"sign"})
    advice = (
        f"{name} looks like it has no header row, since line {transaction.line} ({shown}) reads as a transaction, "
        "not as column names. Map its columns by position, counting from 1: "
        f"--csv {_keyed_spec(transaction.example, keys, skip or None)} "
        f"--account {shlex.quote(account) if account else 'ACCOUNT'}."
    )
    amount_n, narration_n = bool(transaction.amounts), transaction.narration is None
    if amount_n:
        # Several columns hold numbers and none is plainly the amount: named,
        # an account number or a balance would be written as every row's
        # amount with exit 0 (w1/581).
        *rest, last = (str(position) for position in transaction.amounts)
        where = f"columns {', '.join(rest)} and {last}" if rest else f"column {last}"
        advice += (
            f" Replace {'amount=N' if narration_n else 'N'} with the position of the amount column, which bea does "
            f"not guess: numbers stand in {where}."
        )
    advice += transaction.check
    if narration_n:
        advice += f" Replace {'narration=N' if amount_n else 'N'} with the position of the description column."
    if amount_n and not transaction.check:
        advice += " When money out and in are separate columns, map them with debit=N,credit=N in place of amount=N."
    return advice


def _refuse_value_named(
    source: Path, spec: str, mapping: CsvMapping, transaction: FirstTransaction, account: str | None
) -> None:
    """Refuse a mapping whose columns are the cells of a first line that reads as a transaction (w1/540).

    Following the old advice named the first row's values as columns: that
    row was read as the header, and every row but it was written, with exit
    0. The positional line names the same cells by where they stand.
    """
    from cli.csv_mapper import split_spec

    cells = transaction.cells
    named = {
        role: column
        for role, column in mapping.columns.items()
        # A constant `currency=EUR` is no column at all.
        if not (role == "currency" and column not in cells)
    }
    if not named or any(column not in cells for column in named.values()):
        return
    parts = []
    for part in split_spec(spec):
        role = part.partition("=")[0].strip()
        parts.append(f"{role}={cells.index(named[role]) + 1}" if role in named else part.strip())
    positional = ",".join(["header=none", *parts])
    raise UsageError(
        f"--csv names its columns by the cells of line {transaction.line} of {source.name}, but that line reads as "
        "a transaction, not as a header row: read as the header, it would never be imported. Map the columns by "
        f"position instead: --csv {_shell_spec(positional)} "
        f"--account {shlex.quote(account) if account else 'ACCOUNT'}. Nothing was written."
    )


def _refuse_header_row(source: Path, spec: str, header: HeaderRow, account: str) -> None:
    """Refuse `header=none` on a file whose first line is its header row (w1/554), the mirror of the refusal above.

    Read as a transaction, the header's `Date` was refused with advice to
    pass --date-format, and the format given was refused in turn. Both ways
    that read the file are given: the columns named by the header, and the
    positions kept with the header skipped.
    """
    from cli.csv_mapper import shown_header

    shown = ", ".join(shown_header(cell) for cell in header.cells)
    account_flag = f"--account {shlex.quote(account)}"
    skipped = f"--csv {_shell_spec(_strip_spec_keys(spec, {'skip'}) + f',skip={header.skip}')} {account_flag}"
    ways = (
        f"Keep the positions and skip that line: {skipped}."
        if header.named is None
        else f"Name the columns by it: --csv {_shell_spec(header.named)} {account_flag}, or keep the positions "
        f"and skip that line: {skipped}."
    )
    raise UsageError(
        f"{source.name} has a header row: line {header.line} ({shown}) names its columns, but --csv header=none "
        f"reads it as the first transaction. {ways} Nothing was written."
    )


def _not_csv(source: Path) -> str | None:
    """What an export is and what reads it, when its first non-blank line says it is not CSV at all.

    QIF, OFX and XML were named first (w5/627, w5/846). An MT940 statement,
    an HTML page saved as `.xls`, a JSON export and a PDF were still read as
    a CSV whose one column was that line: "Its columns are: :20:STARTUMSE",
    or a mapping the file "lacks", none of which could work (w1/593). The
    raw line decides, not the cells a delimiter made of it.
    """
    try:
        with source.open("rb") as stream:
            head = stream.read(_NOT_CSV_HEAD)
    except OSError:
        return None
    text = head.decode("utf-8", errors="replace").lstrip("\ufeff")
    first = next((line.strip() for line in text.splitlines() if line.strip()), "")
    found = next(((kind, remedy) for kind, pattern, remedy in _NOT_CSV_KINDS if pattern.match(first)), None)
    if found is None:
        return None
    kind, remedy = found
    if kind == "an XML file" and _looks_like_ofx(source):
        return (
            f"{source.name} looks like an OFX file, not a CSV export, so it has no columns to map: "
            "import it without --csv."
        )
    return f"{source.name} looks like {kind}, not a CSV export, so it has no columns to map: {remedy}."


def _refuse_not_csv(source: Path) -> None:
    """Refuse an export that is not CSV under `--csv`, as the no-mapping path already does."""
    refusal = _not_csv(source)
    if refusal is not None:
        raise UsageError(refusal)


#: How much of an export is read to find its first non-blank line.
_NOT_CSV_HEAD = 65536

#: The way past an export that is not CSV, after its kind's own first step.
_PYTHON_IMPORTER = "use a Python importer that reads it (--config FILE)"

#: The first line of an export that is not CSV at all, what it is, and what
#: reads it. OFX 1's SGML header and OFX 2's root count as XML here: a bare
#: XML declaration is not OFX (Camt.053 is XML too), so `_not_csv` asks
#: `_looks_like_ofx` first, and the OFX remedy never loops on Camt.053.
#: MT940 opens with its `:20:` field or a SWIFT `{1:` block. JSON opens with
#: an array or object followed by a character JSON allows there, so a header
#: cell such as `[Date]` stays CSV.
_NOT_CSV_KINDS: tuple[tuple[str, re.Pattern[str], str], ...] = (
    ("a QIF file", re.compile(r"!(?:Type|Account|Option)\b", re.IGNORECASE), "use a Python importer that reads it"),
    ("an XML file", re.compile(r"OFXHEADER:|<\?xml|<OFX>", re.IGNORECASE), "use a Python importer that reads it"),
    (
        "an MT940 statement",
        re.compile(r":20:|\{1:"),
        f"export the statement from the bank as CSV instead, or {_PYTHON_IMPORTER}",
    ),
    (
        "an HTML page",
        re.compile(r"<!DOCTYPE\s+html|<html\b|<table\b", re.IGNORECASE),
        "open it in a spreadsheet and save it as CSV UTF-8, export the statement from the bank as CSV instead, "
        f"or {_PYTHON_IMPORTER}",
    ),
    (
        "a JSON file",
        re.compile(r"\[\s*(?:[\[{\"\]]|$)|\{\s*(?:[\"}]|$)"),
        f"export the transactions as CSV instead, or {_PYTHON_IMPORTER}",
    ),
    (
        "a PDF document",
        re.compile(r"%PDF-"),
        f"export the statement from the bank as CSV instead, or {_PYTHON_IMPORTER}",
    ),
)

#: OFX by extension, and OFX by content: the SGML header block or the root
#: tag. A bare XML declaration is not enough — Camt.053 is XML too.
_OFX_SUFFIXES = (".ofx", ".qfx")
_OFX_MARKERS = re.compile(rb"OFXHEADER:|<OFX[\s>]", re.IGNORECASE)

#: The tags that make up an OFX source-account identity, as the engine's
#: single-account scan reads them: every `<ACCTID>` (upstream `find_acctids`'
#: pattern, case-insensitive because the soup parser lowercases tags, so a
#: mixed-case account still parses) and the `<BANKID>` of its account
#: aggregate. Two banks can issue the same account number, so the number
#: alone is not the account (w5/1031). Card statements carry no BANKID. The
#: memory key matches the engine's view on purpose.
_OFX_ACCOUNT_TAGS = re.compile(
    rb"<(/?)(BANKACCTFROM|BANKACCTTO|CCACCTFROM|CCACCTTO|BANKID|ACCTID)>([^<]*)", re.IGNORECASE
)


def _looks_like_ofx(source: Path) -> bool:
    """Whether the export is OFX by its suffix or by its opening bytes."""
    if source.suffix.lower() in _OFX_SUFFIXES:
        return True
    try:
        with source.open("rb") as stream:
            head = stream.read(4096)
    except OSError:
        return False
    return _OFX_MARKERS.search(head) is not None


#: An OFX source account: (BANKID or None for a card statement, ACCTID).
OfxIdentity = tuple[str | None, str]


def _ofx_identities(source: Path) -> list[OfxIdentity]:
    """The file's distinct source-account identities, in order, for the memory key.

    Each `<ACCTID>` pairs with the `<BANKID>` read since its account
    aggregate opened (the spec orders BANKID first); an aggregate boundary
    or a consumed ACCTID clears it, so one statement's bank never leaks
    into the next. Empty account ids are dropped, as before.
    """
    try:
        raw = source.read_bytes()
    except OSError:
        return []
    identities: list[OfxIdentity] = []
    bankid: str | None = None
    # A transfer's recipient aggregate is not a source account (w5/1069);
    # the engine's `_source_accounts` skips it the same way.
    recipient = False
    for match in _OFX_ACCOUNT_TAGS.finditer(raw):
        tag = match.group(2).upper()
        value = match.group(3).decode("ascii", errors="replace").strip()
        if tag not in (b"BANKID", b"ACCTID"):
            bankid = None
            recipient = tag.endswith(b"ACCTTO") and not match.group(1)
        elif recipient:
            continue
        elif match.group(1):
            continue  # OFX 2's `</BANKID>` closes the element, not the aggregate.
        elif tag == b"BANKID":
            bankid = value or None
        else:
            if value:
                identities.append((bankid, value))
            bankid = None
    return list(dict.fromkeys(identities))


def _ofx_label(identity: OfxIdentity) -> str:
    """How a source account is named to the user: the number, and its bank when known."""
    bankid, acctid = identity
    return acctid if bankid is None else f"{acctid} at bank {bankid}"


_SEPARATOR_NAMES = {",": "comma", ";": "semicolon", "\t": "tab", "|": "pipe"}


def _unsplit_header(headers: list[str] | None, used: str) -> tuple[str, str] | None:
    """A one-cell header and the separator splitting it into the most cells, when the one in force did not (w5/622).

    The first separator present was named, so `Date;Payee, Name;Amount` was
    called comma-separated and the advice failed when followed (w5/845).
    """
    import csv

    single = headers[0] if headers and len(headers) == 1 else None
    if single is None:
        return None
    best, cells = None, 1
    for sep in _SEPARATOR_NAMES:
        if sep == used:
            continue
        try:
            count = len(next(csv.reader([single], delimiter=sep, strict=True), []))
        except csv.Error:
            continue
        if count > cells:
            best, cells = sep, count
    return (single, best) if best is not None else None


def _display_delimiter(delim: str) -> str:
    """The `--csv delimiter=` spelling for an effective delimiter."""
    return {"\t": "tab"}.get(delim, f"'{delim}'")


def _check_delimiter_conflict(flag: str | None, key: str | None) -> None:
    """`--delimiter` and `--csv delimiter=` must agree when both are set."""
    if flag is not None and key is not None and flag != key:
        raise UsageError(
            f"--delimiter {_display_delimiter(flag)} disagrees with "
            f"--csv delimiter={_display_delimiter(key)}; pass only one."
        )


def _strip_spec_keys(spec: str, keys: set[str]) -> str:
    """A `--csv` spec without its `key=` control parts (delimiter/encoding/decimal/skip/sign)."""
    from cli.csv_mapper import split_spec

    return ",".join(part for part in split_spec(spec) if part.partition("=")[0].strip() not in keys)


def _spec_with(spec: str, keys: dict[str, str]) -> str:
    """A `--csv` spec with `keys` in place of any it has."""
    return ",".join([_strip_spec_keys(spec, set(keys)), *(f"{key}={value}" for key, value in keys.items())])


def _mapping_keys(spec: CsvMapping) -> dict[str, str]:
    """The keys of a `--csv` spec that belong in a remembered mapping, spelled one way.

    `sign=` belongs to one file, and `delimiter=` has a field of its own.
    """
    keys = {
        "encoding": spec.encoding,
        "decimal": spec.decimal,
        "skip": spec.skip,
        "header": "none" if spec.headerless else None,
    }
    return {key: str(value) for key, value in keys.items() if value is not None}


def _with_typed_keys(mapping: str, typed: CsvMapping | None) -> tuple[str, str | None]:
    """The remembered mapping as `--csv` keys typed alone leave it, and the change as its note names it.

    They are kept as a whole mapping keeps them. Applied to the run and lost,
    `decimal=comma` previewed -1234 EUR and the flag-free `--apply` that
    followed wrote -1.234 EUR (w1/746).
    """
    from cli.csv_mapper import parse_mapping

    if typed is None:
        return mapping, None
    try:
        held = _mapping_keys(parse_mapping(mapping))
    except UsageError:
        return mapping, None  # The import refuses a mapping it cannot read.
    changed = {key: value for key, value in _mapping_keys(typed).items() if held.get(key) != value}
    if not changed:
        return mapping, None
    now = ",".join(f"{key}={value}" for key, value in changed.items())
    was = ",".join(f"{key}={held[key]}" for key in changed if key in held)
    return _spec_with(mapping, changed), f"--csv {now}{f' (was {was})' if was else ''}"


def _shell_spec(spec: str) -> str:
    """A `--csv` spec as it is typed in a shell, so the echoed line pastes back.

    Bank headers such as "Posting Date" carry spaces. A `delimiter=` is spelled
    anew: typed, its `;` reached bea with the shell's quotes gone, and echoed
    bare it would end the command. A comma is a word, as it separates the parts.
    """
    from cli.csv_mapper import parse_mapping, split_spec

    def delimiter(part: str) -> str:
        used = parse_mapping(part).delimiter or ","
        return f"delimiter={'comma' if used == ',' else _display_delimiter(used)}"

    runs = groupby(split_spec(spec), key=lambda part: part.partition("=")[0].strip() == "delimiter")
    return ",".join(
        ",".join(map(delimiter, parts)) if delimits else shlex.quote(",".join(parts)) for delimits, parts in runs
    )


def _reading_keys(spec: str) -> str:
    """The `encoding=`, `sign=`, `decimal=` and `delimiter=` parts typed in a `--csv` spec.

    `skip=` is not among them: a refusal may print the one that reaches the
    header in place of the one typed.
    """
    from cli.csv_mapper import split_spec

    names = {"encoding", "sign", "decimal", "delimiter"}
    return ",".join(part.strip(" ") for part in split_spec(spec) if part.partition("=")[0].strip() in names)


def _keyed_spec(spec: str, keys: str, skip: int | None) -> str:
    """A `--csv` value a refusal prints: `spec` with the typed `keys` (`_reading_keys`) and `skip=`, for a shell.

    Every line printed before a mapping is read goes through here. Without
    the keys, following one looped back to the encoding refusal, or previewed
    each amount with the wrong sign or 1000 times too small (w1/646).
    """
    return _shell_spec(",".join(filter(None, (spec, keys, "" if skip is None else f"skip={skip}"))))


def _identical_ambiguity(ambiguity: str) -> str | None:
    """The header name, when every claimant for a role spells it the same.

    Ambiguities print as `role (First, Second)`; identical spellings mean a
    duplicated header, where the usual example would name the duplicate back.
    """
    inside = ambiguity.split("(", 1)[1].rsplit(")", 1)[0].split(", ")
    return inside[0] if len(set(inside)) == 1 else None


def _inferred_mapping(
    source: Path,
    *,
    explicit: bool,
    notes: list[str],
    delimiter: str | None = None,
    encoding: str = "utf-8",
    account: str | None = None,
    keys: str = "",
    skip: int = 0,
    headerless: bool = False,
) -> str | None:
    """A `--csv` spec read off the export's header row.

    `--csv auto` fails for any unreadable header. The automatic attempt falls
    back to Python importers only when no columns were recognized at all.
    A file with no header row (`headerless`, or a first line that reads as a
    transaction) has no names to read: positions are offered, never guessed
    into a write. `keys` (`_reading_keys`) are what was typed beside no
    column: each `--csv` line a refusal or note prints carries them.
    """
    from cli.csv_mapper import (
        detect_delimiter,
        direction_word_columns,
        find_header_record,
        first_transaction,
        infer_mapping,
        parse_mapping,
        read_header,
        shown_header,
    )

    ledger_sign = bool(keys) and parse_mapping(keys).sign == "ledger"
    if headerless:
        used = delimiter if delimiter is not None else detect_delimiter(source, encoding=encoding, skip=skip)
        transaction = first_transaction(
            source, delimiter=used, encoding=encoding, skip=skip, account=account, ledger_sign=ledger_sign
        )
        shown = shlex.quote(account) if account else "ACCOUNT"
        raise UsageError(
            "--csv header=none names no columns, and bea does not guess their positions. "
            + (
                _no_header_advice(transaction, account, name=source.name, keys=keys, skip=skip)
                if transaction is not None
                else "Name each column by its position, counting from 1, as in "
                f"--csv {_keyed_spec('header=none,date=1,amount=2,narration=3', keys, skip or None)} "
                f"--account {shown}."
            ),
            details=notes,
        )
    if not explicit and _not_csv(source) is not None:
        # No header to read: the importer refusal says what the file is,
        # where reading it reported a PDF's bytes as a CSV encoding (w1/593).
        return None
    headers = read_header(source, delimiter=delimiter, encoding=encoding, skip=skip)
    directions = direction_word_columns(source, delimiter=delimiter, encoding=encoding, skip=skip)
    inferred = infer_mapping(headers, directions)
    if inferred is not None and inferred.ambiguities:
        identical = {
            name for ambiguity in inferred.ambiguities if (name := _identical_ambiguity(ambiguity)) is not None
        }
        if identical:
            # An example would name the duplicate back: only renaming unblocks it.
            quoted = ", ".join(f"'{name}'" for name in sorted(identical))
            notes.append(
                f"Several columns could be {', '.join(inferred.ambiguities)}; none was chosen. "
                f"Columns {quoted} appear more than once in the header; rename the duplicates so each "
                "mapped column is unique."
            )
        else:
            # No trailing period: the example pastes back verbatim.
            notes.append(
                f"Several columns could be {', '.join(inferred.ambiguities)}; none was chosen. "
                f"For example: --csv {_keyed_spec(inferred.example, keys, skip or None)}"
            )
    if inferred is None or inferred.spec is None:
        if inferred is None and not explicit:
            return None
        # Escaped like the unread-header hint: a control character in a
        # header must print visibly (w5/716).
        columns = ", ".join(shown_header(header) for header in headers) if headers else "(none)"
        used = delimiter if delimiter is not None else detect_delimiter(source, encoding=encoding, skip=skip)
        clause = f" (delimiter {_display_delimiter(used)})" if used != "," else ""
        found = find_header_record(source, delimiter=delimiter, encoding=encoding, skip=skip)
        if found is not None and (found.skip, found.delimiter) != (skip, used):
            where, keys = _header_reading(found, keys)
            lead = (
                f"Cannot read a column mapping from line {skip + 1} of {source.name}: {where} looks like the header "
                "row."
            )
            if found.reads:
                raise UsageError(f"{lead} Pass --csv {_start_spec(found, keys, skip)} to start there.", details=notes)
            # No mapping reads off it, so a bare skip= would be refused again (w1/609).
            shown = ", ".join(shown_header(cell) for cell in found.cells)
            clause = f" (delimiter {_display_delimiter(found.delimiter)})" if found.delimiter != "," else ""
            above = direction_word_columns(source, delimiter=found.delimiter, encoding=encoding, skip=found.skip)
            raise UsageError(
                f"{lead} Its columns are: {shown}{clause}. "
                + _name_them(found.cells, account, keys=keys, skip=found.skip, directions=above),
                details=notes,
            )
        transaction = first_transaction(
            source, delimiter=used, encoding=encoding, skip=skip, account=account, ledger_sign=ledger_sign
        )
        if transaction is not None:
            raise UsageError(
                f"Cannot read a column mapping from {source.name}: "
                + _no_header_advice(transaction, account, name="it", keys=keys, skip=skip),
                details=notes,
            )
        unsplit = _unsplit_header(headers, used)
        if unsplit is not None:
            # Every separator, a comma under a forced `;` too: the mapping
            # suggested instead failed the same way when followed (w5/622).
            single, other = unsplit
            raise UsageError(
                f"Cannot read a column mapping from the header row of {source.name}. "
                f"The file looks {_SEPARATOR_NAMES[other]}-separated but was read as one column ({single!r}) "
                f"with delimiter {_display_delimiter(used)}. "
                f"Pass --delimiter {_display_delimiter(other)} — or omit the override so bea can detect it.",
                details=notes,
            )
        # The columns this file has, never ones it lacks, and the account
        # that was typed: the fixed `Date,Amount,Description` failed when
        # pasted (w5/612), as w5/470 found for the no-importer refusal.
        raise UsageError(
            f"Cannot read a column mapping from the header row of {source.name}. "
            f"Its columns are: {columns}{clause}. "
            + _name_them(headers, account, keys=keys, skip=skip, directions=directions),
            details=notes,
        )
    _refuse_textless(
        source,
        inferred.spec,
        directions,
        account=account,
        notes=notes,
        delimiter=delimiter,
        encoding=encoding,
        keys=keys,
        skip=skip,
    )
    return inferred.spec


def _refuse_textless(
    source: Path,
    spec: str,
    directions: frozenset[str],
    *,
    account: str | None,
    notes: list[str],
    delimiter: str | None,
    encoding: str,
    keys: str,
    skip: int,
) -> None:
    """Refuse a mapping read off the header whose only text is a payee that rows leave blank (w1/616).

    NAB fills `Merchant Name` for card purchases only, and its description,
    under a name bea did not read, never reached the ledger: every other row
    was written with no payee and no narration, with exit 0, and two transfers
    of one amount on one day were offered as each other's duplicates. Refused
    while an unmapped column holds text on those rows; with none, the file has
    no text for them, and the import's note counts them.
    """
    from cli.csv_mapper import parse_mapping, shown_header, textless_rows

    columns = parse_mapping(spec).columns
    if "payee" not in columns or "narration" in columns:
        return
    found = textless_rows(source, columns, ignore=directions, delimiter=delimiter, encoding=encoding, skip=skip)
    if not found.count or not found.columns:
        return
    named = [repr(shown_header(column)) for column in found.columns]
    holding = (
        f"Column {named[0]} holds their text"
        if len(named) == 1
        else f"Columns {', '.join(named[:-1])} and {named[-1]} hold their text; map the one that describes each row"
    )
    line = _keyed_spec(f"{spec},{found.narration}", keys, skip or None)
    raise UsageError(
        f"The column mapping read from the header row of {source.name} has no narration, and {found.count} of "
        f"{found.rows} rows leave its payee column {shown_header(columns['payee'])!r} blank, so they would be "
        f"written with no payee and no narration. {holding}: --csv {line} "
        f"--account {shlex.quote(account) if account else 'ACCOUNT'}. Nothing was written.",
        details=notes,
    )


@contextmanager
def _memory_lock(record: Path) -> Iterator[None]:
    """Hold the lock every rewrite of an import-memory record takes, creating the directory it is in.

    Imports run side by side each add an entry; without the lock the later
    replace drops the earlier one, and a shared header then looks like it
    belongs to a single account (w5/214). The record to read is chosen under
    the lock: a legacy one stops applying once a concurrent writer has saved
    the memory under the stored spelling. The lock file sits beside the
    directory, which holds nothing but records.
    """
    record.parent.mkdir(parents=True, exist_ok=True)
    with exclusive_lock(record.parent.with_name(f"{record.parent.name}.lock")):
        yield


def _config_settings(file: Path) -> dict[str, Any]:
    """The importer record as stored, or {} when it is absent or corrupt."""
    try:
        settings = json.loads(_config_record(file, reading=True).read_bytes())
    except (OSError, ValueError, RecursionError):
        return {}
    return settings if isinstance(settings, dict) else {}


def _undecided(file: Path) -> list[str]:
    """The header rows whose column mapping may be an older choice than this ledger's importer.

    Through 0.5.0 a `--config` run saved the importer's path and nothing about
    the file it read, so beside such a record no mapping says which of the two
    was chosen last (w1/745). The list is made when this version first rewrites
    that record, and an explicit `--csv` or `--config` takes its header row out.
    An older bea that saves the path again drops the list, and with it every
    answer it may have outdated.
    """
    from cli.csv_mapper import header_signature

    if not _is_record(_config_record(file, reading=True)):
        return []
    stored = _config_settings(file).get("undecided")
    if isinstance(stored, list):
        return [signature for signature in stored if isinstance(signature, str)]
    mapped = (
        header_signature(entry["headers"])
        for entry in _stored_sources(_csv_record(file, reading=True))
        if isinstance(entry.get("mapping"), str)
    )
    return list(dict.fromkeys(signature for signature in mapped if signature is not None))


def _undecided_note(file: Path, entry: dict[str, Any]) -> str | None:
    """What a run that took a mapping says when the ledger's importer may have been chosen after it."""
    from cli.csv_mapper import header_signature

    if header_signature(entry["headers"]) not in _undecided(file):
        return None
    try:
        _config_available(file, [])
    except UsageError as exc:
        return str(exc)  # A record this user cannot read; the mapping does not need it.
    # Named whether or not it was confirmed: releases through 0.5.0 saved the path alone.
    importer = _config_settings(file).get("config")
    if not isinstance(importer, str) or is_descriptor_path(Path(importer)) or not os.path.isfile(importer):
        return None
    return (
        f"This ledger also remembers the importers in {importer}, and an earlier bea did not record which header "
        "rows they read, so this run used the column mapping. To settle it for this header row, import once with "
        f"--config {shlex.quote(importer)}, or with the --csv settings above."
    )


def _remember_config(file: Path, config: Path, notes: list[str], *, decided: list[str] | None = None) -> None:
    """Persist the importer path; a failed save is named in `notes` as well as on stderr.

    `decided` is the header row an explicit `--config` just read.
    """
    from cli.csv_mapper import header_signature

    record = _config_record(file)
    try:
        with _memory_lock(record):
            undecided = [signature for signature in _undecided(file) if signature != header_signature(decided)]
            settings = {"config": str(config), "explicitly_selected": True, "undecided": undecided}
            atomic_write(record, json.dumps(settings))
    except OSError as exc:
        notes.append(_unsaved_importer(exc))
        output.note(notes[-1])


def _unsaved_importer(exc: OSError) -> str:
    return f"Could not remember the importer path: {exc}. Pass --config on the next import."


def _decide_mapping(file: Path, headers: list[str]) -> None:
    """Record that an explicit `--csv` chose this header row's mapping over an importer an older bea saved.

    Best effort: unsaved, the next run only says again what it could not tell.
    """
    from cli.csv_mapper import header_signature

    signature = header_signature(headers)
    if signature not in _undecided(file):
        return
    try:
        with _memory_lock(_config_record(file)):
            settings = _config_settings(file)
            if settings:
                settings["undecided"] = [other for other in _undecided(file) if other != signature]
                atomic_write(_config_record(file), json.dumps(settings))
    except OSError:
        pass


def _csv_record(file: Path, *, reading: bool = False) -> Path:
    return _record(file, "csv-", reading=reading)


def _record_entries(record: Path, key: str) -> list[Any]:
    """The stored list under `key`, or [] when the record is corrupt.

    A corrupt record — unreadable, not JSON, or the key not holding a list —
    reads as no memory, so stale local state never blocks an import. The
    next successful run rewrites the record from the surviving entries.
    """
    try:
        data = json.loads(record.read_text())
    except (OSError, ValueError, RecursionError):
        return []
    entries = data.get(key) if isinstance(data, dict) else None
    return entries if isinstance(entries, list) else []


def _stored_sources(record: Path) -> list[dict[str, Any]]:
    """The well-formed entries of a remembered-CSV record.

    An entry that is not an object, or whose headers are not a list of
    strings, reads as no memory for that part.
    """
    return [
        entry
        for entry in _record_entries(record, "sources")
        if isinstance(entry, dict)
        and isinstance(entry.get("headers"), list)
        and all(isinstance(header, str) for header in entry["headers"])
    ]


def _ofx_record(file: Path, *, reading: bool = False) -> Path:
    return _record(file, "ofx-", reading=reading)


def _stored_ofx_entries(record: Path) -> list[dict[str, Any]]:
    """The well-formed entries of a remembered-OFX record.

    An entry that is not an object, or whose account id is not a string,
    reads as no memory for that part. One without an `account` holds no
    settings: it only says that an importer reads the bank account (w1/802).
    """
    return [
        entry
        for entry in _record_entries(record, "accounts")
        if isinstance(entry, dict) and isinstance(entry.get("acctid"), str)
    ]


def _stored_ofx_accounts(record: Path) -> list[dict[str, Any]]:
    """The entries of a remembered-OFX record that hold settings to read an export without an importer."""
    return [entry for entry in _stored_ofx_entries(record) if isinstance(entry.get("account"), str)]


def _source_sha256(source: Path) -> str | None:
    try:
        return hashlib.sha256(source.read_bytes()).hexdigest()
    except OSError:
        return None


#: How many files one header remembers a sign or a reader for; the oldest fall off.
_REMEMBERED_FILES = 64


def _sign_ledger_files(record: dict[str, Any] | None) -> dict[str, str]:
    """The files of a header chosen as `sign=ledger`: content hash → file name, oldest first.

    One hash per header was kept, so previewing next month's export with the
    same header evicted the first file's sign, and that file's flag-free
    `--apply` wrote every amount flipped, with no note (w5/594). A record
    from before then holds its one hash under `sign_ledger_sha256`.
    """
    if record is None:
        return {}
    stored = record.get("sign_ledger_files")
    files = (
        {digest: name for digest, name in stored.items() if isinstance(digest, str) and isinstance(name, str)}
        if isinstance(stored, dict)
        else {}
    )
    legacy = record.get("sign_ledger_sha256")
    if isinstance(legacy, str) and legacy not in files:
        source = record.get("source")
        files = {legacy: source if isinstance(source, str) else "the remembered file", **files}
    return files


def _signed(files: dict[str, str], source: Path, *, ledger: bool) -> dict[str, Any]:
    """The sign fields of a record after a run that chose `source`'s sign: only this file's entry changes."""
    digest = _source_sha256(source)
    kept = {key: name for key, name in files.items() if key != digest}
    if ledger and digest is not None:
        kept[digest] = source.name
    return {"sign_ledger_files": dict(list(kept.items())[-_REMEMBERED_FILES:]), "sign_ledger_sha256": None}


def _file_readers(entry: dict[str, Any] | None) -> dict[str, str | None]:
    """What last read each file of an entry: content hash → the importer's path, or None for the column mapping."""
    stored = entry.get("files") if entry is not None else None
    if not isinstance(stored, dict):
        return {}
    return {digest: reader for digest, reader in stored.items() if reader is None or isinstance(reader, str)}


class _Reading(NamedTuple):
    """How a run without flags reads this file under one remembered entry."""

    entry: dict[str, Any]
    #: The importer that reads it, or None for the entry's column mapping.
    importer: Path | None
    #: Chosen, but no longer there to read it.
    missing: Path | None
    #: The `skip=` the entry's column mapping reads this file with, or None when it cannot.
    skip: int | None
    #: The readings of other accounts it was preferred to, because the ledger dropped or closed those accounts.
    others: tuple[Any, ...] = ()


class _State(NamedTuple):
    """What the ledger says today of an account that import memory names (`bea_engine.remembered`)."""

    opened: bool
    #: The date of its close, if it has one.
    closed: str | None
    #: For one that is not open, the accounts that hold the entries once imported into it.
    held_by: list[str]


#: Asks the ledger about accounts, by their NFC names; None when the ledger cannot tell.
_AskLedger = Callable[[Sequence[str]], dict[str, _State] | None]


def _reading(entry: dict[str, Any], digest: str | None, *, skip: int | None, forgotten: bool) -> _Reading:
    """What last read this very file, or else what was last chosen for its header row.

    `skip` is the one the entry's column mapping reads the file with, if it can.
    With the ledger's importer record deleted (`forgotten`), as bea advises to
    forget an importer, none is run again.
    """
    files, missing = _file_readers(entry), None
    for reader in (*([files[digest]] if digest in files else []), entry.get("importer")):
        if not isinstance(reader, str):
            break
        if os.path.isfile(reader) and not forgotten:
            return _Reading(entry, Path(reader), missing, skip)
        missing = missing or Path(reader)
    return _Reading(entry, missing if skip is None else None, missing, skip)


def _same_account(stored: Any, account: str) -> bool:
    """Whether a remembered account is the one named now, in either Unicode form."""
    return isinstance(stored, str) and unicodedata.normalize("NFC", stored) == unicodedata.normalize("NFC", account)


def _nfc(account: str) -> str:
    return unicodedata.normalize("NFC", account)


def _names(entry: dict[str, Any], key: str) -> list[str]:
    """The account names a remembered entry lists under `key`, in NFC.

    `replaces` holds the accounts whose exports the entry's own account now
    gets: a renamed account's former names, and the closed ones it came after.
    `passed_over` holds the header row's other accounts that the ledger had
    dropped or closed when a run without flags chose this one. `unopened`
    holds those of its settings that no run has seen the ledger open. Releases
    through 0.5.0 write none of them, and leave them in entries they do not save.
    """
    stored = entry.get(key)
    return [_nfc(name) for name in stored if isinstance(name, str)] if isinstance(stored, list) else []


def _accounts_held(file: Path) -> list[str]:
    """Every account import memory names for this ledger, whatever the bank or header row, in NFC.

    An entry's `import-id` is made for the account it was imported to, so one
    renamed since is found only by the name kept here (w1/749).
    """
    stored = [
        *_stored_sources(_csv_record(file, reading=True)),
        *_stored_ofx_accounts(_ofx_record(file, reading=True)),
    ]
    names = [
        name
        for entry in stored
        for name in (entry.get("account"), *_names(entry, "replaces"), *_names(entry, "passed_over"))
    ]
    return list(dict.fromkeys(_nfc(name) for name in names if isinstance(name, str)))


def _dropped(entry: dict[str, Any], known: dict[str, _State]) -> bool:
    """Whether the ledger no longer opens an account it did open; one only previewed may still be opened."""
    account = _nfc(entry["account"])
    return not known[account].opened and account not in _names(entry, "unopened")


def _find_csv_entry(file: Path, headers: list[str] | None, account: str) -> dict[str, Any] | None:
    """The remembered entry for a header row and account, without side effects."""
    from cli.csv_mapper import header_signature

    if not headers:
        return None
    record = _csv_record(file, reading=True)
    if not _is_record(record):
        return None
    wanted = header_signature(headers)
    for entry in _stored_sources(record):
        if (
            header_signature(entry.get("headers")) == wanted
            and _same_account(entry.get("account"), account)
            and isinstance(entry.get("mapping"), str)
        ):
            return entry
    return None


def _header_entries(file: Path, headers: list[str] | None) -> list[dict[str, Any]]:
    """Every remembered entry of a header row, whatever its account and whatever reads it."""
    from cli.csv_mapper import header_signature

    if not headers:
        return []
    wanted = header_signature(headers)
    return [
        entry
        for entry in _stored_sources(_csv_record(file, reading=True))
        if isinstance(entry.get("account"), str) and header_signature(entry["headers"]) == wanted
    ]


def _entry_identity(entry: dict[str, Any]) -> OfxIdentity | None:
    """A remembered entry's source account, or None for a legacy entry that cannot prove its bank.

    Entries written before w5/1031 hold only the account number. Two banks
    can issue the same number, and the entry does not say whether it came
    from a bank or a card statement, so it matches no statement: the next
    import of that number asks for `--account` once and re-keys the memory.
    """
    if "bankid" not in entry:
        return None
    bankid = entry["bankid"]
    if bankid is not None and not isinstance(bankid, str):
        return None
    return (bankid, entry["acctid"])


def _find_ofx_entry(file: Path, identity: OfxIdentity) -> dict[str, Any] | None:
    """The remembered entry for an OFX source account, without side effects."""
    record = _ofx_record(file, reading=True)
    if not _is_record(record):
        return None
    for entry in _stored_ofx_entries(record):
        if _entry_identity(entry) == identity:
            return entry
    return None


def _has_ofx_settings(entry: dict[str, Any] | None) -> TypeGuard[dict[str, Any]]:
    """Whether an entry says how to read its bank account without an importer."""
    return entry is not None and isinstance(entry.get("account"), str)


class _OfxChoice(NamedTuple):
    """What was chosen to read an OFX file with, when anything was for its bank account."""

    #: The importer that reads it.
    importer: Path | None = None
    #: Or bea itself, with the settings remembered for the account.
    builtin: bool = False
    #: An importer that was chosen, but is no longer there to read it.
    missing: Path | None = None


def _ofx_choice(file: Path, identities: Sequence[OfxIdentity], digest: str | None) -> _OfxChoice:
    """What read this very file last, or else what `--config` or `--ofx` last chose for its bank account (w1/802).

    The rule of a CSV's header row (`_reading`). Only an importer reads a file
    of several accounts, so there the one chosen for them counts, if it is one.
    Entries of releases through 0.6.0, and accounts that bea read unasked, say
    nothing of a choice. With the ledger's importer record deleted, as bea
    advises to forget an importer, none is run again.
    """
    forgotten = not _is_record(_config_record(file, reading=True))
    importers: set[str] = set()
    missing: Path | None = None
    for identity in identities:
        entry = _find_ofx_entry(file, identity)
        files = _file_readers(entry)
        readers = [files[digest]] if digest in files else []
        if entry is not None and "importer" in entry:
            readers.append(entry["importer"])
        for reader in readers:
            if not isinstance(reader, str):
                if len(identities) == 1 and _has_ofx_settings(entry):
                    return _OfxChoice(builtin=True)
                break
            if forgotten:
                continue
            if os.path.isfile(reader):
                importers.add(reader)
                break
            missing = missing or Path(reader)
    return _OfxChoice(importer=Path(importers.pop()) if len(importers) == 1 else None, missing=missing)


def _ofx_flags(entry: dict[str, Any] | None, *, account: str | None = None) -> str:
    """The flags that read a bank account without an importer, with the settings remembered for it if there are any."""
    if not _has_ofx_settings(entry):
        return f"--ofx --account {account or 'ACCOUNT'}"
    flags = ["--ofx --account", account or shlex.quote(entry["account"])]
    rules, default = entry.get("rules"), entry.get("default_account")
    if isinstance(rules, str) and not is_descriptor_path(rules) and _lost_file(Path(rules)) is None:
        flags.append(shlex.join(["--rules", rules]))
    if isinstance(default, str):
        flags.append(shlex.join(["--default-account", default]))
    return " ".join(flags)


#: What reads a row makes its import ID, and maybe other words: only a row with the same words is told as a duplicate.
_OTHER_READING = "Rows that were imported the other way can show as new, so compare a download that overlaps them."

_OFX_STATEMENT = re.compile(rb"<(STMTTRN|INVSTMTRS)>", re.IGNORECASE)


def _ofx_reads(source: Path, identities: Sequence[OfxIdentity]) -> bool:
    """Whether bea can read an OFX file itself: one account, rows, and no investment statement.

    The engine refuses the rest, so no message offers `--ofx` for it.
    """
    try:
        found = {tag.upper() for tag in _OFX_STATEMENT.findall(source.read_bytes())}
    except OSError:
        return False
    return len(identities) == 1 and found == {b"STMTTRN"}


def _unproven_ofx_entries(file: Path, identity: OfxIdentity) -> list[dict[str, Any]]:
    """Remembered entries under this account number that are not this source account."""
    record = _ofx_record(file, reading=True)
    if not _is_record(record):
        return []
    return [
        entry
        for entry in _stored_ofx_accounts(record)
        if entry["acctid"] == identity[1] and _entry_identity(entry) != identity
    ]


def _entry_skip(entry: dict[str, Any]) -> int | None:
    """The `skip=` a remembered mapping carries, if it parses."""
    from cli.csv_mapper import parse_mapping

    mapping = entry.get("mapping")
    if not isinstance(mapping, str):
        return None
    try:
        return parse_mapping(mapping).skip
    except UsageError:
        return None


def _entry_skips(entry: dict[str, Any]) -> list[int]:
    """The `skip=` values an entry's header row was read with, its mapping's own first.

    A bank adds lines above the header row or drops them again, and one
    `skip=` alone lost the files read before it was typed (w1/746).
    """
    if not isinstance(entry.get("mapping"), str):
        return []
    stored = entry.get("skips")
    others = [skip for skip in stored if type(skip) is int and skip >= 0] if isinstance(stored, list) else []
    return list(dict.fromkeys([_entry_skip(entry) or 0, *others]))


def _header_at(source: Path, skip: int, headerless: bool) -> list[str] | None:
    """The header row bea reads after `skip` records, or the positions of a file that has none (w1/540)."""
    from cli.csv_mapper import first_transaction, probe_decoding, read_header

    encoding = "utf-8"
    try:
        headers = read_header(source, skip=skip, headerless=headerless)
    except UsageError:
        # A non-UTF-8 export can still match a remembered mapping: fingerprint
        # with the decoding that works, then replay the mapping's own key.
        try:
            encoding = probe_decoding(source)
            headers = read_header(source, encoding=encoding, skip=skip, headerless=headerless)
        except (UsageError, OSError):
            return None
    if headerless and first_transaction(source, delimiter=None, encoding=encoding, skip=skip) is None:
        return None
    return headers


def _found_headers(source: Path) -> list[list[str]]:
    """The header row of a CSV no mapping says how to read; none when the file shows none.

    An importer reads what it likes, so nothing tells bea where the header is:
    it is looked for as the unread-header refusals look for it, under any
    preamble. A file of one column, and bytes no text encoding reads, have none.
    A second one is what an entry saved before w1/747 names: only the separator
    the file's first record is read with was tried, and that record was taken
    for the header row when none showed under it.
    """
    from cli.csv_mapper import detect_delimiter, find_header_record, first_transaction, probe_decoding

    if _not_csv(source) is not None:
        return []
    try:
        encoding = probe_decoding(source)
    except OSError:
        return []
    if encoding == "latin-1":
        return []
    found = find_header_record(source, delimiter=None, encoding=encoding)
    earlier = 0
    if found is not None and found.delimiter == detect_delimiter(source, encoding=encoding):
        earlier, headerless = found.skip, False
    else:
        headerless = first_transaction(source, delimiter=None, encoding=encoding) is not None
    rows = [found.cells if found is not None else None, _header_at(source, earlier, headerless)]
    return [row for row in rows if row is not None and len(row) > 1]


def _matching_entries(
    file: Path, source: Path, digest: str | None, *, skip: int | None = None, headerless: bool | None = None
) -> list[tuple[dict[str, Any], int | None]]:
    """The remembered entries for this file's header row, each with the skip its column mapping reads the file with.

    That is None when the mapping cannot read it. A mapping is matched against
    the file read with its own skip, or with another its header row was read
    with: a plain read would match a skip=N entry against a file whose headers
    sit at line 1, then replay a skip that misreads it (w5/758). A typed skip
    declares this file's header line, so it matches every entry, and a typed
    header=none that the file has none. An entry an importer read knows no
    skip: it matches the header row found in the file, or the one a mapping
    beside it reads. A file read before matches the entry that read it.
    """
    from cli.csv_mapper import header_signature

    signatures: dict[tuple[int, bool], str | None] = {}

    def reads(entry: dict[str, Any], count: int) -> bool:
        shape = (count, headerless if headerless is not None else _entry_headerless(entry))
        if shape not in signatures:
            signatures[shape] = header_signature(_header_at(source, *shape))
        return signatures[shape] == header_signature(entry["headers"])

    entries = [
        entry
        for entry in _stored_sources(_csv_record(file, reading=True))
        if isinstance(entry.get("account"), str) and entry["headers"]
    ]
    typed = skip is not None or headerless is not None
    matched = []
    for entry in entries:
        files = {} if typed else _file_readers(entry)
        # None without a mapping, which reads nothing.
        skips = _entry_skips(entry)
        tried = [skip] if skips and skip is not None else skips
        fits = next((count for count in tried if reads(entry, count)), None)
        if fits is None and skips and files.get(digest or "", "") is None:
            fits = skips[0]
        matched.append((entry, fits, fits is not None or digest in files))
    if any(isinstance(entry.get("importer"), str) and not known for entry, _, known in matched):
        found = () if typed else map(header_signature, _found_headers(source))
        seen = {*signatures.values(), *found} - {None}
        matched = [
            (
                entry,
                fits,
                known or (isinstance(entry.get("importer"), str) and header_signature(entry["headers"]) in seen),
            )
            for entry, fits, known in matched
        ]
    return [(entry, fits) for entry, fits, known in matched if known]


def _sharing_entries(file: Path, entries: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    """The mappings of other accounts that the lines above the header row do not tell apart from `entries`.

    Exports of two accounts with one header row differ by them only while no
    `skip=` has read both. Once one has, a `skip=` typed for the first account
    would claim the next export of the second for it (w1/746).
    """
    from cli.csv_mapper import header_signature

    return [
        other
        for other in _stored_sources(_csv_record(file, reading=True))
        if isinstance(other.get("account"), str)
        and any(
            not _same_account(other["account"], entry["account"])
            and header_signature(other["headers"]) == header_signature(entry["headers"])
            and not set(_entry_skips(other)).isdisjoint(_entry_skips(entry))
            for entry in entries
        )
    ]


def _one_per_account(
    matches: Sequence[tuple[dict[str, Any], int | None]], digest: str | None, *, mapping_only: bool
) -> list[tuple[dict[str, Any], int | None]]:
    """One entry for each account: the one that read this very file, or else the one chosen last.

    One account can hold two that read a file, by its header's names and by
    position past it (`header=none,skip=1`). Refused as several accounts, no
    `--account` got past them (w1/746). A record lists the last choice last.
    """
    held: dict[str, list[tuple[dict[str, Any], int | None]]] = {}
    for match in matches:
        held.setdefault(unicodedata.normalize("NFC", match[0]["account"]), []).append(match)

    def rank(match: tuple[dict[str, Any], int | None]) -> tuple[bool, bool]:
        return mapping_only and match[1] is not None, digest in _file_readers(match[0])

    return [max(reversed(ways), key=rank) for ways in held.values()]


def _statement_header(file: Path, source: Path) -> list[str] | None:
    """The header row by which a later run knows the CSV an importer reads now (w1/745).

    Best effort: a file with none to be found is remembered by the ledger's
    importer path alone, as every importer run was. Entries can know the file
    by two rows, as one saved before w1/747 can name the title above the
    header row. The row found in the file decides then: by their order alone,
    a run saved the choice under one row and the next run under the other.
    """
    from cli.csv_mapper import header_signature

    if _not_csv(source) is not None:
        return None
    known = [list(entry["headers"]) for entry, _ in _matching_entries(file, source, None)]
    signatures = {header_signature(headers) for headers in known}
    if len(signatures) == 1:
        return known[0]
    found = _found_headers(source)
    kept = [headers for headers in found if header_signature(headers) in signatures]
    return next(iter([*kept, *known, *found]), None)


def _entry_headerless(entry: dict[str, Any]) -> bool:
    """Whether a remembered mapping reads a file with no header row (`header=none`)."""
    from cli.csv_mapper import parse_mapping

    mapping = entry.get("mapping")
    if not isinstance(mapping, str):
        return False
    try:
        return parse_mapping(mapping).headerless
    except UsageError:
        return False


def _drop_lost_rules(entry: dict[str, Any], notes: list[str]) -> None:
    """Forget a remembered `--rules` path that no longer names a file, announcing it.

    A file that is there stays: the engine reads it as it reads a typed one,
    and a mistake in it stops the import (`remembered.rules_advice`). Treated
    as lost, one missing quote imported the month without any rule and forgot
    the path (w1/785).
    """
    rules_path = entry.get("rules")
    if not isinstance(rules_path, str):
        return
    if is_descriptor_path(rules_path):
        # Records written before descriptors stopped being remembered
        # still hold `/dev/fd/0`: dropped without opening it, which
        # would read stdin or wait on a terminal (w5/792).
        notes.append(
            f"Remembered --rules {shlex.quote(rules_path)} names a file descriptor, not a file; "
            "importing without rules. Re-pass --rules to restore it."
        )
        entry["rules"] = None
        return
    if (lost := _lost_file(Path(rules_path))) is not None:
        notes.append(
            f"Remembered --rules {shlex.quote(rules_path)} cannot be used ({lost}); importing without rules. "
            "Re-pass --rules to restore it."
        )
        entry["rules"] = None


def _lost_file(path: Path) -> str | None:
    """Why no file is at a remembered path, or None for one that is there, readable or not.

    Never opens it: a pipe nobody feeds would wait forever (w5/893). A path
    that cannot be looked at, as in a folder without permission or on a server
    that does not answer, may still hold the file, so it is not lost.
    """
    try:
        if stat.S_ISREG(path.stat().st_mode):
            return None
    except (FileNotFoundError, NotADirectoryError):
        if not path.is_symlink():
            return f"{path} does not exist"
    except ValueError as exc:
        return str(exc)  # A NUL in a damaged record, which no path can hold.
    except OSError as exc:
        if exc.errno != errno.ELOOP:
            return None
    return output.not_a_file(path)


def _remembered_rules(
    prior: dict[str, Any] | None, rules_is_descriptor: bool, csv_rules_arg: Path | None
) -> str | None:
    """The `--rules` to remember for this source.

    A descriptor cannot be replayed, so the prior entry's rules carry forward
    instead of being wiped (w5/792). Shared by the CSV and OFX refresh paths:
    the two copies were identical, and a fix to one but not the other would
    wipe one kind's remembered rules.
    """
    if rules_is_descriptor:
        carried = prior.get("rules") if prior is not None else None
        return carried if isinstance(carried, str) and not is_descriptor_path(carried) else None
    return str(csv_rules_arg) if csv_rules_arg is not None else None


def _date_proof(entry: dict[str, Any] | None) -> tuple[str, str] | None:
    """The date format an earlier export of this source proved, and that file's name.

    It is stored apart from `date_format`, which holds only a format the user
    typed, and it is no setting: it only breaks the tie for a later export whose
    days never pass the twelfth, which otherwise read month-first whatever the
    bank's convention (w1/379).
    """
    if entry is None:
        return None
    date_format, name = entry.get("proven_date_format"), entry.get("proven_date_source")
    if isinstance(date_format, str) and date_format and isinstance(name, str) and name:
        return date_format, name
    return None


def _zone_offsets(names: Sequence[str]) -> str:
    """Zone names with the offsets bea reads them as: `EST as -05:00, EDT as -04:00` (w1/578)."""
    from cli.csv_mapper import ZONE_NAMES

    return ", ".join(
        f"{name} as {'-' if ZONE_NAMES[name] < 0 else '+'}{abs(ZONE_NAMES[name]):02d}:00" for name in names
    )


def _zone_names_read() -> str:
    """Every zone name a timed date column may end in, for a refusal: `UTC, GMT, EST, … and HST` (w1/578)."""
    from cli.csv_mapper import ZONE_NAMES

    *rest, last = ZONE_NAMES
    return f"{', '.join(rest)} and {last}"


def _proven_date_note(name: str, date_format: str, proof: tuple[str, str] | None, *, per_row: bool = False) -> str:
    """What a run's unambiguous dates proved, beside what an earlier export of its source proved.

    ``per_row`` says each row's time was read on its own: no format reads
    them all, so the note names the dates' format and offers no flag beside
    the one that says to leave --date-format unset (w1/417, w1/578).
    """
    from cli.csv_mapper import date_order, date_part

    shown = shlex.join(["--date-format", date_format])
    if per_row:
        shown = f"{shlex.quote(date_part(date_format) or date_format)}, each row's time of day read on its own"
    if proof is None or proof[0] == date_format:
        return f"Read the date format from {name}: {shown}."
    now, was = date_order(date_format), date_order(proof[0])
    if now is not None and was is not None and now != was:
        return (
            f"The date convention changed: {name}'s dates read {now} ({shown}), where {proof[1]}'s read {was}. "
            "Read it as its dates prove."
        )
    return (
        f"The date format changed: {name}'s dates read {shown}, where {proof[1]}'s read "
        f"{shlex.quote(proof[0])}. Read it as its dates prove."
    )


def _several_accounts(
    record: Path,
    readings: Sequence[_Reading],
    *,
    keys_typed: bool,
    known: dict[str, _State] | None = None,
) -> UsageError:
    """The refusal to choose between the accounts one header row was read for, with what to type for each.

    One the ledger does not open is `known` as such: `--account` with its name
    would only be told to open it again (w1/748).
    """

    def shown(reading: _Reading) -> str:
        account = reading.entry["account"]
        state = known[_nfc(account)] if known is not None else None
        if state is None or (state.opened and state.closed is None):
            return str(account)
        return f"{account} ({f'closed {state.closed}' if state.opened else 'not open in this ledger'})"

    accounts = ", ".join(sorted({shown(reading) for reading in readings}))
    dropped = [reading for reading in readings if known is not None and _dropped(reading.entry, known)]
    choose, again = "Pass --account ACCOUNT to select the export's account", "with --csv and the right --account"
    if not keys_typed and any(reading.importer is not None for reading in readings):
        read: dict[Path, list[str]] = {}
        for reading in readings:
            if reading.importer is not None:
                read.setdefault(reading.importer, []).append(reading.entry["account"])
        ways = []
        for importer, held in read.items():
            there = os.path.isfile(importer)
            ways.append(
                f"--config {shlex.quote(str(importer)) if there else 'FILE'} to use the importer that read "
                f"{' and '.join(sorted(held))}{'' if there else f' ({importer}, which is missing)'}"
            )
        ways += [
            f"--account {shlex.quote(reading.entry['account'])} to use the column mapping of that account"
            for reading in readings
            if reading.importer is None and reading not in dropped
        ]
        choose, again = f"Pass {', or '.join(ways)}", "with --config, or with --csv and the right --account"
    return UsageError(
        f"This CSV header matches multiple source accounts: {accounts}. {choose}; nothing was written.",
        # A mistaken account remembered once would otherwise refuse every
        # flag-free import of this header for good (w5/452).
        details=[
            *(_dropped_advice(reading, known) for reading in dropped if known is not None),
            f"If one of them was a mistake, delete {record} to forget the settings remembered for this "
            f"ledger, then import again {again}.",
        ],
    )


def _dropped_advice(reading: _Reading, known: dict[str, _State]) -> str:
    """What to do about an account the ledger does not open, in the refusal that names it."""
    account = reading.entry["account"]
    holders = known[_nfc(account)].held_by
    if reading.importer is not None:
        where = f"; the entries imported into it are on {' and '.join(holders)} now" if holders else ""
        return f"{account} is not open in this ledger{where}. If it was renamed, change the name in {reading.importer}."
    if len(holders) == 1:
        return (
            f"The entries imported into {account} are on {holders[0]} now. If it was renamed to that and this is its "
            f"export, pass --account {shlex.quote(holders[0])}, which takes the settings of {account} over."
        )
    return (
        f"If {account} was renamed and this is its export, pass --account with its new name, which takes the settings "
        f"of {account} over."
    )


def _standing_in(record: Path, readings: Sequence[_Reading], ask: _AskLedger, *, keys_typed: bool) -> _Reading:
    """The one of several accounts' readings that is left when the ledger dropped or closed the others (w1/748).

    An account closed before the file can have no row in it, and the engine
    holds that against the rows (`Remembered.chose`). One that is not open is
    passed over only when this account is known to have come in its place:
    `--account` was typed for it while the other was gone, or it holds the
    entries imported into the other. A second account of the same bank is not
    a new name for the first, and taking it for one books to the wrong account.
    """

    def others(reading: _Reading) -> tuple[_Reading, ...]:
        return tuple(other for other in readings if other is not reading)

    def account(reading: _Reading) -> str:
        return _nfc(reading.entry["account"])

    settled = [
        reading
        for reading in readings
        if {account(other) for other in others(reading)}
        <= {*_names(reading.entry, "replaces"), *_names(reading.entry, "passed_over")}
    ]
    if len(settled) == 1:
        return settled[0]._replace(others=others(settled[0]))
    known = ask([account(reading) for reading in readings])
    if known is None:
        raise _several_accounts(record, readings, keys_typed=keys_typed)
    dropped = [reading for reading in readings if _dropped(reading.entry, known)]
    explained = [
        reading
        for reading in dropped
        if any(
            account(reading) in _names(other.entry, "replaces") or known[account(reading)].held_by == [account(other)]
            for other in others(reading)
        )
    ]
    closed = [reading for reading in readings if known[account(reading)].closed is not None]
    left = [reading for reading in readings if reading not in dropped and reading not in closed]
    if not left and closed:
        # An old export of one of them: the last to be closed, if the file is not older still.
        last = max(str(known[account(reading)].closed) for reading in closed)
        left = [reading for reading in closed if known[account(reading)].closed == last]
    if len(left) != 1 or len(explained) < len(dropped):
        listed = [reading for reading in readings if reading not in explained]
        raise _several_accounts(record, listed, keys_typed=keys_typed, known=known)
    return left[0]._replace(others=others(left[0]))


def _taken_over(
    account: str, readings: Sequence[_Reading], ask: _AskLedger, *, source: Path, notes: list[str]
) -> _Reading | None:
    """The settings a typed `--account` with none of its own takes over from an account that is gone (w1/748).

    A bank account that was renamed, or a card that was replaced, keeps its
    rules, formats and columns under the old name. Read afresh instead, every
    row lost its category with no word. Only a typed account that the ledger
    opens takes settings over, only from one that it does not open or has
    closed, and never when the entries imported into that one are elsewhere:
    then this is another account. The run lists what it took, and the old
    entry stays in the record.
    """
    mapped = [
        reading
        for reading in readings
        if reading.importer is None and reading.skip is not None and isinstance(reading.entry.get("mapping"), str)
    ]
    if not mapped:
        return None
    known = ask([account, *(_nfc(reading.entry["account"]) for reading in mapped)])
    if known is None:
        notes.append(
            f"This ledger did not load completely, so bea cannot tell whether {account} replaces "
            f"{' or '.join(reading.entry['account'] for reading in mapped)}, whose settings read this header row. "
            f"None of them were used."
        )
        return None
    if not known[account].opened:
        return None
    behind = [reading for reading in mapped if _left_behind(reading.entry, known)]
    # Of an account renamed twice, the settings under its last name.
    came_before = {name for reading in behind for name in _names(reading.entry, "replaces")}
    last = [reading for reading in behind if _nfc(reading.entry["account"]) not in came_before]
    gone = [
        reading
        for reading in last
        if any(
            name in known and account in known[name].held_by
            for name in (_nfc(reading.entry["account"]), *_names(reading.entry, "replaces"))
        )
    ]
    if not gone:
        replaced = {name for reading in readings for name in _names(reading.entry, "replaces")}
        gone = [reading for reading in last if _nfc(reading.entry["account"]) not in replaced]
    if len(gone) > 1:
        # One whose entries are on a third account is that one's, and leaves the rest to choose from.
        gone = [reading for reading in gone if not known[_nfc(reading.entry["account"])].held_by] or gone
    if not gone:
        return None
    if len(gone) > 1:
        notes.append(
            f"This header row has settings for {' and '.join(_with_kept(reading.entry) for reading in gone)}, which "
            f"this ledger no longer opens or has closed. bea does not choose between them for {account}, so none were "
            "used: pass --rules and the other options you want."
        )
        return None
    former = gone[0].entry
    entry = _under_new_name(former, account, known)
    afresh = f"--csv {_shell_spec(entry['mapping']) if _entry_headerless(entry) else 'auto'}"
    notes.append(_new_name_note(former, account, known, source, afresh=afresh, taken=entry is not former))
    return gone[0]._replace(entry=entry) if entry is not former else None


def _left_behind(entry: dict[str, Any], known: dict[str, _State]) -> bool:
    """Whether the ledger dropped or closed the account of a remembered entry, so another may have taken its place."""
    return _dropped(entry, known) or known[_nfc(entry["account"])].closed is not None


def _new_name_note(
    entry: dict[str, Any], account: str, known: dict[str, _State], source: Path, *, afresh: str, taken: bool
) -> str:
    """The note of a run whose typed account takes another's settings over, or that says why it does not.

    `afresh` is the flag that reads the file without them.
    """
    former = entry["account"]
    state = known[_nfc(former)]
    gone = f"was closed {state.closed}" if state.opened else "is not open in this ledger"
    if taken:
        return (
            f"{former} {gone}, so {account} takes over the settings remembered for it. To read {source.name} without "
            f"them, pass {afresh} --account {shlex.quote(account)}."
        )
    return (
        f"{former} {gone}, but the entries imported into it are on {' and '.join(state.held_by)} now, so {account} "
        f"does not take over the settings remembered for {_with_kept(entry)}."
    )


def _with_kept(entry: dict[str, Any]) -> str:
    """A remembered entry's account, with the flags that give its rules and default account to another."""
    kept = [
        shlex.join([flag, value])
        for flag, key in (("--rules", "rules"), ("--default-account", "default_account"))
        if isinstance(value := entry.get(key), str)
    ]
    return f"{entry['account']} ({' '.join(kept)})" if kept else str(entry["account"])


def _under_new_name(entry: dict[str, Any], account: str, known: dict[str, _State]) -> dict[str, Any]:
    """A remembered entry's settings for the account that takes them over, with the former names it had.

    The entry itself when the entries imported into its account are on others:
    then those are its new name, and this is another account.
    """
    if (holders := known[_nfc(entry["account"])].held_by) and account not in holders:
        return entry
    kept = {key: value for key, value in entry.items() if key not in {"files", "importer", "unopened"}}
    former = [_nfc(entry["account"]), *_names(entry, "replaces")]
    return {**kept, "account": account, "replaces": [name for name in dict.fromkeys(former) if name != account]}


def _recall_csv(
    file: Path,
    source: Path,
    account: str | None = None,
    *,
    notes: list[str],
    config_notes: list[str],
    ask: _AskLedger,
    skip: int | None = None,
    headerless: bool | None = None,
    keys_typed: bool = False,
) -> _Reading | None:
    """What a run without `--csv` or `--config` reads this CSV with, when this root ledger remembers it.

    The entry of the file's header row carries the column mapping, usable
    strings only: a corrupt record reads as no memory rather than a crash. When
    an importer read this file last, or was the last one chosen for the header
    row, the answer names it instead (w1/745); not for `--csv` keys typed over
    the mapping (`keys_typed`). Entries of several accounts are refused, unless
    one importer reads them all and so tells them apart itself, or the ledger
    has only one of them left (`_standing_in`). An account typed for the first
    time can take over the entry of one that is gone (`_taken_over`).
    A stale assumption is repaired loudly: a remembered `sign=ledger` is
    dropped (sign is never re-applied across files) and announced in `notes`.
    The caller persists the repaired entry only after success.

    A `header=none` mapping is known by the file's shape, not its first row:
    no header row and the same width (w1/540). Its first line must still read
    as a transaction, or it would claim a headed export of that width.
    """
    from cli.csv_mapper import parse_mapping

    record = _csv_record(file, reading=True)
    if not _is_record(record):
        return None
    digest = _source_sha256(source)
    forgotten = not _is_record(_config_record(file, reading=True))

    def read(entries: Sequence[tuple[dict[str, Any], int | None]]) -> list[_Reading]:
        return [
            _Reading(entry, None, None, fits) if keys_typed else _reading(entry, digest, skip=fits, forgotten=forgotten)
            for entry, fits in _one_per_account(entries, digest, mapping_only=keys_typed)
        ]

    known_here = _matching_entries(file, source, digest, skip=skip, headerless=headerless)
    matches = [
        (entry, fits) for entry, fits in known_here if account is None or _same_account(entry["account"], account)
    ]
    if keys_typed and matches and all(fits is None for _, fits in matches):
        return None
    if account is None:
        sharing = _sharing_entries(file, [entry for entry, fits in matches if fits is not None])
        matches += [(other, None) for other in sharing if all(other != entry for entry, _ in matches)]
    readings = read(matches)
    if account is not None and not readings:
        taken = _taken_over(_nfc(account), read(known_here), ask, source=source, notes=notes)
        readings = [taken] if taken is not None else []
    if not readings:
        return None
    reading = readings[0]
    if len(readings) > 1:
        if None in (importers := {reading.importer for reading in readings}) or len(importers) > 1:
            reading = _standing_in(record, readings, ask, keys_typed=keys_typed)
        else:
            # One importer reads them all. The account it read last is the one its refusals can name.
            reading = readings[-1]
    if (
        reading.missing is not None
        and not forgotten
        and (gone := _ignored_importer(reading.missing)) not in config_notes
    ):
        config_notes.append(gone)
    if reading.importer is not None:
        return reading if reading.importer != reading.missing else None
    entry = reading.entry
    mapping = entry.get("mapping")
    if isinstance(mapping, str):
        try:
            sign = parse_mapping(mapping).sign
        except UsageError:
            sign = "bank"
        if sign == "ledger":
            stripped = _strip_spec_keys(mapping, {"sign"})
            entry["mapping"] = stripped
            notes.append(
                f"Dropped remembered sign=ledger for {source.name}; sign is never re-applied across files. "
                "Pass sign=ledger explicitly for a ledger-signed export."
            )
    return reading


def _recall_ofx(
    file: Path, source: Path, account: str | None = None, *, notes: list[str], ask: _AskLedger
) -> dict[str, Any] | None:
    """A remembered `--ofx` run for this root ledger and OFX source account, if any.

    Returns the stored entry only when the file names exactly one source
    account (bank id and account id) and the memory holds it — and, when
    `--account` was typed, only when it names the same account. A typed
    account that differs recalls nothing: it wins for this run and the
    memory is updated after. When the ledger opens it, and has dropped or
    closed the remembered one, it takes that one's settings over (w1/748).
    An entry for the same account number at
    another bank, or a legacy one that cannot prove its bank, recalls
    nothing and is named in `notes` (w5/1031).
    """
    identities = _ofx_identities(source)
    if len(identities) != 1:
        return None
    entry = _find_ofx_entry(file, identities[0])
    if not _has_ofx_settings(entry):
        if account is None:
            notes += _not_reused(file, source, identities[0])
        return None
    if account is not None and not _same_account(entry.get("account"), account):
        account = _nfc(account)
        known = ask([account, _nfc(entry["account"])])
        if known is None or not known[account].opened or not _left_behind(entry, known):
            return None
        taken = _under_new_name(entry, account, known)
        notes.append(_new_name_note(entry, account, known, source, afresh="--ofx", taken=taken is not entry))
        if taken is entry:
            return None
        entry = taken
    return entry


def _not_reused(file: Path, source: Path, identity: OfxIdentity) -> list[str]:
    """Why the settings remembered for the same account number are not this bank account's (w5/1031)."""
    said = []
    for other in _unproven_ofx_entries(file, identity):
        other_identity = _entry_identity(other)
        whose = (
            f"{_ofx_label(other_identity)}, a different bank"
            if other_identity is not None
            else f"{other['acctid']}, saved before bea recorded the bank, so it may be another bank's"
        )
        said.append(
            f"Not reusing {other['account']}: it is remembered for account {whose}. "
            f"{source.name} is account {_ofx_label(identity)}; name its ledger account with --account."
        )
    return said


def _left_out_transaction(source: Path, entry: dict[str, Any], skip: int) -> str | None:
    """What a run says when a remembered `header=none,skip=N` passes a row that an earlier skip would have read.

    With no header row to reach, a skip typed for one file fits any other, and
    the first transactions of the next export went missing unsaid (w1/746).
    """
    from cli.csv_mapper import first_transaction, probe_decoding, shown_header

    less = min(_entry_skips(entry), default=skip)
    if less >= skip or not _entry_headerless(entry):
        return None
    try:
        encoding = probe_decoding(source)
    except OSError:
        return None
    left, start = (first_transaction(source, delimiter=None, encoding=encoding, skip=n) for n in (less, skip))
    if left is None or start is None or left.line == start.line or len(left.cells) != len(entry["headers"]):
        return None
    return (
        f"The remembered --csv skip={skip} leaves out line {left.line} of {source.name} "
        f"({', '.join(shown_header(cell) for cell in left.cells)}), which reads as a transaction. "
        f"Pass --csv skip={less} to import it."
    )


def _reads_header(source: Path, delimiter: str, headers: Any, skip: int = 0, headerless: bool = False) -> bool:
    """Whether a remembered delimiter still reads this file's header as the remembered one."""
    from cli.csv_mapper import header_signature, probe_decoding, read_header

    try:
        found = read_header(
            source, delimiter=delimiter, encoding=probe_decoding(source), skip=skip, headerless=headerless
        )
    except (UsageError, OSError):
        return False
    return found is not None and header_signature(found) == header_signature(headers)


def _is_multibyte_utf8(source: Path) -> bool:
    """Whether the file is valid UTF-8 that uses multi-byte sequences.

    Such a file is not cp1252 or latin-1 text: decoding it with either
    turns every accented letter into two or three wrong ones. Pure ASCII
    reads the same under all three, so it settles nothing.
    """
    try:
        data = source.read_bytes()
        data.decode("utf-8")
    except (UnicodeDecodeError, OSError):
        return False
    return not data.isascii()


def _legacy_encoding_notice(source: Path, encoding: str, spelled: Callable[[str], str]) -> str | None:
    """Recheck a remembered legacy decoding without guessing its code page; `spelled` as in `refuse_undecodable`."""
    try:
        source.read_bytes().decode("utf-8")
    except UnicodeDecodeError:
        return (
            f"Remembered --csv encoding={encoding} may misread {source.name}: non-UTF-8 bytes do not identify "
            "their code page. Re-save the export as UTF-8, or confirm its encoding and pass "
            f"--csv {spelled(f'encoding={encoding}')} explicitly. The remembered mapping is unchanged."
        )
    except OSError:
        pass  # The normal source read reports its access failure.
    return None


def _remember_csv(
    file: Path,
    spec: dict[str, Any],
    notes: list[str],
    *,
    sign_change: tuple[Path, bool] | None = None,
    digest: str | None = None,
    importer: Path | None = None,
    chosen: bool = True,
    quiet: bool = False,
    opened: Collection[str] = (),
    idle: dict[str, list[str]] | None = None,
    settled: bool = False,
) -> bool:
    """Persist what read a header row for an account, without re-reading a source already imported.

    `spec` holds the settings of a column mapping, or only the header row and
    account of one that has not changed or of a file `importer` read. `chosen`
    says an explicit `--csv` or `--config` made it the reading of the header
    row; the file itself (`digest`) is remembered with what read it either way,
    so the run that follows a preview reads it the same (w1/745). Releases
    through 0.5.0 skip an entry without a mapping, and keep it.

    `opened` are the accounts of `spec` the ledger was seen to open, and
    `idle` the other accounts of the header row that it has dropped or closed,
    with those that hold the entries imported into them. This account
    `replaces` one whose entries it holds, one that had replaced it, and the
    only one left when it was typed for the first time. A run that chose this
    account over them (`settled`) passes over the rest, so the next one can
    too. No entry is removed for them: the ledger may be on another branch
    today (w1/748).

    A failed save is named in `notes` as well as on stderr, so the JSON
    envelope of the import that succeeded says its settings were not kept;
    `quiet` is for a run without flags that had none to save.
    """
    from cli.csv_mapper import header_signature

    headers = spec.get("headers")
    if not headers:
        return False
    record = _csv_record(file)
    reader = str(importer) if importer is not None else None
    account = _nfc(spec["account"])
    try:
        wanted = header_signature(headers)
        with _memory_lock(record):
            stored = _stored_sources(_csv_record(file, reading=True))

            def same_entry(entry: dict[str, Any]) -> bool:
                return header_signature(entry.get("headers")) == wanted and _same_account(
                    entry.get("account"), spec["account"]
                )

            # The entry as it stands now, not as this run read it before the
            # import: a concurrent preview's file would otherwise fall off its
            # maps (w5/886).
            latest = next((entry for entry in stored if same_entry(entry)), None)
            if sign_change is not None:
                spec = {**spec, **_signed(_sign_ledger_files(latest or spec), sign_change[0], ledger=sign_change[1])}
            entry = {**(latest or {}), **spec}
            came_after = {_nfc(other["account"]) for other in stored if account in _names(other, "replaces")}
            replaced = {name for other in stored if not same_entry(other) for name in _names(other, "replaces")}
            idle = idle or {}
            former = [name for name, holders in idle.items() if account in holders or name in came_after]
            unclaimed = [name for name, holders in idle.items() if not holders and name not in replaced]
            if latest is None and not former and len(unclaimed) == 1:
                former = unclaimed
            _name_accounts(entry, latest, opened, former, passed_over=idle if settled else ())
            mapped = isinstance(entry.get("mapping"), str)
            if not mapped and reader is None:
                return False
            was = latest.get("importer") if latest is not None else None
            was = was if isinstance(was, str) else None
            # A run that typed neither flag chooses nothing, unless nothing usable was chosen before it.
            unset = not mapped if was is None else not os.path.isfile(was)
            now = reader if chosen or (reader is not None and unset) else was
            files = _file_readers(latest)
            if digest is not None and files.get(digest, "") != reader:
                files.pop(digest, None)
                files[digest] = reader
            entry = {**entry, "importer": now, "files": dict(list(files.items())[-_REMEMBERED_FILES:])}
            skips = sorted({*_entry_skips(latest or {}), *_entry_skips(entry)})
            if len(skips) > 1:
                entry["skips"] = skips
            sources = []
            for other in stored:
                if same_entry(other):
                    # Moved to the end only by a choice, so the last one is the last choice (`_one_per_account`).
                    if not chosen and entry not in sources:
                        sources.append(entry)
                    continue
                readers = _file_readers(other)
                if digest in readers:
                    # A file has one reading. When the same file now goes to
                    # another account by an importer, the importer was
                    # corrected: an account it read nothing else for was not one.
                    del readers[digest]
                    if reader is not None and not readers and not isinstance(other.get("mapping"), str):
                        continue
                    other = {**other, "files": readers}
                for key in ("replaces", "passed_over"):
                    if account in (listed := _names(other, key)):
                        # It is in use again, so the header row is not the other account's alone.
                        listed.remove(account)
                        other = {name: value for name, value in other.items() if name != key}
                        other |= {key: listed} if listed else {}
                sources.append(other)
            if entry not in sources:
                sources.append(entry)
            if sources != stored or not quiet:
                atomic_write(record, json.dumps({"sources": sources}))
    except OSError as exc:
        unsaved = (
            _unsaved_importer(exc)
            if importer is not None
            else f"Could not remember the column mapping: {exc}. Pass --csv on the next import."
        )
        if not quiet and unsaved not in notes:
            notes.append(unsaved)
            output.note(unsaved)
        return False
    # Shared by another account, the header row is refused without flags whatever was chosen.
    shared = any(header_signature(other["headers"]) == wanted for other in sources if other is not entry)
    if chosen and latest is not None and mapped and (was is None) != (now is None) and not shared:
        taken = (
            f"Without flags, bea now reads this header row for {account} with these importers, not with the column "
            f"mapping it remembers. To go back to that, pass {_mapping_flags(entry)}."
            if now is not None
            else f"Without flags, bea now reads this header row for {account} with this column mapping, not with the "
            f"importers in {was}."
        )
        notes.append(taken)
        output.note(taken)
    return True


def _name_accounts(
    entry: dict[str, Any],
    latest: dict[str, Any] | None,
    opened: Collection[str],
    replaces: Collection[str],
    *,
    passed_over: Collection[str] = (),
) -> None:
    """Bring the lists of names in an entry (`_names`) up to date before it is saved; an empty one is not written."""
    names = [_nfc(name) for name in (entry.get("account"), entry.get("default_account")) if isinstance(name, str)]
    # Once seen open, always seen: a name the ledger has since dropped must not look like one that never was there.
    before = [
        _nfc(name)
        for name in ((latest or {}).get("account"), (latest or {}).get("default_account"))
        if isinstance(name, str)
    ]
    unopened = [
        name
        for name in names
        if name not in opened and (name not in before or name in _names(latest or {}, "unopened"))
    ]
    former = [name for name in dict.fromkeys([*_names(entry, "replaces"), *replaces]) if name != names[0]]
    passed = dict.fromkeys([*_names(entry, "passed_over"), *passed_over])
    passed_over = [name for name in passed if name != names[0] and name not in former]
    for key, listed in (("unopened", unopened), ("replaces", former), ("passed_over", passed_over)):
        entry.pop(key, None)
        if listed:
            entry[key] = listed


def _mapping_flags(entry: dict[str, Any], *, account: str | None = None) -> str:
    """The flags that read a header row by its columns: the mapping remembered for it, or `--csv auto`."""
    mapping = entry.get("mapping")
    account = account or shlex.quote(entry["account"])
    return f"--csv {_shell_spec(mapping) if isinstance(mapping, str) else 'auto'} --account {account}"


def _remember_ofx(
    file: Path,
    spec: dict[str, Any],
    notes: list[str],
    *,
    opened: Collection[str],
    digest: str | None = None,
    chosen: bool = False,
) -> bool:
    """Persist a resolved OFX source account, replacing the entry for that account.

    Another bank's entry under the same account number is kept (w5/1031); a
    legacy entry for the number, which cannot prove its bank, is replaced
    by this explicitly chosen one. `chosen` says that `--ofx` was typed, so
    bea reads the account from now on, whatever importers the ledger has. A
    failed save is named in `notes` as well
    as on stderr, so the JSON envelope of the import that succeeded says its
    settings were not kept.
    """
    acctid = spec.get("acctid")
    if not acctid:
        return False
    identity = _entry_identity(spec)
    record = _ofx_record(file)
    try:
        with _memory_lock(record):
            stored = _stored_ofx_entries(_ofx_record(file, reading=True))
            accounts = [
                entry
                for entry in stored
                if not (entry["acctid"] == acctid and _entry_identity(entry) in (identity, None))
            ]
            latest = next((entry for entry in stored if _entry_identity(entry) == identity), None)
            former = []
            if _has_ofx_settings(latest):
                former = [_nfc(latest["account"]), *_names(latest, "replaces")]
            spec = _with_reader(spec, latest, digest, None, chosen=chosen)
            _name_accounts(spec, latest, opened, former)
            atomic_write(record, json.dumps({"accounts": [*accounts, spec]}))
        return True
    except OSError as exc:
        notes.append(f"Could not remember the OFX account: {exc}. Pass --account on the next import.")
        output.note(notes[-1])
        return False


def _with_reader(
    entry: dict[str, Any], latest: dict[str, Any] | None, digest: str | None, reader: str | None, *, chosen: bool
) -> dict[str, Any]:
    """An OFX entry with what read this file: an importer's path, or None for bea itself.

    Only a typed `--config` or `--ofx` (`chosen`) makes it what reads the bank
    account, in `importer`, which is missing until then. Releases through
    0.6.0 know neither key: they keep both in entries they do not save.
    """
    files = _file_readers(latest)
    if digest is not None and files.get(digest, "") != reader:
        files.pop(digest, None)
        files[digest] = reader
    entry = {key: value for key, value in entry.items() if key != "importer"}
    if chosen:
        entry["importer"] = reader
    elif latest is not None and "importer" in latest:
        entry["importer"] = latest["importer"]
    return {**entry, "files": dict(list(files.items())[-_REMEMBERED_FILES:])}


def _remember_ofx_reader(
    file: Path,
    identities: Sequence[OfxIdentity],
    digest: str | None,
    importer: Path | None,
    *,
    chosen: bool,
) -> bool:
    """Persist what read an OFX file, beside the settings of its bank accounts, which stay as they are.

    An account with no settings gets an entry without an `account`, which
    releases through 0.6.0 skip, and drop when they save one of their own.
    False when it cannot be saved, which a run that chose an importer says of
    the importer's own record, in the same folder (`_remember_config`).
    """
    record = _ofx_record(file)
    reader = str(importer) if importer is not None else None
    try:
        with _memory_lock(record):
            stored = _stored_ofx_entries(_ofx_record(file, reading=True))
            accounts = list(stored)
            for identity in identities:
                latest = next((entry for entry in stored if _entry_identity(entry) == identity), None)
                known = latest or {"acctid": identity[1], "bankid": identity[0]}
                entry = _with_reader(known, latest, digest, reader, chosen=chosen)
                accounts = [entry if other is latest else other for other in accounts]
                if latest is None:
                    accounts.append(entry)
            if accounts != stored:
                atomic_write(record, json.dumps({"accounts": accounts}))
        return True
    except OSError:
        return False


def _row_text(row: dict[str, Any]) -> str:
    """What the preview table calls a row: its payee and narration, or the directive an importer returned.

    A `balance` or `pad` row was blank but for its date, and the amount asserted stood only in the diff (w1/720).
    """
    directive = re.match(r"\S+ +(?!txn\b)([a-z]{2,} .*)", row["entry"])
    return directive[1] if directive else " / ".join(v for v in (row["payee"], row["narration"]) if v)


def import_entries(
    source: Annotated[
        Path,
        typer.Argument(
            help="Bank/card export: a CSV for --csv, OFX/QFX for --ofx, or a file a configured importer recognizes"
        ),
    ],
    csv_mapping: Annotated[
        str | None,
        typer.Option(
            "--csv",
            help="Column mapping (date=Date, amount=Amount, narration=Description, ...; delimiter=';' overrides "
            "detection, encoding=cp1252 overrides UTF-8, decimal=comma|point forces the convention, skip=2 skips "
            "leading rows, header=none names the columns of a file with no header row by position: date=1), or "
            "'auto' to read the header row; no Python importer needed",
        ),
    ] = None,
    csv_account: Annotated[str | None, typer.Option("--account", help="Source account for --csv or --ofx rows")] = None,
    ofx: Annotated[
        bool,
        typer.Option(
            "--ofx", help="OFX/QFX bank export; detected from the file when omitted, no Python importer needed"
        ),
    ] = False,
    date_format: Annotated[
        str | None,
        typer.Option("--date-format", help="strptime date format for --csv; inferred from the file if unset"),
    ] = None,
    delimiter: Annotated[
        str | None,
        typer.Option(
            "--delimiter",
            help="CSV field delimiter for --csv: ',', ';', '|', or 'tab' (detected from the header when omitted)",
            # Each one's name, which `parse_delimiter` takes too: a bare `;` or
            # `|` completed into a command line would end it (w1/483).
            autocompletion=fixed_values(_SEPARATOR_NAMES.values()),
        ),
    ] = None,
    rules_file: Annotated[
        Path | None,
        typer.Option("--rules", click_type=NonEmptyPath(), help="TOML categorization rules for --csv or --ofx rows"),
    ] = None,
    default_account: Annotated[
        str | None,
        typer.Option(
            "--default-account",
            help="Counter account for --csv or --ofx rows no rule matches "
            "[default: Expenses:Uncategorized, under the ledger's own expenses root]",
        ),
    ] = None,
    config: Annotated[
        Path | None,
        typer.Option("--config", help="Trusted Python CONFIG file; reuses a previously selected path for this ledger"),
    ] = None,
    importer_name: Annotated[str | None, typer.Option("--importer", help="Importer name when multiple match")] = None,
    apply: Annotated[bool, typer.Option("--apply", help="Validate and write the previewed entries")] = False,
    duplicates: Annotated[
        Duplicates, typer.Option("--duplicates", help="Decision for possible duplicates; exact IDs are always skipped")
    ] = Duplicates.review,
    id_key: Annotated[
        list[str] | None,
        typer.Option(
            "--id-key",
            help="Stable bank ID metadata key; repeat as needed (default: common bank ID keys). "
            "import-id and import-id-2 always match regardless.",
        ),
    ] = None,
    into: Annotated[
        Path | None,
        typer.Option("--into", click_type=IntoPath(), help="Write to an included file, relative to the root ledger"),
    ] = None,
    allow_errors: Annotated[
        bool,
        typer.Option(
            "--allow-errors",
            help="Preview and apply over semantic ledger errors such as a failing balance assertion; "
            "syntax errors still block",
        ),
    ] = False,
) -> None:
    """Preview bank-export entries; write with --apply.

    A CSV needs no Python importer: name its columns with --csv, or let bea
    read the header row, and categorize with --rules. An OFX/QFX export needs
    none either: bea detects it and reads its statements, with --account
    naming the export's account. Other formats go through a configured
    importer's Beangulp identify/account/extract interface. Possible
    duplicates require an explicit --duplicates skip/include decision before
    applying.
    """
    from cli.csv_mapper import (
        date_order,
        detect_delimiter,
        first_transaction,
        header_row,
        infer_date_format,
        inspect_date_column,
        matches_known_date,
        parse_delimiter,
        parse_mapping,
        refuse_undecodable,
        split_spec,
        validate_reading_keys,
    )
    from cli.engine import launch

    file = context.current().entry_file()
    # A write through an included leaf is the root's: its memory is kept per
    # root, and `target.file` names the root, as the same import with
    # `--into` does. Resolved here, before memory is read (w5/613).
    redirect: str | None = None
    if into is None:
        resolved = launch.helper_json(["root", "--file", str(file)])
        if resolved.get("root"):
            file, into, redirect = Path(resolved["root"]), Path(resolved["into"]), resolved.get("note")
            if redirect:
                output.note(redirect)
    source = expand_path(source, "import source")
    if date_format is not None and not date_format.strip():
        # An empty value is not an omitted one (w5/239): read as unset, it was
        # remembered as `""` and refused every later plain import (w5/385).
        raise UsageError(
            f"--date-format {date_format!r} is empty; omit it to infer the file's date format, or give a strptime "
            "format such as %Y-%m-%d. Nothing was saved."
        )
    flag_delimiter: str | None = parse_delimiter(delimiter) if delimiter is not None else None
    csv_delimiter: str | None = flag_delimiter
    csv_encoding = "utf-8"
    csv_decimal: str | None = None
    csv_skip: int | None = None
    # `header=none` typed in --csv: the file has no header row (w1/540). The
    # mapping read below carries it; this is for the recall before that.
    typed_headerless: bool | None = None
    csv_headerless = False
    if csv_mapping is not None and config is not None:
        raise UsageError("Pass --csv or --config, not both.")
    if ofx and (csv_mapping is not None or config is not None):
        raise UsageError("Pass only one of --csv, --config, or --ofx.")
    if is_descriptor_path(source) and (held_descriptor(source) is None or source.is_file()):
        # The export is read here and by the engine child through one shared
        # offset, so a descriptor cannot pass through like --rules does; it
        # is refused by name instead of failing mid-import. A held pipe keeps
        # the w5/436 wording below (w5/792).
        raise UsageError(f"Export {source} is a file descriptor, not a file. Save it to a file and import that file.")
    if not source.is_file():
        if not os.path.lexists(source):
            raise UsageError(f"Export file not found: {source}")
        remedy = "Name the export file inside it." if source.is_dir() else "Save it to a file and import that file."
        raise UsageError(f"Export {output.not_a_file(source)}. {remedy}")
    source = source.resolve()
    # The engine child reads these, and does not inherit the descriptor a
    # `<(…)` passes as `/dev/fd/N`: "Bad file descriptor", or a config "not
    # found" right after "Using importers from" it (w5/582). A held
    # `--rules` descriptor that names a regular file passes through instead,
    # and is never remembered: descriptor 0 rides the inherited stdin, the
    # rest ride `pass_fds` (w5/792). `--config` cannot pass through: the
    # engine runs it with `runpy`, which opens it twice, and the two opens
    # share one offset, so the config imports empty.
    descriptor_fds: list[int] = []
    for flag, named in (("--rules", rules_file), ("--config", config)):
        path = expand_path(named, flag) if named is not None else None
        if path is None:
            continue
        if is_descriptor_path(path):
            held = held_descriptor(path)
            if flag == "--config":
                if held is None or path.is_file():
                    raise UsageError(
                        f"{flag} {path} is a file descriptor, not a file. Save it to a file and pass that file."
                    )
                # A held pipe keeps the w5/582 refusal: fall through.
            else:
                if held is None:
                    raise UsageError(
                        f"{flag} {path} is a file descriptor this process does not hold open. "
                        "Redirect a file into it, or save it to a file and pass that file."
                    )
                if held > 0 and not path.is_file():
                    raise UsageError(f"{flag} {output.not_a_file(path)}. Save it to a file and pass that file.")
                if held > 0:
                    descriptor_fds.append(held)
                continue
        if os.path.lexists(path) and not path.is_file():
            raise UsageError(f"{flag} {output.not_a_file(path)}. Save it to a file and pass that file.")

    csv_request: str | None = csv_mapping
    config_to_remember: Path | None = None
    csv_to_remember: dict[str, Any] | None = None
    # What this run reads the file with, kept beside the header row it has: the
    # next run without flags follows it (w1/745).
    source_digest: str | None = None
    statement_header: list[str] | None = None
    recalled: _Reading | None = None
    remembered: dict[str, Any] | None = None
    headers: list[str] | None = None
    recalled_importer: _Reading | None = None
    ofx_to_remember: dict[str, Any] | None = None
    ofx_mode = ofx
    ofx_origin = "--ofx"
    ofx_identity: OfxIdentity | None = None
    ofx_recalled: dict[str, Any] | None = None
    # The bank accounts of an OFX file, and the importer that was chosen to read it or them.
    ofx_identities: list[OfxIdentity] = []
    ofx_importer: Path | None = None
    # What a run says when its importer and remembered settings can both read the account, and neither was chosen.
    unsettled: str | None = None
    # The sign this run chose for its own file, applied to the stored entry
    # under the record lock: the map in `csv_to_remember` predates it (w5/886).
    sign_change: tuple[Path, bool] | None = None
    discarded_note: str | None = None
    # Said once the run has saved that an OFX account goes to another reader than before.
    chosen_notes: list[str] = []
    csv_origin = "--csv"
    csv_run_account: str | None = csv_account
    csv_rules_arg: Path | None = None
    rules_is_descriptor = False
    if rules_file is not None:
        expanded_rules = expand_path(rules_file, "--rules")
        # A descriptor passes through as spelled: resolving it names
        # nothing stable, and on Linux names the redirect target, which must
        # not be remembered as the rules (w5/792).
        rules_is_descriptor = is_descriptor_path(expanded_rules)
        csv_rules_arg = expanded_rules if rules_is_descriptor else expanded_rules.resolve()
    remembered_run = False
    recalled_sign_ledger = False
    inferred_notes: list[str] = []
    recall_notes: list[str] = []
    config_notes: list[str] = []
    memory_note = _memory_unreadable(file)
    if memory_note is not None:
        config_notes.append(memory_note)
    recalled_date_format: str | None = None
    recalled_source: str | None = None
    # Only a date format the caller chose is remembered as a setting. An
    # inferred one belongs to the file it was read from, and two exports can
    # share a header row without sharing a date convention. What a file's
    # dates proved is kept apart, only to break a later export's tie (w1/379).
    chosen_date_format = date_format
    date_format_inferred = False
    # An inferred timed column's time is read row by row, and when no one
    # strptime format reads every row's time, none is offered to paste (w1/417).
    times_per_row = times_vary = False
    zones: tuple[str, ...] = ()
    date_proof: str | None = None
    earlier_proof: tuple[str, str] | None = None
    chosen_default_account = default_account
    # Likewise a delimiter: one detected for this file belongs to this file,
    # and forcing it onto the next export sharing the header refused a re-save
    # with another separator for "lacking" a column it plainly had (w5/077).
    chosen_delimiter = flag_delimiter
    if chosen_delimiter is None and csv_mapping is not None and csv_mapping.strip().casefold() != "auto":
        try:
            chosen_delimiter = parse_mapping(csv_mapping).delimiter
        except UsageError:
            chosen_delimiter = None
    carried_delimiter = chosen_delimiter
    typed_keys: Any = None
    sign_typed = False
    # Memory's own note on the file's sign spoke, so the engine asks nothing more about it (w32/002).
    sign_noted = False
    # What the ledger says of remembered accounts, each asked for once: only a run whose header row belongs to
    # another account than the one typed, or to several, pays for this second load (w1/748).
    account_states: dict[str, _State] = {}

    def ask_ledger(names: Sequence[str]) -> dict[str, _State] | None:
        if asked := [name for name in names if name not in account_states]:
            flags = [part for name in asked for part in ("--account", name)]
            try:
                answered = launch.helper_json(["remembered-accounts", "--file", str(file), *flags])
            except BeaError:
                return None  # The import loads the ledger too, and says what is wrong with it.
            if not answered["complete"]:
                return None
            account_states.update((name, _State(**state)) for name, state in answered["accounts"].items())
        return account_states

    def account_today(entry: dict[str, Any]) -> str | None:
        """The word to print for a remembered account that the ledger no longer opens, None for one that it does."""
        known = ask_ledger([_nfc(entry["account"])])
        return "ACCOUNT" if known is not None and _dropped(entry, known) else None

    def flags_today(entry: dict[str, Any]) -> str:
        """`_mapping_flags`, without the name of an account that the ledger no longer opens."""
        return _mapping_flags(entry, account=account_today(entry))

    def without_importer(*, account_only: bool = False) -> str | None:
        """The flags that read this export without the importers that were to, or None when bea cannot read it.

        With `account_only`, those that go beside `--rules` and the like typed on this command line.
        """
        if ofx_identities or _looks_like_ofx(source):
            if not _ofx_reads(source, ofx_identities):
                return None
            entry = _find_ofx_entry(file, ofx_identities[0])
            if not _has_ofx_settings(entry):
                return _ofx_flags(None)
            kept = {**entry, "rules": None, "default_account": None} if account_only else entry
            return _ofx_flags(kept, account=account_today(entry))
        try:
            read = _inferred_mapping(
                source, explicit=False, notes=[], delimiter=csv_delimiter, encoding=csv_encoding, skip=csv_skip or 0
            )
        except UsageError:
            return None
        return "--csv auto --account ACCOUNT" if read is not None else None

    def importer_recognizes(importer: Path) -> bool | None:
        """Whether a remembered importer recognizes this export; None when it cannot say, as importing then tells."""
        try:
            answered = launch.helper_json(["importer-recognizes", "--config", str(importer), "--source", str(source)])
        except BeaError:
            return None
        recognized: bool | None = answered["recognized"]
        return recognized

    def importer_before(identity: OfxIdentity) -> Path | None:
        """The importer that read this bank account without flags until now, or None when none did."""
        choice = _ofx_choice(file, [identity], None)
        if choice.builtin or choice.importer is not None:
            return choice.importer
        try:
            selected = _config_available(file, [])
        except UsageError:
            return None
        return selected[0] if selected is not None and importer_recognizes(selected[0]) else None

    def beside_typed(part: str) -> str:
        """The `--csv` value a refusal or note prints to add `part`: what was typed, with `part` in place of its key.

        Alone, `encoding=cp1252` or `sign=ledger` dropped the rest of what
        was typed, and following it booked other amounts (w1/648).
        """
        typed = "" if csv_mapping is None or csv_mapping.strip().casefold() == "auto" else csv_mapping
        return _keyed_spec(_strip_spec_keys(typed, {part.partition("=")[0]}), part, None)

    def recalled_flags(date_format: str | None, *, rules: bool = True) -> list[str]:
        """A remembered run's flags beside `--csv` and `--account`, which a pasted `--csv` does not replay."""
        flags = []
        # One read from this file is not a remembered setting: its own
        # note states it (w1/379).
        if date_format is not None and not date_format_inferred:
            flags.append(shlex.join(["--date-format", date_format]))
        if rules and csv_rules_arg is not None and not rules_is_descriptor:
            flags.append(shlex.join(["--rules", str(csv_rules_arg)]))
        if default_account is not None:
            flags.append(f"--default-account {default_account}")
        return flags

    def recalled_line(date_format: str | None, *, rules: bool = True) -> str:
        """Every setting of a remembered run as the flags that paste back; `rules=False` leaves out `--rules`."""
        settings = ["--ofx"]
        if not ofx_mode:
            columns_only = _strip_spec_keys(csv_request or "", {"delimiter", "encoding", "decimal", "skip", "sign"})
            if recalled_sign_ledger:
                columns_only = f"{columns_only},sign=ledger"
            if csv_encoding != "utf-8":
                # One --csv keeps the echoed columns when the line is pasted.
                columns_only = f"{columns_only},encoding={csv_encoding}"
            if csv_decimal is not None:
                columns_only = f"{columns_only},decimal={csv_decimal}"
            if csv_skip is not None:
                columns_only = f"{columns_only},skip={csv_skip}"
            settings = [f"--csv {_shell_spec(columns_only)}"]
        if csv_run_account is not None:
            settings.append(shlex.join(["--account", csv_run_account]))
        settings += recalled_flags(date_format, rules=rules)
        if not ofx_mode and carried_delimiter is not None:
            settings.append(f"--delimiter {_display_delimiter(carried_delimiter)}")
        return " ".join(settings)

    def recalled_note(date_format: str | None) -> str:
        """Which settings memory supplied, and the export they were saved from when it was another one."""
        settings = recalled_line(date_format)
        if recalled_source is not None and recalled_source != source.name:
            return f"Using settings remembered from {recalled_source} for {source.name}: {settings}."
        return f"Using remembered settings for {source.name}: {settings}."

    def settings_notes(date_format: str | None, *, refusal: bool = False) -> list[str]:
        """Resolved settings for output; only recalled or inferred settings enrich refusals."""
        if refusal and csv_origin == "--csv":
            return []
        frontend_notes: list[str] = [*config_notes]
        if remembered_run:
            frontend_notes.append(recalled_note(date_format))
        elif csv_origin == "inferred --csv":
            frontend_notes.append(
                f"Read the column mapping from the header row: --csv {_shell_spec(csv_request or '')}"
                + (f" --date-format {shlex.quote(date_format)}" if date_format is not None else "")
                + ". Pass --csv to override."
            )
        else:
            delimiter_note = (
                f", delimiter {_display_delimiter(csv_delimiter)}"
                if csv_delimiter is not None and csv_delimiter != ","
                else ""
            )
            encoding_note = f", encoding {csv_encoding}" if csv_encoding != "utf-8" else ""
            decimal_note = f", decimal {csv_decimal}" if csv_decimal is not None else ""
            skip_note = f", skip {csv_skip}" if csv_skip is not None else ""
            header_note = ", no header row" if csv_headerless else ""
            frontend_notes.append(
                f"Using column mapping (--csv{delimiter_note}{encoding_note}{decimal_note}{skip_note}{header_note})."
            )
        frontend_notes.extend(recall_notes)
        frontend_notes.extend(inferred_notes)
        return frontend_notes

    @contextmanager
    def preserve_settings_notes(*, failed_inference: bool = False) -> Iterator[None]:
        """Keep known settings on early refusals without claiming inference succeeded."""
        try:
            yield
        except UsageError as exc:
            notes = (
                [*config_notes, *recall_notes, *inferred_notes]
                if failed_inference
                else settings_notes(date_format, refusal=True)
            )
            exc.details = list(dict.fromkeys([*notes, *exc.details]))
            raise

    def ofx_notes(*, refusal: bool = False) -> list[str]:
        """Resolved OFX settings for output; only recalled or detected settings enrich refusals."""
        if refusal and ofx_origin == "--ofx":
            return []
        notes = [*config_notes]
        if remembered_run:
            notes.append(recalled_note(None))
        elif ofx_origin == "detected --ofx":
            notes.append(f"Detected {source.name} as an OFX export; parsed with beangulp's OFX importer.")
        else:
            notes.append("Using OFX import (--ofx).")
        notes.extend(recall_notes)
        return notes

    if csv_request is not None:
        # `--csv auto` listed a QIF's `!Type:Bank` as "its columns", and a
        # mapping said the file "lacks" them; no mapping can read it (w5/846).
        _refuse_not_csv(source)
    if csv_request is not None and csv_request.strip().casefold() == "auto":
        with preserve_settings_notes(failed_inference=True):
            csv_request = _inferred_mapping(
                source,
                explicit=True,
                notes=inferred_notes,
                delimiter=csv_delimiter,
                encoding=csv_encoding,
                account=csv_account,
                skip=csv_skip or 0,
            )
        csv_origin = "inferred --csv"
    if csv_request is not None and csv_request.strip().casefold() != "auto":
        try:
            peek = parse_mapping(csv_request)
            malformed = False
            sign_typed = any(part.partition("=")[0].strip() == "sign" for part in split_spec(csv_request))
        except UsageError:
            # The mapping itself is judged later, with more context; the keys
            # that decide how the file is read are judged now (w5/332), and
            # read with: decoded as UTF-8 instead, a cp1252 export failed
            # first, asking for the encoding= the spec held (w1/573).
            peek = validate_reading_keys(csv_request)
            malformed = True
        if peek.encoding is not None:
            # The decoding key applies before any read, so detection itself
            # decodes with it; the merge below re-applies it idempotently.
            csv_encoding = peek.encoding
        if peek.decimal is not None:
            # A typed convention wins over a remembered one, for this run
            # and — saved below — for the next flag-free one.
            csv_decimal = peek.decimal
        if peek.skip is not None:
            csv_skip = peek.skip
        if peek.headerless:
            typed_headerless = True
        if not peek.columns and not malformed:
            # Keys without columns (`encoding=`, `delimiter=`, `sign=` alone)
            # apply on top of the mapping remembered for this header and
            # account: `--csv sign=ledger` is what bea itself advises for
            # the next file, and re-inferring instead discarded the saved
            # mapping or failed on headers inference cannot read (w5/078).
            # With nothing remembered, decode with the keys and infer the
            # mapping like `auto`.
            _check_delimiter_conflict(flag_delimiter, peek.delimiter)
            if peek.delimiter is not None:
                csv_delimiter = peek.delimiter
            unused_notes: list[str] = []
            if (
                _recall_csv(
                    file,
                    source,
                    csv_account,
                    notes=unused_notes,
                    config_notes=[],
                    ask=ask_ledger,
                    skip=csv_skip,
                    headerless=typed_headerless,
                    keys_typed=True,
                )
                is not None
            ):
                typed_keys = peek
                csv_request = None
            else:
                recall_notes += unused_notes
                with preserve_settings_notes(failed_inference=True):
                    refuse_undecodable(source, csv_encoding, beside_typed)
                    csv_request = _inferred_mapping(
                        source,
                        explicit=True,
                        notes=inferred_notes,
                        delimiter=csv_delimiter,
                        encoding=csv_encoding,
                        account=csv_account,
                        keys=_reading_keys(csv_request),
                        skip=csv_skip or 0,
                        headerless=peek.headerless,
                    )
                if peek.sign != "bank" and csv_request is not None:
                    csv_request = f"{csv_request},sign={peek.sign}"
                if peek.decimal is not None and csv_request is not None:
                    csv_request = f"{csv_request},decimal={peek.decimal}"
                if peek.skip is not None and csv_request is not None:
                    csv_request = f"{csv_request},skip={peek.skip}"
                csv_origin = "inferred --csv"
    if ofx or (csv_mapping is None and _looks_like_ofx(source)):
        ofx_identities = _ofx_identities(source)
        source_digest = _source_sha256(source)
    if not ofx_mode and csv_mapping is None and config is None and _looks_like_ofx(source):
        # What was chosen for this bank account reads it. Where nothing was,
        # the importers of this ledger come first, as they did before choices
        # were kept, but only for a file they recognize: a broker's importer
        # refused the bank's statement each month, whose account and rules
        # were remembered all the time (w1/802). Explicit --ofx always wins.
        choice = _ofx_choice(file, ofx_identities, source_digest)
        ofx_importer = choice.importer
        ofx_mode = choice.builtin and importer_name is None
        if ofx_importer is None and not ofx_mode:
            if choice.missing is not None:
                config_notes.append(_ignored_importer(choice.missing))
            selected = _config_available(file, config_notes, builtin="--ofx --account ACCOUNT (without an importer)")
            settings = _find_ofx_entry(file, ofx_identities[0]) if len(ofx_identities) == 1 else None
            row_options = any(value is not None for value in (csv_account, rules_file, chosen_default_account))
            if selected is None:
                ofx_mode = True
            elif importer_name is None and (row_options or _has_ofx_settings(settings)):
                recognized = importer_recognizes(selected[0])
                ofx_mode = recognized is False
                if recognized and _has_ofx_settings(settings):
                    unsettled = (
                        f"bea also remembers how to read account {_ofx_label(ofx_identities[0])} without an importer: "
                        f"{_ofx_flags(settings, account=account_today(settings))}. These importers recognize "
                        f"{source.name}, so they read it as long as neither way was chosen for that account. To "
                        f"choose, import once with those flags, or with --config {shlex.quote(str(selected[0]))}."
                    )
        if ofx_mode:
            ofx_origin = "detected --ofx"
    if ofx_mode:
        ofx_identity = ofx_identities[0] if len(ofx_identities) == 1 else None
        if not ofx:
            ofx_recalled = _recall_ofx(file, source, csv_account, notes=recall_notes, ask=ask_ledger)
            if ofx_recalled is not None:
                if rules_file is None:
                    _drop_lost_rules(ofx_recalled, recall_notes)
                if recall_notes:
                    ofx_to_remember = ofx_recalled
                csv_run_account = csv_account or ofx_recalled["account"]
                remembered_run = True
                ofx_origin = "remembered --ofx"
                if isinstance(ofx_recalled.get("source"), str):
                    recalled_source = ofx_recalled["source"]
                if csv_rules_arg is None and isinstance(ofx_recalled.get("rules"), str):
                    csv_rules_arg = Path(ofx_recalled["rules"])
                if default_account is None and isinstance(ofx_recalled.get("default_account"), str):
                    default_account = ofx_recalled["default_account"]
                # An option typed on a recalled run wins for this run, so it
                # must also be what the next flag-free run replays (w5/073).
                typed_ofx = {
                    "rules": (
                        "--rules",
                        str(csv_rules_arg) if rules_file is not None and not rules_is_descriptor else None,
                    ),
                    "default_account": ("--default-account", chosen_default_account),
                }
                ofx_updates = {
                    key: (flag, value)
                    for key, (flag, value) in typed_ofx.items()
                    if value is not None and ofx_recalled.get(key) != value
                }
                if ofx_updates:
                    changes = []
                    for key, (flag, value) in ofx_updates.items():
                        change = f"{flag} {shlex.quote(value)}"
                        prior_value = ofx_recalled.get(key)
                        if isinstance(prior_value, str):
                            change += f" (was {shlex.quote(prior_value)})"
                        changes.append(change)
                    ofx_to_remember = {**ofx_recalled, **{key: value for key, (_, value) in ofx_updates.items()}}
                    discarded_note = (
                        f"Updated remembered settings for {source.name}: {', '.join(changes)}. "
                        "A flag-free run of this bank account now uses them."
                    )
    if not ofx_mode and csv_request is None and config is None:
        recalled = _recall_csv(
            file,
            source,
            csv_account,
            notes=recall_notes,
            config_notes=config_notes,
            ask=ask_ledger,
            skip=csv_skip,
            headerless=typed_headerless,
            keys_typed=typed_keys is not None,
        )
        remembered = recalled.entry if recalled is not None and recalled.importer is None else None
        if recalled is not None and recalled.importer is not None:
            recalled_importer = recalled
        elif recalled is not None and remembered is not None:
            if typed_keys is None and (undecided := _undecided_note(file, remembered)) is not None:
                inferred_notes.append(undecided)
            if rules_file is None:
                _drop_lost_rules(remembered, recall_notes)
            if recall_notes:
                csv_to_remember = remembered
            # Keys typed alone are read, and remembered, as part of the mapping.
            csv_request, keys_change = _with_typed_keys(remembered["mapping"], typed_keys)
            kept_mapping = csv_request
            csv_run_account = csv_account or remembered["account"]
            remembered_run = True
            csv_origin = "remembered --csv"
            if isinstance(remembered.get("source"), str):
                recalled_source = remembered["source"]
            if csv_rules_arg is None and isinstance(remembered.get("rules"), str):
                csv_rules_arg = Path(remembered["rules"])
            if default_account is None and isinstance(remembered.get("default_account"), str):
                default_account = remembered["default_account"]
            # A `""` saved before w5/385 refused every plain import: read it as unset.
            if date_format is None and isinstance(remembered.get("date_format"), str) and remembered["date_format"]:
                date_format = remembered["date_format"]
                recalled_date_format = remembered["date_format"]
            earlier_proof = _date_proof(remembered)
            # Older records also kept a detected separator inside the mapping.
            stored_delimiter = remembered.get("delimiter")
            try:
                recalled_spec = parse_mapping(csv_request)
            except UsageError:
                recalled_spec = None
            if recalled_spec is not None:
                stored_delimiter = stored_delimiter or recalled_spec.delimiter
                if typed_keys is not None and typed_keys.encoding is not None:
                    pass  # A typed decoding needs no second look: `csv_encoding` holds it.
                elif recalled_spec.encoding not in (None, "utf-8") and _is_multibyte_utf8(source):
                    # Re-validated per file, like the date format: two exports
                    # can share a header row without sharing an encoding, and
                    # the remembered codec would write mojibake here (w5/281).
                    # Only this run changes; the saved mapping keeps its key.
                    csv_request = _strip_spec_keys(csv_request, {"encoding"})
                    recall_notes.append(
                        f"Remembered --csv encoding={recalled_spec.encoding} does not match {source.name}, "
                        "which is UTF-8; read it as UTF-8. The remembered encoding still applies to files "
                        "that are not UTF-8."
                    )
                elif recalled_spec.encoding is not None:
                    # Detection below decodes the file, so the remembered
                    # decoding has to be in force before it runs.
                    csv_encoding = recalled_spec.encoding
                    if csv_encoding in {"cp1252", "latin-1"} and (
                        notice := _legacy_encoding_notice(source, csv_encoding, beside_typed)
                    ):
                        recall_notes.append(notice)
                csv_decimal = recalled_spec.decimal
                own_skip, csv_skip = recalled_spec.skip or 0, recalled_spec.skip
                if recalled.skip is not None and recalled.skip != own_skip:
                    # Fitted per file, like the delimiter below: only this run
                    # changes, and the saved mapping keeps its own.
                    csv_skip = recalled.skip
                    csv_request = _spec_with(csv_request, {"skip": str(csv_skip)})
                    recall_notes.append(
                        f"The remembered --csv skip={own_skip} does not fit {source.name}; read it with "
                        f"skip={csv_skip}, as an earlier export was."
                    )
                elif (typed_keys is None or typed_keys.skip is None) and (
                    left_out := _left_out_transaction(source, remembered, own_skip)
                ):
                    recall_notes.append(left_out)
            csv_request = _strip_spec_keys(csv_request, {"delimiter"})
            if csv_delimiter is None and isinstance(stored_delimiter, str):
                # Re-validated per file: the header matched under detection, so
                # a remembered separator that reads it differently is stale.
                if _reads_header(
                    source,
                    stored_delimiter,
                    remembered.get("headers"),
                    csv_skip or 0,
                    headerless=recalled_spec is not None and recalled_spec.headerless,
                ):
                    csv_delimiter = carried_delimiter = stored_delimiter
                else:
                    recall_notes.append(
                        f"Remembered --delimiter {_display_delimiter(stored_delimiter)} does not read "
                        f"{source.name}; detected its separator instead."
                    )
            # An option typed on a recalled run wins for this run, so it must
            # also be what the next flag-free run replays: otherwise `--apply`
            # recomputes without it and writes rows nobody reviewed (w5/073).
            typed = {
                "date_format": ("--date-format", chosen_date_format),
                # A typed descriptor run keeps the prior memory: it applies
                # to this run only (w5/792).
                "rules": (
                    "--rules",
                    str(csv_rules_arg) if rules_file is not None and not rules_is_descriptor else None,
                ),
                "default_account": ("--default-account", chosen_default_account),
                "delimiter": ("--delimiter", chosen_delimiter),
            }
            updates = {
                key: (flag, value)
                for key, (flag, value) in typed.items()
                if value is not None and remembered.get(key) != value
            }
            if updates or keys_change is not None:
                changes = [] if keys_change is None else [keys_change]
                for key, (flag, value) in updates.items():
                    show = _display_delimiter if key == "delimiter" else shlex.quote
                    change = f"{flag} {show(value)}"
                    prior_value = remembered.get(key)
                    if isinstance(prior_value, str):
                        change += f" (was {show(prior_value)})"
                    changes.append(change)
                csv_to_remember = {
                    **remembered,
                    "mapping": kept_mapping,
                    **{key: value for key, (_, value) in updates.items()},
                }
                discarded_note = (
                    f"Updated remembered settings for {source.name}: {', '.join(changes)}. "
                    "A flag-free run of this header now uses them."
                )
            sign_files = _sign_ledger_files(remembered)
            if sign_typed:
                # What the next flag-free run of this file must replay as
                # well. Sign stays out of the mapping; only the files it was
                # chosen for are recorded.
                csv_request = _strip_spec_keys(csv_request, {"sign"})
                recalled_sign_ledger = typed_keys.sign == "ledger"
                if recalled_sign_ledger:
                    csv_request = f"{csv_request},sign=ledger"
                signed = _signed(sign_files, source, ledger=recalled_sign_ledger)
                sign_files = signed["sign_ledger_files"]
                sign_change = (source, recalled_sign_ledger)
                csv_to_remember = {**(csv_to_remember or remembered), "source": source.name, **signed}
            elif sign_files:
                sign_noted = True
                # `sign=ledger` belongs to the files it was chosen for. Replaying
                # one of them keeps it, so `--apply` writes what the preview
                # showed; any other file sharing the header must say its sign.
                seeded_from = list(sign_files.values())[-1]
                current = _source_sha256(source)
                if current in sign_files:
                    recalled_sign_ledger = True
                    csv_request = f"{csv_request},sign=ledger"
                    recall_notes.append(
                        f"Re-applied sign=ledger: {source.name} is the file it was chosen for. "
                        f"Pass --csv {beside_typed('sign=bank')} to override."
                    )
                elif current is not None and source.name in sign_files.values():
                    # The same name with changed bytes — a pending row deleted,
                    # next month's export over the old path. Replaying the old
                    # sign would flip every amount, and reading it bank-signed
                    # already did (w5/754): refuse until the sign is said again.
                    raise UsageError(
                        f"{source.name} changed since sign=ledger was chosen for it, so its sign is no longer "
                        f"known. Pass --csv {beside_typed('sign=ledger')} to confirm it is still ledger-signed, "
                        "or sign=bank; nothing was written."
                    )
                else:
                    recall_notes.append(
                        f"{seeded_from} was imported with sign=ledger, but sign is never carried to another "
                        f"file: {source.name} is read bank-signed. Pass --csv {beside_typed('sign=ledger')} if it is "
                        "ledger-signed."
                    )
        elif config is None and _config_available(file, config_notes) is None:
            with preserve_settings_notes(failed_inference=True):
                csv_request = _inferred_mapping(
                    source,
                    explicit=False,
                    notes=inferred_notes,
                    delimiter=csv_delimiter,
                    encoding=csv_encoding,
                    account=csv_account,
                    skip=csv_skip or 0,
                )
            if csv_request is not None:
                csv_origin = "inferred --csv"

    csv_mode = csv_request is not None
    if csv_mapping is not None:
        with preserve_settings_notes():
            refuse_undecodable(source, csv_encoding, beside_typed)
    delimiter_detected = csv_mode and csv_delimiter is None
    if delimiter_detected:
        with preserve_settings_notes():
            csv_delimiter = detect_delimiter(source, encoding=csv_encoding, skip=csv_skip or 0)
    if csv_origin == "inferred --csv" and csv_request is not None:
        # The echoed spec carries what was assumed, so it pastes back verbatim.
        if csv_delimiter is not None and csv_delimiter != ",":
            csv_request = f"{csv_request},delimiter={_display_delimiter(csv_delimiter)}"
        elif chosen_delimiter == "," and detect_delimiter(source, encoding=csv_encoding, skip=csv_skip or 0) != ",":
            # Typed because detection picks another one: pasted without it, the line reads other columns (w1/648).
            csv_request = f"{csv_request},delimiter=comma"
        if csv_encoding != "utf-8":
            csv_request = f"{csv_request},encoding={csv_encoding}"
    argv = ["import", "--file", str(file), "--source", str(source), "--duplicates", duplicates.value]
    if apply:
        argv.append("--apply")
    if allow_errors:
        argv.append("--allow-errors")
    if into is not None:
        argv += ["--into", str(into)]
    for key in id_key or []:
        argv += ["--id-key", key]

    if csv_mode:
        if importer_name is not None:
            # The mirror of the refusal below: the column mapping has no named
            # importers, so the name would be dropped and the rows written (w5/240).
            mapping_source = {
                "inferred --csv": "the column mapping read from its header row",
                "remembered --csv": "the column mapping remembered for its header row",
            }.get(csv_origin, "the --csv column mapping")
            raise UsageError(
                f"--importer selects a Python importer by name, but this import reads {source.name} with "
                f"{mapping_source}, which has no named importers. Remove --importer, or choose a Python "
                "importer with --config FILE.",
                details=settings_notes(date_format, refusal=True),
            )
        if csv_run_account is None or csv_request is None:
            if csv_origin == "inferred --csv":
                raise UsageError(
                    f"Read a column mapping from the header row of {source.name} "
                    f"(--csv {_shell_spec(csv_request or '')}), but not which account the export belongs to. "
                    "Add --account ACCOUNT, naming the account it belongs to, or choose a Python importer with "
                    "--config FILE.",
                    # The settings notes too: an unreadable settings directory
                    # is why nothing was remembered here (w5/525).
                    details=settings_notes(date_format, refusal=True),
                )
            raise UsageError(
                # No example account: one that was never typed sent pasted
                # savings rows into checking (w5/470, w5/612).
                "--csv needs --account ACCOUNT, naming the account the export belongs to.",
                details=settings_notes(date_format, refusal=True),
            )
        mapping = parse_mapping(csv_request)
        spec_delimiter = mapping.delimiter
        with preserve_settings_notes():
            _check_delimiter_conflict(flag_delimiter, spec_delimiter)
        if spec_delimiter is not None:
            csv_delimiter = spec_delimiter
        if mapping.encoding is not None:
            csv_encoding = mapping.encoding
        csv_headerless = mapping.headerless
        if csv_headerless:
            # Before the date column is judged, here or by the engine under
            # --date-format: either way the header's `Date` was refused as a
            # malformed date (w1/554).
            header = header_row(
                source, csv_request, mapping, delimiter=csv_delimiter, encoding=csv_encoding, skip=csv_skip or 0
            )
            if header is not None:
                with preserve_settings_notes():
                    _refuse_header_row(source, csv_request, header, csv_run_account)
        else:
            transaction = first_transaction(source, delimiter=csv_delimiter, encoding=csv_encoding, skip=csv_skip or 0)
            if transaction is not None:
                with preserve_settings_notes():
                    _refuse_value_named(source, csv_request, mapping, transaction, csv_run_account)
        prior: dict[str, Any] | None = None
        if not remembered_run:
            # The entry this run replaces, read before the dates: a refresh
            # breaks a date tie with its proof as a flag-free run does, so the
            # remembered line pasted back reads the rows the same way.
            try:
                from cli.csv_mapper import read_header

                # With the separator in force, so the header remembered is the one read (w5/922).
                headers = read_header(
                    source,
                    delimiter=csv_delimiter,
                    encoding=csv_encoding,
                    skip=csv_skip or 0,
                    headerless=csv_headerless,
                )
                prior = _find_csv_entry(file, headers, csv_run_account or "")
            except UsageError:
                headers = None
                prior = None
            earlier_proof = _date_proof(prior)
        if date_format is None:
            with preserve_settings_notes():
                date_format, ambiguous, rejection, times_per_row, times_vary, zones = inspect_date_column(
                    source,
                    mapping.columns["date"],
                    delimiter=csv_delimiter,
                    encoding=csv_encoding,
                    mapped_columns=mapping.columns,
                    skip=csv_skip or 0,
                    headerless=csv_headerless,
                    # One source account's exports share a convention: what an
                    # earlier one proved decides a column that reads either way,
                    # which otherwise went month-first for a day-first bank.
                    prefer=earlier_proof[0] if earlier_proof is not None else None,
                )
            if rejection is not None and rejection.zone is not None:
                # `%Z` reads other zone names only on a computer in that zone,
                # so no --date-format is the way past it (w1/578).
                raise UsageError(
                    f"Row {rejection.row} (line {rejection.line}): cannot parse date {rejection.value!r} in column "
                    f"{mapping.columns['date']!r}: bea reads no zone named {rejection.zone!r}. It reads "
                    f"{_zone_names_read()} as their fixed offsets. Correct the cell to write the zone as an offset "
                    f"from UTC in place of {rejection.zone} (EST is -05:00, for example).",
                    details=settings_notes(None, refusal=True),
                )
            if rejection is not None:
                # No known format reads the whole column: name the cell that
                # ruled out the last one, never a format the user did not pick.
                if not rejection.first and not matches_known_date(rejection.value):
                    # Rows above parsed, and no known format reads this cell
                    # at all: it is a footer, not a wrongly-formatted date,
                    # and `--date-format` advice would send the user in
                    # circles (w5/758).
                    raise UsageError(
                        f"Row {rejection.row} (line {rejection.line}): {rejection.value!r} in column "
                        f"{mapping.columns['date']!r} is not a data row. Remove the line and import again.",
                        # The remembered-settings note first, as other refusals list it (w5/525).
                        details=settings_notes(None, refusal=True),
                    )
                fits = "any date format bea recognizes" if rejection.first else "the date format the rows above use"
                if rejection.mixed:
                    # An example spelled from this cell fails a row above, so
                    # it would only move the refusal up the file (w1/417).
                    raise UsageError(
                        f"Row {rejection.row} (line {rejection.line}): cannot parse date {rejection.value!r} in "
                        f"column {mapping.columns['date']!r} with {fits}, and no single --date-format reads it and "
                        "the rows above alike. Correct the cell, or the rows above, so the column writes every date "
                        "one way.",
                        details=settings_notes(None, refusal=True),
                    )
                # The example reads the cell it refuses and every row above,
                # or there is none: a fixed `%d.%m.%y` named a format that
                # could not (w1/415).
                example = rejection.example
                advice = (
                    f" (for example {shlex.join(['--date-format', example])})"
                    if example is not None
                    else ", spelled with %d for the day, %m the month, %Y the year and %H:%M the time"
                )
                raise UsageError(
                    f"Row {rejection.row} (line {rejection.line}): cannot parse date {rejection.value!r} in column "
                    f"{mapping.columns['date']!r} with {fits}. Correct the cell, or pass --date-format with the "
                    f"file's strptime format{advice}.",
                    # The remembered-settings note first, as other refusals list it (w5/525).
                    details=settings_notes(None, refusal=True),
                )
            date_format_inferred = True
            if zones:
                # Spelled with `%Z`, the format would read these rows only on
                # a computer in their zone, and keep no offset (w1/578).
                inferred_notes.append(
                    f"Read each row's time of day in column {mapping.columns['date']!r} on its own, with its zone "
                    f"name as a fixed offset ({_zone_offsets(zones)}). A --date-format's %Z reads only UTC, GMT "
                    "and this computer's own zone, and keeps no offset, so leave --date-format unset for this file."
                )
            elif times_vary:
                # The format spells the first row's time; pasted, it would
                # refuse the first row written another way (w1/417).
                inferred_notes.append(
                    f"Read each row's time of day in column {mapping.columns['date']!r} on its own: no single "
                    f"--date-format reads every row's time ({shlex.join(['--date-format', date_format or ''])} "
                    "spells the first row's), so leave --date-format unset for this file."
                )
            if date_format is None:
                date_format = "%Y-%m-%d"
            elif not ambiguous:
                date_proof = date_format
                changed = earlier_proof is not None and earlier_proof[0] != date_format
                if remembered_run or changed:
                    inferred_notes.append(
                        _proven_date_note(source.name, date_format, earlier_proof, per_row=times_vary)
                    )
                if remembered_run and isinstance(remembered, dict) and (earlier_proof is None or changed):
                    csv_to_remember = {
                        **(csv_to_remember or remembered),
                        "proven_date_format": date_format,
                        "proven_date_source": source.name,
                    }
            elif earlier_proof is not None and (
                date_format == earlier_proof[0]
                or (date_order(date_format) is not None and date_order(date_format) == date_order(earlier_proof[0]))
            ):
                order = date_order(date_format)
                inferred_notes.append(
                    f"Read {source.name} {f'{order} ' if order else ''}as {earlier_proof[1]} was "
                    f"({shlex.join(['--date-format', date_format])}): no day in it passes the twelfth, so its own "
                    "dates read either way. Pass --date-format if that is the wrong reading."
                )
            else:
                inferred_notes.append(
                    f"Dates parse as {date_format} but the column has no day past the twelfth, so day-first and "
                    "month-first cannot be told apart. Pass --date-format if that is the wrong reading."
                )
        elif recalled_date_format is not None:
            # A remembered format is re-validated against each file: two
            # exports can share headers without sharing a date convention.
            # Ambiguous files cannot prove a mismatch, so only an unambiguous
            # disagreement refuses; an unreadable column keeps the memory.
            with preserve_settings_notes():
                inferred_format, ambiguous = infer_date_format(
                    source,
                    mapping.columns["date"],
                    delimiter=csv_delimiter,
                    encoding=csv_encoding,
                    skip=csv_skip or 0,
                    mapped_columns=mapping.columns,
                    headerless=csv_headerless,
                    # The remembered choice competes too: a custom format that
                    # still reads every date is not a mismatch (w5/911).
                    also=[recalled_date_format],
                )
            if inferred_format is not None and not ambiguous and inferred_format != recalled_date_format:
                raise UsageError(
                    f"Remembered --date-format {shlex.quote(recalled_date_format)} does not match {source.name}, "
                    f"whose dates look like {inferred_format}. Pass --date-format {shlex.quote(inferred_format)} "
                    "(or --csv) for this file.",
                    details=settings_notes(date_format, refusal=True),
                )

        # The note's flags are paste-ready, so it offers no format that
        # refuses a row (w1/417).
        frontend_notes = settings_notes(None if times_vary else date_format)
        if rules_is_descriptor:
            frontend_notes.append(
                f"--rules {csv_rules_arg} is a file descriptor; it applies to this import only and is not "
                "remembered. The remembered rules, if any, still apply to later imports."
            )
        for line in frontend_notes:
            output.note(line)
        # The engine's parser rejects `delimiter=`, `encoding=`, `decimal=`,
        # `skip=`, and `header=` by design: the frontend owns the merge above
        # and forwards columns only.
        forward_spec = _strip_spec_keys(csv_request, {"delimiter", "encoding", "decimal", "skip", "header"})
        argv += ["--csv", forward_spec, "--account", csv_run_account, "--config-source", csv_origin]
        if csv_encoding != "utf-8":
            argv += ["--encoding", csv_encoding]
        if csv_decimal is not None:
            argv += ["--decimal", csv_decimal]
        if csv_skip is not None:
            argv += ["--skip", str(csv_skip)]
        if csv_headerless:
            argv.append("--no-header")
        argv += ["--date-format", date_format]
        if times_per_row:
            # Inferred from a timed column: the engine reads each row's time
            # as inference did, not through the first row's suffix (w1/417).
            argv.append("--time-per-row")
        if default_account is not None:
            # Unset, the engine derives it from the ledger's expenses root,
            # which only the loaded options can name.
            argv += ["--default-account", default_account]
        if csv_delimiter is not None:
            argv += ["--delimiter", "tab" if csv_delimiter == "\t" else csv_delimiter]
            if flag_delimiter is None and spec_delimiter is not None and csv_origin == "--csv":
                # Its advice names `delimiter=` in --csv, where it was given (w5/845).
                argv += ["--delimiter-source", "--csv"]
            elif delimiter_detected and spec_delimiter is None:
                # Not typed, so its advice may find the header row under another one (w1/747).
                argv += ["--delimiter-source", "detected"]
        if csv_rules_arg is not None:
            argv += ["--rules", str(csv_rules_arg)]
        if not sign_typed and not sign_noted:
            argv += ["--sign-advice", beside_typed("sign=ledger")]
        if remembered_run:
            # Advice that offers a whole --csv repeats what memory supplied (w1/644).
            argv.append(f"--recalled-settings={' '.join(recalled_flags(date_format))}")
        else:
            # Sign is never remembered: a ledger-signed export must not flip
            # a later bank-signed file that merely shares its headers.
            # Nor a separator, which travels in its own field and only when chosen.
            stored_mapping = _strip_spec_keys(csv_request or "", {"sign", "delimiter"})
            # A refresh that types no --date-format keeps the remembered one
            # when this file reads the same way: nothing was replaced, and
            # erasing it unannounced booked the next ambiguous export
            # month-first (w5/267).
            kept_date_format = chosen_date_format
            if prior is not None:
                if chosen_date_format is None and prior.get("date_format") == date_format:
                    kept_date_format = date_format
                discarded: list[str] = []
                if isinstance(prior.get("rules"), str) and csv_rules_arg is None:
                    discarded.append(shlex.join(["--rules", prior["rules"]]))
                if (
                    isinstance(prior.get("default_account"), str)
                    and chosen_default_account is None
                    # Records written before the default followed the
                    # ledger's root stored the built-in name itself.
                    and prior["default_account"] != "Expenses:Uncategorized"
                ):
                    discarded.append(f"--default-account {prior['default_account']}")
                if (
                    isinstance(prior.get("date_format"), str)
                    and chosen_date_format is None
                    and prior["date_format"] != date_format
                ):
                    discarded.append(shlex.join(["--date-format", prior["date_format"]]))
                if discarded:
                    discarded_note = (
                        f"Discarded remembered settings for {source.name}: "
                        f"{', '.join(discarded)}. Re-pass them to keep them across refreshes."
                    )
            stored_rules = _remembered_rules(prior, rules_is_descriptor, csv_rules_arg)
            # What this file's dates proved, or else what an earlier one did:
            # a column that reads either way proves nothing (w1/379).
            proof = (date_proof, source.name) if date_proof is not None else _date_proof(prior)
            csv_to_remember = {
                "headers": headers,
                "mapping": stored_mapping,
                "source": source.name,
                "account": csv_run_account,
                "rules": stored_rules,
                "default_account": default_account,
                "date_format": kept_date_format,
                "proven_date_format": proof[0] if proof is not None else None,
                "proven_date_source": proof[1] if proof is not None else None,
                "delimiter": chosen_delimiter,
                # Sign itself is never remembered; only which files it was
                # chosen for, so replaying one of them cannot flip its sign.
                # Another file's run leaves their entries alone (w5/594).
                **_signed(_sign_ledger_files(prior), source, ledger=mapping.sign == "ledger"),
            }
            sign_change = (source, mapping.sign == "ledger")
    elif ofx_mode:
        if importer_name is not None:
            # The mirror of the CSV refusal above: the built-in OFX importer
            # has no named importers, so the name would be dropped and the
            # rows written (w5/240).
            raise UsageError(
                f"--importer selects a Python importer by name, but this import reads {source.name} with "
                "the built-in OFX importer, which has no named importers. Remove --importer, or choose a "
                "Python importer with --config FILE.",
                details=ofx_notes(refusal=True),
            )
        csv_only = [
            flag for flag, value in (("--date-format", date_format), ("--delimiter", delimiter)) if value is not None
        ]
        if csv_only:
            applies = "applies" if len(csv_only) == 1 else "apply"
            raise UsageError(
                f"{', '.join(csv_only)} {applies} only to --csv rows, but this import reads {source.name} as "
                f"OFX. Remove {'it' if len(csv_only) == 1 else 'them'} to import the OFX file.",
                details=ofx_notes(refusal=True),
            )
        if csv_run_account is None:
            if ofx_origin == "detected --ofx":
                raise UsageError(
                    f"Detected {source.name} as an OFX export, but not which account the export belongs to. "
                    "Add --account ACCOUNT, naming the account it belongs to, or choose a Python importer with "
                    "--config FILE.",
                    details=ofx_notes(refusal=True),
                )
            raise UsageError(
                # No example account: one that was never typed sent pasted
                # savings rows into checking (w5/470, w5/612).
                "--ofx needs --account ACCOUNT, naming the account the export belongs to.",
                details=ofx_notes(refusal=True),
            )
        launch.require_feature("beangulp")
        frontend_notes = ofx_notes()
        if rules_is_descriptor:
            frontend_notes.append(
                f"--rules {csv_rules_arg} is a file descriptor; it applies to this import only and is not "
                "remembered. The remembered rules, if any, still apply to later imports."
            )
        for line in frontend_notes:
            output.note(line)
        argv += ["--ofx", "--account", csv_run_account, "--config-source", ofx_origin]
        if default_account is not None:
            # Unset, the engine derives it from the ledger's expenses root,
            # which only the loaded options can name.
            argv += ["--default-account", default_account]
        if csv_rules_arg is not None:
            argv += ["--rules", str(csv_rules_arg)]
        if not remembered_run:
            prior = _find_ofx_entry(file, ofx_identity) if ofx_identity is not None else None
            if prior is not None:
                ofx_discarded: list[str] = []
                if isinstance(prior.get("rules"), str) and csv_rules_arg is None:
                    ofx_discarded.append(shlex.join(["--rules", prior["rules"]]))
                if (
                    isinstance(prior.get("default_account"), str)
                    and chosen_default_account is None
                    # Records written before the default followed the
                    # ledger's root stored the built-in name itself.
                    and prior["default_account"] != "Expenses:Uncategorized"
                ):
                    ofx_discarded.append(f"--default-account {prior['default_account']}")
                if ofx_discarded:
                    discarded_note = (
                        f"Discarded remembered settings for {source.name}: "
                        f"{', '.join(ofx_discarded)}. Re-pass them to keep them across refreshes."
                    )
            stored_rules = _remembered_rules(prior, rules_is_descriptor, csv_rules_arg)
            if ofx_identity is not None:
                if ofx and (taken_from := importer_before(ofx_identity)) is not None:
                    chosen_notes.append(
                        f"Without flags, bea now reads account {_ofx_label(ofx_identity)} like this, not with the "
                        f"importers in {taken_from}. To go back to them, pass --config {shlex.quote(str(taken_from))}. "
                        f"{_OTHER_READING}"
                    )
                ofx_to_remember = {
                    "acctid": ofx_identity[1],
                    # Always present, None for a card statement: an entry
                    # without the key is a legacy one (`_entry_identity`).
                    "bankid": ofx_identity[0],
                    "account": csv_run_account,
                    "rules": stored_rules,
                    "default_account": default_account,
                    "source": source.name,
                }
    else:
        if recalled_importer is not None and recalled_importer.importer is not None:
            config_path, config_source = recalled_importer.importer, "remembered"
        elif ofx_importer is not None:
            config_path, config_source = ofx_importer, "remembered"
        else:
            config_path, config_source = _config_path(
                file,
                config,
                config_notes,
                source=source,
                account=csv_account,
                delimiter=csv_delimiter,
                encoding=csv_encoding,
                skip=csv_skip or 0,
            )
        frontend_notes = [*config_notes]
        # A Python importer names its own account and categories and never
        # reads the column-mapping options, so one typed here would be dropped
        # and the rows written wherever the importer says (w5/131).
        ignored = [
            flag
            for flag, value in (
                ("--account", csv_account),
                ("--date-format", chosen_date_format),
                ("--delimiter", delimiter),
                ("--rules", rules_file),
                ("--default-account", chosen_default_account),
            )
            if value is not None
        ]
        if ignored:
            applies = "applies" if len(ignored) == 1 else "apply"
            them = "it" if len(ignored) == 1 else "them"
            use = f"Remove {them} to use the importer"
            instead: str | None
            if recalled_importer is not None:
                # Another account may share the header row, and removing them would be
                # refused in turn. A mapping saved for it reads more than `auto` does.
                use = f"Pass --config {shlex.quote(str(config_path))} in place of {them} to use the importer"
                instead = f"add {flags_today(recalled_importer.entry)} to read {source.name} by its header row"
            elif _looks_like_ofx(source):
                # `--ofx` alone is refused without an account, and for a file that only an importer reads.
                builtin = without_importer(account_only=True)
                if builtin is not None and csv_account is not None:
                    builtin = "--ofx"
                way = "replace --config with" if config is not None else "pass"
                instead = f"{way} {builtin} to import it without an importer" if builtin is not None else None
            else:
                instead = (
                    f"replace --config with --csv auto to read {source.name} by its header row"
                    if config is not None
                    else f"add --csv auto to read {source.name} by its header row"
                )
            raise UsageError(
                f"{', '.join(ignored)} {applies} only to --csv or --ofx rows, but this import uses the Python "
                f"importers from {config_path} ({config_source}), which choose the account and categories "
                f"themselves. {use}{f', or {instead}' if instead is not None else ''}.",
                details=config_notes,
            )
        # Recalled by its header row, it is no new choice for the other files of this ledger.
        config_to_remember = config_path if recalled_importer is None and ofx_importer is None else None
        statement_header = _statement_header(file, source)
        for identity in ofx_identities if config is not None else ():
            before = _find_ofx_entry(file, identity)
            if _has_ofx_settings(before) and _ofx_choice(file, [identity], None).importer is None:
                # Only an importer reads this file when it holds other accounts too.
                back = "pass" if len(ofx_identities) == 1 else "import a file of that account alone with"
                chosen_notes.append(
                    f"Without flags, bea now reads account {_ofx_label(identity)} with these importers, not with the "
                    f"settings it remembers for it. To go back to those, {back} "
                    f"{_ofx_flags(before, account=account_today(before))}. {_OTHER_READING}"
                )
        frontend_notes.append(f"Using importers from {config_path} ({config_source})")
        if unsettled is not None:
            frontend_notes.append(unsettled)
        for line in frontend_notes:
            output.note(line)
        argv += ["--config", str(config_path), "--config-source", config_source]
        if importer_name is not None:
            argv += ["--importer", importer_name]

    if remembered_run and ofx_mode:
        json_remembered: dict[str, Any] | None = {
            "mapping": None,
            "source": recalled_source,
            "account": csv_run_account,
            "date_format": None,
            "delimiter": None,
            "encoding": None,
            "decimal": None,
            "skip": None,
            "rules": (
                (ofx_recalled.get("rules") if isinstance(ofx_recalled, dict) else None)
                if rules_is_descriptor
                else (str(csv_rules_arg) if csv_rules_arg is not None else None)
            ),
            "default_account": default_account,
        }
    elif remembered_run:
        json_remembered = {
            "mapping": csv_request,
            "source": recalled_source,
            "account": csv_run_account,
            # Only a format memory supplied: one read from this file is not (w1/379).
            "date_format": None if date_format_inferred else date_format,
            "delimiter": carried_delimiter,
            "encoding": csv_encoding,
            "decimal": csv_decimal,
            "skip": csv_skip,
            "rules": (
                (remembered.get("rules") if isinstance(remembered, dict) else None)
                if rules_is_descriptor
                else (str(csv_rules_arg) if csv_rules_arg is not None else None)
            ),
            "default_account": default_account,
        }
    else:
        json_remembered = None
    if source_digest is None:
        source_digest = _source_sha256(source)
    # What memory supplied, for the engine to hold against the ledger it loads: names it no longer opens, and
    # the header row's other accounts (w1/748).
    chosen_over = recalled.others if recalled is not None else ()
    supplied: dict[str, str] = {}
    unseen: list[str] = []
    if remembered_run:
        if csv_account is None and csv_run_account is not None:
            supplied[csv_run_account] = "--account"
        if chosen_default_account is None and default_account is not None:
            supplied[default_account] = "--default-account"
        unseen = _names((ofx_recalled if ofx_mode else remembered) or {}, "unopened")
    read_by = statement_header if not csv_mode else remembered["headers"] if remembered is not None else headers
    same_header = _header_entries(file, read_by)
    rivals = [other.entry for other in chosen_over] or same_header
    if not csv_mode and not ofx_mode:
        for entry in same_header:
            if entry.get("importer") == str(config_path) and _nfc(entry["account"]) not in _names(entry, "unopened"):
                supplied[entry["account"]] = str(config_path)
    imported_to = "" if csv_run_account is None else _nfc(csv_run_account)
    former = [name for name in _accounts_held(file) if name != imported_to]
    recalled_rules = str(csv_rules_arg) if remembered_run and rules_file is None and csv_rules_arg else None
    if supplied or rivals or former or recalled_rules:
        given = {
            "source": recalled_source,
            "accounts": supplied,
            "rules": recalled_rules,
            "without_rules": recalled_line(date_format, rules=False) if recalled_rules else None,
            "others": [entry["account"] for entry in rivals],
            "unseen": [*unseen, *(name for entry in rivals for name in _names(entry, "unopened"))],
            "chose": bool(chosen_over),
            "former": former,
        }
        argv += ["--remembered", json.dumps(given)]
    try:
        preview = launch.helper_json(argv, writes="--apply" in argv, pass_fds=sorted(set(descriptor_fds)))
    except BeaError as exc:
        # Extraction finished far enough to build a preview (conflict / invalid
        # apply). Surface the engine's notes the same way a successful preview does.
        # An importer that raised has no preview, only what it printed first —
        # shown ahead of the error it leads up to; JSON keeps it in error.result.
        if isinstance(exc.result, dict):
            for private in ("source_account", "opened_settings", "idle_accounts"):
                exc.result.pop(private, None)
            if recalled is not None and (in_use := exc.result.get("accounts_in_use")):
                rivals = [other for other in chosen_over if _nfc(other.entry["account"]) in in_use]
                record = _csv_record(file, reading=True)
                raise _several_accounts(record, [recalled, *rivals], keys_typed=typed_keys is not None) from exc
            for note in exc.result.get("notes") or []:
                output.note(str(note))
            if exc.result.get("importer_output"):
                output.note(str(exc.result["importer_output"]).rstrip("\n"))
        if context.current().json_output:
            # The settings this run resolved were only ever notes on stderr,
            # which JSON mode does not print: a refused import reports them as
            # a preview does (w5/282). With no preview, details name them only
            # where the mapping was recalled or inferred, never typed: other
            # failures keep their details to what the error itself lists.
            if isinstance(exc.result, dict):
                refused_notes = [*frontend_notes, *(str(note) for note in exc.result.get("notes") or [])]
                if refused_notes:
                    exc.result["notes"] = refused_notes
                if csv_mode and date_format is not None:
                    exc.result["date_format"] = date_format
                exc.result["remembered"] = json_remembered
            elif csv_mode and csv_origin != "--csv":
                exc.details = [*frontend_notes, *exc.details]
        refused = exc.result if isinstance(exc.result, dict) else {}
        if config is None and importer_name is None and recalled_importer is None and not (csv_mode or ofx_mode):
            # Also when they cannot load, or raise on a file that is not theirs.
            unread = refused.get("recognized") is False or (
                bool(ofx_identities) and "rows" not in refused and importer_recognizes(config_path) is None
            )
            if unread and (builtin := without_importer()) is not None:
                if len(ofx_identities) == 1:
                    exc.details += _not_reused(file, source, ofx_identities[0])
                exc.hint = f"To read {source.name} without an importer, pass {builtin}."
                exc.details.append(exc.hint)
        if recalled_importer is not None and importer_name is None and isinstance(exc, UsageError):
            # Nothing on this command line chose the importer that cannot read the file.
            exc.details.append(
                f"These importers read this header row last. To read {source.name} by its columns instead, pass "
                f"{flags_today(recalled_importer.entry)}."
            )
        raise
    statement_account = preview.pop("source_account", None) or preview["account"]
    opened_settings = preview.pop("opened_settings", None) or []
    idle = {
        name: holders or (account_states[name].held_by if name in account_states else [])
        for name, holders in (preview.pop("idle_accounts", None) or {}).items()
    }
    # Only a successful preview/apply commits settings. A rejected apply may
    # carry a preview in error.result, but must preserve the previous memory.
    if memory_note is not None:
        csv_to_remember = config_to_remember = ofx_to_remember = statement_header = None
    # The engine compares NFC account names. Match its spelling both when
    # rejecting unopened settings and when persisting a valid mapping (w5/714).
    pending_remember = csv_to_remember if csv_to_remember is not None else ofx_to_remember
    if pending_remember is not None:
        for key in ("account", "default_account"):
            if isinstance(account := pending_remember.get(key), str):
                pending_remember[key] = unicodedata.normalize("NFC", account)
    unopened = {
        unicodedata.normalize("NFC", account)
        for account in preview.get("unopened_accounts") or []
        if isinstance(account, str)
    }
    mistaken = [
        account
        for account in ((pending_remember or {}).get("account"), (pending_remember or {}).get("default_account"))
        if isinstance(account, str) and account in unopened
    ]
    if mistaken:
        # A preview with a mistyped source or default account would otherwise
        # register it beside the right one, and every later flag-free import of
        # the header refuses to choose between them (w5/452).
        csv_to_remember = ofx_to_remember = None
        not_remembered = (
            f"Not remembering these settings: {', '.join(mistaken)} "
            f"{'is' if len(mistaken) == 1 else 'are'} not open in this ledger."
        )
        frontend_notes.append(not_remembered)
        output.note(not_remembered)
    if csv_mode and memory_note is None and not mistaken:
        # A run that typed no `--csv` and changed no setting still remembers
        # that the mapping read this file.
        csv_chosen = not remembered_run or typed_keys is not None
        kept = csv_to_remember
        if kept is None and remembered is not None:
            kept = {"headers": remembered["headers"], "account": remembered["account"]}
        if kept is not None and _remember_csv(
            file,
            kept,
            frontend_notes,
            sign_change=sign_change,
            digest=source_digest,
            chosen=csv_chosen,
            quiet=csv_to_remember is None and not csv_chosen,
            opened=opened_settings,
            idle=idle,
            settled=bool(chosen_over),
        ):
            if csv_chosen:
                _decide_mapping(file, kept["headers"])
            if discarded_note is not None:
                frontend_notes.append(discarded_note)
                output.note(discarded_note)
    if ofx_to_remember is not None:
        if _remember_ofx(
            file, ofx_to_remember, frontend_notes, opened=opened_settings, digest=source_digest, chosen=ofx
        ):
            for line in [*([discarded_note] if discarded_note is not None else []), *chosen_notes]:
                frontend_notes.append(line)
                output.note(line)
    elif ofx_identities and memory_note is None and not mistaken:
        # Settings that did not change, or an importer's run: what read this file, and who was chosen to.
        reader = None if ofx_mode else config_path
        if _remember_ofx_reader(file, ofx_identities, source_digest, reader, chosen=config is not None):
            for line in chosen_notes:
                frontend_notes.append(line)
                output.note(line)
    engine_notes = [str(note) for note in preview.pop("notes", []) or []]
    for note in engine_notes:
        output.note(note)
    if config_to_remember is not None:
        decided = statement_header if config is not None else None
        _remember_config(file, config_to_remember, engine_notes, decided=decided)
    if statement_header is not None:
        _remember_csv(
            file,
            {"headers": statement_header, "account": unicodedata.normalize("NFC", statement_account)},
            engine_notes,
            digest=source_digest,
            importer=config_path,
            chosen=config is not None,
            quiet=config is None,
            opened=opened_settings,
            idle=idle,
            settled=bool(chosen_over),
        )

    if context.current().json_output:
        notes = [*([redirect] if redirect else []), *frontend_notes, *engine_notes]
        if notes:
            preview["notes"] = notes
        if csv_mode and date_format is not None:
            preview["date_format"] = date_format
        preview["remembered"] = json_remembered
        # The write destination sits in `target.into` for every writer, as
        # `add` and `price export` report it (w5/324).
        output.emit(preview, target=output.write_target(file, str(preview.get("into") or file)))
    else:
        # The diff is ledger text, and what `--apply` is approved on: UTF-8
        # whatever the locale, as `list` and `report` print (w5/532).
        output.utf8_stdout()
        summary = (
            f"{preview['importer']} → {preview['account']}: {preview['ready']} ready, "
            f"{preview['duplicates']} exact duplicates, {preview['possible_duplicates']} possible duplicates"
        )
        if preview["skipped_blank"]:
            noun = "row" if preview["skipped_blank"] == 1 else "rows"
            summary += f", {preview['skipped_blank']} blank {noun} skipped"
        if preview.get("skipped_pending"):
            noun = "row" if preview["skipped_pending"] == 1 else "rows"
            summary += f", {preview['skipped_pending']} pending {noun} left out"
        if preview.get("skipped_no_money"):
            noun = "row that moves" if preview["skipped_no_money"] == 1 else "rows that move"
            summary += f", {preview['skipped_no_money']} {noun} no money left out"
        if preview["conflicts"]:
            noun = "conflict" if preview["conflicts"] == 1 else "conflicts"
            summary += f", {preview['conflicts']} {noun}"
        if preview["blocked"]:
            summary += f", {preview['blocked']} blocked"
        if preview.get("invalid"):
            summary += f", {preview['invalid']} invalid"
        typer.echo(summary)
        headers = ["ROW", "STATUS", "DATE", "PAYEE / NARRATION", "SOURCE AMOUNT", "ID"]
        if csv_mode or ofx_mode:
            headers.append("RULE")
        rows = preview["rows"]
        output.table(
            headers,
            [
                [
                    str(row["row"]),
                    row["status"],
                    row["date"],
                    _row_text(row),
                    row["amount"],
                    row.get("id_source") or "",
                    *([row.get("rule") or ""] if csv_mode or ofx_mode else []),
                ]
                for row in rows
            ],
        )
        for row in rows:
            if row["match"]:
                match = row["match"]
                if match["row"] is not None:
                    typer.echo(f"\nRow {row['row']}: {row['reason']}\nMatches row {match['row']} of this import:")
                else:
                    typer.echo(
                        f"\nRow {row['row']}: {row['reason']}\nExisting entry at {match['filename']}:{match['lineno']}:"
                    )
                typer.echo(match["entry"])
            elif row["status"] in {"blocked", "possible_duplicate"}:
                # An importer's duplicate rule may name no entry (w1/611).
                typer.echo(f"\nRow {row['row']}: {row['reason']}")
        # The diff's context lines are the existing ledger's own tail, byte for
        # byte, so a hand-edited or third-party file's escape sequences would
        # otherwise repaint the table above (w5/244); JSON keeps the exact value.
        typer.echo(inert_diff(preview["diff"]))
        for error in preview["validation_errors"]:
            output.note(error)
        for warning in preview["validation_warnings"]:
            output.note(warning)
        if preview.get("importer_output"):
            output.note(preview["importer_output"])
        if apply:
            written = preview["written"]
            noun = "entry" if written == 1 else "entries"
            output.success(f"Wrote {written} {noun} to {preview['into']}.")
        elif preview["validation_errors"]:
            # `--apply` refuses while these stand, so it is not the next step (w5/638).
            typer.echo("Preview only. The import would leave the ledger invalid; fix the errors above before --apply.")
        elif preview["blocked"] or preview["conflicts"]:
            kinds = [name for key, name in (("blocked", "blocked"), ("conflicts", "conflicting")) if preview[key]]
            typer.echo(f"Preview only. Resolve the {' and '.join(kinds)} rows, then preview again.")
        elif preview["possible_duplicates"] and duplicates == "review":
            typer.echo(
                "Preview only. Review possible duplicates and choose --duplicates skip/include, then preview again."
            )
        elif not preview["ready"]:
            typer.echo("Nothing new to import.")
        else:
            typer.echo("Preview only. Review the entries, then repeat with --apply to write.")
