"""An entry from an encrypted include is written ledger content, and bea never rewrites the file (w1/503).

Beancount decrypts a `.gpg` (or armored `.asc`) include when it loads it,
but every check that asked whether an entry is written read the file's
ciphertext, so each decrypted entry counted as plugin-made: `import` booked
a row whose import-id the file holds a second time, `add balance` and `add
price` wrote duplicates, `list` marked the entries `generated`, and `update`
said the transaction was not in the ledger. Writes into the file advised
re-saving it as UTF-8, which would store the secrets in plaintext.

Each case runs against the same ledger with the include in plaintext, the
control the encrypted ledger must answer like. A fake `gpg` on PATH stands
in for the real decryption, as in `test_encrypted_include_text_walks.py`.
"""

from __future__ import annotations

import json
import os
import shlex
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
YEAR = """\
2025-12-30 ! "COFFEE SHOP"
  import-id: "bank:TX-1"
  Assets:Bank              -4.50 USD
  Expenses:Uncategorized    4.50 USD

2025-12-31 balance Assets:Bank  -4.50 USD
2025-12-31 price HOOL 10 USD
2025-12-31 close Expenses:Old
"""
MAIN = """\
option "operating_currency" "USD"
include "{year}"
include "bank.bean"

2025-01-01 open Assets:Bank USD
2025-01-01 open Expenses:Uncategorized USD
2025-01-01 open Expenses:Food USD
2025-01-01 open Expenses:Old USD
2025-01-01 commodity HOOL

2026-01-02 ! "TEA"
  import-id: "bank:TX-2"
  Assets:Bank              -2.00 USD
  Expenses:Uncategorized    2.00 USD
"""
#: Like a real GnuPG file: NUL bytes and bytes that are not UTF-8.
CIPHERTEXT = b"\x85\x01\x0c\x03\x00\x00\xff\xfe binary ciphertext\x00"
ARMORED = "-----BEGIN PGP MESSAGE-----\n\nhQEMA0opaque\n-----END PGP MESSAGE-----\n"
#: The include's name for each kind; `plain` is the control.
NAMES = {"gpg": "2025.bean.gpg", "armored": "2025.bean.asc", "plain": "2025.bean"}


def _books(tmp_path: Path, kind: str) -> Path:
    books = tmp_path / kind
    (books / "bin").mkdir(parents=True)
    (tmp_path / "decrypted").mkdir(exist_ok=True)
    name = NAMES[kind]
    if kind == "plain":
        (books / name).write_text(YEAR)
    else:
        (books / name).write_bytes(CIPHERTEXT if kind == "gpg" else ARMORED.encode())
        # What the key would decrypt the file to: gpg's last argument is the file.
        (tmp_path / "decrypted" / name).write_text(YEAR)
    plain = shlex.quote(str(tmp_path / "decrypted"))
    gpg = books / "bin" / "gpg"
    gpg.write_text(f'#!/bin/sh\nfor arg; do last=$arg; done\nexec /bin/cat {plain}/"$(basename "$last")"\n')
    gpg.chmod(0o755)
    (books / "main.bean").write_text(MAIN.format(year=name))
    (books / "bank.bean").write_text("")
    (books / "export.csv").write_text("Date,Description,Amount,Id\n2025-12-30,COFFEE SHOP,-4.50,TX-1\n")
    return books


@pytest.fixture(params=["gpg", "armored", "plain"])
def books(request: pytest.FixtureRequest, tmp_path: Path) -> Path:
    return _books(tmp_path, request.param)


@pytest.fixture
def encrypted(tmp_path: Path) -> Path:
    return _books(tmp_path, "gpg")


def _bea(books: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith("BEA_") and key not in {"CI", "BEANCOUNT_LOAD_CACHE_FILENAME"}
    }
    env.update(
        PATH=f"{books / 'bin'}{os.pathsep}{os.environ['PATH']}",
        BEA_CONFIG_DIR=str(books / "config"),
        XDG_CACHE_HOME=str(books / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "--file", "main.bean", *args],
        cwd=books,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )


def _files(books: Path) -> dict[str, bytes]:
    return {path.name: path.read_bytes() for path in books.iterdir() if path.is_file()}


def _year(books: Path) -> str:
    return next(name for name in NAMES.values() if (books / name).exists())


def test_import_skips_a_row_the_encrypted_file_holds(books: Path) -> None:
    before = _files(books)

    result = _bea(
        books, "import", "export.csv", "--csv", "auto", "--account", "Assets:Bank", "--into", "bank.bean", "--apply"
    )

    out = result.stdout + result.stderr
    assert result.returncode == 0, out
    assert "0 ready, 1 exact duplicates" in out
    assert "import-id bank:TX-1 is already in the ledger" in out
    assert f"{_year(books)}:1:" in out
    assert _files(books) == before


@pytest.mark.parametrize(
    ("args", "kind", "line"),
    [
        (("balance", "-a", "Assets:Bank", "--date", "2025-12-31", "--amount", "-4.50 USD"), "Balance", 6),
        (("price", "-c", "HOOL", "--amount", "10 USD", "--date", "2025-12-31"), "Price", 7),
        (("close", "-a", "Expenses:Old", "--date", "2025-12-31"), "Close", 8),
    ],
)
def test_add_answers_already_recorded(books: Path, args: tuple[str, ...], kind: str, line: int) -> None:
    before = _files(books)

    result = _bea(books, "add", *args)

    assert result.returncode == 0, result.stdout + result.stderr
    assert f"{kind} already recorded at " in result.stdout
    assert f"{_year(books)}:{line}; nothing was written." in result.stdout
    assert _files(books) == before


def test_list_counts_the_encrypted_entries_written(books: Path) -> None:
    listed = _bea(books, "--json", "list", "transaction")
    on_disk = _bea(books, "list", "close", "--on-disk")

    assert listed.returncode == 0, listed.stderr
    rows = json.loads(listed.stdout)["data"]
    coffee = next(row for row in rows if row["narration"] == "COFFEE SHOP")
    assert coffee["source"]["filename"].endswith(_year(books))
    assert "generated" not in coffee
    assert on_disk.returncode == 0, on_disk.stderr
    assert "Expenses:Old" in on_disk.stdout


@pytest.mark.parametrize("target", ["bank:TX-1", "{year}:1", "{year}:3"])
def test_update_refuses_an_entry_in_the_encrypted_file(encrypted: Path, target: str) -> None:
    before = _files(encrypted)

    result = _bea(encrypted, "update", "transaction", "--id", target.format(year="2025.bean.gpg"), "--flag", "*")

    out = result.stdout + result.stderr
    assert result.returncode == 2, out
    assert "2025.bean.gpg:1 is in an encrypted file, and bea does not rewrite encrypted files" in out
    assert "No transaction" not in out
    assert _files(encrypted) == before


def test_update_control_previews_the_plaintext_edit(tmp_path: Path) -> None:
    books = _books(tmp_path, "plain")

    result = _bea(books, "update", "transaction", "--id", "bank:TX-1", "--flag", "*")

    assert result.returncode == 0, result.stdout + result.stderr
    assert '+2025-12-30 * "COFFEE SHOP"' in result.stdout


@pytest.mark.parametrize(
    "args",
    [
        ("add", "note", "-a", "Assets:Bank", "-m", "hi", "--date", "2026-01-02"),
        ("add", "transaction", "Tea", "--date", "2026-01-02", "-p", "Assets:Bank -2 USD", "-p", "Expenses:Food"),
        ("import", "export.csv", "--csv", "auto", "--account", "Assets:Bank", "--apply"),
    ],
)
def test_writes_into_the_encrypted_file_are_refused_by_name(encrypted: Path, args: tuple[str, ...]) -> None:
    before = _files(encrypted)

    result = _bea(encrypted, *args, "--into", "2025.bean.gpg")

    out = result.stdout + result.stderr
    assert result.returncode == 2, out
    assert "2025.bean.gpg is encrypted, and bea does not rewrite encrypted files" in out
    assert "UTF-8" not in out
    assert _files(encrypted) == before


def test_batch_update_rejects_only_the_encrypted_row(encrypted: Path) -> None:
    rows = [{"id": "bank:TX-2", "account": "Expenses:Food", "flag": "*"}, {"id": "bank:TX-1", "flag": "*"}]
    (encrypted / "rows.json").write_text(json.dumps(rows))
    (encrypted / "plain-rows.json").write_text(json.dumps(rows[:1]))
    before = _files(encrypted)

    preview = _bea(encrypted, "--json", "update", "transactions", "--from", "rows.json")
    applied = _bea(encrypted, "update", "transactions", "--from", "plain-rows.json", "--apply")

    assert preview.returncode == 0, preview.stdout + preview.stderr
    statuses = [row["status"] for row in json.loads(preview.stdout)["data"]["rows"]]
    assert statuses == ["ok", "rejected"]
    assert "is in an encrypted file" in preview.stdout
    assert "UTF-8" not in preview.stdout + preview.stderr
    assert applied.returncode == 0, applied.stdout + applied.stderr
    assert '2026-01-02 * "TEA"' in (encrypted / "main.bean").read_text()
    assert (encrypted / "2025.bean.gpg").read_bytes() == before["2025.bean.gpg"]


def test_an_error_inside_the_encrypted_file_is_reported_not_called_undecodable(books: Path) -> None:
    before = _files(books)

    # Breaks the encrypted file's own 2025-12-31 balance assertion.
    result = _bea(
        books, "add", "transaction", "Tea", "--date", "2025-12-30", "-p", "Assets:Bank -1 USD", "-p", "Expenses:Food"
    )

    out = result.stdout + result.stderr
    assert result.returncode == 1, out
    assert f"{_year(books)}:6: Balance failed for 'Assets:Bank'" in out
    # Named as the existing assertion it is, not as this write's own.
    assert f"The existing assertion at {books / _year(books)}:6 held at -4.50 USD before this write" in out
    assert "UTF-8" not in out
    assert _files(books) == before


def test_a_second_close_names_the_close_in_the_encrypted_file(books: Path) -> None:
    before = _files(books)

    result = _bea(books, "add", "close", "-a", "Expenses:Old", "--date", "2025-12-30")

    out = result.stdout + result.stderr
    assert result.returncode == 1, out
    assert f"{_year(books)}:8: Duplicate close directive for Expenses:Old" in out
    assert f"already closed 2025-12-31 at {books / _year(books)}:8" in out
    assert "Proposed append" not in out
    assert "UTF-8" not in out
    assert _files(books) == before
