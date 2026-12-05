"""A plugin that fails inside an encrypted root is named at its own `plugin` line (w1/527).

When a ledger plugin cannot be imported, raises, or calls `sys.exit`, bea names
the `plugin "…"` line that loaded it by scanning the root's text. For an
encrypted root (`bea --file main.bean.gpg`) that scan read the ciphertext, found
no such line, and every read and refused write put the failure at `<ledger>:0`,
which names no file and no line. The scan now reads the plaintext the loader
decrypted, held in memory (w1/512), so each answer is the one the same ledger
gives unencrypted, at the same line, and nothing decrypted reaches disk (w1/506).

A fake `gpg` on PATH stands in for the real decryption, as in
`test_encrypted_root_any_folder.py`.
"""

from __future__ import annotations

import os
import shlex
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
#: The plugin line is the eighth, so neither line 0 nor line 1 can pass for it.
MAIN = """\
option "operating_currency" "USD"
option "insert_pythonpath" "TRUE"
include "bank.bean"

2025-01-01 open Assets:Bank USD
2025-01-01 open Expenses:Food USD

plugin "{plugin}"
"""
BANK = """\
2025-02-01 * "Cafe" "Coffee"
  Assets:Bank   -4.50 USD
  Expenses:Food  4.50 USD
"""
#: Only the encrypted root's plaintext holds it: no file the run writes may.
MARKER = "; w1-527 plaintext only the fake gpg prints"
RAISES = '__plugins__ = ["run"]\ndef run(entries, options):\n    raise ValueError("p_fail: boom")\n'
EXITS = 'import sys\n__plugins__ = ["run"]\ndef run(entries, options):\n    sys.exit("p_fail: stop")\n'
#: Exits only on the entry a write adds, so only the staged load of the candidate fails (w1/526).
EXITS_ON_WRITE = """\
import sys
from beancount.core import data
__plugins__ = ["run"]
def run(entries, options):
    for entry in entries:
        if isinstance(entry, data.Transaction) and entry.narration == "Forbidden":
            sys.exit("p_fail: stop")
    return entries, []
"""
NOTE = ["add", "note", "--date", "2025-03-05", "-a", "Assets:Bank", "-m", "hello", "--into", "bank.bean"]
FORBIDDEN = [
    *["add", "transaction", "Forbidden", "--date", "2025-03-05"],
    *["-p", "Expenses:Food 1.00 USD", "-p", "Assets:Bank", "--into", "bank.bean"],
]
RAN = 'Plugin "p_fail" failed while running: '
#: Each case: the plugin's name and module (None: no module), the command, and its failure's words.
CASES = {
    "raises-check": ("p_fail", RAISES, ["check"], RAN + "ValueError: p_fail: boom."),
    "raises-list": ("p_fail", RAISES, ["list", "open"], RAN + "ValueError: p_fail: boom."),
    "raises-write": ("p_fail", RAISES, NOTE, RAN + "ValueError: p_fail: boom."),
    "exits-check": ("p_fail", EXITS, ["check"], RAN + "SystemExit: p_fail: stop."),
    "exits-list": ("p_fail", EXITS, ["list", "open"], RAN + "SystemExit: p_fail: stop."),
    "exits-write": ("p_fail", EXITS, NOTE, RAN + "SystemExit: p_fail: stop."),
    "exits-on-write": ("p_fail", EXITS_ON_WRITE, FORBIDDEN, RAN + "SystemExit: p_fail: stop."),
    "missing-check": ("p_missing", None, ["check"], 'Cannot import plugin "p_missing": ModuleNotFoundError: '),
}
#: Like a real GnuPG file: NUL bytes and bytes that are not UTF-8.
CIPHERTEXT = b"\x85\x01\x0c\x03\x00\x00\xff\xfe binary ciphertext\x00"
DECRYPTS = '#!/bin/sh\nfor arg; do last=$arg; done\nexec /bin/cat {plain}/"$(basename "$last")"\n'

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="the fake gpg is a shell script")


def _books(tmp_path: Path, plugin: str, module: str | None) -> tuple[Path, Path]:
    """`plain/main.bean` and `books/main.bean.gpg`, the same ledger as plaintext and encrypted."""
    for folder in ("plain", "books", "bin", "decrypted"):
        (tmp_path / folder).mkdir()
    for folder in ("plain", "books"):
        (tmp_path / folder / "bank.bean").write_text(BANK)
        if module is not None:
            (tmp_path / folder / f"{plugin}.py").write_text(module)
    gpg = tmp_path / "bin" / "gpg"
    gpg.write_text(DECRYPTS.format(plain=shlex.quote(str(tmp_path / "decrypted"))))
    gpg.chmod(0o755)
    (tmp_path / "plain" / "main.bean").write_text(MAIN.format(plugin=plugin))
    (tmp_path / "books" / "main.bean.gpg").write_bytes(CIPHERTEXT)
    (tmp_path / "decrypted" / "main.bean.gpg").write_text(MAIN.format(plugin=plugin) + MARKER + "\n")
    return tmp_path / "plain" / "main.bean", tmp_path / "books" / "main.bean.gpg"


def _bea(tmp_path: Path, root: Path, *args: str) -> subprocess.CompletedProcess[str]:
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
        [sys.executable, "-m", "cli.main", "--file", str(root), *args],
        cwd=root.parent,
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )


def _written(tmp_path: Path) -> dict[str, bytes]:
    """Every file under `tmp_path` but the fake gpg's own plaintext."""
    return {
        str(path.relative_to(tmp_path)): path.read_bytes()
        for path in sorted(tmp_path.rglob("*"))
        if path.is_file() and not path.is_relative_to(tmp_path / "decrypted")
    }


@pytest.mark.parametrize("case", CASES)
def test_the_failure_names_the_encrypted_roots_plugin_line_as_plaintext_does(tmp_path: Path, case: str) -> None:
    plugin, module, args, words = CASES[case]
    plain, encrypted = _books(tmp_path, plugin, module)
    books = encrypted.parent
    before = {name: (books / name).read_bytes() for name in ("main.bean.gpg", "bank.bean")}

    control = _bea(tmp_path, plain, *args)
    result = _bea(tmp_path, encrypted, *args)

    assert control.returncode == 1, control.stdout + control.stderr
    assert f"{plain}:8: {words}" in control.stderr, control.stderr
    assert f"{encrypted}:8: {words}" in result.stderr, result.stderr
    assert "<ledger>:0" not in result.stdout + result.stderr

    def as_encrypted(text: str) -> str:
        return text.replace(str(plain), str(encrypted)).replace(str(plain.parent), str(books))

    assert (result.returncode, result.stdout, result.stderr) == (
        control.returncode,
        as_encrypted(control.stdout),
        as_encrypted(control.stderr),
    )
    assert {name: (books / name).read_bytes() for name in before} == before
    assert [path.name for path in books.iterdir() if path.name.startswith(".bea-")] == []
    assert [name for name, content in _written(tmp_path).items() if MARKER.encode() in content] == []
