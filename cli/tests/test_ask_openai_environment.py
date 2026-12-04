"""`bea ask` sends the AI proxy bea's credential and headers only (w1/493).

The OpenAI SDK fills every client setting bea leaves unset from the shell:
`OPENAI_ORG_ID` and `OPENAI_PROJECT_ID` went to the proxy as
`OpenAI-Organization` and `OpenAI-Project`, and every line of
`OPENAI_CUSTOM_HEADERS` went too, after bea's own headers, so an
`Authorization:` line replaced the bea login and a gateway key reached
beancount.io.

**Simulation.** The proxy is a loopback stub that records each request's
headers and answers one chat completion; every value is fake.
"""

from __future__ import annotations

import json
import os
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import openai
import pytest

from cli.ask.agent import BqlDeps, make_agent

TOKEN = "fake-bea-token"
REPLY = json.dumps(
    {
        "id": "chatcmpl-stub",
        "object": "chat.completion",
        "created": 0,
        "model": "gpt-4o",
        "choices": [{"index": 0, "message": {"role": "assistant", "content": "stub answer"}, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
    }
).encode()

SHELL = {
    "OPENAI_ORG_ID": "org-example",
    "OPENAI_PROJECT_ID": "proj_example",
    "OPENAI_CUSTOM_HEADERS": "\n".join(
        [
            "X-Gateway-Key: gateway-placeholder",
            "Authorization: Bearer other-service-placeholder",
            "Content-Type: text/plain",
        ]
    ),
    # Already ignored before the fix: `make_agent` passes both explicitly.
    "OPENAI_API_KEY": "sk-other-service-placeholder",
    "OPENAI_BASE_URL": "http://127.0.0.1:9/never",
}


@pytest.fixture
def proxy() -> Iterator[tuple[str, list[dict[str, str]]]]:
    seen: list[dict[str, str]] = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:  # noqa: N802
            self.rfile.read(int(self.headers.get("Content-Length", "0")))
            seen.append({name.lower(): value for name, value in self.headers.items()})
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(REPLY)))
            self.end_headers()
            self.wfile.write(REPLY)

        def log_message(self, *args: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}/api-gateway/ai/openai/", seen
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


@pytest.fixture(autouse=True)
def _loopback_only(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in list(os.environ):
        if name.startswith("OPENAI_"):
            monkeypatch.delenv(name)
    monkeypatch.setenv("NO_PROXY", "127.0.0.1,localhost")
    monkeypatch.setenv("no_proxy", "127.0.0.1,localhost")


def _ask(base_url: str, ledger: Path) -> str:
    return make_agent("gpt-4o", base_url, TOKEN).run_sync("How much did I spend?", deps=BqlDeps(file=ledger)).output


def test_the_shells_openai_settings_never_reach_the_proxy(
    tmp_bean_file: Path, monkeypatch: pytest.MonkeyPatch, proxy: tuple[str, list[dict[str, str]]]
) -> None:
    base_url, seen = proxy
    assert _ask(base_url, tmp_bean_file) == "stub answer"
    for name, value in SHELL.items():
        monkeypatch.setenv(name, value)

    assert _ask(base_url, tmp_bean_file) == "stub answer"

    control, shell = seen
    assert shell["authorization"] == f"Bearer {TOKEN}"
    assert shell["content-type"] == "application/json"
    assert {"openai-organization", "openai-project", "x-gateway-key"}.isdisjoint(shell)
    assert shell == control
    # Hidden only while the client is built: the shell keeps its settings.
    assert {name: os.environ[name] for name in SHELL} == SHELL


def test_no_openai_variable_is_visible_while_the_client_is_built(monkeypatch: pytest.MonkeyPatch) -> None:
    visible: list[list[str]] = []

    class Recording(openai.AsyncOpenAI):
        def __init__(self, **kwargs: object) -> None:
            visible.append(sorted(name for name in os.environ if name.startswith("OPENAI_")))
            super().__init__(**kwargs)  # type: ignore[arg-type]

    monkeypatch.setattr(openai, "AsyncOpenAI", Recording)
    # A name no SDK reads today stands for one a later release might.
    monkeypatch.setenv("OPENAI_SETTING_FROM_A_LATER_RELEASE", "placeholder")
    monkeypatch.setenv("OPENAI_ORG_ID", "org-example")

    make_agent("gpt-4o", "http://127.0.0.1:9/api-gateway/ai/openai/", TOKEN)

    assert visible == [[]]
    assert os.environ["OPENAI_SETTING_FROM_A_LATER_RELEASE"] == "placeholder"
    assert os.environ["OPENAI_ORG_ID"] == "org-example"
