"""A plain `http://` endpoint on another machine is used, with one warning that it is unencrypted.

A login, `BEA_TOKEN`, ledger data and `ask` questions cross such a connection
in the clear. Self-hosted servers on a LAN or a tailnet may serve no TLS, so
bea warns rather than refuses (owner decision, 2026-12-25). Loopback is exempt,
as it is for Git's sign-in.
"""

from __future__ import annotations

import json

import pytest
from pytest_httpx import HTTPXMock
from typer.testing import CliRunner, Result

import cli.settings
from cli.config import settings
from cli.main import app

REMOTE_HTTP = "http://books.example.test"
WARNING = "BEA_API_URL uses plain http:// to another machine, so the connection is unencrypted"


@pytest.fixture(autouse=True)
def fresh_process(monkeypatch: pytest.MonkeyPatch) -> None:
    """Each test is its own bea process, which has not warned yet."""
    monkeypatch.setattr(cli.settings, "_warned_unencrypted", False)


def _ledger_list(monkeypatch: pytest.MonkeyPatch, httpx_mock: HTTPXMock, api_url: str, *options: str) -> Result:
    monkeypatch.setenv("BEA_TOKEN", "synthetic-token")
    monkeypatch.setenv("BEA_API_URL", api_url)
    httpx_mock.add_response(method="GET", json=[])
    result = CliRunner().invoke(app, [*options, "cloud", "ledger", "list"])
    request = httpx_mock.get_requests()[-1]
    assert request.url.scheme == api_url.partition(":")[0]
    assert request.url.host == "books.example.test"
    assert request.headers["Authorization"] == "Bearer synthetic-token"
    return result


def test_a_remote_http_api_is_used_with_one_warning(monkeypatch: pytest.MonkeyPatch, httpx_mock: HTTPXMock) -> None:
    plain = _ledger_list(monkeypatch, httpx_mock, REMOTE_HTTP)
    encrypted = _ledger_list(monkeypatch, httpx_mock, "https://books.example.test")

    assert plain.exit_code == encrypted.exit_code == 0, plain.output + encrypted.output
    warning, _, rest = plain.stderr.partition("\n")
    assert warning.startswith(f"Warning: {WARNING}"), plain.stderr
    assert WARNING not in rest
    # Everything else is what the https server's run printed.
    assert rest == encrypted.stderr
    assert plain.stdout == encrypted.stdout.replace("https://", "http://")


def test_json_output_is_unchanged(monkeypatch: pytest.MonkeyPatch, httpx_mock: HTTPXMock) -> None:
    """Under `--json` stderr holds one error object, so the note stays silent there."""
    plain = _ledger_list(monkeypatch, httpx_mock, REMOTE_HTTP, "--json")
    encrypted = _ledger_list(monkeypatch, httpx_mock, "https://books.example.test", "--json")

    assert plain.exit_code == 0, plain.output
    # The envelope names the server, which is the one difference.
    assert plain.stdout == encrypted.stdout.replace("https://", "http://")
    assert json.loads(plain.stdout)["data"] == []
    assert plain.stderr == ""


def test_the_warning_is_printed_once_per_process(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture
) -> None:
    monkeypatch.setenv("BEA_API_URL", "HTTP://Books.Example.Test:8080/api")

    for _ in range(3):
        assert settings().api_url == "HTTP://Books.Example.Test:8080/api"

    assert capsys.readouterr().err.count(WARNING) == 1


def test_both_endpoints_share_one_line(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture) -> None:
    monkeypatch.setenv("BEA_API_URL", REMOTE_HTTP)
    monkeypatch.setenv("BEA_DASHBOARD_URL", REMOTE_HTTP)

    settings()

    err = capsys.readouterr().err
    assert err.startswith("Warning: BEA_API_URL and BEA_DASHBOARD_URL use plain http:// to another machine"), err
    assert err.count("\n") == 1, err


def test_a_remote_http_dashboard_alone_is_named(monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture) -> None:
    monkeypatch.setenv("BEA_DASHBOARD_URL", "http://dash.example.test")

    settings()

    assert capsys.readouterr().err.startswith("Warning: BEA_DASHBOARD_URL uses plain http:// to another machine")


@pytest.mark.parametrize(
    "value",
    [
        "http://127.0.0.1:8080",
        "http://localhost:8080",
        "http://LOCALHOST",
        "http://[::1]:8080/api",
        "https://books.example.test",
        "https://127.0.0.1:8443",
    ],
)
@pytest.mark.parametrize("variable", ["BEA_API_URL", "BEA_DASHBOARD_URL"])
def test_loopback_http_and_any_https_print_nothing(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture, variable: str, value: str
) -> None:
    monkeypatch.setenv(variable, value)

    settings()

    assert capsys.readouterr().err == ""
