"""`--into` advice names the path from the root's folder as the user reached it (w1/427).

Under a symlinked folder (on macOS `/tmp` is `/private/tmp`) the destination is
resolved through the link while the root keeps the path the user typed. The
advice took one relative to the other and printed `../../private/tmp/…`: an
include that climbed out of the folder and back in through the link's target,
and an `--into` whose `..` steps `bea` follows through the link, so the
suggested command named another directory and was refused again.
"""

from __future__ import annotations

import os
import re
import shlex
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
POSTING = ["--date", "2026-02-01", "-p", "Expenses:Food 1 USD", "-p", "Assets:Cash"]

pytestmark = pytest.mark.skipif(os.name != "posix", reason="symlinked directory")


@pytest.fixture
def books(tmp_path: Path) -> Path:
    """The folder the user reaches: `link`, whose target sits at another depth, as `/private/tmp` does."""
    real = tmp_path / "deep" / "er" / "books"
    (real / "sub").mkdir(parents=True)
    (real / "months").mkdir()
    (real / "months" / "jan.bean").write_text("")
    (real / "main.bean").write_text(
        'option "operating_currency" "USD"\ninclude "months/*.bean"\n'
        "2026-01-01 open Assets:Cash USD\n2026-01-01 open Expenses:Food USD\n"
    )
    (tmp_path / "link").symlink_to("deep/er/books")
    return tmp_path / "link"


def _bea(books: Path, into: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BEA_")}
    env.update(
        BEA_CONFIG_DIR=str(books.parent / "config"),
        XDG_CACHE_HOME=str(books.parent / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
        COLUMNS="400",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "-f", str(books / "main.bean"), "add", "transaction", "T", *POSTING]
        + ["--into", into],
        env=env,
        cwd=books.parent,
        capture_output=True,
        text=True,
        timeout=120,
        stdin=subprocess.DEVNULL,
    )


def _flat(text: str) -> str:
    return " ".join(text.split())


@pytest.mark.parametrize(
    ("into", "include", "glob"),
    [("new.bean", "new.bean", None), ("sub/new.bean", "sub/new.bean", "sub/*.bean")],
    ids=["beside-root", "in-subfolder"],
)
def test_the_include_advice_names_the_file_from_the_folder_as_reached(
    books: Path, into: str, include: str, glob: str | None
) -> None:
    refused = _bea(books, into)

    assert refused.returncode == 2, refused.stderr
    stderr = _flat(refused.stderr)
    assert f'Create it and add include "{include}" to the root' in stderr
    # A folder glob is offered only for a path that stays inside the folder.
    assert (f'or a glob such as include "{glob}"' in stderr) == (glob is not None)

    with (books / "main.bean").open("a") as root:
        root.write(f'include "{include}"\n')
    written = _bea(books, into)

    assert written.returncode == 0, written.stderr
    assert '2026-02-01 * "T"' in (books.resolve() / include).read_text()


def test_the_respelling_advice_names_the_directory_from_the_folder_as_reached(books: Path) -> None:
    if not (books / "MONTHS").exists():
        pytest.skip("needs a case-insensitive volume")

    refused = _bea(books, "MONTHS/feb.bean")

    assert refused.returncode == 2, refused.stderr
    advised = re.search(r"Pass --into (.+?) as the include line spells it\.", _flat(refused.stderr))
    assert advised is not None, refused.stderr
    [spelled] = shlex.split(advised.group(1))
    assert spelled == "months/feb.bean"

    written = _bea(books, spelled)

    assert written.returncode == 0, written.stderr
    assert sorted(os.listdir(books / "months")) == ["feb.bean", "jan.bean"]
    assert '2026-02-01 * "T"' in (books / "months" / "feb.bean").read_text()
