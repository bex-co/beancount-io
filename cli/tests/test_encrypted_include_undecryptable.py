"""An encrypted member gpg cannot decrypt is refused in one line naming it and its includer (w1/504).

Beancount's loader raises `Could not decrypt file (2): <gpg's stderr>`, which
names no file, or lets the missing `gpg` program's FileNotFoundError escape.
Every read and write answered `Error: OSError: …` with exit 1 and a `--debug`
hint, and `bea check` printed upstream's traceback. Each command now answers
like an unreadable include: exit 2, one line naming the encrypted file, the
file that includes it, gpg's own reason and what to do.

A fake `gpg` on PATH stands in for one that has no key, as in
`test_encrypted_include_text_walks.py`; an empty PATH stands for no gpg at all.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
MAIN = """\
option "operating_currency" "USD"
include "2025.bean.gpg"

2025-01-01 open Assets:Bank USD
2025-01-01 open Expenses:Food USD
"""
#: What gpg 2 prints when the keyring lacks the recipient's secret key.
NO_KEY = """\
#!/bin/sh
echo 'gpg: encrypted with RSA key, ID 15AD402FE98D26C8' >&2
echo 'gpg: public key decryption failed: No secret key' >&2
echo 'gpg: decryption failed: No secret key' >&2
exit 2
"""
REASONS = {"no-key": "gpg: decryption failed: No secret key", "no-gpg": "gpg is not installed or not on PATH"}


@pytest.fixture(params=sorted(REASONS))
def books(request: pytest.FixtureRequest, tmp_path: Path) -> Path:
    books = tmp_path / request.param
    (books / "bin").mkdir(parents=True)
    if request.param == "no-key":
        gpg = books / "bin" / "gpg"
        gpg.write_text(NO_KEY)
        gpg.chmod(0o755)
    (books / "main.bean").write_text(MAIN)
    (books / "2025.bean.gpg").write_bytes(b"\x85\x01\x0c\x03\x00\x00\xff\xfe binary ciphertext\x00")
    return books


def _bea(books: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith("BEA_") and key not in {"CI", "BEANCOUNT_LOAD_CACHE_FILENAME"}
    }
    # Only the fake gpg's folder: a real gpg elsewhere on PATH (`/usr/bin` on
    # Linux) must not answer for the one that is missing.
    path = str(books / "bin")
    if books.name == "no-key":
        path = f"{path}{os.pathsep}{os.environ['PATH']}"
    env.update(
        PATH=path,
        BEA_CONFIG_DIR=str(books / "config"),
        XDG_CACHE_HOME=str(books / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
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


def _refusal(books: Path, *, file: str = "2025.bean.gpg", includer: str | None = "main.bean") -> str:
    reason = REASONS[books.name]
    if includer is None:
        return f"Ledger file '{books / file}' cannot be decrypted: {reason}. Make gpg and the key that encrypted it"
    return (
        f"Included file '{books / file}' (included from '{books / includer}') cannot be decrypted: {reason}. "
        "Make gpg and the key that encrypted it available"
    )


def _assert_one_line(result: subprocess.CompletedProcess[str], expected: str) -> None:
    out = result.stdout + result.stderr
    assert result.returncode == 2, out
    assert result.stderr.startswith(f"Error: {expected}"), out
    assert result.stderr.count("\n") == 1, out
    for leak in ("Traceback", "OSError", "FileNotFoundError", "--debug", ".bea-"):
        assert leak not in out


@pytest.mark.parametrize(
    "args",
    [
        ("check",),
        ("check", "-v"),
        ("balance",),
        ("list", "transaction"),
        ("add", "note", "--account", "Assets:Bank", "--date", "2026-01-02", "-m", "hi"),
    ],
    ids=["check", "check-v", "balance", "list", "add-note"],
)
def test_every_command_names_the_encrypted_file_and_its_includer(books: Path, args: tuple[str, ...]) -> None:
    before = _files(books)

    result = _bea(books, "--file", "main.bean", *args)

    _assert_one_line(result, _refusal(books))
    assert _files(books) == before


def test_json_check_answers_the_refusal_as_usage(books: Path) -> None:
    result = _bea(books, "--json", "--file", "main.bean", "check")

    assert result.returncode == 2, result.stdout + result.stderr
    error = json.loads(result.stderr or result.stdout)["error"]
    assert error["category"] == "usage"
    assert error["message"].startswith(_refusal(books))
    assert "Traceback" not in result.stdout + result.stderr


def test_native_json_check_locates_the_refusal_at_the_encrypted_file(books: Path) -> None:
    result = _bea(books, "--file", "main.bean", "check", "--json")

    assert result.returncode == 2, result.stdout + result.stderr
    [error] = json.loads(result.stdout)["errors"]
    assert error["filename"] == str(books / "2025.bean.gpg")
    assert error["message"].startswith(_refusal(books))
    assert "Traceback" not in result.stderr


def test_doctor_refuses_before_upstream_loads(books: Path) -> None:
    result = _bea(books, "doctor", "print-options", "main.bean")

    _assert_one_line(result, _refusal(books))


def test_an_encrypted_root_is_named_as_the_ledger_file(books: Path) -> None:
    (books / "main.bean").rename(books / "root.bean.gpg")

    result = _bea(books, "--file", "root.bean.gpg", "balance")

    _assert_one_line(result, _refusal(books, file="root.bean.gpg", includer=None))
