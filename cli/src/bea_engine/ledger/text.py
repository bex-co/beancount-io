"""The text primitives every ledger read or write needs before it touches a file."""

from __future__ import annotations

import datetime
import difflib
import os
import re
import unicodedata
import warnings
from collections import Counter
from collections.abc import Collection, Iterator, Mapping
from contextvars import ContextVar
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from bea_engine import protocol

#: Control characters that must never reach a ledger file or a terminal:
#: the C0 range apart from CR and LF (which become spaces just below), DEL,
#: and the C1 range. ESC is the one that matters — a crafted bank description
#: carrying `\x1b[1A\x1b[2K` erases the row printed above it, so an import
#: preview can show something other than what `--apply` will write.
#:
#: The Unicode bidirectional overrides, embeddings and isolates (U+202A–202E,
#: U+2066–2069) belong here for the same reason: a right-to-left override
#: ahead of an amount reorders how the rest of the row reads without one ESC
#: byte. Right-to-left *letters* carry their direction themselves and are
#: ordinary text, and the line and paragraph separators (U+2028/2029) are
#: string content that a write keeps exactly (w1/136).
CONTROL_CHARACTERS = re.compile(r"[\x00-\x09\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]")


def visible_escape(match: re.Match[str]) -> str:
    """One control character as `\\xNN`, or `\\uNNNN` when it is past Latin-1."""
    code = ord(match.group())
    return f"\\x{code:02x}" if code < 0x100 else f"\\u{code:04x}"


def single_line(text: str) -> str:
    """Keep text readable as one ledger field, and inert as one terminal line.

    Runs of CR/LF become a space, so a pasted multi-line value cannot write a
    directive that breaks the file. Every other control character is escaped to
    a visible `\\xNN` rather than deleted: the text came from somewhere — a bank
    export, a paste — and silently dropping bytes would hide that it contained
    something odd, while leaving them in lets untrusted input drive the
    reviewer's terminal.

    Tabs are escaped along with the rest. This function's job is to make a
    value occupy exactly one line of layout, and a tab is layout control: it
    shifts a table cell to the next tab stop as surely as a cursor sequence
    would.

    The frontend has its own copy for table cells (`cli.utils.single_line`).
    Neither side can import the other, so the two must be kept in step; a test
    pins that they agree.
    """
    return CONTROL_CHARACTERS.sub(visible_escape, re.sub(r"[\r\n]+", " ", text))


IMPORT_ID_KEYS = ("import-id", "import-id-2")
"""The metadata keys an entry's import identity is kept under.

Every import stamps `import-id`. A transfer merged from two statement rows
(beancount-migrate's pairs) keeps the second row's id as `import-id-2`, the
other account's own id. Both match that account's re-import exactly, and
`bea update --id` finds the entry by either (w1/373).
"""


BANK_ID_KEYS = ("bank_id", "fitid", "transaction_id", "imported_id")
"""The metadata keys a row's own bank ID is kept under.

`bea import` writes a CSV `id` column as `bank_id` and an OFX FITID as
`fitid`, deduplicates on all four by default, and derives the row's
`import-id` from the first (`bank:<id>`, `ofx:<id>`). `bea update` finds a
row by them too, since the statement's ID is the one a person holds (w1/372).
"""


ISO_DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
"""The one date spelling write input accepts.

`date.fromisoformat` also reads ISO basic (`20260201`) and week dates
(`2026-W05-7`), and Pydantic reads numeric strings as Unix timestamps, so
a typo could silently become another day. The frontend's `parse_date`
holds flags to the same rule.
"""


def parse_iso_date(text: str) -> datetime.date:
    """A `YYYY-MM-DD` calendar date, or ValueError naming the expected form."""
    if ISO_DATE.fullmatch(text):
        try:
            return datetime.date.fromisoformat(text)
        except ValueError:
            pass
    raise ValueError(f"date {text!r} must be a calendar date in YYYY-MM-DD form, such as '2026-02-01'.")


#: Characters that must never reach a copy-pasteable command raw (w5/887).
#: Twin of `cli.utils._ANY_CONTROL`: the two execution environments cannot
#: import each other, so the constant is repeated, not shared.
_ANY_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]")


def _quoted(path: str) -> str:
    """One shell word for `path`; a control byte is rebuilt by `printf` from its octal escape.

    Twin of `cli.utils._quoted`, which this side may not import: the hint is
    replayed from a pipe, where Click strips ANSI sequences from what it
    prints, and on a terminal a raw control would repaint the screen (w5/887).
    `shlex.quote` alone keeps the byte, so the line named another path or
    acted on the terminal. The spelling is plain ASCII.
    """
    import shlex

    if not _ANY_CONTROL.search(path):
        return shlex.quote(path)
    spelled = "".join(
        "".join(f"\\{byte:03o}" for byte in char.encode())
        if _ANY_CONTROL.fullmatch(char)
        else {"\\": "\\\\", "%": "%%"}.get(char, char)
        for char in path
    )
    return f'"$(printf {shlex.quote(spelled)})"'


def bea_command(file: Path | str) -> str:
    """`bea`, with the `--file` it takes to reach `file` from the working directory.

    A remedy printed to be pasted must act on the ledger it is about: a bare
    `bea add open …` went through cwd discovery instead, and was refused, or
    opened the account in another `main.bean` while the import stayed blocked
    (w5/303). The bare form stays when discovery already finds this ledger.
    The frontend keeps its own copy (`cli.utils.bea_command`): neither side
    may import the other, and a pasted remedy must quote the ledger the same
    way on both.
    """
    import os

    target = Path(file)
    try:
        cwd = Path.cwd()
    except OSError:
        # A removed working directory: `Path.cwd()` raised, and the refusal
        # this remedy belongs to was lost behind a bare FileNotFoundError
        # (w5/837). The ledger's own path reaches it from anywhere.
        return f"bea --file {_quoted(str(target))}"
    if not os.environ.get("BEA_FILE"):
        for name in ("main.bean", "main.beancount"):
            if os.path.lexists(cwd / name):
                if (cwd / name).resolve() == target.resolve():
                    return "bea"
                break
    shown = os.path.relpath(target, cwd) if target.resolve().is_relative_to(cwd.resolve()) else str(target)
    return f"bea --file {_quoted(shown)}"


def outside_ledger_tree(path: Path, root: Path) -> bool:
    """Whether a document path resolves outside the root ledger's directory.

    The one containment rule for `add document` (before writing) and `check`
    (after loading): a path that leaves the tree — by `..` as much as by being
    absolute — stops resolving once the ledger directory is copied elsewhere.
    """
    try:
        path.resolve().relative_to(root.resolve())
    except ValueError:
        return True
    return False


def folder_document_refusal(holder: Path, filename: str) -> str | None:
    """Why a document path that names a folder cannot be written, or None for anything else.

    Beancount's own check is `os.path.exists`, so `receipts/`, or `.` for the
    ledger's own folder, loaded clean and listed like an attachment no viewer
    can open, while a missing file was refused (w1/350). `holder` is the folder
    of the file the directive lands in, which a relative path resolves against.
    """
    import os

    folder = os.path.abspath(os.path.join(holder, filename))
    if not os.path.isdir(folder):
        return None
    stem = filename.rstrip("/\\")
    example = "<name>.pdf" if stem in ("", ".") else f"{stem}/<name>.pdf"
    return (
        f"Document path {filename!r} names the folder {folder}, not a file; pass the file to attach, such as {example}."
    )


def refuse_control_characters(text: str, *, what: str) -> None:
    """Refuse raw directive text that carries a control character.

    The field-by-field writers escape their input through `single_line`, so no
    control byte can reach a ledger file through `bea add`. Raw text — what
    `bea ask` hands the append path — has no fields to escape: it *is* the file
    content, and escaping it would silently rewrite the very bytes the user was
    shown and asked to approve. So this path refuses instead, which keeps the
    invariant ("no C0/C1 in a ledger file") without ever writing something
    other than what was consented to.

    Tabs, LF and CR are the exceptions: they are the whitespace a ledger is
    allowed to be indented and broken with. Everything else `CONTROL_CHARACTERS`
    covers — ESC above all — is rejected, naming the offending byte and offset
    so the caller can see what was in its input.
    """
    offender = next((m for m in CONTROL_CHARACTERS.finditer(text) if m.group() != "\t"), None)
    if offender is None:
        return
    raise protocol.UsageError(
        f"Write rejected: {what} contains the control character "
        f"{visible_escape(offender)} at offset {offender.start()}; nothing was written. "
        "Ledger text may only use ordinary characters, tabs and newlines."
    )


#: Beancount's lexer rules for the fields a directive writes as one bare token
#: (`lexer.l`): a tag or link body after its sigil, and a commodity — a capital
#: letter or a slash, then capitals, digits and `'._-`, ending alphanumeric.
#: These fields are printed unquoted, so a value outside the grammar is not
#: one token: `a ^b` becomes a tag and a link, and a line break starts a
#: directive the caller never asked for.
_TAG_OR_LINK = re.compile(r"[A-Za-z0-9\-_/.]+")
_COMMODITY = re.compile(r"[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?|/[A-Z0-9'._-]*[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?")
#: A flag is one of these characters, a capital letter, or the `txn` keyword.
_FLAGS = frozenset("*!&#?%ABCDEFGHIJKLMNOPQRSTUVWXYZ")


def is_commodity(text: str) -> bool:
    """Whether the text is exactly one Beancount commodity token."""
    return bool(_COMMODITY.fullmatch(text))


def checked_operating_currencies(options: Mapping[str, Any]) -> list[str]:
    """The ledger's operating currencies, refusing one that is not a Beancount currency.

    Beancount accepts any string there, so `option "operating_currency" "usd"`
    passed `check` and then surfaced as `Missing prices for USD → usd`, a
    token error from `add`, or `column None` from `import` (w5/328). Callers
    ask only where they fall back to it, so an explicit currency still works.
    """
    currencies = [str(value) for value in options.get("operating_currency") or ()]
    for value in currencies:
        if is_commodity(value):
            continue
        where = _option_location(options, "operating_currency", value)
        suggestion = value.strip().upper()
        hint = f" Did you mean {suggestion!r}?" if is_commodity(suggestion) else ""
        raise protocol.UsageError(
            f'option "operating_currency" "{value}"{where} is not a Beancount currency: currencies are '
            f"uppercase, such as USD.{hint} Correct the option line."
        )
    return currencies


def _option_location(options: Mapping[str, Any], name: str, value: str) -> str:
    """` at FILE:LINE` for the option line setting `value`, or nothing when no file shows it."""
    from bea_engine.compat import UTF8_BOM

    line = re.compile(rf'^\s*option\s+"{re.escape(name)}"\s+"{re.escape(value)}"')
    for filename in options.get("include") or ():
        try:
            # The parser skips a leading mark, and `\s` does not match it: an
            # option on line 1 lost its location (w5/633).
            lines = lexer_lines(Path(filename).read_bytes().removeprefix(UTF8_BOM))
        except OSError:
            continue
        for number, text in enumerate(lines, start=1):
            if line.match(text.decode("utf-8", errors="replace")):
                return f" at {filename}:{number}"
    return ""


def require_tag(value: str) -> str:
    """One tag with or without `#`, stored bare, or a ValueError quoting the typed value."""
    return _require_tag_or_link(value, "#", "tag")


def require_link(value: str) -> str:
    """One link with or without `^`, stored bare, or a ValueError quoting the typed value."""
    return _require_tag_or_link(value, "^", "link")


def _require_tag_or_link(value: str, sigil: str, noun: str) -> str:
    body = value[1:] if value.startswith(sigil) else value
    if not _TAG_OR_LINK.fullmatch(body):
        raise ValueError(
            f"{value!r} is not one {noun}; use only ASCII letters, digits and - _ / . "
            f"after an optional leading {sigil} (no spaces, sigils or line breaks inside)."
        )
    return body


def require_commodity(value: str) -> str:
    """One commodity token, or a ValueError giving examples of the grammar."""
    if not is_commodity(value):
        raise ValueError(
            f"{value!r} is not one commodity; use capital letters and digits, optionally "
            "with ' . _ - inside, such as USD, VFINX, NT.TO or /6J."
        )
    return value


def require_flag(value: str) -> str:
    """One transaction or posting flag; the `txn` keyword is stored as `*`, as Beancount does."""
    if value == "txn":
        return "*"
    if value not in _FLAGS:
        raise ValueError(f"{value!r} is not a flag; use one of * ! & # ? % or a single capital letter.")
    return value


def fold_account(name: str) -> str:
    """The key two account names must share to match in a filter.

    Account names reach bea in whichever Unicode normalization their source
    produced — macOS filesystem paths hand out NFD, most editors write NFC —
    and the two are canonically equivalent: the same text in different code
    points, rendered identically. Compared raw, a filter silently misses the
    account the user is looking straight at.

    NFC rather than NFD because these keys are matched as substrings, and NFC
    keeps an accented letter a single code point, so a substring boundary falls
    where a reader sees one. Folding runs between the two normalizations
    because folding can itself denormalize.

    Turkish dotted `İ` and dotless `ı` fold to plain `i` first (w1/132):
    `casefold` turns `İ` into `i` plus a combining dot and leaves `ı` alone,
    so `istanbul` never matched `İSTANBUL` — while `re.IGNORECASE`, which
    import rules and report account filters use, treats them as equal.

    The frontend keeps its own copy (`cli.utils.fold_account`): neither side
    may import the other, and both have to compare the same names.
    """
    turkish = unicodedata.normalize("NFC", name).replace("İ", "i").replace("ı", "i")
    return unicodedata.normalize("NFC", turkish.casefold().replace("i\u0307", "i"))


_POSIX_CLASS = re.compile(r"\[:[a-z]+:\]")


def regex_reads_otherwise(pattern: str, flags: int = 0) -> str | None:
    """Why Python's regex reads `pattern` other than as written, or None.

    `re` has no POSIX bracket classes: `[[:alpha:]]` is a set of `[`, `:` and
    letters, and Python only warns "Possible nested set" (to stderr, with its
    own source path) before matching something else, silently (w5/429). The
    same holds for a `[` inside a set and for `--`, `&&`, `~~` or `||` there.
    An invalid pattern is its caller's to report, so it answers None. The
    frontend keeps its own copy (`cli.utils.regex_reads_otherwise`).
    """
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        # A pattern compiled before in this process comes from the cache,
        # which never warns again.
        re.purge()
        try:
            re.compile(pattern, flags)
        except (re.error, OverflowError, RecursionError, MemoryError):
            # An invalid pattern is its caller's to report; a repetition too
            # large or nesting too deep to compile is invalid the same way
            # (w5/806).
            return None
    changed = next(
        (str(item.message) for item in caught if issubclass(item.category, (FutureWarning, DeprecationWarning))),
        None,
    )
    if changed is None:
        return None
    posix = _POSIX_CLASS.search(pattern)
    if posix is not None:
        return (
            f"{posix.group()} is a POSIX class, which Python's regex does not have: it reads it as a set of "
            "characters. Write [^\\W\\d_] for letters, \\d for digits or \\s for whitespace instead"
        )
    return (
        f"Python's regex reads it differently from what it says ({changed}). Escape a literal [ inside "
        "a set as \\[, and a doubled -, &, ~ or | there with backslashes"
    )


#: Byte-order marks that prove a wider encoding, longest first: UTF-32LE's
#: mark begins with UTF-16LE's.
_WIDE_BOMS = (
    (b"\xff\xfe\x00\x00", "UTF-32"),
    (b"\x00\x00\xfe\xff", "UTF-32"),
    (b"\xff\xfe", "UTF-16"),
    (b"\xfe\xff", "UTF-16"),
)


def wide_encoding(data: bytes) -> str | None:
    """The UTF-16 or UTF-32 encoding the bytes prove, with its proof, or None.

    Notepad's "Unicode" and a Windows PowerShell 5.1 redirect write UTF-16
    with a byte-order mark. Without one, UTF-16 still writes a NUL beside
    every ASCII character, all on one byte parity, which no UTF-8 text does;
    a lone stray NUL does not alternate (w1/420). The frontend keeps the same
    helper in `cli.utils`.
    """
    for mark, name in _WIDE_BOMS:
        if data.startswith(mark):
            return f"{name} (byte-order mark {mark.hex(' ')})"
    if b"\x00" not in data:
        return None
    even, odd = data[0::2].count(0), data[1::2].count(0)
    if min(even, odd) == 0 and max(even, odd) >= 2 and 4 * max(even, odd) >= len(data) // 2:
        return "UTF-16 (NUL bytes in alternate positions)"
    return None


def decode_error_message(path: object, exc: UnicodeDecodeError | None, data: bytes | None = None) -> str:
    """A decode failure as path, byte offset or proven encoding, and remedy.

    The frontend keeps its own copy (`cli.utils.decode_error_message`):
    neither side may import the other, and both have to report the same
    failure. Callers choose the category: a caller's input file is a usage
    error, an undecodable ledger is a validation error.

    Pass the raw bytes when the failing decode used `utf-8-sig`: the codec
    strips a leading BOM, so the offset is quoted against the raw bytes
    (w5/738). Callers decoding plain `utf-8` pass nothing — a BOM decodes
    there as an ordinary character, so their offsets are already raw.

    Bytes that prove UTF-16 or UTF-32 name it instead of an offset: byte 0 of
    a UTF-16 file says nothing a user can act on (w1/420). `exc` is None only
    for such bytes that still decode, BOM-less UTF-16 of ASCII text; pass
    them as `data`.
    """
    from bea_engine.compat import UTF8_BOM

    raw = data if data is not None else exc.object if exc is not None else b""
    wide = wide_encoding(raw)
    if wide is not None:
        cause = f"it is {wide}"
    elif exc is not None:
        base = len(UTF8_BOM) if data is not None and data.startswith(UTF8_BOM) else 0
        cause = f"{exc.reason} at byte {exc.start + base}"
    else:
        cause = "it is not UTF-8 text"
    return f"Cannot decode '{path}' as UTF-8: {cause}. Re-save the file as UTF-8 and retry."


def undecodable_message(path: object, content: bytes) -> str | None:
    """`decode_error_message` for a file whose bytes are not UTF-8 text, or None when they are."""
    try:
        content.decode("utf-8")
    except UnicodeDecodeError as exc:
        return decode_error_message(path, exc)
    return None if wide_encoding(content) is None else decode_error_message(path, None, content)


def is_encrypted_member(filename: str | os.PathLike[str]) -> bool:
    """Whether the loader decrypts this file rather than reading it (upstream `is_encrypted_file`).

    A `.gpg` name, or an `.asc` name whose head is an armored PGP message.
    """
    from beancount.utils.encryption import is_encrypted_file

    try:
        return is_encrypted_file(os.fspath(filename))
    except OSError:
        return False


def is_encrypted_ledger(path: Path) -> bool:
    """Whether the loader decrypts this file and its name says it is a ledger: `main.bean.gpg`, not `notes.gpg`."""
    return Path(path.stem).suffix.lower() in {".bean", ".beancount"} and is_encrypted_member(path)


def syntax_errors(path: Path) -> list[str]:
    """Syntax errors in one file, without following includes or validating semantics.

    A transactions-only child parses clean — its accounts open elsewhere — so
    this gates formatting on what bean-format can meaningfully align, not on
    what `check` would accept. An unreadable file reports that instead of
    raising, so one bad path cannot fail a whole batch.
    """
    from beancount.parser import parser

    from bea_engine.query import format_error

    try:
        _, errors, _ = parser.parse_file(str(path))
    except (OSError, UnicodeError) as exc:
        return [f"{path}: cannot read file ({exc.strerror if isinstance(exc, OSError) else exc})."]
    return [format_error(error) for error in errors]


_ROOT_OPTIONS = ("name_assets", "name_liabilities", "name_equity", "name_income", "name_expenses")


_DEFAULT_ROOTS = ("Assets", "Liabilities", "Equity", "Income", "Expenses")


def root_name_options(text: str) -> dict[str, str]:
    """The root-name options accepted from source text, without parsing a ledger.

    Match the loader's BOM and Unicode handling, then use its lexer and option
    converter. Comments, quoted directive text and malformed option lines must
    not rename an account root; an invalid value keeps the last valid value.
    The insertion order follows each option's first valid appearance.
    """
    from beancount.parser.options import options_validate_root_account

    named: dict[str, str] = {}
    for tokens in _line_tokens(text):
        if [kind for kind, _ in tokens] != ["OPTION", "STRING", "STRING"]:
            continue
        key, value = tokens[1][1], tokens[2][1]
        if key not in _ROOT_OPTIONS:
            continue
        try:
            named[key] = options_validate_root_account(value)  # type: ignore[no-untyped-call]
        except ValueError:
            pass
    return named


def _line_tokens(text: str) -> Iterator[list[tuple[str, Any]]]:
    """The first four `(kind, value)` tokens of each line, as the loader's lexer reads `text` after its BOM and NFC."""
    from beancount.parser.lexer import lex_iter_string

    tokens: list[tuple[str, Any]] = []
    text = unicodedata.normalize("NFC", text.removeprefix("\ufeff"))
    for kind, _, _, value in lex_iter_string(text):  # type: ignore[no-untyped-call]
        if kind == "EOL":
            yield tokens
            tokens = []
        elif len(tokens) < 4:
            tokens.append((kind, value))
    yield tokens


def root_names_of(file: Path) -> tuple[str, ...]:
    """The five account roots a ledger's root file declares, read without loading it.

    For refusing an account under a root the ledger does not use before
    anything loads: `add open Expenses:X` on a ledger whose expenses root is
    `Aufwand` ended at Beancount's bare "Invalid account name" (w5/402).
    Beancount takes these options from the root file, the last valid one winning.
    """
    try:
        text = file.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return _DEFAULT_ROOTS
    named = root_name_options(text)
    return tuple(named.get(key) or default for key, default in zip(_ROOT_OPTIONS, _DEFAULT_ROOTS, strict=True))


def ledger_roots(options: Mapping[str, object]) -> tuple[str, ...]:
    """The five root account names a loaded ledger accepts (its `name_*` options)."""
    return tuple(str(options.get(key) or default) for key, default in zip(_ROOT_OPTIONS, _DEFAULT_ROOTS, strict=True))


def renamed_root_options(options: Mapping[str, object]) -> list[str]:
    """The `option "name_*"` lines that rename a ledger's roots, as the root file states them.

    Beancount applies these per file while parsing, so an included file reads
    the default roots unless it repeats them (w5/462).
    """
    return [
        f'option "{key}" "{name}"'
        for key, name, default in zip(_ROOT_OPTIONS, ledger_roots(options), _DEFAULT_ROOTS, strict=True)
        if name != default
    ]


def default_roots_cause(account: str, roots: tuple[str, ...]) -> list[str] | None:
    """The root's `option "name_*"` lines an included file must repeat to load `account`, or None.

    None unless `account` loads under the root's five `roots`, by the
    parser's own pattern, and starts with one the root renames: an include
    reads the default roots, so that root alone is why it says
    `Invalid account name` (w5/462, w1/600).
    """
    from beancount.parser.grammar import valid_account_regexp

    options = dict(zip(_ROOT_OPTIONS, roots, strict=True))
    pattern = valid_account_regexp(options)  # type: ignore[no-untyped-call]
    if account.split(":", 1)[0] in _DEFAULT_ROOTS or not pattern.match(account):
        return None
    return renamed_root_options(options)


def default_roots_hint(source: Path | str, renamed: list[str]) -> str:
    """Why included `source` refuses an account under a renamed root, and the lines to add, once per file (w5/462)."""
    name = os.path.basename(source)
    return (
        f'Beancount applies option "name_*" per file, so {name} reads the default roots. '
        f"Repeat the root's options at the top of {name}: {'; '.join(renamed)}."
    )


#: Plugins that report an account opened but not yet used; `pedantic` bundles `nounused`.
_UNUSED_ACCOUNT_PLUGINS = frozenset({"beancount.plugins.nounused", "beancount.plugins.pedantic"})


def reports_unused_accounts(options: Mapping[str, object]) -> bool:
    """Whether the ledger loads `nounused`, under which an `open` is an error until something uses the account."""
    plugins = options.get("plugin")
    return isinstance(plugins, list) and any(plugin[0] in _UNUSED_ACCOUNT_PLUGINS for plugin in plugins)


def raw_skips(options: Mapping[str, Any], plugin: str) -> bool:
    """Whether Beancount skips one of its own steps here, such as `beancount.ops.pad` or `beancount.ops.balance`.

    `option "plugin_processing_mode" "raw"` runs exactly the `plugin` lines
    the ledger lists, so listing `plugin "beancount.ops.pad"` turns padding
    back on and `plugin "beancount.ops.balance"` the assertion checks. Testing
    the option alone said a pad inserted nothing while it inserted -88.00 USD
    (w1/638). `options` are a load's, or `raw_mode_options` of the root file.
    """
    if options.get("plugin_processing_mode") != "raw":
        return False
    return plugin not in {str(name) for name, _config in options.get("plugin") or ()}


def raw_checks_unpadded(options: Mapping[str, Any]) -> bool:
    """Whether raw mode checks assertions before any pad has run: pads are not listed, or listed after the checks.

    Beancount runs raw mode's plugins in the order listed, so with `plugin
    "beancount.ops.balance"` first a pad inserts its amount after the check
    has already refused the assertion it was for (w1/643).
    """
    if raw_skips(options, "beancount.ops.balance") or options.get("plugin_processing_mode") != "raw":
        return False
    steps = [str(name) for name, _config in options.get("plugin") or ()]
    return "beancount.ops.pad" not in steps[: steps.index("beancount.ops.balance")]


def pads_fill_assertions(options: Mapping[str, Any]) -> bool:
    """Whether a pad can make an assertion hold here: raw mode may skip pads, or check before them (w1/643)."""
    return not raw_skips(options, "beancount.ops.pad") and not raw_checks_unpadded(options)


def raw_mode_options(text: str) -> dict[str, Any]:
    """The `plugin_processing_mode` option and `plugin` lines a root file's `text` declares, read without loading it.

    What `raw_skips` reads, for a write that loads no ledger before it
    decides (`add pad`, w1/639). Beancount takes both from the root file
    alone; the last valid mode wins, as the loader's option converter rules.
    Text that cannot spell the option, with neither its name nor a backslash
    escape in it, is in the default mode, unlexed.
    """
    if "plugin_processing_mode" not in text and "\\" not in text:
        return {}
    from beancount.parser.options import options_validate_processing_mode

    mode, plugins = "default", []
    for tokens in _line_tokens(text):
        kinds = [kind for kind, _ in tokens]
        if kinds == ["OPTION", "STRING", "STRING"] and tokens[1][1] == "plugin_processing_mode":
            try:
                mode = options_validate_processing_mode(tokens[2][1])  # type: ignore[no-untyped-call]
            except ValueError:
                pass
        elif kinds in (["PLUGIN", "STRING"], ["PLUGIN", "STRING", "STRING"]):
            plugins.append((tokens[1][1], tokens[2][1] if len(tokens) == 3 else None))
    return {"plugin_processing_mode": mode, "plugin": plugins}


def without_root_name_errors(errors: list[Any]) -> list[Any]:
    """A standalone parse's errors, minus the ones only the ledger's options can judge.

    `parser.parse_string` on a rendered directive runs with default options,
    so on a ledger that renames its roots (`option "name_expenses" "Aufwand"`)
    every account in it reads as `Invalid account name`. A probe that checks
    how text will reload is asking about syntax; whether a root exists is
    decided by the whole-ledger validation every write goes through next.
    """
    from beancount.parser.grammar import ParserError

    return [
        error
        for error in errors
        if not (isinstance(error, ParserError) and error.message.startswith("Invalid account name:"))
    ]


def _loads_as_account(name: str) -> bool:
    """Whether the loader reads ``name`` as one account, by its own two steps.

    The lexer takes any non-ASCII character inside a segment, and the grammar
    then matches the account pattern from the start without anchoring the end,
    so `Expenses:Kค่า` — whose tone mark is neither a letter nor a digit —
    loads, opens and reports. `is_valid` anchors both ends and refuses it.

    The lexer would take a C1 control or a bidirectional override the same
    way; those stay refused, as everywhere else a write is checked.
    """
    import regex
    from beancount.core.account import ACCOUNT_RE
    from beancount.parser.lexer import lex_iter_string

    try:
        encoded = name.encode("utf-8")
    except UnicodeEncodeError:
        return False
    if CONTROL_CHARACTERS.search(name):
        return False
    tokens = [(kind, text) for kind, _, text, _ in lex_iter_string(encoded)]  # type: ignore[no-untyped-call]
    return tokens == [("ACCOUNT", encoded)] and regex.match(ACCOUNT_RE, name) is not None


def _refused_character(name: str) -> str:
    """A sentence naming the first character no account name may hold, or nothing.

    Empty when every character is allowed and it is their arrangement that
    fails — a lowercase root, a segment that starts with a mark.
    """
    for character in name:
        if character in ":-" or (character.isascii() and character.isalnum()):
            continue
        if (
            character.isascii()
            or character.isspace()
            or CONTROL_CHARACTERS.match(character)
            or "\ud800" <= character <= "\udfff"
        ):
            label = unicodedata.name(character, "")
            return f" The character U+{ord(character):04X}{f' ({label})' if label else ''} is not allowed."
    return ""


def escape_format_characters(text: str) -> str:
    """Make invisible Unicode format characters visible in a diagnostic."""
    return "".join(
        ascii(character)[1:-1] if unicodedata.category(character) == "Cf" else character for character in text
    )


def new_account_format_problem(name: str) -> str | None:
    """Why creating this name would introduce an invisible account distinction."""
    for character in name:
        if unicodedata.category(character) == "Cf":
            label = unicodedata.name(character, "FORMAT CHARACTER")
            return (
                f"Invalid account {name!r}. The character U+{ord(character):04X} ({label}) is not allowed. "
                "New account names cannot contain format characters; retype the name without them."
            )
    return None


#: Accounts the ledger being written already opens, set around an import (w5/928).
OPENED_ACCOUNTS: ContextVar[frozenset[str]] = ContextVar("opened_accounts", default=frozenset())


def parse_account(name: str, roots: Collection[str] | None = None, *, creating: bool = False) -> str:
    """Validate an account name the way the loader will, or explain the rules.

    Engine-side because only Beancount knows what a valid account is: the root
    names are ledger options and the segment rules are its own. The name is
    NFC-normalized first, because the loader reads the ledger NFC-normalized
    and `is_valid` rejects the identical NFD spelling outright.

    `is_valid` alone is stricter than the loader (w5/203): a ledger could open
    an account, pass `check` and report on it, and `add` then refused to post
    to it. A name `is_valid` refuses is therefore put to the loader itself.

    Both check only the shape, so `Foo:Bar` passes and then every
    `open` for it fails to load. With the ledger's ``roots`` the root is
    checked too, so a caller can refuse the name instead of suggesting an
    `add open` that can never succeed.

    The roots are the root file's: Beancount applies `name_*` per file as it
    parses, so an included file may keep roots the main file renamed. An
    account the ledger already opens is still usable under its own spelling
    (`OPENED_ACCOUNTS`), though its root is not among the main file's; a name
    it never opens keeps the root check (w5/928).
    """
    from beancount.core.account import is_valid

    name = unicodedata.normalize("NFC", name)
    # Existing loader-valid names remain usable, including ZWJ/ZWNJ in scripts
    # that need them. New opens must not introduce invisible distinctions.
    if creating and (problem := new_account_format_problem(name)) is not None:
        raise protocol.UsageError(problem)
    # The lexer reads a no-break space inside an account token, so the loader
    # accepts `Expenses:Food\xa05`; an invisible character in a name is never
    # meant (w5/490).
    if any(character.isspace() for character in name) or (not is_valid(name) and not _loads_as_account(name)):
        raise protocol.UsageError(
            f"Invalid account {name!r}. Account names use colon-separated segments, such as Assets:Checking. "
            "The root starts with an uppercase letter; each subaccount starts with an uppercase letter or digit. "
            "Use letters, digits and hyphens within segments. Standard roots are "
            "Assets, Liabilities, Equity, Income and Expenses; configured root names are also supported."
            + _refused_character(name)
        )
    if roots is not None and name.split(":", 1)[0] not in roots and name not in OPENED_ACCOUNTS.get():
        raise protocol.UsageError(unknown_root_message(name, roots))
    return name


def unknown_root_message(name: str, roots: Collection[str]) -> str:
    root = name.split(":", 1)[0]
    return (
        f"Account {name!r} has root {root!r}, which this ledger does not use; its roots are "
        f"{', '.join(roots)} (set by the name_* options). Use one of those roots."
    )


@dataclass(frozen=True)
class IncludeSpan:
    """One `include` target with its byte span and 1-based line in the file.

    `written` is the target as the line spells it, escapes intact, which a
    diagnostic quotes: the lexer reads `"txns\\2027.bean"` as `txns2027.bean`
    (w1/589).
    """

    start: int
    end: int
    line: int
    target: str
    written: str


def lexer_lines(content: bytes) -> list[bytes]:
    """The file's lines as Beancount's lexer numbers them: split on `\\n` alone.

    `bytes.splitlines()` also breaks on a lone `\\r`, so a stray carriage
    return (pasted text, `\\r\\r\\n` endings) made a file look longer than
    the lexer counts it. The entry being appended then sat inside the
    "original" range: its balance failure was blamed on a plugin, its errors
    lost `Proposed append (not written)`, and a staged pad's `Unused Pad` was
    no longer exempt (w5/380). The reader counts this way since w5/169, and
    the managed-include rewrites since w5/475.
    """
    lines = content.split(b"\n")
    if lines and lines[-1] == b"":
        lines.pop()
    return lines


def iter_includes(content: bytes) -> Iterator[IncludeSpan]:
    """Every include target the lexer sees, with spans for rewriting.

    Lexer-based rather than line-based, so an `include` inside a comment or a
    quoted string is not mistaken for a directive. Byte spans stay valid for
    splicing rewritten targets back into `content`.
    """
    from beancount.parser.lexer import lex_iter_string

    from bea_engine.compat import UTF8_BOM

    if content.startswith(UTF8_BOM):
        # A BOM glued to a first-line `include` lexes as an error token;
        # spaces keep the byte offsets below valid while restoring the keyword.
        content = b"   " + content[len(UTF8_BOM) :]
    starts = [0]
    for line in lexer_lines(content):
        starts.append(starts[-1] + len(line) + 1)
    pending = False
    for kind, line, text, value in lex_iter_string(content):  # type: ignore[no-untyped-call]
        if pending and kind == "STRING":
            # The lexer reports a string that spans lines at its last line.
            start = content.find(text, starts[max(0, line - 1 - text.count(b"\n"))])
            if start < 0:
                raise protocol.UsageError("Cannot locate an include path in the ledger.")
            yield IncludeSpan(start, start + len(text), line, value, text[1:-1].decode("utf-8", errors="replace"))
        pending = kind == "INCLUDE"


def account_and_string_spans(content: bytes) -> Iterator[tuple[str, int, int, tuple[bytes, ...]]]:
    """Every account and string token the lexer sees: its kind, its byte span, and what leads to it.

    The last item holds the directive's keyword (`option`, `plugin`, `query`)
    and the strings already read after it, or nothing under any other one.
    """
    from beancount.parser.lexer import lex_iter_string

    from bea_engine.compat import UTF8_BOM

    if content.startswith(UTF8_BOM):
        content = b"   " + content[len(UTF8_BOM) :]
    starts = [0]
    for row in lexer_lines(content):
        starts.append(starts[-1] + len(row) + 1)
    end = 0
    before: tuple[bytes, ...] = ()
    for kind, line, text, _ in lex_iter_string(content):  # type: ignore[no-untyped-call]
        if kind in ("ACCOUNT", "STRING"):
            # The lexer reports a string that spans lines at its last line.
            start = content.find(text, max(end, starts[max(0, line - 1 - text.count(b"\n"))]))
            if start < 0:
                raise protocol.UsageError("Cannot locate an account name in the ledger.")
            end = start + len(text)
            yield kind, start, end, before
            if before:
                before = (*before, text)
        elif kind in ("OPTION", "PLUGIN", "QUERY"):
            before = (text,)
        elif kind == "EOL":
            before = ()


def written_document_path(line: bytes) -> str | None:
    """The path of the `document` directive on this physical `line` as it spells it, escapes intact; else None.

    Beancount keeps only the path it built from the unescaped string, which
    hides the `\\` the line was written with (w1/589). A path whose string
    runs onto later lines is not read.
    """
    from beancount.parser.lexer import lex_iter_string

    if b"document" not in line:
        return None
    tokens: list[tuple[str, bytes]] = [
        (kind, text)
        for kind, _, text, _ in lex_iter_string(line + b"\n")  # type: ignore[no-untyped-call]
    ]
    if tuple(kind for kind, _ in tokens[:4]) != ("DATE", "DOCUMENT", "ACCOUNT", "STRING"):
        return None
    return tokens[3][1][1:-1].decode("utf-8", errors="replace")


def physical_lines(text: str) -> list[str]:
    """The lines of `text` as the lexer counts them: split at `\\n` alone, each keeping its terminator.

    `str.splitlines` also breaks at U+2028, U+2029, form feeds and the like,
    which are ordinary characters in a quoted memo and made a patch describe
    lines the file does not have (w5/1115, w5/1116).
    """
    parts = text.split("\n")
    lines = [f"{part}\n" for part in parts[:-1]]
    if parts[-1]:
        lines.append(parts[-1])
    return lines


def unified_file_diff(text: str, new_text: str, name: str, *, bom: bool = False) -> str:
    """A unified diff that applies to the file it describes.

    It reads the file's physical lines, keeps a leading byte-order mark on the
    first line when `bom` says the file has one, and marks a last line without
    a terminator with `\\ No newline at end of file`, as Git does.
    """
    if bom:
        text, new_text = "\ufeff" + text, "\ufeff" + new_text
    out = []
    for line in difflib.unified_diff(physical_lines(text), physical_lines(new_text), fromfile=name, tofile=name):
        out.append(line if line.endswith("\n") else f"{line}\n\\ No newline at end of file\n")
    return "".join(out)


class FileDiffer:
    """One file's lines, read once, so the diff of one row's edits never walks the rest.

    `diff` answers what `unified_file_diff` answers for the whole file with
    a few of its lines rewritten or dropped, by running `difflib`'s matcher
    over each edit and its neighbours alone. A batch of updates diffed the
    whole file once per row, a quarter second a row on a 100,000-line
    ledger (w1/374).

    Two things make a window match the whole file. `difflib` never starts a
    match at a line that fills more than 1% of a file of 200 lines or more
    (a blank line, a posting every entry repeats), so those lines are judged
    against the whole file, not the window. And each side of a window
    reaches a line that appears once in the file before and after the edits,
    so the unchanged lines there match as they do within the whole file; a
    side with no such line within reach runs to the file's edge. Windows
    that meet are matched as one, and the lines between two windows match
    themselves.

    One case still differs. Where entries repeat each other line for line
    (no metadata, the same payees and amounts), `difflib` over the whole
    file can pair a line with its copy in another entry and report dozens
    of unchanged lines around a one-line edit; the window reports the edit's
    own lines. Edits to many entries at once make that pairing likely, so a
    batch's combined diff stays the whole file's.
    """

    _REACH = 1000

    def __init__(self, text: str, name: str, *, bom: bool = False) -> None:
        self.name = name
        self.bom = bom
        self._text_lines = text.split("\n")
        self.lines = physical_lines(("\ufeff" if bom else "") + text)
        self._counts = Counter(self.lines)

    def diff(self, edits: Mapping[int, str | None]) -> str:
        """The diff of the file with `edits` applied.

        `edits` maps a 0-based line of the file's `\\n`-split text to its new
        text, or to None to drop it, as `plan_lines` plans a row. The last
        line keeps the file's want of a final newline, and the first the
        file's byte-order mark.
        """
        lines, size = self.lines, len(self.lines)
        if any(not 0 <= number < size for number in edits):
            raise ValueError("An edit names a line the file does not have.")
        rewritten = dict(edits)
        first = next((number for number in range(size) if rewritten.get(number, "") is not None), None)
        last = next((number for number in reversed(range(size)) if rewritten.get(number, "") is not None), None)
        if first is None or last is None:
            raise ValueError("An edit leaves the file without a line.")
        # The mark and the missing final newline belong to whichever lines
        # end up first and last, so those count as rewritten too.
        if self.bom:
            rewritten.setdefault(first, self._text_lines[first])
        open_end = not lines[-1].endswith("\n")
        if open_end:
            rewritten.setdefault(last, self._text_lines[last])

        def physical(number: int, text: str) -> str:
            mark = "\ufeff" if self.bom and number == first else ""
            return mark + text + ("" if open_end and number == last else "\n")

        new = {number: physical(number, text) for number, text in rewritten.items() if text is not None}
        counts = self._counts
        change = Counter(new.values())
        change.subtract(lines[number] for number in rewritten)

        def anchor(number: int) -> bool:
            # Once in the file before and after: its only match is itself.
            line = lines[number]
            return number not in rewritten and counts[line] == 1 and change[line] == 0

        reaches: list[tuple[int, int]] = []
        for number in rewritten:
            reach = range(number - 1, max(number - self._REACH, 0) - 1, -1)
            before = next((other for other in reach if anchor(other)), None)
            after = next((other for other in range(number + 1, min(number + self._REACH, size)) if anchor(other)), None)
            # Three lines of context each side, as `unified_diff` shows.
            low = 0 if before is None else max(min(before, number - 3), 0)
            reaches.append((low, size if after is None else min(max(after + 1, number + 4), size)))
        windows: list[list[int]] = []
        for low, high in sorted(reaches):
            if windows and low <= windows[-1][1]:
                windows[-1][1] = max(windows[-1][1], high)
            else:
                windows.append([low, high])
        dropped = [number for number, text in rewritten.items() if text is None]
        total = size - len(dropped)
        limit = total // 100 + 1 if total >= 200 else None
        blocks: list[tuple[int, int, int]] = []
        added: dict[int, str] = {}
        reached = 0
        for low, high in windows:
            shift = low - sum(1 for number in dropped if number < low)
            blocks.append((reached, shift - (low - reached), low - reached))
            after_lines = [
                new[number] if number in rewritten else lines[number]
                for number in range(low, high)
                if number in new or number not in rewritten
            ]
            matcher = difflib.SequenceMatcher(None, lines[low:high], after_lines, False)
            if limit is not None:
                # `b2j` maps each line of the window's new side to where it
                # sits there; a line left out of it is one no match starts at.
                index: dict[str, list[int]] = matcher.b2j  # type: ignore[attr-defined]  # not in typeshed
                for line in [line for line in index if counts[line] + change[line] > limit]:
                    del index[line]
            blocks.extend((low + i, shift + j, k) for i, j, k in matcher.get_matching_blocks()[:-1])
            added.update((shift + j, line) for j, line in enumerate(after_lines))
            reached = high
        blocks.append((reached, total - (size - reached), size - reached))
        return _unified(_Matched(blocks, size, total), lines, added, self.name)


class _Matched(difflib.SequenceMatcher[str]):
    """`difflib`'s opcodes and hunks over matching blocks found window by window."""

    def __init__(self, blocks: list[tuple[int, int, int]], old_size: int, new_size: int) -> None:
        super().__init__(None, [], [], False)
        merged: list[tuple[int, int, int]] = []
        for i, j, k in blocks:
            if not k:
                continue
            if merged and merged[-1][0] + merged[-1][2] == i and merged[-1][1] + merged[-1][2] == j:
                merged[-1] = (merged[-1][0], merged[-1][1], merged[-1][2] + k)
            else:
                merged.append((i, j, k))
        self._blocks = [difflib.Match(i, j, k) for i, j, k in [*merged, (old_size, new_size, 0)]]

    def get_matching_blocks(self) -> list[difflib.Match]:
        return self._blocks


def _unified(matcher: difflib.SequenceMatcher[str], old: list[str], new: Mapping[int, str], name: str) -> str:
    """`difflib.unified_diff`'s text for the matcher's opcodes; `new` holds every line they insert."""
    out: list[str] = []
    for group in matcher.get_grouped_opcodes(3):
        if not out:
            out = [f"--- {name}\n", f"+++ {name}\n"]
        first, last = group[0], group[-1]
        out.append(f"@@ -{_unified_range(first[1], last[2])} +{_unified_range(first[3], last[4])} @@\n")
        for tag, i1, i2, j1, j2 in group:
            if tag == "equal":
                out.extend(f" {line}" for line in old[i1:i2])
                continue
            if tag in {"replace", "delete"}:
                out.extend(f"-{line}" for line in old[i1:i2])
            if tag in {"replace", "insert"}:
                out.extend(f"+{new[j]}" for j in range(j1, j2))
    return "".join(line if line.endswith("\n") else f"{line}\n\\ No newline at end of file\n" for line in out)


def _unified_range(start: int, stop: int) -> str:
    """A hunk header's `start,length`, as `difflib` writes it."""
    beginning = start + 1
    length = stop - start
    if length == 1:
        return f"{beginning}"
    if not length:
        beginning -= 1
    return f"{beginning},{length}"
