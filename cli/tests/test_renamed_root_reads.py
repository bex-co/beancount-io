"""Every read tells an include that refuses a renamed root why, once per file (w1/600).

Beancount parses each file with its own options, so an included file reads
the default roots unless it repeats the root's `option "name_assets" "Activa"`.
w5/462 taught `--into` writes to say so; `check`, `--json check`, every
report's strict-read refusal and `init --existing` printed the bare
`Invalid account name: Activa:Bank`, which reads as contradicting the root.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from tests.report_helpers import run_env

HINT = (
    'Beancount applies option "name_*" per file, so accounts.bean reads the default roots. '
    'Repeat the root\'s options at the top of accounts.bean: option "name_assets" "Activa".'
)
STEP = 'Repeat the root\'s options at the top of accounts.bean: option "name_assets" "Activa".'


def _books(tmp_path: Path, accounts: str, *, renamed: bool = True) -> Path:
    books = tmp_path / "books"
    books.mkdir()
    (books / "main.bean").write_text(
        'option "operating_currency" "EUR"\n'
        + ('option "name_assets" "Activa"\n' if renamed else "")
        + 'include "accounts.bean"\n'
        "2026-01-01 open Expenses:Food\n"
    )
    (books / "accounts.bean").write_text(accounts)
    return books


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "--no-input", *args],
        env=run_env(tmp_path),
        cwd=tmp_path,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=180,
    )


def _on(books: Path, tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return _bea(tmp_path, "--file", str(books / "main.bean"), *args)


def test_check_says_the_include_reads_the_default_roots(tmp_path: Path) -> None:
    books = _books(tmp_path, "2026-01-01 open Activa:Bank EUR\n")
    text = _on(books, tmp_path, "check")
    assert text.returncode == 1, text.stderr
    assert f"{books / 'accounts.bean'}:1: Invalid account name: Activa:Bank. {HINT}" in text.stderr
    as_json = _on(books, tmp_path, "--json", "check")
    assert as_json.returncode == 1, as_json.stderr
    assert json.loads(as_json.stderr)["error"]["details"] == [
        f"{books / 'accounts.bean'}:1: Invalid account name: Activa:Bank. {HINT}"
    ]
    # The hint is the whole remedy.
    (books / "accounts.bean").write_text('option "name_assets" "Activa"\n2026-01-01 open Activa:Bank EUR\n')
    assert _on(books, tmp_path, "check").returncode == 0


@pytest.mark.parametrize("command", [["balance"], ["report", "balance-sheet"], ["list", "open"]])
def test_a_strict_read_refusal_carries_the_hint(tmp_path: Path, command: list[str]) -> None:
    books = _books(tmp_path, "2026-01-01 open Activa:Bank EUR\n")
    run = _on(books, tmp_path, *command)
    assert run.returncode == 1, run.stderr
    assert "Ledger has 1 error(s). Pass --allow-errors to report anyway." in run.stderr
    assert f"Invalid account name: Activa:Bank. {HINT}" in run.stderr


def test_a_file_with_several_such_lines_gets_the_hint_once(tmp_path: Path) -> None:
    books = _books(
        tmp_path,
        "2026-01-01 open Activa:Bank EUR\n2026-01-01 open Activa:Cash EUR\n2026-01-01 open Activa:Safe EUR\n",
    )
    details = json.loads(_on(books, tmp_path, "--json", "check").stderr)["error"]["details"]
    assert details == [
        f"{books / 'accounts.bean'}:1: Invalid account name: Activa:Bank. {HINT}",
        f"{books / 'accounts.bean'}:2: Invalid account name: Activa:Cash",
        f"{books / 'accounts.bean'}:3: Invalid account name: Activa:Safe",
    ]
    for args in (["check"], ["balance"]):
        run = _on(books, tmp_path, *args)
        assert run.returncode == 1 and run.stderr.count(HINT) == 1, run.stderr
    data = json.loads(_bea(tmp_path, "--json", "init", "--existing", str(books)).stdout)["data"]
    assert [error["root_options"] for error in data["errors"]] == [['option "name_assets" "Activa"'], None, None]
    assert [(item["kind"], item["location"], item["next"]) for item in data["attention"]] == [
        ("renamed-root", "accounts.bean:1", STEP),
        ("error", "accounts.bean:2", ""),
        ("error", "accounts.bean:3", ""),
    ]


def test_init_existing_gives_the_option_lines_as_the_next_step(tmp_path: Path) -> None:
    books = _books(tmp_path, "2026-01-01 open Activa:Bank EUR\n")
    text = _bea(tmp_path, "init", "--existing", str(books))
    assert text.returncode == 0, text.stderr
    lines = text.stdout.splitlines()
    first = lines.index("Needs attention before an agent works on this ledger:")
    assert lines[first + 1 :] == [
        '  accounts.bean:1: Invalid account name: Activa:Bank. Beancount applies option "name_*" per file, '
        "so accounts.bean reads the default roots.",
        f"    Next: {STEP}",
    ]
    (books / "AGENTS.md").unlink()
    data = json.loads(_bea(tmp_path, "--json", "init", "--existing", str(books)).stdout)["data"]
    assert data["attention"] == [
        {
            "kind": "renamed-root",
            "location": "accounts.bean:1",
            "subject": "accounts.bean",
            "message": 'Invalid account name: Activa:Bank. Beancount applies option "name_*" per file, '
            "so accounts.bean reads the default roots.",
            "next": STEP,
        }
    ]


@pytest.mark.parametrize(
    ("accounts", "renamed", "bare"),
    [
        # A root file that renames nothing.
        ("2026-01-01 open Activa:Bank EUR\n", False, "Invalid account name: Activa:Bank"),
        # A root that neither the root file nor Beancount names.
        ("2026-01-01 open Aktiva:Bank EUR\n", True, "Invalid account name: Aktiva:Bank"),
    ],
)
def test_an_error_the_root_options_would_not_fix_keeps_its_message(
    tmp_path: Path, accounts: str, renamed: bool, bare: str
) -> None:
    books = _books(tmp_path, accounts, renamed=renamed)
    details = json.loads(_on(books, tmp_path, "--json", "check").stderr)["error"]["details"]
    assert details == [f"{books / 'accounts.bean'}:1: {bare}"]
    text = _on(books, tmp_path, "check")
    assert text.returncode == 1 and "per file" not in text.stderr, text.stderr
    data = json.loads(_bea(tmp_path, "--json", "init", "--existing", str(books)).stdout)["data"]
    assert [(item["kind"], item["next"]) for item in data["attention"]] == [("error", "")]
    assert data["errors"][0]["root_options"] is None


def test_a_lowercase_root_keeps_its_syntax_error(tmp_path: Path) -> None:
    books = _books(tmp_path, "2026-01-01 open expenses:food EUR\n")
    details = json.loads(_on(books, tmp_path, "--json", "check").stderr)["error"]["details"]
    assert details and not any("per file" in detail for detail in details), details


def test_the_root_file_itself_gets_no_hint(tmp_path: Path) -> None:
    # The root reads its own option only from its line on: an open above it
    # is refused, and no include needs the option repeated.
    books = tmp_path / "books"
    books.mkdir()
    (books / "main.bean").write_text('2026-01-01 open Activa:Bank EUR\noption "name_assets" "Activa"\n')
    details = json.loads(_on(books, tmp_path, "--json", "check").stderr)["error"]["details"]
    assert details == [f"{books / 'main.bean'}:1: Invalid account name: Activa:Bank"]
