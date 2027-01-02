"""Managed price includes, mirrored from ADR 015 for local resolution (w1/m29).

A ledger line `include "https://beancount.io/prices/BTC-USD"` is a registered
price request, not a general remote file include. This module holds the three
decisions the hosted ledger service makes before a feed ever reaches the
engine: the URL policy (ADR 015 section 2), the bounded fetch (section 3),
and price-only validation (section 4), plus the identity check that stops a
wrong instrument replacing a right one (section 10). Caching, load-path
resolution, and status views build on these and live in later m29 tasks.

The mirror is line-by-line where the contract fixes behavior: the same
origin and alias rules, the same five-second timeout, 1 MiB body cap, and
500-URL load cap, the same price-only grammar, and the same refusal
reasons. The frontend may relay a cloud credential for the exact production
HTTPS price origin; additional allowed origins never receive that credential.
Local and offline ledger use remains independent of login.
"""

from __future__ import annotations

import os
import re
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import Decimal
from hashlib import sha256
from http.client import HTTPException, IncompleteRead, InvalidURL
from typing import BinaryIO, Literal
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import (
    HTTPRedirectHandler,
    OpenerDirector,
    Request,
    build_opener,
    getproxies,
)

from bea_engine import price_credential

DEFAULT_ORIGINS = ("https://beancount.io",)
"""The origin allowlist when nothing else is configured (ADR 015 section 2)."""

FETCH_TIMEOUT_SECONDS = 5
"""The whole-exchange fetch budget, mirroring the hosted five-second timeout."""

MAX_BODY_BYTES = 1024 * 1024
"""The 1 MiB incremental body cap (ADR 015 section 3)."""

MAX_URLS_PER_LOAD = 500
"""Distinct managed URLs one ledger load may resolve (ADR 015 section 3)."""

USER_AGENT = "bea managed-prices"

_PRICES_PATH_RE = re.compile(r"^/prices/([A-Za-z0-9._-]{1,64})$")
_URL_TARGET_RE = re.compile(r"^[a-z][a-z0-9+.-]*://", re.IGNORECASE)
# The feed grammar is a strict subset of what Beancount's lexer accepts:
# separators are spaces and tabs only (no Unicode whitespace, form feed, or
# vertical tab), digits are ASCII, and a metadata key carries its colon.
# Anything looser validates a body that then fails to parse in the ledger.
_BLANK_RE = re.compile(r"^[ \t]*$")
_COMMENT_RE = re.compile(r"^[ \t]*;")
_HEADER_RE = re.compile(r"^;\s*([a-z][a-z0-9_-]*)\s*:\s*(.+?)\s*$")
# A commodity ends in a letter or digit, as Beancount's lexer reads one:
# `BTC-` lexed as `BTC` and a minus sign, a negative price, and `BTC.` broke
# every load (w5/377).
_FEED_COMMODITY = r"[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?"
_PRICE_RE = re.compile(
    rf"^([0-9]{{4}}-[0-9]{{2}}-[0-9]{{2}})[ \t]+price[ \t]+({_FEED_COMMODITY})[ \t]+([0-9]+(?:\.[0-9]+)?)[ \t]+"
    rf"({_FEED_COMMODITY})[ \t]*(?:;.*)?$"
)
_METADATA_RE = re.compile(r"^[ \t]+([a-z][A-Za-z0-9_-]*):[ \t]*(.*?)[ \t]*$")
_METADATA_VALUE_RE = re.compile(r'^(?:"[^"\\]*"|TRUE|FALSE|[0-9]{4}-[0-9]{2}-[0-9]{2}|-?[0-9]+(?:\.[0-9]+)?)$')
_METADATA_KEYS = frozenset({"price-source", "price-kind", "observed-at", "provisional"})
_HEADER_KEYS = frozenset({"alias", "commodity", "quote", "source", "revision"})
_MAX_COMMODITY_LENGTH = 24
_MAX_NUMBER_LENGTH = 40
_CHUNK_BYTES = 64 * 1024


@dataclass(frozen=True)
class AllowedUrl:
    """An include target the policy accepts, with its canonical fetch URL."""

    allowed: Literal[True] = True
    url: str = ""
    alias: str = ""


@dataclass(frozen=True)
class RefusedUrl:
    """An include target the policy rejects, with the reason why."""

    allowed: Literal[False] = False
    detail: str = ""


def is_url_include_target(target: str) -> bool:
    """Whether an include target is a URL rather than a file path or glob."""
    return _URL_TARGET_RE.match(target) is not None


def _origin(scheme: str, hostname: str, port: int | None) -> str:
    """`scheme://host[:port]` as a browser's `URL.origin` spells it: lower case, default port dropped."""
    scheme = scheme.lower()
    host = hostname.lower()
    if ":" in host:
        host = f"[{host}]"
    if port is not None and port != {"http": 80, "https": 443}.get(scheme):
        host += f":{port}"
    return f"{scheme}://{host}"


def normalize_origin(entry: str) -> str | None:
    """A `MANAGED_PRICE_ORIGINS` entry as the origin includes are compared with, or None.

    Compared raw, `https://beancount.io/` — the trailing slash a browser copy
    carries — `https://Beancount.io` and `https://beancount.io:443` each
    refused the very origin they name (w5/480). The hosted service reads the
    setting through `URL.origin`, so both engines now agree. An entry that is
    not an absolute http(s) URL is dropped, as it is there.
    """
    try:
        parts = urlsplit(entry.strip())
        hostname, port = parts.hostname, parts.port
    except ValueError:
        return None
    if parts.scheme.lower() not in {"http", "https"} or not hostname:
        return None
    return _origin(parts.scheme, hostname, port)


def parse_managed_price_url(target: str, origins: tuple[str, ...] = DEFAULT_ORIGINS) -> AllowedUrl | RefusedUrl:
    """Decide whether an include target is an allowed managed price URL.

    The origin must be allowlisted, the path exactly `/prices/<ALIAS>`, and
    the URL must carry no credentials, query string, or fragment. An empty
    allowlist disables the feature. Anything refused here keeps the existing
    "not a repository path" behavior, so the allowlist is the only way a
    remote host can ever be fetched.
    """
    if not origins:
        return RefusedUrl(detail="managed price includes are disabled")
    try:
        parts = urlsplit(target)
        hostname = parts.hostname
        port = parts.port
    except ValueError:
        return RefusedUrl(detail=f"{target!r} is not an allowed managed price source: not a valid URL")
    if not parts.scheme or not hostname:
        return RefusedUrl(detail=f"{target!r} is not an allowed managed price source: not a valid URL")
    if parts.username is not None or parts.password is not None:
        return RefusedUrl(detail=f"{target!r} is not an allowed managed price source: it must not carry credentials")
    origin = _origin(parts.scheme, hostname, port)
    if origin not in origins:
        return RefusedUrl(
            detail=f"{target!r} is not an allowed managed price source: origin {origin} is not allowlisted"
        )
    if parts.query or parts.fragment:
        return RefusedUrl(
            detail=f"{target!r} is not an allowed managed price source: it must not carry a query string or fragment"
        )
    match = _PRICES_PATH_RE.match(parts.path)
    # `.` and `..` are dot segments, which servers resolve away: `/prices/..`
    # fetched `/`, and an export wrote it as a hidden `...beancount` (w5/645).
    if not match or match.group(1) in {".", ".."}:
        return RefusedUrl(
            detail=f"{target!r} is not an allowed managed price source: "
            "the path must be /prices/<ALIAS> (letters, digits, . _ -)"
        )
    return AllowedUrl(url=f"{origin}{parts.path}", alias=match.group(1))


class ManagedPriceBudget:
    """The per-load count of distinct managed URLs, capped at `MAX_URLS_PER_LOAD`.

    Resolution registers each URL it fetches; the first distinct URL past the
    cap is refused before any network call, so one ledger cannot fan out
    without bound.
    """

    def __init__(self, limit: int = MAX_URLS_PER_LOAD) -> None:
        self._limit = limit
        self._seen: set[str] = set()

    def claim(self, url: str) -> bool:
        """Register `url`; False means the load already spent its budget."""
        if url in self._seen:
            return True
        if len(self._seen) >= self._limit:
            return False
        self._seen.add(url)
        return True


@dataclass(frozen=True)
class NotModified:
    """The feed is unchanged since `etag`; the cached revision still serves."""

    kind: Literal["not-modified"] = "not-modified"


@dataclass(frozen=True)
class FetchedFeed:
    """A freshly fetched body with the ETag the server sent, if any."""

    kind: Literal["fetched"] = "fetched"
    text: str = ""
    etag: str | None = None


@dataclass(frozen=True)
class FetchFailed:
    """A fetch that produced no body, with a machine-readable reason."""

    kind: Literal["failed"] = "failed"
    reason: Literal[
        "timeout", "network", "redirect", "http", "too-large", "not-utf8", "auth", "forbidden", "not-found", "provider"
    ] = "network"
    message: str = ""


class _RefuseRedirect(HTTPRedirectHandler):
    """Let 3xx answers surface as errors instead of being followed."""

    def redirect_request(  # type: ignore[override]
        self,
        _req: Request,
        _fp: BinaryIO,
        _code: int,
        _msg: str,
        _headers: object,
        _newurl: str,
    ) -> None:
        return None


def price_opener() -> OpenerDirector:
    """An opener that follows no redirect; one may serve several threads."""
    return build_opener(_RefuseRedirect)


def read_capped(fp: BinaryIO, limit: int, deadline: float | None = None) -> bytes | None:
    """Read `fp` up to `limit` bytes; None when the body would exceed it.

    With a `deadline` (a `time.monotonic()` instant) the whole body must
    arrive by then or `TimeoutError` is raised: the socket timeout bounds a
    single read, so a server dripping bytes would otherwise stall the load
    for as long as it likes. `read1` returns whatever one receive delivered,
    which lets the loop check the clock between trickles; a plain `read`
    would block until the declared length arrived.
    """
    read: Callable[[int], bytes] = getattr(fp, "read1", fp.read) if hasattr(type(fp), "read1") else fp.read
    chunks: list[bytes] = []
    total = 0
    while True:
        if deadline is not None and time.monotonic() > deadline:
            raise TimeoutError("the response body did not arrive in time")
        chunk = read(_CHUNK_BYTES)
        if not chunk:
            return b"".join(chunks)
        total += len(chunk)
        if total > limit:
            return None
        chunks.append(chunk)


#: Where the deployment sends callers who are not signed in.
_LOGIN_PATH = "/auth/login"


def _is_login_redirect(location: str, url: str) -> bool:
    """Whether a refused 3xx is the login wall rather than an unexpected hop.

    Matching the raw `Location` against a set of literal spellings was too
    exact to do its job: the endpoint answers a signed-out request with
    `http://…/auth/login?next=…`, only the `https://` spelling was listed, and
    the single most likely failure of the whole feature fell through to
    "redirects are not followed (HTTP 302)" — a transport detail that never
    mentions authentication.

    Comparing the parsed path, and the host only when the target carries one,
    means scheme, query and a trailing slash cannot hide a login wall. This
    decides the wording only: the redirect is refused either way, and a hop to
    anywhere else keeps the transport message, because that genuinely is an
    unexpected redirect rather than a sign-in prompt.
    """
    target = urlsplit(location)
    if target.path.rstrip("/") != _LOGIN_PATH:
        return False
    return not target.netloc or target.hostname == urlsplit(url).hostname


def _listed_pair_urls(text: str, url: str) -> list[str]:
    """The feeds a 200 lists instead of prices, or none for any other body.

    The price service answers a name that is one side of its pairs
    (`/prices/VTI`) with their URLs, one a line. Each is rebuilt from the alias
    the URL policy read, so nothing else in the body can reach a message.
    """
    asked = urlsplit(url)
    origins = (_origin(asked.scheme, asked.hostname or "", asked.port),)
    pairs: list[str] = []
    for line in text.splitlines():
        if not line:
            continue
        listed = parse_managed_price_url(line, origins)
        if not isinstance(listed, AllowedUrl):
            return []
        pairs.append(listed.url)
    return pairs


def _first_pairs(pairs: list[str]) -> str:
    """Up to three of `pairs`, a USD one first: BTC has nineteen, listed by name."""
    first = sorted(pairs, key=lambda pair: not pair.endswith("-USD"))[:3]
    return " or ".join(filter(None, [", ".join(first[:-1]), first[-1]]))


_MALFORMED_REPLY = "the price service sent a malformed HTTP response"


def _unusable_proxy(url: str) -> str | None:
    """Name the proxy setting urllib could not use for `url`, never its value (w1/494).

    The value can carry the proxy's password, so only the variable is named:
    urllib uses the setting for the URL's scheme, and every spelling holding
    that value is named so clearing one does not leave another in force.
    """
    scheme = urlsplit(url).scheme
    value = getproxies().get(scheme)
    if not value:
        return None
    names = sorted(
        name for name, setting in os.environ.items() if name.lower() == f"{scheme}_proxy" and setting == value
    )
    if not names:
        return f"the system's {scheme} proxy setting is not a usable proxy URL"
    if len(names) == 1:
        return f"{names[0]} is not a usable proxy URL; correct it, or unset it for bea"
    return f"{' and '.join(names)} are not usable proxy URLs; correct them, or unset them for bea"


#: Set by the frontend when the shell's `BEA_API_URL` names another server
#: than the managed service: that server's `BEA_TOKEN` and login are not sent
#: to beancount.io, so neither is the remedy for a refused price fetch (w1/492).
_OTHER_SERVER_ENV = "BEA_MANAGED_PRICE_OTHER_SERVER"


def _login_remedy(usual: str) -> str:
    """How to bring beancount.io a credential it accepts, from the shell this load runs in."""
    if os.environ.get(_OTHER_SERVER_ENV) != "1":
        return usual
    return (
        "BEA_API_URL names another server, whose BEA_TOKEN or login is not sent here: run bea cloud login "
        "with BEA_API_URL, BEA_DASHBOARD_URL and BEA_TOKEN unset, or keep these prices in a local file "
        "with bea price export."
    )


def _relayed_credential(url: str) -> tuple[bool, str, str | None]:
    """Whether `url` may carry the frontend's credential, then the bearer and login problem it carries."""
    if not isinstance(parse_managed_price_url(url, DEFAULT_ORIGINS), AllowedUrl):
        return False, "", None
    return True, price_credential.token(), os.environ.get("BEA_MANAGED_PRICE_AUTH_ERROR")


def credential_fingerprint(url: str) -> str:
    """Which credential a fetch of `url` carries, in a form safe to cache (w1/309).

    A short digest of the bearer, never the bearer itself: the feed cache
    keeps it beside an auth failure so a later run can tell whether that
    failure was about the credential it brings. A login problem the frontend
    reported stands for itself, and no credential at all reads `none`.
    """
    _, token, auth_state = _relayed_credential(url)
    if auth_state:
        return f"login-{auth_state}"
    if not token:
        return "none"
    return "sha256:" + sha256(token.encode("utf-8", "surrogatepass")).hexdigest()[:16]


def fetch_managed_price_feed(
    url: str,
    *,
    etag: str | None = None,
    timeout_seconds: int = FETCH_TIMEOUT_SECONDS,
    max_body_bytes: int = MAX_BODY_BYTES,
    opener: OpenerDirector | None = None,
) -> NotModified | FetchedFeed | FetchFailed:
    """GET a feed with a timeout, no redirects, and an incremental byte cap.

    A frontend-supplied bearer is sent only to the canonical HTTPS price
    endpoint. No cookie or ledger identity is sent and redirects are refused.
    An unchanged feed answers 304 against `etag` without a body.

    The exchange runs on a worker joined for `timeout_seconds`, because that
    is the only place one wall-clock limit can cover all of it: the socket
    timeout bounds a single read, and the status line and headers are read
    inside the opener, where a server sending one header line every few
    seconds keeps every read short for as long as it likes. An abandoned
    worker closes its own response once the server lets go of it.
    """
    result = run_bounded(
        lambda: _exchange(
            url, etag=etag, timeout_seconds=timeout_seconds, max_body_bytes=max_body_bytes, opener=opener
        ),
        timeout_seconds,
    )
    return result or _timed_out(timeout_seconds)


def run_bounded[T](exchange: Callable[[], T], seconds: float) -> T | None:
    """What `exchange` returns on a worker thread, or None when `seconds` pass first."""
    outcome: list[T] = []
    failure: list[BaseException] = []

    def work() -> None:
        try:
            outcome.append(exchange())
        except BaseException as error:
            failure.append(error)

    worker = threading.Thread(target=work, name="managed-price-fetch", daemon=True)
    worker.start()
    worker.join(seconds)
    if failure:
        raise failure[0]
    return outcome[0] if outcome else None


def _timed_out(seconds: int) -> FetchFailed:
    return FetchFailed(reason="timeout", message=f"timed out after {seconds} seconds")


def http_failure(answer: HTTPError | int) -> FetchFailed:
    """What an error status means for a feed, apart from a login wall."""
    code = answer if isinstance(answer, int) else answer.code
    headers = None if isinstance(answer, int) else answer.headers
    if code == 403:
        return FetchFailed(
            reason="forbidden",
            message="HTTP 403: this account cannot access the price source. Check account access.",
        )
    if code == 404:
        return FetchFailed(
            reason="not-found",
            message="HTTP 404: unknown price source. Choose an available pair at https://beancount.io/live-prices.",
        )
    if code >= 500:
        return FetchFailed(reason="provider", message=f"HTTP {code}: price service unavailable. Retry later.")
    if 300 <= code < 400:
        return FetchFailed(reason="redirect", message=f"redirects are not followed (HTTP {code})")
    retry_after = headers.get("Retry-After") if headers else None
    if retry_after and not retry_after.isdigit():
        retry_after = None
    return FetchFailed(
        reason="http",
        message=f"HTTP {code} (retry after {retry_after})" if retry_after else f"HTTP {code}",
    )


def transport_failure(error: Exception, url: str, timeout_seconds: int) -> FetchFailed:
    """Why a request got no HTTP answer that can be read."""
    if isinstance(error, (ValueError, InvalidURL)):
        # urllib parses the proxy setting inside `open`: `http:/proxy` raised a
        # ValueError quoting the whole URL, password included, past the failure
        # record, so every load failed even with a cached revision (w1/494).
        # A proxy port that is not a number fails here too, as InvalidURL.
        proxy = _unusable_proxy(url)
        if proxy is not None:
            return FetchFailed(reason="network", message=proxy)
        if isinstance(error, InvalidURL):
            return FetchFailed(reason="network", message=_MALFORMED_REPLY)
        return FetchFailed(reason="network", message="Could not reach the price service")
    if isinstance(error, (URLError, OSError)):
        reason = getattr(error, "reason", error)
        if isinstance(reason, TimeoutError) or "timed out" in str(reason):
            return _timed_out(timeout_seconds)
        return FetchFailed(reason="network", message="Could not reach the price service")
    # Not HTTP at all, or headers past http.client's limits: a captive
    # portal, a broken proxy, the wrong service on the port. urllib wraps
    # none of these, and an escape here would skip the failure record that
    # lets the cached revision keep serving.
    return FetchFailed(reason="network", message=_MALFORMED_REPLY)


def _exchange(
    url: str,
    *,
    etag: str | None,
    timeout_seconds: int,
    max_body_bytes: int,
    opener: OpenerDirector | None,
) -> NotModified | FetchedFeed | FetchFailed:
    """The request, the answer and the capped body, each read bounded by the socket timeout."""
    request = Request(url, method="GET", headers={"Accept": "text/plain", "User-Agent": USER_AGENT})
    trusted, token, auth_state = _relayed_credential(url)
    if auth_state or (
        token and (not token.isascii() or any(c.isspace() or ord(c) < 32 or ord(c) == 127 for c in token))
    ):
        return FetchFailed(
            reason="auth",
            message="Login expired or invalid. " + _login_remedy("Run bea cloud login, or replace BEA_TOKEN."),
        )
    if token:
        request.add_header("Authorization", f"Bearer {token}")
    if etag:
        request.add_header("If-None-Match", etag)
    dial = opener or price_opener()
    deadline = time.monotonic() + timeout_seconds
    try:
        response = dial.open(request, timeout=timeout_seconds)
    except HTTPError as error:
        if error.code == 304:
            return NotModified()
        if trusted and (
            error.code == 401
            or (300 <= error.code < 400 and _is_login_redirect(error.headers.get("Location", ""), url))
        ):
            message = "Credential rejected" if token else "Not logged in"
            remedy = _login_remedy("Run bea cloud login, or set/replace BEA_TOKEN.")
            return FetchFailed(reason="auth", message=f"{message}. {remedy}")
        return http_failure(error)
    except (ValueError, InvalidURL, URLError, OSError, HTTPException) as error:
        return transport_failure(error, url, timeout_seconds)
    # Only 200 arrives here: any other status raises HTTPError above, and the
    # redirect handler turns 3xx into that error instead of following it.
    try:
        with response:
            body = read_capped(response, max_body_bytes, deadline)
    except TimeoutError:
        return FetchFailed(reason="timeout", message=f"timed out after {timeout_seconds} seconds")
    except (OSError, IncompleteRead):
        return FetchFailed(reason="network", message="Could not read the price response")
    except HTTPException:
        return FetchFailed(reason="network", message=_MALFORMED_REPLY)
    if body is None:
        return FetchFailed(reason="too-large", message=f"body exceeds {max_body_bytes} bytes")
    # A connection that closes early reads as a short body, not an error, so
    # compare with the declared length: a truncated feed is a failed fetch,
    # never a new revision the next 304 would pin.
    declared = (response.headers.get("Content-Length") or "").strip()
    if declared.isdigit() and len(body) < int(declared):
        return FetchFailed(
            reason="network",
            message=f"response ended early ({len(body)} of {int(declared)} bytes)",
        )
    try:
        text = body.decode("utf-8")
    except UnicodeDecodeError:
        return FetchFailed(reason="not-utf8", message="body is not valid UTF-8")
    if pairs := _listed_pair_urls(text, url):
        return FetchFailed(
            reason="not-found",
            message=f"no such price pair; did you mean {_first_pairs(pairs)}? "
            "Choose one at https://beancount.io/live-prices.",
        )
    return FetchedFeed(text=text, etag=response.headers.get("ETag"))


@dataclass(frozen=True)
class PricePoint:
    """One validated price with its 1-based feed line and observed-at stamp."""

    line: int
    date: str
    base: str
    quote: str
    observed_at: str | None


@dataclass(frozen=True)
class FeedSummary:
    """What validation records about a feed: headers, pair, and prices."""

    alias: str | None
    commodity: str
    quote: str
    source: str | None
    revision: str | None
    latest_observed_at: str | None
    prices: tuple[PricePoint, ...] = ()


@dataclass(frozen=True)
class ValidFeed:
    """A body that is pure price directives with allowlisted metadata."""

    ok: Literal[True] = True
    feed: FeedSummary = field(default_factory=lambda: FeedSummary(None, "", "", None, None, None))


@dataclass(frozen=True)
class InvalidFeed:
    """A body that fails price-only validation, with the reason and line."""

    ok: Literal[False] = False
    reason: str = ""
    line: int | None = None


def _iso_date(text: str) -> bool:
    try:
        date.fromisoformat(text)
    except ValueError:
        return False
    return True


def observed_instant(stamp: str | None) -> float | None:
    """An `observed-at` stamp as a POSIX instant, or None when unparseable.

    A stamp without an offset, or a bare date, reads as UTC: the same feed
    must age the same way whatever the machine's time zone is.
    """
    if stamp is None:
        return None
    try:
        moment = datetime.fromisoformat(stamp[:-1] + "+00:00" if stamp.endswith("Z") else stamp)
    except ValueError:
        return None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=UTC)
    return moment.timestamp()


def _unquote(value: str) -> str:
    if len(value) >= 2 and value.startswith('"') and value.endswith('"'):
        return value[1:-1]
    return value


def validate_managed_price_text(text: str) -> ValidFeed | InvalidFeed:
    """Validate a feed body against the price-only grammar.

    Every non-blank line must be a comment, a `price` directive, or an
    indented allowlisted metadata line attached to the preceding price. All
    directives must share one commodity pair, which must agree with the
    header when the header names it. Zero directives is a failure, and any
    other directive rejects the whole body without partial ingestion.
    """
    headers: dict[str, str] = {}
    prices: list[PricePoint] = []
    current: PricePoint | None = None
    # Lines split the way Beancount and the precedence pass count them: on
    # "\n" only, so a stray U+2028 or form feed never shifts a line number.
    for index, raw in enumerate(text.split("\n")):
        line_number = index + 1
        line = raw.removesuffix("\r")
        # Beancount ends a directive at a blank line or a comment at column 0,
        # so metadata after one is an indented line under nothing: `unexpected
        # INDENT` for every command once the body replaced the last good
        # revision (w5/478). An indented comment belongs to the point above.
        if _BLANK_RE.match(line):
            current = None
            continue
        if _COMMENT_RE.match(line):
            if not line[0].isspace():
                current = None
            elif current is None:
                return InvalidFeed(reason="indented comment without a preceding price directive", line=line_number)
            header = _HEADER_RE.match(line)
            if header and header.group(1) in _HEADER_KEYS and header.group(1) not in headers:
                headers[header.group(1)] = header.group(2)
            continue
        price = _PRICE_RE.match(line)
        if price:
            day, base, number, quote = price.group(1), price.group(2), price.group(3), price.group(4)
            if not _iso_date(day):
                return InvalidFeed(reason=f"invalid date {day}", line=line_number)
            if len(base) > _MAX_COMMODITY_LENGTH or len(quote) > _MAX_COMMODITY_LENGTH:
                return InvalidFeed(reason="commodity name too long", line=line_number)
            if len(number) > _MAX_NUMBER_LENGTH or Decimal(number) <= 0:
                return InvalidFeed(reason=f"price must be a finite positive decimal (got {number})", line=line_number)
            if base == quote:
                return InvalidFeed(reason=f"price quotes {base} in itself", line=line_number)
            current = PricePoint(line=line_number, date=day, base=base, quote=quote, observed_at=None)
            prices.append(current)
            continue
        metadata = _METADATA_RE.match(line)
        if metadata:
            key, value = metadata.group(1), metadata.group(2)
            if current is None:
                return InvalidFeed(reason="metadata without a preceding price directive", line=line_number)
            if key not in _METADATA_KEYS:
                return InvalidFeed(reason=f"metadata key {key} is not allowed in a price feed", line=line_number)
            if not _METADATA_VALUE_RE.match(value):
                return InvalidFeed(
                    reason=f"metadata value for {key} is not a string, boolean, date, or number",
                    line=line_number,
                )
            if key == "observed-at":
                prices[-1] = PricePoint(
                    line=current.line,
                    date=current.date,
                    base=current.base,
                    quote=current.quote,
                    observed_at=_unquote(value),
                )
                current = prices[-1]
            continue
        return InvalidFeed(reason="only price directives, their metadata, and comments are allowed", line=line_number)
    if not prices:
        return InvalidFeed(reason="no price directives", line=None)
    base, quote = prices[0].base, prices[0].quote
    for point in prices:
        if point.base != base or point.quote != quote:
            return InvalidFeed(
                reason=f"mixed commodity pairs ({base}/{quote} and {point.base}/{point.quote})",
                line=point.line,
            )
    header_commodity = headers.get("commodity")
    if header_commodity is not None and header_commodity != base:
        return InvalidFeed(
            reason=f"header commodity {header_commodity} does not match price directives ({base})",
            line=None,
        )
    header_quote = headers.get("quote")
    if header_quote is not None and header_quote != quote:
        return InvalidFeed(reason=f"header quote {header_quote} does not match price directives ({quote})", line=None)
    # Latest by instant, like the hosted parser: comparing the text would rank
    # `10:09+14:00` after `20:08Z` although it happened thirteen hours sooner.
    latest: str | None = None
    latest_instant = float("-inf")
    for point in prices:
        instant = observed_instant(point.observed_at)
        if instant is not None and instant > latest_instant:
            latest_instant = instant
            latest = point.observed_at
    return ValidFeed(
        feed=FeedSummary(
            alias=headers.get("alias"),
            commodity=base,
            quote=quote,
            source=headers.get("source"),
            revision=headers.get("revision"),
            latest_observed_at=latest,
            prices=tuple(prices),
        )
    )


def _canonical_alias(alias: str) -> str:
    """The alias with case and separators removed, so `BTC-USD` meets `btc_usd`."""
    return re.sub(r"[^A-Za-z0-9]", "", alias).upper()


def is_feed_commodity(text: str) -> bool:
    """Whether `text` is a commodity the feed grammar accepts."""
    return re.fullmatch(_FEED_COMMODITY, text) is not None


def check_feed_identity(
    validation: ValidFeed | InvalidFeed, alias: str, previous: tuple[str, str] | None
) -> ValidFeed | InvalidFeed:
    """Reject a well-formed feed that names the wrong instrument.

    The header alias must agree with the requested one, ignoring case and
    separators, and the commodity pair must match the revision it would
    replace, so a wrong instrument can never silently replace a right one.
    """
    if not validation.ok:
        return validation
    feed = validation.feed
    if feed.alias is not None and _canonical_alias(feed.alias) != _canonical_alias(alias):
        return InvalidFeed(reason=f"feed alias {feed.alias} does not match the requested {alias}", line=None)
    if previous is not None and (previous[0] != feed.commodity or previous[1] != feed.quote):
        return InvalidFeed(
            reason=f"feed pair {feed.commodity}/{feed.quote} does not match the cached {previous[0]}/{previous[1]}",
            line=None,
        )
    return validation


def feed_revision_id(etag: str | None, text: str) -> str:
    """The revision id for a fetched body: the ETag made key-safe, else the body SHA-256."""
    if etag:
        safe = re.sub(r"[^A-Za-z0-9._-]", "", etag.removeprefix("W/").replace('"', ""))
        # Not a name the cache keeps for itself: `ETag: "head"` wrote its record
        # over head.json, and a leading dot hid the files (w5/645). In any case:
        # `HEAD.json` is head.json on a case-insensitive volume (w5/862).
        if 0 < len(safe) <= 128 and safe.casefold() != "head" and safe[0].isalnum():
            return safe
    return sha256(text.encode("utf-8")).hexdigest()
