"""`OPENAI_LOG` never turns on the OpenAI SDK's request log in `bea ask` (w1/496).

The SDK reads `OPENAI_LOG` when it is imported, before the w1/493 guard around
the client: with `debug`, stderr carried every request in full, bea's system
prompt, the question and the ledger's query rows with it; with `info`, a line
per request. The variable is for the user's own OpenAI work, like every other
`OPENAI_*` name.

**Simulation.** The AI proxy is a loopback stub that answers the first chat
completion with a `run_bql_query` call and the second with text. Every value is
fake.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parents[1]
PAYEE = "Corner Deli"
ANSWER = "You spent 10 USD on food."
LEDGER = f"""\
2024-01-01 open Assets:Bank USD
2024-01-01 open Expenses:Food USD
2024-01-01 open Equity:Opening USD
2024-01-02 * "Opening"
  Assets:Bank  100 USD
  Equity:Opening
2024-01-03 * "{PAYEE}" "Lunch"
  Expenses:Food  10 USD
  Assets:Bank
"""


def _completion(body: dict[str, Any]) -> bytes:
    if any(message.get("role") == "tool" for message in body["messages"]):
        message: dict[str, Any] = {"role": "assistant", "content": ANSWER}
        finish = "stop"
    else:
        query = "SELECT date, payee, account, position WHERE account ~ 'Food'"
        call = {
            "id": "call_1",
            "type": "function",
            "function": {"name": "run_bql_query", "arguments": json.dumps({"query": query})},
        }
        message = {"role": "assistant", "content": None, "tool_calls": [call]}
        finish = "tool_calls"
    return json.dumps(
        {
            "id": "chatcmpl-stub",
            "object": "chat.completion",
            "created": 0,
            "model": "gpt-4o",
            "choices": [{"index": 0, "message": message, "finish_reason": finish}],
            "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
        }
    ).encode()


@pytest.fixture
def proxy() -> Iterator[tuple[str, list[str]]]:
    bodies: list[str] = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self) -> None:  # noqa: N802
            raw = self.rfile.read(int(self.headers.get("Content-Length", "0"))).decode()
            bodies.append(raw)
            reply = _completion(json.loads(raw))
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(reply)))
            self.end_headers()
            self.wfile.write(reply)

        def log_message(self, *args: object) -> None:
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}", bodies
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def _environment(tmp_path: Path, **extra: str) -> dict[str, str]:
    env = {
        name: value
        for name, value in os.environ.items()
        if not name.startswith(("BEA_", "OPENAI_")) and not name.lower().endswith("_proxy") and name != "CI"
    }
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        BEA_NO_ASK_HISTORY="1",
        NO_PROXY="127.0.0.1,localhost",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
        **extra,
    )
    return env


def _ask(tmp_path: Path, api_url: str, **extra: str) -> subprocess.CompletedProcess[str]:
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)
    env = _environment(tmp_path, BEA_TOKEN="fake-bea-token", BEA_API_URL=api_url, **extra)
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "--no-input", "--file", str(ledger), "ask", "What did I spend on food?"],
        cwd=tmp_path,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def test_openai_log_leaves_stderr_as_it_is_without_it(tmp_path: Path, proxy: tuple[str, list[str]]) -> None:
    api_url, bodies = proxy
    control = _ask(tmp_path, api_url)
    assert control.returncode == 0, control.stderr
    assert ANSWER in control.stdout
    # The query rows went to the proxy, so a request log would carry them.
    assert PAYEE in bodies[-1]

    for level in ("debug", "info"):
        logged = _ask(tmp_path, api_url, OPENAI_LOG=level)

        assert logged.returncode == 0, logged.stderr
        assert logged.stdout == control.stdout
        assert PAYEE not in logged.stderr
        assert "Request options" not in logged.stderr
        assert "HTTP Request" not in logged.stderr
        assert logged.stderr == control.stderr


def test_no_openai_variable_is_visible_while_the_sdk_is_imported(tmp_path: Path) -> None:
    probe = """
import json, os, sys

seen = []


class Watch:
    def find_spec(self, name, path=None, target=None):
        if name == "openai":
            seen.append(sorted(key for key in os.environ if key.startswith("OPENAI_")))


sys.meta_path.insert(0, Watch())
import cli.ask.agent  # noqa: E402,F401

print(json.dumps({"seen": seen, "after": os.environ["OPENAI_SETTING_FROM_A_LATER_RELEASE"]}))
"""
    # A name no SDK reads today stands for one a later release might.
    env = _environment(tmp_path, OPENAI_LOG="debug", OPENAI_SETTING_FROM_A_LATER_RELEASE="placeholder")
    completed = subprocess.run(
        [sys.executable, "-c", probe],
        cwd=tmp_path,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )

    assert completed.returncode == 0, completed.stderr
    # Imported once, with nothing to read; the shell keeps its settings.
    assert json.loads(completed.stdout) == {"seen": [[]], "after": "placeholder"}
