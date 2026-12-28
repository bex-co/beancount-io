"""The engine install takes no uv settings from the folder `bea` runs in.

uv reads `uv.toml` from its working directory, so a project's settings used to
steer bea's own engine install. These run the real uv, offline.
"""

from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path

import pytest

from cli.engine import paths, provision
from cli.errors import EngineError

# Any uv command that reads this refuses to run.
REFUSING_CONFIG = 'required-version = "==0.0.1"\n'


@pytest.fixture
def project(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A working directory with its own uv.toml, and an engine install that needs no network."""
    folder = tmp_path / "project"
    folder.mkdir()
    (folder / "uv.toml").write_text(REFUSING_CONFIG)
    empty_lock = tmp_path / "empty.lock"
    empty_lock.write_text("")
    manifest = {**paths.manifest(), "requires_python": sys.executable}
    monkeypatch.setattr(paths, "manifest", lambda: manifest)
    monkeypatch.setattr(provision, "_lockfile", lambda: empty_lock)
    monkeypatch.setenv("BEA_ENGINE_DIR", str(tmp_path / "managed" / "engine"))
    monkeypatch.setenv("UV_CACHE_DIR", str(tmp_path / "uv-cache"))
    monkeypatch.setenv("UV_OFFLINE", "1")
    monkeypatch.delenv("BEA_UV", raising=False)
    monkeypatch.chdir(folder)
    return folder


def _real_uv() -> str:
    uv = shutil.which("uv")
    assert uv is not None, "these tests need uv on PATH"
    return uv


def test_a_project_uv_toml_does_not_steer_the_engine_install(project: Path) -> None:
    root = paths.engine_root()

    provision.provision(root)

    assert (root / provision.ENGINE_MARKER).is_file()
    assert paths.venv_python(root).exists()


@pytest.mark.skipif(sys.platform == "win32", reason="a relative path cannot cross Windows drives")
@pytest.mark.parametrize("source", ["BEA_UV", "PATH"])
def test_a_relative_uv_still_names_the_same_file(source: str, project: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    (project / "tools").mkdir()
    (project / "tools" / "uv").symlink_to(_real_uv())
    if source == "BEA_UV":
        monkeypatch.setenv("BEA_UV", os.path.join("tools", "uv"))
    else:
        monkeypatch.setenv("PATH", "tools", prepend=os.pathsep)
    root = paths.engine_root()

    provision.provision(root)

    assert paths.venv_python(root).exists()


@pytest.mark.skipif(sys.platform == "win32", reason="uv keeps user settings under APPDATA on Windows")
def test_the_users_own_uv_config_still_applies(project: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    own = tmp_path / "xdg" / "uv" / "uv.toml"
    own.parent.mkdir(parents=True)
    own.write_text(REFUSING_CONFIG)
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "xdg"))

    with pytest.raises(EngineError) as failure:
        provision.provision(paths.engine_root())

    assert "0.0.1" in "\n".join(failure.value.details or [])
