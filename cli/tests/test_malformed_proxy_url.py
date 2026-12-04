"""A proxy URL that lost a slash is a refused setting, never a crash or a leaked password (w1/494).

`HTTP_PROXY=http:/proxy` is a plausible typo of `http://proxy`. urllib raised
a ValueError quoting the whole value, password included, from inside the
price fetch, so every load of a ledger with a managed price include failed,
even with a cached revision to serve. httpx accepted the same value as a
proxy on a host named `http`, so cloud commands and `ask` said "Could not
reach the server" and never named the setting.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import traceback
import urllib.request
from collections.abc import Iterator
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from bea_engine.managed_price_cache import resolve_feed
from bea_engine.protocol import LedgerError
from cli import update
from cli.errors import BeaError

from .conftest import FakeIndex

ROOT = Path(__file__).resolve().parents[1]
PROXY_USER = "proxy-user-w494"
PROXY_PASSWORD = "proxy-pass-w494"
PROXY_HOST = "proxy-host-w494.invalid"
ONE_SLASH = f"http:/{PROXY_USER}:{PROXY_PASSWORD}@{PROXY_HOST}:45678"
SECRETS = (PROXY_USER, PROXY_PASSWORD, PROXY_HOST)
FEED = f"; alias: BTC-USD\n{date.today().isoformat()} price BTC 90000 USD\n"


class _Feed(ThreadingHTTPServer):
    hits: list[str]


class _FeedHandler(BaseHTTPRequestHandler):
    server: _Feed

    def do_GET(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler's spelling
        self.server.hits.append(self.path)
        body = FEED.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args: object) -> None:
        pass


@pytest.fixture
def feed() -> Iterator[_Feed]:
    server = _Feed(("127.0.0.1", 0), _FeedHandler)
    server.hits = []
    worker = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
    worker.start()
    try:
        yield server
    finally:
        server.shutdown()
        server.server_close()
        worker.join(timeout=5)


@pytest.fixture
def no_proxies(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in tuple(os.environ):
        if name.lower().endswith("_proxy"):
            monkeypatch.delenv(name)


def _origin(feed: _Feed) -> str:
    return f"http://127.0.0.1:{feed.server_port}"


def _bea(tmp_path: Path, feed: _Feed, *args: str, proxy: str | None = None) -> subprocess.CompletedProcess[str]:
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith("BEA_") and not key.lower().endswith("_proxy") and key != "CI"
    }
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        MANAGED_PRICE_ORIGINS=_origin(feed),
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    if proxy is not None:
        env["HTTP_PROXY"] = proxy
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "--no-input", *args],
        cwd=tmp_path,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _assert_no_secret(shown: str) -> None:
    for secret in SECRETS:
        assert secret not in shown, shown


def test_a_cached_revision_keeps_serving_and_records_the_unusable_proxy(feed: _Feed, tmp_path: Path) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(f'include "{_origin(feed)}/prices/BTC-USD"\n2024-01-01 open Assets:Cash USD\n')
    query = ("--file", str(ledger), "query", "SELECT date, currency, amount FROM #prices")
    cached = _bea(tmp_path, feed, *query)
    assert cached.returncode == 0, cached.stderr
    assert "90000" in cached.stdout
    (head,) = (tmp_path / "cache").rglob("head.json")
    # Past the five-minute window, so the next load refreshes.
    head.write_text(json.dumps({**json.loads(head.read_text()), "next_refresh_at": 0}))
    asked = len(feed.hits)

    lenient = _bea(tmp_path, feed, *query, proxy=ONE_SLASH)

    assert lenient.returncode == 0, lenient.stderr
    assert "90000" in lenient.stdout
    _assert_no_secret(lenient.stdout + lenient.stderr)
    assert "ValueError" not in lenient.stderr
    recorded = json.loads(head.read_text())
    assert recorded["revision"] is not None
    assert recorded["last_error"] == (
        "fetch failed (network): HTTP_PROXY is not a usable proxy URL; correct it, or unset it for bea"
    )
    assert recorded["next_refresh_at"] > 0

    head.write_text(json.dumps({**recorded, "next_refresh_at": 0}))
    strict = _bea(tmp_path, feed, "--strict-prices", *query, proxy=ONE_SLASH)

    assert strict.returncode == 1, strict.stdout + strict.stderr
    assert f"{_origin(feed)}/prices/BTC-USD" in strict.stderr
    assert "HTTP_PROXY is not a usable proxy URL" in strict.stderr
    _assert_no_secret(strict.stdout + strict.stderr)
    assert len(feed.hits) == asked


@pytest.mark.parametrize(
    "proxy",
    [ONE_SLASH, f"http://{PROXY_USER}:{PROXY_PASSWORD}@127.0.0.1:port"],
    ids=["one-slash", "non-numeric-port"],
)
def test_the_fetch_failure_names_every_spelling_and_never_the_value(
    feed: _Feed, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, no_proxies: None, proxy: str
) -> None:
    url = f"{_origin(feed)}/prices/BTC-USD"
    first = resolve_feed(url, "BTC-USD", root=tmp_path)
    assert first.blob is not None
    monkeypatch.setenv("HTTP_PROXY", proxy)
    monkeypatch.setenv("http_proxy", proxy)

    refreshed = resolve_feed(url, "BTC-USD", root=tmp_path, now=first.blob.fetched_at + 301)

    assert refreshed.blob is not None and refreshed.blob.revision == first.blob.revision
    assert refreshed.head.last_error == (
        "fetch failed (network): HTTP_PROXY and http_proxy are not usable proxy URLs; "
        "correct them, or unset them for bea"
    )
    with pytest.raises(LedgerError) as raised:
        resolve_feed(url, "BTC-USD", root=tmp_path, now=first.blob.fetched_at + 900, strict=True)
    assert url in str(raised.value)
    _assert_no_secret(str(raised.value))
    assert feed.hits == ["/prices/BTC-USD"]


def test_the_upgrade_check_names_the_setting_without_its_value(
    fake_index: FakeIndex, monkeypatch: pytest.MonkeyPatch, no_proxies: None
) -> None:
    monkeypatch.setenv("HTTP_PROXY", ONE_SLASH)
    # urlopen keeps the first opener it builds, with the proxies of that moment.
    monkeypatch.setattr(urllib.request, "_opener", None)

    with pytest.raises(BeaError) as raised:
        update.check_latest()

    assert str(raised.value).endswith("for a newer release: HTTP_PROXY is not a usable proxy URL.")
    # What --debug prints: the whole chain of causes.
    _assert_no_secret("".join(traceback.format_exception(raised.value)))
    assert fake_index.requests == []


@pytest.mark.parametrize(
    "proxies",
    [
        {"HTTPS_PROXY": "proxy.example.invalid:8080"},
        {"HTTPS_PROXY": "http://proxy.example.invalid:8080/"},
        {"HTTPS_PROXY": "http://user:pass@proxy.example.invalid"},
        {"HTTPS_PROXY": ONE_SLASH, "https_proxy": "http://proxy.example.invalid:8080"},
        {"HTTPS_PROXY": ONE_SLASH, "NO_PROXY": "*"},
        {"NO_PROXY": "http:/not-a-proxy"},
    ],
    ids=["schemeless", "trailing-slash", "userinfo", "shadowed", "no-proxy-star", "exclusion-only"],
)
def test_usable_or_bypassed_proxies_are_not_refused(
    monkeypatch: pytest.MonkeyPatch, no_proxies: None, proxies: dict[str, str]
) -> None:
    from cli.errors import hostless_proxy_refusal

    for name, value in proxies.items():
        monkeypatch.setenv(name, value)

    assert hostless_proxy_refusal() is None
