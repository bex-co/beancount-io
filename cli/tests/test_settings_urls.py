"""`BEA_API_URL` / `BEA_DASHBOARD_URL`: empty means the default, malformed is a usage error (w1/059).

Before, an empty or scheme-less value reached httpx as the base URL and was
reported as "Could not reach the server (UnsupportedProtocol)" — a network
outage — with exit 1 and no mention of the variable.
"""

from __future__ import annotations

import json
import threading
from collections.abc import Iterator
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from typer.testing import CliRunner

from cli.config import settings
from cli.errors import UsageError
from cli.main import app

_MALFORMED = pytest.mark.parametrize(
    "value",
    ["api.example.invalid", "ftp://api.example.invalid", "http://[::1", "http://api.example.invalid:port", "https://"],
    ids=["scheme-less", "ftp", "bad-ipv6", "bad-port", "no-host"],
)


@pytest.mark.parametrize("variable", ["BEA_API_URL", "BEA_DASHBOARD_URL"])
def test_empty_value_means_the_default(monkeypatch: pytest.MonkeyPatch, variable: str) -> None:
    monkeypatch.setenv(variable, "")

    assert settings().api_url == "https://api.v3.beancount.io"
    assert settings().dashboard_url == "https://beancount.io"


def test_valid_values_are_kept(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BEA_API_URL", "http://127.0.0.1:8080")
    monkeypatch.setenv("BEA_DASHBOARD_URL", "https://dash.example.invalid/")

    assert settings().api_url == "http://127.0.0.1:8080"
    assert settings().dashboard_url == "https://dash.example.invalid/"


@_MALFORMED
@pytest.mark.parametrize("variable", ["BEA_API_URL", "BEA_DASHBOARD_URL"])
def test_malformed_value_names_the_variable(monkeypatch: pytest.MonkeyPatch, variable: str, value: str) -> None:
    monkeypatch.setenv(variable, value)

    with pytest.raises(UsageError, match=f"^{variable} must be an http\\(s\\) URL"):
        settings()


@_MALFORMED
@pytest.mark.parametrize("command", [["cloud", "status"], ["cloud", "ledger", "list"]], ids=["status", "ledger-list"])
@pytest.mark.parametrize("json_output", [False, True], ids=["human", "json"])
def test_commands_exit_with_a_usage_error(
    monkeypatch: pytest.MonkeyPatch, value: str, command: list[str], json_output: bool
) -> None:
    monkeypatch.setenv("BEA_TOKEN", "synthetic-token")
    monkeypatch.setenv("BEA_API_URL", value)

    result = CliRunner().invoke(app, [*(["--json"] if json_output else []), *command])

    assert result.exit_code == 2, result.output
    assert result.stdout == ""
    assert "BEA_API_URL must be an http(s) URL" in result.stderr
    assert "Could not reach the server" not in result.stderr
    if json_output:
        assert json.loads(result.stderr)["error"]["category"] == "usage"


@pytest.mark.parametrize(
    "value",
    ["http://127.0.0.1:8080/app?tab=1#top", "https://books.example/?x=1", "https://books.example/#top"],
    ids=["query-and-fragment", "query", "fragment"],
)
@pytest.mark.parametrize("variable", ["BEA_API_URL", "BEA_DASHBOARD_URL"])
def test_a_query_or_fragment_names_the_variable(monkeypatch: pytest.MonkeyPatch, variable: str, value: str) -> None:
    """Both are bases bea appends paths to; the device page landed inside the fragment (w1/488)."""
    monkeypatch.setenv(variable, value)

    with pytest.raises(UsageError, match=f"^{variable} must be an http\\(s\\) URL without a query or fragment"):
        settings()


def test_login_with_a_dashboard_query_exits_with_a_usage_error(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("cli.context._stdin_is_a_terminal", lambda: True)
    monkeypatch.setenv("BEA_API_URL", "http://127.0.0.1:9")
    monkeypatch.setenv("BEA_DASHBOARD_URL", "http://127.0.0.1:9/app?tab=1#top")

    result = CliRunner().invoke(app, ["cloud", "login"])

    assert result.exit_code == 2, result.output
    assert "BEA_DASHBOARD_URL must be an http(s) URL without a query or fragment" in result.stderr


# ── User info is a password bea never sends or prints (w1/495) ──────────────
#
# httpx turns a URL's `user:password@` into HTTP Basic auth, which replaced
# bea's bearer on every cloud and `ask` request, and the refusals quoted the
# value whole. The server below is a loopback stub that logs every request; the
# password is fake. "The stub logged nothing" is the assertion that matters.

PASSWORD = "s3cret-fake-pw"


@dataclass
class _Stub:
    url: str = ""
    requests: list[tuple[str, str | None]] = field(default_factory=list)


class _Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def _answer(self) -> None:
        self.rfile.read(int(self.headers.get("Content-Length") or 0))
        self.server.stub.requests.append((self.path, self.headers.get("Authorization")))  # type: ignore[attr-defined]
        body = b'{"ok": false, "error": {"code": "UNAUTHORIZED", "message": "stub: unauthorized"}}'
        self.send_response(401)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    do_GET = do_POST = _answer  # noqa: N815 - BaseHTTPRequestHandler's spelling

    def log_message(self, *args: object) -> None:
        pass


@pytest.fixture
def stub() -> Iterator[_Stub]:
    server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    server.stub = _Stub(url=f"http://127.0.0.1:{server.server_address[1]}")  # type: ignore[attr-defined]
    threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True).start()
    try:
        yield server.stub  # type: ignore[attr-defined]
    finally:
        server.shutdown()
        server.server_close()


_SIGNED = pytest.mark.parametrize(
    ("userinfo", "suffix"),
    [(f"alice:{PASSWORD}@", ""), ("alice@", ""), (f":{PASSWORD}@", ""), (f"alice:{PASSWORD}@", "/?x=1")],
    ids=["user-and-password", "user", "password", "password-and-query"],
)


def _signed(url: str, userinfo: str, suffix: str = "") -> str:
    return url.replace("://", f"://{userinfo}", 1) + suffix


def _assert_the_userinfo_refusal(variable: str, message: str) -> None:
    message = " ".join(message.split())
    assert message.startswith(f"{variable} must be an http(s) URL without a user name or password"), message
    assert "'bea cloud login' or BEA_TOKEN" in message
    assert "Remove the 'user:password@' part." in message
    assert PASSWORD not in message
    assert "alice" not in message


@_SIGNED
@pytest.mark.parametrize("variable", ["BEA_API_URL", "BEA_DASHBOARD_URL"])
def test_user_info_names_the_variable_and_not_the_password(
    monkeypatch: pytest.MonkeyPatch, variable: str, userinfo: str, suffix: str
) -> None:
    monkeypatch.setenv(variable, _signed("https://books.example", userinfo, suffix))

    with pytest.raises(UsageError) as refused:
        settings()

    _assert_the_userinfo_refusal(variable, str(refused.value))


@_SIGNED
@pytest.mark.parametrize("variable", ["BEA_API_URL", "BEA_DASHBOARD_URL"])
@pytest.mark.parametrize(
    ("command", "json_output"),
    [
        ("status", False),
        ("status", True),
        ("ledger-list", False),
        ("ledger-list", True),
        ("ask", False),
        ("login", False),
    ],
    # `ask` has no JSON output, and `--json` implies `--no-input`, which login refuses first.
    ids=["status", "status-json", "ledger-list", "ledger-list-json", "ask", "login"],
)
def test_commands_refuse_user_info_before_any_request(
    stub: _Stub,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    variable: str,
    userinfo: str,
    suffix: str,
    command: str,
    json_output: bool,
) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text("2024-01-01 open Assets:Bank USD\n", encoding="utf-8")
    argv = {
        "status": ["cloud", "status"],
        "ledger-list": ["cloud", "ledger", "list"],
        "ask": ["--file", str(ledger), "ask", "What is my bank balance?", "--print"],
        "login": ["cloud", "login"],
    }[command]
    if command == "login":
        monkeypatch.setattr("cli.context._stdin_is_a_terminal", lambda: True)
    else:
        monkeypatch.setenv("BEA_TOKEN", "fake-bea-token")
    monkeypatch.setenv("BEA_API_URL", stub.url)
    monkeypatch.setenv("BEA_DASHBOARD_URL", stub.url)
    monkeypatch.setenv(variable, _signed(stub.url, userinfo, suffix))

    result = CliRunner().invoke(app, [*(["--json"] if json_output else []), *argv])

    assert stub.requests == [], "a request left before the refusal"
    assert result.exit_code == 2, result.output
    assert result.stdout == ""
    assert PASSWORD not in result.stderr
    if json_output:
        error = json.loads(result.stderr)["error"]
        assert error["category"] == "usage"
        _assert_the_userinfo_refusal(variable, error["message"])
    else:
        _assert_the_userinfo_refusal(variable, result.stderr.removeprefix("Error: "))


@pytest.mark.parametrize(
    ("value", "quoted"),
    [
        (f"http://alice:{PASSWORD}@books.example:port", "http://books.example:port"),
        (f"ftp://alice:{PASSWORD}@books.example", "ftp://books.example"),
        (f"http://alice:{PASSWORD}@[::1", "http://[::1"),
        ("http://alice:s3cret/fake-pw@books.example", "http://books.example"),
        (f"alice:{PASSWORD}@books.example", "books.example"),
    ],
    ids=["bad-port", "ftp", "bad-ipv6", "slash-in-password", "scheme-less"],
)
@pytest.mark.parametrize("variable", ["BEA_API_URL", "BEA_DASHBOARD_URL"])
def test_other_refusals_quote_the_value_without_its_user_info(
    monkeypatch: pytest.MonkeyPatch, variable: str, value: str, quoted: str
) -> None:
    monkeypatch.setenv(variable, value)

    with pytest.raises(UsageError) as refused:
        settings()

    assert str(refused.value) == f"{variable} must be an http(s) URL with a host, got {quoted!r}."


def test_a_login_an_older_bea_stored_with_user_info_never_prints_the_password(
    stub: _Stub, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """bea 0.5.0 stored `apiUrl` as BEA_API_URL spelled it, user info and all."""
    bea_config_dir.mkdir(parents=True, exist_ok=True)
    (bea_config_dir / "credentials.json").write_text(
        json.dumps(
            {
                "token": "fake-stored-login",
                "expireAt": "2099-01-01T00:00:00Z",
                "apiUrl": f"http://alice:{PASSWORD}@127.0.0.1:9",
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("BEA_API_URL", stub.url)

    result = CliRunner().invoke(app, ["--json", "cloud", "status"])

    assert stub.requests == []
    assert result.exit_code == 3, result.output
    assert PASSWORD not in result.output
    assert "alice" not in result.output
    assert "set BEA_API_URL=http://127.0.0.1:9 " in json.loads(result.stderr)["error"]["message"]
