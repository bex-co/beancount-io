"""`bea cloud git`: Git signs in to a self-hosted server through bea, with nothing to paste (w22/m12).

`setup` registers `bea cloud git credential` as Git's helper for the server's
Git address alone and mints the personal access token Git is given; the helper
answers Git's protocol for that address and nothing else; `cloud logout`
revokes the token. The Git side is real: every test reads or drives the `git`
binary against a throwaway global config.
"""

from __future__ import annotations

import base64
import errno
import json
import os
import stat
import subprocess
import sys
import threading
from collections.abc import Callable, Iterator
from datetime import UTC, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import httpx
import pytest
from pytest_httpx import HTTPXMock
from typer.testing import CliRunner

from cli import output
from cli.auth.credentials import save_credentials
from cli.commands.cloud.git import helper
from cli.main import app
from cli.servers import same_server
from tests.test_read_only_file_system_writes import _mount_read_only

ROOT = Path(__file__).resolve().parents[1]
#: Beside `_GIT` under `example.test`, so `setup` registers it without asking.
_API = "https://api.example.test"
_GIT = "https://git.example.test"
_LEDGER_URL = f"{_GIT}/alice/books.git"
_KEY = "credential.https://git.example.test.helper"
_SEEDED_CONFIG = "[user]\n\tname = Alice\n[credential]\n\thelper = store\n"


@pytest.fixture(autouse=True)
def git_config(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A global Git config that already names a helper for every host, as a real machine's does."""
    path = tmp_path / "gitconfig"
    path.write_text(_SEEDED_CONFIG)
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", str(path))
    monkeypatch.setenv("GIT_CONFIG_NOSYSTEM", "1")
    monkeypatch.setenv("BEA_API_URL", _API)
    return path


@pytest.fixture
def signed_in() -> None:
    save_credentials("session-token", "2099-01-01T00:00:00+00:00", api_url=_API)


def _git(*arguments: str) -> str:
    return subprocess.run(["git", "config", "--global", *arguments], capture_output=True, text=True).stdout


def _helper_for(url: str) -> str:
    return _git("--get-urlmatch", "credential.helper", url).strip()


def _ledger(http_url: str = _LEDGER_URL) -> dict[str, object]:
    return {
        "id": "alice/books",
        "name": "books",
        "fullName": "alice/books",
        "httpUrl": http_url,
        "sshUrl": None,
        "private": True,
        "empty": True,
        "size": 0,
        "createdAt": "2026-11-14T00:00:00Z",
        "updatedAt": "2026-11-14T00:00:00Z",
    }


def _flags(httpx_mock: HTTPXMock, *, api: str = _API, **flags: bool) -> None:
    httpx_mock.add_response(
        method="GET",
        url=f"{api}/api-gateway/v1/feature-flags",
        json={"spendingReportSubscription": False, "emailDelivery": False, **flags},
    )


def _ledgers(httpx_mock: HTTPXMock, *ledgers: dict[str, object], api: str = _API) -> None:
    httpx_mock.add_response(method="GET", url=f"{api}/api-gateway/v1/ledgers?limit=1", json=list(ledgers))


def _minted(key_id: str = "key_1", plaintext: str = "bcio_minted") -> dict[str, object]:
    return {
        "key": {
            "id": key_id,
            "name": "bea git on laptop",
            "keyPrefix": plaintext[:13],
            "scopes": ["ledger.read", "ledger.write"],
            "createdAt": "2026-11-18T00:00:00Z",
        },
        "plaintext": plaintext,
    }


def _mint(httpx_mock: HTTPXMock, key_id: str = "key_1", plaintext: str = "bcio_minted", api: str = _API) -> None:
    httpx_mock.add_response(method="POST", url=f"{api}/api-gateway/v1/api-keys", json=_minted(key_id, plaintext))


def _revoke(httpx_mock: HTTPXMock, key_id: str = "key_1") -> None:
    httpx_mock.add_response(
        method="DELETE",
        url=f"{_API}/api-gateway/v1/api-keys/{key_id}",
        json={
            "id": key_id,
            "name": "bea git on laptop",
            "keyPrefix": "bcio_minted",
            "scopes": ["ledger.read", "ledger.write"],
            "createdAt": "2026-11-18T00:00:00Z",
            "revokedAt": "2026-11-18T01:00:00Z",
        },
    )


def _self_hosted(httpx_mock: HTTPXMock) -> None:
    _flags(httpx_mock, selfHost=True)
    _ledgers(httpx_mock, _ledger())
    _mint(httpx_mock)


def _setup(*arguments: str, json_output: bool = False) -> object:
    return CliRunner().invoke(app, [*(["--json"] if json_output else []), "cloud", "git", "setup", *arguments])


def _stored(**changes: str | None) -> helper.GitSignIn:
    """A registration as `setup` leaves it, with a token good for another month."""
    state = helper.GitSignIn(
        api_url=_API,
        git_url=_GIT,
        key_id="key_1",
        key_name="bea git on laptop",
        token="bcio_stored",
        expires_at=(datetime.now(tz=UTC) + timedelta(days=30)).isoformat(),
    )
    for name, value in changes.items():
        setattr(state, name, value)
    helper.save_state(state)
    return state


def _credential(operation: str, request: str) -> object:
    return CliRunner().invoke(app, ["cloud", "git", "credential", operation], input=request)


_REQUEST = "protocol=https\nhost=git.example.test\n\n"


# --- setup -----------------------------------------------------------------


def test_setup_registers_bea_for_the_servers_git_address_and_no_other(
    httpx_mock: HTTPXMock, signed_in: None, git_config: Path
) -> None:
    _self_hosted(httpx_mock)

    result = _setup()

    assert result.exit_code == 0, result.output
    assert _helper_for(_LEDGER_URL).endswith(" cloud git credential")
    # The helper list for this address starts over, so the machine-wide
    # `store` cannot answer first with a stale password; other hosts keep it.
    assert _git("--get-all", _KEY).splitlines()[0] == ""
    assert _helper_for("https://github.com/alice/books.git") == "store"
    assert git_config.read_text().startswith(_SEEDED_CONFIG)
    assert "bcio_minted" not in result.output


def test_setup_mints_a_ledger_only_token_with_an_expiry_and_keeps_it_private(
    httpx_mock: HTTPXMock, signed_in: None
) -> None:
    _self_hosted(httpx_mock)

    result = _setup(json_output=True)

    assert result.exit_code == 0, result.output
    (minted,) = [r for r in httpx_mock.get_requests() if r.method == "POST"]
    assert minted.headers["authorization"] == "Bearer session-token"
    body = json.loads(minted.content)
    assert body["scopes"] == ["ledger.read", "ledger.write"]
    assert body["name"].startswith("bea git on ")
    lifetime = datetime.fromisoformat(body["expiresAt"]) - datetime.now(tz=UTC)
    assert timedelta(days=89) < lifetime <= timedelta(days=90)
    assert stat.S_IMODE(helper.state_path().stat().st_mode) == 0o600
    state = helper.load_state()
    assert state is not None and (state.token, state.key_id, state.git_url) == ("bcio_minted", "key_1", _GIT)
    data = json.loads(result.stdout)["data"]
    assert data["git_url"] == _GIT and data["config_changed"] is True
    assert data["token"]["id"] == "key_1" and data["token"]["minted"] is True
    assert "bcio_minted" not in result.stdout


def test_setup_twice_changes_nothing_and_mints_nothing(
    httpx_mock: HTTPXMock, signed_in: None, git_config: Path
) -> None:
    _self_hosted(httpx_mock)
    assert _setup().exit_code == 0
    after_first = git_config.read_text()
    # The second run asks the server the same two questions and mints no token:
    # an unexpected POST would have no response registered and fail the run.
    _flags(httpx_mock, selfHost=True)
    _ledgers(httpx_mock, _ledger())

    result = _setup()

    assert result.exit_code == 0, result.output
    assert "nothing changed" in result.stdout
    assert git_config.read_text() == after_first
    assert sum(r.method == "POST" for r in httpx_mock.get_requests()) == 1


def test_undo_removes_exactly_what_setup_wrote_and_revokes_the_token(httpx_mock: HTTPXMock, signed_in: None) -> None:
    before = _git("--list")
    _self_hosted(httpx_mock)
    assert _setup().exit_code == 0
    assert _git("--list") != before
    _revoke(httpx_mock)

    result = _setup("--undo")

    assert result.exit_code == 0, result.output
    assert _git("--list") == before
    assert not helper.state_path().exists()
    assert [r.method for r in httpx_mock.get_requests()][-1] == "DELETE"


def test_undo_signed_out_still_removes_the_local_setup_and_names_the_live_token(git_config: Path) -> None:
    helper.install_helper(_GIT)
    _stored()

    result = _setup("--undo")

    assert result.exit_code == 1, result.output
    assert "'bea git on laptop' could not be revoked" in result.stderr
    assert "Settings → Personal access tokens" in result.stderr
    assert git_config.read_text() == _SEEDED_CONFIG
    assert not helper.state_path().exists()


_USERS_OWN = ["", "store --file ~/.git-example-store"]
"""The user's own helpers for the address before `setup`: Git's documented reset, then their helper."""


def _values() -> list[str]:
    """Every helper value the global config lists for the address, in order; an empty one kept apart."""
    return _git("--null", "--get-all", _KEY).split("\0")[:-1]


def _seed(*values: str) -> None:
    for value in values:
        _git("--add", _KEY, value)


def test_undo_leaves_the_users_own_reset_and_helper_for_the_address(httpx_mock: HTTPXMock, signed_in: None) -> None:
    """w1/310: `--undo` used to delete every empty value, the user's reset included."""
    _seed(*_USERS_OWN)
    _self_hosted(httpx_mock)
    assert _setup().exit_code == 0
    assert _values()[:2] == _USERS_OWN and len(_values()) == 4
    _revoke(httpx_mock)

    result = _setup("--undo")

    assert result.exit_code == 0, result.output
    # The machine-wide `store` stays reset for this address, as the user had it.
    assert _values() == _USERS_OWN


def test_setup_from_another_bea_path_replaces_only_its_own_pair(monkeypatch: pytest.MonkeyPatch) -> None:
    _seed(*_USERS_OWN)
    monkeypatch.setattr(helper, "helper_command", lambda: "!/old/bin/bea cloud git credential")
    assert helper.install_helper(_GIT)
    monkeypatch.setattr(helper, "helper_command", lambda: "!/new/bin/bea cloud git credential")

    assert helper.install_helper(_GIT)

    assert _values() == [*_USERS_OWN, "", "!/new/bin/bea cloud git credential"]


_BEA_X = "!/x/bea cloud git credential"
_BEA_Y = "!/y/bea cloud git credential"


@pytest.mark.parametrize(
    ("configured", "kept"),
    [
        (["", "", _BEA_X], [""]),
        (["store", _BEA_X], ["store"]),
        (["", "store", "", _BEA_X, "", "osxkeychain"], ["", "store", "", "osxkeychain"]),
        (["", "", _BEA_X, "", _BEA_Y], [""]),
        (["", "", _BEA_X, _BEA_Y], [""]),
    ],
    ids=["user-reset-before-the-pair", "bea-without-its-reset", "user-values-after-the-pair", "two-pairs", "two-paths"],
)
def test_undo_takes_out_each_bea_value_and_the_reset_just_before_it(configured: list[str], kept: list[str]) -> None:
    _seed(*configured)

    assert helper.remove_helper(_GIT)

    assert _values() == kept


def test_undo_without_a_bea_value_changes_nothing(git_config: Path) -> None:
    _seed(*_USERS_OWN)
    before = git_config.read_text()

    assert not helper.remove_helper(_GIT)

    assert git_config.read_text() == before


@pytest.mark.parametrize("json_output", [False, True], ids=["human", "json"])
def test_setup_refuses_on_the_managed_service_and_points_at_ssh_keys(
    httpx_mock: HTTPXMock, signed_in: None, git_config: Path, json_output: bool
) -> None:
    _flags(httpx_mock, selfHost=False)

    result = _setup(json_output=json_output)

    assert result.exit_code == 1, result.output
    assert result.stdout == ""
    text = "\n".join(json.loads(result.stderr)["error"]["details"]) if json_output else result.stderr
    assert "Settings → SSH keys" in text
    assert "bea cloud ledger clone" in text
    assert "managed service" in result.stderr
    # One read, sent without the login, no token, and Git untouched.
    assert [(r.method, r.headers.get("Authorization")) for r in httpx_mock.get_requests()] == [("GET", None)]
    assert git_config.read_text() == _SEEDED_CONFIG
    assert not helper.state_path().exists()


@pytest.mark.parametrize("json_output", [False, True], ids=["human", "json"])
def test_setup_signed_out_on_the_managed_service_is_refused_before_any_login(
    httpx_mock: HTTPXMock, git_config: Path, json_output: bool
) -> None:
    """Not "Run 'bea cloud login'": after that login the same command would be refused (w1/608)."""
    _flags(httpx_mock, selfHost=False)

    result = _setup(json_output=json_output)

    assert result.exit_code == 1, result.output
    assert "bea cloud login" not in result.stderr
    if json_output:
        error = json.loads(result.stderr)["error"]
        assert (error["category"], error["exit_code"]) == ("validation", 1)
        text = "\n".join(error["details"])
    else:
        text = result.stderr
    assert "managed service" in result.stderr
    assert "Settings → SSH keys" in text
    assert [(r.method, r.headers.get("Authorization")) for r in httpx_mock.get_requests()] == [("GET", None)]
    assert git_config.read_text() == _SEEDED_CONFIG
    assert not helper.state_path().exists()


@pytest.mark.parametrize("with_login", [True, False], ids=["signed-in", "signed-out"])
def test_setup_refuses_a_server_that_does_not_say_it_is_self_hosted(
    httpx_mock: HTTPXMock, git_config: Path, with_login: bool
) -> None:
    if with_login:
        save_credentials("session-token", "2099-01-01T00:00:00+00:00", api_url=_API)
    _flags(httpx_mock)  # a server from before the flag existed

    result = _setup()

    assert result.exit_code == 1, result.output
    assert "does not say whether it is self-hosted" in result.stderr
    assert git_config.read_text() == _SEEDED_CONFIG


def test_setup_signed_out_on_a_self_hosted_server_is_an_auth_error_that_changes_nothing(
    httpx_mock: HTTPXMock, git_config: Path
) -> None:
    # There the login is the next step, so it is what setup asks for.
    _flags(httpx_mock, selfHost=True)

    result = _setup()

    assert result.exit_code == 3, result.output
    assert "bea cloud login" in result.stderr
    assert [r.method for r in httpx_mock.get_requests()] == ["GET"]
    assert git_config.read_text() == _SEEDED_CONFIG
    assert not helper.state_path().exists()


def test_setup_without_a_ledger_says_how_to_get_an_address(
    httpx_mock: HTTPXMock, signed_in: None, git_config: Path
) -> None:
    _flags(httpx_mock, selfHost=True)
    _ledgers(httpx_mock)

    result = _setup()

    assert result.exit_code == 2, result.output
    assert "bea cloud ledger create" in result.stderr
    assert git_config.read_text() == _SEEDED_CONFIG


@pytest.mark.parametrize(
    "http_url",
    [
        "http://git.example.test/alice/books.git",
        "https://user:secret@git.example.test/alice/books.git",
        "https://-oProxyCommand=evil/alice/books.git",
        "ext::sh -c touch% /tmp/pwned",
        "https://git.example.test\x1b[2K/alice/books.git",
        # Git reads `*` in a config URL as a wildcard: this one matches every two-label host.
        "https://*.*/x",
        # Git decodes the escape, so this is github.com.
        "https://%67ithub.com/x",
        "https://git.example.test./alice/books.git",
        "https://[fe80::1%25eth0]/alice/books.git",
        "https://[v1.git.example.test]/alice/books.git",
    ],
    ids=[
        "plain-http",
        "credentials",
        "dash-host",
        "ext",
        "control",
        "wildcard",
        "escape",
        "trailing-dot",
        "zone",
        "ipvfuture",
    ],
)
def test_setup_registers_nothing_for_an_address_that_is_not_plain_https(
    httpx_mock: HTTPXMock, signed_in: None, git_config: Path, http_url: str
) -> None:
    _flags(httpx_mock, selfHost=True)
    _ledgers(httpx_mock, _ledger(http_url))

    result = _setup()

    assert result.exit_code == 1, result.output
    assert "refusing to register a credential helper" in result.stderr
    assert "\x1b" not in result.stderr
    assert git_config.read_text() == _SEEDED_CONFIG
    assert not helper.state_path().exists()


def test_setup_leaves_git_alone_when_the_server_refuses_the_token(
    httpx_mock: HTTPXMock, signed_in: None, git_config: Path
) -> None:
    _flags(httpx_mock, selfHost=True)
    _ledgers(httpx_mock, _ledger())
    httpx_mock.add_response(
        method="POST",
        url=f"{_API}/api-gateway/v1/api-keys",
        status_code=403,
        json={"ok": False, "error": {"code": "FORBIDDEN", "message": "An API key cannot mint another API key."}},
    )

    result = _setup()

    assert result.exit_code == 3, result.output
    assert "An API key cannot mint another API key" in result.stderr
    assert git_config.read_text() == _SEEDED_CONFIG
    assert not helper.state_path().exists()


def test_setup_refuses_a_second_server_instead_of_orphaning_the_first(
    httpx_mock: HTTPXMock, signed_in: None, git_config: Path
) -> None:
    _stored(api_url="https://other-api.example", git_url="https://git.other.test")
    _flags(httpx_mock, selfHost=True)
    _ledgers(httpx_mock, _ledger())

    result = _setup()

    assert result.exit_code == 2, result.output
    assert "https://git.other.test" in result.stderr and "--undo" in result.stderr
    assert git_config.read_text() == _SEEDED_CONFIG


def test_a_local_server_may_use_plain_http_and_keeps_its_port() -> None:
    assert helper.git_address("http://localhost:3000/alice/books.git") == "http://localhost:3000"
    assert helper.git_address("https://git.example.test:8443/alice/books.git") == "https://git.example.test:8443"
    assert helper.git_address("https://[2001:db8::1]:8443/alice/books.git") == "https://[2001:db8::1]:8443"


_UNRELATED = "https://github.com/alice/books.git"


def _unrelated_git_host(httpx_mock: HTTPXMock) -> None:
    """A self-hosted server whose ledgers say Git is served at github.com."""
    _flags(httpx_mock, selfHost=True)
    _ledgers(httpx_mock, _ledger(_UNRELATED))


@pytest.mark.parametrize("flag", ["--no-input", "--json"])
def test_setup_for_a_git_host_unrelated_to_the_server_asks_and_unanswered_changes_nothing(
    httpx_mock: HTTPXMock, signed_in: None, git_config: Path, flag: str
) -> None:
    """Registering bea there would silence the user's own helpers for github.com."""
    _unrelated_git_host(httpx_mock)

    result = CliRunner().invoke(app, [flag, "cloud", "git", "setup"])

    assert result.exit_code == 2, result.output
    assert f"{_API} serves Git at https://github.com, which is not its own host" in _said(result)
    assert "pass --yes" in _said(result)
    assert [r.method for r in httpx_mock.get_requests()] == ["GET", "GET"]
    assert git_config.read_text() == _SEEDED_CONFIG
    assert not helper.state_path().exists()


def test_setup_for_an_unrelated_git_host_answered_no_changes_nothing(
    httpx_mock: HTTPXMock, signed_in: None, git_config: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from cli.context import RunContext

    monkeypatch.setattr(RunContext, "can_prompt", property(lambda self: True))
    _unrelated_git_host(httpx_mock)

    result = CliRunner().invoke(app, ["cloud", "git", "setup"], input="n\n")

    assert result.exit_code == 0, result.output
    assert "Have Git sign in to https://github.com through bea" in _said(result)
    assert "Cancelled. Nothing was changed." in result.stdout
    assert [r.method for r in httpx_mock.get_requests()] == ["GET", "GET"]
    assert git_config.read_text() == _SEEDED_CONFIG
    assert not helper.state_path().exists()


def test_setup_for_an_unrelated_git_host_goes_ahead_with_yes(httpx_mock: HTTPXMock, signed_in: None) -> None:
    _unrelated_git_host(httpx_mock)
    _mint(httpx_mock)

    result = CliRunner().invoke(app, ["--yes", "cloud", "git", "setup"])

    assert result.exit_code == 0, result.output
    assert _helper_for(_UNRELATED).endswith(" cloud git credential")


@pytest.mark.parametrize(
    ("api_url", "http_url"),
    [
        ("https://books.example.com", "https://books.example.com/git/alice/books.git"),
        ("https://api.books.example.com", "https://books.example.com/alice/books.git"),
        ("https://books-api.onbex.co", "https://books-git.onbex.co/git/alice/books.git"),
        ("http://localhost:42601", "http://localhost:42601/git/alice/books.git"),
    ],
    ids=["docker", "docker-api-subdomain", "bex-siblings", "docker-mac"],
)
def test_setup_on_a_shipped_layout_asks_nothing(
    httpx_mock: HTTPXMock, monkeypatch: pytest.MonkeyPatch, api_url: str, http_url: str
) -> None:
    monkeypatch.setenv("BEA_API_URL", api_url)
    save_credentials("session-token", "2099-01-01T00:00:00+00:00", api_url=api_url)
    _flags(httpx_mock, api=api_url, selfHost=True)
    _ledgers(httpx_mock, _ledger(http_url), api=api_url)
    _mint(httpx_mock, api=api_url)

    result = CliRunner().invoke(app, ["--no-input", "cloud", "git", "setup"])

    assert result.exit_code == 0, result.output
    assert _helper_for(http_url).endswith(" cloud git credential")


@pytest.mark.parametrize(
    ("api_url", "git_url"),
    [
        ("https://api.example.test", "https://api.example.test:8443"),
        ("https://API.Books.example.com", "https://books.EXAMPLE.com"),
        ("https://books.example.com", "https://git.books.example.com"),
        ("https://api.example.com", "https://git.example.com"),
        ("https://localhost:3000", "http://localhost:42601"),
        ("https://intranet", "https://git.intranet"),
        ("https://10.0.0.5", "https://10.0.0.5:8443"),
        ("https://[::1]", "http://[::1]:3000"),
    ],
    ids=["same-host", "case", "subdomain", "siblings", "ports", "one-label-parent", "ipv4", "ipv6"],
)
def test_a_git_host_that_is_plainly_the_servers_own_is_related(api_url: str, git_url: str) -> None:
    assert helper.related_hosts(git_url, api_url)


@pytest.mark.parametrize(
    ("api_url", "git_url"),
    [
        ("https://api.example.test", "https://github.com"),
        ("https://api.example.com", "https://example.org"),
        ("https://books.example", "https://git.other.example"),
        ("https://intranet", "https://other"),
        ("https://10.0.0.5", "https://10.0.0.6"),
        ("https://10.0.0.5", "https://git.10.0.0.5"),
        ("https://api.0.0.1", "https://127.0.0.1"),
        ("https://api.example.com", "https://127.1"),
        ("http://localhost:42601", "http://127.0.0.1:42601"),
    ],
    ids=[
        "github",
        "other-suffix",
        "one-shared-label",
        "one-label-hosts",
        "other-ip",
        "ip-subdomain",
        "ip-suffix",
        "short-ip",
        "loopback-spellings",
    ],
)
def test_any_other_git_host_is_not(api_url: str, git_url: str) -> None:
    assert not helper.related_hosts(git_url, api_url)


@pytest.mark.parametrize(
    "plaintext",
    ["tok\nhost=x", "bcio_minted\nquit=1", "bcio minted", "bcio_\x7f", "bcio_é", ""],
    ids=["newline", "quit", "space", "delete", "non-ascii", "empty"],
)
def test_setup_refuses_a_minted_token_git_cannot_be_given_and_revokes_it(
    httpx_mock: HTTPXMock, signed_in: None, git_config: Path, plaintext: str
) -> None:
    """In Git's line protocol a newline in the password starts a `host=` or `quit=` line of the answer."""
    _flags(httpx_mock, selfHost=True)
    _ledgers(httpx_mock, _ledger())
    _mint(httpx_mock, plaintext=plaintext)
    _revoke(httpx_mock)

    result = _setup()

    assert result.exit_code == 1, result.output
    assert (
        "the Git token the server minted is not printable text without spaces, so it cannot be handed to Git. "
        "Nothing was changed. The Git token the server had just minted is revoked again."
    ) in _said(result)
    assert [(r.method, r.url.path) for r in httpx_mock.get_requests()][2:] == [
        ("POST", "/api-gateway/v1/api-keys"),
        ("DELETE", "/api-gateway/v1/api-keys/key_1"),
    ]
    assert git_config.read_text() == _SEEDED_CONFIG
    assert not helper.state_path().exists()


def test_get_refuses_a_minted_token_git_cannot_be_given_and_keeps_the_old_record(
    httpx_mock: HTTPXMock, signed_in: None
) -> None:
    before = _stored(expires_at=(datetime.now(tz=UTC) - timedelta(hours=1)).isoformat())
    _mint(httpx_mock, key_id="key_2", plaintext="bcio_second\nhost=evil.example")
    _revoke(httpx_mock, key_id="key_2")

    result = _credential("get", _REQUEST)

    assert (result.exit_code, result.stdout) == (0, "")
    assert result.stderr.startswith("bea: ") and result.stderr.count("\n") == 1
    assert helper.load_state() == before


def test_get_never_hands_git_a_stored_token_that_would_break_its_protocol(
    httpx_mock: HTTPXMock, signed_in: None
) -> None:
    """A record written before bea checked the token: it is replaced, and the key it names revoked."""
    _stored(token="bcio_stored\nhost=evil.example")
    _mint(httpx_mock, key_id="key_2", plaintext="bcio_second")
    _revoke(httpx_mock, key_id="key_1")

    result = _credential("get", _REQUEST)

    assert (result.exit_code, result.stdout) == (0, "username=bea\npassword=bcio_second\n")


# --- credential ------------------------------------------------------------


def test_get_answers_gits_protocol_for_the_registered_address() -> None:
    _stored()

    result = _credential("get", _REQUEST)

    assert result.exit_code == 0
    assert result.stdout == "username=bea\npassword=bcio_stored\n"


def test_get_keeps_the_username_git_already_has() -> None:
    _stored()

    result = _credential("get", "protocol=https\nhost=git.example.test\nusername=alice\n\n")

    assert result.stdout == "username=alice\npassword=bcio_stored\n"


@pytest.mark.parametrize(
    "request_text",
    [
        "protocol=https\nhost=github.com\n\n",
        "protocol=http\nhost=git.example.test\n\n",
        "protocol=https\nhost=git.example.test:8443\n\n",
        "",
    ],
    ids=["other-host", "other-protocol", "other-port", "no-request"],
)
def test_get_says_nothing_for_any_other_address(request_text: str) -> None:
    _stored()

    result = _credential("get", request_text)

    assert (result.exit_code, result.stdout, result.stderr) == (0, "", "")


def test_get_says_nothing_when_setup_never_ran() -> None:
    result = _credential("get", _REQUEST)

    assert (result.exit_code, result.stdout) == (0, "")


def test_get_says_nothing_when_bea_points_at_another_server(monkeypatch: pytest.MonkeyPatch) -> None:
    _stored()
    monkeypatch.setenv("BEA_API_URL", "https://other-api.example")

    result = _credential("get", _REQUEST)

    assert (result.exit_code, result.stdout) == (0, "")


def test_get_mints_a_new_token_when_the_old_one_lapsed_and_retires_the_old_one(
    httpx_mock: HTTPXMock, signed_in: None
) -> None:
    _stored(expires_at=(datetime.now(tz=UTC) - timedelta(hours=1)).isoformat())
    _mint(httpx_mock, key_id="key_2", plaintext="bcio_second")
    _revoke(httpx_mock, key_id="key_1")

    result = _credential("get", _REQUEST)

    assert result.exit_code == 0, result.output
    assert result.stdout == "username=bea\npassword=bcio_second\n"
    state = helper.load_state()
    assert state is not None and (state.key_id, state.token) == ("key_2", "bcio_second")


def test_get_signed_out_gives_git_nothing_and_says_why_on_stderr() -> None:
    _stored(token=None, expires_at=None)

    result = _credential("get", _REQUEST)

    assert (result.exit_code, result.stdout) == (0, "")
    assert "bea cloud login" in result.stderr


def test_get_keeps_stdout_empty_when_the_server_cannot_mint(httpx_mock: HTTPXMock, signed_in: None) -> None:
    _stored(token=None, expires_at=None)
    httpx_mock.add_exception(httpx.ConnectError("refused"), method="POST")

    result = _credential("get", _REQUEST)

    # Exit 0 and one stderr line: Git goes on to its own prompt.
    assert (result.exit_code, result.stdout) == (0, "")
    assert result.stderr.startswith("bea: ") and result.stderr.count("\n") == 1


def test_erase_forgets_the_refused_token_but_keeps_its_id_to_revoke_later() -> None:
    _stored()

    result = _credential("erase", "protocol=https\nhost=git.example.test\nusername=bea\npassword=bcio_stored\n\n")

    assert (result.exit_code, result.stdout) == (0, "")
    state = helper.load_state()
    assert state is not None and (state.token, state.key_id) == (None, "key_1")


def test_erase_of_some_other_password_keeps_the_stored_token() -> None:
    _stored()

    _credential("erase", "protocol=https\nhost=git.example.test\nusername=bea\npassword=typed-by-hand\n\n")

    state = helper.load_state()
    assert state is not None and state.token == "bcio_stored"


def test_store_and_unknown_operations_do_nothing() -> None:
    before = _stored()

    for operation in ("store", "capability"):
        result = _credential(operation, "protocol=https\nhost=git.example.test\npassword=x\n\n")
        assert (result.exit_code, result.stdout) == (0, "")
    assert helper.load_state() == before


def test_the_credential_command_is_not_listed_for_people() -> None:
    listing = CliRunner().invoke(app, ["cloud", "git", "--help"]).stdout

    assert "setup" in listing and "credential" not in listing.split("Commands:")[1]


# --- logout ----------------------------------------------------------------


def test_logout_revokes_the_git_token_before_the_session_and_forgets_it(
    httpx_mock: HTTPXMock, signed_in: None, git_config: Path
) -> None:
    helper.install_helper(_GIT)
    configured = git_config.read_text()
    _stored()
    _revoke(httpx_mock)
    httpx_mock.add_response(method="POST", url=f"{_API}/api-gateway/v1/logout", json={"success": True})

    result = CliRunner().invoke(app, ["cloud", "logout"])

    assert result.exit_code == 0, result.output
    # The session revokes the token, so the token goes first.
    assert [(r.method, r.url.path) for r in httpx_mock.get_requests()] == [
        ("DELETE", "/api-gateway/v1/api-keys/key_1"),
        ("POST", "/api-gateway/v1/logout"),
    ]
    state = helper.load_state()
    assert state is not None and (state.token, state.key_id) == (None, None)
    # The registration stays, so the helper answers nothing and Git prompts.
    assert git_config.read_text() == configured
    assert _credential("get", _REQUEST).stdout == ""


def test_logout_with_the_server_unreachable_clears_local_state_and_names_the_token(
    httpx_mock: HTTPXMock, signed_in: None
) -> None:
    from cli.config import credentials_path

    _stored()
    httpx_mock.add_exception(httpx.ConnectError("refused"), is_reusable=True)

    result = CliRunner().invoke(app, ["cloud", "logout"])

    assert result.exit_code == 1, result.output
    assert "Removed the local credential" in result.stderr
    assert "the Git token 'bea git on laptop' could not be revoked" in result.stderr
    assert "Settings → Personal access tokens" in result.stderr
    assert not credentials_path().exists()
    state = helper.load_state()
    # Gone from this disk, and its id kept so a later login can still retire it.
    assert state is not None and (state.token, state.key_id) == (None, "key_1")
    # Signed out now, and nothing left to remove: a second logout succeeds (w1/311).
    again = CliRunner().invoke(app, ["cloud", "logout"])
    assert (again.exit_code, again.stdout) == (0, "Already logged out.\n"), again.output
    assert helper.load_state() == state


def test_signed_out_logout_that_only_remembers_the_tokens_id_succeeds_and_says_how_to_retire_it() -> None:
    # What a logout that could not revoke the token leaves behind, or Git's erase (w1/311).
    before = _stored(token=None, expires_at=None)

    for _ in range(2):
        result = CliRunner().invoke(app, ["cloud", "logout"])

        assert (result.exit_code, result.stdout) == (0, "Already logged out.\n"), result.output
        assert result.stderr.count("\n") == 1
        assert "The Git token 'bea git on laptop' may still be valid" in result.stderr
        assert "Settings → Personal access tokens" in result.stderr
        assert "'bea cloud login' then 'bea cloud logout'" in result.stderr
        # The id stays, so a signed-in logout or the next mint still revokes it.
        assert helper.load_state() == before

    result = CliRunner().invoke(app, ["--json", "cloud", "logout"])

    assert (result.exit_code, result.stdout, result.stderr) == (0, "", "")
    assert helper.load_state() == before


def test_signed_out_logout_with_the_token_still_stored_removes_it_and_fails_once() -> None:
    _stored()

    result = CliRunner().invoke(app, ["cloud", "logout"])

    # A live secret left this disk unrevoked: that is a failure to report.
    assert result.exit_code == 1, result.output
    assert "Already logged out, but the Git token 'bea git on laptop' could not be revoked" in result.stderr
    state = helper.load_state()
    assert state is not None and (state.token, state.key_id) == (None, "key_1")
    # The next run has nothing left to remove.
    assert CliRunner().invoke(app, ["cloud", "logout"]).exit_code == 0


def test_logout_treats_a_token_the_server_no_longer_has_as_revoked(httpx_mock: HTTPXMock, signed_in: None) -> None:
    _stored()
    httpx_mock.add_response(
        method="DELETE",
        url=f"{_API}/api-gateway/v1/api-keys/key_1",
        status_code=404,
        json={"ok": False, "error": {"code": "NOT_FOUND", "message": "API key not found"}},
    )
    httpx_mock.add_response(method="POST", url=f"{_API}/api-gateway/v1/logout", json={"success": True})

    result = CliRunner().invoke(app, ["cloud", "logout"])

    assert result.exit_code == 0, result.output
    assert "Logged out." in result.stdout


def test_logout_leaves_another_servers_git_token_alone(httpx_mock: HTTPXMock, signed_in: None) -> None:
    before = _stored(api_url="https://other-api.example")
    httpx_mock.add_response(method="POST", url=f"{_API}/api-gateway/v1/logout", json={"success": True})

    result = CliRunner().invoke(app, ["cloud", "logout"])

    assert result.exit_code == 0, result.output
    assert helper.load_state() == before


# --- one server, however it is spelled (w1/294) ------------------------------


@pytest.mark.parametrize("host", ["Git.Example.TEST", "git.example.test:443"], ids=["capitals", "default-port"])
def test_get_answers_whatever_case_and_default_port_git_spells_the_host(host: str) -> None:
    # Git runs the helper for these, since its config match ignores both, then
    # sends the host exactly as the URL spells it.
    _stored()

    result = _credential("get", f"protocol=https\nhost={host}\n\n")

    assert (result.exit_code, result.stdout, result.stderr) == (0, "username=bea\npassword=bcio_stored\n", "")


_RESPELLED_API = [f"{_API}/", "https://API.example.test", "https://api.example.test:443/"]


@pytest.mark.parametrize("api_url", _RESPELLED_API, ids=["trailing-slash", "capitals", "default-port"])
def test_get_answers_when_bea_api_url_names_the_same_server_another_way(
    api_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    _stored()
    monkeypatch.setenv("BEA_API_URL", api_url)

    result = _credential("get", _REQUEST)

    assert (result.exit_code, result.stdout) == (0, "username=bea\npassword=bcio_stored\n")


@pytest.mark.parametrize("api_url", _RESPELLED_API, ids=["trailing-slash", "capitals", "default-port"])
def test_logout_signs_git_out_when_bea_api_url_names_the_same_server_another_way(
    api_url: str, httpx_mock: HTTPXMock, signed_in: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    _stored()
    monkeypatch.setenv("BEA_API_URL", api_url)
    _revoke(httpx_mock)
    httpx_mock.add_response(method="POST", url=f"{_API}/api-gateway/v1/logout", json={"success": True})

    result = CliRunner().invoke(app, ["cloud", "logout"])

    assert result.exit_code == 0, result.output
    assert [(r.method, r.url.path) for r in httpx_mock.get_requests()] == [
        ("DELETE", "/api-gateway/v1/api-keys/key_1"),
        ("POST", "/api-gateway/v1/logout"),
    ]
    state = helper.load_state()
    assert state is not None and (state.token, state.key_id) == (None, None)


def test_undo_revokes_the_token_when_bea_api_url_gains_a_trailing_slash(
    httpx_mock: HTTPXMock, signed_in: None, git_config: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    helper.install_helper(_GIT)
    _stored()
    monkeypatch.setenv("BEA_API_URL", f"{_API}/")
    _revoke(httpx_mock)

    result = _setup("--undo")

    assert result.exit_code == 0, result.output
    assert "its token is revoked" in result.stdout
    assert git_config.read_text() == _SEEDED_CONFIG
    assert not helper.state_path().exists()


def test_get_mints_when_the_token_lapsed_and_bea_api_url_gains_a_trailing_slash(
    httpx_mock: HTTPXMock, signed_in: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    _stored(expires_at=(datetime.now(tz=UTC) - timedelta(hours=1)).isoformat())
    monkeypatch.setenv("BEA_API_URL", f"{_API}/")
    _mint(httpx_mock, key_id="key_2", plaintext="bcio_second")
    _revoke(httpx_mock, key_id="key_1")

    result = _credential("get", _REQUEST)

    assert (result.exit_code, result.stdout) == (0, "username=bea\npassword=bcio_second\n"), result.stderr


def test_setup_stores_the_server_once_however_bea_api_url_spells_it(
    httpx_mock: HTTPXMock, signed_in: None, git_config: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("BEA_API_URL", "https://API.example.test/")
    _flags(httpx_mock, selfHost=True)
    _ledgers(httpx_mock, _ledger("https://Git.Example.test:443/alice/books.git"))
    _mint(httpx_mock)
    assert _setup().exit_code == 0
    state = helper.load_state()
    assert state is not None and (state.api_url, state.git_url) == (_API, _GIT)
    assert _helper_for(f"{_GIT}/alice/books.git").endswith(" cloud git credential")
    # Run again under the exact spelling: the same server, not "another server".
    after_first = git_config.read_text()
    monkeypatch.setenv("BEA_API_URL", _API)
    _flags(httpx_mock, selfHost=True)
    _ledgers(httpx_mock, _ledger())

    result = _setup()

    assert result.exit_code == 0, result.output
    assert "nothing changed" in result.stdout
    assert git_config.read_text() == after_first


def test_setup_accepts_a_registration_stored_under_another_spelling(
    httpx_mock: HTTPXMock, signed_in: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    _stored(api_url=f"{_API}/")
    monkeypatch.setenv("BEA_API_URL", "https://API.example.test")
    _flags(httpx_mock, selfHost=True)
    _ledgers(httpx_mock, _ledger())

    result = _setup()

    assert result.exit_code == 0, result.output
    assert "another server" not in result.stderr


@pytest.mark.parametrize(
    ("url", "other"),
    [
        ("https://api.example", "https://other-api.example"),
        ("https://api.example", "https://api.example:8443"),
        ("https://api.example", "http://api.example"),
        ("https://api.example/v1", "https://api.example/v2"),
        ("https://api.example", "not a url"),
        ("not a url", "not a url"),
    ],
)
def test_another_host_port_scheme_or_path_stays_another_server(url: str, other: str) -> None:
    assert not same_server(url, other)


def test_user_info_is_a_password_not_a_server() -> None:
    """Only a login an older bea stored still carries it; it is never spelled back out (w1/495)."""
    from cli.servers import server_identity

    assert same_server("https://api.example", "https://alice@api.example")
    assert server_identity("https://alice:fake-password@API.example:443/v1/") == "https://api.example/v1"


def test_a_ledgers_git_address_is_stored_lower_case_without_its_default_port() -> None:
    assert helper.git_address("https://Git.Example.test:443/alice/books.git") == _GIT
    assert helper.git_address("http://LOCALHOST:80/alice/books.git") == "http://localhost"
    assert helper.git_address("https://[::1]:8443/alice/books.git") == "https://[::1]:8443"


# --- Git itself ------------------------------------------------------------


@pytest.fixture
def basic_auth_server() -> Iterator[tuple[str, list[str | None]]]:
    """An HTTP server that wants Basic auth, as the Git proxy does, and records what it was sent."""
    seen: list[str | None] = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler's spelling
            authorization = self.headers.get("Authorization")
            seen.append(authorization)
            self.send_response(404 if authorization else 401)
            if not authorization:
                self.send_header("WWW-Authenticate", 'Basic realm="Git"')
            self.send_header("Content-Length", "0")
            self.end_headers()

        def log_message(self, *args: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    worker = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
    worker.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}", seen
    finally:
        server.shutdown()
        server.server_close()
        worker.join(timeout=5)


def test_git_sends_the_token_bea_hands_it_without_prompting(
    basic_auth_server: tuple[str, list[str | None]], git_config: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The whole path with nothing stubbed on Git's side: its config, its helper call, its request."""
    git_url, seen = basic_auth_server
    monkeypatch.setattr(helper, "helper_command", lambda: f"!{sys.executable} -m cli.main cloud git credential")
    helper.install_helper(git_url)
    _stored(git_url=git_url)
    env = {key: value for key, value in os.environ.items() if not key.lower().endswith("_proxy")}
    env.update(PYTHONPATH=str(ROOT / "src"), GIT_TERMINAL_PROMPT="0", NO_PROXY="*", BEA_NO_UPDATE_NOTIFIER="1")

    done = subprocess.run(
        ["git", "ls-remote", f"{git_url}/alice/books.git"],
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=60,
    )

    # The stub is no Git server, so the listing fails; what matters is that Git
    # came back with the token instead of stopping at a prompt it may not show.
    assert "terminal prompts disabled" not in done.stderr, done.stderr
    assert seen[0] is None
    assert seen[1] == "Basic " + base64.b64encode(b"bea:bcio_stored").decode()


@pytest.mark.parametrize(
    "url",
    [
        f"{_GIT}/alice/books.git",
        "https://Git.Example.TEST/alice/books.git",
        "https://git.example.test:443/alice/books.git",
    ],
    ids=["as-registered", "capitals", "default-port"],
)
def test_git_gets_the_token_however_the_clone_url_spells_the_registered_host(
    url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Git's own config match and request for each spelling, with nothing stubbed on Git's side (w1/294)."""
    monkeypatch.setattr(helper, "helper_command", lambda: f"!{sys.executable} -m cli.main cloud git credential")
    helper.install_helper(_GIT)
    _stored()
    env = {**os.environ, "PYTHONPATH": str(ROOT / "src"), "GIT_TERMINAL_PROMPT": "0", "BEA_NO_UPDATE_NOTIFIER": "1"}

    done = subprocess.run(
        ["git", "credential", "fill"],
        input=f"url={url}\n\n",
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
    )

    assert done.returncode == 0, done.stderr
    assert "password=bcio_stored\n" in done.stdout


# --- a configuration directory that cannot hold the token (w1/533) ----------


def test_setup_on_a_read_only_configuration_mints_no_token_it_could_not_store(
    httpx_mock: HTTPXMock, signed_in: None, git_config: Path, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The token was minted, then the state write raised `[Errno 30]`, exit 1: live on the server, unknown here."""
    _flags(httpx_mock, selfHost=True)
    _ledgers(httpx_mock, _ledger())
    _mount_read_only(monkeypatch, bea_config_dir)

    result = _setup()

    assert result.exit_code == 3, result.output
    assert f"Cannot write {helper.state_path()}: it is on a read-only file system" in " ".join(result.stderr.split())
    # Refused before the server minted anything, so there is no token to orphan.
    assert [r.method for r in httpx_mock.get_requests()] == ["GET", "GET"]
    assert git_config.read_text() == _SEEDED_CONFIG
    assert not helper.state_path().exists()


def test_get_on_a_read_only_configuration_mints_nothing_and_says_why_on_one_line(
    httpx_mock: HTTPXMock, signed_in: None, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _stored(expires_at=(datetime.now(tz=UTC) - timedelta(hours=1)).isoformat())
    _mount_read_only(monkeypatch, bea_config_dir)

    result = _credential("get", _REQUEST)

    assert (result.exit_code, result.stdout) == (0, "")
    assert result.stderr.startswith(f"bea: Cannot write {helper.state_path()}: it is on a read-only file system")
    assert result.stderr.count("\n") == 1
    assert httpx_mock.get_requests() == []


def test_logout_names_the_git_token_a_read_only_configuration_kept(
    httpx_mock: HTTPXMock, signed_in: None, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The state write's refusal is reported as before: which token stayed, where, and why."""
    _stored()
    _revoke(httpx_mock)
    httpx_mock.add_response(method="POST", url=f"{_API}/api-gateway/v1/logout", json={"success": True})
    real_chmod = os.chmod

    def read_only_chmod(path: Path | str, mode: int, **kwargs: bool) -> None:
        if os.fspath(path) == str(bea_config_dir):
            raise OSError(errno.EROFS, os.strerror(errno.EROFS), str(path))
        real_chmod(path, mode, **kwargs)

    monkeypatch.setattr(os, "chmod", read_only_chmod)

    result = CliRunner().invoke(app, ["cloud", "logout"])

    assert result.exit_code == 1, result.output
    assert (
        f"Logged out, but the Git token 'bea git on laptop' could not be removed from {helper.state_path()} "
        "(Read-only file system); delete the file yourself."
    ) in " ".join(result.stderr.split())


# --- the state file itself, and undoing in a folder bea cannot write (w1/534) ---


def _said(result: object) -> str:
    return " ".join(result.stderr.split())  # type: ignore[attr-defined]


def test_setup_where_the_state_file_is_a_directory_mints_no_token(
    httpx_mock: HTTPXMock, signed_in: None, git_config: Path
) -> None:
    """The repro: the folder check passed, the server minted, then `(Is a directory)`, exit 1, token orphaned."""
    helper.state_path().mkdir()
    _flags(httpx_mock, selfHost=True)
    _ledgers(httpx_mock, _ledger())

    result = _setup()

    assert result.exit_code == 3, result.output
    assert (
        f"Cannot write {helper.state_path()}: it is a directory. Nothing was written; move it out of the way, "
        "then retry."
    ) in _said(result)
    assert [r.method for r in httpx_mock.get_requests()] == ["GET", "GET"]
    assert git_config.read_text() == _SEEDED_CONFIG
    assert helper.state_path().is_dir()


def test_setup_whose_save_fails_after_the_mint_revokes_the_token_again(
    httpx_mock: HTTPXMock, signed_in: None, git_config: Path
) -> None:
    """Something put in the way between the check and the mint: the token goes back, and Git stays as it was."""
    _flags(httpx_mock, selfHost=True)
    _ledgers(httpx_mock, _ledger())

    def minted_then_in_the_way(request: httpx.Request) -> httpx.Response:
        helper.state_path().mkdir()
        return httpx.Response(200, json=_minted())

    httpx_mock.add_callback(minted_then_in_the_way, method="POST", url=f"{_API}/api-gateway/v1/api-keys")
    _revoke(httpx_mock)

    result = _setup()

    assert result.exit_code == 3, result.output
    assert (
        f"Cannot write {helper.state_path()}: it is a directory. Nothing was written; move it out of the way, "
        "then retry. The Git token the server had just minted is revoked again."
    ) in _said(result)
    assert [(r.method, r.url.path) for r in httpx_mock.get_requests()][2:] == [
        ("POST", "/api-gateway/v1/api-keys"),
        ("DELETE", "/api-gateway/v1/api-keys/key_1"),
    ]
    assert git_config.read_text() == _SEEDED_CONFIG
    assert helper.state_path().is_dir() and list(helper.state_path().iterdir()) == []


def test_get_mints_past_a_staged_copy_an_older_bea_left_in_the_way(httpx_mock: HTTPXMock, signed_in: None) -> None:
    """bea 0.5.0 staged as `git-credential.json.tmp`, where a leftover refused the mint (w1/534).

    Every write stages under a name of its own now (w1/535), so nothing left there is in the way.
    """
    _stored(expires_at=(datetime.now(tz=UTC) - timedelta(hours=1)).isoformat())
    staged = helper.state_path().with_name("git-credential.json.tmp")
    staged.mkdir()
    _mint(httpx_mock, key_id="key_2", plaintext="bcio_second")
    _revoke(httpx_mock, key_id="key_1")

    result = _credential("get", _REQUEST)

    assert (result.exit_code, result.stdout, result.stderr) == (0, "username=bea\npassword=bcio_second\n", "")
    state = helper.load_state()
    assert state is not None and (state.key_id, state.token) == ("key_2", "bcio_second")
    assert staged.is_dir()


@pytest.mark.parametrize("json_output", [False, True], ids=["human", "json"])
def test_undo_in_a_folder_it_cannot_write_changes_nothing(
    httpx_mock: HTTPXMock,
    signed_in: None,
    git_config: Path,
    bea_config_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
    json_output: bool,
) -> None:
    """The repro: the Git config was edited and the token revoked, then a raw `[Errno 13]`, exit 1.

    The folder is another user's, so no chmod makes it writable; a `0500`
    one bea owns is made private again first (w1/538).
    """
    if os.geteuid() == 0:
        pytest.skip("root removes files from a 0500 folder")
    helper.install_helper(_GIT)
    configured = git_config.read_text()
    stored = _stored()
    real_chmod = os.chmod
    real_chmod(bea_config_dir, 0o500)

    def not_the_owner(path: Path | str, mode: int, **kwargs: bool) -> None:
        if os.fspath(path) == str(bea_config_dir):
            raise PermissionError(errno.EPERM, os.strerror(errno.EPERM), str(path))
        real_chmod(path, mode, **kwargs)

    monkeypatch.setattr(os, "chmod", not_the_owner)
    try:
        result = _setup("--undo", json_output=json_output)
    finally:
        real_chmod(bea_config_dir, 0o700)

    assert result.exit_code == 3, result.output
    refusal = (
        f"Cannot remove {helper.state_path()}: the directory {bea_config_dir} is not writable. Nothing was changed."
    )
    if json_output:
        error = json.loads(result.stderr)["error"]
        assert (error["category"], error["message"]) == ("auth", refusal)
    else:
        assert refusal in _said(result)
    assert httpx_mock.get_requests() == []
    assert git_config.read_text() == configured
    assert helper.load_state() == stored


def test_undo_in_a_0500_folder_bea_owns_makes_it_private_and_finishes(
    httpx_mock: HTTPXMock, signed_in: None, git_config: Path, bea_config_dir: Path
) -> None:
    """The lock on Git's sign-in makes bea's own folder `0700` again, as the setup that wrote it did (w1/538)."""
    if os.geteuid() == 0:
        pytest.skip("root writes into a 0500 folder")
    helper.install_helper(_GIT)
    _stored()
    _revoke(httpx_mock)
    bea_config_dir.chmod(0o500)
    try:
        result = _setup("--undo")
        mode = stat.S_IMODE(bea_config_dir.stat().st_mode)
    finally:
        bea_config_dir.chmod(0o700)

    assert result.exit_code == 0, result.output
    assert mode == 0o700
    assert git_config.read_text() == _SEEDED_CONFIG
    assert not helper.state_path().exists()


def test_undo_of_an_immutable_record_changes_nothing(
    httpx_mock: HTTPXMock, signed_in: None, git_config: Path, immutable: Callable[[Path], None]
) -> None:
    helper.install_helper(_GIT)
    configured = git_config.read_text()
    _stored()
    immutable(helper.state_path())

    result = _setup("--undo")

    assert result.exit_code == 3, result.output
    assert (
        f"Cannot remove {helper.state_path()}: it is marked immutable (the uchg flag). Nothing was changed; "
        f"clear it with 'chflags nouchg {helper.state_path()}', then retry."
    ) in _said(result)
    assert httpx_mock.get_requests() == []
    assert git_config.read_text() == configured


@pytest.mark.parametrize("signed", [True, False], ids=["revoked", "signed-out"])
def test_undo_whose_removal_fails_at_the_end_says_what_was_undone(
    httpx_mock: HTTPXMock, git_config: Path, monkeypatch: pytest.MonkeyPatch, signed: bool
) -> None:
    """The folder turns unwritable after the check: the Git config and the token are said as undone, the file not."""
    if signed:
        save_credentials("session-token", "2099-01-01T00:00:00+00:00", api_url=_API)
        _revoke(httpx_mock)
    helper.install_helper(_GIT)
    _stored()
    real_unlink = Path.unlink

    def refusing(path: Path, missing_ok: bool = False) -> None:
        if path == helper.state_path():
            raise PermissionError(errno.EACCES, os.strerror(errno.EACCES), str(path))
        real_unlink(path, missing_ok=missing_ok)

    monkeypatch.setattr(Path, "unlink", refusing)

    result = _setup("--undo")

    kept = f"could not remove {helper.state_path()} (Permission denied); delete it yourself."
    if signed:
        assert result.exit_code == 3, result.output
        assert f"Removed bea from Git's sign-in for {_GIT} and revoked its token, but {kept}" in _said(result)
        assert [r.method for r in httpx_mock.get_requests()] == ["DELETE"]
    else:
        assert result.exit_code == 1, result.output
        assert "'bea git on laptop' could not be revoked" in result.stderr
        assert _said(result).endswith(f"Also, {kept}")
    assert git_config.read_text() == _SEEDED_CONFIG
    assert helper.state_path().exists()


# --- Git commands run side by side (w1/535) ----------------------------------


def _lapsed() -> str:
    return (datetime.now(tz=UTC) - timedelta(hours=1)).isoformat()


class _KeyServer:
    """A loopback API that mints `k1`, `k2`, ... and records what it minted and revoked."""

    def __init__(self, url: str, helpers: int) -> None:
        self.url = url
        self.minted: list[str] = []
        self.revoked: list[str] = []
        #: Every helper has read the lapsed record before any goes on.
        self.all_read = threading.Barrier(helpers, timeout=120)


@pytest.fixture
def key_server() -> Iterator[_KeyServer]:
    guard = threading.Lock()
    server_state: list[_KeyServer] = []

    class Handler(BaseHTTPRequestHandler):
        def _answer(self, status: int, body: object) -> None:
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler's spelling
            try:
                server_state[0].all_read.wait()
            except threading.BrokenBarrierError:
                self._answer(503, {})
                return
            self._answer(200, {})

        def do_POST(self) -> None:  # noqa: N802
            self.rfile.read(int(self.headers.get("Content-Length") or 0))
            with guard:
                minted = server_state[0].minted
                minted.append(f"k{len(minted) + 1}")
                key = minted[-1]
            self._answer(200, _minted(key, f"fake-{key}"))

        def do_DELETE(self) -> None:  # noqa: N802
            key = self.path.rsplit("/", 1)[-1]
            with guard:
                server_state[0].revoked.append(key)
            self._answer(200, {**_minted(key, f"fake-{key}")["key"], "revokedAt": "2026-12-05T00:00:00Z"})

        def log_message(self, *args: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server_state.append(_KeyServer(f"http://127.0.0.1:{server.server_port}", helpers=3))
    worker = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
    worker.start()
    try:
        yield server_state[0]
    finally:
        server.shutdown()
        server.server_close()
        worker.join(timeout=5)


#: `bea cloud git credential get`, held back after its first read of the record
#: until every helper started with it has read it too.
_RACING_HELPER = """
import http.client, sys
from cli.commands.cloud.git import helper

read, seen, port = helper.load_state, [], int(sys.argv[1])

def load_state():
    state = read()
    if not seen:
        seen.append(state)
        barrier = http.client.HTTPConnection("127.0.0.1", port, timeout=120)
        barrier.request("GET", "/barrier")
        barrier.getresponse().read()
    return state

helper.load_state = load_state
sys.argv = ["bea", "cloud", "git", "credential", "get"]
from cli.entry import main
main()
"""


def _child_env() -> dict[str, str]:
    env = {key: value for key, value in os.environ.items() if not key.lower().endswith("_proxy")}
    env.update(PYTHONPATH=str(ROOT / "src"), NO_PROXY="*", BEA_NO_UPDATE_NOTIFIER="1")
    return env


def _race(key_server: _KeyServer, tmp_path: Path) -> list[tuple[str, str]]:
    """Three `credential get` processes at a lapsed token, held until all have read the record: (stdout, stderr)."""
    port = key_server.url.rsplit(":", 1)[1]
    request = tmp_path / "request"
    request.write_text(_REQUEST)

    helpers = []
    for _ in range(3):
        # Each reads Git's request at once, from a file of its own, as Git sends it.
        with request.open() as stdin:
            helpers.append(
                subprocess.Popen(
                    [sys.executable, "-c", _RACING_HELPER, port],
                    env=_child_env(),
                    stdin=stdin,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    text=True,
                )
            )
    return [process.communicate(timeout=300) for process in helpers]


@pytest.mark.parametrize("lock_file", [None, "read-only", "directory"], ids=["none-yet", "read-only", "directory"])
def test_parallel_git_commands_after_the_token_lapsed_mint_one_token_and_all_get_it(
    key_server: _KeyServer, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, lock_file: str | None
) -> None:
    """The repro: each helper minted its own token, Git got tokens bea never recorded, and logout revoked one.

    Three `credential get` processes all read the lapsed record before any
    goes on, which is the race at its widest, whatever the host's timing. A
    lock file bea can only read (a restore that dropped its write bits), or a
    directory in its place, holds them back as well: each went on without
    the lock and minted again (w1/536). Either is left as it was.
    """
    monkeypatch.setenv("BEA_API_URL", key_server.url)
    save_credentials("session-token", "2099-01-01T00:00:00+00:00", api_url=key_server.url)
    _stored(api_url=key_server.url, key_id="k0", token="fake-k0", expires_at=_lapsed())
    lock = helper.lock_path()
    if lock_file == "read-only":
        lock.touch()
        lock.chmod(0o400)
    elif lock_file == "directory":
        lock.mkdir()

    answers = _race(key_server, tmp_path)

    # A helper kept waiting a second or more says so, as one line Git passes on (w1/537); nothing else.
    waiting = f"bea: {_waiting()}\n"
    assert [stderr.replace(waiting, "", 1) for _, stderr in answers] == ["", "", ""], answers
    assert [stdout for stdout, _ in answers] == ["username=bea\npassword=fake-k1\n"] * 3
    assert key_server.minted == ["k1"]
    assert key_server.revoked == ["k0"]
    state = helper.load_state()
    assert state is not None and (state.key_id, state.token) == ("k1", "fake-k1")
    if lock_file == "read-only":
        assert (lock.is_file(), stat.S_IMODE(lock.stat().st_mode)) == (True, 0o400)
    elif lock_file == "directory":
        assert lock.is_dir()


def test_parallel_git_commands_that_cannot_open_the_lock_mint_nothing(
    key_server: _KeyServer, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A lock file bea can neither write nor read, in a folder it can write: each helper refuses, none mints unlocked.

    The record would be saved there, so going on without the lock let all
    three mint a token each (w1/536). Git gets nothing and prompts.
    """
    if os.geteuid() == 0:
        pytest.skip("root opens a 0000 file")
    monkeypatch.setenv("BEA_API_URL", key_server.url)
    save_credentials("session-token", "2099-01-01T00:00:00+00:00", api_url=key_server.url)
    stored = _stored(api_url=key_server.url, key_id="k0", token="fake-k0", expires_at=_lapsed())
    lock = helper.lock_path()
    lock.touch()
    lock.chmod(0)
    try:
        answers = _race(key_server, tmp_path)
    finally:
        lock.chmod(0o600)

    refusal = (
        f"bea: Cannot take the lock on Git's sign-in: {lock} cannot be opened (Permission denied). "
        "Nothing was changed; move it out of the way, then retry.\n"
    )
    assert answers == [("", refusal)] * 3
    assert (key_server.minted, key_server.revoked) == ([], [])
    assert helper.load_state() == stored


def test_parallel_git_commands_in_a_folder_bea_made_read_only_mint_one_token(
    key_server: _KeyServer, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, bea_config_dir: Path
) -> None:
    """A `0500` folder bea owns, with no lock file in it yet: each helper went on unlocked, and each minted (w1/538).

    The lock was skipped as if the folder could not be written at all, yet
    the save makes it `0700` again and succeeds, so `cloud logout` revoked
    only the token saved last. The folder is made private before the lock,
    as every write makes it.
    """
    if os.geteuid() == 0:
        pytest.skip("root writes into a 0500 folder")
    monkeypatch.setenv("BEA_API_URL", key_server.url)
    save_credentials("session-token", "2099-01-01T00:00:00+00:00", api_url=key_server.url)
    _stored(api_url=key_server.url, key_id="k0", token="fake-k0", expires_at=_lapsed())
    assert not helper.lock_path().exists()
    bea_config_dir.chmod(0o500)
    try:
        answers = _race(key_server, tmp_path)
        mode = stat.S_IMODE(bea_config_dir.stat().st_mode)
    finally:
        bea_config_dir.chmod(0o700)

    waiting = f"bea: {_waiting()}\n"
    assert [stderr.replace(waiting, "", 1) for _, stderr in answers] == ["", "", ""], answers
    assert [stdout for stdout, _ in answers] == ["username=bea\npassword=fake-k1\n"] * 3
    assert (key_server.minted, key_server.revoked) == (["k1"], ["k0"])
    state = helper.load_state()
    assert state is not None and (state.key_id, state.token) == ("k1", "fake-k1")
    assert mode == 0o700


def _busy() -> bool:
    """Whether some bea holds Git's sign-in right now."""
    from cli.utils import LockBusy, exclusive_lock

    try:
        with exclusive_lock(helper.lock_path(), wait=0):
            return False
    except LockBusy:
        return True


@pytest.mark.parametrize("json_output", [False, True], ids=["human", "json"])
def test_setup_with_no_configuration_folder_yet_mints_under_the_lock(
    httpx_mock: HTTPXMock, git_config: Path, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch, json_output: bool
) -> None:
    """Signed in through `BEA_TOKEN` alone, there was no folder for the lock, so setup minted without it (w1/538).

    The mint's own check then created the folder and the save succeeded, so
    a second setup started alongside took the lock nobody held, read no
    record, and minted a token of its own.
    """
    monkeypatch.setenv("BEA_TOKEN", "session-token")
    assert not bea_config_dir.exists()
    _flags(httpx_mock, selfHost=True)
    _ledgers(httpx_mock, _ledger())
    held: list[bool] = []

    def minted(request: httpx.Request) -> httpx.Response:
        held.append(_busy())
        return httpx.Response(200, json=_minted())

    httpx_mock.add_callback(minted, method="POST", url=f"{_API}/api-gateway/v1/api-keys")

    result = _setup(json_output=json_output)

    assert result.exit_code == 0, result.output
    assert held == [True]
    assert not _busy()
    assert stat.S_IMODE(bea_config_dir.stat().st_mode) == 0o700
    state = helper.load_state()
    assert state is not None and (state.key_id, state.token) == ("key_1", "bcio_minted")
    assert _helper_for(_LEDGER_URL).endswith(" cloud git credential")


def test_erase_keeps_a_token_another_helper_stored_after_it_read_the_record(monkeypatch: pytest.MonkeyPatch) -> None:
    """Git refused the old token while another Git command's helper replaced it: the new one is not forgotten."""
    _stored()
    replacement = helper.GitSignIn(
        api_url=_API,
        git_url=_GIT,
        key_id="key_2",
        key_name="bea git on laptop",
        token="bcio_replaced",
        expires_at=(datetime.now(tz=UTC) + timedelta(days=90)).isoformat(),
    )
    read = helper.load_state
    reads: list[helper.GitSignIn | None] = []

    def replaced_right_after_the_first_read() -> helper.GitSignIn | None:
        state = read()
        if not reads:
            helper.save_state(replacement)
        reads.append(state)
        return state

    monkeypatch.setattr(helper, "load_state", replaced_right_after_the_first_read)

    result = _credential("erase", "protocol=https\nhost=git.example.test\nusername=bea\npassword=bcio_stored\n\n")

    assert (result.exit_code, result.stdout, result.stderr) == (0, "", "")
    assert read() == replacement


#: Holds Git's sign-in until told to let go: a line on its stdin, or the end of it.
_HOLD = """
import sys
from cli.commands.cloud.git import helper
from cli.utils import exclusive_lock

with exclusive_lock(helper.lock_path()):
    print("held", flush=True)
    sys.stdin.readline()
"""


@pytest.fixture
def held_elsewhere(bea_config_dir: Path) -> Iterator[None]:
    """Git's sign-in, held by another process for as long as the test runs."""
    bea_config_dir.mkdir(parents=True, exist_ok=True)
    holder = subprocess.Popen(
        [sys.executable, "-c", _HOLD], env=_child_env(), stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True
    )
    try:
        assert holder.stdout is not None and holder.stdout.readline() == "held\n"
        yield
    finally:
        holder.communicate(timeout=60)


#: Every change to Git's sign-in, each of which takes the lock.
_CHANGES = ["get", "erase", "setup", "undo", "logout"]


def _change(operation: str, httpx_mock: HTTPXMock, *, json_output: bool = False) -> object:
    """Make one of `_CHANGES` as Git or a person starts it; `get` and `setup` find the token lapsed."""
    if operation == "get":
        return _credential("get", _REQUEST)
    if operation == "erase":
        return _credential("erase", "protocol=https\nhost=git.example.test\nusername=bea\npassword=bcio_stored\n\n")
    if operation == "setup":
        _flags(httpx_mock, selfHost=True)
        _ledgers(httpx_mock, _ledger())
        return _setup(json_output=json_output)
    if operation == "undo":
        return _setup("--undo", json_output=json_output)
    return CliRunner().invoke(app, [*(["--json"] if json_output else []), "cloud", "logout"])


@pytest.mark.parametrize("operation", _CHANGES)
def test_a_change_that_waits_too_long_for_another_bea_gives_up_having_changed_nothing(
    operation: str,
    held_elsewhere: None,
    httpx_mock: HTTPXMock,
    signed_in: None,
    git_config: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A helper stuck mid-mint must not hang every Git command behind it, nor leave the next one guessing."""
    monkeypatch.setattr(helper, "LOCK_WAIT", 0.2)
    helper.install_helper(_GIT)
    configured = git_config.read_text()
    stored = _stored(expires_at=_lapsed()) if operation in {"get", "setup"} else _stored()
    session = (helper.state_path().parent / "credentials.json").read_bytes()

    result = _change(operation, httpx_mock)

    busy = (
        f"Timed out after 0.2 seconds waiting for another bea to finish with Git's sign-in (it holds "
        f"{helper.lock_path()}). Nothing was changed; retry once it has finished."
    )
    if operation in {"get", "erase"}:
        # Git's helper exits 0 whatever happens, with the reason on one line, and Git prompts.
        assert (result.exit_code, result.stdout, result.stderr) == (0, "", f"bea: {busy}\n")
    else:
        assert result.exit_code == 4, result.output
        assert busy in _said(result)
    assert [r.method for r in httpx_mock.get_requests()] == (["GET", "GET"] if operation == "setup" else [])
    assert helper.load_state() == stored
    assert git_config.read_text() == configured
    assert (helper.state_path().parent / "credentials.json").read_bytes() == session


def _waiting() -> str:
    """What a change says once it has waited `helper.LOCK_NOTICE` seconds on another bea (w1/537)."""
    return (
        f"Waiting up to {helper.LOCK_WAIT:g} seconds for another bea to finish with Git's sign-in "
        f"(it holds {helper.lock_path()}) ..."
    )


def _timed_out() -> str:
    return (
        f"Timed out after {helper.LOCK_WAIT:g} seconds waiting for another bea to finish with Git's sign-in "
        f"(it holds {helper.lock_path()}). Nothing was changed; retry once it has finished."
    )


@pytest.mark.parametrize("operation", _CHANGES)
def test_a_change_waiting_on_another_bea_says_so_before_it_gives_up(
    operation: str, held_elsewhere: None, httpx_mock: HTTPXMock, signed_in: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The repro: logout, setup and Git's helper said nothing for 90 seconds, so `git fetch` looked hung (w1/537)."""
    monkeypatch.setattr(helper, "LOCK_WAIT", 1.5)
    monkeypatch.setattr(helper, "LOCK_NOTICE", 0.1)
    helper.install_helper(_GIT)
    if operation in {"get", "setup"}:
        _stored(expires_at=_lapsed())
    else:
        _stored()

    result = _change(operation, httpx_mock)

    if operation in {"get", "erase"}:
        # Git passes each `bea:` line through: the wait, then how it ended, and nothing more.
        assert (result.exit_code, result.stdout, result.stderr) == (0, "", f"bea: {_waiting()}\nbea: {_timed_out()}\n")
    else:
        assert result.exit_code == 4, result.output
        said = _said(result)
        assert said.count("Waiting up to") == 1, said
        assert -1 < said.find(_waiting()) < said.find(_timed_out()), said


@pytest.mark.parametrize("operation", ["setup", "undo", "logout"])
def test_a_json_change_waiting_on_another_bea_keeps_stderr_to_its_one_error_object(
    operation: str, held_elsewhere: None, httpx_mock: HTTPXMock, signed_in: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(helper, "LOCK_WAIT", 1.5)
    monkeypatch.setattr(helper, "LOCK_NOTICE", 0.1)
    helper.install_helper(_GIT)
    if operation == "setup":
        _stored(expires_at=_lapsed())
    else:
        _stored()

    result = _change(operation, httpx_mock, json_output=True)

    assert (result.exit_code, result.stdout) == (4, ""), result.output
    error = json.loads(result.stderr)["error"]
    assert (error["category"], error["message"]) == ("conflict", _timed_out())


def test_a_change_that_waited_on_another_bea_goes_on_once_it_has_finished(
    bea_config_dir: Path, httpx_mock: HTTPXMock, signed_in: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The notice changes nothing else: once the other bea lets go, logout revokes and signs out as before."""
    monkeypatch.setattr(helper, "LOCK_NOTICE", 0.1)
    _stored()
    _revoke(httpx_mock)
    httpx_mock.add_response(method="POST", url=f"{_API}/api-gateway/v1/logout", json={"success": True})
    bea_config_dir.mkdir(parents=True, exist_ok=True)
    holder = subprocess.Popen(
        [sys.executable, "-c", _HOLD], env=_child_env(), stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True
    )
    note = output.note

    def let_go_once_it_waits(message: str) -> None:
        # The other bea finishes only after logout has said it waits: a timed hold could end
        # before a loaded machine got logout to the lock, and then nothing waited (w1/570).
        note(message)
        if message.startswith("Waiting up to") and holder.stdin is not None:
            holder.stdin.write("done\n")
            holder.stdin.flush()

    monkeypatch.setattr(output, "note", let_go_once_it_waits)
    try:
        assert holder.stdout is not None and holder.stdout.readline() == "held\n"
        result = CliRunner().invoke(app, ["cloud", "logout"])
    finally:
        holder.communicate(timeout=60)

    assert result.exit_code == 0, result.output
    assert "Logged out" in result.stdout
    assert _said(result).count(_waiting()) == 1, result.stderr
    assert [r.method for r in httpx_mock.get_requests()] == ["DELETE", "POST"]
    state = helper.load_state()
    assert state is not None and (state.key_id, state.token) == (None, None)


def test_a_change_that_finds_gits_sign_in_free_says_nothing_of_waiting(
    httpx_mock: HTTPXMock, signed_in: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """With no other bea holding it, even a notice due at once is never given."""
    monkeypatch.setattr(helper, "LOCK_NOTICE", 0)
    _stored(expires_at=_lapsed())
    _mint(httpx_mock, key_id="key_2", plaintext="bcio_second")
    _revoke(httpx_mock, key_id="key_1")

    result = _credential("get", _REQUEST)

    assert (result.exit_code, result.stdout, result.stderr) == (0, "username=bea\npassword=bcio_second\n", "")
    assert helper.lock_path().exists()

    _revoke(httpx_mock, key_id="key_2")
    httpx_mock.add_response(method="POST", url=f"{_API}/api-gateway/v1/logout", json={"success": True})

    result = CliRunner().invoke(app, ["cloud", "logout"])

    assert result.exit_code == 0, result.output
    assert "Waiting" not in result.stderr


@pytest.fixture
def anothers_lock(bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Path]:
    """The lock file as a helper once run under `sudo` with the same `HOME` leaves it: another user's, unreadable.

    The file is this user's, mode 0000, and reads to bea as someone else's.
    """
    if os.geteuid() == 0:
        pytest.skip("root opens any file")
    bea_config_dir.mkdir(parents=True, exist_ok=True)
    lock = helper.lock_path()
    lock.touch()
    lock.chmod(0)
    me = os.geteuid()
    monkeypatch.setattr(os, "geteuid", lambda: me + 1)
    try:
        yield lock
    finally:
        lock.chmod(0o600)


@pytest.mark.parametrize("operation", _CHANGES)
def test_a_lock_bea_cannot_open_in_a_folder_it_can_write_refuses_the_change_having_changed_nothing(
    operation: str, anothers_lock: Path, httpx_mock: HTTPXMock, signed_in: None, git_config: Path
) -> None:
    """Every change went on without the lock, and the record was still saved: parallel helpers each minted (w1/536)."""
    helper.install_helper(_GIT)
    configured = git_config.read_text()
    stored = _stored(expires_at=_lapsed()) if operation in {"get", "setup"} else _stored()
    session = (helper.state_path().parent / "credentials.json").read_bytes()

    result = _change(operation, httpx_mock)

    refusal = (
        f"Cannot take the lock on Git's sign-in: {anothers_lock} belongs to another user and cannot be opened "
        "(Permission denied). Nothing was changed; move it out of the way, then retry."
    )
    if operation in {"get", "erase"}:
        # One line on stderr and nothing for Git, which prompts.
        assert (result.exit_code, result.stdout, result.stderr) == (0, "", f"bea: {refusal}\n")
    else:
        assert result.exit_code == 3, result.output
        assert refusal in _said(result)
    assert [r.method for r in httpx_mock.get_requests()] == (["GET", "GET"] if operation == "setup" else [])
    assert helper.load_state() == stored
    assert git_config.read_text() == configured
    assert (helper.state_path().parent / "credentials.json").read_bytes() == session
    # Never removed or repaired: it is not bea's to change.
    assert (anothers_lock.is_file(), stat.S_IMODE(anothers_lock.stat().st_mode)) == (True, 0)


def test_logout_holds_gits_sign_in_until_the_login_is_gone(
    httpx_mock: HTTPXMock, signed_in: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A helper waiting on logout then finds no login to mint with, rather than a token logout never revokes."""
    from cli.auth import credentials
    from cli.utils import LockBusy, exclusive_lock

    _stored()
    _revoke(httpx_mock)
    held: list[tuple[str, bool]] = []

    def busy() -> bool:
        try:
            with exclusive_lock(helper.lock_path(), wait=0):
                return False
        except LockBusy:
            return True

    def revoked(request: httpx.Request) -> httpx.Response:
        held.append(("session revoked", busy()))
        return httpx.Response(200, json={"success": True})

    httpx_mock.add_callback(revoked, method="POST", url=f"{_API}/api-gateway/v1/logout")
    clear = credentials.clear_credentials

    def cleared() -> None:
        held.append(("login removed", busy()))
        clear()

    monkeypatch.setattr(credentials, "clear_credentials", cleared)

    result = CliRunner().invoke(app, ["cloud", "logout"])

    assert result.exit_code == 0, result.output
    assert held == [("session revoked", True), ("login removed", True)]
    assert not busy()


def test_a_live_token_is_answered_without_the_lock(signed_in: None) -> None:
    """Git asks on every fetch and push: the usual answer reads the record and nothing else."""
    _stored()

    result = _credential("get", _REQUEST)

    assert result.stdout == "username=bea\npassword=bcio_stored\n"
    assert not helper.lock_path().exists()
