"""On Windows a program is taken from `PATH`, never from the folder `bea` runs in.

Off Windows these patch the platform. `shutil` then takes its Windows search,
except for the one question it puts to the Windows API, answered here the way
Windows does by default.
"""

from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path

import pytest

from cli.commands import upgrade
from cli.commands.cloud.git import helper
from cli.commands.cloud.ledger import manager
from cli.engine import launch, provision
from cli.errors import EngineError, UsageError
from cli.main import app
from cli.paths import find_program, program_to_start


@pytest.fixture
def project(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A Windows working directory that holds its own uv, git and bea."""
    folder = tmp_path / "project"
    folder.mkdir()
    for name in ("uv", "git", "bea"):
        _program(folder, name)
    monkeypatch.chdir(folder)
    monkeypatch.delenv("BEA_UV", raising=False)
    monkeypatch.setenv("PATHEXT", ".exe")
    monkeypatch.setenv("PATH", str(tmp_path / "empty"))
    if sys.platform != "win32":
        monkeypatch.setattr(shutil, "_win_path_needs_curdir", lambda _cmd, _mode: True)
        monkeypatch.setattr(sys, "platform", "win32")
    return folder


def _program(folder: Path, name: str) -> str:
    folder.mkdir(exist_ok=True)
    program = folder / f"{name}.exe"
    program.touch(mode=0o755)
    return str(program)


def test_python_itself_would_take_the_planted_program(project: Path) -> None:
    """The search these tests guard against; without it they would prove nothing."""
    assert os.path.abspath(shutil.which("uv") or "") == str(project / "uv.exe")


def test_the_engine_install_does_not_take_uv_from_the_current_folder(project: Path) -> None:
    with pytest.raises(EngineError, match="not found on PATH"):
        provision._find_uv()


@pytest.mark.parametrize("before", ["", os.pathsep], ids=["only entry", "after an empty entry"])
def test_the_engine_install_takes_the_uv_on_path(
    before: str, project: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    installed = _program(tmp_path / "installed", "uv")
    monkeypatch.setenv("PATH", before + str(tmp_path / "installed"))

    assert provision._find_uv() == installed


@pytest.mark.parametrize("entry", [".", "absolute"])
def test_a_path_that_names_the_current_folder_is_obeyed(
    entry: str, project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("PATH", str(project) if entry == "absolute" else entry)

    assert provision._find_uv() == str(project / "uv.exe")


def test_bea_uv_may_name_the_current_folder(project: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BEA_UV", "uv.exe")

    assert provision._find_uv() == str(project / "uv.exe")


def test_an_unset_path_finds_nothing(project: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("PATH")

    assert find_program("uv") is None


def test_git_is_not_taken_from_the_current_folder(project: Path) -> None:
    with pytest.raises(UsageError, match="git executable not found"):
        manager.ensure_git_available()
    with pytest.raises(manager.CloneError, match="could not start git"):
        manager.clone_ledger("ssh://git@example.com/owner/books.git", project / "books")


def test_git_is_started_by_its_full_path(project: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    installed = _program(tmp_path / "installed", "git")
    monkeypatch.setenv("PATH", str(tmp_path / "installed"))
    started: list[str] = []

    def record(command: list[str], **_: object) -> None:
        started.append(command[0])
        raise OSError("recorded")

    monkeypatch.setattr(launch, "run_captured", record)

    manager.ensure_git_available()
    with pytest.raises(manager.CloneError):
        manager.clone_ledger("ssh://git@example.com/owner/books.git", project / "books")
    with pytest.raises(helper.BeaError):
        helper._git_config("--list")

    assert started == [installed, installed]


def test_the_credential_helper_is_not_the_current_folders_bea(
    project: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(sys, "argv", ["bea"])
    assert helper.helper_command().startswith("!bea ")

    installed = _program(tmp_path / "installed", "bea")
    monkeypatch.setenv("PATH", str(tmp_path / "installed"))
    assert installed in helper.helper_command()


def test_upgrade_does_not_run_the_current_folders_manager(project: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from typer.testing import CliRunner

    monkeypatch.setattr(upgrade, "current_channel", lambda: upgrade.UV_TOOL)
    monkeypatch.setattr(upgrade.subprocess, "run", lambda *_, **__: pytest.fail("started a program"))

    result = CliRunner().invoke(app, ["upgrade"])

    assert result.exit_code == 2, result.output
    assert "'uv' is not on PATH" in result.stderr


def test_only_an_exe_is_started_by_a_bare_name(project: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """As before: Windows never started a `git.cmd` for a bare `git`."""
    (tmp_path / "installed").mkdir()
    (tmp_path / "installed" / "git.cmd").touch(mode=0o755)
    monkeypatch.setenv("PATH", str(tmp_path / "installed"))
    monkeypatch.setenv("PATHEXT", os.pathsep.join((".exe", ".cmd")))

    with pytest.raises(FileNotFoundError):
        program_to_start("git")
