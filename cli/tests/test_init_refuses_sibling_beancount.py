"""init must not create main.bean beside existing main.beancount (w3-routine/346)."""

from __future__ import annotations

import json
import os
import shlex
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
EXISTING = 'option "title" "My Books"\n2020-01-01 open Assets:Cash USD\n'


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        env=env,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=60,
    )


def test_init_refuses_beside_existing_main_beancount(tmp_path: Path) -> None:
    books = tmp_path / "books"
    books.mkdir()
    beancount = books / "main.beancount"
    beancount.write_text(EXISTING)
    before = beancount.read_bytes()

    result = _bea(tmp_path, "--no-input", "init", str(books), "--currency", "USD")
    assert result.returncode == 4, result.stderr or result.stdout
    assert "main.beancount" in (result.stderr + result.stdout)
    assert not (books / "main.bean").exists()
    assert beancount.read_bytes() == before

    empty = tmp_path / "empty"
    empty.mkdir()
    ok = _bea(tmp_path, "--no-input", "init", str(empty), "--currency", "USD")
    assert ok.returncode == 0, ok.stderr or ok.stdout
    assert (empty / "main.bean").is_file()


@pytest.mark.parametrize("folder", ["books", "my books"])
@pytest.mark.parametrize(("root", "target"), [("main.beancount", "."), ("main.bean", "main.beancount")])
def test_the_refusal_names_a_command_that_sets_up_the_ledger_there(
    tmp_path: Path, folder: str, root: str, target: str
) -> None:
    """The refusal ended at "choose a new path", without the step USAGE promises (w1/677)."""
    books = tmp_path / folder
    books.mkdir()
    ledger = books / root
    ledger.write_text(EXISTING)

    init = ("--no-input", "init", str(books / target), "--currency", "USD")
    text, machine = _bea(tmp_path, *init), _bea(tmp_path, "--json", *init)
    assert (text.returncode, machine.returncode) == (4, 4), text.stderr + machine.stderr
    message = json.loads(machine.stdout or machine.stderr)["error"]["message"]
    command = f"bea init --existing {shlex.quote(str(ledger))}"
    assert message.endswith(f": {command}")
    assert " ".join(command.split()) in " ".join(text.stderr.split())
    assert [path.name for path in books.iterdir()] == [root]

    adopted = _bea(tmp_path, "--no-input", *shlex.split(command)[1:])
    assert adopted.returncode == 0, adopted.stderr or adopted.stdout
    assert ledger.read_text() == EXISTING


@pytest.mark.parametrize("kind", ["dangling link", "folder"])
def test_the_refusal_names_no_command_for_a_sibling_that_is_no_file(tmp_path: Path, kind: str) -> None:
    sibling = tmp_path / "books" / "main.beancount"
    sibling.parent.mkdir()
    if kind == "folder":
        sibling.mkdir()
    else:
        sibling.symlink_to("gone.beancount")

    result = _bea(tmp_path, "--no-input", "init", str(sibling.parent), "--currency", "USD")
    assert result.returncode == 4, result.stderr or result.stdout
    assert "init never shadows" in " ".join(result.stderr.split())
    assert "--existing" not in result.stderr
