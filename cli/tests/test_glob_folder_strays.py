"""A folder whose name holds `*`, `?` or `[` never loads a sibling folder's files (w1/423).

Beancount matches a relative include by globbing it joined to the including
file's folder, which it does not escape. `Books*` matches itself and also
`Books-old` beside it, so `include "accounts.bean"` in `Books*/main.bean`
loaded `Books-old/accounts.bean` too: `bea check` and stock bean-check both
exited 0 and every balance counted another ledger's entries. bea now leaves
such a file out and reports it at the include, naming the folder and the fix,
as it reports a file reached under a second name (w5/433).
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from types import ModuleType

import pytest

from bea_engine import include_glob as engine_glob
from cli import include_glob as frontend_glob
from cli import output
from tests.report_helpers import run_env

ROOT = 'option "operating_currency" "USD"\ninclude "accounts.bean"\n'
ACCOUNTS = "2026-01-01 open Assets:Checking USD\n2026-01-01 open Expenses:Food USD\n"
OLD = (
    "2026-01-01 open Assets:Old USD\n2026-01-01 open Expenses:Old USD\n"
    '2026-02-01 * "Old books"\n  Expenses:Old  99.00 USD\n  Assets:Old\n'
)


def _bea(tmp_path: Path, cwd: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "--no-input", *args],
        env=run_env(tmp_path),
        cwd=cwd,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _stock_check(ledger: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "beancount.scripts.check", str(ledger)],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def _flat(text: str) -> str:
    return " ".join(text.split())


def _books(tmp_path: Path, folder: str = "Books*", sibling: str | None = "Books-old") -> Path:
    books = tmp_path / folder
    books.mkdir()
    (books / "main.bean").write_text(ROOT)
    (books / "accounts.bean").write_text(ACCOUNTS)
    if sibling is not None:
        (tmp_path / sibling).mkdir()
        (tmp_path / sibling / "accounts.bean").write_text(OLD)
    return books


def _told(books: Path, sibling: Path, folder: str = "Books*", also: str = "Books-old") -> str:
    return (
        f'main.bean:2: include "accounts.bean" reaches {sibling / "accounts.bean"}, outside {books}: Beancount '
        f'reads the folder name "{folder}" as a glob pattern that also matches "{also}", so stock bean-check loads '
        "that file without a word. bea leaves it out. Rename that folder without *, ? or [ ]."
    )


@pytest.fixture(params=[frontend_glob, engine_glob], ids=["frontend", "engine"])
def twin(request: pytest.FixtureRequest) -> ModuleType:
    module: ModuleType = request.param
    return module


@pytest.mark.parametrize(
    ("folder", "sibling"),
    [("Books*", "Books-old"), ("Books?", "Books1"), ("Books [2026]", "Books 2")],
)
def test_a_match_in_a_sibling_folder_is_stray(twin: ModuleType, tmp_path: Path, folder: str, sibling: str) -> None:
    books = _books(tmp_path, folder, sibling)

    assert twin.stray_matches(str(books), "accounts.bean") == [str(tmp_path / sibling / "accounts.bean")]
    assert twin.stray_matches(str(books), "*.bean") == [str(tmp_path / sibling / "accounts.bean")]
    # An absolute include is the author's own pattern, and `../` that leads
    # back to one file is one file, whichever folder the glob passed through.
    assert twin.stray_matches(str(books), str(tmp_path / sibling / "accounts.bean")) == []
    assert twin.stray_matches(str(books), f"../{sibling}/accounts.bean") == []


def test_no_sibling_or_no_glob_character_means_no_stray(twin: ModuleType, tmp_path: Path) -> None:
    (tmp_path / "a").mkdir()
    (tmp_path / "b").mkdir()
    alone = _books(tmp_path / "a", "Books*", sibling=None)
    plain = _books(tmp_path / "b", "Books (2026)", sibling="Books (2025)")

    assert twin.stray_matches(str(alone), "accounts.bean") == []
    assert twin.stray_matches(str(plain), "accounts.bean") == []


def test_a_folder_further_up_is_the_one_named(twin: ModuleType, tmp_path: Path) -> None:
    (tmp_path / "a*" / "2026").mkdir(parents=True)
    (tmp_path / "ab" / "2026").mkdir(parents=True)
    (tmp_path / "ab" / "2026" / "q1.bean").touch()
    includer = tmp_path / "a*" / "2026" / "main.bean"

    (stray,) = twin.stray_matches(str(includer.parent), "q1.bean")
    told = twin.stray_include_message(str(includer), "q1.bean", stray)

    assert stray == str(tmp_path / "ab" / "2026" / "q1.bean")
    assert f'reaches {stray}, outside {includer.parent}: Beancount reads the folder name "a*"' in told
    assert 'that also matches "ab"' in told
    assert told.endswith(f"Rename the folder {tmp_path / 'a*'} without *, ? or [ ].")


def test_the_twins_are_identical() -> None:
    assert Path(frontend_glob.__file__).read_bytes() == Path(engine_glob.__file__).read_bytes()


@pytest.mark.parametrize(
    ("folder", "sibling"),
    [("Books*", "Books-old"), ("Books?", "Books1"), ("Books [2026]", "Books 2")],
)
def test_check_fails_naming_the_folder_where_stock_bean_check_loads_the_sibling(
    tmp_path: Path, folder: str, sibling: str
) -> None:
    books = _books(tmp_path, folder, sibling)

    result = _bea(tmp_path, books, "check")
    as_json = _bea(tmp_path, books, "--json", "check")
    native = _bea(tmp_path, books, "check", "--auto")

    assert result.returncode == 1
    assert _told(books, tmp_path / sibling, folder, sibling) in _flat(result.stderr)
    assert as_json.returncode == 1
    (detail,) = json.loads(as_json.stderr)["error"]["details"]
    assert detail.startswith(f'{books / "main.bean"}:2: include "accounts.bean" reaches ')
    # bean-check's own options do not route around it.
    assert native.returncode == 1
    assert _told(books, tmp_path / sibling, folder, sibling) in _flat(native.stderr)
    # Why bea must say it: stock Beancount loads the sibling without a word.
    assert _stock_check(books / "main.bean").returncode == 0


def test_the_sibling_entries_are_left_out_of_every_read(tmp_path: Path) -> None:
    books = _books(tmp_path)

    refused = _bea(tmp_path, books, "balance")
    allowed = _bea(tmp_path, books, "--json", "query", "SELECT account, sum(number) GROUP BY account", "--allow-errors")

    assert refused.returncode == 1
    assert _told(books, tmp_path / "Books-old") in _flat(refused.stderr)
    assert allowed.returncode == 0, allowed.stderr
    assert "Assets:Old" not in allowed.stdout
    # The rows, not the whole answer: its errors name the scratch folder,
    # whose `pytest-1995` holds a 99 of its own.
    assert "99" not in json.dumps(json.loads(allowed.stdout)["data"]["rows"])


def test_a_ledger_named_from_inside_the_folder_and_doctor_fail_too(tmp_path: Path) -> None:
    books = _books(tmp_path)

    named = _bea(tmp_path, books, "--file", "main.bean", "check")
    doctor = _bea(tmp_path, books, "doctor", "context", "main.bean", "2")

    assert named.returncode == 1
    assert _told(books, tmp_path / "Books-old") in _flat(named.stderr)
    assert doctor.returncode == 1
    assert _told(books, tmp_path / "Books-old") in _flat(doctor.stderr)


def test_the_frontend_walk_leaves_the_sibling_out(tmp_path: Path) -> None:
    books = _books(tmp_path)
    solo = tmp_path / "solo"
    solo.mkdir()
    alone = _books(solo, sibling=None)

    members, missing = output.walk_closure(books / "main.bean")

    assert members == [books / "main.bean", books / "accounts.bean"]
    assert missing == []
    assert output.loads_unlike_beancount(books / "main.bean")
    assert not output.loads_unlike_beancount(alone / "main.bean")


def test_a_sibling_that_appears_after_a_clean_load_is_reported(tmp_path: Path) -> None:
    books = _books(tmp_path, sibling=None)

    clean = _bea(tmp_path, books, "check")
    (tmp_path / "Books-old").mkdir()
    (tmp_path / "Books-old" / "accounts.bean").write_text(OLD)
    after = _bea(tmp_path, books, "--json", "check")

    assert clean.returncode == 0, clean.stderr
    assert after.returncode == 1
    assert "reaches" in after.stderr


def test_writes_keep_the_error_and_never_write_into_the_sibling(tmp_path: Path) -> None:
    books = tmp_path / "Books*"
    (books / "txns").mkdir(parents=True)
    (tmp_path / "Books-old" / "txns").mkdir(parents=True)
    (books / "main.bean").write_text(f"{ROOT.replace('accounts.bean', 'txns/*.bean')}{ACCOUNTS}")
    (books / "txns" / "jan.bean").write_text('2026-01-05 * "A"\n  Expenses:Food  1.00 USD\n  Assets:Checking\n')
    (tmp_path / "Books-old" / "txns" / "old.bean").write_text(OLD)
    old = (tmp_path / "Books-old" / "txns" / "old.bean").read_bytes()
    add = ("add", "transaction", "B", "--date", "2026-02-02", "-p", "Expenses:Food 2.00 USD", "-p", "Assets:Checking")

    gated = _bea(tmp_path, books, *add, "--into", "txns/jan.bean")
    allowed = _bea(tmp_path, books, *add, "--into", "txns/feb.bean", "--allow-errors")
    stray = _bea(tmp_path, books, *add, "--into", "../Books-old/txns/old.bean", "--allow-errors")
    beside = _bea(tmp_path, books, *add, "--into", "../Books-old/txns/new.bean", "--allow-errors")

    assert gated.returncode == 1
    assert "The ledger already has 1 error(s); nothing was written." in _flat(gated.stderr)
    # The glob still lists the sibling at commit time: no "included files changed".
    assert allowed.returncode == 0, allowed.stderr
    assert (books / "txns" / "feb.bean").is_file()
    assert stray.returncode == 2
    text = _flat(stray.stderr)
    assert f'is not part of the ledger: {books / "main.bean"}:2: include "txns/*.bean" reaches' in text
    assert "Nothing was written." in text
    assert beside.returncode == 2
    assert "is not included by" in _flat(beside.stderr)
    assert (tmp_path / "Books-old" / "txns" / "old.bean").read_bytes() == old
    assert not (tmp_path / "Books-old" / "txns" / "new.bean").exists()


def test_a_folder_with_a_glob_character_and_no_sibling_still_loads(tmp_path: Path) -> None:
    books = _books(tmp_path, sibling=None)

    assert _bea(tmp_path, books, "check").returncode == 0
    assert _stock_check(books / "main.bean").returncode == 0
