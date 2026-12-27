from __future__ import annotations

import errno
import os
import re
import secrets
import shlex
import stat
import sys
import time
import unicodedata
import warnings
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import date as Date
from pathlib import Path
from typing import Any

import typer
from typer._click.types import ParamType

from cli.config import default_entry
from cli.errors import AuthError, LedgerError, UsageError
from cli.paths import is_descriptor_path

#: The engine twin (`bea_engine.ledger.text.CONTROL_CHARACTERS`) carries the
#: same pattern and the full reasoning; neither side may import the other.
CONTROL_CHARACTERS = re.compile(r"[\x00-\x09\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]")

#: One Beancount commodity token, as the lexer accepts it on an `open` line:
#: one uppercase letter, optionally followed by the symbol alphabet and an
#: alphanumeric final character. The general-purpose `CURRENCY_RE` also
#: matches a trailing underscore, but the lexer refuses it (w5/693). Keep
#: single-letter tickers such as `F` and internal punctuation such as `NT.TO`.
#: The leading-`/` commodity-pair form is not an operating currency here.
#: Restated rather than imported: the frontend loads no Beancount, and
#: `tests/test_init_currency_symbols.py` verifies the ledger token boundary.
CURRENCY_SYMBOL = re.compile(r"[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?")


def single_line(text: str) -> str:
    """Keep text readable as one table cell, and inert as one terminal line.

    Runs of CR/LF become a space; every other control character is escaped to a
    visible `\\xNN`. Table cells carry untrusted text — an imported bank
    description is the obvious case — and `output.table` writes them straight
    to the terminal, where a raw `\\x1b[1A\\x1b[2K` would erase the row above
    and make the import preview disagree with the file it is previewing.

    Escaping rather than deleting keeps the oddity visible, and escaping tabs
    along with the rest is what makes a cell occupy exactly one grid column
    span. The engine twin (`bea_engine.ledger.text.single_line`) must agree,
    and a test pins that it does.
    """
    return _escape_controls(re.sub(r"[\r\n]+", " ", text))


def inert_text(text: str) -> str:
    """The same neutralization for text that is allowed to span several lines.

    A ledger diff or a server's message can be multi-line by nature, so
    `single_line` would destroy it — but it carries exactly the same hazard that
    `single_line` exists for: text shown for review must not repaint the screen.

    Line breaks are kept (CRLF and lone CR normalized to LF, so a stray CR
    cannot return the cursor to the start of the line it was just shown on);
    every other control character becomes a visible `\\xNN`, as `single_line`
    does, for the same reason — the oddity stays legible instead of vanishing.
    """
    return _escape_controls(re.sub(r"\r\n?", "\n", text))


def inert_line(text: str) -> str:
    """`inert_text` for a diagnostic that is one line by design: a loader error or an error detail.

    Such a line breaks only where the ledger's own text does: an include or
    document path that holds a line break, typed as `"txns\\new.bean"` on
    Windows. Kept raw, the break split the path, and the rest of it read as
    a line of its own (w1/589). It shows as `\\x0a`, like every other
    control character; multi-line messages keep `inert_text`.
    """
    return re.sub(r"[\r\n]", _visible_escape, _escape_controls(text))


def inert_diff(diff: str) -> str:
    """`inert_text` for a ledger diff, keeping its tabs as tabs (w1/403).

    A tab-indented ledger's context and removed lines must match the file byte
    for byte, or a saved preview no longer applies with `patch` or `git apply`.
    A tab only advances to the next tab stop: it cannot move the cursor back or
    erase what is on screen, so it is not the hazard `inert_text` guards against.
    """
    return "\t".join(inert_text(part) for part in diff.split("\t"))


def beancount_string(text: str) -> str:
    """`text` as a Beancount string literal: quoted, with a backslash or quote escaped.

    How a lot label reads wherever `bea` names a lot (`list transaction`, the
    register's COST, capital gains' ACQUIRED), so a label holding a quote or a
    backslash is one string, spelled as the ledger and `--details` spell it
    (w5/060, w1/407).
    """
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _escape_controls(text: str) -> str:
    """Every control character as a visible `\\xNN` (`\\uNNNN` past Latin-1). The one place that mapping lives."""
    return CONTROL_CHARACTERS.sub(_visible_escape, text)


def _visible_escape(match: re.Match[str]) -> str:
    code = ord(match.group())
    return f"\\x{code:02x}" if code < 0x100 else f"\\u{code:04x}"


UTF8_BOM = b"\xef\xbb\xbf"
"""The three bytes several Windows editors prepend to a UTF-8 ledger.

The engine twin (`bea_engine.compat.UTF8_BOM`) carries the same value;
neither side may import the other, so the constant is repeated, not shared.
"""


def has_bom(path: Path) -> bool:
    """Whether the file at `path` starts with a UTF-8 byte-order mark."""
    try:
        with open(path, "rb") as stream:
            return stream.read(len(UTF8_BOM)) == UTF8_BOM
    except OSError:
        return False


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

    The engine twin (`bea_engine.ledger.text.wide_encoding`) carries the same
    rule and its reasoning (w1/420); neither side may import the other.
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

    The engine twin (`bea_engine.ledger.text.decode_error_message`) carries
    the same wording; neither side may import the other, so the helper is
    repeated, not shared. Callers choose the category: a caller's input file
    is a usage error, an undecodable ledger is a validation error.

    Pass the raw bytes when the failing decode used `utf-8-sig`: the codec
    strips a leading BOM, so the offset is quoted against the raw bytes
    (w5/738). Callers decoding plain `utf-8` pass nothing — a BOM decodes
    there as an ordinary character, so their offsets are already raw.

    Bytes that prove UTF-16 or UTF-32 name it instead of an offset (w1/420).
    `exc` is None only for such bytes that still decode, BOM-less UTF-16 of
    ASCII text; pass them as `data`.
    """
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


def refuse_blank_filter(flag: str, value: str | None) -> None:
    """Reject an empty or whitespace-only filter value as a usage error.

    An empty filter is almost always a template hole or an unset shell
    variable, and a substring test would silently match every row — so the
    caller is told which flag was empty rather than handed a full result set.
    `list`, `report`, and `balance` all validate through this one helper so
    the behavior cannot drift between them.
    """
    if value is not None and not value.strip():
        raise UsageError(f"{flag} needs a non-empty value; drop {flag} to leave it unset.")


_PADDING = " \t\r\n\f\v"


def strip_padding(value: str) -> str:
    """The value without the ASCII whitespace a shell or a paste adds around it.

    Not `str.strip()`: that also removes the Unicode spaces (NBSP, U+3000,
    U+202F) an account name may end with, so `Assets:Cash\u00a0` selected the
    other account (w5/956).
    """
    return value.strip(_PADDING)


def account_filter(flag: str, value: str | None) -> str | None:
    """An `--account` value as it is matched: stripped, and refused when it can never match.

    The blank check tested the stripped value while the raw one was matched,
    so `-a " Assets:Cash"` matched nothing with exit 0. And Click reads
    `-a=Food` as the value `=Food`, which no account name holds (w5/626).
    """
    refuse_blank_filter(flag, value)
    if value is None:
        return None
    stripped = strip_padding(value)
    if stripped.startswith("="):
        name = stripped.lstrip("=")
        raise UsageError(
            f"{flag} {value!r} starts with '=', which no account name holds: a short option takes its value "
            f"after a space. Write -a {name} or --account={name}."
        )
    return stripped


def fold_account(name: str) -> str:
    """The key two account names must share to match in a filter.

    The engine twin (`bea_engine.ledger.text.fold_account`) carries the full
    reasoning; the short of it is that NFC and NFD spellings of one account
    name render identically, so comparing them raw makes a filter miss an
    account the user can see. Neither side may import the other, and a filter
    applied here must agree with the one applied there.
    """
    turkish = unicodedata.normalize("NFC", name).replace("İ", "i").replace("ı", "i")
    return unicodedata.normalize("NFC", turkish.casefold().replace("i\u0307", "i"))


def owner_and_name(full_name: str) -> tuple[str, str]:
    """REST addresses a ledger as `{owner}/{name}` — two segments, exactly.

    Each segment is checked against the spec's own path-parameter pattern, not
    just for presence: percent-encoding leaves `.` intact and httpx removes dot
    segments client-side, so `../account` would otherwise address
    `/api-gateway/v1/account` — a different endpoint, never a ledger.
    """
    owner, _, name = full_name.partition("/")
    if not owner or not name or "/" in name:
        raise UsageError(f"'{full_name}' is not a ledger full name; expected 'owner/name'.")
    if not _LEDGER_OWNER.fullmatch(owner) or owner in {".", ".."}:
        raise UsageError(
            f"'{full_name}' is not a ledger full name; the owner '{owner}' must use letters, digits, "
            "dots, hyphens and underscores, and cannot be '.' or '..'."
        )
    if not _LEDGER_NAME.fullmatch(name) or len(name) > _LEDGER_NAME_MAX:
        raise UsageError(
            f"'{full_name}' is not a ledger full name; the name '{name}' must use lowercase letters, digits, "
            f"hyphens and underscores, at most {_LEDGER_NAME_MAX} characters."
        )
    return owner, name


# The server accepts exactly these, in REST v1 and in GraphQL alike (the v1
# spec's `owner`/`name` path patterns). Keep them in step: a stricter rule here
# would refuse a name the service would have taken. These name a ledger that
# already exists (`owner_and_name`, `existing_ledger_name`).
_LEDGER_OWNER = re.compile(r"^[A-Za-z0-9_.-]+$")
_LEDGER_NAME = re.compile(r"^[a-z0-9_-]+$")
_LEDGER_NAME_MAX = 100

# A name a new ledger can be created with: backend-v2's
# `NEW_LEDGER_NAME_PATTERN`, the regex on the REST create schema — lowercase
# letters, digits and underscores joined by single hyphens, with at least one
# letter or digit. Stricter than `_LEDGER_NAME`: `___`, `-foo`, `foo-` and
# `a--b` name no ledger the service would create, so `create` refuses them
# here instead of after credentials, at the service.
_NEW_LEDGER_NAME = re.compile(r"(?=[a-z0-9_-]*[a-z0-9])[a-z0-9_]+(?:-[a-z0-9_]+)*")


def existing_ledger_name(name: str) -> str:
    """A ledger name as the service addresses one that already exists.

    The wider path pattern above, for a server-supplied name (a clone's
    default directory): its job is keeping the name one safe path segment,
    not judging whether it could be created today.
    """
    if _LEDGER_NAME.fullmatch(name) and len(name) <= _LEDGER_NAME_MAX:
        return name
    raise UsageError(
        f"'{name}' is not a valid ledger name. "
        f"Ledger names use lowercase letters, digits, hyphens and underscores, at most {_LEDGER_NAME_MAX} characters."
    )


def ledger_name(name: str) -> str:
    """A new ledger's name, checked against the service's own slug rule.

    Checked locally so a malformed name is a usage error with the rule in it,
    rather than an authentication failure that never mentions the name — the
    same reason `owner_and_name` runs before credentials are touched.
    """
    if len(name) <= _LEDGER_NAME_MAX and _NEW_LEDGER_NAME.fullmatch(name):
        return name
    rule = (
        f"Ledger names use lowercase letters, digits and underscores joined by single hyphens, "
        f"with at least one letter or digit, at most {_LEDGER_NAME_MAX} characters."
    )
    # The service's slugify, restated (backend-v2's `newLedgerNameRule`):
    # lowercase, spaces to hyphens, drop the rest, collapse and trim hyphens,
    # cut to the limit and trim a hyphen the cut lands on. Offered only when
    # it is itself a name the service would create.
    slug = re.sub(r"-+", "-", re.sub(r"[^a-z0-9_-]", "", name.lower().replace(" ", "-"))).strip("-")
    slug = slug[:_LEDGER_NAME_MAX].rstrip("-")
    if slug and slug != name and _NEW_LEDGER_NAME.fullmatch(slug):
        rule += f" Try '{slug}'."
    raise UsageError(f"'{name}' is not a valid ledger name. {rule}")


def snake_case(name: str) -> str:
    return re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "_", name).lower()


def snake_keys(data: dict[str, Any]) -> dict[str, Any]:
    """Wire camelCase → the snake_case keys the CLI's JSON envelope documents."""
    return {snake_case(key): value for key, value in data.items()}


def parse_date(date_str: str) -> Date:
    """A `YYYY-MM-DD` calendar date only.

    `date.fromisoformat` also reads ISO basic (`20260102`) and week dates
    (`2026-W01-1` is 2025-12-29), so a typo could start books in another year.
    The engine holds JSON dates to the same rule (`bea_engine.ledger.text`).
    """
    if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", date_str):
        raise typer.BadParameter(f"Invalid date '{date_str}'. Use YYYY-MM-DD format.")
    try:
        return Date.fromisoformat(date_str)
    except ValueError as err:
        # Already YYYY-MM-DD: a format hint sent `2027-02-29` back to the
        # format it had (w5/330). Say the day does not exist.
        raise typer.BadParameter(f"Invalid date '{date_str}': not a calendar date ({err}).") from err


_URL = re.compile(r"[a-z][a-z0-9+.-]*://", re.IGNORECASE)


def refuse_empty_path(value: Any, param: Any) -> None:
    """Refuse `''` or a blank value for a path option, naming the option.

    `Path('')` is `.`, the working directory, so an unset variable in a
    template reached commands as a directory: `--into ''` advised creating
    the ledger's own folder as an include and `--rules ''` failed as "Is a
    directory" (w5/386), w5/239's empty-value rule for paths.
    """
    if str(value).strip():
        return
    if getattr(param, "param_type_name", None) == "argument":
        # A positional has no flag to omit: name it the way usage shows it.
        name = str(getattr(param, "human_readable_name", "PATH")).upper()
        raise UsageError(f"The {name} argument is empty ({str(value)!r}); name a file or directory.")
    name = param.opts[0] if param is not None and getattr(param, "opts", None) else "The path"
    if getattr(param, "required", False):
        # Omitting a required option fails as missing, so advising it sends
        # the user from one refusal into the next (w5/738).
        raise UsageError(f"{name} {str(value)!r} is empty; name a path.")
    raise UsageError(f"{name} {str(value)!r} is empty; name a path, or omit {name}.")


class NonEmptyPath(ParamType):
    """A path option whose empty value is refused instead of read as `.`."""

    name = "path"

    def convert(self, value: Any, param: Any, ctx: Any) -> Path:
        refuse_empty_path(value, param)
        return Path(value)


class RawPath(ParamType):
    """A path parameter whose raw text reaches the command, for stdin checks.

    `Path("./-")` normalizes to `Path("-")`, which would read stdin instead
    of the file named `-` (w5/736): the stdin decision needs the raw token,
    so this converts to `str`, refusing an empty value first like
    `NonEmptyPath`.
    """

    name = "path"

    def convert(self, value: Any, param: Any, ctx: Any) -> str:
        refuse_empty_path(value, param)
        return str(value)


class IntoPath(ParamType):
    """`--into`: a local file relative to the root ledger; a URL is refused.

    As a `Path`, `--into https://beancount.io/prices/BTC-USD` collapsed to
    the local `https:/beancount.io/prices/BTC-USD`: bea advised creating that
    directory, then wrote the entry into a file the ledger never loads, since
    the include fetches the feed (w5/449). An empty value is refused too.
    """

    name = "path"

    def convert(self, value: Any, param: Any, ctx: Any) -> Path:
        refuse_empty_path(value, param)
        match = _URL.match(str(value))
        if match is None:
            return Path(value)
        if match.group().lower() in ("http://", "https://"):
            reason = (
                "A managed price feed is read-only; declare a price directive in your own ledger file to override "
                "it, or pass --into a local file the root ledger includes."
            )
        else:
            reason = "Pass --into a local file path, relative to the root ledger."
        raise UsageError(f"--into '{value}' names a URL. {reason}")


_POSIX_CLASS = re.compile(r"\[:[a-z]+:\]")


def regex_reads_otherwise(pattern: str, flags: int = 0) -> str | None:
    """Why Python's regex reads `pattern` other than as written, or None.

    `re` has no POSIX bracket classes: `[[:alpha:]]` is a set of `[`, `:` and
    letters, and Python only warns "Possible nested set" (to stderr, with its
    own source path) before matching something else, silently (w5/429). The
    same holds for a `[` inside a set and for `--`, `&&`, `~~` or `||` there.
    An invalid pattern is its caller's to report, so it answers None. The
    engine twin (`bea_engine.ledger.text.regex_reads_otherwise`) says the same.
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


def parse_opt_date(date_str: str | None) -> Date | None:
    if date_str is None:
        return None
    return parse_date(date_str)


def writes_through_descriptor(path: Path | str) -> bool:
    """Whether an output path names one of this process's descriptors: `/dev/fd/N`, `/dev/stderr`, `>(…)`.

    Only the process holding a descriptor can write it: a child opening the
    same name finds it closed, or finds its own descriptor of that number —
    the engine's reply pipe — and nothing can be staged beside it (w5/853).
    """
    return is_descriptor_path(path) or str(path) in ("/dev/stdout", "/dev/stderr")


def atomic_write(path: Path, content: str, *, export: bool = False) -> None:
    """Replace atomically; exports preserve modes and follow destination links.

    Internal configuration remains private. Export creation lets the OS apply
    the umask, avoiding any process-wide mask change while other threads run.
    """
    if export:
        if writes_through_descriptor(path):
            # `--json -o /dev/stderr` staged a copy in /dev/fd/ and failed (w5/853).
            with path.open("w", encoding="utf-8") as stream:
                stream.write(content)
            return
        path = path.resolve()
    try:
        status = path.stat()
    except FileNotFoundError:
        mode = None
    else:
        if export and not stat.S_ISREG(status.st_mode):
            # A device or FIFO (`-o /dev/null`) cannot be staged beside: its
            # directory is not ours to write, and replacing it would swap the
            # device for a regular file. There is nothing to keep atomic.
            with path.open("w", encoding="utf-8") as stream:
                stream.write(content)
            return
        mode = stat.S_IMODE(status.st_mode)
    if mode is not None and not mode & 0o222:
        if export:
            raise AuthError(f"Output file {path} is read-only and cannot be replaced. Nothing was written.")
        raise PermissionError(f"Output file is read-only: {path}")
    creation_mode = 0o666 if export and mode is None else 0o600
    with _unwinding_on_stop() as staged:
        _stage_and_replace(path, content, export=export, mode=mode, creation_mode=creation_mode, staged=staged)


class _Stopped(BaseException):
    """SIGTERM or SIGHUP while a staged copy exists, raised so its `finally` runs."""

    def __init__(self, number: int) -> None:
        super().__init__(number)
        self.number = number


@contextmanager
def _unwinding_on_stop() -> Iterator[list[Path]]:
    """Turn SIGTERM and SIGHUP into an exception while a copy is staged, then die by the signal.

    Their default disposition ended the process on the spot, so the `finally`
    that removes the `.bea-*.tmp` copy never ran, and a stopped `format -o`
    left a full-size copy beside its destination (w5/608). A handler someone
    else installed is left alone, and only the main thread can install one.
    """
    import signal
    import threading

    staged: list[Path] = []
    if threading.current_thread() is not threading.main_thread():
        yield staged
        return

    def stop(number: int, _frame: Any) -> None:
        raise _Stopped(number)

    installed: list[tuple[int, Any]] = []
    for name in ("SIGTERM", "SIGHUP"):
        number = getattr(signal, name, None)
        if number is not None and signal.getsignal(number) is signal.SIG_DFL:
            installed.append((number, signal.signal(number, stop)))
    try:
        yield staged
    except _Stopped as stopped:
        # A stop between creating the copy and guarding it removes it here.
        for candidate in staged:
            candidate.unlink(missing_ok=True)
        # The copy is gone; end the way the signal would have, status and all.
        for number, previous in installed:
            signal.signal(number, previous)
        os.kill(os.getpid(), stopped.number)
        raise SystemExit(128 + stopped.number) from None
    finally:
        for number, previous in installed:
            signal.signal(number, previous)


def on_read_only_file_system(path: Path) -> bool:
    """Whether `path` is on a volume mounted read-only: a `:ro` container mount, a mounted backup or image.

    No chmod can make it writable, so it is told apart from a permission
    refusal and said as itself. Windows has no `statvfs`.
    """
    if not hasattr(os, "statvfs"):
        return False
    try:
        return bool(os.statvfs(path).f_flag & os.ST_RDONLY)
    except OSError:
        return False


def read_only_refusal(path: Path) -> AuthError:
    """A write to a read-only file system refused in the words the engine uses for a ledger (w1/529)."""
    return AuthError(
        f"Cannot write {path}: it is on a read-only file system. Nothing was written; use a writable disk "
        "or remount the volume read-write, then retry."
    )


def _stage_and_replace(
    path: Path, content: str, *, export: bool, mode: int | None, creation_mode: int, staged: list[Path]
) -> None:
    while True:
        candidate = path.parent / f".bea-{secrets.token_hex(8)}.tmp"
        staged.append(candidate)
        try:
            fd = os.open(candidate, os.O_RDWR | os.O_CREAT | os.O_EXCL, creation_mode)
            break
        except FileExistsError:
            # Someone else's file: never ours to remove on a stop.
            staged.remove(candidate)
            continue
        except PermissionError as exc:
            if not export:
                raise
            # The filesystem refusing (exit 3), named by the destination the
            # user chose rather than the hidden staging file beside it (w5/119).
            raise AuthError(
                f"Cannot write {path}: the directory {path.parent} is not writable. Nothing was written."
            ) from exc
        except OSError as exc:
            if not export:
                raise
            if exc.errno == errno.EROFS:
                raise read_only_refusal(path) from exc
            # A full disk refused the copy itself: the stdout sentence, "Could
            # not write output", named no file and not that nothing was written (w5/610).
            raise LedgerError(
                f"Cannot write {path} ({exc.strerror or type(exc).__name__}); nothing was written."
            ) from exc
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        if export and mode is not None:
            candidate.chmod(mode)
        os.replace(candidate, path)
    except OSError as exc:
        if not export or isinstance(exc, PermissionError):
            raise
        # A full disk or a size limit read `[Errno 27] File too large`, not
        # saying the destination was untouched (w5/410).
        raise LedgerError(f"Cannot write {path} ({exc.strerror or type(exc).__name__}); nothing was written.") from exc
    finally:
        candidate.unlink(missing_ok=True)


class LockBusy(Exception):
    """Another process held the lock for longer than the caller would wait."""


#: How often a bounded `exclusive_lock` tries again.
_LOCK_POLL_SECONDS = 0.05


def _open_lock(lock: Path) -> int:
    """A descriptor to lock `lock` through, creating the file when it is missing.

    `flock` needs no write access, so on POSIX a lock file that cannot be
    opened for writing (left read-only, another user's that others may read)
    or a directory in its place is locked through a read-only descriptor:
    skipping it let every caller go on at once (w1/536). That open does not
    block, so a named pipe there cannot hang it. Windows writes the byte it
    locks, so it needs write access.
    """
    try:
        return os.open(lock, os.O_RDWR | os.O_CREAT, 0o600)
    except OSError as refused:
        if sys.platform == "win32":
            raise
        try:
            return os.open(lock, os.O_RDONLY | os.O_NONBLOCK)
        except OSError:
            raise refused from None


@contextmanager
def exclusive_lock(
    lock: Path, *, wait: float | None = None, notice: Callable[[], None] | None = None, notice_after: float = 1.0
) -> Iterator[None]:
    """Hold the exclusive advisory lock on `lock` across a read-modify-write.

    An atomic replace keeps a file whole but still loses an update when two
    processes read the same old contents. The lock file is created if missing
    and never removed, so every waiter locks the same inode; on POSIX one
    bea can only read is locked as it is (`_open_lock`). With `wait`, give
    up after that many seconds and raise `LockBusy`: a holder that is stuck
    must not hang a caller someone is waiting on. `notice` runs once when
    such a wait has lasted `notice_after` seconds, so the person waiting is
    told why nothing happens; a lock that is free never calls it (w1/537).
    """
    fd = _open_lock(lock)
    try:
        if sys.platform == "win32":
            import msvcrt

            if not os.fstat(fd).st_size:
                os.write(fd, b"\0")
        else:
            import fcntl

        started = time.monotonic()
        while True:
            try:
                if sys.platform == "win32":
                    os.lseek(fd, 0, os.SEEK_SET)
                    msvcrt.locking(fd, msvcrt.LK_LOCK if wait is None else msvcrt.LK_NBLCK, 1)
                else:
                    fcntl.flock(fd, fcntl.LOCK_EX | (0 if wait is None else fcntl.LOCK_NB))
                break
            except OSError as exc:
                # Only a lock held elsewhere is waited out; Windows does not tell it apart.
                if wait is None or (sys.platform != "win32" and not isinstance(exc, BlockingIOError)):
                    raise
                waited = time.monotonic() - started
                if waited >= wait:
                    raise LockBusy(lock) from exc
                if notice is not None and waited >= notice_after:
                    notice()
                    notice = None
            time.sleep(_LOCK_POLL_SECONDS)
        try:
            yield
        finally:
            if sys.platform == "win32":
                os.lseek(fd, 0, os.SEEK_SET)
                msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(fd, fcntl.LOCK_UN)
    finally:
        os.close(fd)


#: Characters that must never reach a copy-pasteable command raw (w5/887).
_ANY_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]")


def _quoted(path: str) -> str:
    """One shell word for `path`; a control byte is rebuilt by `printf` from its octal escape.

    The hint is replayed from a pipe, where Click strips ANSI sequences from
    what it prints, and on a terminal a raw control would repaint the screen
    (w5/887). `shlex.quote` alone keeps the byte, so the line named another
    path or acted on the terminal. The spelling is plain ASCII.
    """
    if not _ANY_CONTROL.search(path):
        return shlex.quote(path)
    spelled = "".join(
        "".join(f"\\{byte:03o}" for byte in char.encode())
        if _ANY_CONTROL.fullmatch(char)
        else {"\\": "\\\\", "%": "%%"}.get(char, char)
        for char in path
    )
    return f'"$(printf {shlex.quote(spelled)})"'


def shell_path(shown: str) -> str:
    """Quote a path for a copy-pasteable command, leaving a leading `~` for the shell to expand."""
    if shown == "~":
        return shown
    if shown.startswith("~/"):
        return "~/" + _quoted(shown[2:])
    return _quoted(shown)


def bea_command(file: Path) -> str:
    """`bea`, with the `--file` it takes to reach `file` from the working directory.

    The frontend twin of `bea_engine.ledger.text.bea_command`, which this side
    may not import. A remedy printed to be pasted must act on the ledger it is
    about: the empty budget report's bare `bea add custom …` went through cwd
    discovery, so it wrote another folder's `main.bean` or was refused
    (w1/451). The bare form stays when discovery already finds this ledger.
    """
    try:
        cwd = Path.cwd()
    except OSError:
        # A removed working directory (w5/837): the ledger's own path reaches it from anywhere.
        return f"bea --file {_quoted(str(file))}"
    if not os.environ.get("BEA_FILE"):
        found = default_entry(cwd)
        if found is not None and found.resolve() == file.resolve():
            return "bea"
    shown = os.path.relpath(file, cwd) if file.resolve().is_relative_to(cwd.resolve()) else str(file)
    return f"bea --file {_quoted(shown)}"
