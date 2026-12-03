"""`AGENTS.md` and its `CLAUDE.md` bridge are written whole or not at all (w1/481).

`init --existing` and `init --agent-files` wrote the agent files straight into
place, so a full disk or a file-size limit left a cut-off `AGENTS.md`, or one
without its bridge. The `OSError` reached the stdout handler and read "Could
not write output", and the retry kept bea's own fragment as the user's file
and never wrote `CLAUDE.md`. A file-size limit stands in for a full disk.
"""

from __future__ import annotations

import errno
import json
import os
import resource
import signal
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from cli.agent_guidance import CLAUDE_BRIDGE
from cli.main import app
from tests.report_helpers import bea, run_env

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="RLIMIT_FSIZE")

LEDGER = 'option "operating_currency" "USD"\n\n2024-01-01 open Assets:Bank USD\n2024-01-01 open Expenses:Food USD\n'


def _limited(size: int):  # type: ignore[no-untyped-def]
    def limit() -> None:
        signal.signal(signal.SIGXFSZ, signal.SIG_IGN)
        resource.setrlimit(resource.RLIMIT_FSIZE, (size, size))

    return limit


def _bea_limited(tmp_path: Path, size: int, *argv: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *argv],
        env=run_env(tmp_path),
        cwd=tmp_path,
        preexec_fn=_limited(size),
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=300,
        check=False,
    )


def _books(tmp_path: Path) -> Path:
    folder = tmp_path / "l"
    folder.mkdir()
    (folder / "main.bean").write_text(LEDGER)
    return folder


def test_existing_under_a_size_limit_leaves_no_agents_file_and_a_retry_writes_both(tmp_path: Path) -> None:
    folder = _books(tmp_path)

    run = _bea_limited(tmp_path, 512, "init", "--existing", str(folder / "main.bean"))

    assert run.returncode == 1, run.stderr
    assert f"Cannot write {folder / 'AGENTS.md'} (File too large); nothing was written." in run.stderr
    assert "Could not write output" not in run.stderr
    assert sorted(path.name for path in folder.iterdir()) == ["main.bean"]

    retry = bea(["init", "--existing", str(folder / "main.bean")], tmp_path)

    assert retry.returncode == 0, retry.stderr
    assert "Wrote AGENTS.md and CLAUDE.md" in retry.stdout
    assert (folder / "AGENTS.md").read_text().startswith("# Ledger instructions\n")
    assert (folder / "CLAUDE.md").read_text() == CLAUDE_BRIDGE


@pytest.mark.parametrize("as_json", [False, True], ids=["text", "json"])
def test_a_bridge_the_disk_refuses_takes_agents_md_back_and_a_retry_writes_both(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, as_json: bool
) -> None:
    """`AGENTS.md` fit and `CLAUDE.md` did not: the pair is not left half-written."""
    folder = _books(tmp_path)
    claude = folder / "CLAUDE.md"
    real_open = Path.open

    class Full:
        """The created file, refusing its content as a full disk does."""

        def __init__(self, handle: Any) -> None:
            self._handle = handle

        def __getattr__(self, name: str) -> Any:
            return getattr(self._handle, name)

        def __enter__(self) -> Full:
            return self

        def __exit__(self, *exc: object) -> None:
            self._handle.close()

        def write(self, text: str) -> int:
            raise OSError(errno.ENOSPC, os.strerror(errno.ENOSPC))

    def open_(path: Path, mode: str = "r", *args: Any, **kwargs: Any) -> Any:
        handle = real_open(path, mode, *args, **kwargs)
        return Full(handle) if path == claude and "x" in mode else handle

    argv = [*(["--json"] if as_json else []), "init", "--existing", str(folder / "main.bean")]
    with monkeypatch.context() as patch:
        patch.setattr(Path, "open", open_)
        refused = CliRunner().invoke(app, argv)

    assert refused.exit_code == 1, refused.output
    message = json.loads(refused.stderr)["error"]["message"] if as_json else refused.stderr
    assert (
        f"Cannot write {claude} (No space left on device); the AGENTS.md written before it was removed, "
        "so nothing was written."
    ) in message
    assert "Could not write output" not in refused.stderr
    assert sorted(path.name for path in folder.iterdir()) == ["main.bean"]

    retry = CliRunner().invoke(app, argv)

    assert retry.exit_code == 0, retry.output
    assert (folder / "AGENTS.md").is_file()
    assert claude.read_text() == CLAUDE_BRIDGE


@pytest.mark.parametrize("as_json", [False, True], ids=["text", "json"])
def test_agent_files_under_a_size_limit_say_the_ledger_was_made_and_how_to_finish(
    tmp_path: Path, as_json: bool
) -> None:
    ledger = tmp_path / "books" / "main.bean"
    argv = [*(["--json"] if as_json else []), "--no-input", "init", str(ledger), "--currency", "USD"]

    # Room for the new ledger, not for its AGENTS.md.
    run = _bea_limited(tmp_path, 1024, *argv, "--date", "2026-01-01", "--agent-files")

    assert run.returncode == 1, run.stderr
    expected = (
        f"Created {ledger} with 14 accounts in USD. Cannot write {ledger.parent / 'AGENTS.md'} (File too large); "
        f"no agent file was written. Write them with: bea init --existing {ledger}"
    )
    if as_json:
        error = json.loads(run.stderr)["error"]
        assert error["message"] == expected
        assert error["exit_code"] == 1
        assert error["result"]["created"] == str(ledger)
        assert error["result"]["agent_files"] == {"AGENTS.md": "failed", "CLAUDE.md": "skipped"}
    else:
        assert expected in run.stderr
    assert "Could not write output" not in run.stderr
    assert sorted(path.name for path in ledger.parent.iterdir()) == ["main.bean"]
    assert bea(["--file", str(ledger), "check"], tmp_path).returncode == 0

    finish = bea(["init", "--existing", str(ledger)], tmp_path)

    assert finish.returncode == 0, finish.stderr
    assert (ledger.parent / "CLAUDE.md").read_text() == CLAUDE_BRIDGE


@pytest.mark.skipif(os.name == "posix" and os.geteuid() == 0, reason="root writes into a read-only folder")
def test_a_folder_that_refuses_the_files_is_a_permission_failure(tmp_path: Path) -> None:
    folder = _books(tmp_path)
    folder.chmod(0o555)
    try:
        run = bea(["init", "--existing", str(folder / "main.bean")], tmp_path)
    finally:
        folder.chmod(0o755)

    assert run.returncode == 3, run.stderr
    assert f"Cannot write {folder / 'AGENTS.md'} (Permission denied); nothing was written." in run.stderr
    assert sorted(path.name for path in folder.iterdir()) == ["main.bean"]
