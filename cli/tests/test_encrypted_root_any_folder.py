"""An encrypted root reads its includes beside itself, from any working directory (w1/513).

Upstream Beancount decrypts an encrypted root (`bea --file ~/books/main.bean.gpg`)
and loads the plaintext as a string, whose relative includes, `document` paths and
`option "documents"` folders resolve against the working directory. bea's file
closure starts from the root's folder (w1/512). Run from anywhere else, `check`
failed on `File glob "bank.bean" does not match any files`, or read a same-named
`bank.bean` from the working directory and passed; `query` answered from that file,
`update` found no entry the ledger holds, and a write was judged beside a ledger
Beancount had not loaded.

Each command runs from the ledger's folder, the control, and must answer the same
from an empty folder and from one holding a decoy `bank.bean`. A fake `gpg` on PATH
stands in for the real decryption, as in `test_encrypted_include_closure.py`.
"""

from __future__ import annotations

import os
import shlex
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
MAIN = """\
option "operating_currency" "USD"
option "documents" "docs"
include "bank.bean"

2025-01-01 open Assets:Bank USD
2025-01-01 open Expenses:Food USD
2025-01-01 open Expenses:Uncategorized USD
"""
BANK = """\
2025-03-01 * "Cafe" "Coffee"
  import-id: "bank:TX-1"
  Assets:Bank            -4.50 USD
  Expenses:Uncategorized  4.50 USD

2025-03-31 balance Assets:Bank -4.50 USD
"""
#: Read in place of the ledger's `bank.bean`, it posts to an account the ledger never opens.
DECOY = """\
2025-03-02 * "Decoy"
  Assets:Bank     -1.00 USD
  Expenses:Decoy   1.00 USD
"""
#: Like a real GnuPG file: NUL bytes and bytes that are not UTF-8.
CIPHERTEXT = b"\x85\x01\x0c\x03\x00\x00\xff\xfe binary ciphertext\x00"
DECRYPTS = '#!/bin/sh\nfor arg; do last=$arg; done\nexec /bin/cat {plain}/"$(basename "$last")"\n'
ELSEWHERE = ("empty", "decoy")

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="the fake gpg is a shell script")


def _books(tmp_path: Path, bank: str = BANK, main: str = MAIN) -> Path:
    """`books/main.bean.gpg`, an encrypted root that includes `books/bank.bean`; returns the root."""
    books = tmp_path / "books"
    (books / "docs").mkdir(parents=True)
    for folder in ("bin", "decrypted", "empty", "decoy"):
        (tmp_path / folder).mkdir()
    gpg = tmp_path / "bin" / "gpg"
    gpg.write_text(DECRYPTS.format(plain=shlex.quote(str(tmp_path / "decrypted"))))
    gpg.chmod(0o755)
    (books / "main.bean.gpg").write_bytes(CIPHERTEXT)
    (tmp_path / "decrypted" / "main.bean.gpg").write_text(main)
    (books / "bank.bean").write_text(bank)
    (tmp_path / "decoy" / "bank.bean").write_text(DECOY)
    return books / "main.bean.gpg"


def _bea(tmp_path: Path, cwd: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {
        key: value
        for key, value in os.environ.items()
        if not key.startswith("BEA_") and key not in {"CI", "BEANCOUNT_LOAD_CACHE_FILENAME", "PWD"}
    }
    env.update(
        PATH=f"{tmp_path / 'bin'}{os.pathsep}{os.environ['PATH']}",
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=str(ROOT / "src"),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        cwd=cwd,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )


def _files(tmp_path: Path) -> dict[str, bytes]:
    return {
        str(path.relative_to(tmp_path)): path.read_bytes()
        for folder in ("books", "empty", "decoy")
        for path in sorted((tmp_path / folder).rglob("*"))
        if path.is_file()
    }


def _answer(result: subprocess.CompletedProcess[str]) -> tuple[int, str, str]:
    return result.returncode, result.stdout, result.stderr


#: Each command with the exit status and a line its answer from the ledger's folder holds.
COMMANDS = {
    "check": (["--file", "{root}", "check"], 0, ""),
    "json-check": (["--json", "--file", "{root}", "check"], 0, '"valid": true'),
    "query": (["--file", "{root}", "query", "select narration, account where number < 0"], 0, "Coffee"),
    "update-preview": (
        ["--file", "{root}", "update", "transaction", "--id", "bank:TX-1", "--account", "Expenses:Food"],
        0,
        "+  Expenses:Food",
    ),
    "add-into-refused": (
        [
            "--file",
            "{root}",
            "add",
            "transaction",
            "Lunch",
            "--date",
            "2025-03-10",
            "-p",
            "Expenses:Food 10 USD",
            "-p",
            "Assets:Bank",
            "--into",
            "bank.bean",
        ],
        1,
        "bank.bean:6: Balance failed for 'Assets:Bank': expected -4.50 USD != accumulated -14.50 USD",
    ),
    "doctor": (["doctor", "print-options", "{root}"], 0, "bank.bean']"),
}


@pytest.mark.parametrize(("args", "status", "line"), COMMANDS.values(), ids=list(COMMANDS))
def test_a_read_answers_as_from_the_ledgers_folder(tmp_path: Path, args: list[str], status: int, line: str) -> None:
    root = _books(tmp_path)
    argv = [part.format(root=root) for part in args]
    before = _files(tmp_path)

    control = _bea(tmp_path, root.parent, *argv)

    assert control.returncode == status, control.stdout + control.stderr
    assert line in control.stdout + control.stderr
    for where in ELSEWHERE:
        result = _bea(tmp_path, tmp_path / where, *argv)
        out = result.stdout + result.stderr
        assert "does not match any files" not in out, where
        assert "Decoy" not in out, where
        assert _answer(result) == _answer(control), where
    assert _files(tmp_path) == before


def test_bean_check_reads_the_includes_beside_the_root(tmp_path: Path) -> None:
    """With errors to report, or options of its own, `check` runs upstream bean-check."""
    root = _books(tmp_path, BANK.replace("balance Assets:Bank -4.50", "balance Assets:Bank -5.00"))

    control = _bea(tmp_path, root.parent, "--file", str(root), "check")

    assert control.returncode == 1, control.stdout + control.stderr
    assert "bank.bean:6:" in control.stderr
    assert "Balance failed for 'Assets:Bank'" in control.stderr
    for where in ELSEWHERE:
        result = _bea(tmp_path, tmp_path / where, "--file", str(root), "check")
        assert _answer(result) == _answer(control), where
        verbose = _bea(tmp_path, tmp_path / where, "--file", str(root), "check", "-v")
        assert verbose.returncode == 1, verbose.stdout + verbose.stderr
        assert "Balance failed for 'Assets:Bank'" in verbose.stderr, where
        assert "does not match any files" not in verbose.stderr, where
        assert "Decoy" not in verbose.stderr, where


@pytest.mark.parametrize("where", ELSEWHERE)
def test_a_write_from_another_folder_lands_in_the_ledger(tmp_path: Path, where: str) -> None:
    root = _books(tmp_path)
    folder = tmp_path / where
    decoy = (tmp_path / "decoy" / "bank.bean").read_bytes()
    listing = sorted(path.name for path in folder.iterdir())

    update = _bea(
        tmp_path,
        folder,
        "--file",
        str(root),
        "update",
        "transaction",
        "--id",
        "bank:TX-1",
        "--account",
        "Expenses:Food",
        "--apply",
    )
    add = _bea(
        tmp_path,
        folder,
        "--file",
        str(root),
        "add",
        "transaction",
        "Lunch",
        "--date",
        "2025-04-01",
        "-p",
        "Expenses:Food 10 USD",
        "-p",
        "Assets:Bank",
        "--into",
        "bank.bean",
    )

    assert update.returncode == 0, update.stdout + update.stderr
    assert add.returncode == 0, add.stdout + add.stderr
    written = (root.parent / "bank.bean").read_text()
    assert "Expenses:Uncategorized" not in written
    assert '2025-04-01 * "Lunch"' in written
    assert (tmp_path / "decoy" / "bank.bean").read_bytes() == decoy
    assert sorted(path.name for path in folder.iterdir()) == listing
    check = _bea(tmp_path, folder, "--file", str(root), "check")
    assert check.returncode == 0, check.stdout + check.stderr


def test_an_export_made_elsewhere_checks_from_any_folder(tmp_path: Path) -> None:
    """`price export` copies the root's closure; the copy, an encrypted root too, checks from anywhere."""
    root = _books(tmp_path, main=MAIN.replace('option "documents" "docs"\n', ""))
    output = tmp_path / "export"

    exported = _bea(tmp_path, tmp_path / "decoy", "--file", str(root), "price", "export", "-o", str(output))

    assert exported.returncode == 0, exported.stdout + exported.stderr
    assert sorted(path.name for path in output.iterdir()) == ["bank.bean", "main.bean.gpg"]
    assert (output / "bank.bean").read_text() == BANK
    for where in ELSEWHERE:
        check = _bea(tmp_path, tmp_path / where, "--file", str(output / "main.bean.gpg"), "check")
        assert _answer(check) == (0, "", ""), where


def test_the_load_returns_to_the_working_directory_even_a_deleted_one(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The engine loads the root from its folder and goes back where it was, by descriptor."""
    from beancount import loader

    from bea_engine.managed_load import _load_encrypted_root_in_its_folder

    root = _books(tmp_path)
    monkeypatch.setenv("PATH", f"{tmp_path / 'bin'}{os.pathsep}{os.environ['PATH']}")
    # Installed for this test only.
    monkeypatch.setattr(loader, "load_encrypted_file", loader.load_encrypted_file)
    _load_encrypted_root_in_its_folder()
    gone = tmp_path / "gone"
    gone.mkdir()
    monkeypatch.chdir(gone)
    gone.rmdir()

    entries, errors, _ = loader.load_file(str(root))

    assert errors == []
    assert [entry.narration for entry in entries if hasattr(entry, "narration")] == ["Coffee"]
    with pytest.raises(FileNotFoundError):
        os.getcwd()
    monkeypatch.chdir(tmp_path / "decoy")
    entries, errors, _ = loader.load_file(str(root))
    assert errors == []
    assert [entry.narration for entry in entries if hasattr(entry, "narration")] == ["Coffee"]
    assert os.getcwd() == str(tmp_path / "decoy")
