"""Tests for the browser device-authorization flow, mocked at the HTTP layer."""

import json
import time
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch

import httpx
import pytest
from pytest_httpx import HTTPXMock

from cli.api.client import make_client
from cli.auth.device_flow import run_device_flow
from cli.errors import AuthError, BeaError, UnreadableSuccess

DEVICE_CODE = "device-code-kept-in-this-process"
USER_CODE = "BCDF-GHJK"
V1 = "https://api.v3.beancount.io/api-gateway/v1"
POLL_URL = f"{V1}/cli-sessions/poll"
CONSUME_URL = f"{V1}/cli-sessions/consume"
#: How the device code travels: in the request body, never in a URL.
CARRIES_THE_CODE = {"match_json": {"deviceCode": DEVICE_CODE}}


def _mock_flow(httpx_mock: HTTPXMock, *statuses: str, expire_at: Any = "2099-01-31T00:00:00.000Z") -> None:
    httpx_mock.add_response(
        method="POST",
        url=f"{V1}/cli-sessions",
        json={
            "deviceCode": DEVICE_CODE,
            "userCode": USER_CODE,
            "expiresAt": "2026-01-01T00:10:00.000Z",
            "pollIntervalSeconds": 2,
        },
    )
    for status in statuses:
        httpx_mock.add_response(method="POST", url=POLL_URL, json={"status": status}, **CARRIES_THE_CODE)
    if statuses and statuses[-1] == "AUTHORIZED":
        httpx_mock.add_response(
            method="POST",
            url=CONSUME_URL,
            json={"token": "jwt-token", "expireAt": expire_at},
            **CARRIES_THE_CODE,
        )


@pytest.fixture(autouse=True)
def _no_waiting_or_browsing(monkeypatch: pytest.MonkeyPatch) -> Any:
    # `time.sleep` is the process-wide one, and tests below replace it again
    # through `monkeypatch`. A `patch()` here was undone first, so monkeypatch's
    # undo restored this mock, and every later test in the worker slept for no
    # time at all. One undo stack restores the real `sleep`.
    monkeypatch.setattr(time, "sleep", lambda seconds: None)
    with (
        patch("cli.auth.device_flow.webbrowser.open") as browser,
        patch("cli.auth.device_flow.save_credentials") as save,
    ):
        yield SimpleNamespace(browser=browser, save=save)


class TestRunDeviceFlow:
    def test_opens_a_verification_url_that_carries_no_secret(
        self, _no_waiting_or_browsing: Any, httpx_mock: HTTPXMock, capsys: pytest.CaptureFixture[str]
    ) -> None:
        _mock_flow(httpx_mock, "AUTHORIZED")

        run_device_flow(make_client(), "https://beancount.io/")

        opened = _no_waiting_or_browsing.browser.call_args[0][0]
        assert opened == "https://beancount.io/auth/login/device"
        # The device code is this process's private verifier: a URL that carried
        # it would put the credential in history, referrers, and analytics.
        assert DEVICE_CODE not in opened
        assert USER_CODE not in opened

    @pytest.mark.parametrize(
        ("dashboard", "page"),
        [
            ("https://books.example/app", "https://books.example/app/auth/login/device"),
            ("https://books.example/app/", "https://books.example/app/auth/login/device"),
            # The settings refuse these; the page still goes on the path (w1/488).
            ("http://127.0.0.1:8080/app?tab=1#top", "http://127.0.0.1:8080/app/auth/login/device"),
        ],
        ids=["path", "path-slash", "query-and-fragment"],
    )
    def test_the_device_page_is_joined_onto_the_dashboards_path(
        self, _no_waiting_or_browsing: Any, httpx_mock: HTTPXMock, dashboard: str, page: str
    ) -> None:
        _mock_flow(httpx_mock, "AUTHORIZED")

        run_device_flow(make_client(), dashboard)

        assert _no_waiting_or_browsing.browser.call_args[0][0] == page

    def test_prints_the_user_code_for_the_person_to_type(
        self, httpx_mock: HTTPXMock, capsys: pytest.CaptureFixture[str]
    ) -> None:
        _mock_flow(httpx_mock, "AUTHORIZED")

        run_device_flow(make_client(), "https://beancount.io")

        printed = capsys.readouterr()
        assert USER_CODE in printed.err
        assert DEVICE_CODE not in printed.err
        assert printed.out == ""

    def test_polls_and_redeems_with_the_device_code_in_bodies_never_in_a_url(self, httpx_mock: HTTPXMock) -> None:
        # Each poll and the redemption match only with the code in the body
        # (CARRIES_THE_CODE); a URL is what proxies and access logs keep.
        _mock_flow(httpx_mock, "PENDING", "AUTHORIZED")

        token, expire_at = run_device_flow(make_client(), "https://beancount.io")

        assert token == "jwt-token"
        assert expire_at == "2099-01-31T00:00:00.000Z"
        assert [(r.method, str(r.url)) for r in httpx_mock.get_requests()] == [
            ("POST", f"{V1}/cli-sessions"),
            ("POST", POLL_URL),
            ("POST", POLL_URL),
            ("POST", CONSUME_URL),
        ]

    def test_saves_the_credential_it_was_granted(self, _no_waiting_or_browsing: Any, httpx_mock: HTTPXMock) -> None:
        _mock_flow(httpx_mock, "AUTHORIZED")

        run_device_flow(make_client(), "https://beancount.io")

        _no_waiting_or_browsing.save.assert_called_once_with(
            "jwt-token", "2099-01-31T00:00:00.000Z", api_url="https://api.v3.beancount.io"
        )

    def test_reports_the_device_it_is_asking_from(self, httpx_mock: HTTPXMock) -> None:
        _mock_flow(httpx_mock, "AUTHORIZED")

        run_device_flow(make_client(), "https://beancount.io")

        create = next(r for r in httpx_mock.get_requests() if str(r.url).endswith("/cli-sessions"))
        reported = json.loads(create.content)["client"]
        assert reported["name"] == "bea"
        assert reported["deviceLabel"]

    def test_raises_when_the_person_denies(self, httpx_mock: HTTPXMock) -> None:
        _mock_flow(httpx_mock, "DENIED")

        with pytest.raises(AuthError, match="denied"):
            run_device_flow(make_client(), "https://beancount.io")

    @pytest.mark.parametrize("status", ["EXPIRED", "CONSUMED"])
    def test_raises_when_the_session_is_no_longer_usable(self, httpx_mock: HTTPXMock, status: str) -> None:
        _mock_flow(httpx_mock, status)

        with pytest.raises(AuthError, match="expired or already used"):
            run_device_flow(make_client(), "https://beancount.io")


class TestUnusableGrants:
    """A grant the next command would refuse is not a login (w5/894)."""

    @pytest.mark.parametrize("expire_at", ["not-a-timestamp", "2099-01-01T00:00:00", 12345, None])
    def test_an_unreadable_expiry_is_an_unexpected_response_and_saves_nothing(
        self, _no_waiting_or_browsing: Any, httpx_mock: HTTPXMock, expire_at: Any
    ) -> None:
        _mock_flow(httpx_mock, "AUTHORIZED", expire_at=expire_at)

        with pytest.raises(UnreadableSuccess, match=r"Unexpected server response \(HTTP 200\)\."):
            run_device_flow(make_client(), "https://beancount.io")

        _no_waiting_or_browsing.save.assert_not_called()

    def test_an_already_expired_grant_is_an_auth_refusal_and_saves_nothing(
        self, _no_waiting_or_browsing: Any, httpx_mock: HTTPXMock
    ) -> None:
        _mock_flow(httpx_mock, "AUTHORIZED", expire_at="2000-01-01T00:00:00Z")

        with pytest.raises(AuthError, match="already expired"):
            run_device_flow(make_client(), "https://beancount.io")

        _no_waiting_or_browsing.save.assert_not_called()


class TestFailedPolls:
    """A poll that fails is not an answer about the login, so it is repeated (w1/678)."""

    UNAVAILABLE: dict[str, Any] = {
        "status_code": 503,
        "json": {"ok": False, "error": {"code": "UNAVAILABLE", "message": "Service unavailable"}},
    }
    LIMITED: dict[str, Any] = {
        "status_code": 429,
        "json": {"ok": False, "error": {"code": "RATE_LIMITED", "message": "Too many requests"}},
    }

    @pytest.fixture(autouse=True)
    def waits(self, monkeypatch: pytest.MonkeyPatch) -> list[float]:
        """Every wait, on a clock that only those waits move."""
        waits: list[float] = []
        monkeypatch.setattr(time, "sleep", waits.append)
        monkeypatch.setattr(time, "monotonic", lambda: sum(waits))
        return waits

    def _polls(self, httpx_mock: HTTPXMock, *polls: str | dict[str, Any] | Exception) -> None:
        """A session, then these polls in order: a status, an error reply, or a lost connection."""
        _mock_flow(httpx_mock)
        for poll in polls:
            if isinstance(poll, Exception):
                httpx_mock.add_exception(poll, method="POST", url=POLL_URL)
            else:
                reply = {"json": {"status": poll}} if isinstance(poll, str) else poll
                httpx_mock.add_response(method="POST", url=POLL_URL, **reply)

    def _grant(self, httpx_mock: HTTPXMock) -> None:
        httpx_mock.add_response(
            method="POST",
            url=CONSUME_URL,
            json={"token": "jwt-token", "expireAt": "2099-01-31T00:00:00.000Z"},
        )

    @pytest.mark.parametrize(
        "failure",
        [
            UNAVAILABLE,
            {"status_code": 502, "html": "<h1>Bad gateway</h1>"},
            {"status_code": 503, "json": {"message": "no envelope"}},
            LIMITED,
            httpx.ReadError("reset"),
            httpx.ConnectError("no route"),
            httpx.ReadTimeout("slow"),
        ],
        ids=["503", "502-html", "503-no-envelope", "429", "reset", "unreachable", "timeout"],
    )
    def test_the_login_survives_a_failed_poll(
        self, _no_waiting_or_browsing: Any, httpx_mock: HTTPXMock, waits: list[float], failure: Any
    ) -> None:
        self._polls(httpx_mock, "PENDING", failure, failure, "PENDING", "AUTHORIZED")
        self._grant(httpx_mock)

        assert run_device_flow(make_client(), "https://beancount.io")[0] == "jwt-token"

        _no_waiting_or_browsing.save.assert_called_once()
        # Longer after each failure in a row, and back to the interval after an answer.
        assert waits == [2, 2, 4, 6, 2]

    @pytest.mark.parametrize("body", [LIMITED["json"], {"message": "a gateway's own"}], ids=["envelope", "gateway"])
    @pytest.mark.parametrize(
        ("retry_after", "wait"),
        [("60", 60), ("1", 4), ("Wed, 21 Oct 2026 07:28:00 GMT", 4)],
        ids=["whole-window", "shorter-than-the-backoff", "date"],
    )
    def test_waits_at_least_the_retry_after(
        self, httpx_mock: HTTPXMock, waits: list[float], body: Any, retry_after: str, wait: int
    ) -> None:
        self._polls(
            httpx_mock, {"status_code": 429, "json": body, "headers": {"Retry-After": retry_after}}, "AUTHORIZED"
        )
        self._grant(httpx_mock)

        run_device_flow(make_client(), "https://beancount.io")

        assert waits == [2, wait]

    def test_a_retry_after_beyond_the_outage_limit_ends_the_login(
        self, httpx_mock: HTTPXMock, waits: list[float]
    ) -> None:
        self._polls(httpx_mock, {**self.LIMITED, "headers": {"Retry-After": "3600"}})

        with pytest.raises(BeaError, match=r"^Rate limited \(Too many requests\)\."):
            run_device_flow(make_client(), "https://beancount.io")

        assert waits == [2]

    @pytest.mark.httpx_mock(can_send_already_matched_responses=True)
    @pytest.mark.parametrize(
        ("failure", "expected"),
        [(UNAVAILABLE, BeaError), (httpx.ReadError("reset"), httpx.ReadError)],
        ids=["503", "reset"],
    )
    def test_an_unbroken_outage_ends_with_the_last_error(
        self, _no_waiting_or_browsing: Any, httpx_mock: HTTPXMock, waits: list[float], failure: Any, expected: type
    ) -> None:
        self._polls(httpx_mock, "PENDING", failure)

        with pytest.raises(expected) as raised:
            run_device_flow(make_client(), "https://beancount.io")

        if expected is BeaError:
            assert str(raised.value) == "Server error (Service unavailable)."
        assert 60 <= sum(waits) <= 90
        _no_waiting_or_browsing.save.assert_not_called()

    def test_an_answer_restarts_the_outage_clock(self, httpx_mock: HTTPXMock, waits: list[float]) -> None:
        outage = [self.UNAVAILABLE] * 6
        self._polls(httpx_mock, *outage, "PENDING", *outage, "AUTHORIZED")
        self._grant(httpx_mock)

        run_device_flow(make_client(), "https://beancount.io")

        assert sum(waits) > 90

    @pytest.mark.parametrize(
        ("reply", "expected"),
        [
            ({"status_code": 400, "json": {}}, "HTTP 400"),
            ({"status_code": 401, "json": {}}, "Not authorized"),
            ({"status_code": 302, "headers": {"Location": "https://portal.example/"}}, "Unexpected redirect"),
            ({"status_code": 200, "text": "<h1>hello</h1>"}, "Unexpected server response"),
            ({"status_code": 200, "json": {"status": "SOMETHING_NEW"}}, "Unexpected server response"),
        ],
        ids=["400", "401", "redirect", "html-200", "unknown-status"],
    )
    def test_any_other_error_ends_the_login_at_once(
        self, httpx_mock: HTTPXMock, waits: list[float], reply: dict[str, Any], expected: str
    ) -> None:
        self._polls(httpx_mock, reply)

        with pytest.raises(BeaError, match=expected):
            run_device_flow(make_client(), "https://beancount.io")

        assert waits == [2]

    @pytest.mark.parametrize(
        "reply",
        [
            # What a server older than the body routes answers.
            {
                "status_code": 405,
                "headers": {"Allow": "GET, HEAD"},
                "json": {"ok": False, "error": {"code": "BAD_USER_INPUT", "message": "POST is not allowed"}},
            },
            {"status_code": 404, "json": {"ok": False, "error": {"code": "NOT_FOUND", "message": "No such endpoint"}}},
        ],
        ids=["405", "404"],
    )
    def test_a_server_without_the_poll_route_ends_the_login_saying_why(
        self, _no_waiting_or_browsing: Any, httpx_mock: HTTPXMock, waits: list[float], reply: dict[str, Any]
    ) -> None:
        self._polls(httpx_mock, reply)

        with pytest.raises(AuthError, match=r"older than this bea.*Upgrade the server") as raised:
            run_device_flow(make_client(), "https://beancount.io")

        assert f"HTTP {reply['status_code']}" in str(raised.value)
        assert waits == [2]
        # Never retried through the old spelling, which would put the code in a URL.
        assert not [r for r in httpx_mock.get_requests() if DEVICE_CODE in str(r.url)]
        _no_waiting_or_browsing.save.assert_not_called()

    def test_a_denial_after_a_failed_poll_is_still_a_denial(self, httpx_mock: HTTPXMock) -> None:
        self._polls(httpx_mock, self.UNAVAILABLE, "DENIED")

        with pytest.raises(AuthError, match="denied"):
            run_device_flow(make_client(), "https://beancount.io")

    def test_ctrl_c_still_cancels_the_wait_after_a_failed_poll(
        self, httpx_mock: HTTPXMock, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        self._polls(httpx_mock, self.UNAVAILABLE)

        def sleep(seconds: float) -> None:
            if seconds > 2:
                raise KeyboardInterrupt

        monkeypatch.setattr(time, "sleep", sleep)

        with pytest.raises(KeyboardInterrupt):
            run_device_flow(make_client(), "https://beancount.io")

    @pytest.mark.parametrize("failing", ["create", "consume"])
    def test_creating_and_redeeming_are_not_repeated(self, httpx_mock: HTTPXMock, failing: str) -> None:
        if failing == "create":
            httpx_mock.add_response(method="POST", url=f"{V1}/cli-sessions", **self.UNAVAILABLE)
        else:
            self._polls(httpx_mock, "AUTHORIZED")
            httpx_mock.add_response(method="POST", url=CONSUME_URL, **self.UNAVAILABLE)

        with pytest.raises(BeaError, match="Service unavailable"):
            run_device_flow(make_client(), "https://beancount.io")

        assert len([r for r in httpx_mock.get_requests() if str(r.url).endswith(("/consume", "/cli-sessions"))]) == (
            1 if failing == "create" else 2
        )
