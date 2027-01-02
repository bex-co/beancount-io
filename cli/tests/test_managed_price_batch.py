"""A load with several managed feeds due asks for them in batches, and falls back to a GET."""

from __future__ import annotations

import json
import threading
import time
from collections.abc import Callable, Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest

from bea_engine import managed_load, managed_price_batch
from bea_engine.managed_price_cache import ResolvedFeed

Answer = dict[str, Any]


def _text(alias: str, price: str = "1") -> str:
    base, quote = alias.rsplit("-", 1)
    return f"; alias: {alias}\n2026-09-15 price {base} {price} {quote}\n"


def _priced(ask: dict[str, str]) -> Answer:
    etag = f'"{ask["pair"]}"'
    if ask.get("etag") == etag:
        return {"status": 304, "etag": etag}
    return {"status": 200, "etag": etag, "body": _text(ask["pair"])}


class _Host(ThreadingHTTPServer):
    request_queue_size = 64
    answer: Callable[[dict[str, str]], Answer]
    statuses: list[tuple[int, dict[str, str]]]
    raw: bytes | None
    delay: float
    batches: list[list[dict[str, str]]]
    headers: list[dict[str, str]]
    gets: list[str]


class _Handler(BaseHTTPRequestHandler):
    server: _Host

    def log_message(self, *args: object) -> None:
        pass

    def _send(self, status: int, body: bytes, headers: dict[str, str]) -> None:
        self.send_response(status)
        for name, value in headers.items():
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        alias = self.path.removeprefix("/prices/")
        self.server.gets.append(alias)
        if alias == "VTI":
            origin = f"http://127.0.0.1:{self.server.server_port}"
            self._send(200, f"{origin}/prices/VTI-USD\n".encode(), {})
        else:
            self._send(200, _text(alias).encode(), {"ETag": f'"{alias}"'})

    def do_POST(self) -> None:
        assert self.path == "/prices/batch"
        pairs = json.loads(self.rfile.read(int(self.headers["Content-Length"])))["pairs"]
        self.server.batches.append(pairs)
        self.server.headers.append({name.lower(): value for name, value in self.headers.items()})
        time.sleep(self.server.delay)
        if self.server.statuses:
            status, headers = self.server.statuses.pop(0)
            self._send(status, b"", headers)
            return
        results = [{"pair": ask["pair"], **self.server.answer(ask)} for ask in pairs]
        self._send(200, self.server.raw or json.dumps({"results": results}).encode(), {})


@pytest.fixture
def host() -> Iterator[_Host]:
    server = _Host(("127.0.0.1", 0), _Handler)
    server.answer = _priced
    server.statuses, server.batches, server.headers, server.gets = [], [], [], []
    server.raw, server.delay = None, 0
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield server
    server.shutdown()
    thread.join(timeout=5)
    server.server_close()


def _load(host: _Host, cache: Path, aliases: list[str], *, now: float = 1_000.0) -> list[ResolvedFeed]:
    origin = f"http://127.0.0.1:{host.server_port}"
    sources = [managed_load._PendingSource(f"{origin}/prices/{alias}", alias, []) for alias in aliases]
    feeds = managed_load._resolve_feeds(sources, root=cache, offline=False, strict=False, now=now, opener=None)
    return [feeds[source.url] for source in sources]


def _served(feeds: list[ResolvedFeed]) -> list[str | None]:
    return [feed.blob.text if feed.blob else None for feed in feeds]


def _aliases(count: int) -> list[str]:
    return [f"C{index}X-USD" for index in range(count)]


def test_many_feeds_are_asked_for_a_hundred_at_a_time_without_a_credential(
    host: _Host, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("BEA_TOKEN", "secret")
    names = _aliases(231)

    assert _served(_load(host, tmp_path, names)) == [_text(name) for name in names]
    assert sorted(len(asks) for asks in host.batches) == [31, 100, 100]
    assert host.gets == []
    assert all("authorization" not in headers and "cookie" not in headers for headers in host.headers)


def test_an_unchanged_feed_keeps_its_revision_and_a_fresh_one_is_not_asked_for(host: _Host, tmp_path: Path) -> None:
    names = _aliases(3)
    _load(host, tmp_path, names)
    _load(host, tmp_path, names, now=1_010.0)
    assert len(host.batches) == 1

    feeds = _load(host, tmp_path, names, now=2_000.0)

    assert host.batches[1] == [{"pair": name, "etag": f'"{name}"'} for name in names]
    assert _served(feeds) == [_text(name) for name in names]
    assert all(feed.head.last_error is None and feed.head.next_refresh_at > 2_000 for feed in feeds)


def test_each_pair_gets_its_own_answer(host: _Host, tmp_path: Path) -> None:
    answers: dict[str, Answer] = {
        "GOOD-USD": {"status": 200, "etag": '"g"', "body": _text("GOOD-USD")},
        "NOPE-USD": {"status": 404, "error": 'unknown price pair "NOPE-USD": no such commodity'},
        "VTI": {"status": 404, "error": '"VTI" is a commodity, not a pair'},
        "COLD-USD": {"status": 503, "error": "price history not ready"},
    }
    host.answer = lambda ask: answers[ask["pair"]]

    good, nope, bare, cold = _load(host, tmp_path, list(answers))

    assert good.blob is not None and good.blob.revision == "g"
    assert "HTTP 404: unknown price source" in (nope.head.last_error or "")
    # Only the GET lists a commodity's pairs, and loads a missing history.
    assert sorted(host.gets) == ["COLD-USD", "VTI"]
    assert "did you mean" in (bare.head.last_error or "")
    assert cold.blob is not None


@pytest.mark.parametrize("status", [302, 404, 405, 501])
def test_a_host_without_batches_is_asked_for_each_feed(host: _Host, tmp_path: Path, status: int) -> None:
    host.statuses = [(status, {})]

    assert _served(_load(host, tmp_path, _aliases(2))) == [_text(name) for name in _aliases(2)]
    assert sorted(host.gets) == _aliases(2)


@pytest.mark.parametrize("raw", [b"<html></html>", b"[]", b'{"results": [{"pair": "OTHER"}]}', b"\xff"])
def test_an_answer_that_is_no_batch_falls_back_too(host: _Host, tmp_path: Path, raw: bytes) -> None:
    host.raw = raw

    assert _served(_load(host, tmp_path, _aliases(2))) == [_text(name) for name in _aliases(2)]


def test_an_outage_is_not_asked_about_again_pair_by_pair(host: _Host, tmp_path: Path) -> None:
    names = _aliases(2)
    _load(host, tmp_path, names)
    host.statuses = [(500, {})]

    feeds = _load(host, tmp_path, names, now=2_000.0)

    assert _served(feeds) == [_text(name) for name in names]
    assert all("HTTP 500: price service unavailable" in (feed.head.last_error or "") for feed in feeds)
    assert host.gets == []


def test_a_busy_service_is_asked_once_more_after_the_wait_it_names(host: _Host, tmp_path: Path) -> None:
    host.statuses = [(429, {"Retry-After": "1"})]

    assert _served(_load(host, tmp_path, _aliases(2))) == [_text(name) for name in _aliases(2)]
    assert len(host.batches) == 2


def test_every_batch_of_a_load_shares_one_time_limit(
    host: _Host, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(managed_price_batch, "BATCH_PAIRS", 2)
    host.delay = 3
    origin = f"http://127.0.0.1:{host.server_port}"
    asks = [managed_price_batch.FeedAsk(f"{origin}/prices/{name}", name, None) for name in _aliases(10)]

    started = time.monotonic()
    answers = managed_price_batch.fetch_batches(asks, seconds=0.5)

    assert time.monotonic() - started < 2
    assert len(answers) == 10
    assert {answer.result.kind for answer in answers.values()} == {"failed"}
