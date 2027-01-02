"""Load a ledger with its managed price includes resolved (w1/m29/t003).

One resolution step every load path shares: `check`, `list`, `query`,
`report`, `import`, and write validation all load through here, so no command
sees a different ledger than another. Ledgers without a managed include load
exactly as before — the wrapper detects that case from the include closure
and calls Beancount directly with zero overhead.

Python Beancount resolves includes as filesystem paths, so there is no file
map to overlay onto the way the hosted loader does (ADR 015 section 6).
Instead the wrapper stages a shadow of the include closure beside the
customer's files — the same beside-source staging write validation already
uses, so documents and plugins keep their paths — rewriting each managed
include line to the feed's effective file and loading the staged root. The
customer's files are never touched; entry and error filenames map back to
the originals before anything is returned, while feed entries keep their
cache paths the way hosted entries keep their virtual paths.

Precedence follows ADR 015 section 7 on the feed text: a managed point whose
date and pair collide with a ledger-authored price, directly or reciprocally,
is commented out with its metadata, keeping line numbers stable. The shadowed
count and the dates the engine sees travel in the per-source records for the
status view t004 builds; the effective text is cached per ledger and revision
so the portable export t005 builds reads the same bytes the load parsed.
"""

from __future__ import annotations

import contextlib
import errno
import functools
import glob
import io
import itertools
import json
import operator
import os
import re
import secrets
import stat
import sys
import threading
import time
import traceback
import unicodedata
from collections.abc import Callable, Collection, Iterator, Mapping
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass
from datetime import UTC, date, datetime
from hashlib import sha256
from importlib.util import source_from_cache
from pathlib import Path
from types import FrameType
from typing import TYPE_CHECKING, Any
from urllib.request import OpenerDirector

from bea_engine.managed_price_cache import (
    CACHE_WRITE_PROBLEM,
    PriceFeedBlob,
    PriceFeedHead,
    ResolvedFeed,
    cache_root,
    cache_write_problem,
    due_ask,
    feed_dir,
    freshness,
    latest_price_date,
    open_cache_file,
    resolve_feed,
    write_text_atomic,
)
from bea_engine.managed_prices import (
    DEFAULT_ORIGINS,
    MAX_URLS_PER_LOAD,
    AllowedUrl,
    ManagedPriceBudget,
    is_url_include_target,
    normalize_origin,
    parse_managed_price_url,
)
from bea_engine.paths import expand_path

if TYPE_CHECKING:
    from bea_engine.ledger.write import LedgerSnapshot
    from bea_engine.managed_price_batch import BatchAnswer

ORIGINS_ENV = "MANAGED_PRICE_ORIGINS"
"""Comma-separated origin allowlist, mirroring the hosted variable; empty disables."""

OFFLINE_ENV = "MANAGED_PRICE_OFFLINE"
"""Set to resolve managed includes from the cache only, without fetching."""

STRICT_ENV = "MANAGED_PRICE_STRICT"
"""Set to fail the load on a stale, unavailable or failing managed source."""

# A date is read as Beancount's lexer reads one (`[0-9]{4,}[\-/][0-9]+[\-/][0-9]+`:
# mixed separators, unpadded or extra-digit parts, `02026-12-14`); feed dates
# are always ISO, so normalise before comparing. No blank is needed between the
# date and `price`, or between `price` and the commodity (`2026-12-16price ITOT`,
# `priceITOT`), as the lexer reads them (w31-routine/644).
# The amount is any number expression (`90000 * 1`, `(90000 + 0)`), so it
# runs up to the quote commodity rather than to the first space (w5/378).
# One blank opens it, not a run: the amount's class takes any blanks after
# it, so the scan reads a run of them once.
# A price may be indented: stock and the engines keep it as a Price directive
# (with a syntax error beside it), so it still names the ledger's own price
# and shadows the feed. Only spaces and tabs indent — any other leading
# character fails the lexers, and the line is no price at all.
_LEDGER_COMMODITY = r"[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?"
_LEDGER_PRICE_RE = re.compile(
    rf"^[ \t]*([0-9]{{4,}})[-/]([0-9]+)[-/]([0-9]+)[ \t]*price[ \t]*({_LEDGER_COMMODITY})[ \t]"
    rf"[-+*/(),.0-9 \t]+?({_LEDGER_COMMODITY})(?![A-Za-z0-9'._-])",
    re.MULTILINE,
)
# What Beancount's lexer reads as one token before a line could start: a
# string, which may span lines, and a comment, which may hold a `"`. A
# price-shaped line inside a multi-line note is not a price (w5/378). A line
# the lexer ignores outright — starting `*`, `:`, `#` or a flag character, as
# an org-mode heading does — may hold a `"` too, which opens no string: the
# `12"` in `* Prices for the 12" binder` masked the price below it (w5/476).
_STRING_OR_COMMENT_RE = re.compile(r'"(?:[^"\\]|\\.)*"|;[^\n]*|^[*:#!&?%][^\n]*', re.MULTILINE)
_SHADOWED_LINE = "; shadowed by a ledger-authored price for the same date"
_ALREADY_INCLUDED_LINE = "; managed price feed already included from another file"
_NO_CACHED_REVISION = "no cached revision"
_OVER_LIMIT = (
    f"over the limit of {MAX_URLS_PER_LOAD} managed price sources per ledger load; "
    "remove a managed include to bring the ledger within it"
)
_MAX_FETCHES = 16


@dataclass(frozen=True)
class IncludeRef:
    """One include line that named a managed source, as written."""

    file: str
    line: int
    target: str


@dataclass(frozen=True)
class ManagedSource:
    """Per-source status threaded alongside the load, mirroring the hosted record."""

    url: str
    alias: str
    included_from: tuple[IncludeRef, ...]
    commodity: str | None
    quote: str | None
    source: str | None
    revision: str | None
    etag: str | None
    observed_at: str | None
    latest_price_date: str | None
    fetched_at: str | None
    next_refresh_at: str | None
    freshness: str
    error: str | None
    shadowed_count: int
    effective_dates: tuple[str, ...]
    effective_path: str | None = None
    effective_text: str | None = None


@dataclass(frozen=True)
class LoadedLedger:
    """A load with its managed sources: entries, errors, options, status."""

    entries: list[Any]
    errors: list[Any]
    options: dict[str, Any]
    sources: tuple[ManagedSource, ...] = ()


def collect_ledger_price_pairs(*texts: str) -> set[tuple[str, str, str]]:
    """Every `(date, base, quote)` the ledger's own files declare.

    Text-based like the hosted collector, so both engines shadow the same
    points: a price the ledger declares in any file wins regardless of
    include order.
    """
    pairs: set[tuple[str, str, str]] = set()
    for text in texts:
        # The loader drops a byte-order mark, so a price on line 1 after one
        # is still a price (w5/476).
        text = text.removeprefix("\ufeff")
        # Each string collapses to one character, newlines and all, so none
        # of its lines can be read as the start of a directive.
        directives = _STRING_OR_COMMENT_RE.sub(lambda m: "x" if m.group(0).startswith('"') else m.group(0), text)
        for match in _LEDGER_PRICE_RE.finditer(directives):
            year, month, day, base, quote = match.groups()
            try:
                when = date(int(year), int(month), int(day))
            except (ValueError, OverflowError):
                continue  # Beancount rejects it too; nothing to shadow.
            pairs.add((when.isoformat(), base, quote))
    return pairs


@dataclass(frozen=True)
class EffectiveFeed:
    """A feed with ledger-shadowed points commented out, lines stable."""

    text: str
    shadowed_count: int
    effective_dates: tuple[str, ...]


def apply_ledger_price_precedence(
    text: str, prices: tuple[Any, ...], ledger_pairs: set[tuple[str, str, str]]
) -> EffectiveFeed:
    """Comment out managed points the ledger shadows, directly or reciprocally.

    Shadowed lines become comments with their metadata, so the line count is
    preserved and any diagnostic naming a virtual line still points at the
    right place in the feed revision.
    """
    lines = text.split("\n")
    effective_dates: list[str] = []
    shadowed = 0
    for price in prices:
        if (price.date, price.base, price.quote) in ledger_pairs or (
            price.date,
            price.quote,
            price.base,
        ) in ledger_pairs:
            shadowed += 1
            lines[price.line - 1] = _SHADOWED_LINE
            # Every indented line below belongs to the point: its metadata and
            # any indented comment between them. Stopping at the comment left
            # the metadata after it indented under nothing, an `unexpected
            # INDENT` in every command (w5/477). Blank lines are kept as they are.
            index = price.line
            while index < len(lines) and (not lines[index].strip() or lines[index][0] in " \t"):
                if lines[index].strip():
                    lines[index] = f"; {lines[index].strip()}"
                index += 1
        else:
            effective_dates.append(price.date)
    return EffectiveFeed(
        text=text if shadowed == 0 else "\n".join(lines),
        shadowed_count=shadowed,
        effective_dates=tuple(effective_dates),
    )


def _env_origins() -> tuple[str, ...] | None:
    raw = os.environ.get(ORIGINS_ENV)
    if raw is None:
        return None
    normalized = (normalize_origin(entry) for entry in raw.split(",") if entry.strip())
    return tuple(dict.fromkeys(origin for origin in normalized if origin is not None))


def _ignored_origins() -> str:
    """Why the environment's allowlist is empty, when every entry it names was ignored, or "".

    An entry that is not an http(s) URL is dropped, and with none left the
    load said "managed price includes are disabled", the words for an empty
    variable: `MANAGED_PRICE_ORIGINS=beancount.io` never said its entry was
    the problem (w5/633).
    """
    raw = os.environ.get(ORIGINS_ENV) or ""
    entries = [entry.strip() for entry in raw.split(",") if entry.strip()]
    if not entries or any(normalize_origin(entry) is not None for entry in entries):
        return ""
    if len(entries) == 1:
        return f"{ORIGINS_ENV} entry {entries[0]!r} is not an http(s) origin and was ignored; no origins remain"
    names = ", ".join(repr(entry) for entry in entries)
    return f"{ORIGINS_ENV} entries {names} are not http(s) origins and were ignored; no origins remain"


def _allowed_origins(origins: tuple[str, ...] | None) -> tuple[str, ...]:
    """The managed-price origins a load allows: the argument, else the environment, else the defaults."""
    allowed = _env_origins() if origins is None else origins
    return DEFAULT_ORIGINS if allowed is None else allowed


def _env_flag(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in {"1", "true", "yes", "on"}


def _iso(moment: float | None) -> str | None:
    if moment is None:
        return None
    return datetime.fromtimestamp(moment, UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _holds(path: Path, text: str) -> bool:
    """Whether `path` already holds exactly `text` (unreadable reads as no)."""
    try:
        with open_cache_file(path) as stream:
            held: str = stream.read()
        return held == text
    except (OSError, ValueError):
        return False


def _remap(value: str, staged: dict[str, str]) -> str:
    return staged.get(value, value)


def load_with_sources(
    entry: Path,
    *,
    offline: bool | None = None,
    strict: bool | None = None,
    origins: tuple[str, ...] | None = None,
    root: Path | None = None,
    now: float | None = None,
    opener: OpenerDirector | None = None,
    snapshot: LedgerSnapshot | None = None,
) -> LoadedLedger:
    """Load `entry` with managed price includes resolved, plus per-source status.

    Flags default from the `MANAGED_PRICE_*` environment; explicit arguments
    win. Without a managed include this is a plain Beancount load. Strict
    mode raises naming any stale, unavailable or failing source; offline mode never
    fetches. A write snapshot may supply an absent included destination as an
    empty staged file, so reads and validation never need to create it.
    """
    from bea_engine import stopping

    # Beancount's parser swallows the exception a signal handler raises, so a
    # termination signal during the load exits at once instead (w1/074).
    with stopping.loading():
        loaded = _load_with_sources(
            entry,
            offline=offline,
            strict=strict,
            origins=origins,
            root=root,
            now=now,
            opener=opener,
            snapshot=snapshot,
        )
    # A terminating plugin did not finish the transformation pipeline. Refuse
    # even an allow-errors read/write, after staged locations map back, rather
    # than loading and running that user code again during write validation.
    from bea_engine.protocol import PluginExited
    from bea_engine.query import format_error

    exited = [error for error in loaded.errors if is_plugin_exit(error)]
    if exited:
        raise PluginExited(
            f"{entry}: {len(exited)} plugin(s) terminated while loading.",
            details=[format_error(error, ledger_file=entry) for error in exited],
            errors=exited,
        )
    return loaded


@contextmanager
def _naming_undecryptable(snapshot: LedgerSnapshot) -> Iterator[None]:
    """A load that gpg could not finish refused by the encrypted member it failed on (w1/504).

    Any other OSError, or one raised while every encrypted member decrypts,
    is the load's own and passes through unchanged.
    """
    try:
        yield
    except OSError:
        snapshot.refuse_undecryptable()
        raise


def _resolve_feeds(
    sources: list[_PendingSource],
    *,
    root: Path,
    offline: bool,
    strict: bool,
    now: float,
    opener: OpenerDirector | None,
) -> dict[str, ResolvedFeed]:
    """Each source resolved, the fetches running side by side.

    One after another, each source's fetch timeout added up: during a price
    service outage a ledger with six feeds stalled every command for half a
    minute, where the hosted ledger resolves them together (w5/642). The due
    ones are asked for in batches first, and only what a batch leaves
    unanswered takes a request of its own. Each feed has its own cache directory, so nothing they write is shared. In
    strict mode the first source in include order that fails is the one
    reported, as before.
    """
    from concurrent.futures import ThreadPoolExecutor

    from bea_engine.managed_price_batch import fetch_batches
    from bea_engine.managed_prices import price_opener

    answers: dict[str, BatchAnswer] = {}

    def resolve(source: _PendingSource) -> ResolvedFeed:
        return resolve_feed(
            source.url,
            source.alias,
            answer=answers.get(source.url),
            root=root,
            offline=offline,
            strict=strict,
            now=now,
            opener=opener,
        )

    if offline or len(sources) < 2:
        return {source.url: resolve(source) for source in sources}
    # One opener for all: each new one reads the system's certificates again,
    # which took most of the time of several hundred fetches.
    opener = opener or price_opener()
    asks = [due_ask(source.url, source.alias, root=root, now=now) for source in sources]
    answers.update(fetch_batches([ask for ask in asks if ask is not None], opener=opener))
    workers = min(len(sources), _MAX_FETCHES)
    with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="managed-price-source") as pool:
        futures = [(source.url, pool.submit(resolve, source)) for source in sources]
        return {url: future.result() for url, future in futures}


def _load_with_sources(
    entry: Path,
    *,
    offline: bool | None,
    strict: bool | None,
    origins: tuple[str, ...] | None,
    root: Path | None,
    now: float | None,
    opener: OpenerDirector | None,
    snapshot: LedgerSnapshot | None,
) -> LoadedLedger:
    from beancount import loader
    from beancount.loader import LoadError

    from bea_engine.ledger.text import is_encrypted_member
    from bea_engine.ledger.write import (
        LedgerSnapshot,
        is_candidate_file,
        keep_load_cache_private,
        refuse_cache_over_ledger,
    )
    from bea_engine.protocol import LedgerError, StagingFailed

    keep_load_cache_private()
    _record_plugin_configs(loader)
    _book_past_unbookable()
    _pad_past_valueless_customs()
    _load_encrypted_root_by_name()

    at = time.time() if now is None else now
    want_offline = _env_flag(OFFLINE_ENV) if offline is None else offline
    want_strict = _env_flag(STRICT_ENV) if strict is None else strict
    allowed_origins = _allowed_origins(origins)
    cache = root or cache_root()

    snapshot = snapshot or LedgerSnapshot.capture(entry)
    refuse_cache_over_ledger(entry, snapshot.contents, snapshot.patterns)
    refused: dict[str, str] = {}
    managed = _collect_managed(snapshot, allowed_origins, refused)
    duplicates = _duplicate_members(snapshot)
    if (
        not managed
        and not refused
        and not duplicates
        and not snapshot.strays
        and all(state is not None for state in snapshot.stats.values())
    ):
        with _naming_undecryptable(snapshot):
            entries, errors, options = _load_fresh(entry, snapshot)
        _refuse_undecodable(errors, snapshot)
        return LoadedLedger(list(entries), list(errors), dict(options), ())

    # A source past the per-load cap is never fetched, and it is not dropped
    # either: left as written, Beancount read the URL as a file glob that
    # "does not match any files" at `<load>:0`, and `price export` judged the
    # ledger from the ones it had loaded (w5/190). It resolves as an
    # unavailable source whose cause is the limit, so the load error, `price
    # status` and the export all name it.
    budget = ManagedPriceBudget(limit=MAX_URLS_PER_LOAD)
    pending = managed
    claimed = [source for source in pending if budget.claim(source.url)]
    fetched = _resolve_feeds(claimed, root=cache, offline=want_offline, strict=want_strict, now=at, opener=opener)
    if want_strict and len(claimed) < len(pending):
        # The sources past the cap follow every claimed one, as they did when resolved in turn.
        over = next(source for source in pending if source.url not in fetched)
        raise LedgerError(f"managed price source {over.url} is unavailable in strict mode: {_OVER_LIMIT}.")
    over_limit = PriceFeedHead(revision=None, next_refresh_at=0.0, last_error=_OVER_LIMIT)
    resolved: dict[str, ResolvedFeed] = {
        source.url: fetched.get(source.url) or ResolvedFeed(blob=None, head=over_limit) for source in pending
    }
    blobs = {url: result.blob for url, result in resolved.items() if result.blob is not None}
    texts = [content.decode("utf-8", errors="replace") for content in snapshot.contents.values()]
    pairs = collect_ledger_price_pairs(*texts) if blobs else set()
    ledger_key = sha256(str(entry.resolve()).encode("utf-8")).hexdigest()[:16]
    # A staged write candidate is a fresh random file every time; caching its
    # effective text would leave one more full feed copy per write or preview.
    ephemeral = want_offline or is_candidate_file(entry)

    primary: set[tuple[str, int]] = set()
    for source in pending:
        if source.includes:
            first = source.includes[0]
            primary.add((first.file, first.line))

    cache_problems: dict[str, str] = {}
    with ExitStack() as stack:
        # Each feed's effective text is cached per (revision, ledger) so export
        # reads what the load parsed. Offline loads write nothing to the cache
        # (ADR 015 section 8), staged write candidates are not ledgers worth a
        # cache entry, and an unwritable cache degrades, so each of these stages
        # the text beside the ledger for this load only; its entries still
        # carry the cache path, like every other feed entry.
        effective: dict[str, tuple[PriceFeedBlob, EffectiveFeed, Path]] = {}
        staged_feeds: dict[str, str] = {}
        for url, blob in blobs.items():
            precedence = apply_ledger_price_precedence(blob.text, blob.feed.prices, pairs)
            path = feed_dir(url, cache) / f"{blob.revision}.effective.{ledger_key}.beancount"
            if not _holds(path, precedence.text):
                problem: str | None = None
                if not ephemeral:
                    try:
                        # Atomic: a concurrent load may be parsing this very file.
                        write_text_atomic(path, precedence.text)
                    except OSError as error:
                        problem = cache_write_problem(error, path)
                if ephemeral or problem is not None:
                    if problem is not None:
                        cache_problems[url] = problem
                    stand_in = stack.enter_context(_shadow(snapshot.root, precedence.text, entry, managed))
                    staged_feeds[str(stand_in)] = str(path)
                    effective[url] = (blob, precedence, stand_in)
                    continue
            effective[url] = (blob, precedence, path)

        # The load itself is the slow part, and its staged root is a fresh
        # random name every time, so Beancount's own cache never answered a
        # ledger with a managed include: every read re-parsed it (w5/576).
        # Decrypted entries are cached by neither (w1/506).
        encrypted = _holds_encrypted_member(snapshot)
        load_cache = None if is_candidate_file(entry) or encrypted else _managed_cache_file(entry)
        fingerprint = (
            _managed_fingerprint(snapshot, resolved, effective, staged_feeds, refused, primary) if load_cache else ""
        )
        cached = _cached_managed_load(load_cache, fingerprint) if load_cache is not None else None
        if cached is not None:
            entries, errors, remapped_options = cached
        else:
            started = time.time()
            # The day the plugins run on: a load that crosses midnight keeps the earlier one.
            day = date.today().isoformat()
            # An encrypted member stays where it is: Beancount decrypts a file
            # by its name, so a `.bea-*.tmp` copy of it was parsed as
            # ciphertext and its entries were lost (w1/505). Its includes are
            # rewritten in memory instead (w1/512).
            staged = {
                path: stack.enter_context(_shadow(path, "", entry, managed))
                for path in snapshot.contents
                if not is_encrypted_member(path)
            }
            held: dict[Path, str] = {}
            unavailable: list[Any] = []
            for path, original in snapshot.contents.items():
                if path not in staged:
                    from bea_engine.ledger.reader import loaded_text

                    if loaded_text(path) is None:
                        # gpg cannot decrypt it: the load is refused naming it (w1/504).
                        continue
                    original = snapshot.source(path)
                content = _rewrite_includes(
                    original,
                    path,
                    snapshot.patterns,
                    staged,
                    pending,
                    resolved,
                    effective,
                    primary,
                    # A file reached again under another name is never loaded,
                    # so what its own lines would report is not reported.
                    [] if path in duplicates else unavailable,
                    LoadError,
                    stack,
                    refused,
                    duplicates,
                    snapshot.strays,
                )
                if path not in staged:
                    held[path] = content.decode("utf-8")
                    continue
                try:
                    staged[path].write_bytes(content)
                except OSError as exc:
                    if is_candidate_file(entry):
                        raise StagingFailed(
                            f"Cannot write a staged copy of {path.name} in {path.parent} "
                            f"({exc.strerror or type(exc).__name__}); nothing was written."
                        ) from exc
                    raise StagingFailed(
                        _staging_refused(entry, path.parent, managed, _cause(exc), "Free space there")
                    ) from exc
            if held:
                from bea_engine.ledger.reader import staged_plaintext

                stack.enter_context(staged_plaintext(held))
            with _naming_undecryptable(snapshot), _uncached(entry) if encrypted else contextlib.nullcontext():
                entries, errors, options = loader.load_file(str(staged.get(snapshot.root, snapshot.root)))
            back = {str(staged_path): str(original) for original, staged_path in staged.items()}
            back.update(staged_feeds)
            entries = [_remap_entry(entry, back) for entry in entries]
            errors = [_remap_error(error, back) for error in errors]
            _refuse_undecodable(errors, snapshot)
            errors.extend(unavailable)
            remapped_options = dict(options)
            if isinstance(remapped_options.get("filename"), str):
                remapped_options["filename"] = _remap(remapped_options["filename"], back)
            if isinstance(remapped_options.get("include"), list):
                remapped_options["include"] = [_remap(str(item), back) for item in remapped_options["include"]]
            if remapped_options.get(HELD_BACK_KEY):
                remapped_options[HELD_BACK_KEY] = [
                    (plugin, _remap_entry(entry, back)) for plugin, entry in remapped_options[HELD_BACK_KEY]
                ]
            if remapped_options.get(REWRITTEN_KEY):
                remapped_options[REWRITTEN_KEY] = [
                    _remap_entry(entry, back) for entry in remapped_options[REWRITTEN_KEY]
                ]
            if load_cache is not None and time.time() - started >= loader.PICKLE_CACHE_THRESHOLD:
                _store_managed_load(load_cache, fingerprint, snapshot, entries, errors, remapped_options, day)

    for url, result in resolved.items():
        if result.head.last_error and result.head.last_error.startswith(CACHE_WRITE_PROBLEM):
            cache_problems.setdefault(url, result.head.last_error)
    for problem in sorted(set(cache_problems.values())):
        print(f"warning: {problem}; managed prices still load, but nothing was cached.", file=sys.stderr)

    sources: list[ManagedSource] = []
    for source in pending:
        result = resolved[source.url]
        serving = result.blob
        item = effective.get(source.url)
        applied = item[1] if item else None
        feed_path = item[2] if item else None
        sources.append(
            ManagedSource(
                url=source.url,
                alias=source.alias,
                included_from=tuple(source.includes),
                commodity=serving.feed.commodity if serving else None,
                quote=serving.feed.quote if serving else None,
                source=serving.feed.source if serving else None,
                revision=serving.revision if serving else None,
                etag=serving.etag if serving else None,
                observed_at=serving.feed.latest_observed_at if serving else None,
                latest_price_date=latest_price_date(serving.feed) if serving else None,
                fetched_at=_iso(serving.fetched_at) if serving else None,
                # A zero window is the "never fetched / refresh now" sentinel,
                # not a moment: report no scheduled refresh rather than 1970.
                next_refresh_at=_iso(result.head.next_refresh_at) if result.head.next_refresh_at > 0 else None,
                freshness=freshness(serving, at),
                # The same cause the load's unavailable-include error names.
                error=result.head.last_error
                or cache_problems.get(source.url)
                or (None if serving else _NO_CACHED_REVISION),
                shadowed_count=applied.shadowed_count if applied else 0,
                effective_dates=applied.effective_dates if applied else (),
                effective_path=_remap(str(feed_path), staged_feeds) if feed_path else None,
                effective_text=applied.text if applied else None,
            )
        )
    return LoadedLedger(entries, errors, remapped_options, tuple(sources))


#: Bumped when what a managed load returns or records changes shape, so no older
#: cache answers: one recorded no files its plugins read (w1/497), one no day
#: (w1/498), one no plugin code outside the ledger's folder and no Python file a
#: plugin read by path (w1/499, w1/500), one no written form of the directives
#: its plugins replaced (w1/509), one none of those they edited in place
#: (w1/714), one a plugin's error without the fields it lacked (w1/715), one no
#: word of which plugin returned each error (w1/716), one no written form of a
#: directive a plugin left several entries for (w1/721).
_MANAGED_CACHE_FORMAT = 13


def _managed_cache_file(entry: Path) -> Path | None:
    """Where a managed-include load of `entry` keeps its cache, beside Beancount's own; None when caching is off."""
    from beancount import loader

    from bea_engine.ledger.write import pickle_cache_of

    if not loader.PICKLE_CACHE_FILENAME:
        return None
    path = _managed_cache_path(pickle_cache_of(entry))
    if os.getenv("BEANCOUNT_DISABLE_LOAD_CACHE") is not None:
        # Mirror the loader's delete_cache_function: bypass the cache and
        # remove the stale file, so the next read cannot serve it (w5/776).
        try:
            path.unlink(missing_ok=True)
        except OSError:
            pass
        return None
    return path


def _managed_cache_path(cache: Path) -> Path:
    """The managed-load cache that sits beside the ledger's own load cache `cache`."""
    return Path(f"{cache}.managed")


def _managed_fingerprint(
    snapshot: LedgerSnapshot,
    resolved: dict[str, ResolvedFeed],
    effective: dict[str, tuple[PriceFeedBlob, EffectiveFeed, Path]],
    staged_feeds: dict[str, str],
    refused: dict[str, str],
    primary: set[tuple[str, int]],
) -> str:
    """Everything a managed load's answer depends on that can change between reads.

    The ledger's files by their captured stats, each feed by the revision it
    served and the cause of any failure, and the effective text each one
    contributed. A refreshed feed or an edited file changes it.
    """
    from importlib.metadata import PackageNotFoundError
    from importlib.metadata import version as installed

    try:
        beancount = installed("beancount")
    except PackageNotFoundError:
        beancount = None
    stats = sorted(
        [str(path), None if status is None else [status.st_dev, status.st_ino, status.st_mtime_ns, status.st_size]]
        for path, status in snapshot.stats.items()
    )
    feeds = sorted(
        [url, result.blob.revision if result.blob else None, result.head.last_error] for url, result in resolved.items()
    )
    # An offline load stages a feed's text under a fresh name, which its
    # entries are remapped from; the name they carry is what counts.
    texts = sorted(
        [url, _remap(str(path), staged_feeds), sha256(applied.text.encode("utf-8")).hexdigest()]
        for url, (_, applied, path) in effective.items()
    )
    record = {
        "format": _MANAGED_CACHE_FORMAT,
        "beancount": beancount,
        "stats": stats,
        "feeds": feeds,
        "effective": texts,
        "refused": sorted(refused.items()),
        "primary": sorted(primary),
        # A stray file left out of the load is no member, so its appearing
        # or going is in no stat above (w1/423).
        "strays": sorted([pattern, [str(path) for path in paths]] for pattern, paths in snapshot.strays.items()),
    }
    return sha256(json.dumps(record, sort_keys=True).encode("utf-8")).hexdigest()


def _cached_managed_load(cache: Path, fingerprint: str) -> tuple[list[Any], list[Any], dict[str, Any]] | None:
    """The cached answer of an identical managed load, or None when it no longer holds.

    It holds only for the same fingerprint, the same local day (w1/498),
    plugins that still resolve to the same files (w5/326) and read the same
    files (w1/497), and documents that are where the load found them (w5/116):
    the same guards `_load_fresh` applies to Beancount's own cache.
    """
    import pickle

    try:
        with open_cache_file(cache, "rb") as stream:
            stored = pickle.load(stream)
    except Exception:  # noqa: BLE001 - a missing, partial or foreign cache is a miss
        return None
    if not isinstance(stored, dict) or stored.get("fingerprint") != fingerprint:
        return None
    plugins = stored.get("plugins") or {}
    if _loaded_another_day(plugins):
        return None
    if plugins.get("modules") != _plugin_fingerprint(plugins.get("names", []), plugins.get("pythonpath", [])):
        return None
    if _files_changed(plugins.get("helpers")) or _files_changed(plugins.get("reads")):
        return None
    entries, errors, options = stored["result"]
    if _documents_moved(entries, errors, options):
        return None
    return list(entries), list(errors), dict(options)


def _store_managed_load(
    cache: Path,
    fingerprint: str,
    snapshot: LedgerSnapshot,
    entries: list[Any],
    errors: list[Any],
    options: dict[str, Any],
    day: str,
) -> None:
    """Keep a slow managed load for the next identical read, private and replaced atomically.

    Not kept when a file changed while it loaded (w5/218), or when an error is
    a type a plugin defined, which a later process may not unpickle. The
    record carries the `day` the load ran on, so a plugin whose output depends
    on today's date (`fava.plugins.amortize_over`) loads again on the next
    day, as Beancount's own cache does (w5/782); without it, check said valid
    on yesterday's rows and every write was refused (w1/498).
    """
    import pickle
    import tempfile

    if _changed_since(snapshot) or _plugin_defined(errors):
        return
    names = sorted({str(name) for name, _config in options.get("plugin") or ()})
    paths = [str(directory) for directory in options.get("pythonpath") or ()]
    plugins = {
        "names": names,
        "pythonpath": paths,
        "modules": _plugin_fingerprint(names, paths),
        "helpers": _helper_fingerprint(),
        "reads": _PLUGIN_READS.record(options),
        "date": day,
    }
    try:
        payload = pickle.dumps({"fingerprint": fingerprint, "plugins": plugins, "result": (entries, errors, options)})
        cache.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        handle, temporary = tempfile.mkstemp(prefix=f".{cache.name}.", dir=cache.parent)
        with os.fdopen(handle, "wb") as stream:
            stream.write(payload)
        os.replace(temporary, cache)
    except Exception:  # noqa: BLE001 - a cache that cannot be written is only a slower next read
        with contextlib.suppress(OSError, UnboundLocalError):
            os.unlink(temporary)


def _refuse_undecodable(errors: list[Any], snapshot: LedgerSnapshot) -> None:
    """Refuse a load whose error is a file that is not UTF-8, naming path, offset and remedy.

    The parser reports a string it cannot decode as an ordinary error at a
    line — `UnicodeDecodeError: 'utf-8' codec can't decode byte 0xe9 in
    position 3` — so every read counted it among the ledger's errors and
    suggested `--allow-errors`, while `format` and `add` named the file, the
    byte and the fix (w5/278). Only a load that already holds that error is
    refused: bytes outside UTF-8 in a comment parse as they always did.

    A file saved as UTF-16 holds no string the parser fails to decode: its
    byte-order mark and the NUL beside every ASCII character lex as an
    `Invalid token` per token, and `--allow-errors` answered past them with
    the file's entries gone (w1/420). So a file with any error is refused
    too when it is not UTF-8 and carries NUL bytes or a wide byte-order mark,
    or when its bytes prove UTF-16 even though they decode.
    """
    from bea_engine.ledger.text import is_encrypted_member, undecodable_message, wide_encoding
    from bea_engine.protocol import UndecodableLedger

    contents = {os.path.normpath(path): content for path, content in snapshot.contents.items()}
    # Each file with an error, and whether the parser failed to decode a string in it.
    erring: dict[str, bool] = {}
    for error in errors:
        source = getattr(error, "source", None)
        if isinstance(source, dict):
            name = os.path.normpath(str(source.get("filename")))
            codec = str(getattr(error, "message", "")).startswith("UnicodeDecodeError:")
            erring[name] = erring.get(name, False) or codec
    for name, codec in erring.items():
        if is_encrypted_member(name):
            # The loader parsed its decrypted text, so an error there — a
            # failing assertion, a second close — is no decoding problem of
            # the ciphertext, and re-saving it as UTF-8 would store the
            # secrets in plaintext (w1/503).
            continue
        content = contents.get(name, b"")
        wide = wide_encoding(content)
        if not codec and wide is None and b"\x00" not in content:
            continue
        message = undecodable_message(name, content)
        if message is not None:
            raise UndecodableLedger(message, path=name)


#: Source-meta key naming the config of the `plugin` directive whose run or
#: import failed. The loader reports every plugin failure against `<load>:0`
#: by name alone, so two directives naming one plugin with different configs
#: could not be told apart (w1/101).
PLUGIN_CONFIG_KEY = "__bea_plugin_config__"
PLUGIN_EXIT_KEY = "__bea_plugin_exit__"


def _record_plugin_configs(loader: Any) -> None:
    """Record failing plugin configs and turn plugin exits into load errors.

    The loader builds those errors inside `run_transformations`, where the
    config is the `plugin_config` local. For the duration of that call only,
    `loader.LoadError` is a subclass that copies the local from the
    constructing frame into the error's source meta. Swapping it back
    afterwards keeps every pickle — Beancount's load cache — resolving the
    plain `LoadError`, so upstream tools can still read the cache.
    """
    if getattr(loader.run_transformations, "_bea_records_plugin_config", False):
        return
    _complete_errors(loader)
    base = loader.LoadError
    original = loader.run_transformations

    class _PluginAwareLoadError(base):  # type: ignore[misc,valid-type]
        def __new__(cls, source: Any, message: str, entry: Any = None) -> Any:
            caller = sys._getframe(1)
            if caller.f_code is original.__code__ and "plugin_config" in caller.f_locals:
                source = {**source, PLUGIN_CONFIG_KEY: caller.f_locals["plugin_config"]}
            return super().__new__(cls, source, message, entry)

        def __reduce__(self) -> Any:
            return (base, tuple(self))

    def run_transformations(*args: Any, **kwargs: Any) -> Any:
        from bea_engine import stopping
        from bea_engine.protocol import capturing

        loader.LoadError = _PluginAwareLoadError
        logs = io.StringIO()
        failed = False
        held_back = _HeldBack.watch(original, args, kwargs)
        if held_back is not None:
            args, kwargs = held_back.args, held_back.kwargs
        try:
            with capturing(logs), _PLUGIN_READS.watching(kwargs.get("options_map", args[2] if len(args) > 2 else None)):
                try:
                    result = original(*args, **kwargs)
                    if held_back is not None:
                        held_back.finish(result[0])
                    return result
                except SystemExit as exc:
                    # Signals still stop the process. Only an exit raised by
                    # user plugin code is a failed load rather than our status.
                    stopping.check()
                    current = exc.__traceback__
                    while current is not None and current.tb_frame.f_code is not original.__code__:
                        current = current.tb_next
                    if current is None or "plugin_name" not in current.tb_frame.f_locals:
                        raise
                    state = current.tb_frame.f_locals
                    called = current.tb_next
                    importing = (
                        called is not None
                        and called.tb_frame.f_globals.get("__name__") == "importlib"
                        and called.tb_frame.f_code.co_name == "import_module"
                    )
                    formatted = traceback.format_exc().replace("\n", "\n  ")
                    failed = True
            # Captured descriptors have been drained on leaving the context.
            printed = logs.getvalue().strip()
            if printed:
                formatted += "\n  Plugin output:\n  " + printed.replace("\n", "\n  ")
            source = {
                "filename": "<load>",
                "lineno": 0,
                PLUGIN_CONFIG_KEY: state.get("plugin_config"),
                PLUGIN_EXIT_KEY: True,
            }
            kind = "importing" if importing else "applying plugin"
            error = base(source, f'Error {kind} "{state["plugin_name"]}": {formatted}')
            return state["entries"], [*state["errors"], error]
        finally:
            loader.LoadError = base
            if not failed and logs.getvalue():
                # Successful and ordinary-exception loads keep their output.
                print(logs.getvalue(), file=sys.stderr, end="")

    run_transformations._bea_records_plugin_config = True  # type: ignore[attr-defined]
    loader.run_transformations = run_transformations


#: Source-meta key of an error `_completed` gave the fields it lacked. It holds
#: the `type` name the error had, the forms stock `bean-check` could not have
#: printed it in (`unprinted`), and whether it or its entry was `located` at a line.
COMPLETED_KEY = "__bea_completed__"


def _complete_errors(loader: Any) -> None:
    """Have every load return errors that hold a `source`, a `message` and an `entry` (w1/715).

    Beancount asks a plugin for errors with those three fields and checks
    none of them, so a short plugin of one's own leaves one out, passes None
    for a problem that belongs to no line, or returns plain strings. Stock
    `bean-check` ends in a traceback on such an error, which hid the message
    and every error after it, and each write failed with an `AttributeError`.
    `loader._load` is what every load runs behind its cache, so completed
    here an error is whole for every reader, a cached load's included. One
    with its three fields is returned as it is.

    Whose an error is comes from the loader's log of each plugin's time, the
    one call it makes between plugins: how many errors there were by then. The
    options of a load that keeps a record of its plugins say it for every
    error (`RETURNED_KEY`, w1/716).
    """
    if getattr(loader._load, "_bea_completes_errors", False):
        return
    original = loader._load
    transforming = loader.run_transformations.__code__

    def _load(sources: Any, log_timings: Any = None, *args: Any, **kwargs: Any) -> Any:
        passthrough = getattr(log_timings, "write", log_timings)
        reported: list[tuple[str, Any, int, int]] = []

        def counting(message: str) -> None:
            frame: FrameType | None = sys._getframe(1)
            # Not past this load: a plugin can load a ledger of its own.
            while frame is not None and frame.f_code not in (transforming, original.__code__):
                frame = frame.f_back
            names = frame.f_locals if frame is not None and frame.f_code is transforming else {}
            if "plugin_name" in names and isinstance(names.get("errors"), list):
                # The first run starts after what parsing and booking reported, which is no plugin's.
                first = reported[-1][3] if reported else len(names.get("parse_errors") or ())
                name, config = str(names["plugin_name"]), names.get("plugin_config")
                reported.append((name, config, first, len(names["errors"])))
            if callable(passthrough):
                passthrough(message)

        entries, errors, options = original(sources, counting, *args, **kwargs)
        # An entry whose own fields a plugin broke stops Beancount's printer too.
        returned = reported[-1][3] if reported and options.get("plugin") else 0
        lacking = [
            index
            for index, error in enumerate(errors)
            if not _has_three_fields(error) or (index < returned and not _prints(error))
        ]
        if lacking:
            from bea_engine.query import plugin_directive

            directive = functools.cache(functools.partial(plugin_directive, options.get("filename")))
            for index in lacking:
                run = next(((name, config) for name, config, _, end in reported if index < end), None)
                errors[index] = _completed(errors[index], run, directive)
        if getattr(loader.run_transformations, "_bea_records_plugin_config", False):
            # Beancount's own pads, documents and balances run as plugins too.
            runs = [
                (name, first, end)
                for name, _, first, end in reported
                if first < end and not name.startswith("beancount.ops.")
            ]
            if runs:
                options[RETURNED_KEY] = runs
        return entries, errors, options

    _load._bea_completes_errors = True  # type: ignore[attr-defined]
    loader._load = _load


#: Options key saying which of the ledger's plugins returned which of a load's errors, each run as
#: `(plugin, first, end)`: positions in the error list the loader answers (w1/716).
RETURNED_KEY = "bea_returned_errors"


def returning_plugins(errors: list[Any], options: Mapping[str, Any]) -> dict[int, str]:
    """The plugin of the ledger that returned each error, by the error's `id`; `errors` is in the load's order.

    An error of the parser, of booking or of Beancount's own checks has none,
    nor has the loader's report of a plugin that failed, which names it.
    """
    from bea_engine.query import is_plugin_failure

    return {
        id(error): name
        for name, first, end in options.get(RETURNED_KEY) or ()
        for error in errors[first:end]
        if not is_plugin_failure(error)
    }


def _has_three_fields(error: Any) -> bool:
    """Whether an error is what Beancount asks a plugin for: a source with a file and a line, a text, an entry."""
    try:
        source = error.source
        return (
            isinstance(source, dict)
            and isinstance(source.get("filename"), str)
            and isinstance(source.get("lineno"), int)
            and isinstance(error.message, str)
            and _is_entry(error.entry)
        )
    except Exception:  # noqa: BLE001 - a plugin can return anything
        return False


def _is_entry(value: Any) -> bool:
    """Whether a value is what an error's `entry` holds: None, a directive or a list of them."""
    from beancount.core.data import ALL_DIRECTIVES

    return value is None or all(
        isinstance(entry, ALL_DIRECTIVES) for entry in (value if isinstance(value, list) else [value])
    )


def _completed(error: Any, run: tuple[str, Any] | None, directive: Callable[..., tuple[str, int] | None]) -> Any:
    """The error with the fields it lacks filled in from what it does hold, as the loader's own `LoadError`.

    Its line is its source's, or that of the entry it names. An error with
    neither names the plugin that returned it, when the load knows it (`run`,
    its name and config), at the plugin's own `directive`.
    """
    from beancount.loader import LoadError

    given = LoadError(*error) if type(error) is tuple and len(error) in (2, 3) else error
    source, message, entry = (_field(given, name) for name in ("source", "message", "entry"))
    if entry is None and _is_entry(given):
        entry = given
    if type(entry) is tuple:
        entry = list(entry)
    first = entry[0] if isinstance(entry, list) and entry else entry
    filename, lineno = _location(source, _field(source, "meta"), _field(first, "meta"))
    located = bool(filename) and lineno > 0
    text = _error_text(given, message)
    if not located and run is not None:
        text = f'Plugin "{run[0]}" reports: {text}'
        if not filename and not lineno:
            filename, lineno = directive(*run) or ("", 0)
    unprinted = [form for form, prints in (("text", _prints), ("json", _dumps)) if not prints(error)]
    noted = {"type": type(error).__name__, "unprinted": unprinted, "located": located}
    completed = {"filename": filename or "<ledger>", "lineno": lineno, COMPLETED_KEY: noted}
    whole = LoadError(completed, text, entry if _is_entry(entry) else None)
    return whole if _prints(whole) else whole._replace(entry=None)


def _field(holder: Any, name: str) -> Any:
    """A field of whatever a plugin returned, by attribute or by key; None when it has none."""
    try:
        return holder.get(name) if isinstance(holder, Mapping) else getattr(holder, name, None)
    except Exception:  # noqa: BLE001 - a plugin can return anything
        return None


def _location(*places: Any) -> tuple[str, int]:
    """The first file and line one of `places` gives, else the file or the line alone, else neither."""
    found = [(_field(place, "filename"), _field(place, "lineno")) for place in places if isinstance(place, Mapping)]
    known = [
        (filename if isinstance(filename, str) else "", lineno if isinstance(lineno, int) else 0)
        for filename, lineno in found
    ]
    whole = (place for place in known if place[0] and place[1] > 0)
    return next(whole, next((place for place in known if any(place)), ("", 0)))


def _error_text(error: Any, message: Any) -> str:
    """What an error says, or what it is when it says nothing."""
    if message is None and isinstance(error, (str, BaseException)):
        message = error
    text = "" if message is None else _rendered(str, message)
    if text.strip():
        return text
    return f"an error with no message: {_rendered(_shown, error) or type(error).__name__}"


def _shown(error: Any) -> str:
    """An object as Python shows it, without the entry it is or names, whose line the error states."""
    names = getattr(error, "_fields", None)
    if names is None:
        return repr(error)
    if _is_entry(error):
        return type(error).__name__
    said = [f"{name}={getattr(error, name)!r}" for name in names if name not in ("source", "entry", "meta")]
    return f"{type(error).__name__}({', '.join(said)})"


def _rendered(render: Callable[[Any], str], value: Any) -> str:
    """`render(value)`, empty when it raises, without the memory address a default `repr` states.

    The address differs between two loads, so an error the ledger already had
    would read as one the write adds.
    """
    try:
        text = str(render(value))
    except Exception:  # noqa: BLE001 - a plugin can return anything
        return ""
    return text if isinstance(value, str) else re.sub(r" at 0x[0-9A-Fa-f]+", "", text)


def _dumps(error: Any) -> bool:
    """Whether `bean-check --json`, which reads an error's source and message, gets through this one."""
    try:
        source = error.source or {}
        json.dumps([error.message, source.get("filename"), source.get("lineno")])
    except Exception:  # noqa: BLE001 - whatever it raises, bean-check raises too
        return False
    return True


def _prints(error: Any) -> bool:
    """Whether Beancount's own printer, which `bean-check` hands every error, gets through this one."""
    from beancount.parser import printer

    try:
        printer.format_error(error)  # type: ignore[no-untyped-call]
    except Exception:  # noqa: BLE001 - whatever it raises, bean-check raises too
        return False
    return True


def completion(error: Any) -> dict[str, Any] | None:
    """What `_completed` noted about an error it completed; None for an error as the load returned it."""
    source = getattr(error, "source", None)
    return source.get(COMPLETED_KEY) if isinstance(source, dict) else None


def unprinted_by_bean_check(error: Any) -> list[str]:
    """The forms, `text` and `json`, in which stock `bean-check` ends in a traceback on a load's error."""
    noted = completion(error)
    if noted is None:
        return [] if _prints(error) else ["text"]
    return list(noted["unprinted"])


#: Options key listing the written directives a load's plugins left out, each
#: as `(plugin, directive)`: the plugin that dropped it last and the directive
#: as booking handed it to the plugins (w1/479).
HELD_BACK_KEY = "bea_held_back"

#: Options key listing the written directives a load's plugins edited at their
#: own location and date, each as booking handed it to the plugins: whether the
#: plugin returned an edited copy (w1/509) or changed the directive it was
#: given (w1/714), the loaded one is not what the line writes. A directive that
#: several loaded entries claim is here too, even when one of them is unedited:
#: only this record says which one (w1/721).
REWRITTEN_KEY = "bea_rewritten"


def written_at(entry: Any) -> tuple[str, int, Any, str] | None:
    """A directive's file, line, date and kind; None for one no ledger line wrote."""
    meta = getattr(entry, "meta", None) or {}
    filename, lineno = meta.get("filename"), meta.get("lineno")
    if not isinstance(filename, str) or filename.startswith("<"):
        return None
    if not isinstance(lineno, int) or isinstance(lineno, bool) or lineno < 1:
        return None
    return filename, lineno, getattr(entry, "date", None), type(entry).__name__


def _unchanged(loaded: Any, written: Any) -> bool:
    """Whether a loaded directive is the written one its plugins were handed, unedited.

    Beancount's own balance check replaces a failing assertion with a copy
    carrying the difference it found, which says nothing about the line. A
    value a plugin put in the metadata that cannot be compared counts as an
    edit, never as a failed load.
    """
    if loaded is written:
        return True
    if getattr(loaded, "diff_amount", None) is not None:
        loaded = loaded._replace(diff_amount=written.diff_amount)
    try:
        return bool(loaded == written) and _same(loaded, written)
    except Exception:
        return False


def _same(held: Any, stated: Any) -> bool:
    """Whether two equal directives, or two values inside them, are spelled alike too.

    `==` takes `5.00` for `5.000` and `1` for `TRUE`. What a plugin left alone
    is still the object it was handed, so the walk ends there.
    """
    if held is stated:
        return True
    if type(held) is not type(stated):
        return False
    if isinstance(held, (tuple, list)):
        return len(held) == len(stated) and all(map(_same, held, stated))
    if isinstance(held, dict):
        return list(held) == list(stated) and all(map(_same, held.values(), stated.values()))
    return repr(held) == repr(stated)


#: The list a directive of each kind holds. A directive is a tuple, but a
#: plugin can edit that list, and any metadata, without returning a new one.
_LIST_FIELDS = {"Transaction": "postings", "Open": "currencies", "Custom": "values"}

#: What parts one container's contents from the next in the run `_contents` answers.
_NEXT = object()


def _contents(entry: Any) -> list[Any]:
    """What a plugin can edit inside a directive it was handed, as one flat run of references (w1/714).

    Its metadata, the items of its list, then each posting's metadata; a
    metadata's keys come before its values.
    """
    field = _LIST_FIELDS.get(type(entry).__name__)
    items = (getattr(entry, field) or ()) if field else ()
    meta = entry.meta or {}
    run = [*meta, *meta.values(), _NEXT, *items]
    if field == "postings":
        for posting in items:
            run.append(_NEXT)
            if posting.meta:
                run += posting.meta
                run += posting.meta.values()
    return run


def _restored(entry: Any, contents: list[Any]) -> Any:
    """The directive holding what `_contents` found in it, a copy wherever a plugin edited it since."""
    rest = iter(contents)

    def part() -> list[Any]:
        return [*iter(rest.__next__, _NEXT)]

    fields: dict[str, Any] = {"meta": _metadata(entry.meta, part())}
    field = _LIST_FIELDS.get(type(entry).__name__)
    items = part()
    if field == "postings":
        items = [
            posting if (meta := _metadata(posting.meta, part())) is posting.meta else posting._replace(meta=meta)
            for posting in items
        ]
    if field and getattr(entry, field) is not None:
        fields[field] = items
    return entry._replace(**fields)


def _metadata(held: Any, noted: list[Any]) -> Any:
    """The metadata that held the noted keys and values: `held` itself if it still does."""
    if held is None:
        return None
    size = len(noted) // 2
    keys, values = noted[:size], noted[size:]
    if len(held) == size and all(map(operator.is_, held, keys)) and all(map(operator.is_, held.values(), values)):
        return held
    return dict(zip(keys, values, strict=True))


class _HeldBack:
    """Which written directives one load's plugins drop, and which plugin dropped each (w1/479).

    A plugin may consume a directive and keep no copy of it on its date:
    `fava.plugins.amortize_over` keeps no part dated after today, and
    `close_tree` drops the close of a parent that was never opened. The line
    is in the file, but every read of the loaded ledger missed it: `list
    --on-disk` said no such row, `update --id` said no such entry, and an
    `add` the next read could not see exited 0 without a word. Recorded in the
    options, the answer travels with the load and its pickle cache.

    Each plugin's output is copied when the loader logs that plugin's time,
    the one call it makes between plugins, so a dropped line is put down to
    the plugin after which it went missing. A ledger that declares no plugin
    runs only Beancount's own, which drop nothing written, and pays nothing.

    The same watch keeps the written form of a directive a plugin edited at
    its own location and date (w1/509), so `list --on-disk` can answer with
    what the line writes. A plugin may edit the very directive it was handed,
    as Beancount's `currency_accounts` does, so what each one held is noted
    first (w1/714): in one list of references for the whole ledger, because a
    copy of every directive took six times as long and five times the memory.
    """

    def __init__(self, code: Any, bound: Any) -> None:
        self.code = code
        self.inputs = list(bound.arguments["entries"])
        self.contents: list[Any] = []
        for entry in self.inputs:
            contents = _contents(entry)
            self.contents.append(len(contents))
            self.contents += contents
        self.options = bound.arguments["options_map"]
        self.passthrough = bound.arguments.get("log_timings")
        self.stages: list[tuple[str, list[Any]]] = []
        bound.arguments["log_timings"] = self.log_timings
        self.args, self.kwargs = bound.args, bound.kwargs

    @classmethod
    def watch(cls, original: Any, args: tuple[Any, ...], kwargs: dict[str, Any]) -> _HeldBack | None:
        """A watch over this run, or None when the ledger declares no plugin."""
        import inspect

        signature = inspect.signature(original)
        if not {"entries", "options_map", "log_timings"} <= set(signature.parameters):
            return None
        try:
            bound = signature.bind(*args, **kwargs)
        except TypeError:
            return None
        bound.apply_defaults()
        options = bound.arguments["options_map"]
        if not isinstance(options, dict) or not options.get("plugin"):
            return None
        return cls(original.__code__, bound)

    def log_timings(self, message: str) -> None:
        frame: FrameType | None = sys._getframe(1)
        while frame is not None and frame.f_code is not self.code:
            frame = frame.f_back
        if frame is not None:
            names = frame.f_locals
            if "plugin_name" in names and isinstance(names.get("entries"), list):
                self.stages.append((str(names["plugin_name"]), list(names["entries"])))
        if callable(self.passthrough):
            self.passthrough(message)

    def edited(self) -> dict[int, Any]:
        """Each directive a plugin edited in place, as it was handed over, by the edited one's `id`."""
        found: dict[int, Any] = {}
        noted = iter(self.contents)
        for entry in self.inputs:
            before = list(itertools.islice(noted, next(noted)))
            try:
                now = _contents(entry)
            except Exception:  # noqa: BLE001 - a plugin can leave anything in a list
                now = []
            if len(now) != len(before) or not all(map(operator.is_, now, before)):
                found[id(entry)] = _restored(entry, before)
        return found

    def finish(self, entries: list[Any]) -> None:
        # As each was handed over, its location included: a plugin that gives an
        # entry another line in place has dropped the one its own line writes.
        edited = self.edited()
        written: dict[Any, Any] = {}
        moved: set[Any] = set()
        for entry in self.inputs:
            as_handed = edited.get(id(entry), entry)
            if (key := written_at(as_handed)) is None:
                continue
            written[key] = as_handed
            if as_handed is not entry and written_at(entry) != key:
                moved.add(key)
        kept: dict[Any, list[Any]] = {}
        for entry in entries:
            kept.setdefault(written_at(entry), []).append(entry)
        # A written directive a plugin edited at its own location and date:
        # the amortized first month, a categorized leg, a linked document.
        # Reads show the edit; `list --on-disk` answers with what the line
        # writes (w1/509), and once when several loaded entries claim the line
        # (w1/721).
        rewritten = [
            as_handed
            for key, as_handed in written.items()
            if (copies := kept.get(key)) and (len(copies) > 1 or not _unchanged(copies[0], as_handed))
        ]
        if rewritten:
            self.options[REWRITTEN_KEY] = rewritten
        dropped = [key for key in written if key not in kept]
        if not dropped:
            return
        stages = [(name, {written_at(entry) for entry in output}) for name, output in self.stages]
        # Unattributed only if the loader stopped logging per plugin: then it
        # is one of the plugins the ledger declares.
        declared = " or ".join(dict.fromkeys(str(name) for name, _config in self.options.get("plugin") or ()))
        held: list[tuple[str, Any]] = []
        for key in dropped:
            culprit, present = None, True
            # The stages show a moved entry only where it ended, not who moved it.
            for name, keys in () if key in moved else stages:
                if key in keys:
                    present = True
                elif present:
                    culprit, present = name, False
            held.append((culprit or declared, written[key]))
        self.options[HELD_BACK_KEY] = held


class _PluginReads:
    """The files a load's plugins open for reading, for the load cache's record (w1/497).

    A plugin's output depends on what it reads, not only on its code: a
    categorizer reading payee rules from `rules.json` beside the ledger kept
    answering from the cache with the old rules after an edit, so `check`
    said valid, reads were stale, and every write was refused for an error it
    did not make, `--allow-errors` included, until a ledger file changed.

    An audit hook on `open`, live only while a ledger's declared plugins run,
    notes each file opened for reading and its content identity when opened:
    None when it did not exist, so its appearing reloads too. A file opened
    only to be written, truncated or created is no input, and a FIFO or device
    has no identity to keep. A ledger that declares no plugin runs only
    Beancount's own, which read no file, and pays nothing.

    Python source counts like any other file: a plugin that loads its rules
    from `rules.py` by path (`spec_from_file_location`, `runpy.run_path`) kept
    its old rules too, because every `.py` name was skipped as a module the
    helper record covers, and that record lists only imported modules
    (w1/500). Bytecode stands for its source. Only the engine's own code is
    left out (`_engine_installation`), and a module the load imported is left
    to the helper record, so no file is in both.

    `seen` lasts the process, because a plugin module that reads its data at
    import does so once, during whichever load imported it; `window` is what
    the latest load's plugins read.
    """

    def __init__(self) -> None:
        self.seen: dict[str, list[Any] | None] = {}
        self.window: set[str] = set()
        self.depth = 0
        self.hooked = False
        self.local = threading.local()

    @contextmanager
    def watching(self, options: Any) -> Iterator[None]:
        """Note what the plugins open while the block runs, a load nested in a plugin included."""
        if self.depth == 0:
            self.window = set()
        if not (isinstance(options, dict) and options.get("plugin")):
            yield
            return
        if not self.hooked:
            # Resolved here, so the hook never imports what it needs.
            _engine_installation()
            # An audit hook stays for the process; outside a load it returns at once.
            sys.addaudithook(self._audit)
            self.hooked = True
        self.depth += 1
        try:
            yield
        finally:
            self.depth -= 1

    def _audit(self, event: str, args: tuple[Any, ...]) -> None:
        if event != "open" or not self.depth or getattr(self.local, "busy", False):
            return
        # The digest's own `open` raises this event again.
        self.local.busy = True
        try:
            self._note(*args)
        except Exception:  # noqa: BLE001 - an audit hook that raises fails the plugin's own open
            pass
        finally:
            self.local.busy = False

    def _note(self, path: Any, _mode: Any, flags: Any) -> None:
        if isinstance(path, int) or not isinstance(flags, int):
            return
        if flags & _ACCESS_MODE == os.O_WRONLY or flags & os.O_TRUNC or (flags & os.O_CREAT and flags & os.O_EXCL):
            return
        name = os.path.abspath(os.fsdecode(path))
        if name.endswith(".pyc"):
            name = _source_of(name)
        if name in self.window:
            return
        if name.endswith((".py", ".pyc")) and _under(os.path.realpath(name), _engine_installation()):
            # The standard library and installed packages a plugin imports.
            return
        try:
            mode = os.stat(name).st_mode
        except OSError:
            identity = None
        else:
            if not stat.S_ISREG(mode):
                return
            identity = _digest(name)
        self.window.add(name)
        self.seen[name] = identity

    def record(self, options: Any) -> list[list[Any]]:
        """The files a cached load's plugins read, each `[path, identity]`.

        Every file this load's plugins read, wherever it is, and every file a
        plugin read earlier in this process under the ledger's directory or
        its `pythonpath`. The ledger's own files are fingerprinted already,
        a staged copy is gone once the load returns, and an imported module is
        the helper record's.
        """
        from bea_engine.ledger.write import is_candidate_file

        roots = _local_roots(options)
        loaded = {os.path.realpath(str(name)) for name in options.get("include") or ()}
        imported = _module_files()
        found: list[list[Any]] = []
        for name, identity in self.seen.items():
            real = os.path.realpath(name)
            if real in loaded or real in imported or is_candidate_file(Path(name)):
                continue
            if name in self.window or _under(real, roots):
                found.append([name, identity])
        return sorted(found, key=lambda item: str(item[0]))


#: Bits of `open` flags that say whether a file is read, written, or both.
_ACCESS_MODE = getattr(os, "O_ACCMODE", os.O_RDONLY | os.O_WRONLY | os.O_RDWR)

_PLUGIN_READS = _PluginReads()


def is_plugin_exit(error: Any) -> bool:
    """A plugin load that terminated before the transformation pipeline finished."""
    return bool((getattr(error, "source", None) or {}).get(PLUGIN_EXIT_KEY))


#: How every booking failure `_book_past_unbookable` reports begins;
#: bean-check raises on the same transaction, so `check` reports these itself.
CANNOT_BOOK = "Beancount cannot book this transaction: "

#: A zero-unit posting at a total cost, refused at input and reported on read.
ZERO_UNITS_TOTAL_COST = (
    "holds zero units at a total cost ({{…}}), and booking divides the total by the units. "
    "Give the posting its units, or write its cost per unit in single braces."
)

#: The 28-digit failure, worded as the write refusal words it (w5/263).
TOO_WIDE_TO_INFER = (
    "it has to calculate an amount wider than the 28 significant digits its arithmetic keeps, which happens "
    "when a posting's amount is left for it to infer beside a number that wide. Give every posting an "
    "explicit amount, or use a number of at most 28 significant digits."
)

#: Units elided beside a zero rate, refused at input and reported on read.
ELIDED_UNITS_ZERO_COST = (
    "holds no units beside a zero per-unit cost ({…}), and booking cannot infer units from a zero cost. "
    "Give the posting its units, or a nonzero cost."
)
ELIDED_UNITS_ZERO_TOTAL = (
    "holds no units beside a zero total cost ({{…}}), and booking cannot infer units from a zero total. "
    "Give the posting its units, or a nonzero total."
)
ELIDED_UNITS_ZERO_PRICE = (
    "holds no units beside a zero price (@ …), and booking cannot infer units from a zero price. "
    "Give the posting its units, or a nonzero price."
)


def is_booking_failure(error: Any) -> bool:
    """Whether a loader error is a transaction `_book_past_unbookable` reported."""
    message = getattr(error, "message", None)
    return isinstance(message, str) and message.startswith(CANNOT_BOOK)


def zero_units_at_total_cost(posting: Any) -> bool:
    """Whether a parsed posting holds zero units at a total cost, which booking divides by."""
    from beancount.core.number import MISSING
    from beancount.core.position import CostSpec

    units, cost = posting.units, posting.cost
    return (
        isinstance(cost, CostSpec)
        and cost.number_total not in (None, MISSING)
        and units is not MISSING
        and units.number is not MISSING
        and units.number == 0
    )


def self_rate_tail(posting: Any) -> str | None:
    """The refusal tail when a posting is held at a cost or priced in its own commodity, else None.

    `10 USD @ 2 USD` balances by weight (20 USD), so Beancount accepts it,
    but the account gains 10 USD while 20 USD leaves the other legs: the
    books stop summing to zero, with exit 0 and a passing check (w1/278).
    A rate in the units' own commodity is never what was meant (w5/098),
    and `@ 1 USD`, which changes nothing, still turns into a self-quote
    under `implicit_prices` (w1/277). Takes a parsed Beancount posting or a
    bulk row's posting model; units or a currency still to be inferred
    cannot be judged and pass.
    """
    from beancount.core.number import MISSING

    units = posting.units
    currency = getattr(units, "currency", None)
    if units is None or units is MISSING or currency is None or currency is MISSING:
        return None
    cost = getattr(posting, "cost", None)
    costed = getattr(cost, "currency", None) == currency
    priced = any(
        getattr(getattr(posting, field, None), "currency", None) == currency for field in ("price", "price_total")
    )
    if not (costed or priced):
        return None
    what = {(True, True): "held at a cost and priced", (True, False): "held at a cost"}.get((costed, priced), "priced")
    drop = "cost and price" if costed and priced else "cost" if costed else "price"
    sample = "{…}" if costed else "@ …"
    return (
        f"is {what} in its own commodity {currency}, which is never what was meant: Beancount balances "
        "the posting by that rate's weight, not its units, so at any rate but 1 the books stop summing to zero. "
        f"Drop the {drop}, or name the commodity that was really bought: "
        f"'{posting.account} NUMBER COMMODITY {sample}'."
    )


def elided_units_zero_rate_tail(posting: Any) -> str | None:
    """The booking-failure tail when a posting elides its units beside a zero cost or price.

    Units present — even zero — book, or fail with their own error, and a
    nonzero rate infers; None when the posting is neither unbookable shape
    (w5/732).
    """
    from beancount.core.number import MISSING
    from beancount.core.position import CostSpec

    units = posting.units
    if units is not None and units is not MISSING and units.number is not MISSING:
        return None
    cost = posting.cost
    if isinstance(cost, CostSpec):
        # A total cost fills both numbers (`{{0 USD}}` parses per-unit zero
        # too), so the total is asked first.
        if cost.number_total == 0:
            return ELIDED_UNITS_ZERO_TOTAL
        if cost.number_per == 0:
            return ELIDED_UNITS_ZERO_COST
    price = posting.price
    if price is not None and getattr(price, "number", MISSING) == 0:
        return ELIDED_UNITS_ZERO_PRICE
    return None


def _culprit_zero_rate(posting_owner: Any) -> tuple[Any, str] | None:
    """The first posting eliding its units beside a zero rate, with its tail, if any."""
    for posting in posting_owner.postings:
        tail = elided_units_zero_rate_tail(posting)
        if tail is not None:
            return posting, tail
    return None


def _book_past_unbookable() -> None:
    """Have booking report a transaction it cannot book, at that transaction (w5/538).

    Beancount's booking raises instead of reporting when an amount it infers
    does not fit its 28-digit context, or a zero-unit posting divides a total
    cost by nothing, so every read and write of the ledger failed with a bare
    `DivisionByZero` or `InvalidOperation` naming no file or line. The raising
    frame's locals say how far booking got — the entries booked so far, their
    errors, the running balances and the entry that raised — so that entry
    becomes an error at its line and is dropped, as a transaction failing
    categorization is, and booking resumes after it from those balances. A
    failure anywhere else still raises as before. The error is upstream's own
    `InterpolationError`, so Beancount's load cache stays readable by
    upstream tools.

    A units-elided posting beside a zero price asserts inside booking the
    same way (w5/732); a type or assertion failure booking raises is only
    reported when the culprit has that shape, so a genuine upstream bug
    stays loud. A units-elided posting beside a zero cost instead survives
    booking with MISSING units — booking reports it cannot infer them, then
    the balance validation dies on them — so the balance check is wrapped
    the same way: the entry becomes a booking failure at its line and
    validation resumes after it.
    """
    from decimal import DecimalException

    from beancount.parser import booking_full

    if getattr(booking_full._book, "_bea_books_past_unbookable", False):
        pass
    else:
        original: Any = booking_full._book

        def _book(entries: Any, options_map: Any, methods: Any, initial_balances: Any = None) -> Any:
            booked: list[Any] = []
            errors: list[Any] = []
            balances = initial_balances
            while True:
                try:
                    done, found, balances = original(entries, options_map, methods, balances)
                except (DecimalException, TypeError, AssertionError) as exc:
                    state = _interrupted_booking(exc, original.__code__)
                    index = None if state is None else next((n for n, e in enumerate(entries) if e is state[3]), None)
                    if state is None or index is None:
                        raise
                    so_far, so_far_errors, balances, culprit = state
                    if isinstance(exc, (TypeError, AssertionError)) and _culprit_zero_rate(culprit) is None:
                        raise
                    booked.extend(so_far)
                    errors.extend(so_far_errors)
                    errors.append(
                        booking_full.InterpolationError(culprit.meta, _booking_failure(culprit, exc), culprit)
                    )
                    entries = entries[index + 1 :]
                else:
                    return [*booked, *done], [*errors, *found], balances

        _book._bea_books_past_unbookable = True  # type: ignore[attr-defined]
        booking_full._book = _book
    _validate_past_unbookable()


def _validate_past_unbookable() -> None:
    """Have the balance validation report a transaction booking left uninferred, at that transaction (w5/732)."""
    from beancount.ops import validation

    if getattr(validation.validate_check_transaction_balances, "_bea_validates_past_unbookable", False):
        return
    original: Any = validation.validate_check_transaction_balances

    def _validate_balances(entries: Any, options_map: Any) -> Any:
        from beancount.parser import booking_full

        errors: list[Any] = []
        rest = list(entries)
        while True:
            try:
                found = original(rest, options_map)
            except TypeError as exc:
                state = _interrupted_validation(exc, original.__code__)
                index = None if state is None else next((n for n, e in enumerate(rest) if e is state[1]), None)
                if state is None or index is None:
                    raise
                so_far, culprit = state
                if _culprit_zero_rate(culprit) is None:
                    raise
                errors.extend(so_far)
                errors.append(booking_full.InterpolationError(culprit.meta, _booking_failure(culprit, exc), culprit))
                rest = rest[index + 1 :]
            else:
                return [*errors, *found]

    _validate_balances._bea_validates_past_unbookable = True  # type: ignore[attr-defined]
    validation.validate_check_transaction_balances = _validate_balances
    # `validate` iterates a list built at import time, not the module
    # attribute, so the wrapper must take the original's seat there too.
    for name in ("BASIC_VALIDATIONS", "VALIDATIONS"):
        listed = getattr(validation, name, None)
        if listed is not None:
            listed[:] = [_validate_balances if function is original else function for function in listed]


#: What every `custom` with no values is reported as, after its quoted type (w1/299).
VALUELESS_CUSTOM = "has no values, which Beancount's pad plugin cannot read"


def is_valueless_custom(error: Any) -> bool:
    """Whether a loader error is a `custom` with no values `_pad_past_valueless_customs` reported."""
    from beancount.core.data import Custom

    message = getattr(error, "message", None)
    entry = getattr(error, "entry", None)
    return isinstance(message, str) and VALUELESS_CUSTOM in message and isinstance(entry, Custom)


def _valueless_custom_message(entry: Any) -> str:
    from bea_engine.ledger.text import single_line
    from bea_engine.ledger.writer import escape_string

    written = f'custom "{single_line(escape_string(entry.type))}"'
    return f'{written} {VALUELESS_CUSTOM}; give it a value ({written} "text") or delete the line.'


def _pad_past_valueless_customs() -> None:
    """Have the pad plugin report a `custom` with no values at its own line (w1/299).

    Beancount parses `custom "reminder"` with `values=None`, and the pad
    plugin, which runs on every ledger, iterates every custom's values while
    it gathers postings by account. It raised, the loader reported that at
    `<load>:0`, and since no pad was applied, each balance a pad covers
    failed too: `check` named neither the line to fix nor a true failure. The
    plugin now pads with those customs holding an empty list of values, as
    every reader here already treats them, and reports each one at its line
    with the remedy `bea add custom` gives (w3-routine/232). The error is the plugin's
    own `PadError`, so Beancount's load cache stays readable by upstream tools.
    """
    from beancount.core.data import Custom
    from beancount.ops import pad

    if getattr(pad.pad, "_bea_pads_past_valueless_customs", False):
        return
    original: Any = pad.pad

    def _pad(entries: Any, options_map: Any) -> Any:
        if not any(isinstance(entry, Custom) and entry.values is None for entry in entries):
            return original(entries, options_map)
        readable = [
            entry._replace(values=[]) if isinstance(entry, Custom) and entry.values is None else entry
            for entry in entries
        ]
        padded, errors = original(readable, options_map)
        valueless = [new for new, old in zip(readable, entries, strict=True) if new is not old]
        located = [pad.PadError(entry.meta, _valueless_custom_message(entry), entry) for entry in valueless]
        return padded, [*errors, *located]

    _pad._bea_pads_past_valueless_customs = True  # type: ignore[attr-defined]
    pad.pad = _pad


def _load_encrypted_root_by_name() -> None:
    """Have an encrypted root load under its own path, as an encrypted include does (w1/513, w1/693).

    Upstream decrypts an encrypted root and loads the plaintext as a string,
    which names no file. Its relative includes, `document` paths, `option
    "documents"` folders and `insert_pythonpath` then resolved against the
    working directory, so from anywhere but the root's folder `check` failed on
    `File glob "bank.bean" does not match any files`, or loaded a same-named
    file from there (w1/513). And every entry and error of the root carried the
    filename `<string>`, whose lines nothing can read: each entry counted as
    plugin-made, so `import` booked a row the root holds a second time (w1/693).
    Parsed by path, the root is decrypted in memory by the loader itself and
    keeps its name and its folder, as every include does.

    `loader._load` is what upstream runs behind its load cache, so nothing of
    the plaintext reaches a cache either way.
    """
    from beancount import loader

    upstream: Any = loader
    if getattr(upstream.load_encrypted_file, "_bea_by_name", False):
        return

    def load_encrypted_file(
        filename: Any,
        log_timings: Any = None,
        log_errors: Any = None,
        extra_validations: Any = None,
        dedent: bool = False,
        encoding: str | None = None,
    ) -> Any:
        # `dedent` is upstream's parameter, which it ignores for a file too.
        loaded = upstream._load([(os.path.abspath(filename), True)], log_timings, extra_validations, encoding)
        upstream._log_errors(loaded[1], log_errors)
        return loaded

    load_encrypted_file._bea_by_name = True  # type: ignore[attr-defined]
    upstream.load_encrypted_file = load_encrypted_file


def _interrupted_validation(exc: BaseException, code: Any) -> tuple[list[Any], Any] | None:
    """Upstream balance validation's progress when `exc` left it: errors so far, the raising entry."""
    trace = exc.__traceback__
    while trace is not None:
        if trace.tb_frame.f_code is code:
            local = trace.tb_frame.f_locals
            try:
                return local["errors"], local["entry"]
            except KeyError:
                return None
        trace = trace.tb_next
    return None


def _without_unbookable(entries: list[Any], errors: list[Any]) -> list[Any]:
    """Entries minus the transactions booking could not do, which validation still lists (w5/732).

    A transaction `_book` reports never joins the booked entries, but one the
    balance validation reports was already booked — with MISSING units that
    every downstream read dies on. Each booking failure names its entry, so
    those are dropped here, as the booking ones are.
    """
    dropped = {id(getattr(error, "entry", None)) for error in errors if is_booking_failure(error)}
    if not dropped:
        return entries
    return [entry for entry in entries if id(entry) not in dropped]


def _interrupted_booking(exc: BaseException, code: Any) -> tuple[list[Any], list[Any], Any, Any] | None:
    """Upstream `_book`'s progress when `exc` left it: booked entries, errors, balances, the raising entry."""
    trace = exc.__traceback__
    while trace is not None:
        if trace.tb_frame.f_code is code:
            local = trace.tb_frame.f_locals
            try:
                return local["new_entries"], local["errors"], local["balances"], local["entry"]
            except KeyError:
                return None
        trace = trace.tb_next
    return None


def _booking_failure(entry: Any, exc: BaseException) -> str:
    """The error for a transaction booking's decimal arithmetic raised on."""
    from decimal import InvalidOperation

    for posting in entry.postings:
        if zero_units_at_total_cost(posting):
            return f"{CANNOT_BOOK}{posting.account} {ZERO_UNITS_TOTAL_COST}"
    for posting in entry.postings:
        tail = elided_units_zero_rate_tail(posting)
        if tail is not None:
            return f"{CANNOT_BOOK}{posting.account} {tail}"
    if isinstance(exc, InvalidOperation):
        return f"{CANNOT_BOOK}{TOO_WIDE_TO_INFER}"
    return f"{CANNOT_BOOK}its decimal arithmetic failed ({type(exc).__name__}). Check its amounts, costs and prices."


def _load_fresh(entry: Path, snapshot: LedgerSnapshot) -> tuple[Any, Any, Any]:
    """`loader.load_file`, refusing a pickle-cache hit that misses files now on disk.

    Beancount's cache keys on the mtime and size of the files the cached load
    read, so a file that newly matches an include glob, or a missing include
    that now exists, never invalidates it (w1/083). The snapshot has already
    expanded every include on disk; when it holds a file the cached load never
    read, the cache is stale — drop it and load again.

    Nor is an attachment among those files, though the load judged whether each
    `document` file exists and listed what a `documents` root holds. A cached
    answer that no longer matches the disk is dropped the same way (w5/116).

    And the loader fingerprints the files only after it has parsed them, so a
    write that lands while a slow load runs is cached as the old entries under
    the new fingerprint, which every later read then trusts: the transaction
    was in the file and missing from `balance`, `list` and `query`, and an
    import wrote it again (w5/218). The snapshot's stats predate the load; a
    file that no longer matches them means the load overlapped a change, so
    its cache is not kept and the next read parses the files as they are.

    Nor does the cache say who loaded it. `bean-check`, `bean-doctor` and an
    editor's own Beancount read the bytes as they are, so a cache they wrote
    still holds a decomposed payee, a BOM's syntax error and plugin errors
    without their configs; served here, an NFC literal stopped matching until
    a ledger file changed (w5/220). Only a cache this function wrote is trusted.

    And a plugin whose output depends on today's date breaks the promise
    without any file changing: `fava.plugins.amortize_over` books only the
    parts dated on or before today, so a cache written yesterday hides
    today's amortization row until a ledger file changes (w5/782). The mark
    carries the load's local day, and a cache from an earlier day loads again.

    A ledger with an encrypted member is not cached at all (w1/506).
    """
    from beancount import loader

    from bea_engine.ledger.write import pickle_cache_of

    if _holds_encrypted_member(snapshot):
        with _uncached(entry):
            entries, errors, options = loader.load_file(str(entry))
        return _without_unbookable(entries, errors), errors, options
    cache = pickle_cache_of(entry)
    # `os.path` probes: the cache is an optimisation, and `Path.is_file`
    # raised EACCES from an untraversable `load-cache` directory, failing
    # every read and write with a bare PermissionError (w5/312).
    if os.path.isfile(cache) and (not _engine_wrote(cache) or _plugins_changed(cache) or _day_changed(cache)):
        _drop(cache)
    cached = os.path.exists(cache)
    entries, errors, options = loader.load_file(str(entry))
    if cached:
        read = {os.path.normpath(name) for name in options.get("include") or ()}
        on_disk = {os.path.normpath(path) for path in snapshot.contents}
        if not on_disk <= read or _documents_moved(entries, errors, options):
            _drop(cache)
            entries, errors, options = loader.load_file(str(entry))
    if _changed_since(snapshot) or _plugin_defined(errors):
        _drop(cache)
    _mark_engine_cache(cache, options)
    return _without_unbookable(entries, errors), errors, options


def _drop(cache: Path) -> None:
    """Remove a pickle cache; one that cannot be reached is no cache to serve."""
    try:
        cache.unlink(missing_ok=True)
    except OSError:
        pass


def _holds_encrypted_member(snapshot: LedgerSnapshot) -> bool:
    """Whether the loader decrypts any file of the snapshot's closure, the root included."""
    from bea_engine.ledger.text import is_encrypted_member

    return any(is_encrypted_member(path) for path in snapshot.contents)


@contextmanager
def _uncached(entry: Path) -> Iterator[None]:
    """Beancount's loads inside read and write no load cache, and none is left of `entry`'s (w1/506).

    A cache is a pickle of every entry the load returned, so for a ledger with
    an encrypted member it held that member's decrypted narrations, payees and
    amounts in plaintext. Upstream caches no encrypted root ("Caching is not
    supported for encrypted files") but caches the closure of a plaintext root
    whatever it includes. The caches an earlier load kept for `entry` are
    removed: never served again, they should not stay on disk either.
    """
    from bea_engine.ledger.write import pickle_cache_of

    cache = pickle_cache_of(entry)
    _drop(cache)
    _drop(_managed_cache_path(cache))
    with no_load_cache():
        yield


@contextmanager
def no_load_cache() -> Iterator[None]:
    """Beancount's loads inside read and write no load cache; one already on disk stays as it is.

    The loader's cache path is the null device, under which nothing can be
    read or created, wherever `BEANCOUNT_LOAD_CACHE_FILENAME` would put it.
    Switching the cache off instead would have the loader delete the ledger's
    own. The loader's former setup is put back, so one of these inside another
    leaves the outer one in force.
    """
    from beancount import loader

    upstream: Any = loader
    before = upstream._load_file
    upstream.initialize(True, os.path.join(os.devnull, "{filename}"))
    try:
        yield
    finally:
        upstream._load_file = before


@contextmanager
def uncached_if_encrypted(entry: Path) -> Iterator[None]:
    """Upstream's own loads of `entry` inside, cached only when no member of its closure is encrypted (w1/506).

    For a caller that lets upstream code load the ledger itself: `doctor`'s
    operations and a native `query --source`. A closure that cannot be read
    loads uncached, since what it holds is unknown; the load reports why.
    """
    from bea_engine.ledger.write import LedgerSnapshot
    from bea_engine.protocol import EngineError

    try:
        encrypted = _holds_encrypted_member(LedgerSnapshot.capture(entry))
    except (OSError, EngineError):
        encrypted = True
    with _uncached(entry) if encrypted else contextlib.nullcontext():
        yield


def _changed_since(snapshot: LedgerSnapshot) -> bool:
    """Whether any file of the snapshot differs on disk from the stat it was captured with."""
    for path, before in snapshot.stats.items():
        try:
            current = path.stat()
        except OSError:
            return True
        if before is None or (current.st_ino, current.st_mtime_ns, current.st_size) != (
            before.st_ino,
            before.st_mtime_ns,
            before.st_size,
        ):
            return True
    return False


#: What ends a load cache `_load_fresh` wrote. Unpickling stops at the pickle's
#: own end, so upstream tools read a marked cache exactly as they did, and one
#: they write themselves replaces the file, mark included. Its revision moves
#: when the engine loads differently, so no older cache answers: one kept the
#: location a `filename:` key overwrote (w5/630), one a valueless `custom`'s
#: unlocated pad failure (w1/299), one no record of the written lines its
#: plugins dropped (w1/479), one no record of the files its plugins read (w1/497),
#: one no plugin code outside the ledger's folder and no Python file a plugin
#: read by path (w1/499, w1/500), one no written form of the directives its
#: plugins replaced (w1/509), one none of those they edited in place (w1/714),
#: one a plugin's error without the fields it lacked (w1/715), one no word of
#: which plugin returned each error (w1/716), one no written form of a directive
#: a plugin left several entries for (w1/721).
_ENGINE_CACHE_MARK = b"\nbea-engine-load 11\n"


def _engine_wrote(cache: Path) -> bool:
    """Whether a load cache ends with the mark of this module's own load."""
    try:
        with cache.open("rb") as stream:
            stream.seek(-len(_ENGINE_CACHE_MARK), os.SEEK_END)
            return stream.read() == _ENGINE_CACHE_MARK
    except OSError:
        return False


def _mark_engine_cache(cache: Path, options: Any) -> None:
    """Mark the cache the load just made, if it was slow enough to leave one.

    The mark carries the plugin modules the load ran: Beancount keys its cache
    on the ledger files alone, so after a local plugin was edited, removed or
    left the module path, `check` still said valid and every read served the
    old plugin's output (w5/326). The unpickler stops at the pickled load, so
    the trailing record is invisible to every other reader of the file. The
    record also carries the load's local day, so a new day reloads a cache
    whose plugin output may depend on today's date (w5/782), and the files
    the plugins read, so an edited rules file reloads too (w1/497).
    """
    if not os.path.isfile(cache) or _engine_wrote(cache):
        return
    names = sorted({str(name) for name, _config in options.get("plugin") or ()})
    paths = [str(directory) for directory in options.get("pythonpath") or ()]
    record = {
        "names": names,
        "pythonpath": paths,
        "modules": _plugin_fingerprint(names, paths),
        "helpers": _helper_fingerprint(),
        "reads": _PLUGIN_READS.record(options),
        "date": date.today().isoformat(),
    }
    try:
        with cache.open("ab") as stream:
            stream.write(_PLUGIN_RECORD + json.dumps(record).encode("utf-8") + _ENGINE_CACHE_MARK)
    except OSError:
        # Unmarked, it is loaded again next time rather than trusted.
        pass


_PLUGIN_RECORD = b"\nbea-engine-plugins "


def _plugin_record(cache: Path) -> Any:
    """The plugin record at the end of an engine-marked cache, or None.

    Read from the end, widening until it is found: a plugin that read a few
    hundred files leaves a record longer than the first span.
    """
    with cache.open("rb") as stream:
        size = stream.seek(0, os.SEEK_END)
        span = 65536
        while True:
            stream.seek(max(0, size - span))
            tail = stream.read()
            end = len(tail) - len(_ENGINE_CACHE_MARK)
            start = tail.rfind(_PLUGIN_RECORD, 0, end)
            if start >= 0 or span >= size:
                break
            span *= 8
    return None if start < 0 else json.loads(tail[start + len(_PLUGIN_RECORD) : end])


def _digest(path: str) -> list[Any] | None:
    """The size and content digest identifying a plugin or helper file.

    An exact `st_mtime_ns` comparison treats an unchanged file as changed
    whenever two reads disagree — guest/host clock skew on network filesystems
    moves the reported mtime of an unmodified file by sub-millisecond amounts
    between processes, and coarse filesystems quantize it. The digest only
    changes when the bytes do, so a cache survives timestamp wobble and a
    same-second edit still invalidates it.

    Only a regular file has one: reading a FIFO would wait for a writer.
    """
    try:
        if not stat.S_ISREG(os.stat(path).st_mode):
            return None
        with open(path, "rb") as stream:
            data = stream.read()
    except OSError:
        return None
    return [len(data), sha256(data).hexdigest()]


def _plugin_fingerprint(names: list[str], pythonpath: list[str]) -> list[list[Any]]:
    """Where each plugin module resolves from, as the load's module path sees it, and its content identity."""
    import importlib.util

    saved = list(sys.path)
    sys.path[0:0] = pythonpath
    try:
        fingerprint: list[list[Any]] = []
        for name in names:
            try:
                spec = importlib.util.find_spec(name)
            except (ImportError, ValueError):
                spec = None
            origin = getattr(spec, "origin", None)
            fingerprint.append([name, origin, _digest(origin) if origin else None])
        return fingerprint
    finally:
        sys.path[:] = saved


def _helper_fingerprint() -> list[list[Any]]:
    """The Python files this process imported outside the engine's own installation, each with its content identity.

    A plugin's output depends on whatever it imports, not only on its own
    module: editing `fee_math.py` under an unchanged `fees.py` kept serving the
    old calculation from the cache (w5/952). Counting only the files under the
    ledger's directory or its `pythonpath` missed a plugin package kept in its
    own folder and found through `PYTHONPATH`: its `__init__.py` was
    fingerprinted as the plugin module, and an edit to `myplug/rates.py` beside
    it served the old output (w1/499). So the line is drawn at the engine's own
    code instead (`_engine_installation`): the standard library, installed
    packages and bea's runtime are not fingerprinted, and everything else a
    load imported is, wherever its folder is. Read at the cold load, which is
    the process that imported them. Identity is the content digest, not the
    mtime (see `_digest`).
    """
    installed = _engine_installation()
    found: dict[str, list[Any]] = {}
    for real in _module_files():
        if _under(real, installed):
            continue
        identity = _digest(real)
        if identity is None:
            continue
        found[real] = [real, identity]
    return [found[path] for path in sorted(found)]


def _module_files() -> set[str]:
    """The resolved Python file of every module this process has imported."""
    files: set[str] = set()
    for module in list(sys.modules.values()):
        origin = getattr(module, "__file__", None)
        if isinstance(origin, str) and origin.endswith((".py", ".pyc")):
            files.add(os.path.realpath(origin))
    return files


@functools.cache
def _engine_installation() -> tuple[str, ...]:
    """Where the engine's own Python code lives, resolved: none of it is a ledger's plugin code.

    The standard library, the installed packages (the managed environment's
    and any `BEA_ENGINE_PYTHON` interpreter's own, user site included) and
    the runtime holding `bea_engine` and the vendored `fava`. A plugin package
    installed in editable mode lives in its source folder, so it stays the
    user's code.
    """
    import site
    import sysconfig

    places = {sysconfig.get_path(name) for name in ("stdlib", "platstdlib", "purelib", "platlib")}
    places.update(site.getsitepackages())
    places.add(site.getusersitepackages())
    places.add(str(Path(__file__).resolve().parents[1]))
    return tuple(sorted({os.path.realpath(place) for place in places if place}))


def _source_of(bytecode: str) -> str:
    """The source a `__pycache__` bytecode file was compiled from; any other path as it is."""
    try:
        return source_from_cache(bytecode)
    except ValueError:
        return bytecode


def _local_roots(options: Any) -> list[str]:
    """The ledger's directory and its `pythonpath` entries, resolved: where a load's own files live."""
    roots: list[str] = []
    filename = options.get("filename")
    if isinstance(filename, str) and filename:
        roots.append(os.path.dirname(os.path.realpath(filename)))
    roots.extend(os.path.realpath(str(directory)) for directory in options.get("pythonpath") or ())
    return roots


def _under(real: str, roots: Collection[str]) -> bool:
    return any(real == root or real.startswith(root + os.sep) for root in roots)


def _files_changed(recorded: Any) -> bool:
    """Whether a recorded file differs now, is gone, or exists where it did not; a record without any is as before."""
    if not recorded:
        return False
    for path, identity in recorded:
        if identity != _digest(path):
            return True
    return False


def _plugins_changed(cache: Path) -> bool:
    """Whether a plugin module the cached load ran moved, differs or is gone, or a file it read changed."""
    try:
        record = _plugin_record(cache)
        return bool(
            record["modules"] != _plugin_fingerprint(record["names"], record["pythonpath"])
            or _files_changed(record.get("helpers"))
            or _files_changed(record.get("reads"))
        )
    except (OSError, ValueError, KeyError, TypeError):
        return True


def _day_changed(cache: Path) -> bool:
    """Whether the cached load ran on an earlier local day than today.

    A record that predates the day carries no date to compare; it loads again.
    """
    try:
        record = _plugin_record(cache)
    except (OSError, ValueError):
        return True
    return _loaded_another_day(record)


def _loaded_another_day(record: Any) -> bool:
    """Whether a cache record's load ran on another local day than today; one without a day did."""
    return not isinstance(record, dict) or record.get("date") != date.today().isoformat()


def _plugin_defined(errors: Any) -> bool:
    """Whether a load error is a type a plugin defined, which no other reader of the cache can unpickle.

    Native `bean-check` loads the cache without the ledger's directory on its
    module path, so a cached error class from a local plugin printed `Cache
    file is corrupted: No module named …` on every check.
    """
    known = ("beancount", "beanquery", "bea_engine", "fava", "builtins")
    return any(type(error).__module__.split(".", 1)[0] not in known for error in errors)


def _documents_moved(entries: Any, errors: Any, options: Any) -> bool:
    """Whether a load's document findings disagree with the files on disk now.

    True when a `document` file's existence differs from what the load
    reported, or a `documents` root would yield a file or an error the load
    does not hold. A load made just now always answers False: raw mode without
    `beancount.ops.documents` looks at neither, and a missing file there had
    every read drop the cache and load the ledger again (w1/643).
    """
    from beancount.core import getters
    from beancount.core.data import Document
    from beancount.ops import documents

    from bea_engine.ledger.text import raw_skips

    if raw_skips(options, "beancount.ops.documents"):
        return False
    declared = {item.filename for item in entries if isinstance(item, Document)}
    findings = [error for error in errors if isinstance(error, documents.DocumentError)]
    reported = {error.entry.filename for error in findings if isinstance(error.entry, Document)}
    if reported != {name for name in declared | reported if not os.path.exists(name)}:
        return True
    roots = options.get("documents")
    if not roots:
        return False
    accounts = getters.get_accounts(entries)
    problems: set[str] = set()
    for directory in map(os.path.normpath, roots):
        found, root_errors = documents.find_documents(  # type: ignore[no-untyped-call]
            directory, options["filename"], accounts
        )
        if not {item.filename for item in found} <= declared:
            return True
        problems.update(error.message for error in root_errors)
    return problems != {error.message for error in findings if error.entry is None}


@dataclass
class _PendingSource:
    url: str
    alias: str
    includes: list[IncludeRef]


_INCLUDE_ERROR = re.compile(r'include "((?:[^"\\]|\\.)*)": ')


def is_encrypted_url_include(error: Any) -> bool:
    """Whether a load error is a URL include inside an encrypted member, which bean-check reports at `<load>:0`.

    The frontend cannot read the include to route the ledger past native
    bean-check, whose `File glob "…" does not match any files` names
    neither the file nor its line; bea's load locates it (w1/512).
    """
    from bea_engine.ledger.text import is_encrypted_member

    message = getattr(error, "message", None)
    filename = (getattr(error, "source", None) or {}).get("filename")
    match = _INCLUDE_ERROR.match(message) if isinstance(message, str) else None
    return (
        match is not None
        and is_url_include_target(match[1])
        and isinstance(filename, str)
        and is_encrypted_member(filename)
    )


def refused_includes(snapshot: LedgerSnapshot, origins: tuple[str, ...] | None = None) -> dict[str, str]:
    """Each URL include the origin policy refuses, with why.

    A refused include is no source, so the load's sources never list it; status
    said there were no managed includes right below the refusal (w5/861).
    """
    refused: dict[str, str] = {}
    _collect_managed(snapshot, _allowed_origins(origins), refused)
    return refused


def _collect_managed(
    snapshot: Any, origins: tuple[str, ...], refused: dict[str, str] | None = None
) -> list[_PendingSource]:
    """Group the closure's allowed managed includes by canonical feed URL.

    A disallowed URL goes into `refused` with its reason, for the load to
    report at the include. Left to Beancount, its glob read the URL as a
    local path: `include "https://example.com/x.bean"` silently loaded a
    `./https:/example.com/x.bean` beside the ledger (w5/450).
    Nested includes, globs, and cycles are already handled by the snapshot's
    closure walk. The per-load cap applies later, when the budget claims;
    a source past it stays in the list and resolves as unavailable.

    A URL include inside an encrypted member is refused, naming the member:
    the export copies that file as ciphertext and cannot point the include
    at a price file, and a feed's precedence would be judged from the
    member's plaintext into the price cache on disk (w1/506). Left alone,
    Beancount read it as a file glob matching nothing at `<load>:0`, and
    `price status` said the ledger had no managed include (w1/512). The
    same URL included from a plaintext file as well is that file's source,
    and the encrypted line a repeat of it.
    """
    from bea_engine.ledger.text import is_encrypted_member, iter_includes

    by_url: dict[str, _PendingSource] = {}
    hidden: dict[str, Path] = {}
    for path in snapshot.contents:
        encrypted = is_encrypted_member(path)
        for span in iter_includes(snapshot.source(path)):
            if not is_url_include_target(span.target):
                continue
            if encrypted:
                hidden.setdefault(span.target, path)
                continue
            decision = parse_managed_price_url(span.target, origins)
            if not isinstance(decision, AllowedUrl):
                if refused is not None:
                    refused[span.target] = (not origins and _ignored_origins()) or decision.detail
                continue
            include = IncludeRef(file=str(path), line=span.line, target=span.target)
            existing = by_url.get(decision.url)
            if existing is not None:
                existing.includes.append(include)
            else:
                by_url[decision.url] = _PendingSource(url=decision.url, alias=decision.alias, includes=[include])
    sourced = {include.target for source in by_url.values() for include in source.includes}
    for target, path in hidden.items():
        if refused is not None and target not in sourced and target not in refused:
            refused[target] = (
                f"it is inside the encrypted file {path}, where bea does not resolve a URL include; "
                "move the include to a plaintext ledger file"
            )
    return list(by_url.values())


def cached_revisions(entry: Path) -> dict[str, str | None]:
    """Each managed source's cached serving revision, read without loading the ledger.

    `price refresh` recorded them through a full offline load, which ran every
    plugin once more than the refresh itself, even on a ledger with no managed
    include (w5/432). The include scan and the cache are all a revision needs;
    a source past the per-load cap serves nothing, as in a load.
    """
    from bea_engine.ledger.write import LedgerSnapshot

    origins = _env_origins()
    budget = ManagedPriceBudget(limit=MAX_URLS_PER_LOAD)
    revisions: dict[str, str | None] = {}
    for source in _collect_managed(LedgerSnapshot.capture(entry), DEFAULT_ORIGINS if origins is None else origins):
        blob = resolve_feed(source.url, source.alias, offline=True).blob if budget.claim(source.url) else None
        revisions[source.url] = blob.revision if blob is not None else None
    return revisions


def duplicate_include_message(again: Path, first: Path) -> str:
    """The load error for a file an include reaches again under another name."""
    return (
        f"Duplicate include: {again} is {first} under another name "
        "(letter case, Unicode form or a link); its entries are loaded once."
    )


def _duplicate_members(snapshot: Any) -> dict[Path, Path]:
    """Each closure file reached again under another name, mapped to the name that reached it first.

    Beancount spots a repeated include by its path text alone, so `include
    "Sub/X.bean"` beside `include "SUB/x.bean"` on a case-insensitive volume,
    two Unicode forms of one name, or a hard or symbolic link loaded one file
    twice and counted every entry in it twice, while `check` passed (w5/433).
    The snapshot lists files in the order the loader reaches them.
    """
    first: dict[tuple[int, int], Path] = {}
    duplicates: dict[Path, Path] = {}
    for path, status in snapshot.stats.items():
        if status is None:
            continue
        key = (status.st_dev, status.st_ino)
        if key in first:
            duplicates[path] = first[key]
        else:
            first[key] = path
    return duplicates


@contextmanager
def _shadow(path: Path, content: str, entry: Path, managed: list[_PendingSource]) -> Iterator[Path]:
    """A staged copy beside `path` for this load, with a refusal that describes a read.

    Resolving a managed price include parses shadow copies of the closure, each
    beside its source so relative paths keep their meaning. In a read-only
    directory that failed with the write path's message — "bea validates a
    write on a staged copy…" — on `list`, `check` and `balance`, commands that
    write nothing (w5/095). A load that is itself validating a write keeps
    that message; a read says what it needed the directory for and why.
    """
    from bea_engine.ledger.write import candidate_file, is_candidate_file
    from bea_engine.protocol import AuthError, StagingFailed

    with ExitStack() as stack:
        try:
            staged = stack.enter_context(candidate_file(path, content))
        except AuthError as exc:
            if is_candidate_file(entry):
                raise
            # A read-only mount, which no chmod makes writable (w1/529).
            why, remedy = (
                ("is on a read-only file system", "Copy the ledger to a writable disk")
                if isinstance(exc.__cause__, OSError) and exc.__cause__.errno == errno.EROFS
                else ("is not writable", "Make that directory writable")
            )
            raise AuthError(_staging_refused(entry, path.parent, managed, why, remedy)) from exc
        except StagingFailed as exc:
            # A full disk or quota (w5/408): the staged write's own words say
            # "nothing was written", which a read never meant to do.
            if is_candidate_file(entry):
                raise
            raise StagingFailed(_staging_refused(entry, path.parent, managed, _cause(exc), "Free space there")) from exc
        yield staged


def _cause(exc: BaseException) -> str:
    """What the filesystem said, from an error or the OSError behind one."""
    origin = exc.__cause__ if isinstance(exc.__cause__, OSError) else exc
    reason = origin.strerror if isinstance(origin, OSError) else None
    return f"could not take it ({reason or type(origin).__name__})"


def _staging_refused(entry: Path, directory: Path, managed: list[_PendingSource], why: str, remedy: str) -> str:
    """Why the loader could not stage the temporary copies its include graph needs."""
    if not managed:
        return (
            f"Cannot read {entry}: resolving its include files needs a temporary copy beside each ledger file, "
            f"and the directory {directory} {why}. {remedy} and retry. Nothing was changed."
        )
    includes = ", ".join(sorted({source.url for source in managed}))
    return (
        f"Cannot read {entry}: its managed price include ({includes}) is resolved on a temporary copy "
        f"beside each ledger file, and the directory {directory} {why}. {remedy}, or read a snapshot made "
        "with bea price export, which needs no temporary copy. Nothing was changed."
    )


def _rewrite_includes(
    original: bytes,
    path: Path,
    patterns: dict[str, tuple[Path, ...]],
    staged: dict[Path, Path],
    pending: list[_PendingSource],
    resolved: dict[str, Any],
    effective: dict[str, tuple[PriceFeedBlob, EffectiveFeed, Path]],
    primary: set[tuple[str, int]],
    unavailable: list[Any],
    load_error: Any,
    stack: ExitStack,
    refused: dict[str, str],
    duplicates: dict[Path, Path],
    strays: dict[str, tuple[Path, ...]],
) -> bytes:
    """Rewrite one closure file's includes for its staged twin.

    Local includes expand to staged paths like write validation does, an
    encrypted member's to its own path (w1/505); the first managed include
    per URL points at its effective feed file while repeat occurrences become
    placeholders, so the same URL included twice never multiplies entries. An unresolvable managed include becomes an
    unavailable comment with a loader error naming the include as written,
    its file and line, and the cause. A file a local include reaches only
    through a folder name read as a glob is left out, with an error at that
    include (w1/423). Anything else stays byte-identical.
    """
    from bea_engine.include_glob import stray_include_message
    from bea_engine.ledger.text import iter_includes
    from bea_engine.ledger.write import literal_include, staged_include

    by_target = {include.target: source for source in pending for include in source.includes}
    content = original
    reported = len(unavailable)
    for span in sorted(iter_includes(content), key=lambda item: item.start, reverse=True):
        if span.target in refused:
            # Not handed to Beancount's glob, which read it as a local path.
            content = _swap_line(content, span.line, f"; refused URL include: {span.target}\n".encode())
            unavailable.append(
                load_error(
                    {"filename": str(path), "lineno": span.line},
                    f'include "{span.target}": {refused[span.target]}.',
                )
            )
            continue
        source = by_target.get(span.target)
        if source is None:
            pattern = str(path.parent / span.target)
            matches = patterns.get(pattern, ())
            if matches or pattern in strays:
                for again in (match for match in matches if match in duplicates):
                    unavailable.append(
                        load_error(
                            {"filename": str(path), "lineno": span.line},
                            duplicate_include_message(again, duplicates[again]),
                        )
                    )
                for stray in strays.get(pattern, ()):
                    unavailable.append(
                        load_error(
                            {"filename": str(path), "lineno": span.line},
                            stray_include_message(str(path), span.target, str(stray)),
                        )
                    )
                # One line stays one line, so every later line of this file
                # keeps its number (w5/092, the read twin of w5/079).
                kept = [staged.get(p, p) for p in matches if p not in duplicates]
                replacement = staged_include(stack, path, kept)
                content = content[: span.start] + replacement.encode() + content[span.end :]
            continue
        result = resolved.get(source.url)
        blob = result.blob if result is not None else None
        if blob is not None:
            if (str(path), span.line) in primary:
                _, _, feed_path = effective[source.url]
                replacement = literal_include(feed_path)
                content = content[: span.start] + replacement.encode() + content[span.end :]
            else:
                content = _swap_line(content, span.line, f"{_ALREADY_INCLUDED_LINE}\n".encode())
            continue
        cause = ((result.head.last_error if result is not None else None) or _NO_CACHED_REVISION).rstrip()
        comment = f"; managed price source unavailable: {span.target} ({cause})\n".encode()
        content = _swap_line(content, span.line, comment)
        unavailable.append(
            load_error(
                {"filename": str(path), "lineno": span.line},
                f'managed price source unavailable: include "{span.target}" in {path}:{span.line}: '
                f"{cause.rstrip('.')}. "
                "Run bea price status to inspect the source.",
            )
        )
    # Found last line first, so that rewrites keep earlier offsets; reported in file order.
    unavailable[reported:] = sorted(unavailable[reported:], key=lambda error: error.source["lineno"])
    return content


def _swap_line(content: bytes, line: int, replacement: bytes) -> bytes:
    """Replace 1-based `line` keeping the line count, so later spans stay valid.

    Lines are the lexer's, split on `\n` alone: one stray CR in a comment above
    a rewritten include moved the swap onto the line before it, commenting out
    the user's own price in place of the include (w5/475).
    """
    from bea_engine.ledger.text import lexer_lines

    rows = lexer_lines(content)
    start = sum(len(row) + 1 for row in rows[: line - 1])
    return content[:start] + replacement + content[start + len(rows[line - 1]) + 1 :]


def _remap_entry(entry: Any, back: dict[str, str]) -> Any:
    """Name the original file wherever an entry — or one of its postings — names a staged twin.

    A posting carries its own source location, and Beanquery's postings table
    reads `filename` from it. Left on the staged copy, `SELECT filename` named
    a `.bea-*.tmp` file that changed every run and was gone when the command
    returned, so a query filtering or grouping by source file silently matched
    nothing (w5/099).
    """
    postings = getattr(entry, "postings", None)
    if postings:
        remapped = [_remap_meta(posting, back) for posting in postings]
        if any(new is not old for new, old in zip(remapped, postings, strict=True)):
            entry = entry._replace(postings=remapped)
    return _remap_meta(entry, back)


def _remap_meta(item: Any, back: dict[str, str]) -> Any:
    meta = getattr(item, "meta", None)
    if not isinstance(meta, dict) or "filename" not in meta:
        return item
    mapped = _remap(str(meta["filename"]), back)
    if mapped == meta["filename"]:
        return item
    return item._replace(meta={**meta, "filename": mapped})


def _remap_error(error: Any, back: dict[str, str]) -> Any:
    source = getattr(error, "source", None)
    if not isinstance(source, dict) or "filename" not in source:
        return error
    mapped = _remap(str(source["filename"]), back)
    message = getattr(error, "message", "")
    for staged_path, original in back.items():
        message = message.replace(staged_path, original)
    attached = getattr(error, "entry", None)
    remapped_entries = None
    entries_changed = False
    if isinstance(attached, list):
        remapped_entries = [_remap_entry(entry, back) for entry in attached]
        entries_changed = any(new is not old for new, old in zip(remapped_entries, attached, strict=True))
    if mapped == source["filename"] and message == getattr(error, "message", "") and not entries_changed:
        return error
    replaced = dict(source)
    replaced["filename"] = mapped
    try:
        if entries_changed:
            # UniquePricesError carries every conflicting quote in its entry
            # list. Their own locations must survive staging too (w5/665).
            return error._replace(source=replaced, message=message, entry=remapped_entries)
        return error._replace(source=replaced, message=message)
    except (AttributeError, TypeError, ValueError):
        # A plugin's own class with the three fields: left as it is, it would
        # name the staged copy.
        from beancount.loader import LoadError

        rebuilt: Any = LoadError
        return rebuilt(replaced, message, remapped_entries if entries_changed else attached)


def source_json(source: ManagedSource) -> dict[str, Any]:
    """One managed source as the status record ADR 015 section 8 describes."""
    return {
        "url": source.url,
        "alias": source.alias,
        "included_from": [
            {"file": include.file, "line": include.line, "target": include.target} for include in source.included_from
        ],
        "commodity": source.commodity,
        "quote": source.quote,
        "source": source.source,
        "revision": source.revision,
        "etag": source.etag,
        "observed_at": source.observed_at,
        "latest_price_date": source.latest_price_date,
        "fetched_at": source.fetched_at,
        "next_refresh_at": source.next_refresh_at,
        "freshness": source.freshness,
        "error": source.error,
        "shadowed_count": source.shadowed_count,
        "effective_dates": list(source.effective_dates),
    }


def names_managed_source(entry: Path) -> bool:
    """Whether the include closure of `entry` holds a managed price include.

    For a caller that runs upstream's own command and must decide whether its
    plain load would see the ledger every other command sees. A closure that
    cannot be read answers no, leaving that failure to the load itself.
    """
    from bea_engine.ledger.write import LedgerSnapshot
    from bea_engine.protocol import EngineError

    origins = _env_origins()
    try:
        snapshot = LedgerSnapshot.capture(entry)
    except (OSError, EngineError):
        return False
    return bool(_collect_managed(snapshot, DEFAULT_ORIGINS if origins is None else origins))


def data_type_errors(entries: list[Any], options: Mapping[str, Any]) -> list[Any]:
    """The extra checks bean-check applies to plugin-produced directive values."""
    from beancount.ops.validation import HARDCORE_VALIDATIONS

    found = [error for validate in HARDCORE_VALIDATIONS for error in validate(entries, options)]  # type: ignore[no-untyped-call]
    # A directive a plugin made without a file or a line is one such error's source.
    return [error if _has_three_fields(error) else _completed(error, None, lambda: None) for error in found]


def load_file(
    entry: Path | str,
    *,
    offline: bool | None = None,
    strict: bool | None = None,
    origins: tuple[str, ...] | None = None,
    root: Path | None = None,
    now: float | None = None,
    opener: OpenerDirector | None = None,
    snapshot: LedgerSnapshot | None = None,
    check_types: bool = False,
) -> tuple[list[Any], list[Any], dict[str, Any]]:
    """Drop-in `loader.load_file` with managed includes resolved.

    For call sites that need the per-source records, `load_with_sources`
    returns them alongside. Write gates use `check_types` to compare the same
    data-type errors that bean-check reports, including on cached loads.
    """
    loaded = load_with_sources(
        Path(entry),
        offline=offline,
        strict=strict,
        origins=origins,
        root=root,
        now=now,
        opener=opener,
        snapshot=snapshot,
    )
    if loaded.sources:
        loaded.options["bea_managed_price_sources"] = [source_json(source) for source in loaded.sources]
    errors = [*loaded.errors, *data_type_errors(loaded.entries, loaded.options)] if check_types else loaded.errors
    return loaded.entries, errors, loaded.options


@dataclass(frozen=True)
class PortableExport:
    """A self-contained copy of the ledger with local price files."""

    output: Path
    files: tuple[str, ...]
    sources: tuple[ManagedSource, ...]
    errors: list[Any]
    overwritten: tuple[str, ...] = ()


def export_portable(
    entry: Path,
    output: Path | None = None,
    *,
    allow_errors: bool = False,
    force: bool = False,
    offline: bool | None = None,
    strict: bool | None = None,
    origins: tuple[str, ...] | None = None,
    root: Path | None = None,
    now: float | None = None,
    opener: OpenerDirector | None = None,
) -> PortableExport:
    """Snapshot the ledger with local price files and relative includes.

    Each managed feed lands at `prices/<ALIAS>.beancount` under the output
    directory as a `custom "bea-managed-source"` marker directive plus the
    exact effective text the load parsed, so the next pipeline stage replays
    the mapping and stock Beancount checks the tree untouched. The copies drop
    a UTF-8 byte-order mark and spell account names in NFC, which `bea` reads
    past and stock Beancount does not (w1/680). An unavailable source refuses
    the export naming it, unless `allow_errors` carries the marker alone.
    """
    from bea_engine.ledger.write import LedgerSnapshot, on_read_only_file_system, read_only_refusal
    from bea_engine.protocol import AuthError, LedgerError, UsageError

    loaded = load_with_sources(
        entry, offline=offline, strict=strict, origins=origins, root=root, now=now, opener=opener
    )
    failed = [source for source in loaded.sources if source.revision is None]
    if failed and not allow_errors:
        names = ", ".join(f"{source.alias} ({source.url})" for source in failed)
        raise UsageError(
            f"Cannot export: managed price source {names} is unavailable. "
            "Retry, or pass --allow-errors to export with its marker only."
        )
    # A plugin that fails to import cannot be copied, and its active line would
    # run whatever module an earlier snapshot left in the destination, changing
    # the balances the copy reports (w5/929).
    unimportable = [
        match.group(1)
        for error in loaded.errors
        if (match := re.match(r'Error importing "([^"]+)"', str(getattr(error, "message", "")))) is not None
    ]
    if unimportable:
        names = ", ".join(f'"{name}"' for name in dict.fromkeys(unimportable))
        raise UsageError(
            f"Cannot export: plugin {names} cannot be imported, so the snapshot's copy could not run it and an "
            "older snapshot's module could stand in for it. Restore the module or remove its plugin line. "
            "Nothing was written."
        )
    # Beancount globs each relative include joined to its file's folder, which
    # it does not escape, so a copy in `ledger [2026]-export/` loaded none of
    # its includes (w1/421). The default name leaves the glob characters out.
    stem = re.sub(r"[][*?]", "", entry.stem).strip() or "ledger"
    target = expand_path(output or entry.parent / f"{stem}-export", "--output")
    snapshot = LedgerSnapshot.capture(entry)
    # An encrypted file is copied as it is, so a URL include inside it cannot
    # be pointed at a price file nor commented out (w1/512).
    hidden = [
        f'{path}:{span.line} include "{span.target}"'
        for path, span in _encrypted_includes(snapshot)
        if is_url_include_target(span.target)
    ]
    if hidden:
        raise UsageError(
            f"Cannot export: {'; '.join(hidden)} is inside an encrypted file, which the export copies as it is, so "
            "the copy would keep the URL instead of a price file. Move the include to a plaintext ledger file. "
            "Nothing was written."
        )
    # A refused URL include is no source, so the check above never saw it, and
    # the "self-contained" snapshot kept the URL for stock tools to fail on
    # (w5/479). Refused alike; `--allow-errors` comments it out as the load does.
    refused = refused_includes(snapshot, origins)
    if refused and not allow_errors:
        refusals = "; ".join(f'include "{url}" was refused: {why}' for url, why in refused.items())
        raise UsageError(
            f"Cannot export: {refusals}. Remove it, or pass --allow-errors to export with it commented out."
        )
    # `resolve()` for a destination that does not exist yet, too: `absolute()`
    # leaves `..` in place, so `books/not-created/..` compared unequal to
    # `books` and slipped past the guard below — then `mkdir(parents=True)`
    # created the missing component and the writes followed `..` straight back
    # into the ledger, rewriting the customer's own `main.bean`.
    #
    # `resolve()` is the right tool rather than stripping `..` textually: it
    # resolves symlinks in the ancestors that do exist *and* normalizes the
    # rest, so a destination reached through a symlinked parent is compared as
    # the directory it truly names.
    resolved_target = target.resolve()
    for path in snapshot.contents:
        if resolved_target == path.parent.resolve():
            raise UsageError(
                f"Cannot export into {target}: it holds {path.name}, which the export would overwrite. "
                "Choose an empty or dedicated directory."
            )
    destinations: dict[Path, Path] = {}
    external_paths: list[Path] = []
    # Classified by the file each path truly names. Snapshot paths keep a
    # lexical `..` (`books/../shared/accounts.bean`), which `relative_to`
    # accepted as `../shared/accounts.bean`: the copy was written beside the
    # export instead of in it, over whatever lived there, and the include kept
    # pointing outside the snapshot.
    home = snapshot.root.parent.resolve()
    # A file the ledger reaches again under another name is loaded once, from
    # its first include (w5/433), so the export copies it once and comments
    # out the repeat: two plain copies would load it twice.
    duplicates = _duplicate_members(snapshot)
    for path in snapshot.contents:
        if path in duplicates:
            continue
        if path == snapshot.root:
            # The root keeps its own name even when it is a link elsewhere.
            destinations[path] = target / path.name
            continue
        try:
            destinations[path] = target / path.resolve().relative_to(home)
        except ValueError:
            external_paths.append(path)
    # Where the copied plugin packages land is planned first: a relocated
    # include or a generated feed placed inside one becomes one more package
    # resource, and a plugin enumerating its resources read it, changing the
    # snapshot's prices (w5/1017). Their directories are reserved below.
    modules, package_directories, packages = _export_plugin_modules(loaded, snapshot, target)
    package_names = {_name_key(package) for package in packages}
    # Reserve every in-tree name before allocating relocated copies, whatever
    # order the includes use. The resulting snapshot must survive moving to a
    # case- or normalization-insensitive volume, like managed-feed names do.
    owned = {_name_key(dest) for dest in destinations.values()}
    shared = target / "_shared"
    while _name_key(shared) in package_names:
        shared = target / f"{shared.name}-files"
    external = 0
    for path in external_paths:
        while True:
            external += 1
            candidate = shared / f"{external:02d}-{path.name}"
            if _name_key(candidate) not in owned:
                break
        destinations[path] = candidate
        owned.add(_name_key(candidate))
    # Allocated against the copied files, not independently of them. A ledger
    # may legitimately keep its own `prices/BTC-USD.beancount` beside a managed
    # `BTC-USD` feed; the two maps used to be built in isolation, so the feed
    # wrote straight over the copy — the manual price vanished and the snapshot
    # included one file twice. The copies keep their relative paths, because
    # that is what makes the export portable, so the generated file is the one
    # that moves.
    taken = set(destinations.values())
    # The directory moves for the same reason. An included file literally named
    # `prices` is copied to `prices`, where the feeds wanted a directory: the
    # copy was written, then `mkdir` died on a raw `FileExistsError` (w5/191).
    feed_dir = _free_feed_directory(target, taken | set(packages))
    feed_files: dict[str, Path] = {}
    for source in loaded.sources:
        feed_files[source.url] = _free_feed_path(feed_dir, source.alias, taken)
        taken.add(feed_files[source.url])
    by_target = {
        include.target: feed_files[source.url] for source in loaded.sources for include in source.included_from
    }
    repeats = {
        (include.target, include.file, include.line)
        for source in loaded.sources
        for include in source.included_from[1:]
    }
    # Checked as a whole plan before the first write. A destination that is
    # already one of the ledger's own files — through a symlink, or a hard
    # link no path comparison can see — would be written straight through
    # into the books, so identity is compared, not spelling.
    attachments, document_roots = _export_attachments(loaded, snapshot, destinations, target, home)
    attachments.update(modules)
    # The directories the export makes whether or not a file lands in them: a
    # copied plugin package's own, and each `documents` root, which Beancount
    # fails the load without (w1/394).
    folders = [*package_directories, *document_roots]
    # One file in two roles (an include that is also a document, or that sits
    # inside a copied plugin package) is one planned copy, and the ledger's own
    # carries the rewritten includes; planned twice it collided with itself
    # (w5/971).
    ledger_sources = {dest: path for path, dest in destinations.items()}
    for dest in [dest for dest in attachments if dest in ledger_sources]:
        if _same_source(attachments[dest], ledger_sources[dest]):
            del attachments[dest]
    planned = [*destinations.values(), *feed_files.values(), *attachments]
    # Distinct spellings may still be one destination: a pre-existing symlink
    # inside the snapshot, hard links, or case/Unicode variants. --force must
    # never let one planned copy replace another one during the same export.
    destination_names: dict[str, Path] = {}
    identities: dict[tuple[int, int], Path] = {}
    for dest in planned:
        keys = (_name_key(dest), _name_key(dest.resolve()))
        other = next((destination_names[key] for key in keys if key in destination_names), None)
        for key in keys:
            destination_names[key] = dest
        if dest.exists():
            info = dest.stat()
            identity = (info.st_dev, info.st_ino)
            other = other or identities.get(identity)
            identities[identity] = dest
        if other is not None:
            raise UsageError(
                f"Cannot export: {other} and {dest} name the same destination. "
                "Choose an empty or dedicated directory. Nothing was written."
            )
    for dest in planned:
        if not dest.exists():
            continue
        for ledger_file in [*snapshot.contents, *attachments.values()]:
            if os.path.samefile(dest, ledger_file):
                raise UsageError(
                    f"Cannot export: {dest} is the source file {ledger_file} (a link to it), "
                    "which the export would overwrite. Choose an empty or dedicated directory. "
                    "Nothing was written."
                )
    # Nor may a planned file land where one of the ledger's own include globs
    # would read it back: the snapshot would silently join the books (w5/072).
    # Nor one of a nearby ledger that includes this one: a year file's default
    # `<name>-export/` sat under its root's `books/**/*.bean`, and the root
    # counted every holding twice (w1/688).
    from bea_engine.ledger.write import include_claims, includer_patterns

    nearby = includer_patterns(entry)
    claim = include_claims([*snapshot.patterns, *nearby])

    def joins(claimed_by: str) -> str:
        if claimed_by in snapshot.patterns:
            return (
                f"would become part of the ledger being exported — its include pattern {claimed_by} matches that "
                "path. Choose a directory outside the ledger's includes. Nothing was written."
            )
        written, holder = nearby[claimed_by]
        return (
            f'would become part of a ledger that includes {entry}: include "{written}" in {holder} matches that '
            "path. Pass --output a directory outside that ledger's includes. Nothing was written."
        )

    for dest in planned:
        claimed_by = None if dest.exists() else claim(dest.resolve())
        if claimed_by is not None:
            raise UsageError(f"Cannot export: {dest} {joins(claimed_by)}")
    # So may a directory the export creates: `-o txns/p.bean` under
    # `include "txns/*.bean"` made a directory the glob then read as an
    # include, and every later load failed on it (w5/814).
    directories = {parent for dest in planned for parent in dest.parents if parent.is_relative_to(target)}
    directories |= {
        directory for folder in folders for directory in (folder, *folder.parents) if directory.is_relative_to(target)
    }
    for directory in sorted(directories):
        claimed_by = None if directory.exists() else claim(directory.resolve())
        if claimed_by is not None:
            raise UsageError(f"Cannot export: the directory {directory} {joins(claimed_by)}")
    # An include that matches no file would resolve, in an existing output tree,
    # to whatever an earlier snapshot left there: the deleted source's
    # transactions came back and the copy passed `check` (w5/929).
    missing = _unresolved_includes(snapshot)
    # One whose file is there but whose folder name or pattern the loader
    # reads as a glob is no missing file to restore (w1/421).
    explained = [f"{where} cannot match: {cause}" for where, cause in missing if cause is not None]
    if explained:
        raise UsageError(f"Cannot export: {'; '.join(explained)} Nothing was written.")
    if missing:
        raise UsageError(
            f"Cannot export: {'; '.join(where for where, _ in missing)} — no such file, so the snapshot would load "
            "whatever an earlier export left at that path instead. Restore the file or remove the include. "
            "Nothing was written."
        )
    # An encrypted file's include lines travel as they are: each must find in
    # the copy exactly the copies of what it finds in the ledger (w1/512).
    stuck = _stuck_encrypted_includes(snapshot, destinations, duplicates, planned)
    if stuck:
        raise UsageError(
            f"Cannot export: {'; '.join(stuck)}. The export copies an encrypted file as it is and cannot rewrite "
            "its includes; move the include to a plaintext ledger file. Nothing was written."
        )
    # Nor may the copy land where its own includes cannot match: in a folder
    # whose name the loader reads as a glob, every relative include the copy
    # carries matches nothing, and the "self-contained" snapshot loaded in
    # neither bea nor bean-check while the export reported success (w1/421).
    from bea_engine.include_glob import unmatchable_folder_cause
    from bea_engine.ledger.text import is_encrypted_member, iter_includes

    for path, original in snapshot.contents.items():
        cause = None if path in duplicates else unmatchable_folder_cause(os.path.abspath(destinations[path].parent))
        if cause is None:
            continue
        content = (
            snapshot.source(path)
            if is_encrypted_member(path)
            else _rewrite_export_includes(
                original, path, snapshot.patterns, destinations, by_target, repeats, duplicates, refused
            )
        )
        if any(not os.path.isabs(span.target) for span in iter_includes(content)):
            raise UsageError(
                f"Cannot export into {target}: {cause} Pass --output a folder whose path has no [ or ]. "
                "Nothing was written."
            )
    # And an export writes inside the directory it was given, or nowhere.
    for dest in [*planned, *folders]:
        if not dest.resolve().is_relative_to(resolved_target):
            raise UsageError(f"Cannot export: {dest} would land outside {target}. Nothing was written.")
    # The directories the plan needs are part of the plan. A regular file at
    # `output/sub` passed every check above while `output/sub/accounts.bean`
    # was planned, so the root was copied before `mkdir` failed on the include
    # and the export left half a ledger behind. `--force` replaces files the
    # export writes; it does not remove what stands where a directory must be.
    for dest in planned:
        blocker = _destination_blocker(dest)
        if blocker is not None:
            needs = "a file" if blocker == dest else "a directory"
            raise UsageError(
                f"Cannot export into {target}: {blocker} is in the way of {dest}, where the export needs {needs}. "
                "Move it or choose another directory; --force does not remove it. Nothing was written."
            )
    for directory in folders:
        if directory.is_dir():
            continue
        blocker = directory if directory.exists() or directory.is_symlink() else _destination_blocker(directory)
        if blocker is not None:
            raise UsageError(
                f"Cannot export into {target}: {blocker} is in the way of {directory}, where the export needs a "
                "directory. Move it or choose another directory; --force does not remove it. Nothing was written."
            )
    # The plan is checked against itself as well as the disk: one planned file
    # standing where another needs a directory (an included file named
    # `_shared` beside an include from outside the tree) is on no disk yet, so
    # the loop above passes it and the second write fails after the first.
    # Folded like the equal destinations above: a file `_SHARED` is in the way
    # of the `_shared/` directory on a case-insensitive volume (w5/867).
    files = {_name_key(dest): dest for dest in planned}
    # A folder the export makes needs its own name free as well.
    required = [(dest, dest.parents) for dest in planned] + [(dest, (dest, *dest.parents)) for dest in folders]
    for dest, directories_needed in required:
        inside = next((files[key] for parent in directories_needed if (key := _name_key(parent)) in files), None)
        if inside is not None:
            raise UsageError(
                f"Cannot export into {target}: the export would write {inside} as a file and {dest} inside it. "
                f"Rename the ledger file that becomes {inside.name}. Nothing was written."
            )
    # A file already at a planned destination is a file the export was never
    # given: the directory the user picked may be somebody else's ledger, and
    # replacing it reported success. Re-exporting into a previous snapshot is
    # the deliberate case, so `--force` is the way past it.
    existing = [dest for dest in planned if dest.exists() or dest.is_symlink()]
    if existing and not force:
        first = min(existing, key=lambda dest: str(dest))
        more = f" ({len(existing)} files in all)" if len(existing) > 1 else ""
        raise UsageError(
            f"Cannot export into {target}: it already holds {first}, which the export would overwrite{more}. "
            "Choose an empty or dedicated directory, or pass --force to overwrite. Nothing was written."
        )
    # A refresh copies a package's current files over an earlier copy, and a
    # resource since removed from the source stayed behind, still read by the
    # snapshot's plugin: a retired fee rule kept booking (w5/929). Unrelated
    # files elsewhere in the output are not the export's to judge.
    planned_names = {_name_key(dest) for dest in planned}
    # Directories too: an empty `rules/fee-on/` the source has since removed
    # stayed in the copy, and a plugin enabling rules by directory still
    # booked its fee (w5/1065). Every directory a planned file or planned
    # empty directory needs is current.
    planned_names |= {
        _name_key(directory)
        for dest in [*planned, *folders]
        for directory in (dest, *dest.parents)
        if directory.is_relative_to(target)
    }
    stale = sorted(
        path
        for package in packages
        if package.is_dir()
        for path in _package_members(package)
        if _name_key(path) not in planned_names
    )
    if stale:
        more = f" ({len(stale)} entries in all)" if len(stale) > 1 else ""
        raise UsageError(
            f"Cannot export into {target}: {stale[0]} is left from an earlier copy of a plugin package and is no "
            f"longer in the source{more}; the refreshed snapshot's plugin would still read it. Remove it or choose "
            "a fresh output directory. Nothing was written."
        )
    # Whether the filesystem will take the plan is part of the plan too. A
    # read-only directory surfaced as a raw `PermissionError: [Errno 13]` from
    # the first `mkdir`, with exit 1 as if the ledger had failed validation; it
    # is the filesystem refusing (exit 3), said before anything is written
    # (w5/279). A read-only mount says so: no chmod makes it writable (w1/532).
    for dest in [*planned, *folders]:
        if dest.is_file() and not os.access(dest, os.W_OK):
            if on_read_only_file_system(dest):
                raise read_only_refusal(target)
            raise AuthError(
                f"Cannot export into {target}: {dest} is read-only and cannot be replaced. Nothing was written."
            )
        holder = next((parent for parent in dest.parents if parent.is_dir()), None)
        # A write-only directory cannot be inspected as a portable snapshot.
        # Report its permission failure here, inside the answer boundary.
        if holder is not None and not os.access(holder, os.R_OK | os.X_OK):
            raise AuthError(
                f"Cannot export into {target}: the directory {holder.resolve()} is not readable/searchable. "
                "Nothing was written."
            )
        if not dest.exists() and holder is not None and not os.access(holder, os.W_OK | os.X_OK):
            if on_read_only_file_system(holder):
                raise read_only_refusal(target)
            raise AuthError(
                f"Cannot export into {target}: the directory {holder.resolve()} is not writable. Nothing was written."
            )
    written: list[str] = []
    at = time.time() if now is None else now
    # Every file is staged before any lands, and they all land in one
    # commit. Replaced one at a time, a stop between two files left the
    # snapshot half-written with nothing said, and the retry demanded
    # `--force` (w5/826); a stop or failure while staging now leaves the
    # destination as it was, directories included.
    created: list[Path] = []
    staged: list[tuple[Path, Path, Path]] = []
    try:
        with ExitStack() as copies:
            root_mode = _permission_bits(entry)
            respelled = _decomposed_account_parts(snapshot)
            for path, original in snapshot.contents.items():
                if path in duplicates:
                    continue
                dest = destinations[path]
                content = _rewrite_export_includes(
                    original, path, snapshot.patterns, destinations, by_target, repeats, duplicates, refused
                )
                if not is_encrypted_member(path):
                    content = _stock_text(content, respelled)
                staged.append((dest, *_stage_export(dest, content, _permission_bits(path), created, copies)))
            for dest, document in attachments.items():
                content = Path(document).read_bytes()
                staged.append((dest, *_stage_export(dest, content, _permission_bits(Path(document)), created, copies)))
            for source in loaded.sources:
                dest = feed_files[source.url]
                content = _export_feed_text(source, at).encode("utf-8")
                staged.append((dest, *_stage_export(dest, content, root_mode, created, copies)))
            for directory in folders:
                absent = [path for path in [directory, *directory.parents] if not path.exists()]
                for path in reversed(absent):
                    path.mkdir(mode=0o700)
                    created.append(path)
            from bea_engine import stopping

            with stopping.committing():
                for dest, copy, final in staged:
                    os.replace(copy, final)
                    written.append(str(dest))
    except BaseException as exc:
        if not written:
            for directory in reversed(created):
                with contextlib.suppress(OSError):
                    directory.rmdir()
        if not isinstance(exc, OSError):
            raise
        if exc.errno == errno.EROFS and not written:
            raise read_only_refusal(target) from exc
        # The checks above cannot see everything (a full disk, a directory
        # locked mid-run), so a failed write still says how far it got.
        done = (
            f"{len(written)} of {len(planned)} files were already written ({', '.join(sorted(written))}); "
            "the export is incomplete."
            if written
            else "Nothing was written."
        )
        error = AuthError if isinstance(exc, PermissionError) else LedgerError
        raise error(
            f"Cannot export into {target}: writing {dest} failed ({exc.strerror or type(exc).__name__}). {done}"
        ) from exc
    return PortableExport(
        output=target,
        files=tuple(sorted(written)),
        sources=loaded.sources,
        errors=list(loaded.errors),
        overwritten=tuple(sorted(str(dest) for dest in existing)),
    )


def _destination_blocker(dest: Path) -> Path | None:
    """The existing path that stops `dest` from being written as a file, if any.

    Either `dest` itself is a directory, or its nearest existing ancestor is
    something other than a directory.
    """
    if dest.is_dir():
        return dest
    for ancestor in dest.parents:
        if ancestor.is_dir():
            return None
        if ancestor.exists() or ancestor.is_symlink():
            return ancestor
    return None


def _export_attachments(
    loaded: LoadedLedger,
    snapshot: LedgerSnapshot,
    destinations: dict[Path, Path],
    target: Path,
    home: Path,
) -> tuple[dict[Path, Path], list[Path]]:
    """Where each `document` the ledger names goes in the export, and the `documents` roots it needs.

    Beancount checks that a document exists, so an export that copied only the
    ledger text failed stock `bean-check` for a source that passed it. A file
    under the root's directory is copied to the same relative place, which
    keeps every relative `document` path — and a relative `documents` option —
    resolving as before. What cannot travel that way is refused before
    anything is written rather than left pointing back at this machine: a
    file outside that tree, an absolute path in the directive, or a directive
    in an included file that the export relocates. So is a document whose
    file is not there at all, with or without `allow_errors`.

    Beancount fails the load when a `documents` root does not exist, too, and
    a root holding no dated document has no copied file to bring it along
    (w1/394). Each relative root that is a directory in the source is returned
    as the folder the export must create; one that the export's copy would
    resolve outside the export is refused like an outside file.
    """
    from beancount.core.data import Document

    from bea_engine.protocol import UsageError

    contents = snapshot.contents
    ledger_files = {path.resolve(): path for path in contents}
    unsupported: list[str] = []
    # Beancount joins a relative root onto the root file's directory, which
    # the export's copy of the root makes `target`. The spelling is kept, not
    # resolved, for the same reason a document's is: the copied option still
    # names `linked`, whatever it points at.
    source_dir = os.path.dirname(str(loaded.options.get("filename") or snapshot.root))
    roots: list[Path] = []
    for option_dir in loaded.options.get("documents") or []:
        if os.path.isabs(option_dir):
            unsupported.append(f'option "documents" "{option_dir}" (absolute)')
            continue
        root = Path(os.path.normpath(target / option_dir))
        if not Path(os.path.abspath(root)).is_relative_to(os.path.abspath(target)):
            unsupported.append(f'option "documents" "{option_dir}" (outside {home})')
        elif os.path.isdir(os.path.join(source_dir, option_dir)):
            roots.append(root)
    # Keyed by destination, valued by the file to copy. The destination keeps
    # the path exactly as the directive spells it: a symlink (`alias.pdf ->
    # receipt.pdf`, or a symlinked folder `linked/`) used to be resolved
    # first, so the export copied `receipt.pdf` while the copied ledger still
    # named `alias.pdf`, and two aliases of one receipt collapsed into a
    # single copy that neither name reached. The resolved file still decides
    # containment and what bytes travel; the copy is a plain file.
    attachments: dict[Path, Path] = {}
    # Beancount reports a `document` whose file is absent as a load error and
    # keeps the entry, so the plan held a source that was not there: the ledger
    # was written, then the copy died on a raw `FileNotFoundError` (w5/117).
    missing: list[str] = []
    for entry in loaded.entries:
        if not isinstance(entry, Document):
            continue
        document = Path(entry.filename).resolve()
        if not document.is_file():
            where = f"{Path(str(entry.meta.get('filename', ''))).name}:{int(entry.meta.get('lineno') or 0)}"
            missing.append(f"{document} (named by {where})")
            continue
        try:
            canonical = target / document.relative_to(home)
        except ValueError:
            unsupported.append(f"{document} (outside {home})")
            continue
        named_by = str(entry.meta.get("filename", ""))
        ledger = ledger_files.get(Path(named_by).resolve()) if named_by else None
        if ledger is None:
            attachments[canonical] = document
            continue
        line = int(entry.meta.get("lineno") or 0)
        lines = snapshot.source(ledger).decode("utf-8", "replace").split("\n")
        text = lines[line - 1] if 0 < line <= len(lines) else ""
        quoted = text.split('"')[1] if text.count('"') >= 2 else ""
        # Beancount joins a relative name onto its file's directory and
        # normalizes lexically, both here and when checking the export, so
        # the same relative spelling from the copied ledger is what must exist.
        spelled = os.path.relpath(os.path.normpath(entry.filename), os.path.dirname(os.path.abspath(named_by)))
        dest = Path(os.path.normpath(destinations[ledger].parent / spelled))
        try:
            relocated = ledger != snapshot.root and destinations[ledger] != target / ledger.resolve().relative_to(home)
        except ValueError:
            relocated = True
        if os.path.isabs(quoted) or relocated or not dest.is_relative_to(target):
            unsupported.append(f"{document} (named by {ledger.name}:{line})")
            continue
        attachments[dest] = document
    if missing:
        raise UsageError(
            "Cannot export: these document attachments do not exist as files: "
            + "; ".join(missing)
            + ". Restore them or remove the directives. Nothing was written."
        )
    if unsupported:
        raise UsageError(
            "Cannot export: these document attachments would not travel with the export: "
            + "; ".join(unsupported)
            + ". Keep documents beside the ledger and name them by relative path. Nothing was written."
        )
    return attachments, list(dict.fromkeys(roots))


def _unresolved_includes(snapshot: LedgerSnapshot) -> list[tuple[str, str | None]]:
    """Each local include in the captured graph that matches no file, as `file:line include "target"`.

    Paired with why it can never match a file that is there, when it cannot
    (`unmatchable_include_cause`), else None.
    """
    from bea_engine.include_glob import unmatchable_include_cause
    from bea_engine.ledger.text import iter_includes

    empty = {pattern for pattern, matches in snapshot.patterns.items() if not matches}
    if not empty:
        return []
    found = []
    for path in snapshot.contents:
        for span in iter_includes(snapshot.source(path)):
            if "://" not in span.target and str(path.parent / span.target) in empty:
                cause = unmatchable_include_cause(str(path), span.target, written=span.written)
                found.append((f'{path}:{span.line} include "{span.written}"', cause))
    return found


def _encrypted_includes(snapshot: LedgerSnapshot) -> Iterator[tuple[Path, Any]]:
    """Each include span inside an encrypted member of the closure, read from its plaintext in memory."""
    from bea_engine.ledger.text import is_encrypted_member, iter_includes

    for path in snapshot.contents:
        if is_encrypted_member(path):
            for span in iter_includes(snapshot.source(path)):
                yield path, span


def _stuck_encrypted_includes(
    snapshot: LedgerSnapshot, destinations: dict[Path, Path], duplicates: dict[Path, Path], planned: list[Path]
) -> list[str]:
    """Each local include inside an encrypted member that its unchanged copy would not keep, with why (w1/512).

    The copy reads a relative include beside itself, so it finds the same
    files only when each lands where the include points from the copy, and
    nothing else the export writes or the destination holds matches it. An
    absolute include keeps reading the source ledger.
    """
    from bea_engine.ledger.write import include_claims

    stuck = []
    landing = [(dest, dest.resolve()) for dest in planned]
    for path, span in _encrypted_includes(snapshot):
        if path in duplicates or is_url_include_target(span.target):
            continue
        where = f'{path}:{span.line} include "{span.target}"'
        if os.path.isabs(span.target):
            stuck.append(f"{where} is an absolute path, which the copy would still read from the source ledger")
            continue
        matches = snapshot.patterns.get(str(path.parent / span.target), ())
        home = destinations[path].parent
        expected = {_name_key(destinations[match]) for match in matches if match in destinations}
        for match in matches:
            spot = Path(os.path.normpath(home / os.path.relpath(match, path.parent)))
            if match in duplicates:
                stuck.append(f"{where} reaches {match}, which the ledger already includes under another name")
            elif _name_key(spot) != _name_key(destinations[match]):
                stuck.append(f"{where} reaches {match}, which the snapshot places at {destinations[match]}")
        relocated = str(home / span.target)
        claim = include_claims([relocated])
        found = {Path(os.path.normpath(other)) for other in glob.glob(relocated, recursive=True)}
        found |= {dest for dest, real in landing if claim(real) is not None}
        extra = sorted(other for other in found if _name_key(other) not in expected)
        if extra:
            stuck.append(f"{where} would also read {extra[0]} in the snapshot")
    return stuck


def _export_plugin_modules(
    loaded: LoadedLedger, snapshot: LedgerSnapshot, target: Path
) -> tuple[dict[Path, Path], list[Path], list[Path]]:
    """Where each plugin module that lives beside the ledger goes in the export.

    `option "insert_pythonpath"` puts the setting file's directory on the
    module path, so `plugin "myplug"` may name a `myplug.py` — or a package —
    sitting next to any ledger file that sets it, not only the root. The
    export copied the ledger text and not the module, so it reported success
    for a snapshot stock `bean-check` could not load (w5/094). Beancount
    merges those directories into `options["pythonpath"]`, while the merged
    `insert_pythonpath` flag stays the root's own; every listed directory is
    searched, first hit wins as the load resolves it, and a module travels to
    the same relative place, where the copied option finds it again. A module
    outside the ledger tree cannot travel, so the export refuses naming it;
    a plugin installed elsewhere is not the export's to carry. Keyed by
    destination like the document attachments, so the same collision and
    overwrite rules apply. Alongside, the package directories with no file to
    carry them, which the export creates empty, and where each copied package
    lands, so a refresh can see what an earlier copy left there.
    """
    from bea_engine.protocol import UsageError

    homes = list(dict.fromkeys(Path(entry).resolve() for entry in loaded.options.get("pythonpath") or ()))
    if not homes:
        return {}, [], []
    home = snapshot.root.parent.resolve()
    modules: dict[Path, Path] = {}
    directories: list[Path] = []
    packages: list[Path] = []
    plugins = [str(name) for name, _config in loaded.options.get("plugin") or []]
    wanted = {name.split(".", 1)[0] for name in plugins} | _sibling_imports(homes, loaded, snapshot)
    for top in sorted(wanted):
        # As Python's path finder resolves a name: the first directory holding
        # a module or a regular package wins; a directory without
        # `__init__.py` is one portion of a namespace package, and every
        # portion before the end of the path belongs to it (w5/969).
        holder = None
        portions: list[Path] = []
        for directory in homes:
            if (directory / f"{top}.py").is_file() or (directory / top / "__init__.py").is_file():
                holder = directory
                break
            if (directory / top).is_dir():
                portions.append(directory)
        if holder is not None:
            package = holder / top
            sources = _package_files(package, top) if package.is_dir() else [holder / f"{top}.py"]
            roots = [package] if package.is_dir() else []
        elif portions:
            sources = [path for portion in portions for path in _package_files(portion / top, top)]
            roots = [portion / top for portion in portions]
        else:
            continue
        packages += [target / root.relative_to(home) for root in roots if root.resolve().is_relative_to(home)]
        for source in sources:
            # The copy keeps the spelling the import finds; the resolved file
            # decides containment and what bytes travel.
            try:
                source.resolve().relative_to(home)
                dest = target / source.relative_to(home)
                if source.is_dir():
                    directories.append(dest)
                else:
                    modules[dest] = source
            except ValueError:
                raise UsageError(
                    f"Cannot export: plugin module {top!r} loads from {source}, outside the ledger tree, "
                    "so the snapshot could not load it. Keep the module beside the root ledger so it "
                    "travels with the export. Nothing was written."
                ) from None
    return modules, directories, packages


def _package_files(package: Path, top: str) -> list[Path]:
    """Every file a local plugin package carries, its resources as well as its modules,
    and each of its directories that holds no file.

    Only the `.py` files travelled, so a package reading its own
    `settings.json` through `importlib.resources` exported with exit 0 and the
    snapshot failed to load (w5/868). Bytecode caches are rebuilt where the
    snapshot loads. What cannot travel as a plain file is refused, not
    dropped: a linked directory, a pipe or device, a file this user cannot read.
    """
    from bea_engine.protocol import UsageError

    def refuse(path: Path, reason: str) -> UsageError:
        return UsageError(
            f"Cannot export: plugin package {top!r} holds {path}, {reason}, so the snapshot's copy of the "
            "package would be incomplete. Replace or remove it. Nothing was written."
        )

    def unlistable(error: OSError) -> None:
        # `os.walk` skipped a directory it could not list, so its resources
        # were left out of a snapshot reported as complete (w5/879).
        raise refuse(Path(str(error.filename)), "a directory this user cannot list")

    files: list[Path] = []
    for directory, subdirectories, names in os.walk(package, onerror=unlistable):
        subdirectories[:] = sorted(name for name in subdirectories if name != "__pycache__")
        for name in subdirectories:
            if os.path.islink(os.path.join(directory, name)):
                raise refuse(Path(directory, name), "a linked directory the export does not follow")
        # A directory holding nothing but bytecode or nothing at all still
        # belongs to the package: a plugin listing its empty `rules/` failed
        # in a snapshot that left it out (w5/868). Its path stands for it.
        if not subdirectories and not [name for name in names if not name.endswith((".pyc", ".pyo"))]:
            files.append(Path(directory))
            continue
        for name in sorted(names):
            path = Path(directory, name)
            if path.suffix in {".pyc", ".pyo"}:
                continue
            try:
                status = path.stat()
            except OSError:
                raise refuse(path, "a link to nothing") from None
            if not stat.S_ISREG(status.st_mode):
                raise refuse(path, "which is not a regular file")
            if not os.access(path, os.R_OK):
                raise refuse(path, "which this user cannot read")
            files.append(path)
    return files


def _package_members(package: Path) -> list[Path]:
    """The files and directories an exported package copy holds, bytecode caches aside."""
    return [
        Path(directory, name)
        for directory, subdirectories, names in os.walk(package)
        if "__pycache__" not in Path(directory).relative_to(package).parts
        for name in [*names, *(sub for sub in subdirectories if sub != "__pycache__")]
        if not name.endswith((".pyc", ".pyo"))
    ]


def _sibling_imports(homes: list[Path], loaded: LoadedLedger, snapshot: LedgerSnapshot) -> set[str]:
    """Top-level modules under the ledger's module path that the local plugins import.

    A plugin importing `helper.py` from its own directory exported without
    it, and the snapshot failed with `No module named 'helper'` (w5/327).
    Importing each plugin as the load does (a cached load ran none of them,
    with every `insert_pythonpath` directory on the path in load order)
    leaves its imports in `sys.modules`; those whose file sits at the top of
    one of those directories travel too.

    An import inside the plugin function, or a resource opened by package
    name, happens only when the function runs, which a cached load skipped.
    So each local plugin function runs once more here on a copy of the
    entries. A package without `__init__.py` has no `__file__`; its `__path__`
    locations say where it lives (w5/880).

    The copy is of the entries as written, not the loaded ones: a plugin that
    skips what it has already processed returned at once on the loaded
    entries of a cached load, never reaching its import, and the snapshot
    lacked the helper that a cold export carried (w5/968).
    """
    import importlib

    written = _written_entries(snapshot)

    bases = [directory.resolve() for directory in homes]

    def local(module: Any) -> bool:
        return any(_below_any(location, bases) for location in _module_locations(module))

    plugins = [(str(name), config) for name, config in loaded.options.get("plugin") or []]
    saved = list(sys.path)
    for directory in reversed(homes):
        sys.path.insert(0, str(directory))
    try:
        for name, config in plugins:
            try:
                module = importlib.import_module(name)
            except Exception:  # noqa: BLE001 - the load reports a plugin that cannot import
                continue
            if not local(module):
                continue
            for function_name in getattr(module, "__plugins__", ()):
                function = getattr(module, function_name, None)
                if not callable(function):
                    continue
                try:
                    arguments = (list(written if written is not None else loaded.entries), dict(loaded.options))
                    function(*arguments) if config is None else function(*arguments, config)
                except Exception:  # noqa: BLE001 - a plugin that fails is the load's to report
                    continue
    finally:
        sys.path[:] = saved
    tops: set[str] = set()
    for name, module in list(sys.modules.items()):
        top = name.split(".", 1)[0]
        for location in _module_locations(module):
            # Every search directory it sits under, not the first: with the
            # root and `plugins/` both on the path, `plugins/qa_helper.py` is
            # `qa_helper.py` under the second and was matched against the
            # first alone, so the helper was dropped (w5/970).
            relatives = _relatives(location, bases)
            if relatives:
                if any(relative.parts and relative.parts[0] in (f"{top}.py", top) for relative in relatives):
                    tops.add(top)
                break
    return tops


def _same_source(left: Path, right: Path) -> bool:
    """Whether two paths are one file."""
    try:
        return os.path.samefile(left, right)
    except OSError:
        return False


def _written_entries(snapshot: LedgerSnapshot) -> list[Any] | None:
    """The ledger's directives as its files spell them, before any plugin; None when they cannot be read."""
    from beancount.core import data
    from beancount.parser import parser

    try:
        entries: list[Any] = []
        for path, content in snapshot.contents.items():
            parsed, _, _ = parser.parse_string(
                content.decode("utf-8", errors="replace").removeprefix("\ufeff"), report_filename=str(path)
            )
            entries.extend(parsed)
        return list(data.sorted(entries))
    except Exception:  # noqa: BLE001 - the loaded entries stand in
        return None


def _module_locations(module: Any) -> list[str]:
    """Where a module lives: its file, or every directory of a namespace package."""
    location = getattr(module, "__file__", None)
    if location:
        return [str(location)]
    try:
        return [str(path) for path in getattr(module, "__path__", ())]
    except TypeError:
        return []


def _relatives(location: str, bases: list[Path]) -> list[Path]:
    """The location relative to each base it sits under."""
    try:
        absolute = Path(location).resolve()
    except OSError:
        return []
    found: list[Path] = []
    for base in bases:
        try:
            found.append(absolute.relative_to(base))
        except ValueError:
            continue
    return found


def _relative_to_any(location: str, bases: list[Path]) -> Path | None:
    try:
        absolute = Path(location).resolve()
    except OSError:
        return None
    for base in bases:
        try:
            return absolute.relative_to(base)
        except ValueError:
            continue
    return None


def _below_any(location: str, bases: list[Path]) -> bool:
    return _relative_to_any(location, bases) is not None


def _free_feed_directory(target: Path, taken: set[Path]) -> Path:
    """The directory the generated feeds go in: `prices`, unless a copied file has that name.

    Deterministic like the feed names: `prices`, then `prices-managed`, then numbered.
    """
    owned = {_name_key(path) for path in taken}
    candidate = target / "prices"
    suffix = 0
    while _name_key(candidate) in owned:
        suffix += 1
        candidate = target / ("prices-managed" if suffix == 1 else f"prices-managed-{suffix}")
    return candidate


def _free_feed_path(directory: Path, alias: str, taken: set[Path]) -> Path:
    """Where a generated feed goes, never over a path something else owns.

    Deterministic, so re-exporting the same tree produces the same names: the
    plain `<alias>.beancount` when it is free, then `-managed`, then numbered.
    """
    # Compared as a case-insensitive, normalization-insensitive volume compares
    # names — the macOS default. `prices/btc-usd.beancount` and the `BTC-USD`
    # feed's file are one file there, and an exact-path test let the feed text
    # replace the copy (w5/189). Folded on every platform, so the names do not
    # depend on where the export ran and the snapshot survives moving.
    owned = {_name_key(path) for path in taken}
    candidate = directory / f"{alias}.beancount"
    suffix = 0
    while _name_key(candidate) in owned:
        suffix += 1
        stem = f"{alias}-managed" if suffix == 1 else f"{alias}-managed-{suffix}"
        candidate = directory / f"{stem}.beancount"
    return candidate


def _name_key(path: Path) -> str:
    """One key for every spelling a case-insensitive volume reads as `path`."""
    return unicodedata.normalize("NFC", unicodedata.normalize("NFD", str(path)).casefold())


def _permission_bits(path: Path) -> int:
    """A source's permission bits, which its exported copy keeps."""
    return stat.S_IMODE(path.stat().st_mode)


def _stage_export(dest: Path, content: bytes, mode: int, created: list[Path], copies: ExitStack) -> tuple[Path, Path]:
    """Stage one exported file beside `dest`, no more readable than its source (w5/316).

    `write_bytes` and `copyfile` applied the umask: a `0600` ledger, its
    includes and its receipts came out `0644` beside the private originals,
    under directories at `0755`. New directories are created `0700` and
    appended to `created`; the file is created private and then given its
    source's bits, so it is never briefly open to others. Returns the staged
    copy and the path it replaces; `copies` removes the copy unless it was
    moved into place.
    """
    from bea_engine import stopping

    stopping.check()
    missing = [parent for parent in [dest.parent, *dest.parent.parents] if not parent.exists()]
    for parent in reversed(missing):
        parent.mkdir(mode=0o700)
        created.append(parent)
    # Staged beside it and renamed into place: written in place, a write that
    # failed partway (a full disk, a size limit) left a truncated copy under
    # "Nothing was written", and the retry was refused as an overwrite
    # (w5/409). A destination link is followed, as before.
    final = dest.resolve() if dest.is_symlink() else dest
    staged = final.with_name(f".bea-{secrets.token_hex(8)}.tmp")
    copies.callback(staged.unlink, missing_ok=True)
    copies.enter_context(stopping.staged(staged))
    fd = os.open(staged, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as stream:
        if hasattr(os, "fchmod"):
            os.fchmod(stream.fileno(), mode)
        else:
            # Windows has no fchmod; chmod by name sets the one bit it keeps (read-only).
            os.chmod(staged, mode)
        stream.write(content)
        stream.flush()
        os.fsync(stream.fileno())
    return staged, final


def _rewrite_export_includes(
    original: bytes,
    path: Path,
    patterns: dict[str, tuple[Path, ...]],
    destinations: dict[Path, Path],
    by_target: dict[str, Path],
    repeats: set[tuple[str, str, int]],
    duplicates: dict[Path, Path],
    refused: Collection[str] = (),
) -> bytes:
    """Rewrite one copied file's includes as portable relative targets.

    Local includes follow their files to the new tree, managed URLs become
    the sibling price files — the first include of each feed; a repeat becomes
    a comment on its own line, as the load treats it — and anything the loader
    left unresolved stays byte-identical so stock tools report it the same way.
    """
    from bea_engine.ledger.text import iter_includes
    from bea_engine.ledger.write import literal_include

    content = original
    dest = destinations[path]
    for span in sorted(iter_includes(content), key=lambda item: item.start, reverse=True):
        if span.target in refused:
            content = _swap_line(content, span.line, f"; refused URL include: {span.target}\n".encode())
            continue
        feed = by_target.get(span.target)
        if feed is not None:
            if (span.target, str(path), span.line) in repeats:
                # The load keeps a feed's first include and ignores repeats.
                # Pointing every one at the same local file made a snapshot
                # stock Beancount refuses as a duplicate filename (w5/100).
                content = _swap_line(content, span.line, f"{_ALREADY_INCLUDED_LINE}\n".encode())
                continue
            replacement = literal_include(os.path.relpath(feed, dest.parent))
            content = content[: span.start] + replacement.encode() + content[span.end :]
            continue
        matches = [match for match in patterns.get(str(path.parent / span.target), ()) if match not in duplicates]
        if matches:
            replacement = "\ninclude ".join(
                literal_include(os.path.relpath(destinations[p], dest.parent)) for p in matches
            )
            content = content[: span.start] + replacement.encode() + content[span.end :]
        elif patterns.get(str(path.parent / span.target)):
            # Every match is a file already included under another name.
            content = _swap_line(content, span.line, f"; already included under another name: {span.target}\n".encode())
    return content


def _decomposed_account_parts(snapshot: LedgerSnapshot) -> list[bytes]:
    """Each account component the plaintext members spell outside NFC, longest first."""
    from bea_engine.ledger.text import account_and_string_spans, is_encrypted_member

    parts = {
        part
        for path, content in snapshot.contents.items()
        if not content.isascii() and not is_encrypted_member(path)
        for kind, start, end, _ in account_and_string_spans(content)
        if kind == "ACCOUNT"
        for part in content[start:end].split(b":")
    }
    return sorted((part for part in parts if _nfc(part) != part), key=lambda part: (-len(part), part))


def _nfc(raw: bytes) -> bytes:
    text = raw.decode("utf-8", errors="surrogateescape")
    return unicodedata.normalize("NFC", text).encode("utf-8", errors="surrogateescape")


def _stock_text(content: bytes, parts: list[bytes]) -> bytes:
    """One copied file as stock Beancount must see it to read what `bea` reads (w1/680).

    `bea` skips a leading byte-order mark and reads the text as NFC, so a copy
    of the original bytes lost its first directive, or held an account that no
    `open` declares. Only names change: accounts, a plugin's module name, and
    the ledger's own account `parts` where a root-name option, a plugin's
    configuration or a stored query repeats them. Payees, narrations, comments
    and the paths of includes and documents keep their bytes.
    """
    from bea_engine.compat import UTF8_BOM
    from bea_engine.ledger.text import account_and_string_spans

    content = content.removeprefix(UTF8_BOM)
    if content.isascii():
        return content
    pieces: list[bytes] = []
    done = 0
    for kind, start, end, before in account_and_string_spans(content):
        written = content[start:end]
        if kind == "ACCOUNT" or before == (b"plugin",):
            name = _nfc(written)
        elif before[:1] in ((b"plugin",), (b"query",)) or (
            before[:1] == (b"option",) and before[1:] and before[1].startswith((b'"name_', b'"account_'))
        ):
            name = written
            for part in parts:
                name = name.replace(part, _nfc(part))
        else:
            continue
        pieces += [content[done:start], name]
        done = end
    return b"".join([*pieces, content[done:]])


def _export_feed_text(source: ManagedSource, at: float) -> str:
    """A marker directive the next stage replays, plus the effective text."""
    if source.revision is None:
        day = datetime.fromtimestamp(at, UTC).strftime("%Y-%m-%d")
        marker = f'{day} custom "bea-managed-source" "{source.alias}" "{source.url}" "none" "unknown" "unknown" 0\n'
        cause = source.error or _NO_CACHED_REVISION
        return f"; bea-managed-error: {cause}\n{marker}"
    effective = source.effective_text or ""
    day = max(source.effective_dates) if source.effective_dates else _iso_day(source.fetched_at, at)
    marker = (
        f'{day} custom "bea-managed-source" "{source.alias}" "{source.url}" '
        f'"{source.revision}" "{source.observed_at or "unknown"}" "{source.fetched_at or "unknown"}" '
        f"{source.shadowed_count}\n"
    )
    return f"{marker}{effective}" if effective.endswith("\n") or not effective else f"{marker}{effective}\n"


def _iso_day(stamp: str | None, at: float) -> str:
    if stamp:
        return stamp[:10]
    return datetime.fromtimestamp(at, UTC).strftime("%Y-%m-%d")


__all__ = [
    "EffectiveFeed",
    "IncludeRef",
    "LoadedLedger",
    "ManagedSource",
    "OFFLINE_ENV",
    "ORIGINS_ENV",
    "PortableExport",
    "STRICT_ENV",
    "apply_ledger_price_precedence",
    "collect_ledger_price_pairs",
    "data_type_errors",
    "export_portable",
    "load_file",
    "load_with_sources",
]
