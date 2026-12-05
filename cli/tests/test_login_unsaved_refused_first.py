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
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

import httpx
import pytest
from pytest_httpx import HTTPXMock
from typer.testing import CliRunner

from cli.auth.credentials import require_private_destination, save_credentials, write_private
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


def _staged_copies(config: Path) -> list[Path]:
    """What `write_private` stages under, a name of its own on every write (w1/535)."""
    return sorted(config.glob("credentials.json.*.tmp"))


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
    assert _staged_copies(config) == []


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
        # The folder is writable, so the refusal does not blame it (w1/534).
        ("open", errno.EACCES, AuthError, "({reason}). Nothing was written."),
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
    assert "not writable" not in str(caught.value)
    expected = said.format(reason=os.strerror(code))
    assert str(caught.value).startswith(f"Cannot write {path}")
    assert expected in str(caught.value)
    assert path.read_bytes() == before
    assert stat.S_IMODE(path.stat().st_mode) == stat.S_IRUSR | stat.S_IWUSR
    assert stat.S_IMODE(bea_config_dir.stat().st_mode) == stat.S_IRWXU
    assert [entry.name for entry in bea_config_dir.iterdir()] == ["git-credential.json"]


def test_two_private_writes_at_once_both_succeed_and_leave_one_whole_file(
    bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Both writers hold a staged copy before either renames it, the race at its widest (w1/535).

    Under one shared staging name, the second removed the first one's copy,
    the first renamed the second's token into place, and the second failed
    with "Nothing was written" over a file that had changed.
    """
    path = bea_config_dir / "git-credential.json"
    write_private(path, json.dumps({"token": "synthetic-old"}))
    both_staged = threading.Barrier(2, timeout=60)
    fsync = os.fsync

    def synced_once_both_have_staged(fd: int) -> None:
        fsync(fd)
        both_staged.wait()

    monkeypatch.setattr(os, "fsync", synced_once_both_have_staged)
    payloads = [json.dumps({"token": f"synthetic-{writer}"}) for writer in ("first", "second")]
    failures: list[BaseException] = []

    def write(payload: str) -> None:
        try:
            write_private(path, payload)
        except BaseException as exc:  # noqa: BLE001 - reported by the assertion below
            failures.append(exc)

    writers = [threading.Thread(target=write, args=(payload,)) for payload in payloads]
    for writer in writers:
        writer.start()
    for writer in writers:
        writer.join(timeout=120)

    assert failures == []
    assert path.read_text() in payloads
    assert stat.S_IMODE(path.stat().st_mode) == stat.S_IRUSR | stat.S_IWUSR
    assert [entry.name for entry in bea_config_dir.iterdir()] == ["git-credential.json"]


# ── The file itself, in a folder that is writable (w1/534) ──
#
# The folder check passed for each of these, then the grant was spent on a
# write that failed at the file: a directory or a FIFO in its place, or an
# immutable file. The last was blamed on "the directory … is not writable",
# which it was not.


def _a_directory_in_its_place(config: Path, mark: Callable[[Path], None]) -> str:
    (config / "credentials.json").mkdir(parents=True)
    return "it is a directory. Nothing was written; move it out of the way, then retry."


def _a_fifo_in_its_place(config: Path, mark: Callable[[Path], None]) -> str:
    config.mkdir()
    os.mkfifo(config / "credentials.json")
    return "it is not a regular file. Nothing was written; move it out of the way, then retry."


def _an_immutable_file(config: Path, mark: Callable[[Path], None]) -> str:
    save_credentials("synthetic-old-login", "2099-01-01T00:00:00Z", api_url=DEFAULT_API_URL)
    stored = config / "credentials.json"
    mark(stored)
    return (
        f"it is marked immutable (the uchg flag). Nothing was written; clear it with 'chflags nouchg {stored}', "
        "then retry."
    )


Destination = Callable[[Path, Callable[[Path], None]], str]
_FLAGGED = {_an_immutable_file}


@pytest.mark.parametrize(
    "destination",
    [_a_directory_in_its_place, _a_fifo_in_its_place, _an_immutable_file],
    ids=["directory", "fifo", "immutable"],
)
def test_login_refuses_a_file_it_could_not_replace_before_any_request(
    destination: Destination,
    bea_config_dir: Path,
    request: pytest.FixtureRequest,
    httpx_mock: HTTPXMock,
    opened: list[str],
) -> None:
    """The repro: each took the approval first, then exited 1, or 3 calling a writable folder "not writable"."""
    mark = request.getfixturevalue("immutable") if destination in _FLAGGED else _never
    cause = destination(bea_config_dir, mark)
    before = sorted(entry.name for entry in bea_config_dir.iterdir())

    result = CliRunner().invoke(app, ["cloud", "login"])

    assert result.exit_code == 3, result.output
    assert result.stdout == ""
    assert f"Cannot write {bea_config_dir / 'credentials.json'}: {cause}" in _message(result)
    assert "not writable" not in result.stderr
    assert httpx_mock.get_requests() == []
    assert opened == []
    assert sorted(entry.name for entry in bea_config_dir.iterdir()) == before


def _never(path: Path) -> None:
    raise AssertionError("this case marks no file")


def test_a_link_in_the_files_place_is_replaced_not_refused(bea_config_dir: Path, tmp_path: Path) -> None:
    """The rename replaces the link rather than following it."""
    bea_config_dir.mkdir()
    (bea_config_dir / "credentials.json").symlink_to(tmp_path / "elsewhere.json")
    path = bea_config_dir / "credentials.json"

    require_private_destination(path)
    write_private(path, json.dumps({"token": "synthetic"}))

    assert path.is_file() and not path.is_symlink()
    assert not (tmp_path / "elsewhere.json").exists()
    assert sorted(entry.name for entry in bea_config_dir.iterdir()) == ["credentials.json"]


@pytest.mark.parametrize("left", ["file", "directory", "immutable"])
def test_what_an_older_bea_left_staged_no_longer_stands_in_the_way(
    left: str, bea_config_dir: Path, request: pytest.FixtureRequest, httpx_mock: HTTPXMock, opened: list[str]
) -> None:
    """bea 0.5.0 staged every write as `credentials.json.tmp`; a leftover there refused the login (w1/534).

    Each write now stages under a name of its own (w1/535), so whatever is
    left under the old name is neither in the way nor bea's to touch.
    """
    bea_config_dir.mkdir()
    staged = bea_config_dir / "credentials.json.tmp"
    if left == "directory":
        staged.mkdir()
    else:
        staged.write_text("left behind\n")
        if left == "immutable":
            request.getfixturevalue("immutable")(staged)
    _approved_at_the_first_poll(httpx_mock)

    result = CliRunner().invoke(app, ["cloud", "login"])

    assert result.exit_code == 0, result.output
    assert json.loads((bea_config_dir / "credentials.json").read_text())["token"] == "synthetic-new-login"
    assert staged.is_dir() if left == "directory" else staged.read_text() == "left behind\n"
    assert sorted(entry.name for entry in bea_config_dir.iterdir()) == ["credentials.json", "credentials.json.tmp"]


def test_a_directory_put_in_the_way_after_the_check_is_named_after_the_approval(
    bea_config_dir: Path, httpx_mock: HTTPXMock, opened: list[str]
) -> None:
    """Between the check and the grant: the save names what refused it, not the writable folder."""
    save_credentials("synthetic-old-login", "2099-01-01T00:00:00Z", api_url=DEFAULT_API_URL)
    stored = bea_config_dir / "credentials.json"

    def in_the_way(request: httpx.Request) -> httpx.Response:
        stored.unlink()
        stored.mkdir()
        return httpx.Response(200, json={"status": "AUTHORIZED"})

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
    httpx_mock.add_callback(in_the_way, method="GET", url=f"{V1}/cli-sessions/dc")
    httpx_mock.add_response(
        method="POST",
        url=f"{V1}/cli-sessions/dc/consume",
        json={"token": "synthetic-new-login", "expireAt": "2099-01-31T00:00:00.000Z"},
    )

    result = CliRunner().invoke(app, ["cloud", "login"])

    assert result.exit_code == 3, result.output
    assert (
        f"Cannot write {stored}: it is a directory. Nothing was written; move it out of the way, then retry."
    ) in _message(result)
    assert "not writable" not in result.stderr
    assert stored.is_dir() and list(stored.iterdir()) == []
    assert _staged_copies(bea_config_dir) == []
