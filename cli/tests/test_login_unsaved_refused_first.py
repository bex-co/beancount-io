"""A login bea could not save is refused before the browser opens, not after the approval (w1/533).

`bea cloud login` wrote `credentials.json` only once the server had granted the
session, after the person approved this device in the browser, and that write
had no error handling: a configuration directory on a read-only volume, under a
folder that is not writable, or that is a file ended the approved login with a
raw `OSError`, exit 1, and the approval was spent. The folder is now checked
before a session is created, and a private write that still fails refuses as
every other write of a user file does (w1/529, w1/532): exit 3, naming the file
and why, with nothing half written. The server is mocked and the tokens are
synthetic.
"""

from __future__ import annotations

import errno
import json
import os
import stat
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from pytest_httpx import HTTPXMock
from typer.testing import CliRunner

from cli.auth.credentials import save_credentials, write_private
from cli.errors import AuthError, BeaError
from cli.main import app
from cli.servers import DEFAULT_API_URL
from tests.test_read_only_file_system_writes import _mount_read_only

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="statvfs, EROFS and POSIX modes")

V1 = f"{DEFAULT_API_URL}/api-gateway/v1"
READ_ONLY = (
    "it is on a read-only file system. Nothing was written; use a writable disk or remount the volume "
    "read-write, then retry."
)


@pytest.fixture
def opened(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """The pages login asked the browser to open, with no waiting between polls."""
    pages: list[str] = []
    monkeypatch.setattr("cli.auth.device_flow.time.sleep", lambda seconds: None)
    monkeypatch.setattr("cli.auth.device_flow.webbrowser.open", pages.append)
    # Login refuses to start without someone at a terminal to approve it.
    monkeypatch.setattr("cli.context._stdin_is_a_terminal", lambda: True)
    return pages


def _approved_at_the_first_poll(httpx_mock: HTTPXMock) -> None:
    httpx_mock.add_response(
        method="POST",
        url=f"{V1}/cli-sessions",
        json={
            "deviceCode": "dc",
            "userCode": "BCDF-GHJK",
            "expiresAt": "2099-01-01T00:10:00.000Z",
            "pollIntervalSeconds": 2,
        },
    )
    httpx_mock.add_response(method="GET", url=f"{V1}/cli-sessions/dc", json={"status": "AUTHORIZED"})
    httpx_mock.add_response(
        method="POST",
        url=f"{V1}/cli-sessions/dc/consume",
        json={"token": "synthetic-new-login", "expireAt": "2099-01-31T00:00:00.000Z"},
    )


def _message(result: Any) -> str:
    return " ".join(result.stderr.split())


# ── Each folder that cannot hold the login, and the words it is refused in ──


def _on_a_read_only_volume(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[Path, str]:
    volume = tmp_path / "volume"
    (volume / "bea").mkdir(parents=True)
    _mount_read_only(monkeypatch, volume)
    return volume / "bea", READ_ONLY


def _not_yet_made_on_a_read_only_volume(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[Path, str]:
    volume = tmp_path / "volume"
    volume.mkdir()
    _mount_read_only(monkeypatch, volume)
    return volume / "bea", READ_ONLY


def _in_a_folder_that_is_not_writable(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[Path, str]:
    if os.geteuid() == 0:
        pytest.skip("root writes through a 0555 folder")
    locked = tmp_path / "locked"
    locked.mkdir()
    locked.chmod(0o555)
    return locked / "bea", f"the directory {locked} is not writable. Nothing was written."


def _a_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[Path, str]:
    config = tmp_path / "bea"
    config.write_text("not a folder\n")
    return config, f"{config} is not a directory. Nothing was written; point BEA_CONFIG_DIR at a directory."


def _under_a_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> tuple[Path, str]:
    above = tmp_path / "config"
    above.write_text("not a folder\n")
    return above / "bea", f"{above} is not a directory. Nothing was written; point BEA_CONFIG_DIR at a directory."


Folder = Callable[[Path, pytest.MonkeyPatch], tuple[Path, str]]


@pytest.mark.parametrize(
    "folder",
    [
        _on_a_read_only_volume,
        _not_yet_made_on_a_read_only_volume,
        _in_a_folder_that_is_not_writable,
        _a_file,
        _under_a_file,
    ],
    ids=["read-only", "read-only-missing", "not-writable", "file", "under-a-file"],
)
def test_login_refuses_a_folder_that_cannot_hold_it_before_any_request(
    folder: Folder, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, httpx_mock: HTTPXMock, opened: list[str]
) -> None:
    """The repro: each of these took the approval first, then exited 1 with `[Errno …]`."""
    config, cause = folder(tmp_path, monkeypatch)
    monkeypatch.setenv("BEA_CONFIG_DIR", str(config))

    result = CliRunner().invoke(app, ["cloud", "login"])

    assert result.exit_code == 3, result.output
    assert result.stdout == ""
    assert f"Cannot write {config / 'credentials.json'}: {cause}" in _message(result)
    # Before a session exists, so there is no code to approve and no approval to lose.
    assert httpx_mock.get_requests() == []
    assert opened == []
    assert not (config / "credentials.json").exists()
    assert not (config / "credentials.json.tmp").exists()


def test_a_login_the_disk_still_refuses_keeps_the_old_login_and_no_staged_copy(
    bea_config_dir: Path, httpx_mock: HTTPXMock, monkeypatch: pytest.MonkeyPatch, opened: list[str]
) -> None:
    """The volume turns read-only between the check and the grant: one refusal, and the saved login stays."""
    save_credentials("synthetic-old-login", "2099-01-01T00:00:00Z", api_url=DEFAULT_API_URL)
    stored = bea_config_dir / "credentials.json"
    before = stored.read_bytes()
    _approved_at_the_first_poll(httpx_mock)
    real_replace = os.replace

    def read_only_replace(source: Any, target: Any, *args: Any, **kwargs: Any) -> None:
        if os.fspath(target) == str(stored):
            raise OSError(errno.EROFS, os.strerror(errno.EROFS), os.fspath(target))
        real_replace(source, target, *args, **kwargs)

    monkeypatch.setattr(os, "replace", read_only_replace)

    result = CliRunner().invoke(app, ["cloud", "login"])

    assert result.exit_code == 3, result.output
    assert f"Cannot write {stored}: {READ_ONLY}" in _message(result)
    assert "Logged in" not in result.output
    assert stored.read_bytes() == before
    assert [path.name for path in bea_config_dir.iterdir()] == ["credentials.json"]


# ── The writer itself: one refusal, the old file intact, no staged copy ──


@pytest.mark.parametrize(
    ("failing", "code", "kind", "said"),
    [
        ("open", errno.EACCES, AuthError, "the directory {folder} is not writable. Nothing was written."),
        ("fsync", errno.ENOSPC, BeaError, "({reason}). Nothing was written."),
        ("replace", errno.EROFS, AuthError, READ_ONLY),
    ],
    ids=["permission", "disk-full", "read-only"],
)
def test_a_private_write_that_fails_leaves_the_old_file_and_no_staged_copy(
    bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch, failing: str, code: int, kind: type[BeaError], said: str
) -> None:
    """Each step after the folder check: the file opened, synced, put in place."""
    path = bea_config_dir / "git-credential.json"
    write_private(path, json.dumps({"token": "synthetic-old"}))
    before = path.read_bytes()
    real = getattr(os, failing)

    def refusing(*args: Any, **kwargs: Any) -> Any:
        if failing != "open" or args[1] & os.O_CREAT:
            raise OSError(code, os.strerror(code), str(path))
        return real(*args, **kwargs)

    with monkeypatch.context() as patched, pytest.raises(BeaError) as caught:
        patched.setattr(os, failing, refusing)
        write_private(path, json.dumps({"token": "synthetic-new"}))

    assert type(caught.value) is kind
    expected = said.format(folder=bea_config_dir, reason=os.strerror(code))
    assert str(caught.value).startswith(f"Cannot write {path}")
    assert expected in str(caught.value)
    assert path.read_bytes() == before
    assert stat.S_IMODE(path.stat().st_mode) == stat.S_IRUSR | stat.S_IWUSR
    assert stat.S_IMODE(bea_config_dir.stat().st_mode) == stat.S_IRWXU
    assert [entry.name for entry in bea_config_dir.iterdir()] == ["git-credential.json"]
