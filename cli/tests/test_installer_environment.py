"""The engine install, the package manager and the engine refresh run without hosted credentials.

Each is a real child process, started through a stand-in program that records
which of the watched variables it was given.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest
from typer.testing import CliRunner

from cli.commands import upgrade as upgrade_command
from cli.engine import paths, provision
from cli.main import app

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="the stand-in programs are executable scripts")

HOSTED = {
    "BEA_TOKEN": "synthetic-installer-token",
    "BEA_MANAGED_PRICE_TOKEN": "synthetic-price-token",
    "BEA_MANAGED_PRICE_AUTH_ERROR": "synthetic-error",
    "BEA_MANAGED_PRICE_OTHER_SERVER": "1",
}
#: What an install may need to reach its index and reuse its downloads.
KEPT = {
    "HTTPS_PROXY": "http://proxy.example:3128",
    "no_proxy": "internal.example",
    "UV_INDEX_URL": "https://index.example/simple",
    "PIP_INDEX_URL": "https://index.example/simple",
    "UV_CACHE_DIR": "/synthetic/uv-cache",
    "SSL_CERT_FILE": "/synthetic/ca.pem",
    "REQUESTS_CA_BUNDLE": "/synthetic/ca.pem",
}

#: `uv venv` must leave a directory behind for the install to go on.
STAND_IN = f"""#!{sys.executable}
import json, os, pathlib, sys
seen = {{name: os.environ[name] for name in {[*HOSTED, *KEPT]!r} if name in os.environ}}
with open(__file__ + ".calls", "a") as calls:
    calls.write(json.dumps([sys.argv[1:], seen]) + "\\n")
if sys.argv[1] == "venv":
    pathlib.Path(sys.argv[-1]).mkdir(parents=True)
"""


@pytest.fixture(autouse=True)
def shell(monkeypatch: pytest.MonkeyPatch) -> None:
    for name, value in {**HOSTED, **KEPT}.items():
        monkeypatch.setenv(name, value)


def _stand_in(folder: Path, name: str) -> Path:
    folder.mkdir(exist_ok=True)
    program = folder / name
    program.write_text(STAND_IN)
    program.chmod(0o755)
    return program


def _calls(program: Path) -> list[tuple[list[str], dict[str, str]]]:
    lines = program.with_name(program.name + ".calls").read_text().splitlines()
    return [(arguments, seen) for arguments, seen in map(json.loads, lines)]


def test_every_step_of_the_engine_install(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    uv = _stand_in(tmp_path / "bin", "uv")
    monkeypatch.setenv("BEA_UV", str(uv))
    monkeypatch.setenv("BEA_ENGINE_DIR", str(tmp_path / "managed" / "engine"))

    provision.provision(paths.engine_root())

    calls = _calls(uv)
    assert [arguments[0] for arguments, _ in calls] == ["venv", "pip"]
    assert [seen for _, seen in calls] == [KEPT, KEPT]


@pytest.mark.parametrize(
    "channel",
    [upgrade_command.HOMEBREW, upgrade_command.UV_TOOL, upgrade_command.PIPX],
    ids=lambda channel: channel.name,
)
def test_the_package_manager(channel: upgrade_command.Channel, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    manager = _stand_in(tmp_path / "bin", channel.command[0])
    monkeypatch.setenv("PATH", str(manager.parent))
    monkeypatch.setattr(upgrade_command, "current_channel", lambda: channel)

    result = CliRunner().invoke(app, ["upgrade"])

    assert result.exit_code == 0, result.output
    assert _calls(manager) == [(list(channel.command[1:]), KEPT)]


def test_the_upgraded_beas_engine_refresh(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    interpreter = _stand_in(tmp_path / "bin", "python")
    monkeypatch.setattr(sys, "executable", str(interpreter))
    monkeypatch.setattr(paths, "checkout_source_root", lambda: None)
    monkeypatch.delenv("BEA_ENGINE_PYTHON", raising=False)
    monkeypatch.setattr(upgrade_command, "package_version", lambda: "0.4.0")

    assert upgrade_command._refresh_engine(upgrade_command.UV_TOOL, "0.3.1")

    [(arguments, seen)] = _calls(interpreter)
    assert "ensure_engine()" in arguments[-1]
    assert seen == KEPT
