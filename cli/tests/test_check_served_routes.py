"""The release gate: which routes bea calls, and whether a server's OPTIONS answer serves them.

Every server here is a stub; nothing in this file touches the network.
"""

from __future__ import annotations

import importlib.util
import io
import sys
import urllib.error
import urllib.parse
import urllib.request
from email.message import Message
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "check_served_routes.py"
POLL = "/api-gateway/v1/cli-sessions/poll"
CONSUME = "/api-gateway/v1/cli-sessions/consume"


def _load() -> ModuleType:
    spec = importlib.util.spec_from_file_location("check_served_routes", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module  # dataclasses resolve their annotations through it
    spec.loader.exec_module(module)
    return module


gate = _load()


def _operation(path: Path, method: str, url: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        "from typing import Any\n"
        "from urllib.parse import quote\n\n"
        "from ...client import AuthenticatedClient\n\n\n"
        "def _get_kwargs(owner: str = '') -> dict[str, Any]:\n"
        "    _kwargs: dict[str, Any] = {\n"
        f'        "method": "{method}",\n'
        f'        "url": {url},\n'
        "    }\n"
        "    return _kwargs\n",
        encoding="utf-8",
    )


def _tree(root: Path, caller: str) -> Path:
    """A CLI checkout with three generated operations and one module of bea's own calling them."""
    client = root / "src" / "cli" / "api" / "rest_client"
    (root / "src" / "cli" / "servers.py").parent.mkdir(parents=True)
    (root / "src" / "cli" / "servers.py").write_text('DEFAULT_API_URL = "https://api.example.test"\n')
    _operation(client / "api" / "tag_a" / "create_thing.py", "post", '"/api-gateway/v1/things"')
    _operation(
        client / "api" / "tag_a" / "get_thing.py",
        "get",
        '"/api-gateway/v1/things/{owner}".format(owner=quote(str(owner), safe=""))',
    )
    _operation(client / "api" / "tag_a" / "never_called.py", "delete", '"/api-gateway/v1/unused"')
    # The generated client imports its own operations; those are not bea calling them.
    (client / "api" / "tag_a" / "__init__.py").write_text("from cli.api.rest_client.api.tag_a import never_called\n")
    (root / "src" / "cli" / "commands.py").write_text(caller, encoding="utf-8")
    return root


def test_the_routes_are_the_operations_bea_imports(tmp_path: Path) -> None:
    root = _tree(
        tmp_path,
        "def create():\n"
        "    from cli.api.rest_client.api.tag_a import create_thing as make\n"
        "    return make\n\n"
        "from cli.api.rest_client.api.tag_a.get_thing import sync_detailed\n"
        "import cli.api.rest_client.api.tag_a.create_thing\n",
    )

    routes = [str(route) for route in gate.required_routes(root)]

    hand_spelled = {f"{method} {path}" for method, path in gate.HAND_SPELLED}
    assert set(routes) - hand_spelled == {"POST /api-gateway/v1/things", "GET /api-gateway/v1/things/{owner}"}
    assert hand_spelled <= set(routes)


@pytest.mark.parametrize(
    "caller",
    [
        "from cli.api.rest_client.api import tag_a\n",
        "from cli.api.rest_client.api.tag_a import *\n",
        "import cli.api.rest_client.api.tag_a\n",
    ],
)
def test_an_import_that_hides_its_operations_is_refused(tmp_path: Path, caller: str) -> None:
    root = _tree(tmp_path, caller)

    with pytest.raises(ValueError, match="import each operation module by name"):
        gate.required_routes(root)


def test_an_operation_without_a_literal_route_is_refused(tmp_path: Path) -> None:
    root = _tree(tmp_path, "from cli.api.rest_client.api.tag_a import computed\n")
    _operation(root / "src/cli/api/rest_client/api/tag_a/computed.py", "post", "f'/api-gateway/v1/{owner}'")

    with pytest.raises(ValueError, match="no literal request method and url"):
        gate.required_routes(root)


def test_an_operation_module_that_is_not_there_is_refused(tmp_path: Path) -> None:
    root = _tree(tmp_path, "from cli.api.rest_client.api.tag_a import vanished\n")

    with pytest.raises(ValueError, match="does not exist"):
        gate.required_routes(root)


def test_this_bea_requires_the_routes_its_login_polls_and_redeems_with() -> None:
    routes = {str(route) for route in gate.required_routes()}

    assert {f"POST {POLL}", f"POST {CONSUME}", "POST /api-gateway/v1/cli-sessions"} <= routes
    # The deprecated path spellings carry the device code in a URL; bea no longer calls them.
    assert "GET /api-gateway/v1/cli-sessions/{deviceCode}" not in routes


def test_the_default_server_is_the_one_bea_talks_to() -> None:
    from cli.servers import DEFAULT_API_URL

    assert gate.default_api_url() == DEFAULT_API_URL


def test_a_parameter_is_filled_for_the_probe() -> None:
    route = gate.Route(path="/api-gateway/v1/ledgers/{owner}/{name}", method="GET")

    assert route.probe_path() == "/api-gateway/v1/ledgers/probe/probe"


@pytest.mark.parametrize(
    ("method", "status", "allow", "verdict"),
    [
        ("POST", 200, {"POST"}, "served"),
        ("GET", 200, {"HEAD", "GET", "PUT", "DELETE"}, "served"),
        # An older server: the path matched `/cli-sessions/{deviceCode}`, a GET.
        ("POST", 200, {"HEAD", "GET"}, "missing"),
        ("POST", 200, set(), "missing"),
        ("GET", 404, None, "missing"),
        ("POST", 405, {"GET"}, "missing"),
        # A CORS layer or a proxy that answers every OPTIONS says nothing about the route.
        ("POST", 204, None, "unconfirmed"),
        ("POST", 401, None, "unconfirmed"),
        ("POST", 301, None, "unconfirmed"),
        ("POST", 502, None, "unconfirmed"),
        ("POST", None, None, "unconfirmed"),
    ],
)
def test_an_options_answer_is_classified(method: str, status: int | None, allow: set[str] | None, verdict: str) -> None:
    route = gate.Route(path=POLL, method=method)
    answer = gate.Answer(status, None if allow is None else frozenset(allow))

    assert gate.classify(route, answer) == verdict


class _Response:
    def __init__(self, status: int, headers: dict[str, str]) -> None:
        self.status = status
        self.headers = Message()
        for name, value in headers.items():
            self.headers[name] = value

    def __enter__(self) -> _Response:
        return self

    def __exit__(self, *exc: object) -> None:
        return None


def test_the_probe_is_a_bare_options_request() -> None:
    sent: list[tuple[urllib.request.Request, Any]] = []

    def urlopen(request: urllib.request.Request, timeout: float) -> _Response:
        sent.append((request, timeout))
        return _Response(200, {"Allow": "head, GET,POST"})

    answer = gate.ask_options("https://api.example.test" + POLL, urlopen=urlopen)

    assert answer == gate.Answer(200, frozenset({"HEAD", "GET", "POST"}))
    [(request, timeout)] = sent
    assert request.get_method() == "OPTIONS"
    assert request.full_url == "https://api.example.test" + POLL
    assert request.data is None
    assert timeout == gate.TIMEOUT_SECONDS
    # No credential, and not a CORS preflight, which the server would answer for any path.
    headers = {name.lower() for name, _ in request.header_items()}
    assert not headers & {"authorization", "x-api-key", "cookie", "origin", "access-control-request-method"}


def test_an_error_status_and_a_dead_server_are_answers_too() -> None:
    def not_found(request: urllib.request.Request, timeout: float) -> _Response:
        raise urllib.error.HTTPError(request.full_url, 404, "Not Found", Message(), io.BytesIO(b"{}"))

    def unreachable(request: urllib.request.Request, timeout: float) -> _Response:
        raise urllib.error.URLError("Name or service not known")

    def slow(request: urllib.request.Request, timeout: float) -> _Response:
        raise TimeoutError("timed out")

    assert gate.ask_options("https://x.test/a", urlopen=not_found) == gate.Answer(404, None)
    assert gate.ask_options("https://x.test/a", urlopen=unreachable) == gate.Answer(
        None, error="Name or service not known"
    )
    assert gate.ask_options("https://x.test/a", urlopen=slow) == gate.Answer(None, error="timed out")


def _server(*, without: tuple[str, ...] = ()) -> tuple[Any, list[str]]:
    """A stub server that serves every route bea calls except the paths in `without`."""
    asked: list[str] = []
    routes = gate.required_routes()

    def ask(url: str) -> Any:
        asked.append(url)
        here = [route for route in routes if route.probe_path() == urllib.parse.urlsplit(url).path]
        if not here:
            return gate.Answer(404)
        if any(route.path in without for route in here):
            return gate.Answer(200, frozenset({"HEAD", "GET"}))
        return gate.Answer(200, frozenset({"HEAD", *(route.method for route in here)}))

    return ask, asked


def test_a_server_without_the_login_routes_refuses_the_release(capsys: pytest.CaptureFixture[str]) -> None:
    ask, asked = _server(without=(POLL, CONSUME))

    assert gate.main(["--api-url", "https://self.example.test/"], ask=ask) == 1

    err = capsys.readouterr().err
    assert (
        f"https://self.example.test does not serve POST {POLL} yet (OPTIONS: HTTP 200, Allow: GET, HEAD): "
        "deploy backend-v2 before releasing bea"
    ) in err
    assert f"POST {CONSUME} yet" in err
    assert err.count("does not serve") == 2
    assert f"https://self.example.test{POLL}" in asked
    assert all(url.startswith("https://self.example.test/api-gateway/") for url in asked)


def test_production_is_named_and_annotated_in_ci(
    capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("GITHUB_ACTIONS", "true")
    ask, asked = _server(without=(POLL,))

    assert gate.main([], ask=ask) == 1

    production = gate.default_api_url()
    assert asked[0].startswith(production + "/")
    assert f"::error::production ({production}) does not serve POST {POLL} yet" in capsys.readouterr().err


def test_a_server_serving_every_route_passes(capsys: pytest.CaptureFixture[str]) -> None:
    ask, asked = _server()

    assert gate.main(["--api-url", "https://self.example.test"], ask=ask) == 0

    assert len(asked) == len(gate.required_routes())
    assert "serves all" in capsys.readouterr().out


def test_an_unconfirmed_route_refuses_the_release(capsys: pytest.CaptureFixture[str]) -> None:
    assert gate.main(["--api-url", "https://self.example.test"], ask=lambda url: gate.Answer(503)) == 1

    assert "could not confirm that https://self.example.test serves" in capsys.readouterr().err


def test_an_address_without_a_scheme_is_refused() -> None:
    with pytest.raises(SystemExit) as exit_:
        gate.main(["--api-url", "beancount.io"], ask=lambda url: pytest.fail("asked a server"))

    assert exit_.value.code == 2
