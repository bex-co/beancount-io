"""`bea cloud ledger show` and `delete --dry-run` say what a ledger's `size` measures (w1/598).

The field is the Git server's repository size, history included, in KiB. Text
output printed it as a bare `size: 4313`, which reads as bytes, the unit REST
used to claim and the one the size limit's own read (`…/size`) counts in. Text
now names the unit; `--json` keeps the server's number unchanged.
Server responses are simulated with pytest-httpx.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
from pytest_httpx import HTTPXMock
from typer.testing import CliRunner

from cli.main import app

_API = "https://api.example"
_LEDGER_URL = f"{_API}/api-gateway/v1/ledgers/alice/books"
_SPEC_URL = f"{_API}/api-gateway/v1/openapi.json"
_CLI_DIR = Path(__file__).parent.parent
_PINNED_SPEC: dict[str, Any] = json.loads((_CLI_DIR / "openapi" / "v1.json").read_text())
_SHOWN = "size: 4,313 KiB (Git storage, history included)\n"

_LEDGER = {
    "id": "alice/books",
    "name": "books",
    "fullName": "alice/books",
    "description": None,
    "httpUrl": "https://example.test/alice/books.git",
    "sshUrl": "git@example.test:alice/books.git",
    "private": True,
    "empty": False,
    "size": 4313,
    "createdAt": "2026-10-03T00:00:00Z",
    "updatedAt": "2026-10-03T00:00:00Z",
}
_PREVIEW = {
    "ledgerId": "alice/books",
    "dryRun": True,
    "preview": {
        "ledgerId": "alice/books",
        "name": "books",
        "description": None,
        "private": True,
        "empty": False,
        "size": 4313,
        "warnings": ["Deleting a ledger is permanent."],
    },
}


@pytest.fixture(autouse=True)
def _cloud(logged_in: None, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BEA_API_URL", _API)


@pytest.mark.parametrize("as_json", [False, True])
def test_show_names_the_unit_in_text_and_keeps_the_number_in_json(httpx_mock: HTTPXMock, as_json: bool) -> None:
    httpx_mock.add_response(method="GET", url=_LEDGER_URL, json=_LEDGER)

    result = CliRunner().invoke(app, [*(["--json"] if as_json else []), "cloud", "ledger", "show", "alice/books"])

    assert result.exit_code == 0, result.output
    if as_json:
        assert json.loads(result.stdout)["data"]["size"] == 4313
        assert "KiB" not in result.stdout
    else:
        assert _SHOWN in result.stdout
        assert "size: 4313\n" not in result.stdout


@pytest.mark.parametrize("as_json", [False, True])
def test_the_delete_preview_names_the_unit_in_text_and_keeps_the_number_in_json(
    httpx_mock: HTTPXMock, as_json: bool
) -> None:
    httpx_mock.add_response(method="GET", url=_SPEC_URL, json=_PINNED_SPEC)
    httpx_mock.add_response(method="DELETE", url=_LEDGER_URL, json=_PREVIEW)

    args = ["--no-input", *(["--json"] if as_json else []), "cloud", "ledger", "delete", "alice/books", "--dry-run"]
    result = CliRunner().invoke(app, args)

    assert result.exit_code == 0, result.output
    if as_json:
        assert json.loads(result.stdout)["data"]["preview"]["size"] == 4313
        assert "KiB" not in result.stdout
    else:
        assert _SHOWN in result.stdout
        assert "was not deleted" in result.stdout


def test_the_unit_follows_the_contract_or_generation_fails(tmp_path: Path) -> None:
    """The label is checked against the spec: a server that says bytes again fails codegen."""
    spec = json.loads(json.dumps(_PINNED_SPEC))
    spec["components"]["schemas"]["LedgerDeletePreview"]["properties"]["size"]["description"] = (
        "Its current size in bytes."
    )
    scratch = tmp_path / "spec.json"
    scratch.write_text(json.dumps(spec))

    result = subprocess.run(
        [sys.executable, str(_CLI_DIR / "scripts" / "gen_cloud_commands.py"), "--spec", str(scratch)]
        + ["--out", str(tmp_path / "out")],
        capture_output=True,
        text=True,
    )

    assert result.returncode != 0
    assert "deleteLedger" in result.stderr
    assert "KiB" in result.stderr
