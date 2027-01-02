"""Many managed price feeds in one request (ADR 018 section 1, amended 2027-01-01).

beancount.io answers up to 500 pairs in one `POST /prices/batch`, each with the
ETag and the text its own GET sends. A load with several feeds due asks there
first. A pair the batch leaves out of its answer here is fetched with a GET, as
every pair of a host without the endpoint is.
"""

from __future__ import annotations

import json
import re
import time
from collections import defaultdict
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from http.client import HTTPException, InvalidURL
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import OpenerDirector, Request

from bea_engine.managed_prices import (
    MAX_BODY_BYTES,
    USER_AGENT,
    FetchedFeed,
    FetchFailed,
    NotModified,
    http_failure,
    price_opener,
    read_capped,
    run_bounded,
    transport_failure,
)

BATCH_PAIRS = 100
"""Pairs per request: a small answer, so one slow request holds up few pairs."""

BATCH_SECONDS = 20
"""The time every batch of one load shares, so an outage costs a command this much at most."""

MAX_BATCHES = 2
"""Batches at once; the price service runs two for one client."""

MAX_BATCH_BYTES = 8 * MAX_BODY_BYTES
_MAX_RETRY_AFTER_SECONDS = 5
_UNKNOWN_NAME_RE = re.compile(r'^unknown price (?:pair|alias) "')


@dataclass(frozen=True)
class FeedAsk:
    """One due feed, with the ETag of the revision the cache holds, if any."""

    url: str
    alias: str
    etag: str | None


@dataclass(frozen=True)
class BatchAnswer:
    """What the batch said of one feed, and the ETag it was asked with."""

    etag: str | None
    result: NotModified | FetchedFeed | FetchFailed


@dataclass(frozen=True)
class _NoEndpoint:
    """The host does not answer batches: every pair needs its own GET."""


@dataclass(frozen=True)
class _Busy:
    """A 429 or 503 that names a wait short enough to sit out."""

    seconds: int
    failure: FetchFailed


def fetch_batches(
    asks: Sequence[FeedAsk], *, opener: OpenerDirector | None = None, seconds: float = BATCH_SECONDS
) -> dict[str, BatchAnswer]:
    """The batch's answer per URL; a URL it does not hold needs a GET.

    No credential is sent: the endpoint is public, and a login that expired is
    then no reason to go without prices.
    """
    deadline = time.monotonic() + seconds
    by_origin: defaultdict[str, list[FeedAsk]] = defaultdict(list)
    for ask in asks:
        parts = urlsplit(ask.url)
        by_origin[f"{parts.scheme}://{parts.netloc}"].append(ask)
    chunks = [
        (origin, group[start : start + BATCH_PAIRS])
        for origin, group in by_origin.items()
        for start in range(0, len(group), BATCH_PAIRS)
    ]
    chunks = [(origin, chunk) for origin, chunk in chunks if len(chunk) > 1]
    answers: dict[str, BatchAnswer] = {}
    if not chunks:
        return answers
    with ThreadPoolExecutor(max_workers=MAX_BATCHES, thread_name_prefix="managed-price-batch") as pool:
        for found in pool.map(lambda job: _fetch_chunk(*job, deadline=deadline, opener=opener), chunks):
            answers.update(found)
    return answers


def _fetch_chunk(
    origin: str, asks: list[FeedAsk], *, deadline: float, opener: OpenerDirector | None
) -> dict[str, BatchAnswer]:
    def attempt() -> _Outcome:
        left = deadline - time.monotonic()
        late = FetchFailed(reason="timeout", message=f"timed out after {BATCH_SECONDS} seconds")
        if left <= 0:
            return late
        return run_bounded(lambda: _exchange(f"{origin}/prices/batch", asks, left, opener), left) or late

    outcome = attempt()
    if isinstance(outcome, _Busy):
        if outcome.seconds < deadline - time.monotonic():
            time.sleep(outcome.seconds)
            outcome = attempt()
        if isinstance(outcome, _Busy):
            outcome = outcome.failure
    if isinstance(outcome, FetchFailed):
        # A GET would meet the same outage, one pair at a time.
        return {ask.url: BatchAnswer(ask.etag, outcome) for ask in asks}
    if isinstance(outcome, _NoEndpoint):
        return {}
    found: dict[str, BatchAnswer] = {}
    for ask, item in zip(asks, outcome, strict=True):
        result = _result_of(item, ask)
        if result is not None:
            found[ask.url] = BatchAnswer(ask.etag, result)
    return found


type _Outcome = list[Any] | FetchFailed | _Busy | _NoEndpoint


def _exchange(url: str, asks: list[FeedAsk], timeout: float, opener: OpenerDirector | None) -> _Outcome:
    """One batch request: its results in request order, or why there are none."""
    pairs = [{"pair": ask.alias, "etag": ask.etag} if ask.etag else {"pair": ask.alias} for ask in asks]
    request = Request(
        url,
        method="POST",
        data=json.dumps({"pairs": pairs}).encode("utf-8"),
        headers={"Accept": "application/json", "Content-Type": "application/json", "User-Agent": USER_AGENT},
    )
    deadline = time.monotonic() + timeout
    try:
        with (opener or price_opener()).open(request, timeout=timeout) as response:
            body = read_capped(response, MAX_BATCH_BYTES, deadline)
    except HTTPError as error:
        return _refused(error)
    except (ValueError, InvalidURL, URLError, OSError, HTTPException) as error:
        return transport_failure(error, url, BATCH_SECONDS)
    return _NoEndpoint() if body is None else _parse(body, asks)


def _refused(error: HTTPError) -> _Outcome:
    if error.code == 501 or (300 <= error.code < 500 and error.code not in {408, 429}):
        return _NoEndpoint()
    failure = http_failure(error)
    wait = (error.headers.get("Retry-After") or "") if error.headers else ""
    if error.code in {429, 503} and wait.isdigit() and 0 < int(wait) <= _MAX_RETRY_AFTER_SECONDS:
        return _Busy(int(wait), failure)
    return failure


def _parse(body: bytes, asks: list[FeedAsk]) -> list[Any] | _NoEndpoint:
    """The results, or `_NoEndpoint` for a body that does not answer these pairs."""
    try:
        results = json.loads(body)["results"]
        named = [item["pair"] for item in results]
    except (ValueError, TypeError, KeyError):
        return _NoEndpoint()
    return results if named == [ask.alias.upper() for ask in asks] else _NoEndpoint()


def _result_of(item: dict[str, Any], ask: FeedAsk) -> NotModified | FetchedFeed | FetchFailed | None:
    """One pair's result, or None when only a GET can answer it."""
    status, text, etag, error = (item.get(key) for key in ("status", "body", "etag", "error"))
    if status == 200 and isinstance(text, str):
        if len(text.encode("utf-8", "surrogatepass")) > MAX_BODY_BYTES:
            return FetchFailed(reason="too-large", message=f"body exceeds {MAX_BODY_BYTES} bytes")
        return FetchedFeed(text=text, etag=etag if isinstance(etag, str) else None)
    if status == 304 and ask.etag:
        return NotModified()
    if status == 404 and isinstance(error, str) and _UNKNOWN_NAME_RE.match(error):
        return http_failure(404)
    if status == 503 and ask.etag:
        return http_failure(503)
    # A commodity's own page lists its pairs, and only a GET makes the service
    # load a history it has not stored yet.
    return None
