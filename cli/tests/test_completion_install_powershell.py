"""`--install-completion` for PowerShell leaves the execution policy alone (w1/687).

Typer's installer ran `Set-ExecutionPolicy Unrestricted -Scope CurrentUser`
before it wrote the profile, and bea said nothing about it. These tests run a
stand-in `pwsh` that records its arguments; no real PowerShell is involved.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
ALLOW = "Set-ExecutionPolicy RemoteSigned -Scope CurrentUser"

# The script names the program it was asked by, so it has to be called `bea`.
RUN = "from cli.main import app; app(prog_name='bea')"

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="the stand-in pwsh is a POSIX shell script")

STAND_IN = """#!/bin/sh
echo "$@" >> "$STUB_DIR/calls"
case "$*" in
  *Get-ExecutionPolicy*) echo "${PSExecutionPolicyPreference:-$STUB_POLICY}" ;;
  *profile*) [ -z "$STUB_BROKEN" ] || exit 1; echo "$STUB_PROFILE" ;;
esac
"""


class Sandbox:
    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self.bin = folder / "bin"
        self.bin.mkdir()
        self.profile = folder / "Développement" / "profile.ps1"

    def add_pwsh(self) -> None:
        stub = self.bin / "pwsh"
        stub.write_text(STAND_IN)
        stub.chmod(0o755)

    def install(self, policy: str = "RemoteSigned", **extra: str) -> subprocess.CompletedProcess[str]:
        dropped = ("BEA_", "XDG_", "ZDOTDIR", "PSEXECUTIONPOLICY")
        env = {k: v for k, v in os.environ.items() if not k.upper().startswith(dropped)}
        env.update(
            HOME=str(self.folder / "home"),
            BEA_CONFIG_DIR=str(self.folder / "config"),
            XDG_CACHE_HOME=str(self.folder / "cache"),
            XDG_DATA_HOME=str(self.folder / "data"),
            BEA_NO_UPDATE_NOTIFIER="1",
            PYTHONPATH=str(ROOT / "src"),
            PYTHONUTF8="1",
            # Nothing else: a machine may have a real pwsh in /usr/bin.
            PATH=str(self.bin),
            STUB_DIR=str(self.folder),
            STUB_POLICY=policy,
            STUB_PROFILE=str(self.profile),
            **extra,
        )
        return subprocess.run(
            [sys.executable, "-c", RUN, "--shell", "pwsh", "--install-completion"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            env=env,
            cwd=self.folder,
        )

    @property
    def calls(self) -> str:
        return (self.folder / "calls").read_text()


@pytest.fixture
def sandbox(tmp_path: Path) -> Sandbox:
    box = Sandbox(tmp_path)
    box.add_pwsh()
    return box


def test_the_script_is_added_and_the_policy_is_not_touched(sandbox: Sandbox) -> None:
    sandbox.profile.parent.mkdir()
    sandbox.profile.write_text("Set-Alias ll ls")  # no newline at the end

    first = sandbox.install()
    assert first.returncode == 0, first.stderr
    assert f"pwsh completion installed in {sandbox.profile}" in first.stdout
    assert "ExecutionPolicy" not in first.stdout
    assert "Set-ExecutionPolicy" not in sandbox.calls

    written = sandbox.profile.read_text()
    assert written.startswith("Set-Alias ll ls\n")
    assert written.count("Register-ArgumentCompleter -Native -CommandName bea ") == 1

    assert sandbox.install().returncode == 0
    assert sandbox.profile.read_text() == written


@pytest.mark.parametrize("policy", ["Restricted", "AllSigned"])
def test_a_policy_that_blocks_the_profile_is_named_with_the_command(sandbox: Sandbox, policy: str) -> None:
    # The variable is how a session started with `-ExecutionPolicy Bypass`
    # passes that on; the user's next terminal does not have it.
    result = sandbox.install(policy, PSExecutionPolicyPreference="Bypass")

    assert result.returncode == 0, result.stderr
    assert f"execution policy is {policy}" in result.stdout
    assert ALLOW in result.stdout
    assert "Set-ExecutionPolicy" not in sandbox.calls
    assert "Register-ArgumentCompleter" in sandbox.profile.read_text()


def test_no_reported_profile_is_a_failure(sandbox: Sandbox) -> None:
    result = sandbox.install(STUB_BROKEN="1")

    assert result.returncode == 1
    assert "did not report the path of its profile" in result.stderr
    assert "installed in" not in result.stdout


def test_a_missing_powershell_is_named(tmp_path: Path) -> None:
    result = Sandbox(tmp_path).install()

    assert result.returncode == 2
    assert "Cannot run pwsh" in result.stderr
