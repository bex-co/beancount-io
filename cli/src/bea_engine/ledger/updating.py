"""Locate and rewrite transactions for `bea-engine update`.

An imported row is found by the identity its importer wrote: the `import-id`
metadata every bea import stamps, the `ref` metadata bank importers use, or
the bank's own ID that bea's import keeps beside its import-id (`bank_id`,
`fitid`, ...). Any may repeat across entries — a re-imported statement, a
transfer both of whose legs carry the bank's reference — so a repeated value
is refused rather than guessed at, and `file:line` names the entry outright:
any of its own lines, such as the posting location `bea query` prints. Only
entries written in a ledger file resolve: a plugin-synthesized row has no
source lines to rewrite.

A rewrite touches only the entry's own lines — its header for a flag,
narration or tags, its posting lines for an account retarget — so neighbours
keep their bytes. Only a narration that spanned lines, replaced by one-line
text, removes the continuation lines it no longer needs. The rewritten file is
validated as a whole and installed through the same locked, atomic replace
every other writer uses.
"""

from __future__ import annotations

import bisect
import codecs
import math
import os
import re
import shlex
import signal
import unicodedata
from collections.abc import Callable, Collection, Iterable, Mapping, Sequence
from contextlib import ExitStack, suppress
from dataclasses import dataclass
from decimal import Decimal
from difflib import SequenceMatcher
from functools import cached_property, partial
from itertools import permutations
from pathlib import Path
from typing import Any, NamedTuple

from bea_engine import protocol
from bea_engine.amounts import JsonFloat
from bea_engine.include_glob import typed_backslash
from bea_engine.ledger import checks, proposal, reader, refusals, rewrites, unheld_lots
from bea_engine.ledger import write as ledger_write
from bea_engine.ledger.entry_places import Dropped, StagedFiles, line_after, renumbered
from bea_engine.ledger.formatting import PostingColumns
from bea_engine.ledger.text import (
    BANK_ID_KEYS,
    IMPORT_ID_KEYS,
    FileDiffer,
    decode_error_message,
    is_encrypted_member,
    ledger_roots,
    lexer_lines,
    parse_account,
    require_flag,
    require_tag,
    single_line,
    unified_file_diff,
)
from bea_engine.query import format_errors, same_file

TYPES = ("transaction", "transactions")


def _location_shape(id_text: str) -> tuple[str, int] | None:
    """The `(file, line)` an id is shaped as, or None when it names no line.

    The split is on the last colon, so a Windows drive letter survives it.
    One trailing colon is Beancount's own `file:line:` spelling, the one
    `bea query`'s `location` and every `bea check` error print; read as an id,
    it sent a copied location to the import-id lookup (w1/392).
    """
    path_text, separator, line_text = id_text.removesuffix(":").rpartition(":")
    # `isdecimal`, not `isdigit`: a superscript `²` or circled `②` is a digit
    # `int()` cannot read, and an id such as `statement:²` crashed the lookup
    # (w5/1041); it is metadata to match, not a line number.
    if not separator or not path_text or not line_text.isdecimal():
        return None
    lineno = int(line_text)
    if lineno < 1:
        return None
    return path_text, lineno


def _location_bases(root: Path | None) -> list[str]:
    """The folders a relative `file:line` path is looked for in, as a refusal names them."""
    bases: list[str] = []
    try:
        bases.append(os.getcwd())
    except OSError:
        pass
    if root is not None:
        folder = os.path.dirname(os.path.abspath(root))
        if folder not in bases:
            bases.append(folder)
    return bases


def _file_key(filename: Any) -> str:
    """The form two entries' `filename`s are compared in."""
    return os.path.normcase(os.path.abspath(str(filename)))


def _same_path(path: Path, filename: str) -> bool:
    """Whether `path` names the file an entry records as its `filename`.

    Compared by identity where the filesystem allows it, so a symlinked or
    case-variant spelling of the ledger still resolves; otherwise by
    normalized absolute path.
    """
    try:
        if os.path.samefile(path, filename):
            return True
    except OSError:
        pass
    return _file_key(path) == _file_key(filename)


def parse_location(id_text: str, root: Path | None = None, entries: Sequence[Any] = ()) -> tuple[Path, int] | None:
    """A `file:line` reference, or None when the text is not one.

    The path must name an existing file, so an import-id such as `stmt:42` is
    metadata, not a location. A relative path is read from the working
    directory and then from the root ledger's folder: `--into`, `include`
    lines and the `WRITTEN IN` listings spell a ledger's files from there, and
    a location written the same way named no file from the parent folder, so
    it fell through to the import-id lookup (w1/340). When both name a file,
    the first one holding `entries` wins, the working directory's on a tie.
    """
    shape = _location_shape(id_text)
    if shape is None:
        return None
    path_text, lineno = shape
    path = Path(path_text)
    candidates = [path]
    if not path.is_absolute() and root is not None:
        # Kept as typed from the working directory, so a refusal names it so.
        candidates.append(Path(os.path.dirname(os.path.abspath(root))) / path)
    existing = [candidate for candidate in candidates if candidate.is_file()]
    if not existing:
        return None
    if len(existing) > 1:
        files = {(entry.meta or {}).get("filename") for entry in entries}
        named = [name for name in files if isinstance(name, str) and name]
        existing.sort(key=lambda candidate: not any(_same_path(candidate, name) for name in named))
    return existing[0], lineno


def _as_typed(text: str) -> str:
    """`text` quoted as it was typed: `repr` without the second `\\` it writes for each one.

    `repr` quoted `--id '2026\\jan.bean:2'` back as `'2026\\\\jan.bean:2'`, an id
    nobody typed (w1/594). A control character is still escaped.
    """
    return repr(text).replace("\\\\", "\\")


def _no_file_named(id_text: str, root: Path | None) -> str:
    """`, and FILE is not a file under ...` for an id shaped `file:line`, or nothing.

    The import-id refusal alone never said the id was tried as a location,
    nor where its file was looked for (w1/340). A `\\` in FILE is a folder
    separator only on Windows: elsewhere `2026\\jan.bean:2` names a file called
    `2026\\jan.bean`, so when the `/` spelling names a file the refusal gives
    that id, as `add --into` gives its `/` spelling (w1/591, w1/594).
    """
    shape = _location_shape(id_text)
    if shape is None:
        return ""
    path_text, lineno = shape
    bases = [] if Path(path_text).is_absolute() else _location_bases(root)
    where = f" under {' or '.join(bases)}" if bases else ""
    refusal = f", and {_as_typed(path_text)} is not a file{where}"
    typed = typed_backslash(path_text)
    if typed is not None:
        reading, portable = typed
        if parse_location(f"{portable}:{lineno}", root) is not None:
            refusal += f": {reading}. Use {_as_typed(f'{portable}:{lineno}')} as the id"
    return refusal


def _same_location(entry: Any, path: Path, lineno: int) -> bool:
    """Whether the entry is written at `path:lineno`."""
    meta = entry.meta or {}
    if meta.get("lineno") != lineno:
        return False
    filename = meta.get("filename")
    if not isinstance(filename, str) or not filename:
        return False
    return _same_path(path, filename)


def _metadata_values(entry: Any, key: str) -> list[str]:
    """The entry's values for a metadata key, as the id forms compare them.

    A `ref` may be typed — a date, a decimal — where an import-id is always a
    string, so both compare as strings. A decimal also answers to the
    fixed-point text listings print, since `str()` reads `0.00000001` as
    `1E-8` and the id copied from `bea list` found nothing (w5/1030).
    """
    value = (entry.meta or {}).get(key)
    if value is None:
        return []
    if isinstance(value, str):
        return [value]
    forms = [str(value)]
    if isinstance(value, Decimal) and format(value, "f") not in forms:
        forms.append(format(value, "f"))
    return forms


def _where(entry: Any) -> str:
    """The entry's `file:line`, for an error that names each match."""
    meta = entry.meta or {}
    return f"{meta.get('filename', '?')}:{meta.get('lineno', '?')}"


#: What the refusal of an id that is a line of no transaction starts with, before the line as it was typed.
_NOTHING_AT = "No transaction at "


def _ambiguous(id_text: str, key: str, matches: list[Any]) -> protocol.UsageError:
    places = ", ".join(_where(entry) for entry in matches)
    if key == "location":
        return protocol.UsageError(
            f"Location {id_text} holds {len(matches)} transactions ({places}); "
            "a plugin duplicated the entry, so it cannot be updated in place. Nothing was written."
        )
    return protocol.UsageError(
        f"{key} {_as_typed(id_text)} matches {len(matches)} transactions ({places}); "
        "name one with file:line instead. Nothing was written."
    )


# The id tiers a row's id is looked up in, in order.
_ID_TIERS = (IMPORT_ID_KEYS, ("ref",), BANK_ID_KEYS)

# One logical line: runs to the first line break outside a string, a comment
# included, so a metadata string that spans lines belongs to its key's line.
_LOGICAL_LINE = re.compile(r'(?:[^"\n;]|"(?:[^"\\]|\\.)*")*(?:;[^\n]*)?', re.DOTALL)


def _own_end(entry: Any, lines: list[str], limit: int) -> int:
    """The last 1-based line of the transaction's own text, at most `limit`.

    The entry runs from its header past its last posting line to that
    posting's metadata: the indented lines below it, each continuing while a
    string it opens is unclosed. An indented comment between them belongs to
    the entry; a blank line or an unindented one ends it, as it ends the
    transaction for the parser.
    """
    meta = entry.meta or {}
    source, start = meta.get("filename"), int(meta["lineno"])
    # Only the lines the postings were parsed from: a plugin's posting may
    # name another place.
    posted = [
        lineno
        for posting in entry.postings
        if (posting.meta or {}).get("filename") == source
        and isinstance(lineno := (posting.meta or {}).get("lineno"), int)
        and start < lineno <= limit
    ]
    anchor = max([start, *posted])

    def logical_end(number: int) -> int:
        text = "\n".join(lines[number - 1 : limit])
        matched = _LOGICAL_LINE.match(text)
        return number + text.count("\n", 0, matched.end() if matched else 0)

    end = logical_end(anchor)
    number = end + 1
    while number <= limit:
        line = lines[number - 1]
        body = line.lstrip(" \t")
        if body == line or not body.strip():
            break
        if body.startswith(";"):
            number += 1
            continue
        end = logical_end(number)
        number = end + 1
    return min(end, limit)


class EntryIndex:
    """What locating a transaction and spanning its lines read, computed once per load.

    A batch row once rescanned the whole ledger for itself: the shared
    locations, the on-disk test of every entry, a pass per id tier, and
    another walk of every entry for its span. A 2,000-row preview of a
    22,000-transaction file took minutes (w1/374).
    """

    def __init__(self, entries: Sequence[Any], held_back: Sequence[tuple[str, Any]] = ()) -> None:
        from beancount.core.data import Transaction

        self._entries = entries
        # Written transactions a plugin consumed: never located, but named
        # for what they are instead of "not in this ledger" (w1/479).
        self._held_back = [(plugin, entry) for plugin, entry in held_back if isinstance(entry, Transaction)]
        shared = reader.shared_locations(entries)
        self._at_line: dict[int, list[Any]] = {}
        self._tiers: list[dict[str, list[Any]]] = [{} for _ in _ID_TIERS]
        written: dict[str, list[int]] = {}
        starts: dict[str, set[int]] = {}
        for entry in entries:
            # Synthesized entries never resolve and never bound a span, so a
            # plugin row stamped inside one cannot truncate the edit.
            if _generated(entry, shared):
                continue
            meta = entry.meta
            written.setdefault(_file_key(meta["filename"]), []).append(meta["lineno"])
            if not isinstance(entry, Transaction):
                continue
            self._at_line.setdefault(meta["lineno"], []).append(entry)
            starts.setdefault(meta["filename"], set()).add(meta["lineno"])
            for keys, tier in zip(_ID_TIERS, self._tiers, strict=True):
                for value in dict.fromkeys(value for key in keys for value in _metadata_values(entry, key)):
                    tier.setdefault(value, []).append(entry)
        self._written = {key: sorted(numbers) for key, numbers in written.items()}
        # Each file's transaction header lines, as the parser named the file.
        self._starts = {filename: sorted(numbers) for filename, numbers in starts.items()}
        self._lines: dict[str, list[str] | None] = {}

    @cached_property
    def _accounts(self) -> set[str]:
        from beancount.core.getters import get_accounts

        return get_accounts(list(self._entries))

    def _has_account(self, account: str) -> bool:
        """Whether any loaded directive names `account`."""
        return account in self._accounts

    def _file_lines(self, filename: str) -> list[str] | None:
        """The file's lines as the lexer counts them, or None when it cannot be read as text."""
        if filename not in self._lines:
            if is_encrypted_member(filename):
                # Read decrypted, as the loader read it, so a `file:line` there
                # resolves to the entry that `locate_changes` then refuses (w1/503).
                decrypted = reader.decrypted_text(filename)
                self._lines[filename] = None if decrypted is None else decrypted.split("\n")
                return self._lines[filename]
            try:
                text, _ = _decode(Path(filename), Path(filename).read_bytes())
            except (OSError, protocol.LedgerError):
                self._lines[filename] = None
            else:
                self._lines[filename] = text.split("\n")
        return self._lines[filename]

    def _holding(self, path: Path, lineno: int) -> list[Any]:
        """The on-disk transactions in `path` whose own lines include `lineno`.

        A posting's location, the one `bea query` prints, a metadata line and
        a posting's metadata all name their transaction (w1/392). Transactions
        never overlap, so only the last one starting at or before the line can
        hold it. The lines are read from the file only to tell where that
        entry ends; the edit itself is planned against the loaded snapshot.
        """
        for filename, numbers in self._starts.items():
            at = bisect.bisect_right(numbers, lineno) - 1
            if at < 0 or not _same_path(path, filename):
                continue
            lines = self._file_lines(filename)
            if lines is None:
                continue
            start = numbers[at]
            matches = [entry for entry in self._at_line[start] if _same_location(entry, path, start)]
            last = self.span(matches[0], len(lines))[1]
            if any(lineno <= _own_end(entry, lines, last) for entry in matches):
                return matches
        return []

    def locate(self, id_text: str, root: Path | None = None) -> Any:
        """The one on-disk transaction `id_text` names.

        `file:line` (or `file:line:`) resolves by location, its path read from
        the working directory and then from the folder of `root`, the root
        ledger, and its line any of the transaction's own lines; anything
        else resolves by import-id (`IMPORT_ID_KEYS`, a merged transfer's
        `import-id-2` included) first, `ref` second, and a bank ID
        (`BANK_ID_KEYS`) third, so an import-id always wins when a `ref` or a bank
        ID elsewhere spells the same value. A value two entries hold within one
        tier, under one key or two, is ambiguous and an absent one is not found;
        both are usage errors, because the caller named the wrong entry rather
        than the ledger failing to load.
        """
        location = parse_location(id_text, root, self._entries)
        if location is not None:
            path, lineno = location
            matches = [entry for entry in self._at_line.get(lineno, ()) if _same_location(entry, path, lineno)]
            if not matches:
                # Only the header line resolved, a line `bea query` never
                # prints; the location it gives for the review-queue leg is
                # the posting's own (w1/392).
                matches = self._holding(path, lineno)
            if len(matches) > 1:
                raise _ambiguous(f"{path}:{lineno}", "location", matches)
            if matches:
                return matches[0]
            self._refuse_held_back(
                "", [held for held in self._held_back if self._held_back_holds(held[1], path, lineno)]
            )
            raise protocol.UsageError(
                f"{_NOTHING_AT}{path}:{lineno}; the line holds no transaction of this ledger. Nothing was written."
            )
        # The loader reads metadata as NFC, so a decomposed id copied from the
        # file is compared in that form too (w5/1030).
        wanted = unicodedata.normalize("NFC", id_text)
        # A merged transfer's `import-id-2` is the second account's own row id,
        # the one `bea import` of that account reports as "already in the
        # ledger"; refused here, it sent the user into the file (w1/373). The
        # statement's own ID, which a CSV import keeps as `bank_id: "TX-1001"`
        # beside `import-id: "bank:TX-1001"`, was refused the same way (w1/372).
        # A tier's keys count as one, so two entries holding the value under
        # different keys of the same tier are ambiguous too.
        for keys, tier in zip(_ID_TIERS, self._tiers, strict=True):
            matches = tier.get(wanted, [])
            if len(matches) > 1:
                held = [key for key in keys if any(wanted in _metadata_values(entry, key) for entry in matches)]
                raise _ambiguous(id_text, " or ".join(held), matches)
            if matches:
                return matches[0]
        for key in (key for keys in _ID_TIERS for key in keys):
            self._refuse_held_back(
                f"with {key} {_as_typed(id_text)}",
                [held for held in self._held_back if wanted in _metadata_values(held[1], key)],
            )
        raise protocol.UsageError(
            f"No transaction with import-id, ref, or bank ID {_as_typed(id_text)} in this ledger"
            f"{_no_file_named(id_text, root)}. Nothing was written."
        )

    def _held_back_holds(self, entry: Any, path: Path, lineno: int) -> bool:
        """Whether `path:lineno` is one of a held-back transaction's own lines."""
        filename = (entry.meta or {}).get("filename")
        if not isinstance(filename, str) or not _same_path(path, filename):
            return False
        lines = self._file_lines(filename)
        start = int(entry.meta["lineno"])
        return lines is not None and start <= lineno <= _own_end(entry, lines, len(lines))

    @staticmethod
    def _refuse_held_back(named: str, held: list[tuple[str, Any]]) -> None:
        """Refuse an id that names written transactions no loaded entry holds, saying so (w1/479).

        The line is in the file and `add` reads it there, but the edit is
        planned and checked against the loaded ledger, which has no copy.
        """
        if not held:
            return
        plugin, entry = held[0]
        subject = (
            f"The transaction {named}, written at {_where(entry)}," if named else f"The transaction at {_where(entry)}"
        )
        raise protocol.UsageError(
            f"{subject} is held back: {reader.held_back_reason(plugin, entry)}, and an update is planned and "
            "checked against that ledger. Edit the entry in the file instead. Nothing was written."
        )

    def locate_changes(self, changes: _Changes, root: Path | None = None) -> Any:
        """The transaction `changes.id` names (`locate`), recording the posting line it names in `changes.leg`.

        A posting's own `file:line`, the location `bea query` prints for a
        leg, picks that leg when the entry holds its account more than once;
        `OLD=NEW` alone moved every posting at OLD (w1/476).
        """
        entry = self.locate(changes.id, root)
        filename = (entry.meta or {}).get("filename")
        if isinstance(filename, str) and is_encrypted_member(filename):
            # Beancount decrypts the file only to load it: an edit would replace
            # its ciphertext with plaintext, so it is refused by name, never
            # reported as missing (w1/503).
            raise protocol.UsageError(
                f"The transaction at {_where(entry)} is in an encrypted file, and bea does not rewrite encrypted "
                "files. Decrypt it, edit the entry, and encrypt it again. Nothing was written."
            )
        location = parse_location(changes.id, root, self._entries)
        changes.leg = None
        changes.known = self._has_account
        if location is not None:
            path, lineno = location
            if any(_same_location(posting, path, lineno) for posting in entry.postings):
                changes.leg = lineno
        return entry

    def span(self, entry: Any, line_count: int) -> tuple[int, int]:
        """The 1-based inclusive line span the entry's source lines occupy.

        Bounded by the next written entry in the same file, or the end of file.
        Trailing comments and blank lines between entries fall inside the span and
        stay byte-identical: only the header line and the retargeted posting lines
        are ever rewritten.
        """
        meta = entry.meta or {}
        start = int(meta["lineno"])
        written = self._written.get(_file_key(meta["filename"]), [])
        following = bisect.bisect_right(written, start)
        return start, written[following] - 1 if following < len(written) else line_count


def locate_transaction(entries: Sequence[Any], id_text: str, root: Path | None = None) -> Any:
    """The one on-disk transaction `id_text` names among `entries` (`EntryIndex.locate`)."""
    return EntryIndex(entries).locate(id_text, root)


@dataclass
class _Changes:
    """One validated update request: which entry, and what about it changes."""

    id: str
    account: str | None = None
    from_account: str | None = None
    flag: str | None = None
    tags: list[str] | None = None
    narration: str | None = None
    has_narration: bool = False
    # The posting line `id` names as `file:line`, filled once it is located.
    leg: int | None = None
    # Whether the ledger has an account, filled with `leg`.
    known: Callable[[str], bool] = lambda account: True


_REQUEST_FIELDS = ("id", "account", "flag", "tags", "narration")


def _json_kind(value: Any) -> str:
    """A JSON value as a refusal names it: `the boolean true`, `the number 1.5`, `an object`."""
    if isinstance(value, bool):
        return f"the boolean {'true' if value else 'false'}"
    if isinstance(value, JsonFloat):
        return f"the number {value.literal}"
    if isinstance(value, dict):
        return "an object"
    if isinstance(value, list):
        return "an array"
    return type(value).__name__


def _validate_request(request: dict[str, Any], *, csv: bool = False) -> _Changes:
    """The request as validated changes, or a usage failure naming the problem.

    Unknown keys are refused rather than ignored: a misspelled `acount` that
    silently changed nothing would read as a categorized row. A `csv` row came
    from a CSV mapping, which carries only an account and a flag, so a row
    that changes nothing is pointed at those cells rather than at `tags` and
    `narration`, columns the CSV form refuses (w1/380).
    """
    unknown = [key for key in request if key not in _REQUEST_FIELDS]
    if unknown:
        raise protocol.UsageError(
            f"Unknown update field {', '.join(repr(key) for key in unknown)}; "
            f"use {', '.join(_REQUEST_FIELDS)}. Nothing was written."
        )
    raw_id = request.get("id")
    # An importer's `transaction_id: 12345` lists as a number, so a copied id
    # arrives as one; read it as its decimal text, as the CSV form reads every
    # id. Any other type is named rather than called missing (w1/378).
    if isinstance(raw_id, int) and not isinstance(raw_id, bool):
        raw_id = str(raw_id)
    elif raw_id is not None and not isinstance(raw_id, str):
        raise protocol.UsageError(
            f"'id' must be text or a whole number, not {_json_kind(raw_id)}. Nothing was written."
        )
    if not isinstance(raw_id, str) or not raw_id.strip():
        raise protocol.UsageError(
            "An update needs an 'id': an import-id, a ref, a bank ID, or file:line. Nothing was written."
        )
    changes = _Changes(id=raw_id)
    account = request.get("account")
    if account is not None:
        if not isinstance(account, str) or not account.strip():
            raise protocol.UsageError("'account' must be an account name, optionally as OLD=NEW. Nothing was written.")
        changes.account = account.strip()
    flag = request.get("flag")
    if flag is not None:
        if not isinstance(flag, str):
            raise protocol.UsageError("'flag' must be a one-character flag such as '*' or '!'. Nothing was written.")
        try:
            changes.flag = require_flag(flag)
        except ValueError as exc:
            raise protocol.UsageError(f"{exc} Nothing was written.") from None
    tags = request.get("tags")
    if tags is not None:
        if not isinstance(tags, list) or any(not isinstance(tag, str) for tag in tags):
            raise protocol.UsageError("'tags' must be a list of tag names. Nothing was written.")
        try:
            changes.tags = [require_tag(tag) for tag in tags]
        except ValueError as exc:
            raise protocol.UsageError(f"{exc} Nothing was written.") from None
    if "narration" in request:
        narration = request["narration"]
        if not isinstance(narration, str):
            raise protocol.UsageError("'narration' must be a string. Nothing was written.")
        # A field, so escaped like `add` escapes its fields: a pasted line
        # break becomes a space rather than a second directive.
        changes.narration = single_line(narration)
        changes.has_narration = True
    if changes.account is None and changes.flag is None and not changes.tags and not changes.has_narration:
        remedy = (
            "fill its account or flag cell, or drop the row"
            if csv
            else "pass 'account', 'flag', 'tags', or 'narration' alongside 'id'"
        )
        raise protocol.UsageError(f"Nothing to change: {remedy}. Nothing was written.")
    return changes


def _gate_load_errors(errors: list[Any], file: Path, *, allow_errors: bool) -> None:
    """Refuse to plan an edit against a ledger that does not load.

    The span and the line edits are computed from the parse; on a broken parse
    they could name the wrong lines. `--allow-errors` tolerates pre-existing
    errors the write itself does not touch, like every other writer, and the
    refusal says so as theirs does: `bea check`'s bare `N error(s).` named
    neither that nothing was written nor the remedy (w1/378).
    """
    if errors and not allow_errors:
        ledger = ledger_write.LedgerSnapshot.capture(file)
        raise refusals.preexisting_refusal(errors, format_errors(errors, file), ledger=ledger)


def _generated(entry: Any, shared: frozenset[tuple[str, int]]) -> bool:
    """Whether the entry is plugin-synthesized rather than written in its file."""
    return reader.entry_generated(entry, type(entry).__name__.lower(), shared)


_HEADER_DATE = re.compile(r"\d{4,}[-/]\d+[-/]\d+")
_HEADER_STRING = re.compile(r'"(?:[^"\\]|\\.)*"', re.DOTALL)
_HEADER_MARK = re.compile(r"[#^][A-Za-z0-9\-_/.]+")
_TAG_CHARACTER = re.compile(r"[A-Za-z0-9\-_/.]")


@dataclass
class _Header:
    """A transaction header's token spans, as offsets into its logical text.

    The logical header runs from the date to the first line break outside a
    string, so a payee or narration that continues onto later lines belongs
    to it whole (w5/1026).
    """

    end: int
    flag: tuple[int, int]
    strings: list[tuple[int, int]]
    marks: list[tuple[int, int]]


def _skip_gap(text: str, at: int) -> int:
    """The offset past the spaces, tabs and carriage returns the lexer ignores."""
    while at < len(text) and text[at] in " \t\r":
        at += 1
    return at


def _lex_header(text: str) -> _Header | None:
    """The written header's spans, lexed as Beancount's lexer does, or None.

    Tokens may touch without whitespace — `!"Merchant""Coffee"#tag^link` is
    one flag, two strings, a tag and a link (w5/1039, w5/1042). `txn`, a
    punctuation flag, or a capital letter followed by whitespace is the flag;
    a `#` that starts a tag is a tag, not the flag.
    """
    date = _HEADER_DATE.match(text)
    if date is None:
        return None
    at = _skip_gap(text, date.end())
    if text.startswith("txn", at):
        flag = (at, at + 3)
    elif at < len(text) and (
        text[at] in "*!&?%"
        or (text[at] == "#" and _TAG_CHARACTER.match(text, at + 1) is None)
        or ("A" <= text[at] <= "Z" and (at + 1 == len(text) or text[at + 1] in " \t\n"))
    ):
        flag = (at, at + 1)
    else:
        return None
    strings: list[tuple[int, int]] = []
    marks: list[tuple[int, int]] = []
    at = flag[1]
    while True:
        at = _skip_gap(text, at)
        if at == len(text) or text[at] == "\n":
            break
        if text[at] == ";":
            newline = text.find("\n", at)
            at = len(text) if newline < 0 else newline
            break
        token = _HEADER_STRING.match(text, at) if not marks else None
        if token is not None:
            strings.append(token.span())
        else:
            token = _HEADER_MARK.match(text, at)
            if token is None:
                return None
            marks.append(token.span())
        at = token.end()
    return _Header(end=at, flag=flag, strings=strings, marks=marks)


def _fresh_tags(entry: Any, changes: _Changes) -> list[str]:
    """The requested tags the entry does not already carry, in request order."""
    return [tag for tag in dict.fromkeys(changes.tags or []) if tag not in set(entry.tags or ())]


def _edit_header(text: str, entry: Any, changes: _Changes) -> tuple[str, int]:
    """The logical header with the requested flag, narration and tags applied.

    `text` runs from the header's first line to the entry's end; the answer is
    the rewritten header and the length of the original header it replaces.
    Each edit splices one written token's span, so adjacent strings, tags,
    links, comments and spacing keep their bytes: the flag swaps only the flag
    token, the narration lands in the written narration slot — the second of
    two strings, the only one of one, or right after the flag of a bare header,
    ahead of every tag and link — and new tags follow the last tag or link,
    outside every string. Byte-identical when nothing about the header
    changes: an equal flag keeps even the `txn` keyword's spelling.
    """
    header = _lex_header(text)
    if header is None:  # pragma: no cover - the located entry parsed from these lines
        raise protocol.UsageError(
            f"Cannot update the entry at {_where(entry)}: its header line is no longer a transaction line. "
            "Nothing was written."
        )
    original = text[: header.end]
    flag_start, flag_end = header.flag
    glued = flag_end < len(original) and original[flag_end] not in " \t\r\n"
    # (start, end, replacement) in original offsets; at one offset, the
    # earlier splice reads first.
    splices: list[tuple[int, int, str]] = []
    if changes.flag is not None and changes.flag != entry.flag:
        # A capital letter is only a flag when whitespace follows it.
        spaced = changes.flag.isalpha() and glued and not (changes.has_narration and not header.strings)
        splices.append((flag_start, flag_end, changes.flag + (" " if spaced else "")))
    if changes.has_narration:
        assert changes.narration is not None
        quoted = '"' + changes.narration.replace("\\", "\\\\").replace('"', '\\"') + '"'
        # The slot is the one the header writes — not the loaded payee's,
        # which a plugin may have filled or dropped (w5/1026).
        if header.strings:
            start, end = header.strings[-1]
            splices.append((start, end, quoted))
        else:
            splices.append((flag_end, flag_end, f" {quoted}" + (" " if glued else "")))
    fresh = _fresh_tags(entry, changes) if changes.tags else []
    if fresh:
        # After the existing tags and links, which a reviewer reads left to right.
        at = max(end for _, end in [header.flag, *header.strings, *header.marks])
        splices.append((at, at, "".join(f" #{tag}" for tag in fresh)))
    edited = original
    for _, (start, end, replacement) in sorted(
        enumerate(splices), key=lambda item: (item[1][0], item[0]), reverse=True
    ):
        edited = edited[:start] + replacement + edited[end:]
    return edited, header.end


def holding_account(options: dict[str, Any]) -> str:
    """The account imports park uncategorized rows in under this ledger's roots."""
    return f"{ledger_roots(options)[-1]}:Uncategorized"


# The account ends at whitespace or at a comment's `;`, which may touch it:
# `Expenses:Uncategorized; note` is that account (w5/1047).
_POSTING_LINE = re.compile(r"^(\s+)((?:[*!&#?%]\s*|[A-Z]\s+)?)([^\s;]+)(.*)$")


def _line_account(line: str) -> str | None:
    """The account a posting line writes, as the loader reads it, or None for no posting line.

    The loader reads the account in NFC; a decomposed `Café` in the file is
    that same account (w5/1038). Metadata never matches: its key ends with a
    colon, which no account does.
    """
    matched = _POSTING_LINE.match(line)
    if matched is None or matched.group(3).endswith(":"):
        return None
    return unicodedata.normalize("NFC", matched.group(3))


#: A posting line whose cost writes a date, which a quoted label or a comment is not.
_DATED_COST = re.compile(r'[^;"{]*\{(?:"[^"]*"|[^"}])*?\d{4}[-/]\d+[-/]\d')


def _lot_meant(posting: Any, entry: Any, *, dated: bool) -> Any:
    """A booked posting of `entry`, its lot without a date where its line writes none and booking gave it the entry's.

    Lots added back at a cost with no date are dated anew, which `bea add`
    refuses as never meant (w1/555): a date in the cost, even the entry's own,
    is the date meant.
    """
    if dated or posting.cost is None or posting.cost.date != entry.date:
        return posting
    return posting._replace(cost=posting.cost._replace(date=None))


class _WrittenLeg(NamedTuple):
    """A posting as its own line writes it, and the account the ledger's plugins read it as when that differs."""

    account: str
    units: Any
    meta: dict[str, Any]
    read_as: str | None
    #: Whether its cost writes a date.
    dated: bool
    #: What the line posts once booked (`_lot_meant`): several postings for several lots, or currencies filled in.
    booked: list[Any]


def _as_written(entry: Any, lines: list[str], bounds: tuple[int, int]) -> Any:
    """The entry with the legs its own posting lines among `lines` write, each named as written (w1/508).

    An update rewrites the lines, so a retarget is matched against what they
    write. A plugin that rewrites a posting's account but keeps its location
    (a payee categorizer, `rename_accounts`) left no name both the loaded
    entry and the file held: the loaded name was "no posting line names it",
    the written one "no posting to it", and every retarget was refused. One
    line is one leg, however many postings booking or a plugin made of it. A
    posting no line writes, such as one a plugin adds, is left out: no update
    can rewrite it, so no refusal offers its account. An entry none of whose
    postings has its own line is returned as loaded.
    """
    start, end = bounds
    last = min(end, len(lines))
    source = (entry.meta or {}).get("filename")
    legs: dict[int, _WrittenLeg] = {}
    for posting in entry.postings:
        meta = posting.meta or {}
        lineno = meta.get("lineno")
        if meta.get("filename") != source or not isinstance(lineno, int) or not start <= lineno <= last:
            continue
        written = _line_account(lines[lineno - 1])
        if written is None:
            continue
        if lineno not in legs:
            read_as = None if written == posting.account else posting.account
            dated = _DATED_COST.match(lines[lineno - 1]) is not None
            legs[lineno] = _WrittenLeg(written, posting.units, meta, read_as, dated, [])
        legs[lineno].booked.append(_lot_meant(posting, entry, dated=legs[lineno].dated))
    return entry._replace(postings=list(legs.values())) if legs else entry


def _written_lines(entry: Any) -> set[int]:
    """The 1-based lines of the entry's legs as written (`_as_written`)."""
    return {posting.meta["lineno"] for posting in entry.postings if isinstance(posting, _WrittenLeg)}


def _plugins_read(options: dict[str, Any]) -> str:
    """Who reads a written account as another: the ledger's one plugin by name, or its plugins."""
    names = list(dict.fromkeys(str(name) for name, _config in options.get("plugin") or ()))
    return f"plugin {names[0]} reads" if len(names) == 1 else "the ledger's plugins read"


def _posted(entry: Any, options: dict[str, Any]) -> str:
    """The entry's accounts as its posting lines write them, each one a plugin reads as another saying so."""
    return ", ".join(
        f"{posting.account} (which {_plugins_read(options)} as {posting.read_as})"
        if getattr(posting, "read_as", None)
        else posting.account
        for posting in entry.postings
    )


def _read_as(entry: Any, old: str, new: str) -> list[Any]:
    """The entry's legs, beside those at NEW already, that a plugin reads as OLD while their lines write another."""
    return [leg for leg in entry.postings if getattr(leg, "read_as", None) == old and leg.account != new]


def _not_posted(entry: Any, options: dict[str, Any], old: str, new: str) -> protocol.UsageError:
    """The refusal for an OLD the entry does not write, naming the line a plugin reads as OLD (w1/508).

    `bea list` and reports show the loaded name, so that is the name a user
    copies; the update rewrites the line, so it names what the line writes.
    """
    read = _read_as(entry, old, new)
    if not read:
        return protocol.UsageError(
            f"No posting to {old} in the entry at {_where(entry)}; it posts to {_posted(entry, options)}. "
            "Nothing was written."
        )
    lines = ", ".join(f"{_where(posting)} writes {posting.account}" for posting in read)
    return protocol.UsageError(
        f"No posting line of the entry at {_where(entry)} writes {old}: {lines}, which {_plugins_read(options)} "
        f"as {old}. An update rewrites the line as written, so name that account: "
        f"{read[0].account}={new}. Nothing was written."
    )


class _CancelsOut(protocol.UsageError):
    """An account change would leave every posting of an entry on one account, where they add up to nothing."""

    def __init__(self, entry: Any, new: str) -> None:
        held = list(dict.fromkeys(posting.account for posting in entry.postings))
        moved = " and ".join(account for account in held if account != new)
        moving = f"already posts to {new}; moving {moved} there" if new in held else f"moved from {moved} to {new}"
        super().__init__(
            f"The entry at {_where(entry)} {moving} leaves every posting on {new}, so the entry would post against "
            "its own source and cancel out. Name the account its money goes to or comes from. Nothing was written."
        )


def _books_nothing(postings: Sequence[Any], options: dict[str, Any]) -> bool:
    """Whether postings to one account (`_lot_meant`) leave nothing there, of any commodity at any cost (w1/801).

    A stock split, lots merged at their average cost, an exchange and a
    purchase with the account's own cash all post to one account and leave
    something: other units, or the same units at another cost or date. Lots
    put back at their own cost with no date leave nothing that was meant.

    An amount within the entry's tolerance is nothing too, as it is to
    Beancount: `5.004 USD` against `-5.00 USD` is a charge that would be gone.
    Not in a commodity with a cost or a price, though. Its legs balance in
    another currency, so what is left of it is no rounding: 1.5 ETH that
    arrived as 1.46 ETH, at the rate that makes up for the fee.
    """
    from beancount.core.interpolate import infer_tolerances
    from beancount.core.inventory import Inventory

    def lot(posting: Any) -> tuple[str, Decimal, str]:
        return posting.units.currency, posting.cost.number, posting.cost.currency

    undated = {lot(posting) for posting in postings if posting.cost is not None and posting.cost.date is None}
    left = Inventory()
    for posting in postings:
        if posting.cost is not None and lot(posting) in undated:
            posting = posting._replace(cost=posting.cost._replace(date=None, label=None))
        left.add_position(posting)
    rated = {posting.units.currency for posting in postings if posting.cost is not None or posting.price is not None}
    tolerances = infer_tolerances(postings, options)  # type: ignore[no-untyped-call]
    return all(
        position.units.currency not in rated and abs(position.units.number) <= tolerances.get(position.units.currency)
        for position in left
    )


def _refuse_cancelling(entry: Any, options: dict[str, Any], retargets: Sequence[_Retarget]) -> None:
    """Refuse moves that leave every leg of the entry on one account when they cancel out there.

    Retargeting the review leg of a row imported from Assets:Checking onto
    Assets:Checking posts `+5` and `-5` to one account: written with exit 0,
    and the charge is gone from its balance (w1/328), as `bea import` refuses
    for a counter account equal to its source (w5/468). Merging into another
    account the entry already posts to, beside a third one, stays allowed. So
    is an entry that was on one account before.

    All the moves of a batch on the entry are judged as one: two that each
    leave a leg behind can cancel out together, and one that would alone can
    have its partner move the other leg on (w1/808).

    Judged of the amounts as booked now, which costs no load. A lot moved with
    no date of its own is looked up again in the account it moves to, so the
    load that validates the move judges that one (`_Reread.watch`).
    """
    left = {posting.account for posting in _left_by(entry, retargets).postings}
    if len(left) != 1 or len({posting.account for posting in entry.postings}) < 2:
        return
    legs = [leg for leg in entry.postings if isinstance(leg, _WrittenLeg)]
    if any(
        not leg.dated and leg.booked[0].cost is not None and any(_takes(retarget, leg) for retarget in retargets)
        for leg in legs
    ):
        return
    if _books_nothing([posting for leg in legs for posting in leg.booked] or entry.postings, options):
        raise _CancelsOut(entry, left.pop())


class _Retarget(NamedTuple):
    """The posting accounts a change retargets, and the one posting line it is limited to, if any."""

    old: str
    new: str
    leg: int | None


def _takes(retarget: _Retarget, posting: Any) -> bool:
    """Whether the retarget moves the posting to another account."""
    return (
        retarget.old != retarget.new
        and posting.account == retarget.old
        and retarget.leg in (None, (posting.meta or {}).get("lineno"))
    )


def _left_by(entry: Any, retargets: Iterable[_Retarget]) -> Any:
    """The entry as the retargets leave it, each of them read against the entry as it is now."""
    retargets = list(retargets)
    postings = []
    for posting in entry.postings:
        to = next((retarget.new for retarget in retargets if _takes(retarget, posting)), None)
        if to is not None:
            # What the plugins read the new account as is not known before the load.
            posting = posting._replace(account=to, **({"read_as": None} if isinstance(posting, _WrittenLeg) else {}))
        postings.append(posting)
    return entry._replace(postings=postings)


def _legs(entry: Any, account: str) -> list[Any]:
    """The entry's postings to `account`."""
    return [posting for posting in entry.postings if posting.account == account]


def _named_posting(entry: Any, changes: _Changes) -> Any | None:
    """The entry's posting whose own line the id named, or None."""
    if changes.leg is None:
        return None
    source = (entry.meta or {}).get("filename")
    return next(
        (
            posting
            for posting in entry.postings
            if (posting.meta or {}).get("lineno") == changes.leg and (posting.meta or {}).get("filename") == source
        ),
        None,
    )


def _sized(posting: Any) -> str:
    """A posting by its own line, with its amount to tell it by."""
    return f"{_where(posting)} for {posting.units}"


def _doubled_legs(
    entry: Any, account: str, *, holding: bool = True, claimed: Mapping[int, int] | None = None
) -> protocol.UsageError:
    """The refusal for an id naming the whole of an entry that posts to the account to retarget more than once.

    It advised `OLD=NEW`, which with OLD the holding account moved every leg
    at once, so a split receipt's two categories became one (w1/476). In a
    batch, `claimed` maps the posting lines other rows name to those rows'
    0-based indexes: the refusal lists only the legs no row names, since a
    row naming the entry whole beside them was told to "merge them into one
    row", which no one row can do for a split (w1/478).
    """
    claimed = claimed or {}
    legs = _legs(entry, account)
    times = {1: "once", 2: "twice"}.get(len(legs), f"{len(legs)} times")
    what = f"the holding account {account}" if holding else account
    taken = "".join(
        f" and row {claimed[line] + 1} already names {_where(posting)}"
        for posting in entry.postings
        if (line := (posting.meta or {}).get("lineno", 0)) in claimed
    )
    named = ", ".join(_sized(posting) for posting in legs if (posting.meta or {}).get("lineno") not in claimed)
    advice = f"name the leg to retarget by its own line as the id ({named})" if named else "leave this row out"
    return protocol.UsageError(
        f"The entry at {_where(entry)} posts to {what} {times}{taken}; {advice}, since {account}=NEW moves every "
        f"posting to {account}. Nothing was written."
    )


def _old_new(account: str) -> tuple[str, str]:
    """The two accounts of an `OLD=NEW`."""
    old, _, new = account.partition("=")
    return parse_account(old.strip()), parse_account(new.strip())


#: How alike two names are, of 1, where one can be a typing mistake of the other: `Dinign` and `Dining` are 0.83.
_MISTYPED = 0.75


def _meant(entry: Any, old: str, new: str) -> str | None:
    """The account of another leg that OLD, which is no account of the ledger, is a typing mistake of, or None.

    The names are compared without the parents they share, or any two accounts
    of one parent would be alike. An OLD at least as close to NEW is the
    misspelt account that the move emptied, `Expenses:Dinning=Expenses:Dining`.
    """

    def likeness(account: str) -> float:
        typed, held = old.split(":"), account.split(":")
        shared = len(os.path.commonprefix([typed, held]))
        return SequenceMatcher(None, ":".join(typed[shared:]), ":".join(held[shared:])).ratio()

    others: list[str] = [leg.account for leg in entry.postings if leg.account != new]
    closest = max(others, key=likeness, default=None)
    if closest is None or likeness(closest) < _MISTYPED or likeness(closest) <= likeness(new):
        return None
    return closest


def _require_moved(entry: Any, options: dict[str, Any], changes: _Changes, old: str, new: str) -> None:
    """Refuse an `OLD=NEW` on an entry with no posting to OLD, unless the entry reads as the move leaves it (w1/806).

    A mapping that is run again names the accounts as they were before its
    first run, so a finished row finds NEW and no OLD. Each was refused, and a
    rerun never exited 0. Neither the sign nor the kind of an account tells a
    finished row from one with the wrong id or OLD: a net pay parked among the
    expenses moves to the bank. So `_nothing_at_old` says what was found, and
    only these are refused:

    - no posting to NEW;
    - a leg that a plugin still reads as OLD, which is then the one meant;
    - an OLD that is no account of the ledger, and nearly the one of another leg.

    An OLD that the ledger does not know is no mistake by itself: an account
    that was misspelt in the books, or one whose `open` was removed or came
    from a plugin, is gone once its last posting has moved.
    """
    if not _legs(entry, new) or _read_as(entry, old, new):
        raise _not_posted(entry, options, old, new)
    if not changes.known(old) and (meant := _meant(entry, old, new)) is not None:
        raise protocol.UsageError(
            f"No posting to {old} in the entry at {_where(entry)}, and the ledger has no such account; it posts to "
            f"{_posted(entry, options)}. Did you mean {meant}={new}? If the row was applied before, leave it out. "
            "Nothing was written."
        )


def _nothing_at_old(entry: Any, changes: _Changes) -> str | None:
    """What a row that `_retarget_accounts` took is told where the entry has NEW and no OLD, or None.

    A finished row reads so when its mapping runs again, and so does one whose
    id or OLD is wrong, which only the reader can tell.
    """
    if changes.account is None or "=" not in changes.account:
        return None
    old, new = _old_new(changes.account)
    if _legs(entry, old):
        return None
    unknown = "" if changes.known(old) else ", which is no account of the ledger"
    return f"no posting to {old}{unknown}; already posts to {new}"


def _retarget_accounts(
    entry: Any, options: dict[str, Any], changes: _Changes, claimed: Mapping[int, int] | None = None
) -> _Retarget:
    """The posting accounts the change retargets, and the one posting line it is limited to.

    A bare account retargets the review queue's leg: the unique posting to the
    holding account, or the only posting when the entry holds one. An entry
    with no holding leg that already posts to the account is already
    categorized: the change is a no-op (old == new), so rerunning an applied
    mapping reports the row unchanged instead of rejecting it. Anything
    less clear names the entry's accounts and asks for OLD=NEW, which retargets
    every posting at OLD, and is a no-op too where it can have done so already
    (`_require_moved`).

    An id naming a posting's own line speaks for that leg (w1/476): when the
    entry holds the account being retargeted — OLD, or the holding account
    for a bare one — more than once and the line is one of them, only it
    moves; when the line already posts to the new account, nothing does, so
    rerunning a mapping that split an entry by its posting lines, after one
    of its rows was applied, cannot move another leg onto that row's account.

    `entry` is the entry as its lines write it (`_as_written`), so every name
    here is one the edit can find in the file (w1/508).

    `claimed` are the posting lines that other rows of a batch name, for the
    refusal (`_doubled_legs`). Whether the move cancels the entry out is for
    the caller to ask, of all its moves (`_refuse_cancelling`).

    An entry with no postings, which Beancount accepts as a dated reminder,
    has no leg for either form to move: it was told it "posts to ," and to
    name OLD=NEW, which then found no OLD (w1/642).
    """
    assert changes.account is not None
    if not entry.postings:
        raise protocol.UsageError(
            f"The entry at {_where(entry)} has no postings, so an account change has no leg to retarget. "
            "Add its postings by editing the file; its flag, tags and narration can still be updated. "
            "Nothing was written."
        )
    held = [posting.account for posting in entry.postings]
    named = _named_posting(entry, changes)
    if "=" in changes.account:
        old, new = _old_new(changes.account)
        if named is not None and named.account == new:
            return _Retarget(new, new, None)
        if old not in held:
            _require_moved(entry, options, changes, old, new)
            return _Retarget(new, new, None)
        if named is not None and named.account == old and held.count(old) > 1:
            return _Retarget(old, new, changes.leg)
        return _Retarget(old, new, None)
    new = parse_account(changes.account)
    if named is not None and named.account == new:
        return _Retarget(new, new, None)
    holding = holding_account(options)
    candidates = [account for account in held if account == holding]
    if len(candidates) == 1:
        return _Retarget(holding, new, None)
    if not candidates and len(held) == 1:
        return _Retarget(held[0], new, None)
    if not candidates and new in held:
        return _Retarget(new, new, None)
    if len(candidates) > 1:
        if named is None or named.account != holding:
            raise _doubled_legs(entry, holding, claimed=claimed)
        return _Retarget(holding, new, changes.leg)
    raise protocol.UsageError(
        f"The entry at {_where(entry)} posts to {_posted(entry, options)}, so {new} alone does not say which leg "
        "to retarget; name it as OLD=NEW. Nothing was written."
    )


def _moved(entry: Any, retarget: _Retarget) -> int:
    """How many postings the retarget moves."""
    return 1 if retarget.leg is not None else len(_legs(entry, retarget.old))


def _leg_notes(entry: Any, options: dict[str, Any], changes: _Changes) -> list[str]:
    """What one entry's retarget does to legs the change does not name (w1/476).

    `OLD=NEW` moves every posting at OLD; an id naming a posting already at
    the new account moves none, though the entry may still post to the
    account the change retargets from. An `OLD=NEW` whose OLD the entry
    lacks moves none either.
    """
    if changes.account is None:
        return []
    old, new, leg = _retarget_accounts(entry, options, changes)
    if (nothing := _nothing_at_old(entry, changes)) is not None:
        return [f"Nothing to move in the entry at {_where(entry)}: {nothing}."]
    if old != new:
        legs = _legs(entry, old)
        if leg is not None or len(legs) < 2:
            return []
        return [
            f"{old}={new} retargets all {len(legs)} postings to {old} in the entry at {_where(entry)}; to "
            f"retarget one alone, name its own line as the id: {', '.join(_where(posting) for posting in legs)}."
        ]
    named = _named_posting(entry, changes)
    source = _old_new(changes.account)[0] if "=" in changes.account else holding_account(options)
    left = _legs(entry, source)
    if named is None or source == new or not left:
        return []
    return [
        f"{_where(named)} already posts to {new}, so nothing moves; the entry still posts to {source} at "
        f"{', '.join(_where(posting) for posting in left)}: name that line as the id to retarget it."
    ]


def _summarize(entry: Any, options: dict[str, Any], changes: _Changes) -> list[str]:
    """The row's changes as `field: old → new` phrases, for the batch table."""
    summary = []
    if changes.account is not None:
        retarget = _retarget_accounts(entry, options, changes)
        if retarget.old != retarget.new:
            moved = _moved(entry, retarget)
            count = f" ({moved} postings)" if moved > 1 else ""
            summary.append(f"account: {retarget.old} → {retarget.new}{count}")
    if changes.flag is not None and changes.flag != entry.flag:
        summary.append(f"flag: {entry.flag} → {changes.flag}")
    fresh = _fresh_tags(entry, changes) if changes.tags else []
    if fresh:
        summary.append(f"tags: {', '.join(f'+{tag}' for tag in fresh)}")
    if changes.has_narration and changes.narration != entry.narration:
        before = entry.narration if entry.narration is not None else "—"
        summary.append(f"narration: {before!r} → {changes.narration!r}")
    return summary


def plan_lines(
    lines: list[str],
    bounds: tuple[int, int],
    options: dict[str, Any],
    entry: Any,
    changes: _Changes,
    columns: PostingColumns,
) -> dict[int, str | None]:
    """The entry's rewritten lines by 0-based index; every other line stays verbatim.

    A `None` removes its line: a narration that spanned lines and is replaced
    by one-line text leaves its continuation lines behind, so the header's
    first line carries the whole new header and the rest go. Every other edit
    keeps the line count. One row's plan, computed against the file as read:
    batch rows plan against the same original and combine, which is sound
    because entry spans never overlap and every index names an original line.
    `bounds` is the entry's span, as `EntryIndex.span` reads it, `entry` is
    the entry as those lines write it (`_as_written`), and `columns` measures
    `lines` for aligning a retargeted posting.
    """
    start, end = bounds
    planned: dict[int, str | None] = {}
    if changes.flag is not None or changes.has_narration or changes.tags:
        text = "\n".join(lines[start - 1 : end])
        rewritten, consumed = _edit_header(text, entry, changes)
        old_lines = text[:consumed].split("\n")
        new_lines = rewritten.split("\n")
        if len(new_lines) == len(old_lines):
            for offset, (old, new) in enumerate(zip(old_lines, new_lines, strict=True)):
                if old != new:
                    planned[start - 1 + offset] = new
        else:
            planned[start - 1] = rewritten
            for offset in range(1, len(old_lines)):
                planned[start - 1 + offset] = None
    if changes.account is not None:
        old, new, leg = _retarget_accounts(entry, options, changes)
        if old != new:
            # The account token is swapped, then the line is aligned where
            # `bea format` would put it in the edited file, as `add` writes a
            # new posting, so a formatted file stays formatted: keeping the
            # old spacing moved the amount by the difference in name length
            # (w1/391). Flags, amounts and comments keep their text. Metadata
            # lines can never match: their first token ends with a colon,
            # which no account does. Nor can a line inside a multiline memo,
            # narration or metadata string that happens to start with the
            # account: only the lines the postings were parsed from are
            # candidates (w5/1025), and of those only the leg the id named
            # when it picked one (w1/476).
            span = range(start - 1, min(end, len(lines)))
            source = (entry.meta or {}).get("filename")
            posted = {
                lineno - 1
                for posting in entry.postings
                if (posting.meta or {}).get("filename") == source
                and isinstance(lineno := (posting.meta or {}).get("lineno"), int)
            }
            numbers = sorted(posted & set(span)) if posted else list(span)
            if leg is not None:
                numbers = [number for number in numbers if number == leg - 1]
            retargeted: list[int] = []
            for number in numbers:
                matched = _POSTING_LINE.match(lines[number])
                if matched is None or _line_account(lines[number]) != old:
                    continue
                planned[number] = f"{matched.group(1)}{matched.group(2)}{new}{matched.group(4)}"
                retargeted.append(number)
            if not retargeted:
                # A requested retarget that edits no posting line must not
                # pass as written, or as a no-op beside a header edit.
                raise protocol.UsageError(
                    f"Cannot retarget {old} at {_where(entry)}: no posting line of the entry names it in the file. "
                    "Nothing was written."
                )
            planned.update(columns.aligned(planned, retargeted))
    return planned


def _decode(target: Path, original: bytes) -> tuple[str, bool]:
    """The file's text, and whether a byte-order mark prefixes it.

    Decoded for editing and re-encoded with the mark restored, so a BOM file
    keeps its first bytes; the header pattern would otherwise miss a line-one
    entry glued to the mark.
    """
    try:
        return original.decode("utf-8-sig"), original.startswith(codecs.BOM_UTF8)
    except UnicodeDecodeError as exc:
        raise protocol.LedgerError(decode_error_message(target, exc)) from exc


class _EntryPlan(NamedTuple):
    """One entry's update planned against its file."""

    #: The entry as its lines write it (`_as_written`).
    entry: Any
    #: The rewritten lines by 0-based index (`plan_lines`).
    edits: dict[int, str | None]
    #: The rewritten file content.
    text: str
    #: Its unified diff; empty when nothing changes.
    diff: str


def plan_rewrite(
    index: EntryIndex,
    options: dict[str, Any],
    entry: Any,
    changes: _Changes,
    original: bytes,
    target: Path,
) -> _EntryPlan:
    """One entry's update, planned against `original`, the bytes of its file.

    Lines are counted the way the lexer counts them — by `\\n` alone — so a
    carriage return or a Unicode line break inside a string cannot shift the
    span. Every line outside the entry's span, and every unmatched line inside
    it, is returned verbatim.
    """
    text, bom = _decode(target, original)
    lines = text.split("\n")
    span = index.span(entry, len(lines))
    entry = _as_written(entry, lines, span)
    planned = plan_lines(lines, span, options, entry, changes, PostingColumns(lines))
    if changes.account is not None:
        _refuse_cancelling(entry, options, [_retarget_accounts(entry, options, changes)])
    if not planned:
        return _EntryPlan(entry, planned, text, "")
    new_text = _combined_text(lines, planned)
    return _EntryPlan(entry, planned, ("\ufeff" if bom else "") + new_text, _file_diff(text, new_text, target, bom=bom))


#: One retargeted entry: the real file it is in, the entry as written, and its line edits.
_Edited = tuple[Path, Any, Mapping[int, str | None]]


def _gathered(edited: Iterable[_Edited]) -> dict[tuple[Path, int], tuple[_WrittenLeg, Any, str]]:
    """The legs of each entry that `edited` leaves with every leg on one account, where it wrote several.

    By real file and 1-based line after the edit, each with its entry and that
    account. Rows that retarget different legs of one entry are read together.
    """
    files: dict[Path, dict[int, str | None]] = {}
    entries: dict[tuple[Path, int], Any] = {}
    for target, entry, edits in edited:
        files.setdefault(target, {}).update(edits)
        entries[(target, entry.meta["lineno"])] = entry
    removed = {target: sorted(line for line, text in edits.items() if text is None) for target, edits in files.items()}
    gathered = {}
    for (target, _), entry in entries.items():
        legs = {leg.meta["lineno"]: leg for leg in entry.postings if isinstance(leg, _WrittenLeg)}
        left = {_line_account(files[target].get(line - 1) or "") or leg.account for line, leg in legs.items()}
        if len(left) == 1 and len({leg.account for leg in legs.values()}) > 1:
            new = left.pop()
            for line, leg in legs.items():
                gathered[(target, line - bisect.bisect(removed[target], line - 1))] = leg, entry, new
    return gathered


class _Reread:
    """How the ledger's plugins read each retargeted posting line once the edit stands (w1/508).

    A plugin that rewrites accounts runs on the edited file as it ran on the
    old one, so a line can write the account asked for and load as another:
    reports and `bea list` then show the other. The edit's own validation
    load is inspected, so finding out costs no load, and a ledger that
    declares no plugin is inspected only for an entry left on one account.
    """

    def __init__(self, options: dict[str, Any]) -> None:
        self.reads = _plugins_read(options) if options.get("plugin") else None
        #: The loaded account of each retargeted line, by real file and 0-based line before the edit.
        self.read: dict[tuple[Path, int], str] = {}

    @staticmethod
    def _wanted(edited: Iterable[_Edited]) -> dict[tuple[Path, int], tuple[int, str]]:
        """Each retargeted posting line, by real file and 1-based line after the edit.

        Mapped to its 0-based line before the edit and the account it writes:
        a narration that drops its continuation lines moves every later line up.
        """
        by_file: dict[Path, tuple[dict[int, str | None], set[int]]] = {}
        for target, entry, edits in edited:
            merged, legs = by_file.setdefault(target, ({}, set()))
            merged.update(edits)
            legs.update(_written_lines(entry))
        wanted: dict[tuple[Path, int], tuple[int, str]] = {}
        for target, (merged, legs) in by_file.items():
            removed = 0
            for number in sorted(merged):
                text = merged[number]
                if text is None:
                    removed += 1
                elif number + 1 in legs and (account := _line_account(text)) is not None:
                    wanted[(target, number + 1 - removed)] = (number, account)
        return wanted

    def watch(self, edited: Iterable[_Edited]) -> proposal.Inspect | None:
        """A validation `inspect` that records what the plugins read the retargeted lines of `edited` as.

        It refuses an entry that books nothing once its legs are on one
        account (w1/801). `_refuse_cancelling` judged each row by what the
        entry books now. The move can change that: a sale of `{}` takes its
        lot from the new account, a plugin reads the new one otherwise, and
        two rows each move a leg the other one left.
        """
        edited = list(edited)
        wanted = self._wanted(edited) if self.reads is not None else {}
        gathered = _gathered(edited)
        if not wanted and not gathered:
            return None
        numbers = {line for _, line in wanted} | {line for _, line in gathered}

        def inspect(entries: list[Any], filenames: dict[Path, Path], options: dict[str, Any]) -> None:
            real: dict[str, Path] = {}
            for entry in entries:
                booked: list[Any] = []
                told: list[Any] = []
                for posting in getattr(entry, "postings", None) or ():
                    meta = posting.meta or {}
                    name, lineno = meta.get("filename"), meta.get("lineno")
                    if lineno not in numbers or not isinstance(name, str):
                        continue
                    if name not in real:
                        real[name] = filenames.get(Path(name), Path(name)).resolve()
                    place = (real[name], lineno)
                    if place in gathered:
                        leg, *told = gathered[place]
                        booked.append(_lot_meant(posting, entry, dated=leg.dated))
                    # A line's first posting speaks for it, as in `_as_written`.
                    found = wanted.pop(place, None)
                    if found is not None:
                        self.read[(real[name], found[0])] = posting.account
                if told and _books_nothing(booked, options):
                    raise _CancelsOut(*told)

        return inspect

    def notes(self, edited: Iterable[_Edited]) -> list[str]:
        """A note for each retargeted line of `edited` that the plugins read as another account than it writes."""
        notes = []
        for (target, line), (number, written) in sorted(self._wanted(edited).items()):
            loaded = self.read.get((target, number))
            if loaded is not None and loaded != written:
                notes.append(
                    f"After the edit, {target}:{line} writes {written}, which {self.reads} as {loaded}: reports "
                    f"and `bea list` show {loaded} there, not {written}."
                )
        return notes


def _entry_file(filename: str) -> Path:
    """The real file an entry's lines live in, as `add` writes to (`ledger_write.destination`).

    The loader names an entry by the lexical path it read, through any
    symbolic link. The rewrite is installed by renaming a validated copy over
    its target, so renaming onto that name replaced the link with a regular
    file: the linked ledger never got the edit, and every later write went to
    the orphan copy (w1/363).
    """
    return Path(filename).resolve()


def _planned_answer(
    changes: _Changes, target: Path, entry: Any, diff: str, *, written: int, warnings: list[str]
) -> dict[str, Any]:
    return {
        "id": changes.id,
        "target": str(target),
        "lineno": (entry.meta or {}).get("lineno"),
        "diff": diff,
        "written": written,
        "warnings": warnings,
    }


def _notes(
    rows: Sequence[tuple[Any, _Changes]], options: dict[str, Any], snapshot: ledger_write.LedgerSnapshot
) -> list[str]:
    """Warn, row by row, when a retarget spells an account in another normalization than the ledger.

    Each account is read against the ledger once: that reads every file of a
    non-ASCII ledger, so a batch that read it per row read it per row (w1/374).
    """
    read: dict[str, list[str]] = {}
    notes: list[str] = []
    for entry, changes in rows:
        if changes.account is None:
            continue
        old, new, _ = _retarget_accounts(entry, options, changes)
        if old == new:
            continue
        if new not in read:
            read[new] = ledger_write.respelled_account_notes([new], snapshot)
        notes.extend(read[new])
    return notes


@dataclass
class _RowPlan:
    """One batch row, resolved to its entry and planned against the file as read."""

    index: int
    changes: _Changes
    #: The entry as its lines write it (`_as_written`).
    entry: Any
    target: Path
    lineno: int
    span: tuple[int, int]
    #: The postings it moves to another account, or None.
    moves: _Retarget | None
    edits: dict[int, str | None]
    summary: list[str]
    #: That the row's OLD is not in the entry, where NEW is (`_nothing_at_old`).
    note: str | None
    #: What its file's postings are aligned by.
    columns: PostingColumns

    @property
    def edited(self) -> _Edited:
        """The row's file, entry as written, and line edits, as `_Reread` reads them."""
        return self.target, self.entry, self.edits


class _Rejection(NamedTuple):
    """A rejected row's `Row N` reason, the located ledger errors behind it, and the entry it resolved to.

    `entry` is the file and header line a row named before it was refused,
    or None when it named none: the summary counts rows, not transactions,
    once two rows name one entry, whether or not they planned (w1/478).
    """

    reason: str
    details: list[str]
    entry: tuple[Path, int] | None = None


_NOTHING_WRITTEN = re.compile(r";\s*nothing was written(?=[.;])|\s*\bNothing was written\.")

#: A conflict's closing claim, with the advice after it, once an earlier file is written.
_CLAIMS_NOTHING_WRITTEN = re.compile(r"[.;]?\s*\bnothing was written\b.*\Z", re.IGNORECASE | re.DOTALL)

#: A one-file refusal's claim, with the first letter of any advice joined to it by a semicolon.
_FILE_CLAIM = re.compile(r"[.;]?\s*\bnothing was written(?:\.|; (?P<advice>\w))", re.IGNORECASE)


def _batch_text(message: str) -> str:
    """A refusal's text without its "nothing was written" claim.

    The single-row refusals say it as `... Nothing was written.` and the
    ledger's as `...; nothing was written.`; a batch must say neither, because
    its other rows may still write (w1/258).
    """
    return _NOTHING_WRITTEN.sub("", message).strip()


def _with_progress(message: str, progress: str) -> str:
    """A one-file refusal's text with `progress` where it claims nothing was written, its remedy kept."""
    told, claims = _FILE_CLAIM.subn(
        lambda claim: f". {progress}" + (f" {claim['advice'].upper()}" if claim["advice"] else ""), message, count=1
    )
    return re.sub(r"\bretry\.\Z", "retry them.", told) if claims else f"{message} {progress}"


def _row_reason(index: int, exc: Exception) -> str:
    """`Row N: ...` for a row's failure."""
    return f"Row {index + 1}: {_batch_text(str(exc))}"


def _ledger_rejection(index: int, exc: protocol.LedgerError) -> _Rejection:
    """A row the ledger refused, carrying the errors that refused it (w1/258)."""
    return _Rejection(_row_reason(index, exc), list(exc.details))


def _header_request(changes: _Changes) -> tuple[Any, ...] | None:
    """The header changes a row asks for — flag, tags, narration — or None when it asks for none."""
    if changes.flag is None and not changes.tags and not changes.has_narration:
        return None
    return (changes.flag, tuple(changes.tags or ()), changes.has_narration, changes.narration)


class _Row(NamedTuple):
    """A batch row resolved to its entry, and the accounts it moves postings between."""

    #: Its 0-based place in the mapping.
    number: int
    changes: _Changes
    #: Its OLD, or the holding account for a bare one, and its NEW; None where it names none, or none that parses.
    ends: tuple[str, str] | None

    def names_leg(self, entry: Any) -> bool:
        """Whether its id is the own line of the posting it is about, before or after the move."""
        named = _named_posting(entry, self.changes)
        return named is not None and self.ends is not None and named.account in self.ends


def _row(number: int, changes: _Changes, options: dict[str, Any]) -> _Row:
    ends = None
    if changes.account is not None:
        # The row's own retarget names an account that does not parse.
        with suppress(protocol.UsageError):
            bare = "=" not in changes.account
            ends = (holding_account(options), parse_account(changes.account)) if bare else _old_new(changes.account)
    return _Row(number, changes, ends)


def _retarget_beside(entry: Any, options: dict[str, Any], row: _Row, rows: Sequence[_Row]) -> _Retarget:
    """What a row retargets on an entry that other `rows` change too (`_retarget_accounts`).

    A row that names the entry and not a posting, by its import-id, header or
    metadata, takes every posting at its OLD. Beside one that names a posting
    there by its own line it does not say which are left for it, so it is
    refused with their lines (w1/478). So it is once the other row has moved
    its posting, or a second run of the mapping would move one more (w1/808).
    """
    assert row.changes.account is not None
    claimed: dict[int, int] = {}
    if row.ends is not None and not row.names_leg(entry):
        for other in rows:
            agrees = "=" in row.changes.account and other.ends == row.ends
            if other.ends is not None and other.ends[0] == row.ends[0] and other.names_leg(entry) and not agrees:
                assert other.changes.leg is not None
                claimed[other.changes.leg] = other.number
    retarget = _retarget_accounts(entry, options, row.changes, claimed)
    if claimed and retarget.old != retarget.new:
        lines = {(leg.meta or {}).get("lineno") for leg in _legs(entry, retarget.old)}
        if len(lines | claimed.keys()) > 1:
            holding = retarget.old == holding_account(options)
            raise _doubled_legs(entry, retarget.old, holding=holding, claimed=claimed)
    return retarget


def _listed(numbers: Iterable[int]) -> str:
    """Rows by their 0-based numbers, as they are counted for the user: `row 1`, `row 1 and row 3`."""
    names = [f"row {number + 1}" for number in numbers]
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} and {names[-1]}"


def _none_written(number: int, others: Sequence[int], why: str) -> str:
    """The reason of a row that is valid alone, where nothing tells it from the `others` of its entry it fails with."""
    fate = "neither is" if len(others) == 1 else "none of them is"
    return f"Row {number + 1}: fails together with {_listed(others)}, so {fate} written: {why}"


def _not_without(number: int, others: Sequence[int], why: str) -> str:
    """The reason of a row that is valid only with `others`, which are rejected."""
    fate = "which is" if len(others) == 1 else "which are"
    return f"Row {number + 1}: not valid without {_listed(others)}, {fate} rejected: {why}"


def _two_headers(row: _Row, other: _Row, entry: Any) -> str | None:
    """Why two rows cannot both say what the header of their entry becomes, or None."""
    asked, theirs = _header_request(row.changes), _header_request(other.changes)
    if asked is None or theirs is None or asked == theirs:
        return None
    return (
        f"Row {row.number + 1} changes the header of the entry at {_where(entry)} differently than row "
        f"{other.number + 1}; give the flag, tags and narration on one of the two rows, or the same on both."
    )


def _two_accounts(row: _Row, other: _Row, moves: Mapping[int, _Retarget], entry: Any) -> str | None:
    """Why two rows cannot both be written, as they move one posting to two accounts, or None."""
    mine, theirs = moves.get(row.number), moves.get(other.number)
    if mine is None or theirs is None or mine.new == theirs.new:
        return None
    if not any(_takes(mine, leg) and _takes(theirs, leg) for leg in entry.postings):
        return None
    legs, remedy = _legs(entry, mine.old), "keep one of them"
    if len(legs) > 1 and None in (mine.leg, theirs.leg):
        remedy += f", or name each posting by its own line as the id ({', '.join(map(_sized, legs))})"
    elif len(legs) < len(entry.postings) and any("=" not in (one.changes.account or "") for one in (row, other)):
        remedy += ", or write the one for another account of the entry as OLD=NEW"
    return (
        f"Row {row.number + 1} moves {mine.old} in the entry at {_where(entry)} to {mine.new}, and row "
        f"{other.number + 1} to {theirs.new}; {remedy}."
    )


def _moves_again(
    asking: Sequence[_Row],
    wrong: Collection[int],
    rows: Sequence[_Row],
    moves: Mapping[int, _Retarget],
    entry: Any,
    options: dict[str, Any],
) -> dict[int, str]:
    """Those of `moves` to refuse, with the reason, as a second run would not find each row of `asking` finished.

    The `rows` of one entry are read against it as it was before the run, and
    a second run reads the entry they leave. By the entry's id, a swap or a
    chain (`A=B` beside `B=C`) would then move a posting once more, as would a
    row that undoes what another one finished (w1/806), and `B=C` where only
    `A=B` brings a posting to B. Both rows are refused, so the result does not
    depend on their order; but a finished row stays finished (w1/808).
    `asking` has those that are `wrong` by themselves too, which the others
    may not make right behind the user's back.
    """
    where = _where(entry)

    def takes(retarget: _Retarget) -> list[Any]:
        return [leg for leg in entry.postings if _takes(retarget, leg)]

    def stirred(row: _Row, movers: Iterable[int]) -> bool:
        """Whether the row, run again once `movers` have written, moves something, or is refused and was not."""
        try:
            left = _left_by(entry, [moves[number] for number in movers])
            retarget = _retarget_beside(left, options, row, rows)
        except protocol.UsageError:
            return row.number not in wrong
        return retarget.old != retarget.new

    def refusal(number: int, other: _Row) -> str:
        """Why the row `number` is refused for the sake of `other`."""
        mine, them = moves[number], f"row {other.number + 1} ({other.changes.account})"
        assert other.ends is not None
        if other.number in moves:
            pair = sorted([number, other.number])
            legs = ", ".join(f"{_sized(leg)} in row {one + 1}" for one in pair for leg in takes(moves[one]))
            return (
                f"Row {number + 1} ({mine.old}={mine.new}) goes against {them} on the entry at {where}: the same "
                "mapping run again would move a posting once more. Name each posting by its own line as the id: "
                f"{legs}."
            )
        if other.number not in wrong:
            leg = next((leg for leg in takes(mine) if other.ends[1] == leg.account), takes(mine)[0])
            return (
                f"Row {number + 1} retargets the posting at {_where(leg)} in the entry at {where} against {them}; "
                "keep one of the two rows."
            )
        return (
            f"Row {number + 1} moves {mine.old} in the entry at {where} to {mine.new}, and {them} would move it on "
            f"when the same mapping runs again; write one row with the account it ends at: {mine.old}={other.ends[1]}."
        )

    refused: dict[int, str] = {}
    by_number = {row.number: row for row in asking}
    for row in asking:
        if row.ends is None or not stirred(row, moves):
            continue
        others = [number for number in moves if number != row.number]
        own = [row.number] if row.number in moves else []
        # With none that does it beside this row alone, they do it together.
        for number in [number for number in others if stirred(row, [*own, number])] or others:
            refused.setdefault(number, refusal(number, row))
            if own:
                refused.setdefault(row.number, refusal(row.number, by_number[number]))
    return refused


def _together(
    rows: Sequence[_Row], entry: Any, options: dict[str, Any], *, again: bool = False
) -> tuple[dict[int, _Retarget], dict[int, str]]:
    """What the rows of one entry move together, and the reason of each that is not written, by 0-based row.

    Each row is read against the entry as it was before the run, so their
    order decides nothing. A row that is wrong by itself leaves the others to
    write: the corrected mapping finishes what they leave (w1/806). Two that
    go against each other are both refused, so the entry does not get one half
    by guess. What they leave is then put to all of them once more (`again`):
    no second run of the mapping may move a posting.
    """
    refused: dict[int, str] = {}
    asked: dict[Any, _Row] = {}
    for row in rows:
        first = asked.setdefault((row.changes.leg, row.changes.account, _header_request(row.changes)), row)
        if first is not row:
            # Written, it would hide that one of the two was meant for another entry.
            refused[row.number] = (
                f"Row {row.number + 1} repeats row {first.number + 1} for the entry at {_where(entry)}; leave it out, "
                "or correct its id."
            )
    rows = list(asked.values())
    moves: dict[int, _Retarget] = {}
    for row in rows:
        if row.changes.account is not None:
            try:
                retarget = _retarget_beside(entry, options, row, rows)
            except protocol.UsageError as exc:
                refused[row.number] = _row_reason(row.number, exc)
            else:
                if retarget.old != retarget.new:
                    moves[row.number] = retarget
    wrong = set(refused)
    against = {
        row.number: why
        for row, other in permutations(rows, 2)
        if (why := _two_headers(row, other, entry) or _two_accounts(row, other, moves, entry)) is not None
    }
    asking = list(rows)
    while len(rows) > 1:
        refused = against | refused
        moves = {number: retarget for number, retarget in moves.items() if number not in against}
        asking = [row for row in asking if row.number not in against]
        if not (against := _moves_again(asking, wrong, rows, moves, entry, options)):
            break
    without = [row.number for row in rows if row.ends is not None and row.number in refused]
    try:
        _refuse_cancelling(entry, options, list(moves.values()))
    except protocol.UsageError as exc:
        for number in moves:
            others, why = [other for other in moves if other != number], _batch_text(str(exc))
            if others:
                refused[number] = _none_written(number, others, why)
            else:
                refused[number] = _not_without(number, without, why) if without else _row_reason(number, exc)
        return {}, refused
    if without and not again and _together(rows, _left_by(entry, moves.values()), options, again=True)[0]:
        why = "the same mapping run again would move a posting once more. Correct the rejected rows first."
        return {}, refused | {number: _not_without(number, without, why) for number in moves}
    return moves, refused


def _plan_entry(
    rows: Sequence[_Row],
    entry: Any,
    span: tuple[int, int],
    options: dict[str, Any],
    lines: list[str],
    columns: PostingColumns,
    target: Path,
) -> tuple[dict[int, _RowPlan], dict[int, str]]:
    """The rows that change one entry (`_together`), planned, and the reason of each other one, by 0-based row.

    `entry` is the entry as its lines write it (`_as_written`).
    """
    moves, refused = _together(rows, entry, options)
    plans: dict[int, _RowPlan] = {}
    for row in rows:
        if row.number in refused:
            continue
        try:
            edits = plan_lines(lines, span, options, entry, row.changes, columns)
        except protocol.UsageError as exc:
            refused[row.number] = _row_reason(row.number, exc)
            continue
        plans[row.number] = _RowPlan(
            index=row.number,
            changes=row.changes,
            entry=entry,
            target=target,
            lineno=span[0],
            span=span,
            moves=moves.get(row.number),
            edits=edits,
            summary=_summarize(entry, options, row.changes),
            note=_nothing_at_old(entry, row.changes),
            columns=columns,
        )
    return plans, refused


def _plan_rows(
    ledger: EntryIndex,
    options: dict[str, Any],
    rows: list[Any],
    file_lines: dict[Path, list[str]],
    *,
    root: Path,
    into: _Into | None = None,
    csv: bool = False,
) -> tuple[list[_RowPlan], dict[int, _Rejection], bool]:
    """Resolve and plan every row.

    Returns the plans, each rejected row's reason by 0-based index, and
    whether any row failed its own shape (which earns the answer an example
    row). A row that resolves but changes nothing plans to no edits; it
    reports `unchanged`, never rejected. The rows of one entry are planned
    together (`_plan_entry`).
    """
    plans: dict[int, _RowPlan] = {}
    reasons: dict[int, _Rejection] = {}
    schema_rejects = False
    # One per file, so a file is measured for alignment once per batch.
    columns = {path: PostingColumns(lines) for path, lines in file_lines.items()}
    entries: dict[tuple[Path, int], tuple[Any, list[_Row]]] = {}

    def refuse(index: int, reason: str, *, schema: bool = False) -> None:
        reasons[index] = _Rejection(reason, [])
        nonlocal schema_rejects
        schema_rejects = schema_rejects or schema

    for index, item in enumerate(rows):
        if not isinstance(item, dict):
            refuse(index, f"Row {index + 1} must be an object with 'id' and the fields to change.", schema=True)
            continue
        try:
            changes = _validate_request(item, csv=csv)
        except protocol.UsageError as exc:
            refuse(index, _row_reason(index, exc), schema=True)
            continue
        try:
            entry = ledger.locate_changes(changes, root)
        except protocol.UsageError as exc:
            refuse(index, _row_reason(index, exc))
            continue
        key = (_entry_file((entry.meta or {})["filename"]), int((entry.meta or {})["lineno"]))
        entries.setdefault(key, (entry, []))[1].append(_row(index, changes, options))
    for (target, lineno), (entry, named) in entries.items():
        lines = file_lines[target]
        span = ledger.span(entry, len(lines))
        try:
            _require_into(target, into)
        except protocol.UsageError as exc:
            refused = {row.number: _row_reason(row.number, exc) for row in named}
        else:
            entry = _as_written(entry, lines, span)
            planned, refused = _plan_entry(named, entry, span, options, lines, columns[target], target)
            plans |= planned
        reasons |= {index: _Rejection(reason, [], (target, lineno)) for index, reason in refused.items()}
    return [plans[index] for index in sorted(plans)], reasons, schema_rejects


def _by_entry(plans: Iterable[_RowPlan]) -> list[list[_RowPlan]]:
    """The rows of each entry, in the order of its first row."""
    entries: dict[tuple[Path, int], list[_RowPlan]] = {}
    for plan in plans:
        entries.setdefault((plan.target, plan.lineno), []).append(plan)
    return list(entries.values())


def _tell_partners(plans: Sequence[_RowPlan], reasons: dict[int, _Rejection]) -> None:
    """Say in each rejected row's reason which rows still change its entry, which is then corrected in part (w1/808)."""
    written: dict[tuple[Path, int], list[int]] = {}
    entries = {plan.index: (plan.target, plan.lineno) for plan in plans}
    for plan in plans:
        if plan.edits and plan.index not in reasons:
            written.setdefault(entries[plan.index], []).append(plan.index)
    for index, rejection in reasons.items():
        entry = rejection.entry or entries.get(index)
        if entry is not None and (rows := written.get(entry)):
            told, verb = _listed(rows), "is" if len(rows) == 1 else "are"
            reasons[index] = rejection._replace(
                reason=f"{rejection.reason} {told[0].upper()}{told[1:]} of the same entry {verb} written without it: "
                "correct this row and run the same mapping again."
            )


def _rejection_lines(reasons: dict[int, _Rejection]) -> list[str]:
    """Every rejected row's `Row N` reason with its located errors beneath it, in row order."""
    return [line for index in sorted(reasons) for line in (reasons[index].reason, *reasons[index].details)]


def _updated(
    total: int, plans: Sequence[_RowPlan], reasons: Mapping[int, _Rejection], written_rows: Sequence[int]
) -> str:
    """The batch summary's count: `N of M transactions`, or rows and the transactions they wrote.

    Rows retargeting two legs of one entry are one transaction (w1/476), so
    counting rows as transactions claimed one that never changed. When rows
    share an entry, the count stays in rows, as `written` is, says so, and
    names how many transactions the written rows changed (w1/477). A row
    refused after it named its entry shares it too: one planned row and one
    "already targeted" read as two transactions, though one was there (w1/478).
    """
    entries = {plan.index: (plan.target, plan.lineno) for plan in plans}
    entries.update((index, rejection.entry) for index, rejection in reasons.items() if rejection.entry is not None)
    if len(set(entries.values())) == len(entries):
        return f"{len(written_rows)} of {total} transactions"
    transactions = len({entries[index] for index in written_rows})
    return f"{len(written_rows)} of {total} rows ({transactions} transaction{'' if transactions == 1 else 's'})"


def _merge_edits(plans: Sequence[_RowPlan]) -> dict[int, str | None]:
    """One file's planned line rewrites, by 0-based index.

    Spans of different entries never overlap. Rows of one entry rewrite
    different posting lines, or one alike, and plan its header alike, so none
    collide; the postings they move are aligned as the rows together leave
    the file, where each row's own plan measured it without the others.
    """
    merged = {number: line for plan in plans for number, line in plan.edits.items()}
    for rows in _by_entry(plan for plan in plans if plan.moves is not None):
        if len(rows) > 1:
            own = {number: merged[number] for plan in rows for number in plan.edits}
            posted = {
                (leg.meta or {}).get("lineno", 0) - 1
                for plan in rows
                for leg in plan.entry.postings
                if plan.moves is not None and _takes(plan.moves, leg)
            }
            merged.update(rows[0].columns.aligned(own, sorted(posted & own.keys())))
    return merged


def _combined_text(lines: list[str], edits: dict[int, str | None]) -> str:
    """The file's lines with every planned rewrite applied and every `None` line removed."""
    rewritten: list[str | None] = list(lines)
    for number, new_line in edits.items():
        rewritten[number] = new_line
    return "\n".join(line for line in rewritten if line is not None)


def _dropped(edits: Mapping[int, str | None]) -> list[int]:
    """The lines, 1-based and in order, that edits take out of a file."""
    return sorted(number + 1 for number, line in edits.items() if line is None)


def _dropped_by(by_file: Mapping[Path, Sequence[_RowPlan]]) -> dict[Path, list[int]]:
    """The same of each file, by the rows that change it."""
    return {target: _dropped(_merge_edits(plans)) for target, plans in by_file.items()}


def _file_diff(text: str, new_text: str, target: Path, *, bom: bool = False) -> str:
    """One file's unified diff, in the shape the import preview answers (w5/1115)."""
    return unified_file_diff(text, new_text, str(target), bom=bom)


def _validate_text(
    target: Path,
    snapshot: ledger_write.LedgerSnapshot,
    new_text: str,
    *,
    allow_errors: bool,
    dropped: Dropped,
    earlier: Mapping[Path, str] | None = None,
    inspect: proposal.Inspect | None = None,
    before: rewrites.Before | None = None,
    gains: proposal.Gains | None = None,
) -> list[str]:
    """The warnings for a candidate file content, raising what it would break.

    `earlier` is the content of files that write first, so this one is judged
    beside them as the sequential apply sees it (w5/1081). `dropped` are the
    lines that these files and this one lose, `inspect` is handed the
    candidate's loaded entries, `before` is the ledger as loaded before any of
    it, and `gains` asks what it does to older sales
    (`checks.validate_candidate`).
    """
    with ExitStack() as stack:
        stood = {
            path: stack.enter_context(ledger_write.candidate_file(path, text)) for path, text in (earlier or {}).items()
        }
        candidate = stack.enter_context(ledger_write.candidate_file(target, new_text))
        return checks.validate_candidate(
            candidate,
            target,
            allow_errors=allow_errors,
            snapshot=snapshot,
            also=stood,
            inspect=inspect,
            before=before,
            gains=gains,
            dropped=dropped,
        )


#: Every file a batch changes with the text it gives it: one state of the planned ledger.
_State = frozenset[tuple[Path, str]]


#: Upstream plugins that judge each posting by itself, or by directives no
#: update edits. Any other plugin can tell a half-written batch from a whole one.
_ENTRYWISE_PLUGINS = frozenset(
    {
        "beancount.plugins.auto",
        "beancount.plugins.auto_accounts",
        "beancount.plugins.check_commodity",
        "beancount.plugins.commodity_attr",
        "beancount.plugins.implicit_prices",
    }
)

#: What follows the account on a posting line whose currencies are all
#: written, or that leaves its whole amount out. A number with no currency
#: takes the one its account holds, so other entries' accounts decide it.
_OWN_AMOUNT = re.compile(
    r"\s*(?:[-+*/().,\d\s]*\d[-+*/().,\d\s]*[A-Z][A-Z0-9'._-]*"
    r"(?:\s*@@?\s*[-+*/().,\d\s]*\d[-+*/().,\d\s]*[A-Z][A-Z0-9'._-]*)?)?\s*(?:;.*)?"
)


def _within(account: str, parent: str) -> bool:
    """Whether `account` is `parent` or below it, as a balance assertion sums them."""
    return account == parent or account.startswith(f"{parent}:")


def _stops_anywhere(plans: Sequence[_RowPlan], loaded: rewrites.Before, file_lines: dict[Path, list[str]]) -> bool:
    """Whether the ledger stays valid after each file of a batch that is valid whole (w1/661).

    The files are written one by one, so a stop between two leaves the first
    ones' edits alone. Two edits can offset each other across files, so a
    ledger valid before and after says nothing by itself about the states
    between. It does when every check reads the edits of one file at most:
    in each such state that check then reads what it read before the batch or
    what it reads after it, and it passed on both. That holds for the opens,
    the currencies and the balance of each transaction, which read that
    transaction alone. What can read several files' edits is looked for here
    without a load, and any doubt answers False, so each state is loaded:

    - a plugin not known to judge postings one by one;
    - a balance assertion whose sum two files change;
    - a pad on a changed account, whose amount follows that account's sum;
    - booking: a lot, or an amount with no currency, on a changed account;
    - an edit that moves later lines, which reorders one day's entries.

    A ledger with errors is no such ground either: an edit could mend one
    file's error by another's.
    """
    from beancount.core.data import Balance, Pad, Transaction

    from bea_engine import managed_load

    if loaded.errors or managed_load.data_type_errors(loaded.entries, loaded.options):
        return False
    if any(name not in _ENTRYWISE_PLUGINS for name, _config in loaded.options.get("plugin") or ()):
        return False
    if any(line is None for plan in plans for line in plan.edits.values()):
        return False
    moves = []
    for plan in plans:
        if plan.moves is not None:
            moves.append((plan.target, plan.entry.date, plan.moves.old, plan.moves.new))
    changed = {account for _, _, old, new in moves for account in (old, new)}
    files: dict[str, Path] = {}
    for entry in loaded.entries:
        if isinstance(entry, Transaction):
            for posting in entry.postings:
                if posting.account not in changed:
                    continue
                meta = posting.meta or {}
                name, lineno = meta.get("filename"), meta.get("lineno")
                if posting.cost is not None or not isinstance(name, str) or not isinstance(lineno, int):
                    return False
                if name not in files:
                    files[name] = _entry_file(name)
                lines = file_lines.get(files[name], [])
                written = _POSTING_LINE.match(lines[lineno - 1]) if 1 <= lineno <= len(lines) else None
                if written is None or _OWN_AMOUNT.fullmatch(written.group(4)) is None:
                    return False
        elif isinstance(entry, Pad):
            if any(_within(account, entry.account) for account in changed):
                return False
        elif isinstance(entry, Balance):
            summed = {
                target
                for target, date, old, new in moves
                if date < entry.date and _within(old, entry.account) != _within(new, entry.account)
            }
            if len(summed) > 1:
                return False
    return True


def _accept_whole(
    by_file: dict[Path, list[_RowPlan]],
    file_lines: dict[Path, list[str]],
    marks: Mapping[Path, bool],
    snapshot: ledger_write.LedgerSnapshot,
    *,
    allow_errors: bool,
    reread: _Reread,
    loaded: rewrites.Before,
) -> list[_State] | None:
    """The state each file's write leaves, once one load of the last of them passed, or None when it did not.

    None also for a load with anything to warn of: the warnings then come
    from judging file by file, as they always did.
    """
    states: list[_State] = []
    texts: dict[Path, str] = {}
    for target in sorted(by_file):
        mark = "\ufeff" if marks.get(target) else ""
        texts[target] = mark + _combined_text(file_lines[target], _merge_edits(by_file[target]))
        states.append(frozenset(texts.items()))
    last = max(by_file)
    try:
        warnings = _validate_text(
            last,
            snapshot,
            texts[last],
            allow_errors=allow_errors,
            dropped={},  # a batch that drops a line is judged file by file (`_stops_anywhere`)
            earlier={path: text for path, text in texts.items() if path != last},
            inspect=reread.watch(plan.edited for group in by_file.values() for plan in group),
            before=loaded,
        )
    except protocol.EngineError:
        # Whatever it is, the file it is about meets it again below, in its turn.
        warnings = None
    if warnings != []:
        reread.read.clear()
        return None
    return states


def _account_moves(edited: Iterable[_Edited]) -> dict[tuple[Path, int], tuple[str, str]]:
    """The account each retargeted posting line writes and the one it moves to, by real file and 1-based line.

    A line a plugin reads as another account is left out: what it moves in the
    books is the plugin's to say.
    """
    moves = {}
    for target, entry, edits in edited:
        for leg in entry.postings:
            if not isinstance(leg, _WrittenLeg) or leg.read_as is not None:
                continue
            line = leg.meta["lineno"]
            account = _line_account(edits.get(line - 1) or "")
            if account is not None and account != leg.account:
                moves[(target, line)] = (leg.account, account)
    return moves


def _following(
    loaded: rewrites.Before, snapshot: ledger_write.LedgerSnapshot, texts: Mapping[Path, str]
) -> rewrites.Update:
    """An update the ledger takes, which gives the files of `texts` that content, to tell how a lot can be followed."""
    return rewrites.Update(
        rewrites.Load(
            entries=loaded.entries,
            errors=(),
            before=loaded,
            filenames=StagedFiles({}),
            original_lines={
                path.resolve(): ledger_write.member_lines(path, content) for path, content in snapshot.contents.items()
            },
            written={path: lexer_lines(text.encode("utf-8")) for path, text in texts.items()},
        )
    )


def _refuse_stranding(
    edited: _Edited, new_text: str, snapshot: ledger_write.LedgerSnapshot, loaded: rewrites.Before
) -> None:
    """Refuse a valid update that takes the lot out from under a sale or a transfer (w1/735).

    Read from the ledger as loaded before the edit, so it costs no load; after
    the validation, whose refusal of a `{}` sale stands (w1/550).
    """
    follow = partial(_following, loaded, snapshot, {edited[0]: new_text})
    if stranded := unheld_lots.stranded_by(loaded.entries, loaded.options, _account_moves([edited]), follow):
        raise unheld_lots.StrandedLotRejected(stranded)


def _validate_plans(
    plans: list[_RowPlan],
    file_lines: dict[Path, list[str]],
    snapshot: ledger_write.LedgerSnapshot,
    reasons: dict[int, _Rejection],
    *,
    loaded: rewrites.Before,
    marks: Mapping[Path, bool],
    allow_errors: bool,
    reread: _Reread,
) -> tuple[dict[Path, list[_RowPlan]], set[_State]]:
    """Each file's rows that write, giving every other row its reason in `reasons`.

    Rows the ledger takes can still leave a sale or a transfer with no lot to
    give up (w1/735). That is judged of the whole batch, so rows that move a
    purchase and its sale write together, in one file or in two; each row that
    does it is refused and the rest are judged again without it.
    """
    loaded = loaded._replace(rows=_moved_by_row(plans))
    while True:
        valid, accepted = _load_plans(
            plans,
            file_lines,
            snapshot,
            reasons,
            loaded=loaded,
            marks=marks,
            allow_errors=allow_errors,
            reread=reread,
        )
        kept = [plan for group in valid.values() for plan in group]
        texts = {target: _combined_text(file_lines[target], _merge_edits(group)) for target, group in valid.items()}
        stranded = unheld_lots.stranded_by(
            loaded.entries,
            loaded.options,
            _account_moves(plan.edited for plan in kept),
            partial(_following, loaded, snapshot, texts),
        )
        if not stranded:
            return valid, accepted
        for plan in kept:
            lines = {(plan.target, number + 1) for number in plan.edits}
            if mine := [item for item in stranded if item.causes & lines]:
                reasons[plan.index] = _ledger_rejection(plan.index, unheld_lots.StrandedLotRejected(mine))
        plans = [plan for plan in plans if plan.index not in reasons]


def _moved_by_row(plans: Iterable[_RowPlan]) -> dict[tuple[Path, int], dict[tuple[Path, int], tuple[str, str]]]:
    """What the rows move to another account in each transaction, as `rewrites.Before` takes it."""
    return {(rows[0].target, rows[0].lineno): _account_moves(row.edited for row in rows) for rows in _by_entry(plans)}


def _gains_told(
    valid: Mapping[Path, list[_RowPlan]],
    file_lines: dict[Path, list[str]],
    marks: Mapping[Path, bool],
    snapshot: ledger_write.LedgerSnapshot,
    loaded: rewrites.Before,
    *,
    allow_errors: bool,
    written: bool,
) -> list[str]:
    """What the rows that write do together to the gains of older sales (w1/772).

    Judged of the whole batch, since a file alone can move a purchase whose
    sale another one moves. It is a load more, and only where a row moves a lot.
    """
    moved = _account_moves(plan.edited for group in valid.values() for plan in group)
    lines = {line for _, line in moved}
    if not any(
        leg.cost is not None and line in lines and (_entry_file(leg.meta["filename"]), line) in moved
        for entry in (loaded.entries if moved else ())
        for leg in getattr(entry, "postings", None) or ()
        for line in [(leg.meta or {}).get("lineno")]
    ):
        return []
    texts = {
        target: ("\ufeff" if marks.get(target) else "") + _combined_text(file_lines[target], _merge_edits(group))
        for target, group in valid.items()
    }
    last = max(texts)
    loaded = loaded._replace(rows=_moved_by_row(plan for group in valid.values() for plan in group))
    gains = proposal.Gains(written=written)
    with suppress(protocol.EngineError):  # each file is judged by itself, and refused there
        _validate_text(
            last,
            snapshot,
            texts.pop(last),
            allow_errors=allow_errors,
            dropped=_dropped_by(valid),
            earlier=texts,
            before=loaded,
            gains=gains,
        )
    return gains.said


def _load_plans(
    plans: list[_RowPlan],
    file_lines: dict[Path, list[str]],
    snapshot: ledger_write.LedgerSnapshot,
    reasons: dict[int, _Rejection],
    *,
    loaded: rewrites.Before,
    marks: Mapping[Path, bool],
    allow_errors: bool,
    reread: _Reread,
) -> tuple[dict[Path, list[_RowPlan]], set[_State]]:
    """Each file's rows the ledger takes, giving every other row its reason in `reasons`.

    Apply writes the files in path order, each once, and validates each beside
    the ledger the earlier ones left, so each file's rows are judged beside
    the rows kept in the files before it: two edits in two files that pass
    alone but jointly break a rule (`onecommodity`) refuse the later one here
    too, instead of the preview calling both ready (w5/1081). Validation
    details are already `file:line` located, so they join the answer verbatim
    beneath their `Row N` line. `reread` records what the plugins read the
    retargeted lines as in each load that judges them.

    A load per file made 30 rows over 30 files cost 30 loads (w1/661), so the
    batch is first tried whole, where that also settles the states between
    its files (`_stops_anywhere`).

    The states accepted with nothing to warn of are answered too: apply does
    not load one again before it writes it.
    """
    by_file: dict[Path, list[_RowPlan]] = {}
    for plan in plans:
        if plan.edits:
            by_file.setdefault(plan.target, []).append(plan)
    if len(by_file) > 1 and _stops_anywhere([plan for group in by_file.values() for plan in group], loaded, file_lines):
        states = _accept_whole(
            by_file, file_lines, marks, snapshot, allow_errors=allow_errors, reread=reread, loaded=loaded
        )
        if states is not None:
            return by_file, set(states)
    valid: dict[Path, list[_RowPlan]] = {}
    accepted: set[_State] = set()
    earlier: list[_RowPlan] = []
    for target in sorted(by_file):
        kept, state = _judge_rows(
            target,
            by_file[target],
            earlier,
            file_lines,
            snapshot,
            reasons,
            allow_errors=allow_errors,
            reread=reread,
            loaded=loaded,
        )
        if kept:
            valid[target] = kept
            earlier.extend(kept)
        if state is not None:
            accepted.add(state)
    return valid, accepted


def _judge_rows(
    target: Path,
    plans: list[_RowPlan],
    earlier: list[_RowPlan],
    file_lines: dict[Path, list[str]],
    snapshot: ledger_write.LedgerSnapshot,
    reasons: dict[int, _Rejection],
    *,
    allow_errors: bool,
    reread: _Reread,
    loaded: rewrites.Before,
) -> tuple[list[_RowPlan], _State | None]:
    """One file's rows that write beside `earlier`, the rows kept before it; each other row gets its reason.

    The rows of one entry are one change to it, tried, kept and refused
    together (w1/808): a pair can hold only as a pair. Where it does not hold,
    `standing` says which of them are written without the others.

    Trying every row alone cost a ledger load per row, so one bad row among
    500 cost 500 loads (w1/374). Instead, the rows whose lines the combined
    refusal locates are tried alone and the rest retried together (w5/123);
    what remains is scanned forward, keeping every leading run that loads and
    refusing the row that breaks it, found by halving the rows in order
    (w5/537) until that costs more than judging the rest in order would
    (w5/720). Rows that load together are written together, even one that
    fails alone: two rows moving an amount between two asserted accounts each
    fail alone and pass together. A refused row that passes alone fails only
    beside rows kept before it, and its reason names the fewest of those it
    fails with; the rows outside that conflict still write, where every row
    that passed alone used to be rejected as failing together (w1/388).

    The state those rows leave is answered with them when it loaded with
    nothing to warn of, else None: a warning, or an error `--allow-errors`
    tolerates, is judged against the ledger as it stood, and the write is
    judged against the one the earlier files left.
    """
    trials: dict[frozenset[int], protocol.LedgerError | None] = {}
    quiet: set[frozenset[int]] = set()

    def files_of(subset: Iterable[_RowPlan]) -> dict[Path, list[_RowPlan]]:
        by_file: dict[Path, list[_RowPlan]] = {target: []}
        for plan in subset:
            by_file.setdefault(plan.target, []).append(plan)
        return by_file

    def texts_of(subset: Iterable[_RowPlan]) -> dict[Path, str]:
        by_file = files_of(subset)
        return {path: _combined_text(file_lines[path], _merge_edits(group)) for path, group in by_file.items()}

    def trial(subset: Sequence[_RowPlan]) -> protocol.LedgerError | None:
        key = frozenset(plan.index for plan in subset)
        if key not in trials:
            texts = texts_of(subset)
            inspect = reread.watch(plan.edited for plan in subset)
            try:
                warnings = _validate_text(
                    target,
                    snapshot,
                    texts.pop(target),
                    allow_errors=allow_errors,
                    dropped=_dropped_by(files_of(subset)),
                    earlier=texts,
                    inspect=inspect,
                    before=loaded,
                )
            except _CancelsOut as exc:
                trials[key] = protocol.LedgerError(str(exc))
            except protocol.LedgerError as exc:
                # Kept past this frame, so without the frames, each holding a
                # loaded ledger, that raised it.
                exc.__traceback__ = exc.__context__ = exc.__cause__ = None
                trials[key] = exc
            else:
                trials[key] = None
                if not warnings:
                    quiet.add(key)
        return trials[key]

    def flat(units: Iterable[list[_RowPlan]]) -> list[_RowPlan]:
        return [plan for unit in units for plan in unit]

    def partners(context: list[list[_RowPlan]], rows: list[_RowPlan]) -> list[_RowPlan]:
        """The rows of the fewest entries of `context`, which loads, that `rows`, which load alone, fail beside.

        Each round halves for the shortest leading run of `context` the named
        rows fail beside and names its last entry, then searches the run before
        that one until the named rows fail by themselves.
        """
        named = list(rows)
        pool = context
        while trial(named) is None:
            # `named` with pool[:low] loads; `named` with pool[:high] does not.
            low, high = 0, len(pool)
            while high - low > 1:
                middle = (low + high) // 2
                if trial([*flat(pool[:middle]), *named]) is None:
                    low = middle
                else:
                    high = middle
            named.extend(pool[low])
            pool = pool[:low]
        return sorted(named[len(rows) :], key=lambda partner: partner.index)

    def standing(unit: list[_RowPlan], context: list[_RowPlan]) -> list[_RowPlan]:
        """The rows of a `unit` that fails beside `context` which are written without its others.

        Leaving one row out tells the one at fault. Where leaving out either
        of two helps, nothing tells them apart, so neither stands, whatever
        their order. Where more than one is at fault, those stand that pass
        by themselves.
        """
        if len(unit) == 1:
            return []
        passing = [out for out in unit if trial([*context, *(plan for plan in unit if plan is not out)]) is None]
        if len(passing) == 1:
            return [plan for plan in unit if plan is not passing[0]]
        left = [plan for plan in unit if plan not in passing] if passing else unit
        left = [plan for plan in left if trial([*context, plan]) is None]
        return left if left and trial([*context, *left]) is None else []

    def reason(
        plan: _RowPlan, unit: list[_RowPlan], stand: list[_RowPlan], context: list[list[_RowPlan]]
    ) -> _Rejection:
        """Why `plan` is refused, where of its `unit` the rows of `stand` are written beside `context`."""
        alone, whole = trial([plan]), trial(unit)
        others = [other.index for other in unit if other is not plan and other not in stand]
        if alone is not None:
            if whole is None and len(unit) > 1:
                # The unit holds together, and fails beside other entries.
                error = trial([*flat(context), *unit])
                assert error is not None
                holds_with = [other for other in unit if other is not plan]
                return _together_rejection(plan.index, partners(context, unit), error, holds_with)
            if others and whole is not None and _needs_others(alone, whole):
                return _Rejection(_not_without(plan.index, others, _batch_text(str(alone))), list(alone.details))
            return _ledger_rejection(plan.index, alone)
        beside = [*context, stand] if stand else context
        error = trial([*flat(beside), plan])
        if error is not None:
            return _together_rejection(plan.index, partners(beside, [plan]), error)
        error = trial([*flat(context), *unit])
        assert error is not None
        return _Rejection(_none_written(plan.index, others, _batch_text(str(error))), list(error.details))

    refused: set[int] = set()
    searching = 0

    def refuse(unit: list[_RowPlan], context: list[list[_RowPlan]]) -> list[_RowPlan]:
        """Refuse the rows at fault in `unit`, which fails beside `context`, and answer the rest of its rows."""
        nonlocal searching
        trial(unit)
        before = len(trials)
        stand = standing(unit, flat(context))
        for plan in unit:
            if plan not in stand:
                reasons[plan.index] = reason(plan, unit, stand, context)
                refused.add(plan.index)
        searching += len(trials) - before
        return stand

    def refuse_alone(unit: list[_RowPlan]) -> bool:
        if trial(unit) is None:
            return False
        refuse(unit, [])
        return True

    rest = _by_entry(plans)
    error = trial([*earlier, *flat(rest)])
    while error is not None:
        named = {plan.index for plan in _named_plans(error, flat(rest), target)}
        if not [unit for unit in rest if named & {plan.index for plan in unit} and refuse_alone(unit)]:
            break
        rest = _by_entry(plan for plan in plans if plan.index not in refused)
        error = trial([*earlier, *flat(rest)]) if rest else None
    kept = _by_entry(earlier)
    halvings = math.ceil(math.log2(max(len(rest), 2)))
    overspend = 0
    while rest and error is not None:
        if overspend > halvings + 1:
            for unit in rest:
                if stand := unit if trial([*flat(kept), *unit]) is None else refuse(unit, kept):
                    kept.append(stand)
            break
        # `kept` with rest[:low] loads; `kept` with rest[:high] meets `error`.
        spent, searched = len(trials), searching
        low, high = 0, len(rest)
        while high - low > 1:
            middle = (low + high) // 2
            found = trial([*flat(kept), *flat(rest[:middle])])
            if found is None:
                low = middle
            else:
                high, error = middle, found
        kept.extend(rest[:low])
        if stand := refuse(rest[low], kept):
            kept.append(stand)
        rest = rest[low + 1 :]
        error = trial([*flat(kept), *flat(rest)]) if rest else None
        # Loads spent past the rows decided, floored, as `--partial` counts
        # them; naming a refused row's partners costs the same either way.
        overspend = max(0, overspend + len(trials) - spent - (searching - searched) - (low + 1))
    written = [plan for plan in plans if plan.index not in refused]
    whole = [*earlier, *written]
    if frozenset(plan.index for plan in whole) not in quiet:
        return written, None
    return written, frozenset(texts_of(whole).items())


def _together_rejection(
    index: int, partners: list[_RowPlan], together: protocol.LedgerError, holds_with: Sequence[_RowPlan] = ()
) -> _Rejection:
    """A row valid alone, or only with the rows `holds_with` of its entry, that fails beside the kept `partners`.

    With the errors they meet (w1/388).
    """
    valid = f"together with {_listed(plan.index for plan in holds_with)}" if holds_with else "alone"
    which = "which is kept" if len(partners) == 1 else "which are kept"
    listed = _listed(plan.index for plan in partners)
    return _Rejection(
        f"Row {index + 1}: valid {valid}, but fails together with {listed}, {which}: {_batch_text(str(together))}",
        list(together.details),
    )


def _needs_others(alone: protocol.LedgerError, whole: protocol.LedgerError) -> bool:
    """Whether a row fails `alone` in another place than the rows of its entry do together, which fail as a `whole`."""
    if not isinstance(whole, refusals.CandidateRejected):
        return False
    return not isinstance(alone, refusals.CandidateRejected) or not set(alone.locations) & set(whole.locations)


def _named_plans(error: protocol.LedgerError, plans: list[_RowPlan], target: Path) -> list[_RowPlan]:
    """The plans whose entry's lines hold a line the refusal locates, in plan order."""
    if not isinstance(error, refusals.CandidateRejected):
        return []
    # Rows retargeting two legs of one entry share its lines (w1/476).
    owners: dict[int, list[int]] = {}
    for plan in plans:
        for line in range(plan.span[0], plan.span[1] + 1):
            owners.setdefault(line, []).append(plan.index)
    named = {
        owner
        for source, lineno in error.locations
        if lineno is not None and Path(source).resolve() == target
        for owner in owners.get(lineno, ())
    }
    return [plan for plan in plans if plan.index in named]


def _differs(plans: list[_RowPlan], file_texts: dict[Path, str], marks: dict[Path, bool]) -> dict[Path, FileDiffer]:
    """A differ for each file a row plans to rewrite, over its text as read."""
    return {
        target: FileDiffer(file_texts[target], str(target), bom=marks.get(target, False))
        for target in dict.fromkeys(plan.target for plan in plans)
    }


def _as_left(rejection: _Rejection, moved: Mapping[Path, Sequence[int]]) -> _Rejection:
    """A refused row's reason with each line by the number it has once the other rows are written.

    `moved` are the lines that those took out of each file. An id that names
    no transaction is quoted as it was typed.
    """
    reason, details = rejection.reason, rejection.details
    for name, lines in moved.items():
        after = partial(line_after, lines)
        if _NOTHING_AT not in reason:
            reason = renumbered(reason, name, after)
        details = [refusals.renumbered_detail(text, name, after) for text in details]
    return rejection._replace(reason=reason, details=details)


def _row_payload(
    rows: list[Any],
    plans: list[_RowPlan],
    reasons: dict[int, _Rejection],
    differs: dict[Path, FileDiffer],
    dropped: Dropped,
) -> list[dict[str, Any]]:
    """Every row's result, in input order: one JSON object per row.

    `dropped` are the lines that the rows took out of the files they wrote:
    an entry below one of them is at another line now.
    """
    by_index = {plan.index: plan for plan in plans}
    written: dict[Path, list[_RowPlan]] = {}
    for plan in plans:
        if plan.index not in reasons:
            written.setdefault(plan.target, []).append(plan)
    # As the batch writes the lines: those of one entry are aligned together.
    merged = {target: _merge_edits(group) for target, group in written.items()}
    payload = []
    for index, item in enumerate(rows):
        raw_id = item.get("id") if isinstance(item, dict) else None
        if isinstance(raw_id, JsonFloat):
            # Echoed as typed, not as the marker's repr `JsonFloat('1.5')`.
            raw_id = raw_id.literal
        if index in reasons:
            rejection = reasons[index]
            payload.append(
                {
                    "row": index + 1,
                    "id": raw_id,
                    "status": "rejected",
                    "reason": rejection.reason,
                    "details": rejection.details,
                }
            )
            continue
        plan = by_index[index]
        lineno = line_after(dropped.get(plan.target, ()), plan.lineno)
        note = {} if plan.note is None else {"note": plan.note}
        if not plan.edits:
            payload.append(
                {
                    "row": index + 1,
                    "id": plan.changes.id,
                    "status": "unchanged",
                    "target": str(plan.target),
                    "lineno": lineno,
                    "changes": [],
                    **note,
                    "diff": "",
                    "noop": True,
                }
            )
            continue
        payload.append(
            {
                "row": index + 1,
                "id": plan.changes.id,
                "status": "ok",
                "target": str(plan.target),
                "lineno": lineno,
                "changes": plan.summary,
                **note,
                "diff": differs[plan.target].diff({number: merged[plan.target][number] for number in plan.edits}),
            }
        )
    return payload


def _transactions(
    file: Path, request: dict[str, Any], *, into: _Into | None, apply: bool, allow_errors: bool
) -> dict[str, Any]:
    """Preview or apply a batch of rows, writing every valid row.

    Unlike `add transactions`, there is no `--partial`: on apply, valid rows
    always write and rejected rows never abort them. The apply's exit status is
    still nonzero whenever any row was rejected — the documented
    partial-failure code, 1 — with `written_rows` and `rejected_rows` in the
    result, as `add` reports. A preview writes nothing and answers every row's
    status with exit 0 even when some are rejected; its `rejected` count is
    what tells the caller to fix the mapping before applying.
    """
    from bea_engine import managed_load, stopping

    rows = request.get("rows")
    if not isinstance(rows, list):
        raise protocol.UsageError("'rows' must be an array of update rows. Nothing was written.")
    if not rows:
        raise protocol.UsageError("No rows to update. Nothing was written.")
    form = request.get("form", "json")
    if form not in ("json", "csv"):
        raise protocol.UsageError("'form' must be 'json' or 'csv'. Nothing was written.")
    csv = form == "csv"

    def load(snapshot: ledger_write.LedgerSnapshot | None = None) -> tuple[EntryIndex, rewrites.Before]:
        entries, errors, options = managed_load.load_file(file, snapshot=snapshot)
        if snapshot is not None:
            # The rows' lines are read from the snapshot and their numbers from
            # this load: an edit saved between the two is a conflict, not a row
            # that names no transaction (w1/658).
            snapshot.verify()
        _gate_load_errors(errors, file, allow_errors=allow_errors)
        return EntryIndex(entries, reader.held_back(options)), rewrites.Before(entries, errors, options)

    def files(snapshot: ledger_write.LedgerSnapshot) -> tuple[dict[Path, str], dict[Path, list[str]], dict[Path, bool]]:
        """Every member's text, keyed by the real file a row plans against (w1/363)."""
        texts, lines, marks = {}, {}, {}
        for path, content in snapshot.contents.items():
            # An encrypted member holds no row's target (`locate_changes`
            # refuses it), and its ciphertext is no text (w1/503).
            if snapshot.stats[path] is None or is_encrypted_member(path):
                continue
            text, bom = _decode(path, content)
            real = _entry_file(str(path))
            texts[real] = text
            lines[real] = text.split("\n")
            marks[real] = bom
        return texts, lines, marks

    def report(
        row_payload: list[dict[str, Any]],
        diff: str,
        *,
        written: int,
        rejected_rows: list[int],
        unchanged_rows: list[int],
        warnings: list[str],
    ) -> dict[str, Any]:
        return {
            "rows": row_payload,
            "diff": diff,
            "ready": sum(1 for row in row_payload if row["status"] == "ok"),
            "unchanged": len(unchanged_rows),
            "rejected": len(rejected_rows),
            "written": written,
            "warnings": warnings,
        }

    def refuse_partial(
        row_payload: list[dict[str, Any]],
        reasons: dict[int, _Rejection],
        *,
        plans: list[_RowPlan],
        written: int,
        written_rows: list[int],
        unchanged_rows: list[int],
        schema_rejects: bool,
        gains: list[str],
    ) -> protocol.LedgerError:
        rejected_rows = sorted(reasons)
        count = len(rejected_rows)
        noun = "row was" if count == 1 else "rows were"
        message = f"Updated {_updated(len(rows), plans, reasons, written_rows)}; {count} {noun} rejected."
        if unchanged_rows:
            alone = "was" if len(unchanged_rows) == 1 else "were"
            message += f" {len(unchanged_rows)} {alone} already up to date."
        # Listed in row order, as the rows are, whichever check refused each one.
        details = _rejection_lines(reasons)
        if schema_rejects:
            # The example follows the mapping's form: a JSON object was no
            # row a user editing a CSV could paste (w1/381).
            example = (
                "Example row: 9f2c,Expenses:Groceries,* under the header id,account,flag."
                if csv
                else 'Example row: {"id": "9f2c", "account": "Expenses:Groceries", "flag": "*"}.'
            )
            details.append(f"{example} Use bea update transactions --help for the full row shape.")
        return protocol.LedgerError(
            message,
            details=details,
            ledger_errors=gains,
            result={
                "rows": row_payload,
                "written": written,
                "written_rows": sorted(written_rows),
                "rejected_rows": rejected_rows,
                "unchanged_rows": sorted(unchanged_rows),
            },
        )

    if not apply:
        ledger, loaded = load()
        options = loaded.options
        snapshot = ledger_write.LedgerSnapshot.capture(file)
        file_texts, file_lines, marks = files(snapshot)
        plans, reasons, schema_rejects = _plan_rows(ledger, options, rows, file_lines, root=file, into=into, csv=csv)
        reread = _Reread(options)
        valid, _ = _validate_plans(
            plans,
            file_lines,
            snapshot,
            reasons,
            loaded=loaded,
            marks=marks,
            allow_errors=allow_errors,
            reread=reread,
        )
        _tell_partners(plans, reasons)
        diffs = "".join(
            _file_diff(
                file_texts[target],
                _combined_text(file_lines[target], _merge_edits(valid[target])),
                target,
                bom=marks.get(target, False),
            )
            for target in sorted(valid)
        )
        notes = _notes(
            [(plan.entry, plan.changes) for plan in plans if plan.edits and plan.index not in reasons],
            options,
            snapshot,
        )
        notes.extend(reread.notes(plan.edited for kept in valid.values() for plan in kept))
        notes.extend(_gains_told(valid, file_lines, marks, snapshot, loaded, allow_errors=allow_errors, written=False))
        row_payload = _row_payload(rows, plans, reasons, _differs(plans, file_texts, marks), {})
        unchanged_rows = [row["row"] - 1 for row in row_payload if row["status"] == "unchanged"]
        return report(
            row_payload,
            diffs,
            written=0,
            rejected_rows=sorted(reasons),
            unchanged_rows=unchanged_rows,
            warnings=notes,
        )

    with ledger_write.locked_graph(file, file, deciding=True) as snapshot:
        ledger, loaded = load(snapshot)
        options = loaded.options
        file_texts, file_lines, marks = files(snapshot)
        plans, reasons, schema_rejects = _plan_rows(ledger, options, rows, file_lines, root=file, into=into, csv=csv)
        # Every file validates before any file writes, so a validation failure
        # never leaves half the batch behind.
        reread = _Reread(options)
        valid, accepted = _validate_plans(
            plans,
            file_lines,
            snapshot,
            reasons,
            loaded=loaded,
            marks=marks,
            allow_errors=allow_errors,
            reread=reread,
        )
        gains = _gains_told(valid, file_lines, marks, snapshot, loaded, allow_errors=allow_errors, written=True)
        # Before any refusal is reported: beside an edit saved while the rows
        # were judged, a sound row can fail (w1/658).
        snapshot.verify()
        # Each candidate stages beside the real file it replaces, which a
        # symbolic link can put outside every member's directory.
        for directory in dict.fromkeys(
            [*(target.parent for target in valid), *(path.parent for path in snapshot.contents)]
        ):
            ledger_write.sweep_abandoned_candidates(directory)
        # The loop below re-reads every file before each write; the answer's
        # diffs compare against the files as they were, or each earlier file's
        # rows reported an empty diff once it had been written (w5/1029).
        before_texts, before_lines, before_marks = dict(file_texts), dict(file_lines), dict(marks)
        written_rows: list[int] = []
        # What the ledger is left with once the last file is written, and what the rows are told.
        left: list[str] = []
        warnings: list[str] = []
        judged = list(reasons)

        def raced(exc: protocol.ConflictError) -> protocol.ConflictError:
            """The conflict an outside edit is, naming the rows already written before it."""
            message = str(exc)
            if written_rows:
                numbers = ", ".join(str(index + 1) for index in sorted(written_rows))
                message = (
                    f"{_CLAIMS_NOTHING_WRITTEN.sub('.', message)} {len(written_rows)} of {len(rows)} rows were "
                    f"already written (rows {numbers}); retry to apply the rest."
                )
            return protocol.ConflictError(
                message,
                result={
                    "written": len(written_rows),
                    "written_rows": sorted(written_rows),
                    "rejected_rows": sorted(reasons),
                },
            )

        def cut_short(exc: protocol.EngineError) -> None:
            """Make a failure met after an earlier file was replaced say which rows landed.

            Each refusal is worded for a write of one file, so its "nothing was
            written" was false here and it named no row: a read-only include
            (w5/1040), a hard-linked one, a full disk or a stop (w1/659).
            """
            unwritten = sorted(
                plan.index
                for plan in plans
                if plan.edits and plan.index not in written_rows and plan.index not in reasons
            )
            progress = (
                f"{len(written_rows)} of {len(rows)} rows were already written "
                f"(rows {', '.join(str(index + 1) for index in sorted(written_rows))}); rows "
                f"{', '.join(str(index + 1) for index in unwritten)} were not."
            )
            exc.args = (_with_progress(str(exc), progress),)
            exc.result = (exc.result or {}) | {
                "written": len(written_rows),
                "written_rows": sorted(written_rows),
                "unwritten_rows": unwritten,
                "rejected_rows": sorted(reasons),
            }

        def heed_stop() -> None:
            """End the batch before its next replace once a stop arrived.

            After the first replace a stop is only noted, so the batch wrote
            on until the frontend's grace period ended in SIGKILL, and nothing
            said which rows had landed (w1/659). Before it, the stop unwinds.
            """
            number = stopping.requested()
            if written_rows and number is not None:
                name = signal.Signals(number).name
                # `cut_short` puts the rows that landed in place of the claim.
                raise protocol.LedgerError(
                    f"Stopped ({name}) before the next file. Nothing was written; run the same mapping again to "
                    "apply the rest.",
                    result={"stopped": name},
                )

        # The ledger the plans' line numbers hold for: as planned, with each
        # file this command replaced as it left it.
        expected = dict(snapshot.contents)
        # The text of each file this command replaced.
        landed: dict[Path, str] = {}
        try:
            for target in sorted(valid):
                heed_stop()
                # Re-read the bytes each previous replace left: the next file's
                # plan is unaffected (each file is written once, from its own lines),
                # but its compare, and its validation where the state it leaves was
                # not accepted above, must run against the ledger as it stands,
                # with every earlier file's retargets already in it. Any
                # other difference is an outside edit: the plans' line numbers name
                # other lines in it, and writing there replaced a neighbour's
                # header or posting (w1/658).
                try:
                    snapshot = ledger_write.LedgerSnapshot.capture(file)
                except (protocol.UsageError, OSError) as exc:
                    raise protocol.ConflictError(
                        f"The ledger changed during the operation: {exc} Nothing was written; retry."
                    ) from exc
                if snapshot.contents != expected:
                    edited = next(
                        path
                        for path in (*expected, *snapshot.contents)
                        if expected.get(path) != snapshot.contents.get(path)
                    )
                    raise protocol.ConflictError(
                        f"The ledger changed during the operation: {edited}. Nothing was written; retry."
                    )
                file_texts, file_lines, marks = files(snapshot)
                file_plans = valid[target]
                combined = _combined_text(file_lines[target], _merge_edits(file_plans))
                original = snapshot.require_target(target)
                try:
                    original_stat = target.stat()
                except OSError:
                    raise protocol.ConflictError(
                        f"The ledger changed during the operation: {target}. Nothing was written; retry."
                    ) from None
                ledger_write.require_writable(target)
                new_text = ("\ufeff" if marks[target] else "") + combined
                with ledger_write.candidate_file(target, new_text) as candidate:
                    try:
                        # `snapshot` is the planned ledger with `landed` in it, so
                        # an accepted state is these very bytes: loading them again
                        # doubled what an apply costs (w1/661).
                        found = []
                        if frozenset({**landed, target: new_text}.items()) not in accepted:
                            found = checks.validate_candidate(
                                candidate,
                                target,
                                allow_errors=allow_errors,
                                snapshot=snapshot,
                                dropped=_dropped_by({target: file_plans}),
                            )
                    except protocol.LedgerError as exc:
                        snapshot.verify()
                        for plan in file_plans:
                            reasons[plan.index] = _ledger_rejection(plan.index, exc)
                        continue
                    snapshot.verify()
                    heed_stop()
                    ledger_write.replace_checked(target, candidate, original, original_stat)
                # The bytes staged, not the file read back: an edit saved since the
                # replace must differ from them.
                replaced = new_text.encode("utf-8")
                expected = {
                    path: replaced if path.resolve() == target else content
                    for path, content in snapshot.contents.items()
                }
                landed[target] = new_text
                left = found
                written_rows.extend(plan.index for plan in file_plans)
                warnings.extend(_notes([(plan.entry, plan.changes) for plan in file_plans], options, snapshot))
                warnings.extend(reread.notes(plan.edited for plan in file_plans))
        except protocol.ConflictError as exc:
            raise raced(exc) from exc
        except protocol.EngineError as exc:
            if written_rows:
                cut_short(exc)
            raise
        _tell_partners(plans, reasons)
        dropped = _dropped_by({target: valid[target] for target in landed})
        # Refused before any file was written, these rows name the lines that the files had then.
        if moved := {name: lines for name in snapshot.contents if (lines := dropped.get(name.resolve()))}:
            reasons.update({index: _as_left(reasons[index], moved) for index in judged})
        row_payload = _row_payload(rows, plans, reasons, _differs(plans, before_texts, before_marks), dropped)
        unchanged_rows = [row["row"] - 1 for row in row_payload if row["status"] == "unchanged"]
        diffs = "".join(
            _file_diff(
                before_texts[target],
                _combined_text(before_lines[target], _merge_edits(valid[target])),
                target,
                bom=before_marks.get(target, False),
            )
            for target in sorted(valid)
            if all(plan.index in written_rows for plan in valid[target])
        )
        if any(plan.index in reasons for group in valid.values() for plan in group):
            gains = []  # judged with a file that was refused after all
        if reasons:
            raise refuse_partial(
                row_payload,
                reasons,
                plans=plans,
                written=len(written_rows),
                written_rows=written_rows,
                unchanged_rows=unchanged_rows,
                schema_rejects=schema_rejects,
                gains=gains,
            )
        return report(
            row_payload,
            diffs,
            written=len(written_rows),
            rejected_rows=[],
            unchanged_rows=unchanged_rows,
            warnings=[*left, *warnings, *gains],
        )


class _Into(NamedTuple):
    """An explicit `--into`: the root it is read from, the path as typed, and the file that names."""

    root: Path
    typed: Path
    file: Path


def _require_into(target: Path, into: _Into | None) -> None:
    """An explicit file constrains existing entries; updates never relocate them.

    A `\\` typed in `--into` is a folder separator only on Windows: elsewhere
    `--into '2026\\jan.bean'` named a file called `2026\\jan.bean`, and the
    refusal said the entry in `2026/jan.bean` did not match it, two paths
    apart only in the separator. When the `/` spelling is the entry's file,
    the refusal gives it, as `add --into` does (w1/591, w1/594).
    """
    if into is None or same_file(target, into.file):
        return
    typed = typed_backslash(str(into.typed))
    if typed is not None:
        reading, portable = typed
        if same_file(target, ledger_write.destination(into.root, Path(portable))):
            raise protocol.UsageError(
                f"--into {into.file} is not {target}, the transaction's file: {reading}. "
                f"Pass --into {shlex.quote(portable)}, which names it. Nothing was written."
            )
    raise protocol.UsageError(
        f"Transaction in {target} does not match --into {into.file}. "
        "Select the entry's existing file; updates never move entries. Nothing was written."
    )


def answer(
    file: Path,
    directive_type: str,
    request: dict[str, Any],
    *,
    into: Path | None = None,
    apply: bool = False,
    allow_errors: bool = False,
) -> dict[str, Any]:
    """Preview or apply one entry's update, and report what changed."""
    selected = None if into is None else _Into(file, into, ledger_write.destination(file, into))
    if directive_type == "transactions":
        return _transactions(file, request, into=selected, apply=apply, allow_errors=allow_errors)
    if directive_type != "transaction":
        raise protocol.UsageError(f"Unknown directive type {directive_type!r}. Use one of: {', '.join(TYPES)}.")
    from bea_engine import managed_load

    changes = _validate_request(request)
    if not apply:
        entries, errors, options = managed_load.load_file(file)
        _gate_load_errors(errors, file, allow_errors=allow_errors)
        index = EntryIndex(entries, reader.held_back(options))
        entry = index.locate_changes(changes, file)
        target = _entry_file((entry.meta or {})["filename"])
        _require_into(target, selected)
        snapshot = ledger_write.LedgerSnapshot.capture(file)
        original = snapshot.require_target(target)
        entry, edits, new_text, diff = plan_rewrite(index, options, entry, changes, original, target)
        if not diff:
            notes = _leg_notes(entry, options, changes)
            return {**_planned_answer(changes, target, entry, diff, written=0, warnings=notes), "noop": True}
        # The preview judges the edit as the apply will, as the batch preview
        # does: a diff the apply refuses is a refusal now, not "repeat with
        # --apply" (w1/259). The refusal still carries the diff it judged.
        reread = _Reread(options)
        loaded = rewrites.Before(entries, errors, options)
        gains = proposal.Gains(written=False)
        try:
            warnings = _validate_text(
                target,
                snapshot,
                new_text,
                allow_errors=allow_errors,
                dropped={target: _dropped(edits)},
                inspect=reread.watch([(target, entry, edits)]),
                before=loaded,
                gains=gains,
            )
            _refuse_stranding((target, entry, edits), new_text, snapshot, loaded)
        except protocol.LedgerError as exc:
            if exc.result is None:
                exc.result = _planned_answer(changes, target, entry, diff, written=0, warnings=[])
            raise
        return _planned_answer(
            changes,
            target,
            entry,
            diff,
            written=0,
            warnings=[
                *warnings,
                *_notes([(entry, changes)], options, snapshot),
                *_leg_notes(entry, options, changes),
                *reread.notes([(target, entry, edits)]),
                *gains.said,
            ],
        )
    with ledger_write.locked_graph(file, file, deciding=True) as snapshot:
        # Read under the locks: a queued bea writer's commit lands in this
        # read rather than tripping the verify below (w5/183). The entry's own
        # file is in the graph the load read, so it is locked too.
        entries, errors, options = managed_load.load_file(file, snapshot=snapshot)
        _gate_load_errors(errors, file, allow_errors=allow_errors)
        index = EntryIndex(entries, reader.held_back(options))
        entry = index.locate_changes(changes, file)
        target = _entry_file((entry.meta or {})["filename"])
        _require_into(target, selected)
        original = snapshot.require_target(target)
        entry, edits, new_text, diff = plan_rewrite(index, options, entry, changes, original, target)
        if not diff:
            notes = _leg_notes(entry, options, changes)
            return {**_planned_answer(changes, target, entry, diff, written=0, warnings=notes), "noop": True}
        for directory in dict.fromkeys([target.parent, *(path.parent for path in snapshot.contents)]):
            ledger_write.sweep_abandoned_candidates(directory)
        snapshot.verify()
        try:
            original_stat = target.stat()
        except OSError:
            raise protocol.ConflictError(
                f"The ledger changed during the operation: {target}. Nothing was written; retry."
            ) from None
        ledger_write.require_writable(target)
        reread = _Reread(options)
        loaded = rewrites.Before(entries, errors, options)
        gains = proposal.Gains(written=True)
        with ledger_write.candidate_file(target, new_text) as candidate:
            warnings = checks.validate_candidate(
                candidate,
                target,
                allow_errors=allow_errors,
                dropped={target: _dropped(edits)},
                snapshot=snapshot,
                inspect=reread.watch([(target, entry, edits)]),
                before=loaded,
                gains=gains,
            )
            snapshot.verify()
            _refuse_stranding((target, entry, edits), new_text, snapshot, loaded)
            ledger_write.replace_checked(target, candidate, original, original_stat)
        name = Path(entry.meta["filename"])
        warnings = [
            *warnings,
            *_notes([(entry, changes)], options, snapshot),
            *(
                renumbered(note, name, partial(line_after, _dropped(edits)))
                for note in _leg_notes(entry, options, changes)
            ),
            *reread.notes([(target, entry, edits)]),
            *gains.said,
        ]
        return _planned_answer(changes, target, entry, diff, written=1, warnings=warnings)
