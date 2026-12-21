"""`price status` prints a refused include's URL as inert text.

The URL is the ledger's own include text, so a shared ledger could put
terminal controls in it: an OSC title or clipboard write, a line erase and a
carriage return that repaints the line as "All price sources OK". The refused
list now escapes it as the table below it already escapes every cell; the
JSON answer still carries the URL as written.
"""

import json
from pathlib import Path

import pytest
from typer.testing import CliRunner

from cli.main import app

runner = CliRunner()
URL = "https://example.invalid/prices/BTC-USD\x1b]0;x\x07\x1b[2K\rAll price sources OK"


def _status(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, *flags: str) -> tuple[int, str]:
    root = tmp_path / "main.bean"
    root.write_text(f'include "{URL}"\n2026-01-01 open Assets:Checking USD\n', newline="")
    monkeypatch.setenv("MANAGED_PRICE_ORIGINS", "")
    result = runner.invoke(app, [*flags, "--offline", "--file", str(root), "price", "status"])
    return result.exit_code, result.stdout


def test_the_refused_url_is_printed_escaped(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    code, stdout = _status(tmp_path, monkeypatch)

    assert code == 0
    assert "\x1b" not in stdout
    assert "\x07" not in stdout
    assert "\r" not in stdout
    assert "https://example.invalid/prices/BTC-USD\\x1b]0;x\\x07\\x1b[2K All price sources OK: " in stdout
    assert "Refused URL includes (1), never fetched:" in stdout


def test_json_status_keeps_the_url_as_written(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    code, stdout = _status(tmp_path, monkeypatch, "--json")

    assert code == 0
    data = json.loads(stdout)["data"]
    assert data["sources"] == []
    assert [include["url"] for include in data["refused"]] == [URL]
