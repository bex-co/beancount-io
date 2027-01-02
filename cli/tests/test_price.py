"""`bea price` delegates to bean-price; `bea add price` stays a supplied-quote write.

The managed-price half pins the ADR 015 mirror: the URL policy, the bounded
fetch, and price-only validation (w1/m29/t001). Fetch tests run against a
thread-local fixture server; t006 grows that server into the full failure-mode
suite.
"""

from __future__ import annotations

import hashlib
import json
import os
import stat
import subprocess
import sys
import textwrap
import threading
import time
from datetime import UTC, date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from bea_engine import price_credential
from bea_engine.managed_load import (
    LoadedLedger,
    apply_ledger_price_precedence,
    collect_ledger_price_pairs,
    load_with_sources,
)
from bea_engine.managed_price_cache import (
    PriceFeedBlob,
    feed_dir,
    freshness,
    resolve_feed,
    zero_next_refresh,
)
from bea_engine.managed_prices import (
    AllowedUrl,
    FetchedFeed,
    FetchFailed,
    InvalidFeed,
    ManagedPriceBudget,
    NotModified,
    RefusedUrl,
    ValidFeed,
    check_feed_identity,
    feed_revision_id,
    fetch_managed_price_feed,
    parse_managed_price_url,
    validate_managed_price_text,
)
from bea_engine.protocol import LedgerError
from cli.main import app
from cli.servers import DEFAULT_API_URL

runner = CliRunner()
CLI_ROOT = Path(__file__).resolve().parents[1]
SOURCE_ROOT = CLI_ROOT / "src"

FAKE_SOURCE = textwrap.dedent(
    '''\
    """Deterministic bean-price source for tests — no live market access."""
    from __future__ import annotations

    import datetime
    from decimal import Decimal

    from dateutil import tz

    from beanprice.source import SourcePrice


    class Source:
        def get_latest_price(self, ticker: str):
            if ticker == "FAIL":
                raise ValueError(f"provider error for {ticker}")
            if ticker == "NONE":
                return None
            return SourcePrice(
                Decimal("185.50"),
                datetime.datetime(2024, 6, 15, 16, 0, 0, tzinfo=tz.tzutc()),
                "USD",
            )

        def get_historical_price(self, ticker: str, time: datetime.datetime):
            if ticker == "FAIL":
                raise ValueError(f"provider error for {ticker}")
            if ticker == "NONE":
                return None
            return SourcePrice(
                Decimal("100.25"),
                datetime.datetime(time.year, time.month, time.day, 16, 0, 0, tzinfo=tz.tzutc()),
                "USD",
            )
    '''
)


def _install_fake_source(directory: Path) -> Path:
    package = directory / "bea_test_price"
    package.mkdir()
    (package / "__init__.py").write_text("")
    (package / "source.py").write_text(FAKE_SOURCE)
    return package


class TestPriceFeatureGate:
    def test_missing_feature_points_at_engine_enable(self) -> None:
        result = runner.invoke(app, ["price", "-e", "yahoo/AAPL", "--no-cache"])
        assert result.exit_code == 2, result.output
        assert "bea engine enable beanprice" in result.output

    def test_frontend_never_imports_beanprice_on_price_help(self) -> None:
        script = (
            "import json, sys\n"
            "from typer.testing import CliRunner\n"
            "from cli.main import app\n"
            "result = CliRunner().invoke(app, ['price', '--help'])\n"
            "loaded = [m for m in ('beancount', 'beanprice', 'beangulp', 'bea_engine') if m in sys.modules]\n"
            "print(json.dumps({'exit_code': result.exit_code, 'loaded': loaded, 'output': result.output}))\n"
        )
        completed = subprocess.run(
            [sys.executable, "-c", script],
            capture_output=True,
            text=True,
            check=True,
            cwd=SOURCE_ROOT.parent,
            env={**os.environ, "PYTHONPATH": str(SOURCE_ROOT)},
        )
        answered = json.loads(completed.stdout)
        assert answered["exit_code"] == 0, answered["output"]
        assert answered["loaded"] == []


@pytest.mark.usefixtures("use_optional_engine")
class TestPriceDelegation:
    def test_current_quote_from_local_fixture(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        _install_fake_source(tmp_path)
        monkeypatch.setenv(
            "PYTHONPATH",
            os.pathsep.join([str(tmp_path), os.environ.get("PYTHONPATH", "")]).rstrip(os.pathsep),
        )
        result = runner.invoke(
            app,
            ["price", "--no-cache", "-e", "USD:bea_test_price.source/HOOL"],
        )
        assert result.exit_code == 0, result.output
        assert "price HOOL" in result.output
        assert "185.50" in result.output
        assert "USD" in result.output

    def test_historical_quote_from_local_fixture(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        _install_fake_source(tmp_path)
        monkeypatch.setenv(
            "PYTHONPATH",
            os.pathsep.join([str(tmp_path), os.environ.get("PYTHONPATH", "")]).rstrip(os.pathsep),
        )
        result = runner.invoke(
            app,
            ["price", "--no-cache", "-d", "2020-01-15", "-e", "USD:bea_test_price.source/HOOL"],
        )
        assert result.exit_code == 0, result.output
        assert "price HOOL" in result.output
        assert "100.25" in result.output

    def test_provider_error_is_surfaced(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        _install_fake_source(tmp_path)
        monkeypatch.setenv(
            "PYTHONPATH",
            os.pathsep.join([str(tmp_path), os.environ.get("PYTHONPATH", "")]).rstrip(os.pathsep),
        )
        result = runner.invoke(
            app,
            ["price", "--no-cache", "-e", "USD:bea_test_price.source/FAIL"],
        )
        assert result.exit_code != 0, result.output
        assert "provider error for FAIL" in result.output

    def test_inverted_source_emits_inverted_rate(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        _install_fake_source(tmp_path)
        monkeypatch.setenv(
            "PYTHONPATH",
            os.pathsep.join([str(tmp_path), os.environ.get("PYTHONPATH", "")]).rstrip(os.pathsep),
        )
        result = runner.invoke(
            app,
            ["price", "--no-cache", "-e", "USD:bea_test_price.source/^HOOL"],
        )
        assert result.exit_code == 0, result.output
        assert "price HOOL" in result.output
        assert "185.50" not in result.output
        assert "0.005" in result.output

    def test_add_price_still_records_a_supplied_quote_without_beanprice(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.delenv("BEA_ENGINE_PYTHON", raising=False)
        book = tmp_path / "main.bean"
        init = runner.invoke(app, ["--json", "init", str(tmp_path), "--currency", "USD", "--date", "2024-01-01"])
        assert init.exit_code == 0, init.output
        result = runner.invoke(
            app,
            [
                "--json",
                "--file",
                str(book),
                "add",
                "price",
                "--currency",
                "HOOL",
                "--date",
                "2024-06-15",
                "--amount",
                "185.50 USD",
            ],
        )
        assert result.exit_code == 0, result.output
        assert "2024-06-15 price HOOL" in book.read_text()
        assert "185.50 USD" in book.read_text()


@pytest.mark.usefixtures("use_optional_engine")
def test_json_price_refuses_before_fetching_a_quote(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _install_fake_source(tmp_path)
    monkeypatch.setenv("PYTHONPATH", str(tmp_path))
    result = runner.invoke(app, ["--json", "price", "--no-cache", "-e", "USD:bea_test_price.source/HOOL"])
    assert result.exit_code == 2, result.output
    assert result.stdout == ""
    error = json.loads(result.stderr)["error"]
    assert error["category"] == "usage"
    assert "bea price has no JSON output" in error["message"]


# --------------------------------------------------------------------------- #
# Managed price includes (ADR 015 mirror, w1/m29/t001)
# --------------------------------------------------------------------------- #

FEED = """\
; alias: BTC-USD
; commodity: BTC
; quote: USD
; source: fixture
; revision: r1
2026-09-10 price BTC 112000.00 USD
  price-source: "fixture"
  observed-at: "2026-09-10T00:00:00Z"
2026-09-11 price BTC 113500.50 USD
  price-source: "fixture"
  observed-at: "2026-09-11T00:00:00Z"
"""


class TestManagedPricePolicy:
    def test_allowlisted_feed_url_is_allowed(self) -> None:
        decision = parse_managed_price_url("https://beancount.io/prices/BTC-USD")

        assert isinstance(decision, AllowedUrl)
        assert decision.url == "https://beancount.io/prices/BTC-USD"
        assert decision.alias == "BTC-USD"

    def test_explicit_default_port_is_allowed(self) -> None:
        decision = parse_managed_price_url("https://beancount.io:443/prices/BTC-USD")

        assert isinstance(decision, AllowedUrl)
        assert decision.url == "https://beancount.io/prices/BTC-USD"

    def test_operator_may_allowlist_a_plain_http_origin(self) -> None:
        decision = parse_managed_price_url("http://127.0.0.1:8901/prices/BTC-USD", origins=("http://127.0.0.1:8901",))

        assert isinstance(decision, AllowedUrl)
        assert decision.alias == "BTC-USD"

    def test_empty_allowlist_disables_the_feature(self) -> None:
        decision = parse_managed_price_url("https://beancount.io/prices/BTC-USD", origins=())

        assert isinstance(decision, RefusedUrl)
        assert "disabled" in decision.detail

    @pytest.mark.parametrize(
        ("target", "fragment"),
        [
            ("https://prices.example.com/prices/BTC-USD", "origin https://prices.example.com is not allowlisted"),
            ("https://beancount.io:8443/prices/BTC-USD", "origin https://beancount.io:8443 is not allowlisted"),
            ("https://user@beancount.io/prices/BTC-USD", "must not carry credentials"),
            ("https://beancount.io/prices/BTC-USD?at=now", "must not carry a query string or fragment"),
            ("https://beancount.io/prices/BTC-USD#frag", "must not carry a query string or fragment"),
            ("https://beancount.io/other/BTC-USD", "the path must be /prices/<ALIAS>"),
            ("https://beancount.io/prices/", "the path must be /prices/<ALIAS>"),
            ("https://beancount.io/prices/a/b", "the path must be /prices/<ALIAS>"),
            ("https://beancount.io/prices/" + "A" * 65, "the path must be /prices/<ALIAS>"),
            ("https://beancount.io/prices/BTC USD", "the path must be /prices/<ALIAS>"),
            ("prices/BTC-USD", "not a valid URL"),
            ("http://", "not a valid URL"),
        ],
    )
    def test_refusals_name_the_source_and_the_reason(self, target: str, fragment: str) -> None:
        decision = parse_managed_price_url(target)

        assert isinstance(decision, RefusedUrl)
        assert "not an allowed managed price source" in decision.detail
        assert fragment in decision.detail


class TestManagedPriceBudget:
    def test_five_hundred_distinct_urls_then_refusal(self) -> None:
        budget = ManagedPriceBudget()

        for index in range(500):
            assert budget.claim(f"https://beancount.io/prices/FEED-{index}") is True
        assert budget.claim("https://beancount.io/prices/FEED-500") is False

    def test_repeated_url_does_not_spend_budget(self) -> None:
        budget = ManagedPriceBudget(limit=1)

        assert budget.claim("https://beancount.io/prices/BTC-USD") is True
        assert budget.claim("https://beancount.io/prices/BTC-USD") is True
        assert budget.claim("https://beancount.io/prices/ETH-USD") is False


class _FeedServer(ThreadingHTTPServer):
    request_queue_size = 64


class _FeedHandler(BaseHTTPRequestHandler):
    """Routes for the t001 fixture server; t006 extends the table."""

    routes: dict[str, dict[str, Any]] = {}
    seen_headers: dict[str, dict[str, str]] = {}
    hits: list[str] = []

    def log_message(self, *args: object) -> None:
        pass

    def do_GET(self) -> None:
        type(self).hits.append(self.path)
        type(self).seen_headers[self.path] = {key.lower(): value for key, value in self.headers.items()}
        route = type(self).routes.get(self.path)
        if route is None:
            self.send_response(404)
            self.end_headers()
            return
        if "sleep" in route:
            time.sleep(route["sleep"])
        if "barrier" in route:
            # Answers only once every request sharing the barrier is in flight at once.
            try:
                route["barrier"].wait(timeout=4)
            except threading.BrokenBarrierError:
                self.send_response(503)
                self.end_headers()
                return
        if route.get("etag_match") and self.headers.get("If-None-Match") == route["etag"]:
            self.send_response(304)
            self.end_headers()
            return
        self.send_response(route.get("status", 200))
        for key, value in route.get("headers", {}).items():
            self.send_header(key, value)
        body = route.get("body", b"")
        # `short_by` declares more bytes than it sends, then closes: an early EOF.
        self.send_header("Content-Length", str(len(body) + route.get("short_by", 0)))
        self.end_headers()
        if "drip" in route:
            # One byte per `drip` seconds: every socket read succeeds quickly.
            try:
                for index in range(len(body)):
                    self.wfile.write(body[index : index + 1])
                    self.wfile.flush()
                    time.sleep(route["drip"])
            except OSError:
                pass
            return
        self.wfile.write(body)
        if route.get("short_by"):
            self.close_connection = True


@pytest.fixture
def feed_server() -> Any:
    _FeedHandler.routes = {
        "/prices/BTC-USD": {
            "body": FEED.encode("utf-8"),
            "headers": {"Content-Type": "text/plain; charset=utf-8", "ETag": '"r1"'},
            "etag": '"r1"',
            "etag_match": True,
        },
        "/prices/REDIRECT": {"status": 302, "headers": {"Location": "/prices/BTC-USD"}, "body": b""},
        "/prices/RATE-LIMITED": {"status": 429, "headers": {"Retry-After": "120"}, "body": b"slow down"},
        "/prices/HUGE": {"body": b"x" * 300},
        "/prices/SLOW": {"body": FEED.encode("utf-8"), "sleep": 3},
        "/prices/BINARY": {"body": b"\xff\xfe\x00price"},
    }
    _FeedHandler.hits = []
    _FeedHandler.seen_headers = {}
    # The default listen backlog is 5; sources load concurrently and macOS refuses the
    # overflow instead of queueing it, so many-source cases failed on connection errors.
    server = _FeedServer(("127.0.0.1", 0), _FeedHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()
    thread.join(timeout=5)


class TestManagedPriceFetch:
    def test_fetch_returns_text_and_etag(self, feed_server: str) -> None:
        result = fetch_managed_price_feed(f"{feed_server}/prices/BTC-USD")

        assert isinstance(result, FetchedFeed)
        assert result.text == FEED
        assert result.etag == '"r1"'

    def test_unchanged_feed_answers_not_modified(self, feed_server: str) -> None:
        result = fetch_managed_price_feed(f"{feed_server}/prices/BTC-USD", etag='"r1"')

        assert isinstance(result, NotModified)

    def test_redirect_is_refused_not_followed(self, feed_server: str) -> None:
        result = fetch_managed_price_feed(f"{feed_server}/prices/REDIRECT")

        assert isinstance(result, FetchFailed)
        assert result.reason == "redirect"
        assert "302" in result.message
        assert "/prices/BTC-USD" not in _FeedHandler.hits

    def test_unknown_alias_reports_its_status(self, feed_server: str) -> None:
        result = fetch_managed_price_feed(f"{feed_server}/prices/NOPE")

        assert isinstance(result, FetchFailed)
        assert result.reason == "not-found"
        assert "HTTP 404: unknown price source" in result.message

    @pytest.mark.parametrize(
        ("listed", "named"),
        [
            (["VTI-USD"], "{0}/prices/VTI-USD"),
            (["A-EUR", "A-USD"], "{0}/prices/A-USD or {0}/prices/A-EUR"),
            (
                ["BTC-AUD", "BTC-AUSD", "BTC-CAD", "BTC-USD"],
                "{0}/prices/BTC-USD, {0}/prices/BTC-AUD or {0}/prices/BTC-AUSD",
            ),
        ],
    )
    def test_a_name_that_is_no_pair_names_its_pairs(self, feed_server: str, listed: list[str], named: str) -> None:
        """w31-routine/670: `prices/VTI` answers 200 with VTI's pairs, which read as an invalid feed."""
        body = "".join(f"{feed_server}/prices/{alias}\n" for alias in listed)
        _FeedHandler.routes["/prices/BARE"] = {"body": body.encode("utf-8")}

        result = fetch_managed_price_feed(f"{feed_server}/prices/BARE")

        assert isinstance(result, FetchFailed)
        assert result.reason == "not-found"
        assert result.message == (
            f"no such price pair; did you mean {named.format(feed_server)}? "
            "Choose one at https://beancount.io/live-prices."
        )

    @pytest.mark.parametrize("body", ["https://other.example/prices/VTI-USD\n", "{0}/prices/VTI-USD\nDown\n", "\n"])
    def test_any_other_body_is_left_to_the_validator(self, feed_server: str, body: str) -> None:
        text = body.format(feed_server)
        _FeedHandler.routes["/prices/BARE"] = {"body": text.encode("utf-8")}

        result = fetch_managed_price_feed(f"{feed_server}/prices/BARE")

        assert isinstance(result, FetchedFeed)
        assert result.text == text

    def test_rate_limit_carries_retry_after(self, feed_server: str) -> None:
        result = fetch_managed_price_feed(f"{feed_server}/prices/RATE-LIMITED")

        assert isinstance(result, FetchFailed)
        assert result.reason == "http"
        assert result.message == "HTTP 429 (retry after 120)"

    def test_oversized_body_is_abandoned(self, feed_server: str) -> None:
        result = fetch_managed_price_feed(f"{feed_server}/prices/HUGE", max_body_bytes=100)

        assert isinstance(result, FetchFailed)
        assert result.reason == "too-large"

    def test_slow_feed_times_out(self, feed_server: str) -> None:
        result = fetch_managed_price_feed(f"{feed_server}/prices/SLOW", timeout_seconds=1)

        assert isinstance(result, FetchFailed)
        assert result.reason == "timeout"

    def test_dripping_body_times_out_within_the_whole_exchange_budget(self, feed_server: str) -> None:
        """w1/078: the budget covers the whole exchange, not each socket read."""
        _FeedHandler.routes["/prices/DRIP"] = {"body": FEED.encode("utf-8"), "drip": 0.05}
        started = time.monotonic()

        result = fetch_managed_price_feed(f"{feed_server}/prices/DRIP", timeout_seconds=1)

        assert time.monotonic() - started < 3
        assert isinstance(result, FetchFailed)
        assert result.reason == "timeout"
        assert result.message == "timed out after 1 seconds"

    def test_non_utf8_body_is_refused(self, feed_server: str) -> None:
        result = fetch_managed_price_feed(f"{feed_server}/prices/BINARY")

        assert isinstance(result, FetchFailed)
        assert result.reason == "not-utf8"

    def test_refused_connection_is_a_network_failure(self) -> None:
        result = fetch_managed_price_feed("http://127.0.0.1:1/prices/BTC-USD", timeout_seconds=2)

        assert isinstance(result, FetchFailed)
        assert result.reason == "network"

    def test_request_carries_no_credential_or_ledger_identity(self, feed_server: str) -> None:
        result = fetch_managed_price_feed(f"{feed_server}/prices/BTC-USD")

        assert isinstance(result, FetchedFeed)
        seen = _FeedHandler.seen_headers["/prices/BTC-USD"]
        assert seen["accept"] == "text/plain"
        assert "cookie" not in seen
        assert "authorization" not in seen


class TestManagedPriceValidation:
    def test_valid_feed_reports_its_summary(self) -> None:
        validation = validate_managed_price_text(FEED)

        assert isinstance(validation, ValidFeed)
        feed = validation.feed
        assert (feed.alias, feed.commodity, feed.quote) == ("BTC-USD", "BTC", "USD")
        assert (feed.source, feed.revision) == ("fixture", "r1")
        assert feed.latest_observed_at == "2026-09-11T00:00:00Z"
        assert [(point.line, point.date) for point in feed.prices] == [(6, "2026-09-10"), (9, "2026-09-11")]

    @pytest.mark.parametrize(
        ("line", "reason"),
        [
            ("2026-09-10 txn", "only price directives"),
            ("2026-09-10 open Assets:Cash", "only price directives"),
            ('option "title" "x"', "only price directives"),
            ("plugin beancount.plugin", "only price directives"),
            ('include "other.bean"', "only price directives"),
            ("2026-09-10 price BTC 0 USD", "finite positive decimal"),
            ("2026-09-10 price BTC 0.00 USD", "finite positive decimal"),
            # Beancount reads `BTC-` as `BTC` and a minus sign (a negative
            # price), and `BTC.`/`BTC_`/`BTC'`/`USD-` as invalid tokens (w5/377).
            ("2026-09-10 price BTC- 100000 USD", "only price directives"),
            ("2026-09-10 price BTC. 100000 USD", "only price directives"),
            ("2026-09-10 price BTC_ 100000 USD", "only price directives"),
            ("2026-09-10 price BTC' 100000 USD", "only price directives"),
            ("2026-09-10 price BTC 100000 USD-", "only price directives"),
            ("2026-09-10 price USD 5 USD", "quotes USD in itself"),
            ("2026-13-10 price BTC 5 USD", "invalid date 2026-13-10"),
            ("2026-02-30 price BTC 5 USD", "invalid date 2026-02-30"),
        ],
    )
    def test_disallowed_lines_reject_the_whole_body(self, line: str, reason: str) -> None:
        validation = validate_managed_price_text(f"; alias: BTC-USD\n{line}\n")

        assert isinstance(validation, InvalidFeed)
        assert reason in validation.reason
        assert validation.line == 2

    def test_zero_directives_is_a_failure(self) -> None:
        validation = validate_managed_price_text("; alias: BTC-USD\n; nothing here\n\n")

        assert isinstance(validation, InvalidFeed)
        assert validation.reason == "no price directives"
        assert validation.line is None

    def test_mixed_pairs_are_rejected(self) -> None:
        text = "2026-09-10 price BTC 112000 USD\n2026-09-11 price ETH 4500 USD\n"

        validation = validate_managed_price_text(text)

        assert isinstance(validation, InvalidFeed)
        assert "mixed commodity pairs (BTC/USD and ETH/USD)" in validation.reason
        assert validation.line == 2

    @pytest.mark.parametrize(
        ("header", "reason"),
        [
            ("; commodity: ETH", "header commodity ETH does not match price directives (BTC)"),
            ("; quote: EUR", "header quote EUR does not match price directives (USD)"),
        ],
    )
    def test_header_pair_must_match_the_directives(self, header: str, reason: str) -> None:
        validation = validate_managed_price_text(f"{header}\n2026-09-10 price BTC 5 USD\n")

        assert isinstance(validation, InvalidFeed)
        assert validation.reason == reason

    def test_orphan_metadata_is_rejected(self) -> None:
        validation = validate_managed_price_text('  price-source: "x"\n2026-09-10 price BTC 5 USD\n')

        assert isinstance(validation, InvalidFeed)
        assert validation.reason == "metadata without a preceding price directive"
        assert validation.line == 1

    def test_disallowed_metadata_key_is_rejected(self) -> None:
        text = '2026-09-10 price BTC 5 USD\n  import-id: "x"\n'

        validation = validate_managed_price_text(text)

        assert isinstance(validation, InvalidFeed)
        assert validation.reason == "metadata key import-id is not allowed in a price feed"
        assert validation.line == 2

    def test_malformed_metadata_value_is_rejected(self) -> None:
        text = '2026-09-10 price BTC 5 USD\n  price-source: "unterminated\n'

        validation = validate_managed_price_text(text)

        assert isinstance(validation, InvalidFeed)
        assert "not a string, boolean, date, or number" in validation.reason

    def test_unparseable_observed_at_is_ignored_not_fatal(self) -> None:
        text = (
            "2026-09-10 price BTC 5 USD\n"
            '  observed-at: "whenever"\n'
            "2026-09-11 price BTC 6 USD\n"
            '  observed-at: "2026-09-11"\n'
        )

        validation = validate_managed_price_text(text)

        assert isinstance(validation, ValidFeed)
        assert validation.feed.latest_observed_at == "2026-09-11"

    def test_crlf_feeds_validate(self) -> None:
        validation = validate_managed_price_text(FEED.replace("\n", "\r\n"))

        assert isinstance(validation, ValidFeed)
        assert len(validation.feed.prices) == 2


class TestFeedIdentity:
    def test_wrong_header_alias_is_refused(self) -> None:
        validation = validate_managed_price_text(FEED)

        checked = check_feed_identity(validation, "ETH-USD", None)

        assert isinstance(checked, InvalidFeed)
        assert "feed alias BTC-USD does not match the requested ETH-USD" in checked.reason

    @pytest.mark.parametrize("header_alias", ["BTC-USD", "btc_usd", "BTCUSD"])
    def test_alias_agreement_ignores_case_and_separators(self, header_alias: str) -> None:
        validation = validate_managed_price_text(FEED.replace("BTC-USD", header_alias, 1))

        assert check_feed_identity(validation, "BTC-USD", None) == validation

    def test_changed_pair_is_refused(self) -> None:
        validation = validate_managed_price_text(FEED)

        checked = check_feed_identity(validation, "BTC-USD", ("BTC", "EUR"))

        assert isinstance(checked, InvalidFeed)
        assert "does not match the cached BTC/EUR" in checked.reason

    def test_matching_previous_pair_passes(self) -> None:
        validation = validate_managed_price_text(FEED)

        assert check_feed_identity(validation, "BTC-USD", ("BTC", "USD")) == validation

    def test_invalid_feeds_pass_through(self) -> None:
        validation = validate_managed_price_text("; nothing\n")

        assert check_feed_identity(validation, "BTC-USD", ("BTC", "USD")) == validation


class TestFeedRevisionId:
    def test_etag_is_sanitized_to_key_safe_characters(self) -> None:
        assert feed_revision_id('W/"abc-123_X.y"', "body") == "abc-123_X.y"

    def test_unusable_etag_falls_back_to_body_hash(self) -> None:
        assert feed_revision_id('"""', "body") == feed_revision_id(None, "body")
        assert len(feed_revision_id(None, "body")) == 64


# --------------------------------------------------------------------------- #
# Feed cache: immutable revisions, mutable head, offline and strict (t002)
# --------------------------------------------------------------------------- #


def _feed_text(*observed: str, revision: str = "r1", first_day: str = "2026-09-10") -> str:
    lines = [
        "; alias: BTC-USD",
        "; commodity: BTC",
        "; quote: USD",
        "; source: fixture",
        f"; revision: {revision}",
    ]
    for index, stamp in enumerate(observed):
        lines += [
            f"{date.fromisoformat(first_day) + timedelta(days=index)} price BTC {112000 + index} USD",
            '  price-source: "fixture"',
            f'  observed-at: "{stamp}"',
        ]
    return "\n".join(lines) + "\n"


def _stamp(now: float) -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now))


def _day(now: float, days_ago: int = 0) -> str:
    """The UTC date `days_ago` days before `now`, as a feed writes it."""
    return time.strftime("%Y-%m-%d", time.gmtime(now - days_ago * 86400))


def _resolve(
    feed_server: str,
    root: Path,
    *,
    path: str = "/prices/BTC-USD",
    alias: str = "BTC-USD",
    **kwargs: Any,
) -> Any:
    return resolve_feed(f"{feed_server}{path}", alias, root=root, **kwargs)


class TestFeedCache:
    def test_a_revision_cached_under_the_looser_grammar_is_replaced(self, feed_server: str, tmp_path: Path) -> None:
        """A `BTC-` revision cached before w5/377 neither serves nor pins its pair."""
        now = time.time()
        first = _resolve(feed_server, tmp_path, now=now)
        directory = feed_dir(f"{feed_server}/prices/BTC-USD", tmp_path)
        bad = FEED.replace("price BTC ", "price BTC- ")
        (directory / "r1.beancount").write_text(bad)
        meta = json.loads((directory / "r1.json").read_text())
        meta["feed"]["commodity"] = "BTC-"
        meta["sha256"] = hashlib.sha256(bad.encode("utf-8")).hexdigest()
        (directory / "r1.json").write_text(json.dumps(meta))
        _FeedHandler.routes["/prices/BTC-USD"].pop("etag_match")

        # Inside the refresh window the bad revision used to be served as is.
        resolved = _resolve(feed_server, tmp_path, now=now + 1)

        assert resolved.blob is not None
        assert resolved.blob.feed.commodity == "BTC"
        assert resolved.blob.text == FEED
        assert resolved.head.last_error is None
        assert first.blob is not None and resolved.blob.revision == first.blob.revision

    def test_a_cached_record_with_an_unreadable_date_is_replaced(self, feed_server: str, tmp_path: Path) -> None:
        """A damaged price date reads as a missing revision, never a crash, offline too."""
        now = time.time()
        _resolve(feed_server, tmp_path, now=now)
        directory = feed_dir(f"{feed_server}/prices/BTC-USD", tmp_path)
        meta = json.loads((directory / "r1.json").read_text())
        meta["feed"]["prices"][0]["date"] = "not-a-date"
        (directory / "r1.json").write_text(json.dumps(meta))
        _FeedHandler.routes["/prices/BTC-USD"].pop("etag_match")

        offline = _resolve(feed_server, tmp_path, now=now + 1, offline=True)
        healed = _resolve(feed_server, tmp_path, now=now + 1)

        assert offline.blob is None
        assert healed.blob is not None
        assert healed.blob.feed.prices[0].date == "2026-09-10"

    def test_first_fetch_writes_blob_and_head(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        resolved = _resolve(feed_server, tmp_path, now=now)

        assert resolved.blob is not None
        assert resolved.blob.text == FEED
        assert resolved.blob.revision == "r1"
        assert resolved.blob.fetched_at == now
        assert resolved.head.revision == "r1"
        assert resolved.head.next_refresh_at == now + 300
        assert resolved.head.last_error is None
        directory = feed_dir(f"{feed_server}/prices/BTC-USD", tmp_path)
        assert (directory / "head.json").is_file()
        assert (directory / "r1.beancount").read_text() == FEED
        assert json.loads((directory / "head.json").read_text()) == {
            "revision": "r1",
            "next_refresh_at": now + 300,
            "last_error": None,
            "failed_credential": None,
        }

    def test_second_resolve_within_window_fetches_nothing(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        first = _resolve(feed_server, tmp_path, now=now)

        second = _resolve(feed_server, tmp_path, now=now + 299)

        assert second == first
        assert _FeedHandler.hits == ["/prices/BTC-USD"]

    def test_expired_window_revalidates_conditionally(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        first = _resolve(feed_server, tmp_path, now=now)

        second = _resolve(feed_server, tmp_path, now=now + 301)

        assert second.blob == first.blob
        assert second.head.next_refresh_at == now + 301 + 300
        assert second.head.last_error is None
        assert _FeedHandler.hits == ["/prices/BTC-USD", "/prices/BTC-USD"]
        assert _FeedHandler.seen_headers["/prices/BTC-USD"]["if-none-match"] == '"r1"'

    def test_new_revision_replaces_and_keeps_the_superseded_blob(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        _resolve(feed_server, tmp_path, now=now)
        effective = feed_dir(f"{feed_server}/prices/BTC-USD", tmp_path) / "r1.effective.0123456789abcdef.beancount"
        effective.write_text("; what a load in another process includes\n")
        body = _feed_text(_stamp(now + 301), revision="r2").encode("utf-8")
        _FeedHandler.routes["/prices/BTC-USD"] = {
            "body": body,
            "headers": {"Content-Type": "text/plain; charset=utf-8", "ETag": '"r2"'},
            "etag": '"r2"',
            "etag_match": True,
        }

        resolved = _resolve(feed_server, tmp_path, now=now + 301)

        assert resolved.blob is not None
        assert resolved.blob.revision == "r2"
        assert resolved.blob.text == body.decode("utf-8")
        assert resolved.head.revision == "r2"
        directory = feed_dir(f"{feed_server}/prices/BTC-USD", tmp_path)
        assert (directory / "r2.beancount").is_file()
        # Kept for a load another process may have begun on it (w5/640).
        assert (directory / "r1.beancount").is_file()
        assert effective.is_file()

    def test_superseded_and_orphan_revisions_are_swept_after_the_grace(self, feed_server: str, tmp_path: Path) -> None:
        """A load that chose a revision outlives its refresh; the sweep keeps the cache bounded (w5/640)."""
        from bea_engine.managed_price_cache import SUPERSEDED_GRACE_SECONDS

        now = time.time()
        _resolve(feed_server, tmp_path, now=now)
        directory = feed_dir(f"{feed_server}/prices/BTC-USD", tmp_path)
        (directory / "r1.effective.0123456789abcdef.beancount").write_text("; effective\n")
        # A racing fetcher's revision no head points at, and an id with a dot.
        for orphan in ("orphan.beancount", "orphan.json", "v1.2.beancount", "v1.2.json"):
            (directory / orphan).write_text("x")
        for revision, at in (("r2", now + 301), ("r3", now + 602)):
            _FeedHandler.routes["/prices/BTC-USD"] = {
                "body": _feed_text(_stamp(at), revision=revision).encode("utf-8"),
                "headers": {"Content-Type": "text/plain; charset=utf-8", "ETag": f'"{revision}"'},
                "etag": f'"{revision}"',
                "etag_match": True,
            }
            if revision == "r3":
                old = time.time() - SUPERSEDED_GRACE_SECONDS - 1
                for path in directory.iterdir():
                    if not path.name.startswith(("r2.", "head")):
                        os.utime(path, (old, old))
            _resolve(feed_server, tmp_path, now=at)

        assert sorted(path.name for path in directory.iterdir()) == [
            "head.json",
            "r2.beancount",
            "r2.json",
            "r3.beancount",
            "r3.json",
        ]

    @pytest.mark.parametrize("damage", ["missing", "corrupt"])
    def test_a_failure_backs_off_whatever_the_blob(self, feed_server: str, tmp_path: Path, damage: str) -> None:
        """The retry window held only while the blob read; the degraded head kept naming a gone one (w5/641)."""
        now = time.time()
        _resolve(feed_server, tmp_path, now=now)
        blob = feed_dir(f"{feed_server}/prices/BTC-USD", tmp_path) / "r1.beancount"
        if damage == "missing":
            blob.unlink()
        else:
            blob.write_text(blob.read_text() + "; edited\n")
        _FeedHandler.routes["/prices/BTC-USD"] = {"status": 503, "body": b"down"}
        before = len(_FeedHandler.hits)

        results = [_resolve(feed_server, tmp_path, now=now + 1 + step) for step in range(4)]

        assert len(_FeedHandler.hits) - before == 1
        assert all(result.blob is None for result in results)
        assert results[-1].head.revision is None
        assert results[-1].head.last_error is not None and "503" in results[-1].head.last_error

    def test_failed_refresh_serves_last_good_and_records_the_error(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        first = _resolve(feed_server, tmp_path, now=now)
        del _FeedHandler.routes["/prices/BTC-USD"]

        resolved = _resolve(feed_server, tmp_path, now=now + 301)

        assert resolved.blob is not None
        assert resolved.blob.text == first.blob.text
        assert resolved.blob.revision == "r1"
        assert resolved.head.revision == "r1"
        assert "fetch failed (not-found): HTTP 404" in (resolved.head.last_error or "")
        assert resolved.head.next_refresh_at == now + 301 + 60

    def test_invalid_body_keeps_serving(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        first = _resolve(feed_server, tmp_path, now=now)
        _FeedHandler.routes["/prices/BTC-USD"] = {"body": b"2026-09-10 open Assets:X\n"}

        resolved = _resolve(feed_server, tmp_path, now=now + 301)

        assert resolved.blob is not None
        assert resolved.blob.text == first.blob.text
        assert resolved.head.last_error is not None
        assert "invalid feed at line 1" in resolved.head.last_error

    def test_timeout_on_refresh_keeps_serving(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        url = f"{feed_server}/prices/BTC-USD"
        root = tmp_path / "cache"
        first = resolve_feed(url, "BTC-USD", root=root, now=now)
        assert first.blob is not None
        _FeedHandler.routes["/prices/BTC-USD"] = {
            "body": FEED.encode("utf-8"),
            "sleep": 3,
        }

        resolved = resolve_feed(url, "BTC-USD", root=root, now=now + 301, timeout_seconds=1)

        assert resolved.blob is not None
        assert resolved.blob.text == first.blob.text
        assert resolved.head.last_error == "fetch failed (timeout): timed out after 1 seconds"

    def test_rate_limited_refresh_keeps_serving_with_retry_after(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        url = f"{feed_server}/prices/BTC-USD"
        root = tmp_path / "cache"
        first = resolve_feed(url, "BTC-USD", root=root, now=now)
        assert first.blob is not None
        _FeedHandler.routes["/prices/BTC-USD"] = {
            "status": 429,
            "headers": {"Retry-After": "120"},
            "body": b"slow down",
        }

        resolved = resolve_feed(url, "BTC-USD", root=root, now=now + 301)

        assert resolved.blob is not None
        assert resolved.blob.text == first.blob.text
        assert resolved.head.last_error == "fetch failed (http): HTTP 429 (retry after 120)"

    def test_empty_body_on_refresh_keeps_serving(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        url = f"{feed_server}/prices/BTC-USD"
        root = tmp_path / "cache"
        first = resolve_feed(url, "BTC-USD", root=root, now=now)
        assert first.blob is not None
        _FeedHandler.routes["/prices/BTC-USD"] = {"body": b""}

        resolved = resolve_feed(url, "BTC-USD", root=root, now=now + 301)

        assert resolved.blob is not None
        assert resolved.blob.text == first.blob.text
        assert resolved.head.last_error == "invalid feed: no price directives"

    def test_empty_cache_failure_records_error_without_blob(self, feed_server: str, tmp_path: Path) -> None:
        resolved = _resolve(feed_server, tmp_path, path="/prices/NOPE", alias="NOPE")

        assert resolved.blob is None
        assert resolved.head.revision is None
        assert "fetch failed (not-found): HTTP 404" in (resolved.head.last_error or "")

    def test_offline_serves_cached_without_fetch(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        first = _resolve(feed_server, tmp_path, now=now)
        _FeedHandler.hits.clear()

        resolved = _resolve(feed_server, tmp_path, now=now + 3600, offline=True)

        assert resolved.blob == first.blob
        assert _FeedHandler.hits == []

    def test_offline_uncached_resolves_to_nothing_without_writing(self, feed_server: str, tmp_path: Path) -> None:
        resolved = _resolve(feed_server, tmp_path, offline=True)

        assert resolved.blob is None
        assert _FeedHandler.hits == []
        assert not tmp_path.joinpath("bea").exists()

    def test_strict_rejects_unavailable(self, feed_server: str, tmp_path: Path) -> None:
        url = f"{feed_server}/prices/NOPE"

        with pytest.raises(LedgerError, match="is unavailable in strict mode") as error:
            resolve_feed(url, "NOPE", root=tmp_path, strict=True)

        assert url in str(error.value)

    def test_strict_rejects_stale(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        body = _feed_text(_stamp(now - 660)).encode("utf-8")
        _FeedHandler.routes["/prices/BTC-USD"] = {"body": body}
        url = f"{feed_server}/prices/BTC-USD"
        seeded = resolve_feed(url, "BTC-USD", root=tmp_path, now=now)
        assert seeded.blob is not None

        with pytest.raises(LedgerError, match="is stale in strict mode") as error:
            resolve_feed(url, "BTC-USD", root=tmp_path, now=now, strict=True)

        assert url in str(error.value)

    def test_strict_accepts_fresh(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        body = _feed_text(_stamp(now), first_day=_day(now)).encode("utf-8")
        _FeedHandler.routes["/prices/BTC-USD"] = {"body": body}

        resolved = _resolve(feed_server, tmp_path, now=now, strict=True)

        assert resolved.blob is not None

    def test_corrupt_head_rebuilds_from_a_fetch(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        _resolve(feed_server, tmp_path, now=now)
        directory = feed_dir(f"{feed_server}/prices/BTC-USD", tmp_path)
        (directory / "head.json").write_text("not json{")
        _FeedHandler.hits.clear()

        resolved = _resolve(feed_server, tmp_path, now=now + 1)

        assert resolved.blob is not None
        assert resolved.blob.text == FEED
        assert _FeedHandler.hits == ["/prices/BTC-USD"]

    def test_missing_blob_refetches_inside_the_window(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        _resolve(feed_server, tmp_path, now=now)
        directory = feed_dir(f"{feed_server}/prices/BTC-USD", tmp_path)
        (directory / "r1.beancount").unlink()
        _FeedHandler.hits.clear()

        resolved = _resolve(feed_server, tmp_path, now=now + 1)

        assert resolved.blob is not None
        assert _FeedHandler.hits == ["/prices/BTC-USD"]

    def test_manual_refresh_zeroes_the_window(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        url = f"{feed_server}/prices/BTC-USD"
        _resolve(feed_server, tmp_path, now=now)

        head = zero_next_refresh(url, tmp_path)

        assert head.next_refresh_at == 0.0
        assert head.revision == "r1"
        _FeedHandler.hits.clear()
        _resolve(feed_server, tmp_path, now=now + 1)
        assert _FeedHandler.hits == ["/prices/BTC-USD"]


class TestFreshness:
    """ADR 015 section 8: a source ages by its newest price date, seven UTC days at most."""

    def _blob(self, *days: str, observed: str | None = None) -> PriceFeedBlob:
        lines = ["; alias: BTC-USD", "; commodity: BTC", "; quote: USD"]
        for day in days:
            lines.append(f"{day} price BTC 112000 USD")
            if observed is not None:
                lines.append(f'  observed-at: "{observed}"')
        return _blob_for("\n".join(lines) + "\n")

    def test_no_blob_is_unavailable(self) -> None:
        assert freshness(None, time.time()) == "unavailable"

    def test_a_price_up_to_seven_days_old_is_recent(self) -> None:
        now = time.time()

        assert freshness(self._blob(_day(now)), now) == "recent"
        assert freshness(self._blob(_day(now, 7)), now) == "recent"
        assert freshness(self._blob(_day(now, 8)), now) == "stale"

    def test_the_newest_price_decides_whatever_the_order(self) -> None:
        now = time.time()

        assert freshness(self._blob(_day(now), _day(now, 30)), now) == "recent"

    def test_days_are_utc_whatever_the_hour(self) -> None:
        sunday_early = datetime(2026, 11, 15, 0, 0, 1, tzinfo=UTC).timestamp()
        sunday_late = datetime(2026, 11, 15, 23, 59, 59, tzinfo=UTC).timestamp()

        assert freshness(self._blob("2026-11-08"), sunday_early) == "recent"
        assert freshness(self._blob("2026-11-08"), sunday_late) == "recent"
        assert freshness(self._blob("2026-11-07"), sunday_early) == "stale"

    def test_a_weekly_quiet_equity_or_fx_feed_stays_recent(self) -> None:
        # Friday's close on Sunday, and Thursday's ECB fixing on the Wednesday
        # after Good Friday and Easter Monday 2027.
        sunday = datetime(2026, 11, 15, 23, tzinfo=UTC).timestamp()
        wednesday = datetime(2027, 3, 31, 3, tzinfo=UTC).timestamp()

        assert freshness(self._blob("2026-11-13"), sunday) == "recent"
        assert freshness(self._blob("2027-03-25"), wednesday) == "recent"

    def test_observed_at_plays_no_part(self) -> None:
        now = time.time()

        assert freshness(self._blob(_day(now), observed="2020-01-01T00:00:00Z"), now) == "recent"
        assert freshness(self._blob(_day(now, 30), observed=_stamp(now)), now) == "stale"

    def test_a_price_dated_one_day_ahead_reads_recent_and_further_reads_stale(self) -> None:
        # A feed dated east of UTC, or a slow clock, puts today's price a day
        # ahead; a price further out would keep the source recent forever.
        now = time.time()

        assert freshness(self._blob(_day(now, -1)), now) == "recent"
        assert freshness(self._blob(_day(now, -2)), now) == "stale"
        assert freshness(self._blob(_day(now, 30), "2099-01-01"), now) == "stale"


# --------------------------------------------------------------------------- #
# Managed loads: one resolution step for every load path (t003)
# --------------------------------------------------------------------------- #


def _managed_ledger(feed_server: str, path: str = "/prices/BTC-USD") -> str:
    return f"""option "operating_currency" "USD"
include "{feed_server}{path}"
2024-01-01 open Assets:Broker
2024-01-01 open Expenses:Food
"""


def _load(feed_server: str, tmp_path: Path, text: str | None = None, **kwargs: Any) -> LoadedLedger:
    ledger = tmp_path / "main.bean"
    ledger.write_text(text if text is not None else _managed_ledger(feed_server))
    origins = kwargs.pop("origins", (f"http://127.0.0.1:{feed_server.rsplit(':', 1)[1]}",))
    return load_with_sources(ledger, origins=origins, root=tmp_path / "cache", **kwargs)


def _price_numbers(loaded: LoadedLedger) -> list[str]:
    from beancount.core.data import Price

    return sorted(str(entry.amount.number) for entry in loaded.entries if isinstance(entry, Price))


class TestLedgerPricePrecedence:
    def test_collect_finds_prices_and_ignores_comments(self) -> None:
        text = """; 2024-01-01 price BTC 1 USD is a comment
2024-01-01 price BTC 100 USD
option "title" "x"
2024-01-02 price ETH 5 USD ; trailing
"""

        assert collect_ledger_price_pairs(text) == {
            ("2024-01-01", "BTC", "USD"),
            ("2024-01-02", "ETH", "USD"),
        }

    def test_shadowed_points_become_comments_with_stable_lines(self) -> None:
        validation = validate_managed_price_text(FEED)
        assert isinstance(validation, ValidFeed)

        effective = apply_ledger_price_precedence(FEED, validation.feed.prices, {("2026-09-10", "BTC", "USD")})

        assert effective.shadowed_count == 1
        assert effective.effective_dates == ("2026-09-11",)
        assert len(effective.text.split("\n")) == len(FEED.split("\n"))
        assert "; shadowed by a ledger-authored price" in effective.text
        assert "112000.00" not in effective.text
        assert "113500.50" in effective.text

    def test_reciprocal_pair_is_shadowed(self) -> None:
        validation = validate_managed_price_text(FEED)
        assert isinstance(validation, ValidFeed)

        effective = apply_ledger_price_precedence(FEED, validation.feed.prices, {("2026-09-11", "USD", "BTC")})

        assert effective.shadowed_count == 1
        assert effective.effective_dates == ("2026-09-10",)

    def test_nothing_shadowed_keeps_identical_text(self) -> None:
        validation = validate_managed_price_text(FEED)
        assert isinstance(validation, ValidFeed)

        effective = apply_ledger_price_precedence(FEED, validation.feed.prices, set())

        assert effective.text == FEED
        assert effective.shadowed_count == 0
        assert effective.effective_dates == ("2026-09-10", "2026-09-11")


class TestManagedLoad:
    def test_plain_ledger_loads_without_sources(self, feed_server: str, tmp_path: Path) -> None:
        lines = _managed_ledger(feed_server).splitlines()
        text = "\n".join([lines[0], *lines[2:]]) + "\n"

        loaded = _load(feed_server, tmp_path, text)

        assert loaded.sources == ()
        assert loaded.errors == []
        assert _FeedHandler.hits == []

    def test_feed_prices_merge_into_the_load(self, feed_server: str, tmp_path: Path) -> None:
        loaded = _load(feed_server, tmp_path)

        assert loaded.errors == []
        assert _price_numbers(loaded) == ["112000.00", "113500.50"]
        assert len(loaded.sources) == 1
        source = loaded.sources[0]
        assert source.alias == "BTC-USD"
        assert (source.commodity, source.quote) == ("BTC", "USD")
        assert source.revision == "r1"
        assert source.shadowed_count == 0
        assert source.effective_dates == ("2026-09-10", "2026-09-11")

    def test_ledger_price_wins_and_shadowed_count_is_reported(self, feed_server: str, tmp_path: Path) -> None:
        text = _managed_ledger(feed_server) + "2026-09-10 price BTC 1 USD\n"

        loaded = _load(feed_server, tmp_path, text)

        assert loaded.errors == []
        assert _price_numbers(loaded) == ["1", "113500.50"]
        assert loaded.sources[0].shadowed_count == 1
        assert loaded.sources[0].effective_dates == ("2026-09-11",)

    def test_entry_filenames_map_back_to_originals(self, feed_server: str, tmp_path: Path) -> None:
        from beancount.core.data import Price, Transaction

        ledger = tmp_path / "main.bean"
        ledger.write_text(
            _managed_ledger(feed_server) + '2024-02-01 * "buy"\n  Assets:Broker  1 BTC\n  Expenses:Food\n'
        )
        origins = (f"http://127.0.0.1:{feed_server.rsplit(':', 1)[1]}",)
        loaded = load_with_sources(ledger, origins=origins, root=tmp_path / "cache")

        assert loaded.errors == []
        transactions = [entry for entry in loaded.entries if isinstance(entry, Transaction)]
        assert [entry.meta["filename"] for entry in transactions] == [str(ledger.resolve())]
        prices = [entry for entry in loaded.entries if isinstance(entry, Price)]
        assert all("effective" in str(price.meta["filename"]) for price in prices)
        assert loaded.options["filename"] == str(ledger.resolve())

    def test_held_back_lines_map_back_to_originals(self, feed_server: str, tmp_path: Path) -> None:
        # A written line a plugin consumed names the customer's file too (w1/479).
        from bea_engine.ledger.reader import held_back

        text = (
            _managed_ledger(feed_server).replace("include", 'plugin "beancount.plugins.close_tree"\ninclude', 1)
            + "2024-01-01 open Assets:Parent:Cash\n2024-03-01 close Assets:Parent\n"
        )

        loaded = _load(feed_server, tmp_path, text)

        assert loaded.errors == []
        [(plugin, entry)] = held_back(loaded.options)
        assert plugin == "beancount.plugins.close_tree"
        assert (entry.account, entry.meta["filename"]) == ("Assets:Parent", str((tmp_path / "main.bean").resolve()))

    def test_rewritten_lines_map_back_to_originals(self, feed_server: str, tmp_path: Path) -> None:
        # The written form of a directive a plugin edited in place names the customer's file too (w1/509).
        from bea_engine.ledger.reader import rewritten

        text = (
            _managed_ledger(feed_server).replace("include", 'plugin "fava.plugins.amortize_over"\ninclude', 1)
            + '2024-01-10 * "Policy"\n  amortize_months: 2\n  Expenses:Food  20.00 USD\n  Assets:Broker\n'
        )

        loaded = _load(feed_server, tmp_path, text)

        assert loaded.errors == []
        [(key, entry)] = rewritten(loaded.options).items()
        assert key[:2] == (str((tmp_path / "main.bean").resolve()), 6)
        assert (entry.narration, entry.meta["filename"]) == ("Policy", key[0])

    def test_nested_include_resolves(self, feed_server: str, tmp_path: Path) -> None:
        (tmp_path / "prices.bean").write_text(f'include "{feed_server}/prices/BTC-USD"\n')
        text = """option "operating_currency" "USD"
include "prices.bean"
2024-01-01 open Assets:Broker
2024-01-01 open Expenses:Food
"""

        loaded = _load(feed_server, tmp_path, text)

        assert loaded.errors == []
        assert _price_numbers(loaded) == ["112000.00", "113500.50"]
        assert loaded.sources[0].included_from[0].file.endswith("prices.bean")

    def test_same_url_twice_resolves_once(self, feed_server: str, tmp_path: Path) -> None:
        text = _managed_ledger(feed_server) + f'include "{feed_server}/prices/BTC-USD"\n'

        loaded = _load(feed_server, tmp_path, text)

        assert loaded.errors == []
        assert _price_numbers(loaded) == ["112000.00", "113500.50"]
        assert len(loaded.sources) == 1
        assert len(loaded.sources[0].included_from) == 2

    def test_unavailable_source_keeps_books_loadable(self, feed_server: str, tmp_path: Path) -> None:
        loaded = _load(feed_server, tmp_path, _managed_ledger(feed_server, "/prices/NOPE"))

        assert _price_numbers(loaded) == []
        assert len(loaded.errors) == 1
        error = loaded.errors[0]
        assert "managed price source unavailable" in error.message
        assert "/prices/NOPE" in error.message
        assert error.source["filename"].endswith("main.bean")
        assert error.source["lineno"] == 2
        assert loaded.sources[0].freshness == "unavailable"
        assert "HTTP 404" in (loaded.sources[0].error or "")

    def test_disallowed_url_is_left_for_the_engine(self, feed_server: str, tmp_path: Path) -> None:
        text = _managed_ledger(feed_server) + 'include "https://evil.example.com/prices/BTC-USD"\n'

        loaded = _load(feed_server, tmp_path, text)

        assert _price_numbers(loaded) == ["112000.00", "113500.50"]
        assert len(loaded.sources) == 1
        assert any("evil.example.com" in getattr(error, "message", "") for error in loaded.errors)

    def test_strict_unavailable_raises_through_load(self, feed_server: str, tmp_path: Path) -> None:
        with pytest.raises(LedgerError, match="is unavailable in strict mode"):
            _load(feed_server, tmp_path, _managed_ledger(feed_server, "/prices/NOPE"), strict=True)

    def test_offline_load_fetches_nothing(self, feed_server: str, tmp_path: Path) -> None:
        ledger = tmp_path / "main.bean"
        ledger.write_text(_managed_ledger(feed_server))
        origins = (f"http://127.0.0.1:{feed_server.rsplit(':', 1)[1]}",)
        root = tmp_path / "cache"
        load_with_sources(ledger, origins=origins, root=root)
        _FeedHandler.hits.clear()

        loaded = load_with_sources(ledger, origins=origins, root=root, offline=True)

        assert _price_numbers(loaded) == ["112000.00", "113500.50"]
        assert _FeedHandler.hits == []

    def test_origins_default_refuses_fixture_host(
        self, feed_server: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.delenv("MANAGED_PRICE_ORIGINS", raising=False)
        ledger = tmp_path / "main.bean"
        ledger.write_text(_managed_ledger(feed_server))

        loaded = load_with_sources(ledger, root=tmp_path / "cache")

        assert loaded.sources == ()
        assert loaded.errors != []

    def test_origins_and_modes_read_from_env(
        self, feed_server: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        origin = f"http://127.0.0.1:{feed_server.rsplit(':', 1)[1]}"
        monkeypatch.setenv("MANAGED_PRICE_ORIGINS", origin)
        ledger = tmp_path / "main.bean"
        ledger.write_text(_managed_ledger(feed_server))
        root = tmp_path / "cache"

        assert load_with_sources(ledger, root=root).sources != ()

        monkeypatch.setenv("MANAGED_PRICE_OFFLINE", "1")
        _FeedHandler.hits.clear()
        assert load_with_sources(ledger, root=root).sources != ()
        assert _FeedHandler.hits == []

    def test_sources_are_fetched_side_by_side(self, feed_server: str, tmp_path: Path) -> None:
        """One after another, each slow source added its whole timeout to the command (w5/642)."""
        barrier = threading.Barrier(6)
        for index in range(6):
            _FeedHandler.routes[f"/prices/P-{index}"] = {
                "body": (
                    f"; alias: P-{index}\n; commodity: P{index}\n; quote: USD\n2024-01-15 price P{index} 10 USD\n"
                ).encode(),
                "barrier": barrier,
            }
        lines = ['option "operating_currency" "USD"']
        lines += [f'include "{feed_server}/prices/P-{index}"' for index in range(6)]
        lines += ["2024-01-01 open Assets:Broker"]

        loaded = _load(feed_server, tmp_path, "\n".join(lines) + "\n")

        assert [source.alias for source in loaded.sources] == [f"P-{index}" for index in range(6)]
        assert all(source.revision is not None for source in loaded.sources), [s.error for s in loaded.sources]

    def test_url_past_the_limit_is_an_unavailable_source(self, feed_server: str, tmp_path: Path) -> None:
        for index in range(501):
            alias = f"F-{index:03d}"
            base = f"F{index:03d}"
            _FeedHandler.routes[f"/prices/{alias}"] = {
                "body": (
                    f"; alias: {alias}\n; commodity: {base}\n; quote: USD\n2024-01-15 price {base} 10 USD\n"
                ).encode()
            }
        lines = ['option "operating_currency" "USD"']
        lines += [f'include "{feed_server}/prices/F-{index:03d}"' for index in range(501)]
        lines += ["2024-01-01 open Assets:Broker", "2024-01-01 open Expenses:Food"]
        loaded = _load(feed_server, tmp_path, "\n".join(lines) + "\n")

        assert [source.alias for source in loaded.sources] == [f"F-{index:03d}" for index in range(501)]
        assert [source.revision is None for source in loaded.sources] == [False] * 500 + [True]
        assert loaded.sources[500].freshness == "unavailable"
        assert "limit of 500" in (loaded.sources[500].error or "")
        assert _price_numbers(loaded) == ["10"] * 500
        assert any("F-500" in getattr(error, "message", "") for error in loaded.errors)
        assert "/prices/F-500" not in _FeedHandler.hits

    def test_load_never_rewrites_customer_files(self, feed_server: str, tmp_path: Path) -> None:
        books = tmp_path / "books"
        books.mkdir()
        ledger = books / "main.bean"
        ledger.write_text(_managed_ledger(feed_server))
        before = ledger.read_bytes()
        origins = (f"http://127.0.0.1:{feed_server.rsplit(':', 1)[1]}",)

        loaded = load_with_sources(ledger, origins=origins, root=tmp_path / "cache")

        assert loaded.errors == []
        assert ledger.read_bytes() == before
        assert sorted(path.name for path in books.iterdir()) == ["main.bean"]

    def test_write_to_a_feed_path_is_refused(
        self, feed_server: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        from bea_engine.ledger.write import LedgerSnapshot
        from bea_engine.protocol import UsageError

        monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "xdg"))
        root = tmp_path / "xdg" / "bea" / "managed-prices"
        ledger = tmp_path / "main.bean"
        ledger.write_text(_managed_ledger(feed_server))
        origins = (f"http://127.0.0.1:{feed_server.rsplit(':', 1)[1]}",)
        loaded = load_with_sources(ledger, origins=origins, root=root)
        assert loaded.sources[0].effective_path is not None
        snapshot = LedgerSnapshot.capture(tmp_path / "main.bean")

        with pytest.raises(UsageError, match="is read-only") as error:
            snapshot.require_target(Path(loaded.sources[0].effective_path))

        assert f"{feed_server}/prices/BTC-USD" in str(error.value)


def _cli_env(tmp_path: Path, feed_server: str) -> dict[str, str]:
    origin = f"http://127.0.0.1:{feed_server.rsplit(':', 1)[1]}"
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        MANAGED_PRICE_ORIGINS=origin,
        PYTHONPATH=str(SOURCE_ROOT),
        TERM="dumb",
        NO_COLOR="1",
    )
    return env


def _run_bea(tmp_path: Path, feed_server: str, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=_cli_env(tmp_path, feed_server),
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=60,
    )


def _write_managed_ledger(tmp_path: Path, feed_server: str, extra: str = "") -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(_managed_ledger(feed_server) + extra)
    return ledger


class TestManagedLoadCommands:
    """`check`, `list`, `query`, `report`, `import`, and writes resolve identically."""

    def test_check_accepts_a_managed_include(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)

        result = _run_bea(tmp_path, feed_server, "--file", str(ledger), "check")

        assert result.returncode == 0, result.stderr

    def test_list_price_shows_feed_prices(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)

        result = _run_bea(tmp_path, feed_server, "--file", str(ledger), "list", "price")

        assert result.returncode == 0, result.stderr
        assert "112000.00 USD" in result.stdout
        assert "113500.50 USD" in result.stdout

    def test_query_loads_through_the_wrapper(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(
            tmp_path,
            feed_server,
            '2024-02-01 * "buy"\n  Assets:Broker  1 BTC\n  Expenses:Food\n',
        )

        result = _run_bea(tmp_path, feed_server, "--file", str(ledger), "query", "select date, narration")

        assert result.returncode == 0, result.stderr
        assert "2024-02-01" in result.stdout

    def test_report_values_holdings_from_the_feed(self, feed_server: str, tmp_path: Path) -> None:
        _FeedHandler.routes["/prices/BTC-USD"] = {
            "body": (b"; alias: BTC-USD\n; commodity: BTC\n; quote: USD\n2024-01-15 price BTC 10 USD\n")
        }
        ledger = _write_managed_ledger(
            tmp_path,
            feed_server,
            '2024-02-01 * "buy"\n  Assets:Broker  3 BTC\n  Expenses:Food\n',
        )

        result = _run_bea(
            tmp_path,
            feed_server,
            "--file",
            str(ledger),
            "report",
            "balance-sheet",
            "--conversion",
            "USD",
        )

        assert result.returncode == 0, result.stderr
        assert "30.00 USD" in result.stdout
        assert "Partial valuation" not in result.stdout

    def test_import_applies_beside_a_managed_include(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server, "2024-01-01 open Assets:Checking\n")
        source = tmp_path / "bank.csv"
        source.write_text(
            "Date,Payee,Narration,Amount,Currency,Category,BankID\n"
            "2024-02-01,Cafe,beans,12.00,USD,Expenses:Food,bank-001\n"
        )

        result = _run_bea(
            tmp_path,
            feed_server,
            "--file",
            str(ledger),
            "import",
            str(source),
            "--config",
            str(CLI_ROOT / "docs/examples/csv_importers.py"),
            "--apply",
        )

        assert result.returncode == 0, result.stderr
        assert "12.00 USD" in ledger.read_text()

    def test_add_validates_through_the_wrapper(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)

        result = _run_bea(
            tmp_path,
            feed_server,
            "--file",
            str(ledger),
            "add",
            "transaction",
            "--date",
            "2024-03-01",
            "--narration",
            "lunch",
            "--posting",
            "Expenses:Food 5 USD",
            "--posting",
            "Assets:Broker",
        )

        assert result.returncode == 0, result.stderr
        assert "5 USD" in ledger.read_text()


class TestPriceStatus:
    """`price status` and `price refresh` speak the ADR 015 vocabulary (t004)."""

    def test_status_lists_sources_human(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)

        result = _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "status")

        assert result.returncode == 0, result.stderr
        for token in ("BTC-USD", "FRESHNESS", "REVISION", "r1", "LATEST PRICE", "2026-09-11", "SHADOWED"):
            assert token in result.stdout

    def test_status_json_carries_the_adr015_record(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)

        result = _run_bea(tmp_path, feed_server, "--json", "--file", str(ledger), "price", "status")

        assert result.returncode == 0, result.stderr
        (source,) = json.loads(result.stdout)["data"]["sources"]
        assert source["url"] == f"{feed_server}/prices/BTC-USD"
        assert source["alias"] == "BTC-USD"
        assert (source["commodity"], source["quote"], source["source"]) == ("BTC", "USD", "fixture")
        assert (source["revision"], source["etag"]) == ("r1", '"r1"')
        assert source["observed_at"] == "2026-09-11T00:00:00Z"
        assert source["fetched_at"] is not None
        assert source["next_refresh_at"] is not None
        assert source["freshness"] in ("recent", "stale")
        assert source["error"] is None
        assert source["shadowed_count"] == 0
        assert source["effective_dates"] == ["2026-09-10", "2026-09-11"]
        assert source["included_from"][0]["line"] == 2

    def test_status_without_includes_says_so(self, feed_server: str, tmp_path: Path) -> None:
        ledger = tmp_path / "main.bean"
        ledger.write_text('option "operating_currency" "USD"\n2024-01-01 open Assets:Broker\n')

        result = _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "status")

        assert result.returncode == 0, result.stderr
        assert "No managed price includes" in result.stdout

    def test_status_reports_unavailable_with_cause(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server, _managed_ledger(feed_server, "/prices/NOPE"))

        result = _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "status")

        assert result.returncode == 0, result.stderr
        assert "unavailable" in result.stdout
        assert "HTTP 404" in result.stdout

    def test_status_shows_stale_after_ten_minutes(self, feed_server: str, tmp_path: Path) -> None:
        body = _feed_text(_stamp(time.time() - 660)).encode("utf-8")
        _FeedHandler.routes["/prices/BTC-USD"] = {"body": body}
        ledger = _write_managed_ledger(tmp_path, feed_server)

        result = _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "status")

        assert result.returncode == 0, result.stderr
        assert "stale" in result.stdout

    def test_refresh_reports_changed_revision(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)
        first = _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "refresh")
        assert first.returncode == 0, first.stderr
        assert "none → r1" in first.stdout
        body = _feed_text(_stamp(time.time()), revision="r2").encode("utf-8")
        _FeedHandler.routes["/prices/BTC-USD"] = {
            "body": body,
            "headers": {"ETag": '"r2"'},
            "etag": '"r2"',
            "etag_match": True,
        }

        second = _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "refresh")

        assert second.returncode == 0, second.stderr
        assert "r1 → r2" in second.stdout

    def test_refresh_reports_unchanged(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)
        assert _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "refresh").returncode == 0

        result = _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "refresh")

        assert result.returncode == 0, result.stderr
        assert "unchanged at r1" in result.stdout

    def test_refresh_json_reports_changed_shape(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)

        result = _run_bea(tmp_path, feed_server, "--json", "--file", str(ledger), "price", "refresh")

        assert result.returncode == 0, result.stderr
        data = json.loads(result.stdout)["data"]
        assert data["changed"] == [
            {
                "url": f"{feed_server}/prices/BTC-USD",
                "alias": "BTC-USD",
                "previous_revision": None,
                "revision": "r1",
            }
        ]

    def test_status_rejects_extra_arguments(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)

        result = _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "status", "extra")

        assert result.returncode == 2, result.stderr
        assert "takes no arguments" in result.stderr

    def test_price_help_names_the_managed_subcommands(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)

        result = _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "--help")

        assert result.returncode == 0, result.stderr
        assert "status" in result.stdout
        assert "refresh" in result.stdout

    def test_offline_flag_resolves_from_cache(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)
        seed = _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "status")
        assert seed.returncode == 0, seed.stderr
        _FeedHandler.hits.clear()

        result = _run_bea(tmp_path, feed_server, "--offline", "--file", str(ledger), "price", "status")

        assert result.returncode == 0, result.stderr
        assert "r1" in result.stdout
        assert _FeedHandler.hits == []

    def test_offline_never_fetched_source_has_no_epoch_refresh_and_names_the_cause(
        self, feed_server: str, tmp_path: Path
    ) -> None:
        """w1/070: an empty cache reports no 1970 refresh and the banner's cause."""
        ledger = _write_managed_ledger(tmp_path, feed_server)

        human = _run_bea(tmp_path, feed_server, "--offline", "--file", str(ledger), "price", "status")
        machine = _run_bea(tmp_path, feed_server, "--offline", "--json", "--file", str(ledger), "price", "status")

        assert human.returncode == 0, human.stderr
        # The table names the cause; the load warning that pointed back at
        # `price status` is left out of its own output (w5/354).
        assert "Run bea price status" not in human.stderr
        assert "1970" not in human.stdout
        assert "no cached revision" in human.stdout
        assert machine.returncode == 0, machine.stderr
        (source,) = json.loads(machine.stdout)["data"]["sources"]
        assert source["freshness"] == "unavailable"
        assert source["next_refresh_at"] is None
        assert source["error"] == "no cached revision"
        assert _FeedHandler.hits == []

    def test_strict_flag_fails_naming_a_stale_source(self, feed_server: str, tmp_path: Path) -> None:
        body = _feed_text(_stamp(time.time() - 660)).encode("utf-8")
        _FeedHandler.routes["/prices/BTC-USD"] = {"body": body}
        ledger = _write_managed_ledger(tmp_path, feed_server)

        result = _run_bea(tmp_path, feed_server, "--strict-prices", "--file", str(ledger), "check")

        assert result.returncode != 0
        assert f"{feed_server}/prices/BTC-USD" in result.stderr

    def test_unavailable_error_points_at_status(self, feed_server: str, tmp_path: Path) -> None:
        loaded = _load(feed_server, tmp_path, _managed_ledger(feed_server, "/prices/NOPE"))

        assert len(loaded.errors) == 1
        assert "bea price status" in loaded.errors[0].message


class TestCacheAndUrlEdges:
    """A fast clock's refresh time, dot-segment aliases and a reserved ETag (w5/645)."""

    def test_a_refresh_time_written_by_a_fast_clock_is_not_honored(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        _resolve(feed_server, tmp_path, now=now)
        head = feed_dir(f"{feed_server}/prices/BTC-USD", tmp_path) / "head.json"
        record = json.loads(head.read_text())
        head.write_text(json.dumps({**record, "next_refresh_at": now + 7 * 86400}))
        _FeedHandler.routes["/prices/BTC-USD"] = {
            "body": _feed_text(_stamp(now), revision="r2").encode("utf-8"),
            "headers": {"ETag": '"r2"'},
        }
        before = len(_FeedHandler.hits)

        resolved = _resolve(feed_server, tmp_path, now=now + 10)

        assert len(_FeedHandler.hits) - before == 1
        assert resolved.blob is not None and resolved.blob.revision == "r2"

    @pytest.mark.parametrize("alias", [".", ".."])
    def test_a_dot_segment_is_not_an_alias(self, alias: str) -> None:
        decision = parse_managed_price_url(f"https://beancount.io/prices/{alias}")

        assert isinstance(decision, RefusedUrl)
        assert "the path must be /prices/<ALIAS>" in decision.detail

    @pytest.mark.parametrize("etag", ['"head"', '".hidden"', 'W/"head"', '"HEAD"', '"Head"', 'W/"HEAD"'])
    def test_a_reserved_etag_falls_back_to_the_body_hash(self, etag: str) -> None:
        assert feed_revision_id(etag, "body") == hashlib.sha256(b"body").hexdigest()
        assert feed_revision_id('"r1.2"', "body") == "r1.2"

    @pytest.mark.parametrize("etag", ['"head"', '"HEAD"', '"Head"', 'W/"HEAD"'])
    def test_a_head_etag_keeps_the_cache_head(self, feed_server: str, tmp_path: Path, etag: str) -> None:
        """`HEAD.json` overwrote head.json on a case-insensitive volume, so offline found no revision (w5/862)."""
        now = time.time()
        _FeedHandler.routes["/prices/BTC-USD"] = {
            "body": _feed_text(_stamp(now)).encode("utf-8"),
            "headers": {"ETag": etag},
        }
        _resolve(feed_server, tmp_path, now=now)

        offline = _resolve(feed_server, tmp_path, now=now + 1, offline=True)

        assert offline.blob is not None
        assert (
            json.loads((feed_dir(f"{feed_server}/prices/BTC-USD", tmp_path) / "head.json").read_text())["revision"]
            == offline.blob.revision
        )


class TestStrictAndUnavailableWording:
    """Each managed-price message names the condition it reports (w5/644)."""

    def _strict(self, feed_server: str, tmp_path: Path, body: str, now: float) -> str:
        _FeedHandler.routes["/prices/BTC-USD"] = {"body": body.encode("utf-8")}
        with pytest.raises(LedgerError) as raised:
            _resolve(feed_server, tmp_path, now=now, strict=True)
        return str(raised.value)

    def test_an_old_price_names_its_date_and_age(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        day = _day(now, 9)

        message = self._strict(feed_server, tmp_path, _feed_text(_stamp(now), first_day=day), now)

        assert message.endswith(
            f"is stale in strict mode: its newest price is dated {day}, 9 days ago; a feed is stale after 7 days."
        )

    def test_a_far_future_price_names_the_clock(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()

        message = self._strict(feed_server, tmp_path, _feed_text(_stamp(now), first_day="2099-01-01"), now)

        assert message.endswith(
            "is stale in strict mode: its newest price is dated 2099-01-01, ahead of today's UTC date; "
            "check the feed or this computer's clock."
        )

    def test_a_failed_refresh_fails_strict_while_the_cached_price_is_recent(
        self, feed_server: str, tmp_path: Path
    ) -> None:
        # A week-old price still reads recent, so the failed refresh is what
        # tells strict mode the cached prices may be out of date.
        now = time.time()
        _FeedHandler.routes["/prices/BTC-USD"] = {
            "body": _feed_text(_stamp(now), first_day=_day(now, 6)).encode("utf-8")
        }
        _resolve(feed_server, tmp_path, now=now)
        _FeedHandler.routes["/prices/BTC-USD"] = {"status": 503, "body": b"down"}

        with pytest.raises(LedgerError) as refreshing:
            _resolve(feed_server, tmp_path, now=now + 301, strict=True)
        # Inside the retry window no fetch runs; the recorded failure still counts.
        with pytest.raises(LedgerError) as waiting:
            _resolve(feed_server, tmp_path, now=now + 302, strict=True)
        lenient = _resolve(feed_server, tmp_path, now=now + 303)

        for raised in (refreshing, waiting):
            assert str(raised.value).endswith(
                "failed to refresh in strict mode: fetch failed (provider): HTTP 503: price service unavailable. "
                "Retry later; cached prices remain usable."
            )
        assert freshness(lenient.blob, now + 303) == "recent"

    def test_a_good_refresh_clears_the_strict_failure(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        body = _feed_text(_stamp(now), first_day=_day(now)).encode("utf-8")
        _FeedHandler.routes["/prices/BTC-USD"] = {"body": body}
        _resolve(feed_server, tmp_path, now=now)
        _FeedHandler.routes["/prices/BTC-USD"] = {"status": 503, "body": b"down"}
        _resolve(feed_server, tmp_path, now=now + 301)
        _FeedHandler.routes["/prices/BTC-USD"] = {"body": body}

        resolved = _resolve(feed_server, tmp_path, now=now + 400, strict=True)

        assert resolved.blob is not None and resolved.head.last_error is None

    def test_a_feed_without_observed_at_passes_on_its_date(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        body = f"; alias: BTC-USD\n; commodity: BTC\n; quote: USD\n{_day(now, 3)} price BTC 112000 USD\n"
        _FeedHandler.routes["/prices/BTC-USD"] = {"body": body.encode("utf-8")}

        resolved = _resolve(feed_server, tmp_path, now=now, strict=True)

        assert resolved.blob is not None
        assert resolved.blob.feed.latest_observed_at is None

    def test_a_provider_outage_mentions_cached_prices_only_when_cached(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        _FeedHandler.routes["/prices/BTC-USD"] = {"status": 503, "body": b"down"}
        uncached = _resolve(feed_server, tmp_path / "empty", now=now)
        _FeedHandler.routes["/prices/BTC-USD"] = {"body": _feed_text(_stamp(now)).encode("utf-8")}
        _resolve(feed_server, tmp_path / "warm", now=now)
        _FeedHandler.routes["/prices/BTC-USD"] = {"status": 503, "body": b"down"}
        cached = _resolve(feed_server, tmp_path / "warm", now=now + 301)

        assert uncached.head.last_error == "fetch failed (provider): HTTP 503: price service unavailable. Retry later."
        assert cached.head.last_error == (
            "fetch failed (provider): HTTP 503: price service unavailable. Retry later; cached prices remain usable."
        )


class TestManagedPriceFailureText:
    def _record_provider_failure(self, url: str, cache: Path) -> str:
        from email.message import Message
        from unittest.mock import Mock
        from urllib.error import HTTPError

        opener = Mock()
        opener.open.side_effect = HTTPError(url, 503, "Unavailable", Message(), None)
        resolved = resolve_feed(url, "BTC-USD", root=cache, opener=opener)
        assert resolved.blob is None
        assert resolved.head.last_error == (
            "fetch failed (provider): HTTP 503: price service unavailable. Retry later."
        )
        return resolved.head.last_error

    @pytest.mark.parametrize("command", [("check",), ("price", "status")], ids=["check", "status"])
    @pytest.mark.parametrize("prior_failure", [False, True], ids=["empty-cache", "recorded-error"])
    def test_offline_cli_reports_a_readable_cause_without_changing_files(
        self, feed_server: str, tmp_path: Path, command: tuple[str, ...], prior_failure: bool
    ) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)
        original = ledger.read_bytes()
        url = f"{feed_server}/prices/BTC-USD"
        cache = tmp_path / "cache" / "bea" / "managed-prices"
        cause = self._record_provider_failure(url, cache) if prior_failure else "no cached revision"
        cached = {path: path.read_bytes() for path in cache.rglob("*") if path.is_file()}

        result = _run_bea(tmp_path, feed_server, "--offline", "--file", str(ledger), *command)

        assert result.returncode == (1 if command == ("check",) else 0), result.stderr
        if command == ("check",):
            assert f"{cause.rstrip('.')}. Run bea price status to inspect the source." in result.stderr
            assert url in result.stderr
        else:
            # `price status` shows the cause in its table and does not point at itself (w5/354).
            assert cause.rstrip(".")[:30] in " ".join(result.stdout.split())
            assert "Run bea price status" not in result.stderr
        assert "None" not in result.stderr
        assert ledger.read_bytes() == original
        assert {path: path.read_bytes() for path in cache.rglob("*") if path.is_file()} == cached
        assert _FeedHandler.hits == []

    @pytest.mark.parametrize("prior_failure", [False, True], ids=["empty-cache", "recorded-error"])
    def test_offline_temporary_comment_preserves_the_cause_and_customer_ledger(
        self, feed_server: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, prior_failure: bool
    ) -> None:
        from beancount import loader

        ledger = _write_managed_ledger(tmp_path, feed_server)
        original = ledger.read_bytes()
        url = f"{feed_server}/prices/BTC-USD"
        cache = tmp_path / "cache"
        cause = self._record_provider_failure(url, cache) if prior_failure else "no cached revision"
        staged_contents: list[bytes] = []
        load_file = loader.load_file

        def inspect_load(filename: str, *args: Any, **kwargs: Any) -> Any:
            assert Path(filename) != ledger
            staged_contents.append(Path(filename).read_bytes())
            return load_file(filename, *args, **kwargs)

        monkeypatch.setattr(loader, "load_file", inspect_load)

        loaded = load_with_sources(ledger, origins=(feed_server,), root=cache, offline=True, strict=False)

        expected = original.replace(
            f'include "{url}"\n'.encode(),
            f"; managed price source unavailable: {url} ({cause})\n".encode(),
        )
        assert staged_contents == [expected]
        assert ledger.read_bytes() == original
        assert len(loaded.errors) == 1
        assert loaded.errors[0].source == {"filename": str(ledger), "lineno": 2}
        assert cause in loaded.errors[0].message
        assert _FeedHandler.hits == []

    def test_signed_out_non_strict_error_has_one_full_stop(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        from email.message import Message
        from unittest.mock import Mock
        from urllib.error import HTTPError

        monkeypatch.setattr(price_credential, "_token", "")
        monkeypatch.delenv("BEA_MANAGED_PRICE_AUTH_ERROR", raising=False)
        origin = "https://beancount.io"
        url = f"{origin}/prices/BTC-USD"
        ledger = _write_managed_ledger(tmp_path, origin)
        original = ledger.read_bytes()
        opener = Mock()
        opener.open.side_effect = HTTPError(url, 401, "Unauthorized", Message(), None)

        loaded = load_with_sources(
            ledger, origins=(origin,), root=tmp_path / "cache", offline=False, strict=False, opener=opener
        )

        assert len(loaded.errors) == 1
        message = loaded.errors[0].message
        assert "Not logged in." in message
        assert "BEA_TOKEN. Run bea price status to inspect the source." in message
        assert "BEA_TOKEN.." not in message
        assert url in message
        assert ledger.read_bytes() == original
        opener.open.assert_called_once()


class TestPriceExport:
    """`price export` snapshots a portable tree stock tools check (t005)."""

    def _stock_check(self, target: Path) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [sys.executable, "-m", "beancount.scripts.check", str(target)],
            capture_output=True,
            text=True,
            timeout=60,
        )

    def test_export_writes_portable_tree_with_markers(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)

        result = _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "export")

        assert result.returncode == 0, result.stderr
        assert "Exported 2 files" in result.stdout
        exported = tmp_path / "main-export" / "main.bean"
        feed = tmp_path / "main-export" / "prices" / "BTC-USD.beancount"
        assert exported.is_file()
        assert feed.is_file()
        assert f'include "{feed_server}/prices/BTC-USD"' not in exported.read_text()
        assert 'include "prices/BTC-USD.beancount"' in exported.read_text()
        text = feed.read_text()
        assert f'custom "bea-managed-source" "BTC-USD" "{feed_server}/prices/BTC-USD" "r1"' in text
        assert "2026-09-10 price BTC 112000.00 USD" in text
        # Re-exporting is deterministic: the same bytes, not a growing tree. It
        # takes `--force`, since the snapshot the last run wrote is still there.
        again = _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "export", "--force")
        assert again.returncode == 0, again.stderr
        assert feed.read_text() == text

    def test_export_parses_under_stock_beancount(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)
        assert _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "export").returncode == 0

        assert self._stock_check(tmp_path / "main-export" / "main.bean").returncode == 0

    def test_export_values_equivalently(self, feed_server: str, tmp_path: Path) -> None:
        _FeedHandler.routes["/prices/BTC-USD"] = {
            "body": (b"; alias: BTC-USD\n; commodity: BTC\n; quote: USD\n2024-01-15 price BTC 10 USD\n")
        }
        ledger = _write_managed_ledger(
            tmp_path,
            feed_server,
            '2024-02-01 * "buy"\n  Assets:Broker  3 BTC\n  Expenses:Food\n',
        )
        assert _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "export").returncode == 0

        result = _run_bea(
            tmp_path,
            feed_server,
            "--file",
            str(tmp_path / "main-export" / "main.bean"),
            "report",
            "balance-sheet",
            "--conversion",
            "USD",
        )

        assert result.returncode == 0, result.stderr
        assert "30.00 USD" in result.stdout

    def test_export_refuses_unavailable_naming_the_source(self, feed_server: str, tmp_path: Path) -> None:
        ledger = tmp_path / "main.bean"
        ledger.write_text(_managed_ledger(feed_server, "/prices/NOPE"))

        result = _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "export")

        assert result.returncode != 0
        assert f"{feed_server}/prices/NOPE" in result.stderr
        assert not (tmp_path / "main-export").exists()

    def test_export_allow_errors_carries_the_marker(self, feed_server: str, tmp_path: Path) -> None:
        ledger = tmp_path / "main.bean"
        ledger.write_text(_managed_ledger(feed_server, "/prices/NOPE"))

        result = _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "export", "--allow-errors")

        assert result.returncode == 0, result.stderr
        feed = tmp_path / "main-export" / "prices" / "NOPE.beancount"
        assert feed.is_file()
        assert '"none"' in feed.read_text()
        assert self._stock_check(tmp_path / "main-export" / "main.bean").returncode == 0

    def test_export_output_flag_chooses_the_directory(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)

        result = _run_bea(
            tmp_path,
            feed_server,
            "--file",
            str(ledger),
            "price",
            "export",
            "--output",
            str(tmp_path / "audit"),
        )

        assert result.returncode == 0, result.stderr
        assert (tmp_path / "audit" / "main.bean").is_file()
        assert not (tmp_path / "main-export").exists()

    def test_export_into_the_source_directory_is_refused(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)

        result = _run_bea(
            tmp_path,
            feed_server,
            "--file",
            str(ledger),
            "price",
            "export",
            "--output",
            str(tmp_path),
        )

        assert result.returncode == 2, result.stderr
        assert "would overwrite" in result.stderr

    def test_export_excludes_shadowed_points(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server, "2026-09-10 price BTC 1 USD\n")

        result = _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "export")

        assert result.returncode == 0, result.stderr
        text = (tmp_path / "main-export" / "prices" / "BTC-USD.beancount").read_text()
        assert "112000.00" not in text
        assert "113500.50" in text
        assert text.count("shadowed by a ledger-authored price") == 1


# --------------------------------------------------------------------------- #
# Fixture coverage audit and hosted acceptance (t006)
# --------------------------------------------------------------------------- #


class TestFeedCacheTruncation:
    def test_oversized_body_on_refresh_keeps_serving(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        url = f"{feed_server}/prices/BTC-USD"
        root = tmp_path / "cache"
        first = resolve_feed(url, "BTC-USD", root=root, now=now)
        assert first.blob is not None
        _FeedHandler.routes["/prices/BTC-USD"] = {"body": b"x" * 300}

        resolved = resolve_feed(url, "BTC-USD", root=root, now=now + 301, max_body_bytes=100)

        assert resolved.blob is not None
        assert resolved.blob.text == first.blob.text
        assert resolved.head.last_error == "fetch failed (too-large): body exceeds 100 bytes"


class TestHostedFeedLive:
    """Production probes are explicit; routine CI never needs a personal login."""

    @pytest.mark.skipif(os.environ.get("BEA_LIVE_PRICE_TESTS") != "1", reason="explicit live probe only")
    def test_anonymous_feed_requires_login(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(price_credential, "_token", "")
        monkeypatch.delenv("BEA_MANAGED_PRICE_AUTH_ERROR", raising=False)
        result = fetch_managed_price_feed("https://beancount.io/prices/BTC-USD")
        assert isinstance(result, FetchFailed)
        assert result.reason == "auth"


class TestAuthenticatedPrices:
    @pytest.mark.parametrize(
        ("url", "authorized"),
        [
            ("https://beancount.io/prices/BTC-USD", True),
            ("https://beancount.io:443/prices/BTC-USD", True),
            ("http://beancount.io/prices/BTC-USD", False),
            ("https://beancount.io:444/prices/BTC-USD", False),
            ("https://beancount.io.evil.example/prices/BTC-USD", False),
            ("https://other.example/prices/BTC-USD", False),
            ("https://beancount.io/api-gateway/ledger", False),
            ("https://beancount.io/prices/BTC-USD?x=1", False),
            ("https://user@beancount.io/prices/BTC-USD", False),
        ],
    )
    def test_bearer_scope(self, monkeypatch: pytest.MonkeyPatch, url: str, authorized: bool) -> None:
        from io import BytesIO
        from unittest.mock import Mock
        from urllib.response import addinfourl

        monkeypatch.setattr(price_credential, "_token", "synthetic-price-credential")
        opener = Mock()
        opener.open.return_value = addinfourl(BytesIO(b"2026-09-11 price BTC 92000 USD\n"), {}, url, 200)
        result = fetch_managed_price_feed(url, opener=opener)
        assert isinstance(result, FetchedFeed)
        request = opener.open.call_args.args[0]
        assert request.get_header("Authorization") == ("Bearer synthetic-price-credential" if authorized else None)
        assert request.get_header("Cookie") is None

    @pytest.mark.parametrize(
        ("code", "reason"),
        [(401, "auth"), (403, "forbidden"), (404, "not-found"), (503, "provider"), (302, "redirect")],
    )
    def test_failures_never_echo_server_body_or_token(
        self, monkeypatch: pytest.MonkeyPatch, code: int, reason: str
    ) -> None:
        from email.message import Message
        from io import BytesIO
        from unittest.mock import Mock
        from urllib.error import HTTPError

        secret = "synthetic-price-credential"
        monkeypatch.setattr(price_credential, "_token", secret)
        url = "https://beancount.io/prices/BTC-USD"
        headers = Message()
        headers["Location"] = "https://other.example/"
        opener = Mock()
        opener.open.side_effect = HTTPError(url, code, secret, headers, BytesIO(secret.encode()))
        result = fetch_managed_price_feed(url, opener=opener)
        assert isinstance(result, FetchFailed)
        assert result.reason == reason
        assert secret not in result.message
        assert opener.open.call_count == 1

    def test_missing_login_redirect_has_actionable_error(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from email.message import Message
        from unittest.mock import Mock
        from urllib.error import HTTPError

        monkeypatch.setattr(price_credential, "_token", "")
        url = "https://beancount.io/prices/BTC-USD"
        headers = Message()
        headers["Location"] = "/auth/login"
        opener = Mock()
        opener.open.side_effect = HTTPError(url, 302, "", headers, None)
        result = fetch_managed_price_feed(url, opener=opener)
        assert isinstance(result, FetchFailed)
        assert result.reason == "auth"
        assert "Not logged in" in result.message
        assert "bea cloud login" in result.message

    @pytest.mark.parametrize(
        "location",
        [
            # What the deployment actually sends a signed-out caller. Note the
            # `http://`: matching the raw header against a set of literal
            # spellings listed only the `https://` form, so the single most
            # likely failure of the feature reported "redirects are not
            # followed (HTTP 302)" instead of saying to sign in (w3-routine/386→387).
            pytest.param("http://beancount.io/auth/login?next=%2Fprices%2FBTC-USD", id="production-http-with-next"),
            pytest.param("https://beancount.io/auth/login?next=%2Fprices%2FBTC-USD", id="https-with-next"),
            pytest.param("https://beancount.io/auth/login", id="https-bare"),
            pytest.param("/auth/login?next=%2Fprices%2FBTC-USD", id="relative-with-next"),
            pytest.param("/auth/login/", id="relative-trailing-slash"),
        ],
    )
    def test_every_login_redirect_spelling_is_diagnosed_as_auth(
        self, monkeypatch: pytest.MonkeyPatch, location: str
    ) -> None:
        from email.message import Message
        from unittest.mock import Mock
        from urllib.error import HTTPError

        monkeypatch.setattr(price_credential, "_token", "")
        url = "https://beancount.io/prices/BTC-USD"
        headers = Message()
        headers["Location"] = location
        opener = Mock()
        opener.open.side_effect = HTTPError(url, 302, "", headers, None)

        result = fetch_managed_price_feed(url, opener=opener)

        assert isinstance(result, FetchFailed)
        assert result.reason == "auth", f"{location!r} is a login wall, not a transport hop"
        assert "Not logged in" in result.message
        assert "redirects are not followed" not in result.message

    def test_a_rejected_token_is_named_apart_from_being_signed_out(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """Both are auth, but the remedy differs, so the two must not read alike."""
        from email.message import Message
        from unittest.mock import Mock
        from urllib.error import HTTPError

        monkeypatch.setattr(price_credential, "_token", "synthetic-rejected-credential")
        url = "https://beancount.io/prices/BTC-USD"
        headers = Message()
        headers["Location"] = "http://beancount.io/auth/login?next=%2Fprices%2FBTC-USD"
        opener = Mock()
        opener.open.side_effect = HTTPError(url, 302, "", headers, None)

        result = fetch_managed_price_feed(url, opener=opener)

        assert isinstance(result, FetchFailed)
        assert result.reason == "auth"
        assert "Credential rejected" in result.message
        assert "BEA_TOKEN" in result.message

    @pytest.mark.parametrize(
        ("relayed", "answer", "opening"),
        [
            pytest.param({"BEA_MANAGED_PRICE_AUTH_ERROR": "expired"}, None, "Login expired or invalid.", id="expired"),
            pytest.param({}, 401, "Not logged in.", id="signed-out"),
            pytest.param({"BEA_MANAGED_PRICE_TOKEN": "synthetic-managed"}, 401, "Credential rejected.", id="rejected"),
        ],
    )
    def test_a_shell_pointed_at_another_server_is_told_how_to_reach_a_beancount_io_login(
        self, monkeypatch: pytest.MonkeyPatch, relayed: dict[str, str], answer: int | None, opening: str
    ) -> None:
        """`bea cloud login` there logs in to that server, and its BEA_TOKEN is right for it (w1/492)."""
        from email.message import Message
        from unittest.mock import Mock
        from urllib.error import HTTPError

        for name in ("BEA_MANAGED_PRICE_TOKEN", "BEA_MANAGED_PRICE_AUTH_ERROR"):
            monkeypatch.delenv(name, raising=False)
        for name, value in relayed.items():
            monkeypatch.setenv(name, value)
        monkeypatch.setattr(price_credential, "_token", "")
        price_credential.take_from_environment()
        monkeypatch.setenv("BEA_MANAGED_PRICE_OTHER_SERVER", "1")
        url = "https://beancount.io/prices/BTC-USD"
        opener = Mock()
        opener.open.side_effect = HTTPError(url, answer or 500, "", Message(), None)

        result = fetch_managed_price_feed(url, opener=opener)

        assert isinstance(result, FetchFailed)
        assert result.reason == "auth"
        assert result.message == (
            f"{opening} BEA_API_URL names another server, whose BEA_TOKEN or login is not sent here: run bea cloud "
            "login with BEA_API_URL, BEA_DASHBOARD_URL and BEA_TOKEN unset, or keep these prices in a local file "
            "with bea price export."
        )
        assert opener.open.call_count == (0 if answer is None else 1)

    @pytest.mark.parametrize(
        "location",
        [
            pytest.param("https://elsewhere.example.com/auth/login", id="login-path-on-another-host"),
            pytest.param("https://beancount.io/somewhere-else", id="same-host-other-path"),
            pytest.param("/prices/BTC-USD/v2", id="relative-other-path"),
            pytest.param("", id="no-location-header"),
        ],
    )
    def test_a_redirect_that_is_not_the_login_wall_keeps_transport_wording(
        self, monkeypatch: pytest.MonkeyPatch, location: str
    ) -> None:
        """An unexpected hop is a transport surprise and must not claim to be auth."""
        from email.message import Message
        from unittest.mock import Mock
        from urllib.error import HTTPError

        monkeypatch.setattr(price_credential, "_token", "")
        url = "https://beancount.io/prices/BTC-USD"
        headers = Message()
        if location:
            headers["Location"] = location
        opener = Mock()
        opener.open.side_effect = HTTPError(url, 302, "", headers, None)

        result = fetch_managed_price_feed(url, opener=opener)

        assert isinstance(result, FetchFailed)
        assert result.reason == "redirect"
        assert "redirects are not followed (HTTP 302)" in result.message

    def test_strict_mode_does_not_double_the_full_stop(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """The cause may already end in a sentence; the wrapper must not add a second period."""
        from types import SimpleNamespace

        from bea_engine.managed_price_cache import _enforce_strict

        head = SimpleNamespace(last_error="fetch failed (auth): Not logged in. Run bea cloud login.")
        resolved = SimpleNamespace(blob=None, head=head)
        with pytest.raises(LedgerError) as raised:
            _enforce_strict("https://beancount.io/prices/BTC-USD", resolved, 0.0, True, refresh_error=None)
        assert ".." not in str(raised.value)
        assert str(raised.value).endswith("bea cloud login.")

    def test_child_uses_saved_login_and_environment_precedence(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        from cli.auth.credentials import save_credentials
        from cli.engine.launch import _helper_env

        monkeypatch.setenv("BEA_CONFIG_DIR", str(tmp_path / "config"))
        monkeypatch.delenv("BEA_TOKEN", raising=False)
        monkeypatch.delenv("MANAGED_PRICE_OFFLINE", raising=False)
        save_credentials("synthetic-saved-price-credential", "2099-01-01T00:00:00Z", api_url=DEFAULT_API_URL)
        child = _helper_env(SOURCE_ROOT)
        assert child is not None
        assert child["BEA_MANAGED_PRICE_TOKEN"] == "synthetic-saved-price-credential"
        monkeypatch.setenv("BEA_TOKEN", "synthetic-environment-credential")
        child = _helper_env(SOURCE_ROOT)
        assert child is not None
        assert child["BEA_MANAGED_PRICE_TOKEN"] == "synthetic-environment-credential"
        monkeypatch.setenv("MANAGED_PRICE_OFFLINE", "1")
        child = _helper_env(SOURCE_ROOT)
        assert child is not None
        assert "BEA_MANAGED_PRICE_TOKEN" not in child

    def test_expired_login_does_not_break_local_ledger(self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
        from unittest.mock import Mock

        from cli.auth.credentials import save_credentials
        from cli.engine.launch import _helper_env

        monkeypatch.setenv("BEA_CONFIG_DIR", str(tmp_path / "config"))
        monkeypatch.delenv("BEA_TOKEN", raising=False)
        save_credentials("synthetic-expired-credential", "2000-01-01T00:00:00Z", api_url=DEFAULT_API_URL)
        child = _helper_env(SOURCE_ROOT)
        assert child is not None
        assert "BEA_MANAGED_PRICE_TOKEN" not in child
        assert child["BEA_MANAGED_PRICE_AUTH_ERROR"] == "expired"
        monkeypatch.setenv("BEA_MANAGED_PRICE_AUTH_ERROR", child["BEA_MANAGED_PRICE_AUTH_ERROR"])
        opener = Mock()
        result = fetch_managed_price_feed("https://beancount.io/prices/BTC-USD", opener=opener)
        assert isinstance(result, FetchFailed)
        assert result.reason == "auth"
        opener.open.assert_not_called()
        ledger = tmp_path / "main.bean"
        ledger.write_text("2024-01-01 open Assets:Cash\n")
        assert not load_with_sources(ledger).errors


class TestPriceRefreshFailures:
    @pytest.mark.parametrize("json_mode", [False, True])
    def test_cached_failure_exits_nonzero_with_results(self, feed_server: str, tmp_path: Path, json_mode: bool) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)
        assert _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "refresh").returncode == 0
        _FeedHandler.routes["/prices/BTC-USD"] = {"status": 503, "body": b"outage"}
        args = ["--json"] if json_mode else []
        result = _run_bea(tmp_path, feed_server, *args, "--file", str(ledger), "price", "refresh")
        assert result.returncode == 1
        assert "unchanged at" not in result.stdout
        if json_mode:
            assert not result.stdout
            error = json.loads(result.stderr)["error"]
            source = error["result"]["sources"][0]
            assert source["revision"] == "r1"
            assert "503" in source["error"]
            assert error["result"]["changed"] == []
        else:
            assert "503" in result.stderr
            assert "serving revision r1" in result.stderr
        cached = _run_bea(tmp_path, feed_server, "--offline", "--file", str(ledger), "price", "status")
        assert cached.returncode == 0
        assert "r1" in cached.stdout

    @pytest.mark.parametrize("json_mode", [False, True])
    def test_a_failure_detail_has_no_full_stop_before_the_revision(
        self, feed_server: str, tmp_path: Path, json_mode: bool
    ) -> None:
        """`… live-prices.; serving revision none` read badly for every 404, 403 and 5xx (w5/379)."""
        ledger = tmp_path / "main.bean"
        ledger.write_text(_managed_ledger(feed_server, "/prices/NOPE"))
        args = ["--json"] if json_mode else []

        result = _run_bea(tmp_path, feed_server, *args, "--file", str(ledger), "price", "refresh")

        assert result.returncode == 1
        details = json.loads(result.stderr)["error"]["details"] if json_mode else result.stderr.splitlines()
        detail = next(line for line in details if "NOPE" in line and "serving revision" in line)
        assert "HTTP 404" in detail
        assert ".;" not in detail
        assert detail.rstrip().endswith("; serving revision none")

    def test_offline_refresh_refuses_without_cache_writes(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)
        result = _run_bea(tmp_path, feed_server, "--offline", "--file", str(ledger), "price", "refresh")
        assert result.returncode == 2
        assert _FeedHandler.hits == []
        assert not (tmp_path / "cache" / "bea" / "managed-prices").exists()

    def test_mixed_refresh_preserves_successful_source_result(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server, f'include "{feed_server}/prices/NOPE"\n')
        result = _run_bea(tmp_path, feed_server, "--json", "--file", str(ledger), "price", "refresh")
        assert result.returncode == 1
        data = json.loads(result.stderr)["error"]["result"]
        sources = {source["alias"]: source for source in data["sources"]}
        assert sources["BTC-USD"]["revision"] == "r1"
        assert sources["BTC-USD"]["error"] is None
        assert sources["NOPE"]["freshness"] == "unavailable"
        assert "404" in sources["NOPE"]["error"]
        assert data["changed"][0]["alias"] == "BTC-USD"


class TestReportPriceProvenance:
    @pytest.mark.parametrize(
        "command",
        [
            ("balance",),
            ("report", "overview"),
            ("report", "balance-sheet"),
            ("report", "income-statement"),
            ("report", "trial-balance"),
        ],
    )
    def test_json_carries_same_loaded_revision(
        self, feed_server: str, tmp_path: Path, command: tuple[str, ...]
    ) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)
        result = _run_bea(tmp_path, feed_server, "--json", "--file", str(ledger), *command)
        assert result.returncode == 0, result.stderr
        source = json.loads(result.stdout)["data"]["price_sources"][0]
        assert source["revision"] == "r1"
        assert source["observed_at"] == "2026-09-11T00:00:00Z"
        assert source["latest_price_date"] == "2026-09-11"
        assert source["freshness"] == "stale"
        assert source["error"] is None
        assert _FeedHandler.hits == ["/prices/BTC-USD"]
        assert "effective_path" not in source

    def test_failed_refresh_visible_in_next_report_without_refetch(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)
        assert _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "refresh").returncode == 0
        _FeedHandler.routes["/prices/BTC-USD"] = {"status": 503, "body": b"outage"}
        assert _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "refresh").returncode == 1
        hits = list(_FeedHandler.hits)
        result = _run_bea(tmp_path, feed_server, "--offline", "--file", str(ledger), "balance")
        assert result.returncode == 0, result.stderr
        assert "Price source BTC-USD: stale" in result.stderr
        assert "revision r1" in result.stderr
        assert "503" in result.stderr
        assert _FeedHandler.hits == hits
        strict = _run_bea(tmp_path, feed_server, "--offline", "--strict-prices", "--file", str(ledger), "balance")
        assert strict.returncode == 1

    def test_plain_ledger_has_empty_price_sources(self, feed_server: str, tmp_path: Path) -> None:
        ledger = tmp_path / "main.bean"
        ledger.write_text('option "operating_currency" "USD"\n2024-01-01 open Assets:Cash\n')
        result = _run_bea(tmp_path, feed_server, "--json", "--file", str(ledger), "balance")
        assert result.returncode == 0, result.stderr
        assert json.loads(result.stdout)["data"]["price_sources"] == []
        assert _FeedHandler.hits == []


@pytest.mark.parametrize("credential_source", ["file", "environment"])
def test_authenticated_price_crosses_real_helper_process(tmp_path: Path, credential_source: str) -> None:
    """Fake only HTTPS; run the real frontend, credential loader and engine."""
    transport = tmp_path / "transport"
    transport.mkdir()
    (transport / "sitecustomize.py").write_text(
        textwrap.dedent("""\
        import io
        import urllib.request
        import urllib.response
        original = urllib.request.build_opener
        class Transport:
            def open(self, request, **kwargs):
                assert request.full_url == 'https://beancount.io/prices/BTC-USD'
                assert request.get_header('Authorization') == 'Bearer synthetic-process-credential'
                assert request.get_header('Cookie') is None
                body = b'; alias: BTC-USD\\n; commodity: BTC\\n; quote: USD\\n2026-09-11 price BTC 92000 USD\\n'
                return urllib.response.addinfourl(
                    io.BytesIO(body), {'ETag': '"authenticated-r1"'}, request.full_url, 200
                )
        urllib.request.build_opener = lambda *args, **kwargs: Transport()
    """)
    )
    config = tmp_path / "config"
    config.mkdir()
    if credential_source == "file":
        (config / "credentials.json").write_text(
            json.dumps({"token": "synthetic-process-credential", "expireAt": "2099-01-01T00:00:00Z"})
        )
    ledger = tmp_path / "main.bean"
    original = 'include "https://beancount.io/prices/BTC-USD"\n2024-01-01 open Assets:Crypto\n'
    ledger.write_text(original)
    env = _cli_env(tmp_path, "https://beancount.io")
    env["MANAGED_PRICE_ORIGINS"] = "https://beancount.io"
    env["PYTHONPATH"] = os.pathsep.join((str(SOURCE_ROOT), str(transport)))
    if credential_source == "environment":
        env["BEA_TOKEN"] = "synthetic-process-credential"
    result = subprocess.run(
        [sys.executable, "-m", "cli.main", "--json", "--file", str(ledger), "price", "refresh"],
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["data"]["sources"][0]["revision"] == "authenticated-r1"
    assert ledger.read_text() == original
    assert "synthetic-process-credential" not in result.stdout + result.stderr
    for file in (tmp_path / "cache").rglob("*"):
        if file.is_file():
            assert b"synthetic-process-credential" not in file.read_bytes()


# --------------------------------------------------------------------------- #
# An auth failure's retry window holds against its own credential (w1/309)
# --------------------------------------------------------------------------- #

_PROD_FEED_URL = "https://beancount.io/prices/BTC-USD"


def _login_wall() -> Any:
    """An opener answering every request with the deployment's signed-out redirect."""
    from email.message import Message
    from unittest.mock import Mock
    from urllib.error import HTTPError

    headers = Message()
    headers["Location"] = "http://beancount.io/auth/login?next=%2Fprices%2FBTC-USD"
    opener = Mock()
    opener.open.side_effect = HTTPError(_PROD_FEED_URL, 302, "Found", headers, None)
    return opener


def _feed_opener() -> Any:
    from io import BytesIO
    from unittest.mock import Mock
    from urllib.response import addinfourl

    opener = Mock()
    opener.open.return_value = addinfourl(
        BytesIO(b"2026-09-11 price BTC 92000 USD\n"), {"ETag": '"r1"'}, _PROD_FEED_URL, 200
    )
    return opener


def _use_credential(monkeypatch: pytest.MonkeyPatch, credential: str | None) -> None:
    """Stand in for the frontend: `token:<t>` relays a bearer, `login:<state>` a login problem."""
    monkeypatch.setattr(price_credential, "_token", "")
    monkeypatch.delenv("BEA_MANAGED_PRICE_AUTH_ERROR", raising=False)
    if credential is None:
        return
    kind, value = credential.split(":", 1)
    if kind == "token":
        monkeypatch.setattr(price_credential, "_token", value)
    else:
        monkeypatch.setenv("BEA_MANAGED_PRICE_AUTH_ERROR", value)


class TestAuthFailureRetryWindow:
    @pytest.mark.parametrize(
        ("refused", "brought"),
        [
            pytest.param(None, "token:synthetic-new-credential", id="signed-out-then-BEA_TOKEN"),
            pytest.param("token:synthetic-old-credential", "token:synthetic-new-credential", id="token-replaced"),
            pytest.param("login:expired", "token:synthetic-new-credential", id="expired-then-login"),
        ],
    )
    def test_another_credential_fetches_inside_the_window(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path, refused: str | None, brought: str
    ) -> None:
        """Following the error's own advice works at once, not a minute later."""
        _use_credential(monkeypatch, refused)
        failed = resolve_feed(_PROD_FEED_URL, "BTC-USD", root=tmp_path, opener=_login_wall(), now=1000)
        assert failed.blob is None
        assert "fetch failed (auth)" in (failed.head.last_error or "")
        assert failed.head.next_refresh_at == 1060

        _use_credential(monkeypatch, brought)
        opener = _feed_opener()
        resolved = resolve_feed(_PROD_FEED_URL, "BTC-USD", root=tmp_path, opener=opener, now=1001)

        assert opener.open.call_count == 1
        assert resolved.blob is not None and resolved.blob.revision == "r1"
        assert resolved.head.last_error is None
        assert resolved.head.failed_credential is None
        assert resolved.head.next_refresh_at == 1001 + 300

    def test_signing_out_after_a_rejected_token_fetches_again(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        """A logout is a different credential too, so the error moves on to the true cause."""
        _use_credential(monkeypatch, "token:synthetic-rejected-credential")
        rejected = resolve_feed(_PROD_FEED_URL, "BTC-USD", root=tmp_path, opener=_login_wall(), now=1000)
        assert "Credential rejected" in (rejected.head.last_error or "")

        _use_credential(monkeypatch, None)
        opener = _login_wall()
        signed_out = resolve_feed(_PROD_FEED_URL, "BTC-USD", root=tmp_path, opener=opener, now=1001)

        assert opener.open.call_count == 1
        assert "Not logged in" in (signed_out.head.last_error or "")
        assert signed_out.head.next_refresh_at == 1061

    @pytest.mark.parametrize(
        "credential",
        [None, "token:synthetic-rejected-credential", "login:expired"],
        ids=["signed-out", "rejected-token", "expired-login"],
    )
    def test_the_same_credential_waits_out_the_window(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path, credential: str | None
    ) -> None:
        _use_credential(monkeypatch, credential)
        failed = resolve_feed(_PROD_FEED_URL, "BTC-USD", root=tmp_path, opener=_login_wall(), now=1000)

        opener = _feed_opener()
        waiting = resolve_feed(_PROD_FEED_URL, "BTC-USD", root=tmp_path, opener=opener, now=1059)
        after = resolve_feed(_PROD_FEED_URL, "BTC-USD", root=tmp_path, opener=_login_wall(), now=1061)

        assert opener.open.call_count == 0
        assert waiting == failed
        assert after.head.last_error == failed.head.last_error
        assert after.head.next_refresh_at == 1121

    @pytest.mark.parametrize(("code", "reason"), [(503, "provider"), (403, "forbidden"), (404, "not-found")])
    def test_a_failure_that_is_not_auth_waits_out_the_window_whatever_the_credential(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path, code: int, reason: str
    ) -> None:
        """A new token cannot cure an outage or an unknown source, so it buys no early retry."""
        from email.message import Message
        from unittest.mock import Mock
        from urllib.error import HTTPError

        _use_credential(monkeypatch, None)
        down = Mock()
        down.open.side_effect = HTTPError(_PROD_FEED_URL, code, "", Message(), None)
        failed = resolve_feed(_PROD_FEED_URL, "BTC-USD", root=tmp_path, opener=down, now=1000)
        assert f"fetch failed ({reason})" in (failed.head.last_error or "")
        assert failed.head.failed_credential is None

        _use_credential(monkeypatch, "token:synthetic-new-credential")
        opener = _feed_opener()
        waiting = resolve_feed(_PROD_FEED_URL, "BTC-USD", root=tmp_path, opener=opener, now=1059)
        retried = resolve_feed(_PROD_FEED_URL, "BTC-USD", root=tmp_path, opener=opener, now=1061)

        assert waiting == failed
        assert opener.open.call_count == 1
        assert retried.blob is not None and retried.head.last_error is None

    def test_the_head_keeps_a_fingerprint_never_the_token(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        secret = "synthetic-rejected-credential"
        _use_credential(monkeypatch, f"token:{secret}")
        failed = resolve_feed(_PROD_FEED_URL, "BTC-USD", root=tmp_path, opener=_login_wall(), now=1000)

        head = feed_dir(_PROD_FEED_URL, tmp_path) / "head.json"
        assert secret.encode() not in head.read_bytes()
        assert json.loads(head.read_text())["failed_credential"] == failed.head.failed_credential
        assert (failed.head.failed_credential or "").startswith("sha256:")
        assert secret not in (failed.head.failed_credential or "")

    def test_a_manual_refresh_keeps_the_failed_credential(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        _use_credential(monkeypatch, None)
        failed = resolve_feed(_PROD_FEED_URL, "BTC-USD", root=tmp_path, opener=_login_wall(), now=1000)

        zeroed = zero_next_refresh(_PROD_FEED_URL, tmp_path)

        assert zeroed.next_refresh_at == 0.0
        assert zeroed.last_error == failed.head.last_error
        assert zeroed.failed_credential == failed.head.failed_credential == "none"


def test_bea_token_set_after_a_signed_out_failure_loads_at_once(tmp_path: Path) -> None:
    """The w1/309 repro end to end: real frontend, credential loader and engine; only HTTPS is fake."""
    transport = tmp_path / "transport"
    transport.mkdir()
    hits = tmp_path / "hits.log"
    (transport / "sitecustomize.py").write_text(
        textwrap.dedent("""\
        import email.message
        import io
        import os
        import urllib.error
        import urllib.request
        import urllib.response
        class Transport:
            def open(self, request, **kwargs):
                bearer = request.get_header('Authorization')
                with open(os.environ['W1_309_HITS'], 'a') as log:
                    log.write('bearer\\n' if bearer else 'anonymous\\n')
                if bearer != 'Bearer synthetic-process-credential':
                    headers = email.message.Message()
                    headers['Location'] = 'http://beancount.io/auth/login?next=%2Fprices%2FBTC-USD'
                    raise urllib.error.HTTPError(request.full_url, 302, 'Found', headers, None)
                body = b'; alias: BTC-USD\\n; commodity: BTC\\n; quote: USD\\n2026-09-11 price BTC 92000 USD\\n'
                return urllib.response.addinfourl(io.BytesIO(body), {'ETag': '"signed-in-r1"'}, request.full_url, 200)
        urllib.request.build_opener = lambda *args, **kwargs: Transport()
    """)
    )
    (tmp_path / "config").mkdir()
    ledger = tmp_path / "main.bean"
    ledger.write_text(
        'option "operating_currency" "USD"\n'
        'include "https://beancount.io/prices/BTC-USD"\n'
        "2024-01-01 open Assets:Bank USD\n"
        "2024-01-01 open Assets:Crypto BTC\n"
        "2024-01-01 open Equity:Opening\n"
        '2024-01-02 * "Fund"\n  Assets:Bank  4000 USD\n  Equity:Opening\n'
        '2024-01-02 * "Buy"\n  Assets:Crypto  0.1 BTC {40000 USD}\n  Assets:Bank  -4000 USD\n'
    )
    env = _cli_env(tmp_path, "https://beancount.io")
    env["MANAGED_PRICE_ORIGINS"] = "https://beancount.io"
    env["PYTHONPATH"] = os.pathsep.join((str(SOURCE_ROOT), str(transport)))
    env["W1_309_HITS"] = str(hits)

    def bea(*args: str, token: str | None = None) -> subprocess.CompletedProcess[str]:
        run_env = dict(env, BEA_TOKEN=token) if token else env
        return subprocess.run(
            [sys.executable, "-m", "cli.main", "--file", str(ledger), *args],
            env=run_env,
            capture_output=True,
            text=True,
            timeout=60,
            stdin=subprocess.DEVNULL,
        )

    signed_out = bea("check")
    assert signed_out.returncode == 1
    assert "fetch failed (auth): Not logged in." in signed_out.stderr
    # Signed out again inside the window: the failure is replayed, nothing is fetched.
    assert bea("check").returncode == 1
    assert hits.read_text().splitlines() == ["anonymous"]

    signed_in = bea("check", token="synthetic-process-credential")
    status = bea("--json", "price", "status", token="synthetic-process-credential")

    assert signed_in.returncode == 0, signed_in.stderr
    assert "Not logged in" not in signed_in.stderr
    assert hits.read_text().splitlines() == ["anonymous", "bearer"]
    assert status.returncode == 0, status.stderr
    source = json.loads(status.stdout)["data"]["sources"][0]
    assert source["revision"] == "signed-in-r1"
    assert source["error"] is None


@pytest.mark.parametrize(
    ("failure", "reason"), [(TimeoutError("body stalled"), "timeout"), (OSError("connection reset"), "network")]
)
def test_body_read_failure_preserves_cached_feed(tmp_path: Path, failure: OSError, reason: str) -> None:
    from io import BytesIO
    from unittest.mock import Mock
    from urllib.response import addinfourl

    url = "https://beancount.io/prices/BTC-USD"
    opener = Mock()
    opener.open.return_value = addinfourl(BytesIO(b"2026-09-11 price BTC 92000 USD\n"), {"ETag": '"r1"'}, url, 200)
    first = resolve_feed(url, "BTC-USD", root=tmp_path, opener=opener, now=1000)
    assert first.blob is not None
    response = Mock()
    response.__enter__ = Mock(return_value=response)
    response.__exit__ = Mock(return_value=False)
    response.read.side_effect = failure
    opener.open.return_value = response
    failed = resolve_feed(url, "BTC-USD", root=tmp_path, opener=opener, now=1301)
    assert failed.blob is not None and failed.blob.text == first.blob.text
    assert failed.head.revision == "r1"
    assert f"fetch failed ({reason})" in (failed.head.last_error or "")


# --------------------------------------------------------------------------- #
# Feed cache robustness (w1/076 onward)
# --------------------------------------------------------------------------- #


def _lapsed_resolve_rounds(url: str, root: str, rounds: int) -> list[str]:
    """Child-process body: resolve `rounds` times with the window lapsed."""
    failures: list[str] = []
    for _ in range(rounds):
        head = feed_dir(url, Path(root)) / "head.json"
        try:
            data = json.loads(head.read_text())
            data["next_refresh_at"] = 0
            head.write_text(json.dumps(data))
        except (OSError, ValueError):
            pass
        try:
            resolved = resolve_feed(url, "BTC-USD", root=Path(root))
        except OSError as error:
            failures.append(repr(error))
            continue
        if resolved.blob is None:
            failures.append(f"no blob: {resolved.head.last_error}")
    return failures


class TestConcurrentCacheWrites:
    """w1/076: racing loads share nothing but the cache's atomic renames."""

    def test_a_write_never_consumes_another_writers_temp_file(self, tmp_path: Path) -> None:
        from bea_engine.managed_price_cache import write_text_atomic

        target = tmp_path / "head.json"
        other_writer = tmp_path / ".head.json.tmp"
        other_writer.write_text("another process's half-finished write")

        write_text_atomic(target, '{"revision": "r1"}')

        assert target.read_text() == '{"revision": "r1"}'
        assert other_writer.read_text() == "another process's half-finished write"
        assert sorted(path.name for path in tmp_path.iterdir()) == [".head.json.tmp", "head.json"]

    def test_parallel_lapsed_refreshes_all_succeed(self, feed_server: str, tmp_path: Path) -> None:
        import multiprocessing
        from concurrent.futures import ProcessPoolExecutor

        url = f"{feed_server}/prices/BTC-USD"
        root = tmp_path / "cache"
        assert resolve_feed(url, "BTC-USD", root=root).blob is not None

        with ProcessPoolExecutor(8, mp_context=multiprocessing.get_context("spawn")) as pool:
            outcomes = list(pool.map(_lapsed_resolve_rounds, [url] * 8, [str(root)] * 8, [15] * 8))

        assert [failure for failures in outcomes for failure in failures] == []
        assert not list(feed_dir(url, root).glob("*.tmp"))


class TestFeedIntegrity:
    """w1/077: a short body never becomes a revision, and a bad blob heals."""

    @staticmethod
    def _route(body: str, etag: str, short_by: int = 0) -> dict[str, Any]:
        return {
            "body": body.encode("utf-8"),
            "headers": {"ETag": etag},
            "etag": etag,
            "etag_match": True,
            "short_by": short_by,
        }

    def test_body_shorter_than_content_length_is_a_network_failure(self, feed_server: str) -> None:
        _FeedHandler.routes["/prices/BTC-USD"]["short_by"] = 100

        result = fetch_managed_price_feed(f"{feed_server}/prices/BTC-USD")

        assert isinstance(result, FetchFailed)
        assert result.reason == "network"
        assert "ended early" in result.message

    def test_truncated_refresh_keeps_last_good_and_is_not_pinned(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        root = tmp_path / "cache"
        good = _resolve(feed_server, root, now=now)
        assert good.blob is not None
        full = _feed_text(_stamp(now), _stamp(now + 1), revision="t3")
        _FeedHandler.routes["/prices/BTC-USD"] = self._route(full[: full.index("2026-09-11")], '"t3"', short_by=100)

        truncated = _resolve(feed_server, root, now=now + 301)

        assert truncated.blob is not None and truncated.blob.text == FEED
        assert truncated.head.revision == "r1"
        assert "ended early" in (truncated.head.last_error or "")
        _FeedHandler.routes["/prices/BTC-USD"] = self._route(full, '"t3"')

        healed = _resolve(feed_server, root, now=now + 400)

        assert healed.blob is not None and healed.blob.text == full
        assert healed.head.revision == "t3"

    def test_corrupted_blob_is_refetched_without_an_etag(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        root = tmp_path / "cache"
        assert _resolve(feed_server, root, now=now).blob is not None
        blob = feed_dir(f"{feed_server}/prices/BTC-USD", root) / "r1.beancount"
        blob.write_text(FEED[: FEED.index("113500") + 3])
        _FeedHandler.seen_headers.clear()

        healed = _resolve(feed_server, root, now=now + 301)

        assert "if-none-match" not in _FeedHandler.seen_headers["/prices/BTC-USD"]
        assert healed.blob is not None and healed.blob.text == FEED
        assert blob.read_text() == FEED


def _tree(root: Path) -> dict[str, bytes]:
    return {str(path.relative_to(root)): path.read_bytes() for path in sorted(root.rglob("*")) if path.is_file()}


@pytest.fixture
def read_only() -> Any:
    """chmod directories read-only for one test, restoring them afterwards."""
    if hasattr(os, "geteuid") and os.geteuid() == 0:
        pytest.skip("root ignores directory permissions")
    locked: list[Path] = []

    def lock(directory: Path) -> None:
        directory.chmod(0o555)
        locked.append(directory)

    yield lock
    for directory in locked:
        directory.chmod(0o755)


class TestOfflineAndReadOnlyCache:
    """w1/079: --offline writes nothing, and an unwritable cache degrades."""

    def _seed(self, feed_server: str, tmp_path: Path, extra: str = "") -> tuple[Path, Path]:
        ledger = tmp_path / "main.bean"
        ledger.write_text(_managed_ledger(feed_server) + extra)
        assert _load(feed_server, tmp_path, ledger.read_text()).errors == []
        directory = feed_dir(f"{feed_server}/prices/BTC-USD", tmp_path / "cache")
        for effective in directory.glob("*.effective.*"):
            effective.unlink()
        return ledger, directory

    def test_offline_load_leaves_the_cache_byte_identical(self, feed_server: str, tmp_path: Path) -> None:
        ledger, _ = self._seed(feed_server, tmp_path)
        before = _tree(tmp_path / "cache")

        plain = _load(feed_server, tmp_path, ledger.read_text(), offline=True)
        shadowing = _load(feed_server, tmp_path, ledger.read_text() + "2026-09-10 price BTC 1 USD\n", offline=True)

        assert _tree(tmp_path / "cache") == before
        assert plain.errors == [] and shadowing.errors == []
        assert _price_numbers(plain) == ["112000.00", "113500.50"]
        assert _price_numbers(shadowing) == ["1", "113500.50"]
        assert all(
            "effective" in str(entry.meta["filename"]) and str(tmp_path / "cache") in str(entry.meta["filename"])
            for entry in plain.entries
            if type(entry).__name__ == "Price"
        )
        assert not list(tmp_path.glob(".bea-*.tmp"))

    def test_offline_load_from_a_read_only_cache(self, feed_server: str, tmp_path: Path, read_only: Any) -> None:
        ledger, directory = self._seed(feed_server, tmp_path)
        read_only(directory)

        loaded = _load(feed_server, tmp_path, ledger.read_text(), offline=True)

        assert loaded.errors == []
        assert _price_numbers(loaded) == ["112000.00", "113500.50"]
        assert loaded.sources[0].error is None

    def test_lapsed_window_with_a_read_only_cache_degrades_with_a_warning(
        self, feed_server: str, tmp_path: Path, read_only: Any, capsys: pytest.CaptureFixture[str]
    ) -> None:
        ledger, directory = self._seed(feed_server, tmp_path)
        read_only(directory)

        loaded = _load(feed_server, tmp_path, ledger.read_text(), now=time.time() + 301)

        assert loaded.errors == []
        assert _price_numbers(loaded) == ["112000.00", "113500.50"]
        assert (loaded.sources[0].error or "").startswith("price cache not writable (Permission denied)")
        assert "warning: price cache not writable" in capsys.readouterr().err

    def test_offline_export_reads_the_text_the_load_parsed(self, feed_server: str, tmp_path: Path) -> None:
        from bea_engine.managed_load import export_portable

        ledger, _ = self._seed(feed_server, tmp_path)
        origins = (f"http://127.0.0.1:{feed_server.rsplit(':', 1)[1]}",)

        exported = export_portable(ledger, tmp_path / "out", offline=True, origins=origins, root=tmp_path / "cache")

        assert "113500.50" in (tmp_path / "out" / "prices" / "BTC-USD.beancount").read_text()
        assert exported.errors == []

    @pytest.mark.skipif(sys.platform == "win32", reason="POSIX permission bits")
    def test_export_copies_are_no_more_readable_than_the_ledger(self, feed_server: str, tmp_path: Path) -> None:
        # A feed file takes the root ledger's mode, not the umask (w5/316).
        from bea_engine.managed_load import export_portable

        ledger, _ = self._seed(feed_server, tmp_path)
        ledger.chmod(0o600)
        origins = (f"http://127.0.0.1:{feed_server.rsplit(':', 1)[1]}",)
        previous = os.umask(0o022)
        try:
            export_portable(ledger, tmp_path / "out", offline=True, origins=origins, root=tmp_path / "cache")
        finally:
            os.umask(previous)

        assert stat.S_IMODE((tmp_path / "out" / "prices" / "BTC-USD.beancount").stat().st_mode) == 0o600
        assert stat.S_IMODE((tmp_path / "out" / "prices").stat().st_mode) == 0o700

    def test_cli_commands_exit_zero_on_a_read_only_cache(
        self, feed_server: str, tmp_path: Path, read_only: Any
    ) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)
        assert _run_bea(tmp_path, feed_server, "--file", str(ledger), "check").returncode == 0
        directory = next((tmp_path / "cache" / "bea" / "managed-prices").iterdir())
        head = directory / "head.json"
        head.write_text(json.dumps({**json.loads(head.read_text()), "next_refresh_at": 0}))
        for effective in directory.glob("*.effective.*"):
            effective.unlink()
        read_only(directory)

        offline = _run_bea(tmp_path, feed_server, "--offline", "--file", str(ledger), "check")
        online = _run_bea(tmp_path, feed_server, "--file", str(ledger), "check")
        refresh = _run_bea(tmp_path, feed_server, "--file", str(ledger), "price", "refresh")

        assert offline.returncode == 0, offline.stderr
        assert online.returncode == 0, online.stderr
        assert "Errno" not in offline.stderr + online.stderr + refresh.stderr
        assert "price cache not writable" in online.stderr
        assert refresh.returncode == 1
        assert "Cannot refresh" in refresh.stderr


class TestEffectiveFeedCacheGrowth:
    """w1/080: write validation never adds an effective feed copy to the cache."""

    def test_staged_candidate_load_writes_no_effective_file(self, feed_server: str, tmp_path: Path) -> None:
        from bea_engine.ledger.write import candidate_file

        ledger = tmp_path / "main.bean"
        ledger.write_text(_managed_ledger(feed_server))
        assert _load(feed_server, tmp_path, ledger.read_text()).errors == []
        directory = feed_dir(f"{feed_server}/prices/BTC-USD", tmp_path / "cache")
        before = _tree(directory)
        origins = (f"http://127.0.0.1:{feed_server.rsplit(':', 1)[1]}",)

        with candidate_file(ledger, ledger.read_text() + "2026-09-10 price BTC 1 USD\n") as candidate:
            loaded = load_with_sources(candidate, origins=origins, root=tmp_path / "cache")

        assert loaded.errors == []
        assert _price_numbers(loaded) == ["1", "113500.50"]
        assert _tree(directory) == before
        assert not list(tmp_path.glob(".bea-*"))

    def test_repeated_writes_leave_one_effective_file(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server)
        assert _run_bea(tmp_path, feed_server, "--file", str(ledger), "check").returncode == 0

        for day in (1, 2, 3):
            note = _run_bea(
                tmp_path,
                feed_server,
                "--file",
                str(ledger),
                "add",
                "note",
                "--account",
                "Assets:Broker",
                "--comment",
                f"note {day}",
                "--date",
                f"2026-01-0{day}",
            )
            assert note.returncode == 0, note.stderr
            price = _run_bea(
                tmp_path,
                feed_server,
                "--file",
                str(ledger),
                "add",
                "price",
                "-c",
                "BTC",
                "--amount",
                f"5000{day} USD",
                "--date",
                f"2026-02-0{day}",
            )
            assert price.returncode == 0, price.stderr

        assert len(list((tmp_path / "cache").rglob("*.effective.*"))) == 1


class TestFeedGrammarMatchesBeancount:
    """w1/081: the validator accepts only what Beancount's lexer can parse."""

    @pytest.mark.parametrize(
        "line",
        [
            "2026-09-12\u00a0price BTC 1 USD",
            "2026-09-12 price\u2003BTC 1 USD",
            "2026-09-12\fprice BTC 1 USD",
            "2026-09-12 price BTC 1 USD\u00a0",
            "2026-09-12 price BTC \u0661 USD",
            "\u00a0",
        ],
        ids=["nbsp", "em-space", "form-feed", "trailing-nbsp", "arabic-digit", "nbsp-only-line"],
    )
    def test_whitespace_or_digits_beancount_rejects_are_invalid(self, line: str) -> None:
        validation = validate_managed_price_text(FEED + line + "\n")

        assert isinstance(validation, InvalidFeed)
        assert validation.line == 12

    @pytest.mark.parametrize(
        "meta",
        ['  observed-at :"2026-09-12T00:00:00Z"', '  observed-at:\u00a0"2026-09-12T00:00:00Z"'],
        ids=["space-before-colon", "nbsp-value"],
    )
    def test_metadata_beancount_rejects_is_invalid(self, meta: str) -> None:
        validation = validate_managed_price_text(f"2026-09-12 price BTC 1 USD\n{meta}\n")

        assert isinstance(validation, InvalidFeed)
        assert validation.line == 2

    def test_tabs_and_crlf_remain_valid(self) -> None:
        validation = validate_managed_price_text('2026-09-12\tprice\tBTC\t1\tUSD\t; c\r\n\tobserved-at:\t"x"\r\n')

        assert isinstance(validation, ValidFeed)
        assert validation.feed.prices[0].observed_at == "x"

    def test_line_numbers_count_newlines_only(self) -> None:
        validation = validate_managed_price_text("; note\u2028continued\n2026-09-12 price BTC 1 USD\n")

        assert isinstance(validation, ValidFeed)
        assert validation.feed.prices[0].line == 2

    def test_unparseable_refresh_keeps_the_last_good_revision(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        root = tmp_path / "cache"
        good = _resolve(feed_server, root, now=now)
        assert good.blob is not None
        _FeedHandler.routes["/prices/BTC-USD"] = {
            "body": (FEED + "2026-09-12\u00a0price BTC 1 USD\n").encode("utf-8"),
            "headers": {"ETag": '"n"'},
        }

        resolved = _resolve(feed_server, root, now=now + 301)

        assert resolved.blob is not None and resolved.blob.revision == "r1"
        assert (resolved.head.last_error or "").startswith("invalid feed at line 12")
        assert (feed_dir(f"{feed_server}/prices/BTC-USD", root) / "r1.beancount").read_text() == FEED


class TestRelativeXdgHomes:
    """w1/082: a relative XDG base directory is ignored, as the spec requires."""

    def test_relative_values_fall_back_to_the_home_defaults(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        from bea_engine.ledger.write import cache_dir as engine_cache_dir
        from bea_engine.managed_price_cache import cache_root
        from cli import config

        monkeypatch.setenv("HOME", str(tmp_path / "home"))
        monkeypatch.delenv("BEA_CONFIG_DIR", raising=False)
        for variable in ("XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME"):
            monkeypatch.setenv(variable, "relative")

        assert config.config_dir() == tmp_path / "home" / ".config" / "bea"
        assert config.cache_dir() == tmp_path / "home" / ".cache" / "bea"
        assert config.data_dir() == tmp_path / "home" / ".local" / "share" / "bea"
        assert engine_cache_dir() == tmp_path / "home" / ".cache" / "bea"
        assert cache_root() == tmp_path / "home" / ".cache" / "bea" / "managed-prices"

    def test_absolute_values_still_win(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        from bea_engine.managed_price_cache import cache_root
        from cli import config

        monkeypatch.delenv("BEA_CONFIG_DIR", raising=False)
        monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "config"))
        monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))

        assert config.config_dir() == tmp_path / "config" / "bea"
        assert cache_root() == tmp_path / "cache" / "bea" / "managed-prices"

    def test_check_with_a_relative_cache_home_from_another_directory(self, feed_server: str, tmp_path: Path) -> None:
        books = tmp_path / "books"
        books.mkdir()
        elsewhere = tmp_path / "elsewhere"
        elsewhere.mkdir()
        ledger = _write_managed_ledger(books, feed_server)
        env = {**_cli_env(tmp_path, feed_server), "XDG_CACHE_HOME": "relcache", "HOME": str(tmp_path / "home")}

        result = subprocess.run(
            [sys.executable, "-m", "cli.main", "--file", str(ledger), "check"],
            env=env,
            cwd=elsewhere,
            capture_output=True,
            text=True,
            timeout=60,
        )

        assert result.returncode == 0, result.stderr
        assert not (elsewhere / "relcache").exists()
        assert list((tmp_path / "home" / ".cache" / "bea" / "managed-prices").rglob("*.effective.*"))


def _mix_feed(*stamps: str, first_day: str = "2026-10-01") -> str:
    lines = ["; alias: BTC-USD"]
    for index, stamp in enumerate(stamps):
        day = date.fromisoformat(first_day) + timedelta(days=index)
        lines += [f"{day} price BTC {index + 2} USD", f'  observed-at: "{stamp}"']
    return "\n".join(lines) + "\n"


def _blob_for(text: str) -> PriceFeedBlob:
    validation = validate_managed_price_text(text)
    assert isinstance(validation, ValidFeed)
    return PriceFeedBlob(url="u", revision="r", etag=None, text=text, fetched_at=0.0, feed=validation.feed)


@pytest.fixture
def time_zone(monkeypatch: pytest.MonkeyPatch) -> Any:
    """Switch the process time zone for one test, restoring it afterwards."""
    if not hasattr(time, "tzset"):
        pytest.skip("time.tzset is POSIX-only")

    def switch(zone: str) -> None:
        monkeypatch.setenv("TZ", zone)
        time.tzset()

    yield switch
    monkeypatch.undo()
    time.tzset()


class TestObservedAtInstants:
    """w1/133: observed-at compares as instants, and naive stamps read as UTC."""

    def test_latest_is_chosen_by_instant_not_text(self) -> None:
        now = time.time()
        earlier_far_east = time.strftime("%Y-%m-%dT%H:%M:%S+14:00", time.gmtime(now - 13 * 3600 + 14 * 3600))
        recent = _stamp(now - 60)

        blob = _blob_for(_mix_feed(earlier_far_east, recent))

        assert blob.feed.latest_observed_at == recent

    @pytest.mark.parametrize("zone", ["UTC", "Etc/GMT+12", "Pacific/Kiritimati", "Asia/Kathmandu"])
    def test_price_dates_age_the_same_in_every_time_zone(self, zone: str, time_zone: Any) -> None:
        now = time.time()
        time_zone(zone)

        assert freshness(_blob_for(_mix_feed(_stamp(now), first_day=_day(now, 7))), now) == "recent"
        assert freshness(_blob_for(_mix_feed(_stamp(now), first_day=_day(now, 8))), now) == "stale"

    def test_strict_resolve_accepts_a_mixed_offset_feed(self, feed_server: str, tmp_path: Path) -> None:
        now = time.time()
        earlier_far_east = time.strftime("%Y-%m-%dT%H:%M:%S+14:00", time.gmtime(now - 13 * 3600 + 14 * 3600))
        _FeedHandler.routes["/prices/BTC-USD"] = {
            "body": _mix_feed(earlier_far_east, _stamp(now - 60), first_day=_day(now, 1)).encode()
        }

        resolved = _resolve(feed_server, tmp_path / "cache", now=now, strict=True)

        assert resolved.blob is not None
        assert resolved.blob.feed.latest_observed_at == _stamp(now - 60)


class TestLedgerPriceDetection:
    """w5/378: any price the ledger authors shadows the feed; text in a string never does."""

    @pytest.mark.parametrize("amount", ["90000", "90000 * 1", "(90000 + 0)", "180000 / 2", "90,000.00"])
    def test_every_number_expression_is_an_authored_price(self, amount: str) -> None:
        assert collect_ledger_price_pairs(f"2026-01-10 price BTC {amount} USD\n") == {("2026-01-10", "BTC", "USD")}

    def test_a_price_shaped_line_inside_a_multi_line_string_is_not_a_price(self) -> None:
        text = '2026-01-09 note Assets:Crypto "pasted:\n2026-01-10 price BTC 1 USD\nend"\n'

        assert collect_ledger_price_pairs(text) == set()

    def test_a_quote_in_a_comment_does_not_hide_the_next_price(self) -> None:
        text = '; she said "hold\n2026-01-10 price BTC 90000 USD\n'

        assert collect_ledger_price_pairs(text) == {("2026-01-10", "BTC", "USD")}

    def test_an_escaped_quote_does_not_end_the_string(self) -> None:
        text = '2026-01-09 note Assets:Crypto "a \\" b\n2026-01-10 price BTC 1 USD\n"\n2026-01-11 price BTC 2 USD\n'

        assert collect_ledger_price_pairs(text) == {("2026-01-11", "BTC", "USD")}

    def test_an_arithmetic_price_shadows_the_feed_point(self, feed_server: str, tmp_path: Path) -> None:
        loaded = _load(feed_server, tmp_path, _managed_ledger(feed_server) + "2026-09-10 price BTC 90000 * 1 USD\n")

        assert loaded.errors == []
        assert _price_numbers(loaded) == ["113500.50", "90000"]
        assert loaded.sources[0].shadowed_count == 1

    def test_a_price_inside_a_note_leaves_the_feed_point(self, feed_server: str, tmp_path: Path) -> None:
        note = '2026-09-09 note Assets:Broker "pasted:\n2026-09-10 price BTC 1 USD\n"\n'
        loaded = _load(feed_server, tmp_path, _managed_ledger(feed_server) + note)

        assert loaded.errors == []
        assert loaded.sources[0].shadowed_count == 0
        assert loaded.sources[0].effective_dates == ("2026-09-10", "2026-09-11")


class TestLedgerPriceDateSpellings:
    """w1/163: a ledger price wins however Beancount lets it spell the date."""

    def test_collect_normalises_slash_and_unpadded_dates(self) -> None:
        text = "2026/01/02 price X 5 USD\n2026-1-3 price X 6 USD\n2026/1-4 price X 7 USD\n2026/02/30 price X 8 USD\n"

        assert collect_ledger_price_pairs(text) == {
            ("2026-01-02", "X", "USD"),
            ("2026-01-03", "X", "USD"),
            ("2026-01-04", "X", "USD"),
        }

    @pytest.mark.parametrize("spelling", ["2026-09-10", "2026/09/10", "2026-9-10", "2026/9/10"])
    def test_each_spelling_shadows_the_feed_point(self, spelling: str, feed_server: str, tmp_path: Path) -> None:
        loaded = _load(feed_server, tmp_path, _managed_ledger(feed_server) + f"{spelling} price BTC 5 USD\n")

        assert loaded.errors == []
        assert _price_numbers(loaded) == ["113500.50", "5"]
        assert loaded.sources[0].shadowed_count == 1
        assert loaded.sources[0].effective_dates == ("2026-09-11",)

    def test_getprice_returns_the_slash_dated_ledger_price(self, feed_server: str, tmp_path: Path) -> None:
        ledger = _write_managed_ledger(tmp_path, feed_server, "2026/09/10 price BTC 5 USD\n")

        result = _run_bea(
            tmp_path,
            feed_server,
            "--json",
            "--file",
            str(ledger),
            "query",
            "SELECT getprice('BTC', 'USD', 2026-09-10) AS p FROM #prices LIMIT 1",
        )

        assert result.returncode == 0, result.stderr
        assert "5" in result.stdout and "112000" not in result.stdout
