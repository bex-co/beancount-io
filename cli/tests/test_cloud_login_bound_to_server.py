"""A stored login goes only to the server that issued it (w1/487).

`credentials.json` held a token and no record of its server, so under another
`BEA_API_URL` every hosted command and `bea ask` sent it there: a beancount.io
session reached a self-hosted server's operator, or the reverse. `cloud logout`
was worse: the foreign server refused the token with 401, bea read that as
"already revoked", deleted the only local copy and printed `Logged out.`,
while the issuing server's session stayed valid.

The servers here are loopback stubs that log every request, and the tokens are
synthetic. The defect is in what the CLI sends, so "the stub logged nothing"
is the assertion that matters.
"""

from __future__ import annotations

import json
import threading
from collections.abc import Iterator
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest
from pytest_httpx import HTTPXMock
from typer.testing import CliRunner

from cli.auth.credentials import ForeignCredentials, load_credentials, save_credentials
from cli.main import app
from cli.servers import DEFAULT_API_URL
from tests.conftest import StubModel, model_answer

TOKEN = "synthetic-stored-login"
PROFILE = {
    "id": "u1",
    "email": "alice@example.com",
    "locale": "en",
    "username": "alice",
    "tier": "free",
    "limits": {"ledgersUsed": 0, "ledgersMax": 1, "collaboratorsPerLedgerMax": 1, "maxDirectives": 100},
    "hasEverSubscribed": False,
}


@dataclass
class Stub:
    """An API on 127.0.0.1 that logs each request and its Authorization header."""

    url: str = ""
    #: Answer as the issuing server would; otherwise 401 to everything, as a foreign one does.
    accepts: bool = False
    requests: list[tuple[str, str, str | None]] = field(default_factory=list)


class _Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def _answer(self) -> None:
        stub: Stub = self.server.stub  # type: ignore[attr-defined]
        self.rfile.read(int(self.headers.get("Content-Length") or 0))
        stub.requests.append((self.command, self.path, self.headers.get("Authorization")))
        status, body = 401, {"ok": False, "error": {"code": "UNAUTHORIZED", "message": "stub: unauthorized"}}
        if self.path == "/api-gateway/v1/feature-flags":
            # Public on every server, so a foreign one answers it too: self-hosted.
            status, body = 200, {"spendingReportSubscription": False, "emailDelivery": True, "selfHost": True}
        elif stub.accepts:
            path = self.path.split("?")[0]
            answers: dict[str, object] = {
                "/api-gateway/v1/user-profile": PROFILE,
                "/api-gateway/v1/ledgers": [],
                "/api-gateway/v1/logout": {"success": True},
                # The device flow, approved at the first poll.
                "/api-gateway/v1/cli-sessions": {
                    "deviceCode": "dc",
                    "userCode": "BCDF-GHJK",
                    "expiresAt": "2099-01-01T00:10:00.000Z",
                    "pollIntervalSeconds": 2,
                },
                "/api-gateway/v1/cli-sessions/poll": {"status": "AUTHORIZED"},
                "/api-gateway/v1/cli-sessions/consume": {
                    "token": "synthetic-new-login",
                    "expireAt": "2099-01-31T00:00:00.000Z",
                },
            }
            if path in answers:
                status, body = 200, answers[path]  # type: ignore[assignment]
        encoded = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    do_GET = do_POST = _answer  # noqa: N815 - BaseHTTPRequestHandler's spelling

    def log_message(self, *args: object) -> None:
        pass


def _serve(accepts: bool) -> Iterator[Stub]:
    stub = Stub(accepts=accepts)
    server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    server.stub = stub  # type: ignore[attr-defined]
    stub.url = f"http://127.0.0.1:{server.server_address[1]}"
    threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True).start()
    try:
        yield stub
    finally:
        server.shutdown()
        server.server_close()


@pytest.fixture
def issuer() -> Iterator[Stub]:
    """Server A: the one the stored login came from."""
    yield from _serve(accepts=True)


@pytest.fixture
def other() -> Iterator[Stub]:
    """Server B: another server, which refuses every token it is shown."""
    yield from _serve(accepts=False)


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    path = tmp_path / "main.bean"
    path.write_text("2024-01-01 open Assets:Checking USD\n", encoding="utf-8")
    return path


def _stored(bea_config_dir: Path) -> Path:
    return bea_config_dir / "credentials.json"


def _commands(ledger: Path) -> dict[str, list[str]]:
    return {
        "status": ["cloud", "status"],
        "ledger-list": ["--json", "cloud", "ledger", "list"],
        "ask": ["--file", str(ledger), "ask", "What is my checking balance?", "--print"],
        "git-setup": ["cloud", "git", "setup"],
    }


@pytest.fixture(autouse=True)
def _isolated_git(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", str(tmp_path / "gitconfig"))
    monkeypatch.setenv("GIT_CONFIG_NOSYSTEM", "1")


# ── Under another server, nothing is sent ───────────────────────────────────


@pytest.mark.parametrize("command", ["status", "ledger-list", "ask", "git-setup"])
def test_a_login_for_server_a_is_never_sent_to_server_b(
    issuer: Stub, other: Stub, ledger: Path, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch, command: str
) -> None:
    save_credentials(TOKEN, "2099-01-01T00:00:00Z", api_url=issuer.url)
    before = _stored(bea_config_dir).read_bytes()
    monkeypatch.setenv("BEA_API_URL", other.url)

    result = CliRunner().invoke(app, _commands(ledger)[command])

    # `cloud git setup` first asks whether the server is self-hosted: a public
    # read, sent without the login (w1/608). Nothing else reaches either server.
    public = [("GET", "/api-gateway/v1/feature-flags", None)] if command == "git-setup" else []
    assert other.requests == public, "the stored login travelled to another server"
    assert issuer.requests == []
    assert result.exit_code == 3, result.output
    message = " ".join(result.stderr.split())
    assert issuer.url in message
    assert other.url in message
    assert "bea cloud login" in message
    assert f"set BEA_API_URL={issuer.url}" in message
    assert TOKEN not in result.output
    assert _stored(bea_config_dir).read_bytes() == before


def test_git_gets_no_fresh_token_minted_with_another_servers_login(
    issuer: Stub, other: Stub, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Git's own token is tied to its server; minting the next one must not borrow a foreign login."""
    from cli.commands.cloud.git import helper

    save_credentials(TOKEN, "2099-01-01T00:00:00Z", api_url=issuer.url)
    monkeypatch.setenv("BEA_API_URL", other.url)
    helper.save_state(helper.GitSignIn(api_url=other.url, git_url="https://git.example.test", key_id="key_1"))

    result = CliRunner().invoke(
        app, ["cloud", "git", "credential", "get"], input="protocol=https\nhost=git.example.test\n\n"
    )

    assert (result.exit_code, result.stdout) == (0, "")
    assert "bea cloud login" in result.stderr
    assert other.requests == []
    assert issuer.requests == []


def test_the_refusal_is_one_auth_error_under_json(
    issuer: Stub, other: Stub, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    save_credentials(TOKEN, "2099-01-01T00:00:00Z", api_url=issuer.url)
    monkeypatch.setenv("BEA_API_URL", other.url)

    result = CliRunner().invoke(app, ["--json", "cloud", "ledger", "list"])

    assert result.stdout == ""
    error = json.loads(result.stderr)["error"]
    assert error["category"] == "auth"
    assert error["exit_code"] == 3
    assert "bea did not send the login there" in error["message"]


def test_logout_under_another_server_keeps_the_login_and_says_whose_it_is(
    issuer: Stub, other: Stub, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The foreign 401 read as "already revoked" and left the real session alive."""
    save_credentials(TOKEN, "2099-01-01T00:00:00Z", api_url=issuer.url)
    before = _stored(bea_config_dir).read_bytes()
    monkeypatch.setenv("BEA_API_URL", other.url)

    result = CliRunner().invoke(app, ["cloud", "logout"])

    assert other.requests == []
    assert issuer.requests == []
    assert result.exit_code == 3, result.output
    assert "Logged out." not in result.output
    message = " ".join(result.stderr.split())
    assert message.startswith("Error: Not logged out")
    assert f"the stored login is for {issuer.url}" in message
    assert f"set BEA_API_URL={issuer.url} and run 'bea cloud logout' again" in message
    assert _stored(bea_config_dir).read_bytes() == before


def test_logout_after_pointing_back_revokes_at_the_issuing_server(
    issuer: Stub, other: Stub, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    save_credentials(TOKEN, "2099-01-01T00:00:00Z", api_url=issuer.url)
    monkeypatch.setenv("BEA_API_URL", other.url)
    refused = CliRunner().invoke(app, ["cloud", "logout"])
    monkeypatch.setenv("BEA_API_URL", issuer.url)

    result = CliRunner().invoke(app, ["cloud", "logout"])

    assert refused.exit_code == 3
    assert result.exit_code == 0, result.output
    assert result.stdout == "Logged out.\n"
    assert issuer.requests == [("POST", "/api-gateway/v1/logout", f"Bearer {TOKEN}")]
    assert other.requests == []
    assert not _stored(bea_config_dir).exists()


# ── One server spelled two ways is one server ──────────────────────────────


def _respelled(url: str) -> list[str]:
    scheme, rest = url.split("://", 1)
    return [f"{scheme.upper()}://{rest}", f"{url}/", f"{scheme.upper()}://{rest}/"]


@pytest.mark.parametrize("spelling", [0, 1, 2], ids=["capitals", "trailing-slash", "both"])
def test_the_issuing_server_respelled_still_gets_the_login(
    issuer: Stub, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch, spelling: int
) -> None:
    save_credentials(TOKEN, "2099-01-01T00:00:00Z", api_url=issuer.url)
    monkeypatch.setenv("BEA_API_URL", _respelled(issuer.url)[spelling])
    runner = CliRunner()

    status = runner.invoke(app, ["--json", "cloud", "status"])
    listed = runner.invoke(app, ["--json", "cloud", "ledger", "list"])
    logout = runner.invoke(app, ["cloud", "logout"])

    assert status.exit_code == 0, status.output
    assert json.loads(status.stdout)["data"]["server"] == issuer.url
    assert listed.exit_code == 0, listed.output
    assert logout.exit_code == 0, logout.output
    assert [(method, path.split("?")[0], auth) for method, path, auth in issuer.requests] == [
        ("GET", "/api-gateway/v1/user-profile", f"Bearer {TOKEN}"),
        ("GET", "/api-gateway/v1/ledgers", f"Bearer {TOKEN}"),
        ("POST", "/api-gateway/v1/logout", f"Bearer {TOKEN}"),
    ]


def test_ask_sends_the_login_to_the_issuing_server_respelled(
    stub_model: StubModel, ledger: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    save_credentials(TOKEN, "2099-01-01T00:00:00Z", api_url=stub_model.url)
    monkeypatch.setenv("BEA_API_URL", stub_model.url.replace("http://", "HTTP://"))
    stub_model.reply = lambda n: model_answer("ok")

    result = CliRunner().invoke(app, ["--file", str(ledger), "ask", "hello", "--print"])

    assert result.exit_code == 0, result.output
    assert stub_model.count == 1


def test_an_explicit_default_port_and_capital_host_are_the_same_server(
    httpx_mock: HTTPXMock, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    save_credentials(TOKEN, "2099-01-01T00:00:00Z", api_url="https://Books.Example:443/")
    monkeypatch.setenv("BEA_API_URL", "https://books.example")
    httpx_mock.add_response(method="GET", url="https://books.example/api-gateway/v1/user-profile", json=PROFILE)

    result = CliRunner().invoke(app, ["cloud", "status"])

    assert result.exit_code == 0, result.output
    assert json.loads(_stored(bea_config_dir).read_text())["apiUrl"] == "https://books.example"
    assert "Server:    https://books.example\n" in result.stdout


# ── Status names the server; BEA_TOKEN keeps today's behavior ───────────────


def test_status_names_the_server_in_text_and_json(issuer: Stub, monkeypatch: pytest.MonkeyPatch) -> None:
    save_credentials(TOKEN, "2099-01-01T00:00:00Z", api_url=issuer.url)
    monkeypatch.setenv("BEA_API_URL", issuer.url)
    runner = CliRunner()

    text = runner.invoke(app, ["cloud", "status"])
    data = runner.invoke(app, ["--json", "cloud", "status"])

    assert text.exit_code == 0, text.output
    assert text.stdout.splitlines()[:2] == ["Source:    file", f"Server:    {issuer.url}"]
    assert json.loads(data.stdout)["data"]["server"] == issuer.url


def test_bea_token_goes_wherever_the_shell_points(
    issuer: Stub, other: Stub, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The shell supplies the token and the server together, and the stored login is not read.

    Withholding it from beancount.io's price feeds (w1/492) changes nothing here.
    """
    save_credentials(TOKEN, "2099-01-01T00:00:00Z", api_url=issuer.url)
    other.accepts = True
    monkeypatch.setenv("BEA_API_URL", other.url)
    monkeypatch.setenv("BEA_TOKEN", "synthetic-environment-token")
    runner = CliRunner()

    result = runner.invoke(app, ["--json", "cloud", "status"])
    listed = runner.invoke(app, ["--json", "cloud", "ledger", "list"])

    assert result.exit_code == 0, result.output
    assert listed.exit_code == 0, listed.output
    data = json.loads(result.stdout)["data"]
    assert data["source"] == "environment"
    assert data["server"] == other.url
    assert [(method, path.split("?")[0], auth) for method, path, auth in other.requests] == [
        ("GET", "/api-gateway/v1/user-profile", "Bearer synthetic-environment-token"),
        ("GET", "/api-gateway/v1/ledgers", "Bearer synthetic-environment-token"),
    ]
    assert issuer.requests == []


# ── Logins stored before the server was recorded ───────────────────────────


def _write_legacy(bea_config_dir: Path) -> Path:
    """What `bea cloud login` wrote up to 0.5.0: a token and an expiry, no server."""
    bea_config_dir.mkdir(parents=True, exist_ok=True)
    path = _stored(bea_config_dir)
    path.write_text(json.dumps({"token": TOKEN, "expireAt": "2099-01-01T00:00:00Z"}))
    path.chmod(0o600)
    return path


def test_a_legacy_login_works_against_the_default_server(httpx_mock: HTTPXMock, bea_config_dir: Path) -> None:
    _write_legacy(bea_config_dir)
    httpx_mock.add_response(method="GET", url=f"{DEFAULT_API_URL}/api-gateway/v1/user-profile", json=PROFILE)

    result = CliRunner().invoke(app, ["--json", "cloud", "status"])

    assert result.exit_code == 0, result.output
    assert json.loads(result.stdout)["data"]["server"] == DEFAULT_API_URL
    assert [r.headers["Authorization"] for r in httpx_mock.get_requests()] == [f"Bearer {TOKEN}"]


def test_a_legacy_login_is_refused_under_another_server(
    other: Stub, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The repro: a beancount.io login, and a shell pointed at a self-hosted stack."""
    before = _write_legacy(bea_config_dir).read_bytes()
    monkeypatch.setenv("BEA_API_URL", other.url)
    runner = CliRunner()

    status = runner.invoke(app, ["cloud", "status"])
    logout = runner.invoke(app, ["cloud", "logout"])

    assert other.requests == []
    assert status.exit_code == 3
    message = " ".join(status.stderr.split())
    assert f"The stored login is for {DEFAULT_API_URL}, but BEA_API_URL names {other.url}" in message
    assert "unset BEA_API_URL to use the stored login" in message
    assert logout.exit_code == 3
    assert "Logged out." not in logout.output
    assert _stored(bea_config_dir).read_bytes() == before


def test_a_self_hosted_login_is_refused_by_the_default_server(httpx_mock: HTTPXMock, bea_config_dir: Path) -> None:
    """The reverse direction: BEA_API_URL unset, and a login from a self-hosted stack."""
    save_credentials(TOKEN, "2099-01-01T00:00:00Z", api_url="https://books.example")

    result = CliRunner().invoke(app, ["cloud", "status"])

    assert httpx_mock.get_requests() == []
    assert result.exit_code == 3
    message = " ".join(result.stderr.split())
    assert f"this command talks to {DEFAULT_API_URL}, the default server" in message
    assert "set BEA_API_URL=https://books.example to use the stored login" in message


@pytest.mark.parametrize("value", [42, "", "ftp://books.example", "not a url"])
def test_a_stored_server_bea_could_not_have_written_is_unusable(bea_config_dir: Path, value: object) -> None:
    _write_legacy(bea_config_dir)
    path = _stored(bea_config_dir)
    path.write_text(json.dumps({**json.loads(path.read_text()), "apiUrl": value}))

    result = CliRunner().invoke(app, ["cloud", "status"])

    assert result.exit_code == 3
    assert "its apiUrl is not an http(s) server address" in result.stderr


# ── Login records the server, and says when it replaced another's ──────────


def _logged_in_by_device_flow(httpx_mock: HTTPXMock, api_url: str) -> CliRunner:
    v1 = f"{api_url}/api-gateway/v1"
    httpx_mock.add_response(
        method="POST",
        url=f"{v1}/cli-sessions",
        json={
            "deviceCode": "dc",
            "userCode": "BCDF-GHJK",
            "expiresAt": "2099-01-01T00:10:00.000Z",
            "pollIntervalSeconds": 2,
        },
    )
    httpx_mock.add_response(method="POST", url=f"{v1}/cli-sessions/poll", json={"status": "AUTHORIZED"})
    httpx_mock.add_response(
        method="POST",
        url=f"{v1}/cli-sessions/consume",
        json={"token": "synthetic-new-login", "expireAt": "2099-01-31T00:00:00.000Z"},
    )
    return CliRunner()


@pytest.fixture
def no_browser(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("cli.auth.device_flow.time.sleep", lambda seconds: None)
    monkeypatch.setattr("cli.auth.device_flow.webbrowser.open", lambda url: True)
    # Login refuses to start without someone at a terminal to approve it.
    monkeypatch.setattr("cli.context._stdin_is_a_terminal", lambda: True)


def test_login_records_the_server_that_issued_it(
    httpx_mock: HTTPXMock, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch, no_browser: None
) -> None:
    monkeypatch.setenv("BEA_API_URL", "https://Books.Example:443/")
    monkeypatch.setenv("BEA_DASHBOARD_URL", "https://books.example")
    runner = _logged_in_by_device_flow(httpx_mock, "https://books.example")

    result = runner.invoke(app, ["cloud", "login"])

    assert result.exit_code == 0, result.output
    stored = json.loads(_stored(bea_config_dir).read_text())
    assert stored["apiUrl"] == "https://books.example"
    assert "replaced the login" not in result.output
    monkeypatch.delenv("BEA_API_URL")
    with pytest.raises(ForeignCredentials):
        load_credentials()


def test_login_that_replaces_another_servers_login_says_it_was_not_revoked(
    httpx_mock: HTTPXMock, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch, no_browser: None
) -> None:
    _write_legacy(bea_config_dir)
    monkeypatch.setenv("BEA_API_URL", "https://books.example")
    monkeypatch.setenv("BEA_DASHBOARD_URL", "https://books.example")
    runner = _logged_in_by_device_flow(httpx_mock, "https://books.example")

    result = runner.invoke(app, ["cloud", "login"])

    assert result.exit_code == 0, result.output
    note = " ".join(result.stderr.split())
    assert f"This replaced the login for {DEFAULT_API_URL}, which was not revoked" in note
    assert json.loads(_stored(bea_config_dir).read_text())["token"] == "synthetic-new-login"
    # Nothing but the login ceremony reached the new server; the old token went nowhere.
    assert all(TOKEN not in str(r.headers) for r in httpx_mock.get_requests())


def test_login_again_for_the_same_server_adds_no_note(
    httpx_mock: HTTPXMock, bea_config_dir: Path, no_browser: None
) -> None:
    _write_legacy(bea_config_dir)
    runner = _logged_in_by_device_flow(httpx_mock, DEFAULT_API_URL)

    result = runner.invoke(app, ["cloud", "login"])

    assert result.exit_code == 0, result.output
    assert "replaced" not in result.output


# ── Login refuses half a deployment (w1/488) ────────────────────────────────
#
# Only the issuing server's dashboard can approve a code. With BEA_API_URL at a
# self-hosted server and BEA_DASHBOARD_URL left at beancount.io, the browser
# opened a page that could not approve it, and bea polled the stub for the
# session's ten minutes before "Session expired". Refused before any request.


@pytest.fixture
def opened(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """The pages login asked the browser to open, with no waiting between polls."""
    pages: list[str] = []
    monkeypatch.setattr("cli.auth.device_flow.time.sleep", lambda seconds: None)
    monkeypatch.setattr("cli.auth.device_flow.webbrowser.open", pages.append)
    monkeypatch.setattr("cli.context._stdin_is_a_terminal", lambda: True)
    return pages


@pytest.mark.parametrize(
    ("dashboard", "said"),
    [
        (None, "BEA_DASHBOARD_URL is unset"),
        ("https://Beancount.io:443/", "BEA_DASHBOARD_URL names the managed service"),
    ],
    ids=["dashboard-unset", "dashboard-managed"],
)
def test_login_with_only_the_api_url_self_hosted_refuses_before_any_request(
    issuer: Stub,
    bea_config_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
    opened: list[str],
    dashboard: str | None,
    said: str,
) -> None:
    """The repro (`--json` implies `--no-input`, which login refuses first)."""
    monkeypatch.setenv("BEA_API_URL", issuer.url)
    if dashboard is None:
        monkeypatch.delenv("BEA_DASHBOARD_URL", raising=False)
    else:
        monkeypatch.setenv("BEA_DASHBOARD_URL", dashboard)

    result = CliRunner().invoke(app, ["cloud", "login"])

    assert result.exit_code == 2, result.output
    assert result.stdout == ""
    message = " ".join(result.stderr.split())
    assert f"BEA_API_URL names {issuer.url}, but {said}" in message
    assert "would be approved at https://beancount.io" in message
    assert "Set BEA_DASHBOARD_URL to that server's dashboard address" in message
    assert issuer.requests == [], "a session was created that no dashboard here can approve"
    assert opened == []
    assert not _stored(bea_config_dir).exists()


def test_login_with_only_the_dashboard_url_self_hosted_refuses_before_any_request(
    issuer: Stub, httpx_mock: HTTPXMock, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch, opened: list[str]
) -> None:
    """The reverse: the code would come from the managed API, mocked here so nothing can reach it."""
    monkeypatch.delenv("BEA_API_URL", raising=False)
    monkeypatch.setenv("BEA_DASHBOARD_URL", issuer.url)

    result = CliRunner().invoke(app, ["cloud", "login"])

    assert result.exit_code == 2, result.output
    message = " ".join(result.stderr.split())
    assert f"BEA_DASHBOARD_URL names {issuer.url}, but BEA_API_URL is unset" in message
    assert f"the code would come from {DEFAULT_API_URL}" in message
    assert "Set BEA_API_URL to that dashboard's server" in message
    assert httpx_mock.get_requests() == []
    assert issuer.requests == []
    assert opened == []
    assert not _stored(bea_config_dir).exists()


def test_login_with_both_urls_on_one_self_hosted_server_opens_its_device_page(
    issuer: Stub, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch, opened: list[str]
) -> None:
    """The deploy guides' setup: both variables name the stack, so the flow completes there."""
    monkeypatch.setenv("BEA_API_URL", issuer.url)
    monkeypatch.setenv("BEA_DASHBOARD_URL", f"{issuer.url}/")

    result = CliRunner().invoke(app, ["cloud", "login"])

    assert result.exit_code == 0, result.output
    assert opened == [f"{issuer.url}/auth/login/device"]
    assert [(method, path) for method, path, _ in issuer.requests] == [
        ("POST", "/api-gateway/v1/cli-sessions"),
        ("POST", "/api-gateway/v1/cli-sessions/poll"),
        ("POST", "/api-gateway/v1/cli-sessions/consume"),
    ]
    assert json.loads(_stored(bea_config_dir).read_text())["apiUrl"] == issuer.url


def test_login_with_both_urls_left_at_the_managed_service_starts_the_flow(
    httpx_mock: HTTPXMock, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch, opened: list[str]
) -> None:
    monkeypatch.delenv("BEA_API_URL", raising=False)
    monkeypatch.delenv("BEA_DASHBOARD_URL", raising=False)
    runner = _logged_in_by_device_flow(httpx_mock, DEFAULT_API_URL)

    result = runner.invoke(app, ["cloud", "login"])

    assert result.exit_code == 0, result.output
    assert opened == ["https://beancount.io/auth/login/device"]


# ── Managed prices go to beancount.io: only its own login rides along ──────


@pytest.mark.parametrize(
    ("issued_by", "relayed"),
    [(DEFAULT_API_URL, True), ("https://API.v3.beancount.io:443/", True), ("https://books.example", False)],
    ids=["managed", "managed-respelled", "self-hosted"],
)
@pytest.mark.parametrize("bea_api_url", [None, "https://books.example"], ids=["default-shell", "self-hosted-shell"])
def test_the_price_relay_hands_the_engine_only_a_managed_service_login(
    monkeypatch: pytest.MonkeyPatch, issued_by: str, relayed: bool, bea_api_url: str | None
) -> None:
    from cli.engine.launch import _helper_env

    monkeypatch.delenv("MANAGED_PRICE_OFFLINE", raising=False)
    save_credentials(TOKEN, "2099-01-01T00:00:00Z", api_url=issued_by)
    if bea_api_url:
        monkeypatch.setenv("BEA_API_URL", bea_api_url)

    child = _helper_env(Path("/nonexistent-source-root"))

    assert child is not None
    assert child.get("BEA_MANAGED_PRICE_TOKEN") == (TOKEN if relayed else None)
    assert "BEA_MANAGED_PRICE_AUTH_ERROR" not in child


def test_the_price_relay_still_hands_over_a_legacy_login(bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from cli.engine.launch import _helper_env

    monkeypatch.delenv("MANAGED_PRICE_OFFLINE", raising=False)
    _write_legacy(bea_config_dir)
    monkeypatch.setenv("BEA_API_URL", "https://books.example")

    child = _helper_env(Path("/nonexistent-source-root"))

    assert child is not None
    assert child["BEA_MANAGED_PRICE_TOKEN"] == TOKEN


# ── BEA_TOKEN rides along only when the shell names the managed API (w1/492) ─

SELF_HOSTED = "https://books.example"
ENV_TOKEN = "synthetic-environment-token"


def _shell(monkeypatch: pytest.MonkeyPatch, bea_api_url: str | None, stored_by: str | None) -> None:
    monkeypatch.delenv("MANAGED_PRICE_OFFLINE", raising=False)
    monkeypatch.setenv("BEA_TOKEN", ENV_TOKEN)
    if bea_api_url is None:
        monkeypatch.delenv("BEA_API_URL", raising=False)
    else:
        monkeypatch.setenv("BEA_API_URL", bea_api_url)
    if stored_by is not None:
        save_credentials(TOKEN, "2099-01-01T00:00:00Z", api_url=stored_by)


@pytest.mark.parametrize(
    ("bea_api_url", "stored_by", "relayed", "managed_shell"),
    [
        pytest.param(None, None, ENV_TOKEN, True, id="default-shell"),
        pytest.param("", None, ENV_TOKEN, True, id="empty-is-the-default"),
        pytest.param("HTTPS://API.v3.beancount.io:443/", None, ENV_TOKEN, True, id="managed-respelled"),
        pytest.param(None, DEFAULT_API_URL, ENV_TOKEN, True, id="default-shell-env-over-stored"),
        pytest.param(SELF_HOSTED, None, None, False, id="self-hosted"),
        pytest.param(SELF_HOSTED, DEFAULT_API_URL, TOKEN, False, id="self-hosted-with-managed-login"),
        pytest.param(SELF_HOSTED, SELF_HOSTED, None, False, id="self-hosted-with-its-own-login"),
        pytest.param("http://[bad", None, None, False, id="malformed"),
        pytest.param(f"{DEFAULT_API_URL}/?x=1", None, None, False, id="managed-with-a-query-settings-refuses"),
        pytest.param(
            "https://alice:fake-password@api.v3.beancount.io",
            None,
            None,
            False,
            id="managed-with-user-info-settings-refuses",
        ),
    ],
)
def test_the_price_relay_hands_the_engine_bea_token_only_under_the_managed_api(
    monkeypatch: pytest.MonkeyPatch,
    bea_api_url: str | None,
    stored_by: str | None,
    relayed: str | None,
    managed_shell: bool,
) -> None:
    """A token minted for a self-hosted server must not reach beancount.io, nor hide its login there."""
    from cli.engine.launch import _helper_env

    _shell(monkeypatch, bea_api_url, stored_by)

    child = _helper_env(Path("/nonexistent-source-root"))

    assert child is not None
    assert child.get("BEA_MANAGED_PRICE_TOKEN") == relayed
    assert "BEA_MANAGED_PRICE_AUTH_ERROR" not in child
    assert child.get("BEA_MANAGED_PRICE_OTHER_SERVER") == (None if managed_shell else "1")


def test_the_price_relay_reads_bea_api_url_in_any_case_as_settings_does(monkeypatch: pytest.MonkeyPatch) -> None:
    from cli.config import settings
    from cli.engine.launch import _helper_env

    _shell(monkeypatch, None, None)
    monkeypatch.setenv("bea_api_url", SELF_HOSTED)

    child = _helper_env(Path("/nonexistent-source-root"))

    assert settings().api_url == SELF_HOSTED, "hosted commands send BEA_TOKEN there"
    assert child is not None
    assert "BEA_MANAGED_PRICE_TOKEN" not in child


def test_a_self_hosted_shell_relays_no_auth_problem_of_a_bea_token_it_keeps(monkeypatch: pytest.MonkeyPatch) -> None:
    """A malformed or expired credential that is not beancount.io's is not beancount.io's problem."""
    from cli.engine.launch import _helper_env

    _shell(monkeypatch, SELF_HOSTED, None)
    monkeypatch.setenv("BEA_TOKEN", "synthetic token with spaces")

    child = _helper_env(Path("/nonexistent-source-root"))

    assert child is not None
    assert "BEA_MANAGED_PRICE_TOKEN" not in child
    assert "BEA_MANAGED_PRICE_AUTH_ERROR" not in child


@pytest.mark.parametrize(
    ("bea_api_url", "stored_by", "bearer"),
    [
        pytest.param(None, None, ENV_TOKEN, id="default-shell"),
        pytest.param(SELF_HOSTED, None, None, id="self-hosted"),
        pytest.param(SELF_HOSTED, DEFAULT_API_URL, TOKEN, id="self-hosted-with-managed-login"),
    ],
)
def test_a_price_fetch_carries_what_the_relay_hands_over_and_names_the_way_to_a_login(
    monkeypatch: pytest.MonkeyPatch, bea_api_url: str | None, stored_by: str | None, bearer: str | None
) -> None:
    """The frontend's child environment, then the engine's request and its advice when beancount.io refuses it."""
    from email.message import Message
    from unittest.mock import Mock
    from urllib.error import HTTPError

    from bea_engine import price_credential
    from bea_engine.managed_prices import FetchFailed, fetch_managed_price_feed
    from cli.engine.launch import _helper_env

    _shell(monkeypatch, bea_api_url, stored_by)
    child = _helper_env(Path("/nonexistent-source-root"))
    assert child is not None
    for name in ("BEA_MANAGED_PRICE_TOKEN", "BEA_MANAGED_PRICE_AUTH_ERROR", "BEA_MANAGED_PRICE_OTHER_SERVER"):
        if name in child:
            monkeypatch.setenv(name, child[name])
        else:
            monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(price_credential, "_token", "")
    price_credential.take_from_environment()
    url = "https://beancount.io/prices/BTC-USD"
    opener = Mock()
    opener.open.side_effect = HTTPError(url, 401, "", Message(), None)

    result = fetch_managed_price_feed(url, opener=opener)

    request = opener.open.call_args.args[0]
    assert request.get_header("Authorization") == (f"Bearer {bearer}" if bearer else None)
    assert isinstance(result, FetchFailed)
    assert result.reason == "auth"
    assert ENV_TOKEN not in result.message
    if bea_api_url is None:
        assert result.message == "Credential rejected. Run bea cloud login, or set/replace BEA_TOKEN."
    else:
        # `bea cloud login` there logs in to the self-hosted server, and its BEA_TOKEN is right for it.
        assert "set/replace BEA_TOKEN" not in result.message
        assert "BEA_API_URL names another server" in result.message
        assert "run bea cloud login with BEA_API_URL, BEA_DASHBOARD_URL and BEA_TOKEN unset" in result.message
        assert "bea price export" in result.message
