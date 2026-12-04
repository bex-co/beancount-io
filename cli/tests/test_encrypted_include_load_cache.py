"""A ledger with an encrypted member is never written to a load cache (w1/506).

Once a load took a second, Beancount pickled every entry it returned, the
decrypted ones of an included `.gpg` file among them, into bea's private load
cache: a plaintext copy of what the user encrypted, though USAGE says bea
decrypts such a member in memory and never to disk. Upstream caches no
encrypted root, but caches the closure of a plaintext root whatever it
includes, and bean-check and bean-doctor did the same through the cache path
bea hands them. Such a ledger now loads uncached everywhere, and a cache an
earlier version kept for it is removed by the next read instead of served.

A fake `gpg` on PATH stands in for the real decryption, as in
`test_encrypted_include_undecryptable.py`. Every load in the child processes
is made to take a second, as in `test_load_cache_outside_ledger_directory.py`,
so a tiny ledger caches the way a large one does.
"""

from __future__ import annotations

import os
import shlex
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path

import pytest

from tests.test_load_cache_outside_ledger_directory import SLOW_LOADS

ROOT = Path(__file__).resolve().parents[1]
SECRET = "TOPSECRET-salary"
YEAR = f"""\
2025-01-05 * "Employer" "{SECRET}"
  Assets:Bank      100 USD
  Income:Salary
"""
MAIN = """\
option "operating_currency" "USD"
2024-01-01 open Assets:Bank USD
2024-01-01 open Income:Salary USD
include "{member}"
2025-01-06 * "Coffee"
  Assets:Bank     -2 USD
  Income:Salary
{extra}"""
#: Like a real GnuPG file: NUL bytes and bytes that are not UTF-8.
CIPHERTEXT = b"\x85\x01\x0c\x03\x00\x00\xff\xfe binary ciphertext\x00"


def _books(tmp_path: Path, *, encrypted: bool = True, extra: str = "") -> Path:
    """`books/main.bean` including `2025.bean.gpg`, which the fake gpg decrypts to YEAR; or the plaintext control."""
    books = tmp_path / "books"
    books.mkdir()
    (tmp_path / "bin").mkdir()
    keyring = tmp_path / "keyring"
    keyring.mkdir()
    member = "2025.bean.gpg" if encrypted else "2025.bean"
    if encrypted:
        (books / member).write_bytes(CIPHERTEXT)
        (keyring / member).write_text(YEAR)
    else:
        (books / member).write_text(YEAR)
    gpg = tmp_path / "bin" / "gpg"
    # What the key would decrypt the file to: gpg's last argument is the file.
    plain = shlex.quote(str(keyring))
    gpg.write_text(f'#!/bin/sh\nfor arg; do last=$arg; done\nexec /bin/cat {plain}/"$(basename "$last")"\n')
    gpg.chmod(0o755)
    (books / "main.bean").write_text(MAIN.format(member=member, extra=extra))
    return books


def _bea(tmp_path: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith(("BEA_", "BEANCOUNT_")) and k != "CI"}
    site = tmp_path / "site"
    site.mkdir(exist_ok=True)
    (site / "sitecustomize.py").write_text(SLOW_LOADS, encoding="utf-8")
    env.update(
        PATH=f"{tmp_path / 'bin'}{os.pathsep}{os.environ['PATH']}",
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        XDG_DATA_HOME=str(tmp_path / "data"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=os.pathsep.join([str(ROOT / "src"), str(site)]),
        TERM="dumb",
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", *args],
        cwd=tmp_path / "books",
        env=env,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=180,
        check=False,
    )


def _holding_the_secret(*roots: Path) -> list[Path]:
    """Every file under `roots` whose bytes hold the decrypted narration."""
    return sorted(
        path
        for root in roots
        if root.exists()
        for path in root.rglob("*")
        if path.is_file() and SECRET.encode() in path.read_bytes()
    )


READS = {
    "balance": ["--file", "main.bean", "balance", "Assets:Bank"],
    "check": ["--file", "main.bean", "check"],
    "json-check": ["--json", "--file", "main.bean", "check"],
    "list": ["--file", "main.bean", "list", "transaction"],
    "query": ["--file", "main.bean", "query", "SELECT narration"],
    # Beanquery's own source loads through upstream's loader.
    "query-source": ["query", "--source", "main.bean", "SELECT narration"],
    # bean-doctor, and upstream's doctor run inside the helper.
    "doctor-native": ["doctor", "display-context", "main.bean"],
    "doctor-scoped": ["doctor", "linked", "main.bean", "5"],
}


@pytest.mark.parametrize("args", list(READS.values()), ids=list(READS))
def test_no_read_leaves_the_decrypted_entries_in_a_cache(tmp_path: Path, args: list[str]) -> None:
    books = _books(tmp_path)

    result = _bea(tmp_path, *args)

    assert result.returncode == 0, result.stderr
    if "query" in args or "list" in args:
        # The member was decrypted: the test reads what the key unlocks.
        assert SECRET in result.stdout
    assert _holding_the_secret(tmp_path / "cache", books) == []
    assert sorted(path.name for path in books.iterdir()) == ["2025.bean.gpg", "main.bean"]


def test_a_named_cache_file_is_not_written_for_such_a_ledger(tmp_path: Path) -> None:
    _books(tmp_path)
    named = tmp_path / "elsewhere" / "check.cache"
    named.parent.mkdir()

    result = _bea(tmp_path, "--file", "main.bean", "check", "--cache-filename", str(named))

    assert result.returncode == 0, result.stderr
    assert "A ledger with an encrypted member is never cached, so --cache-filename is ignored." in result.stderr
    assert not named.exists()
    assert _holding_the_secret(tmp_path / "cache") == []


def test_a_plaintext_include_still_caches(tmp_path: Path) -> None:
    """The control: the same ledger with the member in plaintext caches as before."""
    _books(tmp_path, encrypted=False)

    result = _bea(tmp_path, "--file", "main.bean", "balance", "Assets:Bank")

    assert result.returncode == 0, result.stderr
    cached = _holding_the_secret(tmp_path / "cache")
    assert [path.parent.name for path in cached] == ["load-cache"]


@pytest.fixture
def cached_loads(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """In this process: the fake gpg on PATH, a private cache home, and every load slow enough to cache."""
    from beancount import loader

    from bea_engine.ledger.write import keep_load_cache_private

    monkeypatch.delenv("BEANCOUNT_DISABLE_LOAD_CACHE", raising=False)
    monkeypatch.delenv("BEANCOUNT_LOAD_CACHE_FILENAME", raising=False)
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    monkeypatch.setenv("PATH", f"{tmp_path / 'bin'}{os.pathsep}{os.environ['PATH']}")
    keep_load_cache_private()
    # `initialize` binds the threshold when it builds the cached loader.
    monkeypatch.setattr(loader, "PICKLE_CACHE_THRESHOLD", 0.0)
    loader.initialize(use_cache=True)
    try:
        yield
    finally:
        monkeypatch.undo()
        loader.initialize(os.getenv("BEANCOUNT_DISABLE_LOAD_CACHE") is None)


def _narrations(entries: list[object]) -> list[str]:
    return sorted(str(getattr(entry, "narration", "")) for entry in entries if hasattr(entry, "narration"))


def test_a_cache_an_earlier_version_kept_is_removed_not_served(tmp_path: Path, cached_loads: None) -> None:
    from beancount import loader

    from bea_engine import managed_load
    from bea_engine.ledger.write import pickle_cache_of

    root = _books(tmp_path) / "main.bean"
    # What the engine kept before: upstream's cache of the decrypted closure,
    # marked as its own load, and a managed-load cache beside it.
    _entries, _errors, options = loader.load_file(str(root))
    cache = pickle_cache_of(root)
    managed_load._mark_engine_cache(cache, options)
    assert SECRET.encode() in cache.read_bytes(), "the earlier cache is the precondition"
    managed = Path(f"{cache}.managed")
    managed.write_bytes(cache.read_bytes())

    entries, errors, _options = managed_load.load_file(root)

    assert errors == []
    assert _narrations(entries) == ["Coffee", SECRET]
    assert not cache.exists()
    assert not managed.exists()
    assert _holding_the_secret(tmp_path / "cache") == []


def test_a_staged_load_keeps_no_managed_cache(tmp_path: Path, cached_loads: None) -> None:
    """A refused URL include sends the load through staged copies and bea's own `.managed` cache."""
    from bea_engine import managed_load
    from bea_engine.ledger.write import pickle_cache_of

    root = _books(tmp_path, extra='include "https://example.com/x.bean"\n') / "main.bean"

    loaded = managed_load.load_with_sources(root)

    assert SECRET in _narrations(loaded.entries)
    assert any("is not an allowed managed price source" in str(error.message) for error in loaded.errors)
    assert not Path(f"{pickle_cache_of(root)}.managed").exists()
    assert _holding_the_secret(tmp_path / "cache", root.parent) == []


def test_natives_get_the_null_device_as_their_cache(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from cli.engine import launch

    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "cache"))
    root = _books(tmp_path) / "main.bean"
    nowhere = os.path.join(os.devnull, "{filename}")

    assert launch.load_cache_pattern(root) == nowhere
    # Wherever the user points the cache, a decrypted load is not stored there.
    monkeypatch.setenv("BEANCOUNT_LOAD_CACHE_FILENAME", str(tmp_path / "{filename}.cache"))
    assert launch.load_cache_pattern(root) == nowhere

    (root.parent / "plain.bean").write_text(YEAR)
    assert launch.load_cache_pattern(root.parent / "plain.bean") == str(tmp_path / "{filename}.cache")
