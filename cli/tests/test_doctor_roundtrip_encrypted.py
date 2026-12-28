"""`doctor roundtrip` never writes decrypted text to disk (w1/694).

It compares the ledger with a printed copy of itself, which upstream writes to
two scratch files beside the ledger. With an encrypted file anywhere in the
ledger those files held its entries in plain text, though USAGE says bea
decrypts one in memory and never to disk; with an encrypted root the scratch
file was itself named `.gpg`, and the run always ended in a traceback. Such a
ledger is now refused before anything is decrypted.

An audit hook in every Python process of a run records each file opened for
writing, so a file that existed for a moment counts too. A fake `gpg` on PATH
stands in for the real one and records that it ran.
"""

from __future__ import annotations

import os
import shlex
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SECRET = "TOPSECRET-salary"
OPENS = "2025-01-01 open Assets:Bank USD\n2025-01-01 open Income:Salary USD\n"
PAID = f'2025-01-05 * "Employer" "{SECRET}"\n  Assets:Bank  100 USD\n  Income:Salary\n'
#: Like a real GnuPG file: NUL bytes and bytes that are not UTF-8.
CIPHERTEXT = {
    ".gpg": b"\x85\x01\x0c\x03\x00\x00\xff\xfe binary ciphertext\x00",
    ".asc": b"-----BEGIN PGP MESSAGE-----\n\nhQEMA0opaque\n-----END PGP MESSAGE-----\n",
}
#: Records every file a Python process opens for writing, and which program it is.
RECORDS_WRITES = """\
import os, sys
_log = os.open({log!r}, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
def _hook(event, args):
    if event == "open" and isinstance(args[0], (str, bytes)) and args[2] & (os.O_WRONLY | os.O_RDWR | os.O_CREAT):
        program = "engine" if "beancount.loader" in sys.modules else "bea"
        os.write(_log, f"{{program}} {{os.path.basename(os.fsdecode(args[0]))}}\\n".encode())
sys.addaudithook(_hook)
"""

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="the fake gpg is a shell script")


def _root(books: Path, suffix: str) -> tuple[str, str]:
    (books / f"main.bean{suffix}").write_bytes(CIPHERTEXT[suffix])
    return f"main.bean{suffix}", f"main.bean{suffix}"


def _linked_root(books: Path, suffix: str) -> tuple[str, str]:
    """Upstream resolves the link, and names its scratch files after the target."""
    (books / f"vault.bean{suffix}").write_bytes(CIPHERTEXT[suffix])
    (books / "main.bean").symlink_to(books / f"vault.bean{suffix}")
    return "main.bean", f"vault.bean{suffix}"


def _include(books: Path, suffix: str) -> tuple[str, str]:
    (books / "main.bean").write_text(f'{OPENS}include "pay.bean{suffix}"\n')
    (books / f"pay.bean{suffix}").write_bytes(CIPHERTEXT[suffix])
    return "main.bean", f"pay.bean{suffix}"


def _nested(books: Path, suffix: str) -> tuple[str, str]:
    (books / "main.bean").write_text(f'{OPENS}include "2025/index.bean"\n')
    (books / "2025").mkdir()
    (books / "2025" / "index.bean").write_text(f'include "pay.bean{suffix}"\n')
    (books / "2025" / f"pay.bean{suffix}").write_bytes(CIPHERTEXT[suffix])
    return "main.bean", f"pay.bean{suffix}"


def _glob(books: Path, suffix: str) -> tuple[str, str]:
    (books / "main.bean").write_text(f'{OPENS}include "years/**/*.*"\n')
    (books / "years" / "2025").mkdir(parents=True)
    (books / "years" / "2024.bean").write_text("; nothing yet\n")
    (books / "years" / "2025" / f"pay.bean{suffix}").write_bytes(CIPHERTEXT[suffix])
    return "main.bean", f"pay.bean{suffix}"


def _unseen(books: Path, suffix: str) -> tuple[str, str]:
    """The parser recovers from the stray word and reads the include, which no scan for a line that starts one sees."""
    (books / "main.bean").write_text(f'{OPENS}oops include "pay.bean{suffix}"\n')
    (books / f"pay.bean{suffix}").write_bytes(CIPHERTEXT[suffix])
    return "main.bean", f"pay.bean{suffix}"


#: Each lays out a ledger in a folder and returns its root's name and the encrypted file's.
LAYOUTS: dict[str, Callable[[Path, str], tuple[str, str]]] = {
    "root": _root,
    "linked-root": _linked_root,
    "include": _include,
    "nested": _nested,
    "glob": _glob,
    "unseen": _unseen,
}


def _books(tmp_path: Path, *, key: bool = True) -> Path:
    books = tmp_path / "books"
    for folder in (books, tmp_path / "bin", tmp_path / "site"):
        folder.mkdir()
    gpg = tmp_path / "bin" / "gpg"
    ran = f"echo ran >> {shlex.quote(str(tmp_path / 'gpg.log'))}\n"
    (tmp_path / "plain.txt").write_text(PAID)
    answer = (
        f"exec /bin/cat {shlex.quote(str(tmp_path / 'plain.txt'))}\n"
        if key
        else "echo 'gpg: decryption failed: No secret key' >&2\nexit 2\n"
    )
    gpg.write_text(f"#!/bin/sh\n{ran}{answer}")
    gpg.chmod(0o755)
    (tmp_path / "site" / "sitecustomize.py").write_text(RECORDS_WRITES.format(log=str(tmp_path / "writes.log")))
    return books


def _run(books: Path, *command: str) -> subprocess.CompletedProcess[str]:
    tmp_path = books.parent
    env = {k: v for k, v in os.environ.items() if not k.startswith(("BEA_", "BEANCOUNT_")) and k != "CI"}
    env.update(
        PATH=f"{tmp_path / 'bin'}{os.pathsep}{os.environ['PATH']}",
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        MANAGED_PRICE_OFFLINE="1",
        PYTHONPATH=os.pathsep.join([str(ROOT / "src"), str(tmp_path / "site")]),
        PYTHONDONTWRITEBYTECODE="1",
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, *command],
        cwd=books,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=180,
        check=False,
    )


def _roundtrip(books: Path, root: str) -> subprocess.CompletedProcess[str]:
    return _run(books, "-m", "cli.main", "doctor", "roundtrip", root)


def _files(books: Path) -> dict[str, bytes]:
    return {str(path.relative_to(books)): path.read_bytes() for path in books.rglob("*") if path.is_file()}


def _log(books: Path, name: str) -> list[str]:
    path = books.parent / name
    return path.read_text().splitlines() if path.exists() else []


def _assert_refused(result: subprocess.CompletedProcess[str], encrypted: str) -> None:
    assert result.returncode == 2, result.stdout + result.stderr
    assert result.stdout == ""
    (line,) = result.stderr.splitlines()
    assert "doctor roundtrip cannot compare a ledger that holds encrypted file" in line
    assert f"{encrypted}': it prints every entry to scratch files" in line


@pytest.mark.parametrize("suffix", sorted(CIPHERTEXT))
@pytest.mark.parametrize("layout", sorted(LAYOUTS))
def test_an_encrypted_file_is_refused_before_anything_is_decrypted(tmp_path: Path, layout: str, suffix: str) -> None:
    books = _books(tmp_path)
    root, encrypted = LAYOUTS[layout](books, suffix)
    before = _files(books)

    result = _roundtrip(books, root)

    _assert_refused(result, encrypted)
    assert _files(books) == before
    # Nothing was decrypted, and no file was opened for writing: there was no text, and nowhere it went.
    assert _log(books, "gpg.log") == []
    assert _log(books, "writes.log") == []


def test_the_refusal_needs_no_key(tmp_path: Path) -> None:
    """Without it, what else the encrypted file includes is unknown; the file itself is reason enough."""
    books = _books(tmp_path, key=False)
    root, encrypted = _include(books, ".gpg")
    checked = _run(books, "-m", "cli.main", "--file", root, "check")
    assert "No secret key" in checked.stderr, "the fixture must lack the key"
    (tmp_path / "gpg.log").unlink()

    result = _roundtrip(books, root)

    _assert_refused(result, encrypted)
    assert _log(books, "gpg.log") == []


@pytest.mark.skipif(hasattr(os, "geteuid") and os.geteuid() == 0, reason="root reads any file")
def test_an_include_nobody_can_read_is_refused_and_writes_nothing(tmp_path: Path) -> None:
    """What it includes, encrypted or not, is unknown."""
    books = _books(tmp_path)
    root, _ = _nested(books, ".gpg")
    index = books / "2025" / "index.bean"
    index.chmod(0)
    try:
        result = _roundtrip(books, root)
    finally:
        index.chmod(0o600)

    assert result.returncode == 2, result.stdout + result.stderr
    (line,) = result.stderr.splitlines()
    assert "index.bean" in line and "not readable" in line
    assert sorted(_files(books)) == ["2025/index.bean", "2025/pay.bean.gpg", "main.bean"]
    assert _log(books, "gpg.log") == []
    assert _log(books, "writes.log") == []


@pytest.mark.parametrize("suffix", sorted(CIPHERTEXT))
@pytest.mark.parametrize("layout", ["root", "include", "nested", "glob", "unseen", "managed-prices"])
def test_an_include_written_after_the_refusal_ran_is_not_decrypted(tmp_path: Path, layout: str, suffix: str) -> None:
    """The process that loads the ledger and writes the scratch files, started without the check before it."""
    books = _books(tmp_path)
    root, encrypted = LAYOUTS["include" if layout == "managed-prices" else layout](books, suffix)
    if layout == "managed-prices":
        # Loaded from staged copies, an encrypted file's text held in memory (w1/512).
        with (books / root).open("a") as ledger:
            ledger.write('include "https://beancount.io/prices/BTC-USD"\n')
    before = _files(books)

    result = _run(books, "-m", "bea_engine", "scoped", "roundtrip", "--", root)

    assert result.returncode == 2, result.stdout + result.stderr
    assert result.stdout == ""
    assert f"{encrypted}': it prints every entry to scratch files" in result.stderr.splitlines()[-1]
    assert "Traceback" not in result.stderr
    assert _files(books) == before
    assert _log(books, "gpg.log") == []
    assert _log(books, "writes.log") == []


def test_a_plaintext_ledger_still_runs(tmp_path: Path) -> None:
    """The control for the hook: it sees bea make both copies, and the engine write them."""
    books = _books(tmp_path)
    (books / "main.bean").write_text(f'{OPENS}include "pay.bean"\n')
    (books / "pay.bean").write_text(PAID)

    result = _roundtrip(books, "main.bean")

    assert result.returncode == 0, result.stderr
    assert "Entries are the same. Congratulations." in result.stderr
    assert sorted(_files(books)) == ["main.bean", "pay.bean"]
    assert [line for line in _log(books, "writes.log") if "main." in line] == [
        f"{program} main.roundtrip{index}.bean" for program in ("bea", "engine") for index in (1, 2)
    ]
