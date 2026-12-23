"""Status and installs agree on what bea will not use, and name the variable (w1/686).

`bea engine status` promised "the next local command rebuilds it" for a
`BEA_ENGINE_DIR` every install refuses, and a `BEA_UV` that cannot be executed
failed with a bare `[Errno 13]` after "Installing the Beancount engine".
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import pytest
from typer.testing import CliRunner

from cli.engine import paths, provision
from cli.errors import EngineError
from cli.main import app

runner = CliRunner()


@pytest.fixture(autouse=True)
def installed_bea(tmp_path: Path, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """As installed: no override, and no checkout to serve the engine from."""
    monkeypatch.delenv(paths.PYTHON_ENV, raising=False)
    monkeypatch.setattr(paths, "_IMPORT_ROOT", tmp_path / "site-packages")
    # Nothing here may install: a regression fails instead of reaching the network.
    monkeypatch.setattr(provision, "_run", lambda command, **_: pytest.fail(f"ran {command}"))


def _status() -> tuple[str, dict[str, object]]:
    text = runner.invoke(app, ["engine", "status"])
    structured = runner.invoke(app, ["--json", "engine", "status"])
    assert text.exit_code == structured.exit_code == 0, text.output + structured.output
    return text.stdout, json.loads(structured.stdout)["data"]


def _assert_status_repeats_the_refusal(root: Path) -> str:
    with pytest.raises(EngineError) as refusal:
        provision.ensure_engine()
    text, data = _status()
    assert f"Provisioned: no — {refusal.value}" in text
    assert "rebuilds it" not in text and "provisions on first use" not in text
    assert data["refused"] == str(refusal.value)
    assert data["provisioned"] is False
    assert data["serving"] == {"tier": "first-use", "location": str(root)}
    return str(refusal.value)


def test_status_gives_the_refusal_an_install_gives(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    root = tmp_path / "data"
    root.mkdir()
    (root / "notes.txt").write_text("x\n")
    monkeypatch.setenv(paths.DIR_ENV, str(root))

    refusal = _assert_status_repeats_the_refusal(root)

    assert refusal.startswith(f"BEA_ENGINE_DIR points at '{root}', which holds files but no engine bea built")


@pytest.mark.skipif(sys.platform == "win32" or os.geteuid() == 0, reason="needs enforced POSIX modes")
def test_a_directory_that_cannot_be_listed_is_refused_by_name(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    root = tmp_path / "locked"
    root.mkdir()
    monkeypatch.setenv(paths.DIR_ENV, str(root))
    root.chmod(0o300)
    try:
        refusal = _assert_status_repeats_the_refusal(root)
    finally:
        root.chmod(0o700)

    assert refusal.startswith(f"BEA_ENGINE_DIR points at '{root}', which cannot be read (Permission denied)")


@pytest.mark.parametrize("override", [True, False], ids=["BEA_ENGINE_DIR", "default"])
@pytest.mark.parametrize("state", ["missing", "empty", "incomplete"])
def test_status_keeps_its_line_where_bea_does_install(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, state: str, override: bool
) -> None:
    if override:
        monkeypatch.setenv(paths.DIR_ENV, str(tmp_path / "engine"))
    else:
        monkeypatch.delenv(paths.DIR_ENV, raising=False)
        monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path / "share"))
    root = paths.engine_root()
    if state != "missing":
        root.mkdir(parents=True)
    if state == "incomplete":
        # The default location is bea's own, marked or not.
        (root / (provision.ENGINE_MARKER if override else "stale.txt")).write_text("bea engine 0.0.0\n")

    text, data = _status()

    lines = text.splitlines()
    promise = " (the engine there is incomplete; the next local command rebuilds it)" if state == "incomplete" else ""
    assert f"Provisioned: no{promise}" in lines
    assert f"Serving from: not provisioned; provisions on first use ({root})" in lines
    assert "refused" not in data


@pytest.mark.parametrize("kind", ["directory", "file"])
def test_a_uv_override_that_cannot_run_is_refused_before_installing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, kind: str
) -> None:
    if kind == "file" and sys.platform == "win32":
        pytest.skip("Windows has no execute bit")
    target = tmp_path / "not-uv"
    if kind == "directory":
        target.mkdir()
    else:
        target.write_text("x\n")
        target.chmod(0o644)
    root = tmp_path / "engine"
    monkeypatch.setenv(paths.DIR_ENV, str(root))
    monkeypatch.setenv(provision.UV_ENV, str(target))

    result = runner.invoke(app, ["engine", "enable", "beangulp"])

    assert result.exit_code == 1, result.output
    assert f"BEA_UV points at '{target}', which is not an executable file. Correct or unset BEA_UV." in " ".join(
        result.stderr.split()
    )
    assert "[Errno" not in result.output and "Installing" not in result.output
    assert not root.exists()
