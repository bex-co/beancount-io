"""`bea doctor guidance` warns about a ledger directory's agent files (w21/1011).

No AGENTS.md, a CLAUDE.md that does not import it, or no CLAUDE.md beside an
AGENTS.md (w1/389) draws a warning, as does a dangling link named either
(w1/484, see test_agent_files_not_a_file.py); a pointing CLAUDE.md beside an AGENTS.md
is clean. The check never
creates or changes files and always exits 0.
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]

LEDGER = "2026-01-01 open Assets:Cash USD\n"


def _bea(cwd: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_") and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(cwd / "config"),
        XDG_CACHE_HOME=str(cwd / "cache"),
        XDG_DATA_HOME=str(cwd / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=cwd,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _books(tmp_path: Path, *, agents: str | None = None, claude: str | None = None) -> Path:
    books = tmp_path / "books"
    books.mkdir()
    (books / "main.bean").write_text(LEDGER)
    if agents is not None:
        (books / "AGENTS.md").write_text(agents)
    if claude is not None:
        (books / "CLAUDE.md").write_text(claude)
    return books / "main.bean"


def test_missing_agents_md_warns(tmp_path: Path) -> None:
    ledger = _books(tmp_path)
    before = sorted(p.name for p in ledger.parent.iterdir())
    proc = _bea(tmp_path, "doctor", "guidance", str(ledger))
    assert proc.returncode == 0, proc.stderr
    assert "AGENTS.md is missing" in proc.stdout
    assert f"bea init --existing {ledger}" in proc.stdout
    # `init --existing` writes both files: one warning, one remedy.
    assert "CLAUDE.md is missing" not in proc.stdout
    assert sorted(p.name for p in ledger.parent.iterdir()) == before


BRIDGE_WARNING = (
    "CLAUDE.md is missing, so Claude Code does not read AGENTS.md. Add a CLAUDE.md containing exactly @AGENTS.md."
)


def test_agents_md_without_claude_md_warns(tmp_path: Path) -> None:
    """w1/389: Claude Code reads CLAUDE.md, so a lone AGENTS.md is never read there."""
    ledger = _books(tmp_path, agents="# Ledger rules\n\nUse bea.\n")
    proc = _bea(tmp_path, "doctor", "guidance", str(ledger))
    assert proc.returncode == 0, proc.stderr
    assert proc.stdout == f"warning: {ledger.parent}{os.sep}{BRIDGE_WARNING}\n"
    assert "agent guidance OK" not in proc.stdout
    assert sorted(p.name for p in ledger.parent.iterdir()) == ["AGENTS.md", "main.bean"]
    assert (ledger.parent / "AGENTS.md").read_text() == "# Ledger rules\n\nUse bea.\n"


def test_dangling_claude_md_link_is_named_not_missing(tmp_path: Path) -> None:
    """w1/484: "add a CLAUDE.md" would write through the link, outside this folder."""
    ledger = _books(tmp_path, agents="# conventions\n")
    (ledger.parent / "CLAUDE.md").symlink_to("gone.md")
    proc = _bea(tmp_path, "doctor", "guidance", str(ledger))
    assert proc.returncode == 0, proc.stderr
    assert proc.stdout == (
        f"warning: {ledger.parent / 'CLAUDE.md'} is a broken symbolic link to gone.md, so Claude Code does not "
        "read AGENTS.md. Restore its target, or remove the link and add a CLAUDE.md containing exactly @AGENTS.md.\n"
    )
    assert not (ledger.parent / "gone.md").exists()


def test_pointing_claude_md_is_clean(tmp_path: Path) -> None:
    ledger = _books(tmp_path, agents="# conventions\n", claude="@AGENTS.md\n")
    proc = _bea(tmp_path, "doctor", "guidance", str(ledger))
    assert proc.returncode == 0, proc.stderr
    assert proc.stdout == f"agent guidance OK in {ledger.parent}\n"


def test_claude_md_without_import_warns(tmp_path: Path) -> None:
    ledger = _books(tmp_path, agents="# conventions\n", claude="# other instructions\n")
    before = (ledger.parent / "CLAUDE.md").read_bytes()
    proc = _bea(tmp_path, "doctor", "guidance", str(ledger))
    assert proc.returncode == 0, proc.stderr
    assert "does not import AGENTS.md" in proc.stdout
    assert "@AGENTS.md" in proc.stdout
    assert (ledger.parent / "CLAUDE.md").read_bytes() == before


def test_claude_md_beside_missing_agents_md_warns_twice(tmp_path: Path) -> None:
    ledger = _books(tmp_path, claude="# other instructions\n")
    proc = _bea(tmp_path, "doctor", "guidance", str(ledger))
    assert proc.returncode == 0, proc.stderr
    assert "AGENTS.md is missing" in proc.stdout
    assert "does not import AGENTS.md" in proc.stdout


def test_directory_ledger_is_refused_like_every_operation(tmp_path: Path) -> None:
    books = tmp_path / "books"
    books.mkdir()
    (books / "main.bean").write_text(LEDGER)
    proc = _bea(tmp_path, "doctor", "guidance", str(books))
    assert proc.returncode == 2
    assert "is a directory; expected a ledger file" in proc.stderr


def test_missing_ledger_is_refused(tmp_path: Path) -> None:
    proc = _bea(tmp_path, "doctor", "guidance", str(tmp_path / "nope.bean"))
    assert proc.returncode == 2
    assert "does not exist" in proc.stderr


def _assert_clean(tmp_path: Path, ledger: Path) -> None:
    proc = _bea(tmp_path, "doctor", "guidance", str(ledger))
    assert proc.returncode == 0, proc.stderr
    assert proc.stdout == f"agent guidance OK in {ledger.parent}\n"


def test_claude_md_symlinked_to_agents_md_is_clean(tmp_path: Path) -> None:
    # w1/245: through the link CLAUDE.md reads as AGENTS.md, which has no
    # import line; the old advice would have written @AGENTS.md into AGENTS.md.
    ledger = _books(tmp_path, agents="# Ledger rules\nUse bea.\n")
    (ledger.parent / "CLAUDE.md").symlink_to("AGENTS.md")
    _assert_clean(tmp_path, ledger)
    assert (ledger.parent / "AGENTS.md").read_text() == "# Ledger rules\nUse bea.\n"


def test_dot_relative_import_is_clean(tmp_path: Path) -> None:
    _assert_clean(tmp_path, _books(tmp_path, agents="# conventions\n", claude="@./AGENTS.md\n"))


def test_import_inside_a_sentence_is_clean(tmp_path: Path) -> None:
    _assert_clean(tmp_path, _books(tmp_path, agents="# conventions\n", claude="Read @AGENTS.md first.\n"))


def test_import_of_another_file_warns(tmp_path: Path) -> None:
    ledger = _books(tmp_path, agents="# conventions\n", claude="@docs/AGENTS.md\nmail me@AGENTS.md\n")
    proc = _bea(tmp_path, "doctor", "guidance", str(ledger))
    assert "does not import AGENTS.md" in proc.stdout


def test_import_inside_code_warns(tmp_path: Path) -> None:
    claude = "```\n@AGENTS.md\n```\nWrite `@AGENTS.md` to import.\n"
    ledger = _books(tmp_path, agents="# conventions\n", claude=claude)
    proc = _bea(tmp_path, "doctor", "guidance", str(ledger))
    assert proc.returncode == 0, proc.stderr
    assert "does not import AGENTS.md" in proc.stdout


def test_import_after_a_closed_fence_is_clean(tmp_path: Path) -> None:
    claude = "~~~sh\nbea check main.bean\n~~~\n@AGENTS.md\n"
    _assert_clean(tmp_path, _books(tmp_path, agents="# conventions\n", claude=claude))


BOM = b"\xef\xbb\xbf"


@pytest.mark.parametrize("newline", [b"\n", b"\r\n"], ids=["lf", "crlf"])
def test_bom_led_import_is_clean(tmp_path: Path, newline: bytes) -> None:
    """w1/586: Windows tools save "UTF-8 with BOM"; the mark is not part of the first line."""
    ledger = _books(tmp_path, agents="# conventions\n")
    (ledger.parent / "CLAUDE.md").write_bytes(BOM + b"@AGENTS.md" + newline)
    _assert_clean(tmp_path, ledger)


def test_bom_led_claude_md_without_import_warns(tmp_path: Path) -> None:
    ledger = _books(tmp_path, agents="# conventions\n")
    (ledger.parent / "CLAUDE.md").write_bytes(BOM + b"# other instructions\r\n")
    proc = _bea(tmp_path, "doctor", "guidance", str(ledger))
    assert proc.returncode == 0, proc.stderr
    assert "does not import AGENTS.md" in proc.stdout
