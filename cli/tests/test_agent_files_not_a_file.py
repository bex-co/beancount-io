"""An `AGENTS.md` or `CLAUDE.md` that is a dangling link or a folder is named as such (w1/484).

`bea doctor guidance` tested `is_file()` and called such an entry missing,
sending the user to `bea init --existing`; that command's exclusive create
failed on the taken name and reported it `kept`, "already exists; left
unchanged". Each sent the user to the other. Both now say what the entry is
and give one remedy, `init --existing` reports `broken-link` or `not-a-file`
in `agent_files`, and neither command follows or replaces the entry.
"""

from __future__ import annotations

import json
import os
import sys
from collections.abc import Callable
from pathlib import Path

import pytest

from cli.agent_guidance import CLAUDE_BRIDGE
from tests.report_helpers import bea

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="symbolic links need privileges on Windows")

LEDGER = 'option "operating_currency" "USD"\n\n2024-01-01 open Assets:Bank USD\n'
BRIDGE = "add a CLAUDE.md containing exactly @AGENTS.md."


def _books(tmp_path: Path, name: str, make: Callable[[Path], None]) -> Path:
    """A ledger folder `l` whose `name` entry `make` creates; returns the root file."""
    folder = tmp_path / "l"
    folder.mkdir()
    ledger = folder / "main.bean"
    ledger.write_text(LEDGER)
    make(folder / name)
    return ledger


def _dangling(path: Path) -> None:
    path.symlink_to(f"../shared/{path.name}")


def _folder(path: Path) -> None:
    path.mkdir()


def _clear(path: Path) -> None:
    """Remove the link or the empty folder, as the remedy says."""
    if path.is_symlink():
        path.unlink()
    else:
        path.rmdir()


def _listing(folder: Path) -> list[tuple[str, str]]:
    """Each entry with what it is, so a followed link or a replaced folder shows."""
    return sorted(
        (entry.name, f"-> {os.readlink(entry)}" if entry.is_symlink() else "dir" if entry.is_dir() else "file")
        for entry in folder.iterdir()
    )


def _init_json(tmp_path: Path, ledger: Path) -> dict[str, str]:
    proc = bea(["--json", "init", "--existing", str(ledger)], tmp_path)
    assert proc.returncode == 0, proc.stderr
    return json.loads(proc.stdout)["data"]["agent_files"]


AGENTS_CASES = [
    pytest.param(
        _dangling,
        "broken-link",
        "is a broken symbolic link to ../shared/AGENTS.md",
        "Restore its target, or remove the link and",
        id="dangling",
    ),
    pytest.param(_folder, "not-a-file", "is a folder", "Rename or remove it, then", id="folder"),
]


@pytest.mark.parametrize(("make", "state", "what", "fix"), AGENTS_CASES)
def test_agents_md_that_is_not_a_file_gets_one_remedy_from_both_commands(
    tmp_path: Path, make: Callable[[Path], None], state: str, what: str, fix: str
) -> None:
    ledger = _books(tmp_path, "AGENTS.md", make)
    folder = ledger.parent
    before = _listing(folder)
    remedy = f"{fix} run: bea init --existing {ledger}"

    guidance = bea(["doctor", "guidance", str(ledger)], tmp_path)
    assert guidance.returncode == 0, guidance.stderr
    assert guidance.stdout == (
        f"warning: {folder / 'AGENTS.md'} {what}, so a coding agent cannot read this ledger's conventions. {remedy}\n"
    )

    init = bea(["init", "--existing", str(ledger)], tmp_path)
    assert init.returncode == 0, init.stderr
    assert f"AGENTS.md {what}, so no agent file was written. {remedy}\n" in init.stderr
    assert "already exists" not in init.stderr
    assert "Wrote" not in init.stdout
    assert _init_json(tmp_path, ledger) == {"AGENTS.md": state, "CLAUDE.md": "skipped"}
    # Never followed, never replaced: the link still dangles and the folder is still empty.
    assert _listing(folder) == before
    assert not (tmp_path / "shared").exists()
    if make is _folder:
        assert list((folder / "AGENTS.md").iterdir()) == []

    # The remedy works: with the entry gone, init writes the pair and guidance is clean.
    _clear(folder / "AGENTS.md")
    assert _init_json(tmp_path, ledger) == {"AGENTS.md": "created", "CLAUDE.md": "created"}
    clean = bea(["doctor", "guidance", str(ledger)], tmp_path)
    assert clean.stdout == f"agent guidance OK in {folder}\n"


CLAUDE_CASES = [
    pytest.param(
        _dangling,
        "broken-link",
        "is a broken symbolic link to ../shared/CLAUDE.md",
        "Restore its target, or remove the link and",
        id="dangling",
    ),
    pytest.param(_folder, "not-a-file", "is a folder", "Rename or remove it, then", id="folder"),
]


@pytest.mark.parametrize(("make", "state", "what", "fix"), CLAUDE_CASES)
def test_claude_md_that_is_not_a_file_is_named_before_and_after_init(
    tmp_path: Path, make: Callable[[Path], None], state: str, what: str, fix: str
) -> None:
    ledger = _books(tmp_path, "CLAUDE.md", make)
    folder = ledger.parent
    claude = folder / "CLAUDE.md"

    guidance = bea(["doctor", "guidance", str(ledger)], tmp_path)
    assert guidance.returncode == 0, guidance.stderr
    # No AGENTS.md yet: init --existing, run once the name is clear, writes both.
    assert guidance.stdout.splitlines()[1] == (
        f"warning: {claude} {what}, so Claude Code does not read AGENTS.md. {fix} run: bea init --existing {ledger}"
    )
    assert "CLAUDE.md is missing" not in guidance.stdout

    init = bea(["init", "--existing", str(ledger)], tmp_path)
    assert init.returncode == 0, init.stderr
    assert "Wrote AGENTS.md beside the ledger." in init.stdout
    # AGENTS.md now exists, so both commands give the bridge as the remedy.
    named = f"CLAUDE.md {what}, so Claude Code does not read AGENTS.md. {fix} {BRIDGE}"
    assert f"{named}\n" in init.stderr
    assert "already exists" not in init.stderr
    after = bea(["doctor", "guidance", str(ledger)], tmp_path)
    assert after.stdout == f"warning: {folder}{os.sep}{named}\n"

    # A rerun keeps the AGENTS.md it wrote and names CLAUDE.md the same way.
    rerun = bea(["init", "--existing", str(ledger)], tmp_path)
    assert rerun.returncode == 0, rerun.stderr
    assert (
        f"AGENTS.md already exists; left unchanged, and CLAUDE.md was not written. CLAUDE.md {what}. {fix} {BRIDGE}\n"
    ) in rerun.stderr
    assert "For Claude Code" not in rerun.stderr
    assert not (tmp_path / "shared").exists()
    assert claude.is_symlink() if make is _dangling else list(claude.iterdir()) == []

    # In JSON, on a fresh folder, the same case is named instead of `kept`.
    fresh = tmp_path / "fresh"
    fresh.mkdir()
    assert _init_json(fresh, _books(fresh, "CLAUDE.md", make)) == {"AGENTS.md": "created", "CLAUDE.md": state}

    # The remedy works: with the entry gone, the bridge is all that is missing.
    _clear(claude)
    claude.write_text(CLAUDE_BRIDGE)
    clean = bea(["doctor", "guidance", str(ledger)], tmp_path)
    assert clean.stdout == f"agent guidance OK in {folder}\n"


def test_agents_md_linked_to_a_folder_is_not_a_file(tmp_path: Path) -> None:
    ledger = _books(tmp_path, "AGENTS.md", lambda path: path.symlink_to("notes"))
    (ledger.parent / "notes").mkdir()
    guidance = bea(["doctor", "guidance", str(ledger)], tmp_path)
    assert (
        "AGENTS.md is a symbolic link to notes, which is not a file, so a coding agent cannot read this ledger's "
        f"conventions. Point it at a file, or remove the link and run: bea init --existing {ledger}\n"
    ) in guidance.stdout
    assert _init_json(tmp_path, ledger) == {"AGENTS.md": "not-a-file", "CLAUDE.md": "skipped"}


def test_new_ledger_beside_a_dangling_agents_md_names_it(tmp_path: Path) -> None:
    """`init --agent-files` shares the writer and its report."""
    folder = tmp_path / "n"
    folder.mkdir()
    _dangling(folder / "AGENTS.md")
    proc = bea(["init", str(folder), "--currency", "USD", "--agent-files"], tmp_path)
    assert proc.returncode == 0, proc.stderr
    assert (
        "AGENTS.md is a broken symbolic link to ../shared/AGENTS.md, so no agent file was written. "
        f"Restore its target, or remove the link and run: bea init --existing {folder / 'main.bean'}\n"
    ) in proc.stderr
    assert (folder / "main.bean").is_file()
    assert not (tmp_path / "shared").exists()
    assert not (folder / "CLAUDE.md").exists()
