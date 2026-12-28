"""Read and parse beancount directives from .bean files."""

from __future__ import annotations

import datetime
import os
import re
import unicodedata
from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from decimal import Decimal
from functools import cache
from pathlib import Path
from typing import Any

from beancount.core.data import (
    Balance,
    Close,
    Commodity,
    Custom,
    Document,
    Event,
    Note,
    Open,
    Pad,
    Price,
    Transaction,
)

from bea_engine.ledger.models import (
    Amount,
    BalanceDirective,
    CloseDirective,
    CommodityDirective,
    Cost,
    CustomDirective,
    CustomDirectiveValue,
    CustomDirectiveValueAccount,
    CustomDirectiveValueAmount,
    CustomDirectiveValueBoolean,
    CustomDirectiveValueDate,
    CustomDirectiveValueNumber,
    CustomDirectiveValueText,
    DocumentDirective,
    EventDirective,
    NoteDirective,
    OpenDirective,
    PadDirective,
    Posting,
    PostingPrice,
    PriceDirective,
    SourceLocation,
    TransactionHeader,
    Units,
)
from bea_engine.ledger.text import fold_account, is_encrypted_member


def load_file(file_path: Path) -> tuple[list[Any], list[Any]]:
    """Load a ledger and hand back its errors instead of dropping them.

    The caller decides what an unloadable ledger means; a reader that silently
    discarded errors would let a partial journal look like the whole ledger.
    """
    from bea_engine import managed_load

    entries, errors, _options = managed_load.load_file(str(file_path))
    return list(entries), list(errors)


def held_back(options: Mapping[str, Any] | None) -> list[tuple[str, Any]]:
    """The written directives the load's plugins left out, each with the plugin that dropped it (w1/479)."""
    from bea_engine.managed_load import HELD_BACK_KEY

    return [(str(plugin), entry) for plugin, entry in (options or {}).get(HELD_BACK_KEY) or ()]


def rewritten(options: Mapping[str, Any] | None) -> dict[Any, Any]:
    """The written form of each directive the load's plugins edited in place, by file, line, date and kind (w1/509)."""
    from bea_engine.managed_load import REWRITTEN_KEY, written_at

    return {key: entry for entry in (options or {}).get(REWRITTEN_KEY) or () if (key := written_at(entry)) is not None}


def written_forms(options: Mapping[str, Any] | None) -> dict[Any, Any]:
    """The written form of each directive the load's plugins edited or left out, keyed as `rewritten` is (w1/726)."""
    from bea_engine.managed_load import written_at

    return rewritten(options) | {written_at(entry): entry for _plugin, entry in held_back(options)}


def held_back_reason(plugin: str, entry: Any) -> str:
    """Why no read shows a written directive, as a clause: the plugin, and a date after today when it has one."""
    when = getattr(entry, "date", None)
    later = ""
    if isinstance(when, datetime.date) and when > datetime.date.today():
        later = f" (it is dated {when.isoformat()}, after today)"
    return f"{plugin} keeps no copy of it in the loaded ledger{later}"


#: A directive line starts with its date, then the word naming the directive.
#: Beancount's lexer takes `-` or `/` as the separator — in any mix — and does
#: not require the month or day to be padded, so `2026/1/2` declares a
#: directive exactly as `2026-01-02` does. Matching only the ISO spelling made
#: every entry in a slash-dated ledger look synthesized: real transactions
#: were reported `generated` and disappeared from `--on-disk` entirely.
#:
#: The separator and digit counts are deliberately loose rather than a guess
#: at the lexer's exact grammar (it is compiled, so there is no pattern to
#: reuse). Being permissive is the safe direction here: what actually
#: distinguishes a synthesized entry is the directive word after the date, and
#: that check is unchanged.
#:
#: The lexer needs no whitespace between tokens either: `2024-01-07*"P"`,
#: `2024-01-06 txn"T"` and `2024-01-01open` all declare directives, so the
#: whitespace after the date is optional and the directive word is matched at
#: the start of what follows rather than as a whole whitespace-delimited token.
#:
#: The date is captured too: a plugin that clones a written entry to other
#: dates (the bundled forecast and amortize plugins, via `_replace`) keeps the
#: template's location, so only the copy whose date the line declares is the
#: one on disk (w1/113).
_DATE_TOKEN = re.compile(r"^\s*(\d{4})[-/](\d+)[-/](\d+)\s*(\S+)")

# A transaction line carries a flag where the other directives carry their
# own word: `txn`, `*`, the lexer's FLAG characters — all of which may run
# straight into the payee string — or one capital letter, which the lexer
# reads as a flag only when it stands alone (`P"x"` is a lexing error).
_TXN_TOKEN = re.compile(r"txn|[*!&#?%]|[A-Z]\Z")
#: How many physical lines a quoted string in a posting may run over before the reader stops looking.
_MAX_STRING_LINES = 50


@cache
def _source_lines(filename: str) -> tuple[str, ...] | None:
    """The ledger file's lines, or None when they cannot be read.

    The engine answers one invocation per process, so a cached read cannot
    outlive the file it came from. The cache is unbounded for the same reason:
    entries arrive in date order, so a ledger split into more include files
    than a bounded cache holds would evict and re-read a file per entry (w5/206).
    """
    if is_encrypted_member(filename):
        decrypted = decrypted_text(filename)
        return None if decrypted is None else tuple(decrypted.split("\n"))
    try:
        # Decoded from bytes: `read_text` translates newlines, turning a lone
        # `\r` (pasted text, `\r\r\n` endings) into a line the lexer never counted.
        text = (
            Path(filename).read_bytes().decode("utf-8", errors="replace").removeprefix("\ufeff")
        )  # a BOM glued to the first line
        # The lexer numbers lines by `\n` alone; `splitlines` would also break
        # on U+2028, U+0085, form feed and friends inside strings or comments.
        return tuple(text.split("\n"))
    except OSError:
        return None


def decrypted_text(filename: str) -> str | None:
    """An encrypted member's plaintext, decrypted as the loader decrypts it; None when gpg cannot.

    A leading byte-order mark is dropped, as it is from a plaintext member.

    The loader parses the decrypted text and names each entry after the
    encrypted file, whose bytes are ciphertext no line test matches: every
    entry there counted as plugin-made, so import booked a row whose
    import-id the file holds a second time and `add balance` wrote a second
    assertion (w1/503). The text stays in memory, as the loader's own copy
    does. bea never writes an encrypted member, so no write in this process
    makes it stale, and `forget_source_lines` keeps it.
    """
    return _decrypted(filename)[0]


def decryption_failure(filename: str) -> str | None:
    """Why gpg cannot decrypt an encrypted member, in its own last words; None when it can (w1/504)."""
    return _decrypted(filename)[1]


#: The files gpg has decrypted in this process, whose text needs no second run.
_OPENED: set[str] = set()


def is_decrypted(filename: str) -> bool:
    """Whether this process already holds the file's plaintext, so that reading it starts no gpg (w1/702)."""
    return filename in _OPENED


@cache
def _decrypted(filename: str) -> tuple[str | None, str | None]:
    """`(plaintext, None)`, or `(None, why gpg failed)`; `(None, None)` for plaintext that is not UTF-8.

    The loader raises `Could not decrypt file (2): <gpg's stderr>`, which
    names no file, or lets the missing `gpg` program's FileNotFoundError
    escape. gpg's last line is its verdict: `gpg: decryption failed: No
    secret key`.
    """
    from beancount.utils import encryption

    # Upstream's own decryption, never a staged load's stand-in (`staged_plaintext`).
    read_encrypted_file = getattr(encryption.read_encrypted_file, "__wrapped__", encryption.read_encrypted_file)
    try:
        text = read_encrypted_file(filename).removeprefix("\ufeff")
        _OPENED.add(filename)
        return text, None
    except OSError as exc:
        if exc.filename == "gpg":  # `Popen` could not start the program itself
            if isinstance(exc, FileNotFoundError):
                return None, "gpg is not installed or not on PATH"
            return None, f"gpg could not be run ({exc.strerror or type(exc).__name__})"
        failed = re.fullmatch(r"Could not decrypt file \((-?\d+)\): (.*)", str(exc), re.DOTALL)
        if failed is None:
            return None, str(exc) or type(exc).__name__
        said = [line.strip() for line in failed[2].splitlines() if line.strip()]
        return None, said[-1].rstrip(".") if said else f"gpg exited with status {failed[1]}"
    except ValueError:  # decrypted, but not UTF-8: the loader's own decoding fails, not gpg
        return None, None


#: Each encrypted member a staged load reads as rewritten text, by the name the loader gives it.
_STAGED_PLAINTEXT: dict[str, str] = {}


def loaded_text(filename: str | os.PathLike[str]) -> str | None:
    """The text the loader parses for an encrypted member: a staged load's stand-in, else its plaintext."""
    name = os.path.normpath(os.fspath(filename))
    staged = _STAGED_PLAINTEXT.get(name)
    return staged if staged is not None else decrypted_text(name)


@contextmanager
def staged_plaintext(texts: Mapping[Path, str]) -> Iterator[None]:
    """Have the loader parse each encrypted member named here as the given text, held in memory (w1/512).

    A staged load points every include at a staged copy, so that a write is
    validated beside its candidate and a managed include at its feed. An
    encrypted member's includes could not be pointed anywhere: a copy of it
    would hold its plaintext on disk (w1/505, w1/506), so a file it includes
    was never staged and no write could reach one. Inside, the loader's own
    decryption of such a member answers the member's text with its include
    lines rewritten instead; its entries keep the member's name, and nothing
    of it is written anywhere.
    """
    from beancount.utils import encryption

    original = encryption.read_encrypted_file

    def read_encrypted_file(filename: str | Path) -> str:
        staged = _STAGED_PLAINTEXT.get(os.path.normpath(filename))
        return staged if staged is not None else original(filename)

    read_encrypted_file.__wrapped__ = getattr(original, "__wrapped__", original)  # type: ignore[attr-defined]
    before = dict(_STAGED_PLAINTEXT)
    _STAGED_PLAINTEXT.update({os.path.normpath(path): text for path, text in texts.items()})
    encryption.read_encrypted_file = read_encrypted_file
    try:
        yield
    finally:
        encryption.read_encrypted_file = original
        _STAGED_PLAINTEXT.clear()
        _STAGED_PLAINTEXT.update(before)


def member_text(path: str | os.PathLike[str], content: bytes) -> str | None:
    """A ledger member's source text as the loader parses it, or None when it cannot be read.

    An encrypted member is decrypted, as the loader decrypts it; any other
    is `content` decoded as UTF-8, a leading byte-order mark dropped. The
    text scans that decide whether the ledger already holds a directive
    read every member this way, so a row the encrypted file declares is no
    longer missing from them (w1/503).
    """
    if is_encrypted_member(path):
        return decrypted_text(os.fspath(path))
    try:
        return content.decode("utf-8-sig")
    except UnicodeDecodeError:
        return None


@cache
def _in_managed_cache(filename: str) -> bool:
    """Whether a source path is a managed price feed's cached revision."""
    from bea_engine.managed_price_cache import cache_root

    try:
        return Path(filename).resolve().is_relative_to(cache_root().resolve())
    except OSError:
        return False


def forget_source_lines() -> None:
    """Drop cached file reads, for a caller judging a load made after a write in this process.

    An in-process caller that imports twice (the engine's own tests, an
    embedding tool) otherwise judged the entries its first write appended as
    generated, since the cached lines ended before them.
    """
    _source_lines.cache_clear()
    _spelled_entries.cache_clear()


def shared_locations(entries: Sequence[Any]) -> frozenset[tuple[str, int]]:
    """The locations two or more directives of one type claim on one date (`_sharing`).

    A plugin may stamp a new entry with its source's `filename` and `lineno`
    on the source's own date; that entry passed every on-disk test, so
    `--on-disk` kept a row `grep` cannot find (w5/401). Copies on other dates
    (forecast, amortize) are already told apart by their date, and the copy
    such a plugin keeps may carry a rewritten narration, so only a same-date
    claim is settled by the line's text.
    """
    return frozenset(key[:2] for key in _sharing(entries))


def _sharing(entries: Sequence[Any]) -> dict[Any, list[int]]:
    """The positions of the entries that claim one file, line, date and kind together, by those four."""
    first: dict[Any, int] = {}
    sharing: dict[Any, list[int]] = {}
    for index, entry in enumerate(entries):
        meta = entry.meta or {}
        lineno = meta.get("lineno")
        if not isinstance(lineno, int):
            continue
        # Every directive type: a plugin's inverse `price` stamped with the
        # price line's location passed as on disk too (w5/507).
        key = (str(meta.get("filename")), lineno, entry.date, type(entry).__name__)
        if (before := first.setdefault(key, index)) != index:
            sharing.setdefault(key, [before]).append(index)
    return sharing


def told_apart(entries: Sequence[Any], options: Mapping[str, Any] | None) -> tuple[list[Any], frozenset[int]]:
    """The loaded entries, and the `id` of each that only shares its line with the one standing for it (w1/721).

    A plugin may leave several entries at one directive's line and date: the
    entry it edited and a copy, its two halves, the entry twice. A listing
    counts one of them as the file's own: the one holding what the line writes,
    as the load recorded it (`rewritten`), else the first whose text the line
    spells, else the first. An entry a plugin returned twice is answered as two
    objects, so that the second can be told from the first.
    """
    from bea_engine.managed_load import _unchanged

    found = list(entries)
    written = rewritten(options)
    copies: set[int] = set()
    for key, positions in _sharing(found).items():
        stated = written.get(key)
        if stated is None and entry_generated(found[positions[0]], key[3].lower()):
            continue  # Two implied prices at a transaction's line: neither is the line's.
        if len({id(found[at]) for at in positions}) < len(positions):
            for at in positions[1:]:
                found[at] = found[at]._replace()
        sharing = [found[at] for at in positions]
        own = next((entry for entry in sharing if stated is not None and _unchanged(entry, stated)), None)
        if own is None:
            own = next((entry for entry in sharing if _declares(entry, strict=True) is not False), sharing[0])
        copies.update(id(entry) for entry in sharing if entry is not own)
    return found, frozenset(copies)


@cache
def _spelled_entries(filename: str) -> dict[int, Any]:
    """The directives a file spells, indexed by line and parsed without plugins.

    Read with the parser, not a pattern over one line: a quoted word in a
    trailing `;` comment was taken for the narration, and a narration
    spanning lines never matched, so the real transaction at a shared
    location counted as generated (w5/507). Import checks every transaction's
    header, so parse each file once rather than a window for every row.
    """
    from beancount.parser import parser

    lines = _source_lines(filename)
    if lines is None:
        return {}
    # Match the loader's NFC reading and source filename: a relative document
    # path resolves beside its declaring file, whatever the process's cwd.
    entries, _, _ = parser.parse_string(unicodedata.normalize("NFC", "\n".join(lines) + "\n"), report_filename=filename)
    return {entry.meta["lineno"]: entry for entry in entries}


def declared_entry(entry: Any) -> Any:
    """The directive the file spells at an entry's location, parsed without plugins; None if none can be read."""
    meta = entry.meta or {}
    lineno = meta.get("lineno")
    if not isinstance(lineno, int):
        return None
    return _spelled_entries(str(meta.get("filename"))).get(lineno)


def _declares(entry: Any, *, strict: bool = False) -> bool | None:
    """Whether this entry is spelled at its location; None if no declaration can be read.

    `strict` is for a location two entries claim: a plugin's copy of a
    transaction keeps the source's header, so the flag, the tags, the links and the
    amounts the line states must agree too, or both copies passed as written (w5/937).
    """
    spelled = declared_entry(entry)
    if spelled is None:
        return None
    if type(spelled) is not type(entry):
        return False
    if isinstance(entry, Transaction):

        def header(item: Any) -> tuple[str | None, str]:
            return (
                unicodedata.normalize("NFC", item.payee) if item.payee else None,
                unicodedata.normalize("NFC", item.narration or ""),
            )

        if header(entry) != header(spelled):
            return False
        return not strict or (
            entry.flag == spelled.flag
            and (entry.tags or frozenset()) == (spelled.tags or frozenset())
            and (entry.links or frozenset()) == (spelled.links or frozenset())
            and _amounts_declared(entry, spelled)
        )
    return all(
        _field_declared(name, getattr(entry, name), getattr(spelled, name))
        for name in entry._fields
        if name not in {"postings", "diff_amount"}
    )


def _field_declared(name: str, held: Any, stated: Any) -> bool:
    """Whether a directive field holds what its line states (w5/1015).

    A booking method or tolerance the line omits agrees with any value; one it
    states, zero included, must be held. Allowed currencies are a set, and no
    list and an empty one both leave the account unrestricted. Of the
    metadata, the keys the line writes must hold their values, beside the
    loader's location bookkeeping and any key a plugin adds of its own. A
    value keeps its type: `FALSE` equals `0` to Python, so a copy turning
    one into the other passed as the line's own (w5/1015).
    """
    if name in {"booking", "tolerance"}:
        return stated is None or held == stated
    if name == "currencies":
        return set(held or ()) == set(stated or ())
    if name == "meta":
        held = held or {}
        return all(
            key in held and held[key] == value and isinstance(held[key], bool) == isinstance(value, bool)
            for key, value in (stated or {}).items()
            if key not in {"filename", "lineno"} and not key.startswith("__")
        )
    return bool(held == stated)


def _amounts_declared(entry: Any, spelled: Any) -> bool:
    """Whether the amounts the source line states are the entry's own.

    Booking and interpolation fill in what the line leaves out and may split a
    reduction, so only a statement the line makes can disagree: postings are
    compared one for one when the counts match, and a number the line omits
    agrees with anything. When the counts differ (booking split a reduction by
    lot, or a plugin re-divided a posting) the totals each account states in
    each currency are compared instead; an account with a posting that omits
    its amount has nothing to compare (w5/991).
    """
    if len(entry.postings) != len(spelled.postings):
        return _totals_declared(entry, spelled)
    if all(_posting_declared(booked, stated) for booked, stated in zip(entry.postings, spelled.postings, strict=True)):
        return True
    # Booking groups postings by currency, so the same facts can come back in
    # another order; match them one for one regardless of position (w5/1013).
    # The pairing is searched: an omitted amount agrees with any booked leg of
    # its account, and handing it the first one took the leg the line states
    # outright, leaving the inferred one unmatched.
    stated = list(spelled.postings)
    owner: dict[int, int] = {}

    def claim(position: int, tried: set[int]) -> bool:
        for index, line in enumerate(stated):
            if index in tried or not _posting_declared(entry.postings[position], line):
                continue
            tried.add(index)
            if index not in owner or claim(owner[index], tried):
                owner[index] = position
                return True
        return False

    return all(claim(position, set()) for position in range(len(entry.postings)))


def _posting_declared(booked: Any, stated: Any) -> bool:
    """Whether one booked posting is what one source line states: account, units, cost, price and flag."""
    from beancount.core.number import MISSING

    if booked.account != stated.account:
        return False
    units = stated.units
    if units is not None and units is not MISSING:
        if units.number is not MISSING and units.number != booked.units.number:
            return False
        if units.currency is not MISSING and units.currency and units.currency != booked.units.currency:
            return False
    return _annotations_declared(booked, stated)


def _annotations_declared(booked: Any, stated: Any) -> bool:
    """Whether the cost, price and flag the line states are the booked posting's own (w5/1011).

    Only what is written is compared: an open selector (`{}`, `{USD}`), an
    omitted price and an unflagged posting agree with anything, and each
    component of a cost or price the line does state must agree exactly.
    A total or compound cost is normalized per unit as booking does: over the
    line's own quantity, which booking divides before splitting a reduction
    across lots, adding before dividing; a component booking infers leaves
    the number to it.
    """
    from beancount.parser.booking_full import compute_cost_number

    if stated.flag is not None and stated.flag != booked.flag:
        return False
    spec, cost = stated.cost, booked.cost
    if spec is not None:
        if cost is None:
            return False
        # The line's own quantity, else the one booking inferred for it.
        units = stated.units if _has_number(stated.units) else booked.units
        expected = compute_cost_number(spec, units) if _has_number(units) and units.number else None  # type: ignore[no-untyped-call]
        if expected is not None and expected != cost.number:
            return False
        if isinstance(spec.currency, str) and spec.currency and spec.currency != cost.currency:
            return False
        if spec.date is not None and spec.date != cost.date:
            return False
        # An explicit empty label is a label of its own, not an absent one.
        if spec.label is not None and (
            cost.label is None or unicodedata.normalize("NFC", spec.label) != unicodedata.normalize("NFC", cost.label)
        ):
            return False
    price = stated.price
    if price is not None:
        number = price.number if isinstance(price.number, Decimal) else None
        currency = price.currency if isinstance(price.currency, str) and price.currency else None
        if number is not None or currency is not None:
            booked_price = booked.price
            if booked_price is None:
                return False
            if currency is not None and booked_price.currency != currency:
                return False
            if number is not None and booked_price.number != number:
                return False
    return True


def _has_number(units: Any) -> bool:
    return units is not None and isinstance(getattr(units, "number", None), Decimal)


def _annotation_compatible(booked: Any, stated: Any) -> bool:
    return booked.account == stated.account and _annotations_declared(booked, stated)


def _totals_declared(entry: Any, spelled: Any) -> bool:
    """Whether every account's stated total per currency is what the entry holds, and it holds nothing else."""
    from beancount.core.number import MISSING

    stated: dict[tuple[str, str], Any] = {}
    open_accounts: set[str] = set()
    open_pairs: set[tuple[str, str]] = set()
    for posting in spelled.postings:
        units = posting.units
        if units is None or units is MISSING or not units.currency or units.currency is MISSING:
            open_accounts.add(posting.account)
            continue
        key = (posting.account, units.currency)
        if units.number is MISSING:
            open_pairs.add(key)
            continue
        stated[key] = stated.get(key, 0) + units.number
    held: dict[tuple[str, str], Any] = {}
    for posting in entry.postings:
        if posting.units is not None and posting.units.number is not None:
            key = (posting.account, posting.units.currency)
            held[key] = held.get(key, 0) + posting.units.number

    def open_(key: tuple[str, str]) -> bool:
        return key[0] in open_accounts or key in open_pairs

    # A key the line never states, in an account whose amounts it does state, is
    # a posting somebody added: the line cannot have declared it (w5/1004). An
    # omitted number leaves only its own currency open, so a stated amount in
    # the same account is still compared (w5/1004 inferred currency).
    extra = any(key not in stated and not open_(key) and total for key, total in held.items())
    return (
        not extra
        and all(held.get(key) == total for key, total in stated.items() if not open_(key))
        and _annotations_held(entry, spelled)
    )


def _annotations_held(entry: Any, spelled: Any) -> bool:
    """Every posting the entry holds agrees with one the line states in the same account and currency.

    Booking may split a reduction across lots and a plugin may re-divide a
    posting, so postings are matched by account and currency, not by position (w5/1011).
    """
    from beancount.core.number import MISSING

    for posting in entry.postings:
        if posting.units is None or posting.units.number is None:
            continue
        candidates = [
            other
            for other in spelled.postings
            if other.account == posting.account
            and other.units is not None
            and other.units is not MISSING
            and getattr(other.units, "currency", None) in (posting.units.currency, None, MISSING, "")
        ]
        if candidates and not any(_annotation_compatible(posting, other) for other in candidates):
            return False
    return True


#: What `parse_authored` measures: a string or a comment, which it skips whole,
#: or a run of more than 28 characters an amount expression can hold.
_WIDE_EXPRESSION = re.compile(r'"(?:[^"\\]|\\.)*"|;[^\n]*|(?:[0-9.,()+\-*/][ \t]*){29,}', re.DOTALL)


def parse_authored(text: str, filename: str) -> list[Any]:
    """The directives `text` spells, parsed without plugins, every number literal read digit for digit.

    Under Python's default 28 digits the grammar's negation rounded a wider
    literal (w5/881), and under unlimited precision a quotient that does not
    terminate, `(100.00 / 3) USD` or `3 HOOL @@ 100 USD`, cannot be computed:
    CPython's MemoryError killed the parser with SIGSEGV, or dropped the
    entry, on a ledger `bea check` accepts (w1/626). So the text is parsed
    as the loader parses it, at 28 digits, and again only when that rounded
    a number and the text spells an expression of more than 28 characters,
    at that expression's width: no literal, and no sum, difference, product
    or negation of one expression's literals, has more digits than the
    expression has characters. A quotient that does not terminate rounds,
    as the loader books it unless the text spells so wide an expression.
    """
    from decimal import Rounded, localcontext

    from beancount.parser import parser

    text = unicodedata.normalize("NFC", text)
    with localcontext() as context:
        context.prec = 28
        context.clear_flags()
        parsed, _, _ = parser.parse_string(text, report_filename=filename)
        if not context.flags[Rounded]:
            return list(parsed)
    widest = max(
        (
            len(run) - run.count(" ") - run.count("\t")
            for run in (match.group() for match in _WIDE_EXPRESSION.finditer(text))
            if run[0] not in '";'
        ),
        default=28,
    )
    if widest > 28:
        with localcontext() as context:
            context.prec = widest
            parsed, _, _ = parser.parse_string(text, report_filename=filename)
    return list(parsed)


def authored_entries(snapshot: Any, kind: type) -> list[Any]:
    """The directives of one type the ledger's files declare, parsed without plugins (w5/992).

    A plugin may filter directives out of the loaded view or rewrite one, so
    the duplicate and conflict decisions for a price or a balance assertion
    read what the files spell, every literal exact (`parse_authored`). Each
    keeps its filename and line. The managed quote cache is no part of the
    ledger's own files; an encrypted member is, and is read decrypted (w1/503).
    """
    from bea_engine.managed_price_cache import managed_source_for_path

    found: list[Any] = []
    for path, content in sorted(snapshot.contents.items()):
        if managed_source_for_path(Path(path)) is not None:
            continue
        text = member_text(path, content)
        if text is None:
            continue
        found.extend(entry for entry in parse_authored(text, str(path)) if isinstance(entry, kind))
    return found


def line_declares(line: str, entry_date: Any, directive_type: str) -> bool:
    """Whether `line` starts `directive_type` on `entry_date`, as the line of a written entry does."""
    match = _DATE_TOKEN.match(line)
    if match is None:
        return False
    year, month, day, token = match.groups()
    if isinstance(entry_date, datetime.date):
        try:
            if entry_date != datetime.date(int(year), int(month), int(day)):
                return False
        except ValueError:
            return False
    if directive_type == "transaction":
        return _TXN_TOKEN.match(token) is not None
    return token.startswith(directive_type)


def entry_generated(
    entry: Any,
    directive_type: str,
    shared: frozenset[tuple[str, int]] = frozenset(),
    *,
    copies: frozenset[int] = frozenset(),
    require_declaration: bool = False,
) -> bool:
    """Whether a plugin synthesized this entry rather than the ledger declaring it.

    A synthesized entry either points nowhere real (`<auto_accounts>`) or
    borrows a real line that declares something else (an implicit price
    stamped with its transaction's location), or copies a real entry to
    another date while keeping its location (a forecast or amortization
    plugin). So the entry is on disk only when its file exists and the line
    there starts this directive on this entry's date — exactly what `grep`
    would find.

    A managed price feed's entry is not on disk either: its line is real, but
    it sits in the price cache, not in any file of the ledger. An exported
    snapshot is an ordinary local file and its rows are written.

    Import requires the transaction's declaration even at a unique location:
    a forecast may replace its template with a same-date, rewritten copy.
    Listings retain their date/location policy unless a location is shared.

    Of the entries at a `shared` location, only those the line spells count as
    written, so a write finds neither the edited entry nor its copy. A listing
    passes `copies` instead (`told_apart`), which leaves one entry standing for
    each line whatever the plugins made of it (w1/721).
    """
    if id(entry) in copies:
        return True
    meta = getattr(entry, "meta", None) or {}
    filename = meta.get("filename")
    lineno = meta.get("lineno")
    if not filename or not isinstance(lineno, int) or isinstance(lineno, bool) or lineno < 1:
        return True
    if _in_managed_cache(str(filename)):
        return True
    lines = _source_lines(str(filename))
    if lines is None or lineno > len(lines):
        return True
    if not line_declares(lines[lineno - 1], getattr(entry, "date", None), directive_type):
        return True
    # Two entries at one location: only the one the line spells is written.
    contested = (str(filename), lineno) in shared
    if require_declaration:
        return _declares(entry, strict=contested) is not True
    return contested and _declares(entry, strict=True) is False


def _in_date_range(
    entry_date: datetime.date,
    from_date: datetime.date | None,
    to_date: datetime.date | None,
) -> bool:
    if from_date and entry_date < from_date:
        return False
    if to_date and entry_date > to_date:
        return False
    return True


def _to_amount(bc_amount: Any) -> Amount:
    return Amount(number=Decimal(str(bc_amount.number)), currency=bc_amount.currency)


def _inferred_units(entry: Any) -> list[bool]:
    """Per posting, whether a listing marks its units `inferred` (w5/1018, w1/327).

    An undated lot whose line leaves its quantity to booking is always
    marked: a stated number would date the lot on replay. Any other posting
    booking interpolated (`__automatic__`) is marked when its own line leaves
    the units number open and it is the transaction's only such posting. A
    replay then writes it number-less, so booking infers the same amount
    instead of the file gaining its quotient as a literal (`{{100.00 USD}}`
    over 3 units infers 28 digits). Bulk input lets one posting per row omit
    its number, and a line booking split across currencies books more than
    one posting, so those keep their stated numbers. `__automatic__` is also
    set when booking fills in a cost or price; that line states its units,
    so it is not marked.
    """
    lots = [
        p.cost is not None and p.cost.date is None and p.units is not None and _number_left_open(p)
        for p in entry.postings
    ]
    interpolated = [
        not lot and p.units is not None and bool((p.meta or {}).get("__automatic__")) and _number_left_open(p)
        for p, lot in zip(entry.postings, lots, strict=True)
    ]
    if sum(lots) + sum(interpolated) == 1:
        return [lot or other for lot, other in zip(lots, interpolated, strict=True)]
    return lots


def _number_left_open(posting: Any) -> bool:
    """Whether the ledger line a posting was read from leaves its units number to booking (w5/1018).

    The booked posting itself carries no trace of it: booking leaves a lot it
    interpolates the quantity of undated, and marks a filled-in cost or price
    `__automatic__` as it does an omitted number. `_inferred_units` says
    which postings are asked.
    """
    from beancount.core.amount import Amount as BcAmount
    from beancount.core.number import MISSING

    written = _written_posting(posting)
    if written is None:
        return False
    # The parser leaves an absent number MISSING, which the typed fields hide.
    # A bare `Assets:Cash` has no units at all, which the parser leaves MISSING
    # itself; `Assets:Cash  USD` leaves only the number MISSING (w1/327).
    units: Any = written.units
    return units is MISSING or (isinstance(units, BcAmount) and getattr(units, "number", None) is MISSING)


def _lot_dates_left_open(ledger: Sequence[Any], listed: Sequence[Any]) -> dict[int, list[bool]]:
    """Per listed transaction (by `id`), per posting: whether its lot date is one booking supplied (w1/406).

    Booking dates the lot a posting opens or extends with the transaction's
    date when the line names none, so a listing that reported it said the
    ledger wrote it: replayed under another date, a purchase extended last
    month's lot instead of opening its own, and every new share's holding
    period was wrong. Such a date is left open, as `add transaction --json`
    reports it, and an unedited replay books the same lot again.

    A posting that reduces a lot keeps its date, which selects the lot sold,
    and so does a line that wrote one. Whether a posting reduces is booking's
    own test, run on the booked entries in `ledger` order: the account held
    that lot with the opposite sign before it, counting the reductions earlier
    in the same transaction. A posting no ledger line spells (a plugin's)
    keeps its date.
    """
    candidates = {
        id(entry): open_dates
        for entry in listed
        if any(open_dates := [_dated_like_booking(entry, posting) for posting in entry.postings])
    }
    if not candidates:
        return {}
    held: dict[tuple[str, str, Any], Decimal] = {}
    found: dict[int, list[bool]] = {}
    for entry in ledger:
        if not isinstance(entry, Transaction):
            continue
        lots = [_lot(posting) for posting in entry.postings]
        reduced: dict[tuple[str, str, Any], Decimal] = {}
        adds = []
        for lot in lots:
            if lot is None:
                adds.append(False)
                continue
            key, number = lot
            before = held.get(key, Decimal(0)) + reduced.get(key, Decimal(0))
            reduces = before != 0 and (before > 0) != (number > 0)
            if reduces:
                reduced[key] = reduced.get(key, Decimal(0)) + number
            adds.append(not reduces)
        dated = candidates.get(id(entry))
        if dated is not None:
            found[id(entry)] = [
                booked and added and _lot_date_left_open(posting)
                for booked, added, posting in zip(dated, adds, entry.postings, strict=True)
            ]
            if len(found) == len(candidates):
                break
        for lot in lots:
            if lot is not None:
                held[lot[0]] = held.get(lot[0], Decimal(0)) + lot[1]
    return found


def _dated_like_booking(entry: Any, posting: Any) -> bool:
    """Whether a posting holds a lot dated with its own transaction's date, as booking dates an undated one."""
    return _lot(posting) is not None and posting.cost.date == entry.date


def _lot(posting: Any) -> tuple[tuple[str, str, Any], Decimal] | None:
    """The account, commodity and cost that name a posting's lot, and its units; None held without a cost."""
    units = posting.units
    if posting.cost is None or units is None or not isinstance(units.number, Decimal):
        return None
    return (posting.account, units.currency, posting.cost), units.number


def _lot_date_left_open(posting: Any) -> bool:
    """Whether the ledger line a posting was read from writes a cost with no date."""
    written = _written_posting(posting)
    return written is not None and written.cost is not None and written.cost.date is None


def _written_posting(posting: Any) -> Any:
    """The posting as its ledger line spells it, parsed before booking; None when no line spells it."""
    meta = posting.meta or {}
    filename = meta.get("filename")
    lineno = meta.get("lineno")
    if not filename or not isinstance(lineno, int) or isinstance(lineno, bool) or lineno < 1:
        return None
    lines = _source_lines(str(filename))
    if lines is None or lineno > len(lines):
        return None
    return _parsed_posting(_posting_text(lines, lineno - 1), unicodedata.normalize("NFC", posting.account))


def _posting_text(lines: Sequence[str], index: int) -> str:
    """The posting that starts at `lines[index]`, through the lines a quoted string runs over.

    A lot label holding a line break is written across physical lines (the
    printer keeps the break), so the first line alone ends inside an open
    quote and never parses as a posting (w5/1086).
    """
    text = lines[index]
    for following in range(index + 1, min(len(lines), index + 1 + _MAX_STRING_LINES)):
        if re.sub(r"\\.", "", text).count('"') % 2 == 0:
            break
        text = f"{text}\n{lines[following]}"
    return text


@cache
def _parsed_posting(line: str, account: str) -> Any:
    """The posting to `account` that `line` spells, parsed alone; None when it spells no such posting."""
    from beancount.parser import parser

    if not line[:1].isspace():
        return None  # A plugin's posting can point at its transaction's own line.
    entries, _, _ = parser.parse_string(f"2000-01-01 *\n{line}\n")
    if len(entries) != 1 or not isinstance(entries[0], Transaction) or len(entries[0].postings) != 1:
        return None
    (parsed,) = entries[0].postings
    return parsed if unicodedata.normalize("NFC", parsed.account) == account else None


def metadata_to_json(meta: dict[str, Any] | None) -> dict[str, Any]:
    from beancount.core.amount import Amount as BcAmount

    result = {}
    for key, value in (meta or {}).items():
        if key in {"filename", "lineno"} or key.startswith("__"):
            continue
        if isinstance(value, Decimal):
            value = {"kind": "number", "value": format(value, "f")}
        elif isinstance(value, datetime.date):
            value = {"kind": "date", "value": value.isoformat()}
        elif isinstance(value, BcAmount):
            value = {"kind": "amount", "number": format(value.number, "f"), "currency": value.currency}
        result[key] = value
    return result


def _to_transaction(
    entry: Any,
    copies: frozenset[int] = frozenset(),
    open_dates: Sequence[bool] = (),
    reported: Callable[[], Mapping[str, int]] | None = None,
    options: Mapping[str, Any] | None = None,
    pads: frozenset[tuple[Any, Any]] = frozenset(),
) -> TransactionHeader:
    """A loaded transaction as its listing row; `open_dates` marks the lot dates left to booking (w1/406).

    `reported` returns the digits per currency the ledger's reports print, which
    bound the zeros a settled leg keeps (`report.settled_number`). `options`
    are the ledger's, whose tolerances say whether that leg reloads balanced
    (`report.settled_unbalances`). `pads` are the ledger's `padding_locations`.
    """
    from bea_engine.report import settled_number, settled_unbalances

    # A loaded transaction may legitimately have no postings (Beancount accepts
    # one), so reads use the header model; only input requires a posting.
    postings = []
    open_dates = open_dates or [False] * len(entry.postings)
    for p, inferred, date_open in zip(entry.postings, _inferred_units(entry), open_dates, strict=True):
        cost = None
        if p.cost is not None:
            cost = Cost(
                number=Decimal(str(p.cost.number)),
                currency=p.cost.currency,
                date=p.cost.date,
                label=p.cost.label,
            )
            cost._date_left_open = date_open
        price = None
        if p.price is not None:
            number = p.price.number
            price = PostingPrice(
                number=Decimal(str(number)) if isinstance(number, Decimal) else None, currency=p.price.currency
            )
        units = None
        if p.units is not None:
            units = Units(number=Decimal(str(p.units.number)), currency=p.units.currency, inferred=inferred)
            # The table and `--details` read an interpolated leg at the
            # transaction's own precision; JSON keeps the booked figure (w1/453,
            # w1/564, w1/569). `--details` leaves it open where that precision
            # leaves a residue the pasted text does not tolerate (w1/615).
            units._settled = settled = settled_number(entry, p, pads, reported=reported)
            units._reloads_open = (
                settled is not None and options is not None and settled_unbalances(entry, p, settled, options)
            )
        postings.append(
            Posting(
                account=p.account,
                units=units,
                cost=cost,
                price=price,
                flag=p.flag,
                meta=metadata_to_json(p.meta),
            )
        )
    return TransactionHeader(
        date=entry.date,
        flag=entry.flag,
        payee=entry.payee,
        narration=entry.narration,
        postings=postings,
        tags=sorted(entry.tags),
        links=sorted(entry.links),
        meta=metadata_to_json(entry.meta),
        source=_source_of(entry),
        generated=entry_generated(entry, "transaction", copies=copies),
    )


def _nfc(text: str) -> str:
    """One spelling for canonically equivalent text, so filters cannot miss it.

    Ledger bytes already arrive NFC-normalized, but a filter typed in another
    normalization — or a plugin-synthesized row — would otherwise compare
    unequal to the identical string.
    """

    return unicodedata.normalize("NFC", text)


def list_transactions(
    entries: list[Any],
    from_date: datetime.date | None = None,
    to_date: datetime.date | None = None,
    account: str | None = None,
    limit: int = 50,
    flag: str | None = None,
    search: list[str] | None = None,
    tags: list[str] | None = None,
    links: list[str] | None = None,
    copies: frozenset[int] = frozenset(),
    ledger: Sequence[Any] | None = None,
    reported: Callable[[], Mapping[str, int]] | None = None,
    options: Mapping[str, Any] | None = None,
) -> list[TransactionHeader]:
    """The transactions the filters select, up to `limit`, in the order `entries` walks them.

    `ledger` is every loaded entry in booking order, when `entries` is a
    filtered or reversed walk of them: which postings reduce a lot depends on
    what the ledger held before each one. `reported` is the ledger's report
    precision and `options` its options, read for a settled leg (`_to_transaction`).
    """
    from bea_engine.query import padding_locations

    # The same fold account filters use, so Turkish `İ`/`ı` match `i` (w1/132).
    terms = [_search_key(term or "") for term in search or []]
    wanted_tags = {_nfc(tag.lstrip("#")) for tag in tags or []}
    wanted_links = {_nfc(link.lstrip("^")) for link in links or []}
    results = []
    for entry in entries:
        if not isinstance(entry, Transaction):
            continue
        if flag is not None and entry.flag != flag:
            continue
        if not _in_date_range(entry.date, from_date, to_date):
            continue
        if account and not any(fold_account(account) in fold_account(p.account) for p in entry.postings):
            continue
        if terms and not all(
            term in _search_key(entry.payee or "") or term in _search_key(entry.narration or "") for term in terms
        ):
            continue
        if wanted_tags and not wanted_tags.issubset({_nfc(tag) for tag in entry.tags or ()}):
            continue
        if wanted_links and not wanted_links.issubset({_nfc(link) for link in entry.links or ()}):
            continue
        results.append(entry)
        if len(results) >= limit:
            break
    open_dates = _lot_dates_left_open(entries if ledger is None else ledger, results)
    pads = padding_locations(entries if ledger is None else ledger)
    return [_to_transaction(entry, copies, open_dates.get(id(entry), ()), reported, options, pads) for entry in results]


def _search_key(text: str) -> str:
    """Text as `--search` compares it: folded, with each line break one space.

    The table shows a narration's line breaks as spaces, and import's
    duplicate matching reads them so, but the search compared the raw text:
    `Rent for January`, as the table prints it, matched nothing (w5/631).
    Every run of blanks is one space, in the term as in the text: the table
    keeps the blanks around a break (`Rent   for February`), and that search
    found nothing while `rent for february` matched (w5/852).
    """
    return fold_account(_BLANKS.sub(" ", text))


_BLANKS = re.compile(r"[ \t\r\n]+")


def list_notes(
    entries: list[Any],
    from_date: datetime.date | None = None,
    to_date: datetime.date | None = None,
    account: str | None = None,
    limit: int = 50,
    copies: frozenset[int] = frozenset(),
) -> list[NoteDirective]:
    results = []
    for entry in entries:
        if not isinstance(entry, Note):
            continue
        if not _in_date_range(entry.date, from_date, to_date):
            continue
        if account and fold_account(account) not in fold_account(entry.account):
            continue
        results.append(
            NoteDirective(
                date=entry.date,
                account=entry.account,
                comment=entry.comment,
                tags=sorted(entry.tags) if entry.tags else [],
                links=sorted(entry.links) if entry.links else [],
                meta=metadata_to_json(entry.meta),
                generated=entry_generated(entry, "note", copies=copies),
            )
        )
        if len(results) >= limit:
            break
    return results


def list_prices(
    entries: list[Any],
    from_date: datetime.date | None = None,
    to_date: datetime.date | None = None,
    currency: str | None = None,
    limit: int = 50,
    copies: frozenset[int] = frozenset(),
) -> list[PriceDirective]:
    results = []
    for entry in entries:
        if not isinstance(entry, Price):
            continue
        if not _in_date_range(entry.date, from_date, to_date):
            continue
        if currency and _nfc(entry.currency).casefold() != _nfc(currency).casefold():
            continue
        results.append(
            PriceDirective(
                date=entry.date,
                currency=entry.currency,
                amount=_to_amount(entry.amount),
                meta=metadata_to_json(entry.meta),
                generated=entry_generated(entry, "price", copies=copies),
            )
        )
        if len(results) >= limit:
            break
    return results


def list_balances(
    entries: list[Any],
    from_date: datetime.date | None = None,
    to_date: datetime.date | None = None,
    account: str | None = None,
    limit: int = 50,
    copies: frozenset[int] = frozenset(),
) -> list[BalanceDirective]:
    results = []
    for entry in entries:
        if not isinstance(entry, Balance):
            continue
        if not _in_date_range(entry.date, from_date, to_date):
            continue
        if account and fold_account(account) not in fold_account(entry.account):
            continue
        results.append(
            BalanceDirective(
                date=entry.date,
                account=entry.account,
                amount=_to_amount(entry.amount),
                tolerance=entry.tolerance,
                meta=metadata_to_json(entry.meta),
                generated=entry_generated(entry, "balance", copies=copies),
            )
        )
        if len(results) >= limit:
            break
    return results


def list_opens(
    entries: list[Any],
    from_date: datetime.date | None = None,
    to_date: datetime.date | None = None,
    account: str | None = None,
    limit: int = 50,
    copies: frozenset[int] = frozenset(),
) -> list[OpenDirective]:
    results = []
    for entry in entries:
        if not isinstance(entry, Open):
            continue
        if not _in_date_range(entry.date, from_date, to_date):
            continue
        if account and fold_account(account) not in fold_account(entry.account):
            continue
        currencies = list(entry.currencies) if entry.currencies else []
        booking = None if entry.booking is None else getattr(entry.booking, "value", str(entry.booking))
        results.append(
            OpenDirective(
                date=entry.date,
                account=entry.account,
                currencies=currencies,
                booking=booking,
                meta=metadata_to_json(entry.meta),
                generated=entry_generated(entry, "open", copies=copies),
            )
        )
        if len(results) >= limit:
            break
    return results


def list_closes(
    entries: list[Any],
    from_date: datetime.date | None = None,
    to_date: datetime.date | None = None,
    account: str | None = None,
    limit: int = 50,
    copies: frozenset[int] = frozenset(),
) -> list[CloseDirective]:
    results = []
    for entry in entries:
        if not isinstance(entry, Close):
            continue
        if not _in_date_range(entry.date, from_date, to_date):
            continue
        if account and fold_account(account) not in fold_account(entry.account):
            continue
        results.append(
            CloseDirective(
                date=entry.date,
                account=entry.account,
                meta=metadata_to_json(entry.meta),
                generated=entry_generated(entry, "close", copies=copies),
            )
        )
        if len(results) >= limit:
            break
    return results


def list_commodities(
    entries: list[Any],
    from_date: datetime.date | None = None,
    to_date: datetime.date | None = None,
    currency: str | None = None,
    limit: int = 50,
    copies: frozenset[int] = frozenset(),
) -> list[CommodityDirective]:
    results = []
    for entry in entries:
        if not isinstance(entry, Commodity):
            continue
        if not _in_date_range(entry.date, from_date, to_date):
            continue
        if currency and _nfc(entry.currency).casefold() != _nfc(currency).casefold():
            continue
        results.append(
            CommodityDirective(
                date=entry.date,
                currency=entry.currency,
                meta=metadata_to_json(entry.meta),
                generated=entry_generated(entry, "commodity", copies=copies),
            )
        )
        if len(results) >= limit:
            break
    return results


def list_events(
    entries: list[Any],
    from_date: datetime.date | None = None,
    to_date: datetime.date | None = None,
    type_filter: str | None = None,
    limit: int = 50,
    copies: frozenset[int] = frozenset(),
) -> list[EventDirective]:
    # Folded as `--search` and `--account` fold, Turkish İ/ı included (w5/533).
    wanted = fold_account(type_filter or "")
    results = []
    for entry in entries:
        if not isinstance(entry, Event):
            continue
        if not _in_date_range(entry.date, from_date, to_date):
            continue
        if wanted and wanted != fold_account(entry.type or ""):
            continue
        results.append(
            EventDirective(
                date=entry.date,
                type=entry.type,
                description=entry.description,
                meta=metadata_to_json(entry.meta),
                generated=entry_generated(entry, "event", copies=copies),
            )
        )
        if len(results) >= limit:
            break
    return results


def list_documents(
    entries: list[Any],
    from_date: datetime.date | None = None,
    to_date: datetime.date | None = None,
    account: str | None = None,
    limit: int = 50,
    root: Path | None = None,
    copies: frozenset[int] = frozenset(),
) -> list[DocumentDirective]:
    results = []
    for entry in entries:
        if not isinstance(entry, Document):
            continue
        if not _in_date_range(entry.date, from_date, to_date):
            continue
        if account and fold_account(account) not in fold_account(entry.account):
            continue
        tags = sorted(entry.tags) if entry.tags else []
        links = sorted(entry.links) if entry.links else []
        results.append(
            DocumentDirective(
                date=entry.date,
                account=entry.account,
                filename=_document_filename_for_json(entry, root),
                tags=tags,
                links=links,
                meta=metadata_to_json(entry.meta),
                # Two includes' `receipt.pdf` listed alike, the path being
                # relative to a file the row never named (w5/833).
                source=_source_of(entry),
                generated=entry_generated(entry, "document", copies=copies),
            )
        )
        if len(results) >= limit:
            break
    return results


def _source_of(entry: Any) -> SourceLocation | None:
    """Where the directive is written, or `None` when it is written nowhere.

    Beancount stamps a statement it found in the `option "documents"` folder
    with the root file at line 0, a line no file has (w1/341), and a plugin
    commonly stamps a transaction it makes the same way (w1/342):
    `entry_generated` already reads below line 1 as no location.
    """
    meta = entry.meta or {}
    filename, lineno = meta.get("filename"), meta.get("lineno")
    if isinstance(filename, str) and isinstance(lineno, int) and not isinstance(lineno, bool) and lineno >= 1:
        return SourceLocation(filename=filename, lineno=lineno)
    return None


def _document_filename_for_json(entry: Any, root: Path | None = None) -> str:
    """Prefer the ledger-relative path token when Beancount resolved it absolutely.

    `add document` writes and returns the relative `--path`; the loader expands
    it. Relativize against the directive's source file so list matches add —
    for any attachment inside the root ledger's tree, not only one beneath the
    source file: `../receipts/r.txt` named from `year/entries.bean` is a valid
    path that `relative_to` cannot express, and it used to list absolutely,
    which `add document` then refuses as input. The path is computed from the
    names as written, so a symlinked attachment keeps its own name. Outside
    the tree the absolute path stays, as it does without a root to judge by.
    """
    filename = str(entry.filename)
    source = entry.meta.get("filename") if getattr(entry, "meta", None) else None
    if not source or not os.path.isabs(filename):
        return filename
    try:
        base = Path(str(source)).resolve().parent
        resolved = Path(filename).resolve()
        if root is None:
            return str(resolved.relative_to(base))
        if not resolved.is_relative_to(root.resolve()):
            return filename
        return os.path.relpath(filename, os.path.dirname(os.path.abspath(str(source))))
    except (OSError, ValueError):
        return filename


def list_customs(
    entries: list[Any],
    from_date: datetime.date | None = None,
    to_date: datetime.date | None = None,
    type_filter: str | None = None,
    limit: int = 50,
    copies: frozenset[int] = frozenset(),
) -> list[CustomDirective]:
    from beancount.core.amount import Amount as BcAmount

    # Folded as `--search` and `--account` fold, Turkish İ/ı included (w5/533).
    wanted = fold_account(type_filter or "")
    results = []
    for entry in entries:
        if not isinstance(entry, Custom):
            continue
        if not _in_date_range(entry.date, from_date, to_date):
            continue
        if wanted and wanted != fold_account(entry.type or ""):
            continue
        values: list[CustomDirectiveValue] = []
        for v in entry.values or []:
            if isinstance(v.value, str) and v.dtype is str:
                values.append(CustomDirectiveValueText(kind="text", value=v.value))
            elif isinstance(v.value, BcAmount):
                values.append(
                    CustomDirectiveValueAmount(
                        kind="amount",
                        number=Decimal(str(v.value.number)),
                        currency=v.value.currency,
                    )
                )
            elif v.dtype is Decimal or isinstance(v.value, Decimal):
                values.append(CustomDirectiveValueNumber(kind="number", value=Decimal(str(v.value))))
            elif v.dtype is bool:
                values.append(CustomDirectiveValueBoolean(kind="bool", value=v.value))
            elif v.dtype is datetime.date:
                values.append(CustomDirectiveValueDate(kind="date", value=v.value))
            else:
                values.append(CustomDirectiveValueAccount(kind="account", value=str(v.value)))
        results.append(
            CustomDirective(
                date=entry.date,
                type=entry.type,
                values=values,
                meta=metadata_to_json(entry.meta),
                generated=entry_generated(entry, "custom", copies=copies),
            )
        )
        if len(results) >= limit:
            break
    return results


def list_pads(
    entries: list[Any],
    from_date: datetime.date | None = None,
    to_date: datetime.date | None = None,
    account: str | None = None,
    limit: int = 50,
    copies: frozenset[int] = frozenset(),
) -> list[PadDirective]:
    results = []
    for entry in entries:
        if not isinstance(entry, Pad):
            continue
        if not _in_date_range(entry.date, from_date, to_date):
            continue
        if account:
            needle = fold_account(account)
            if needle not in fold_account(entry.account) and needle not in fold_account(entry.source_account):
                continue
        results.append(
            PadDirective(
                date=entry.date,
                account=entry.account,
                source_account=entry.source_account,
                meta=metadata_to_json(entry.meta),
                generated=entry_generated(entry, "pad", copies=copies),
            )
        )
        if len(results) >= limit:
            break
    return results
