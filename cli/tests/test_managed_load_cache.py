"""A ledger with a managed price include is answered from a load cache (w5/576).

The managed load staged the root under a fresh random name every time, so
Beancount's own cache, keyed on that name, never answered: every read
re-parsed the whole ledger (3.8 s each at 60k transactions, against 1.1 s
cached without the include). The load keeps its own cache, invalidated by the
ledger's files and the feed revisions in use.
"""

from __future__ import annotations

import os
import secrets
import sys
import time
from pathlib import Path
from typing import Any

import pytest
from beancount import loader

from bea_engine.managed_load import load_with_sources
from tests.test_price import FEED, _FeedHandler, _managed_ledger
from tests.test_price import feed_server as feed_server

TXNS = '2024-02-01 * "Lunch"\n  Expenses:Food  5 USD\n  Assets:Broker  -5 USD\n'


@pytest.fixture
def parses(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> list[str]:
    """Each full parse of the staged ledger, with every load slow enough to cache."""
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "xdg-cache"))
    monkeypatch.setattr(loader, "PICKLE_CACHE_THRESHOLD", 0)
    seen: list[str] = []
    real = loader.load_file

    def counting(filename: Any, *args: Any, **kwargs: Any) -> Any:
        seen.append(str(filename))
        return real(filename, *args, **kwargs)

    monkeypatch.setattr(loader, "load_file", counting)
    return seen


def _read(ledger: Path, feed_server: str, **kwargs: Any) -> Any:
    origins = (f"http://127.0.0.1:{feed_server.rsplit(':', 1)[1]}",)
    return load_with_sources(ledger, origins=origins, root=ledger.parent / "price-cache", **kwargs)


def _narrations(loaded: Any) -> list[str]:
    return [entry.narration for entry in loaded.entries if hasattr(entry, "narration")]


def test_a_second_read_is_served_from_the_cache(feed_server: str, tmp_path: Path, parses: list[str]) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(_managed_ledger(feed_server) + TXNS)

    first = _read(ledger, feed_server)
    second = _read(ledger, feed_server, offline=True)

    assert len(parses) == 1, parses
    assert _narrations(second) == _narrations(first) == ["Lunch"]
    assert [error.message for error in second.errors] == [error.message for error in first.errors]
    assert second.sources[0].revision == first.sources[0].revision


def test_an_edited_file_is_parsed_again(feed_server: str, tmp_path: Path, parses: list[str]) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(_managed_ledger(feed_server) + TXNS)
    _read(ledger, feed_server)

    time.sleep(0.01)
    ledger.write_text(_managed_ledger(feed_server) + TXNS + TXNS.replace("Lunch", "Dinner"))
    edited = _read(ledger, feed_server, offline=True)

    assert len(parses) == 2, parses
    assert _narrations(edited) == ["Lunch", "Dinner"]


def test_a_refreshed_feed_is_parsed_again(feed_server: str, tmp_path: Path, parses: list[str]) -> None:
    ledger = tmp_path / "main.bean"
    ledger.write_text(_managed_ledger(feed_server) + TXNS)
    _read(ledger, feed_server)
    newer = FEED.replace("; revision: r1", "; revision: r2") + "2026-09-12 price BTC 115000.00 USD\n"
    _FeedHandler.routes["/prices/BTC-USD"] = {
        "body": newer.encode("utf-8"),
        "headers": {"Content-Type": "text/plain; charset=utf-8", "ETag": '"r2"'},
        "etag": '"r2"',
        "etag_match": True,
    }

    refreshed = _read(ledger, feed_server, now=time.time() + 10 * 86400)

    assert len(parses) == 2, parses
    assert "115000.00" in {
        str(entry.amount.number) for entry in refreshed.entries if hasattr(entry, "amount") and entry.amount
    }


# Reads the account for each narration from `rules.json` beside the ledger.
RULES_PLUGIN = """import json, os
from beancount.core import data

__plugins__ = ("rules",)

def rules(entries, options_map, config=None):
    with open(os.path.join(os.path.dirname(options_map["filename"]), "rules.json")) as stream:
        accounts = json.load(stream)
    return [
        entry._replace(postings=[
            posting._replace(account=accounts[entry.narration]) if posting.account == "Expenses:Food" else posting
            for posting in entry.postings
        ])
        if isinstance(entry, data.Transaction) and entry.narration in accounts
        else entry
        for entry in entries
    ], []
"""


def test_a_file_a_plugin_read_is_part_of_the_cache(feed_server: str, tmp_path: Path, parses: list[str]) -> None:
    """A changed rules file a plugin reads is parsed again, as an edited ledger file is (w1/497)."""
    # In-process, a module name no other test imports.
    name = f"rules_{secrets.token_hex(4)}"
    plugin = RULES_PLUGIN.replace('"rules"', f'"{name}"').replace("def rules", f"def {name}")
    (tmp_path / f"{name}.py").write_text(plugin)
    rules = tmp_path / "rules.json"
    rules.write_text('{"Lunch": "Expenses:Food"}')
    ledger = tmp_path / "main.bean"
    header = f'option "insert_pythonpath" "TRUE"\nplugin "{name}"\n'
    ledger.write_text(header + _managed_ledger(feed_server) + "2024-01-01 open Expenses:Fuel\n" + TXNS)

    def accounts(loaded: Any) -> list[str]:
        return [posting.account for entry in loaded.entries if hasattr(entry, "postings") for posting in entry.postings]

    assert accounts(_read(ledger, feed_server)) == ["Expenses:Food", "Assets:Broker"]
    assert accounts(_read(ledger, feed_server, offline=True)) == ["Expenses:Food", "Assets:Broker"]
    assert len(parses) == 1, parses

    rules.write_text('{"Lunch": "Expenses:Fuel"}')
    edited = _read(ledger, feed_server, offline=True)

    assert len(parses) == 2, parses
    assert accounts(edited) == ["Expenses:Fuel", "Assets:Broker"]
    assert accounts(_read(ledger, feed_server, offline=True)) == ["Expenses:Fuel", "Assets:Broker"]
    assert len(parses) == 2, parses


# A plugin package that takes the lunch account from its own `accounts` module.
PACKAGE_PLUGIN = """import importlib
from beancount.core import data
from . import accounts

__plugins__ = ("relabel",)

def relabel(entries, options_map, config=None):
    # One process imports an edited module again only when it is reloaded.
    importlib.reload(accounts)
    return [
        entry._replace(postings=[
            posting._replace(account=accounts.LUNCH) if posting.account == "Expenses:Food" else posting
            for posting in entry.postings
        ])
        if isinstance(entry, data.Transaction)
        else entry
        for entry in entries
    ], []
"""


def test_a_module_of_a_plugin_package_outside_the_ledger_folder_is_part_of_the_cache(
    feed_server: str, tmp_path: Path, parses: list[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """An edited module beside a plugin package's `__init__.py`, found on the module path, is parsed again (w1/499)."""
    monkeypatch.setattr(sys, "dont_write_bytecode", True)
    # In-process, a package name no other test imports.
    name = f"pkg_{secrets.token_hex(4)}"
    package = tmp_path / "plugins" / name
    package.mkdir(parents=True)
    (package / "__init__.py").write_text(PACKAGE_PLUGIN)
    accounts_module = package / "accounts.py"
    accounts_module.write_text('LUNCH = "Expenses:Food"\n')
    monkeypatch.syspath_prepend(str(tmp_path / "plugins"))
    books = tmp_path / "books"
    books.mkdir()
    ledger = books / "main.bean"
    header = f'plugin "{name}"\n'
    ledger.write_text(header + _managed_ledger(feed_server) + "2024-01-01 open Expenses:Fuel\n" + TXNS)

    def accounts(loaded: Any) -> list[str]:
        return [posting.account for entry in loaded.entries if hasattr(entry, "postings") for posting in entry.postings]

    try:
        assert accounts(_read(ledger, feed_server)) == ["Expenses:Food", "Assets:Broker"]
        assert accounts(_read(ledger, feed_server, offline=True)) == ["Expenses:Food", "Assets:Broker"]
        assert len(parses) == 1, parses

        accounts_module.write_text('LUNCH = "Expenses:Fuel"\n')
        edited = _read(ledger, feed_server, offline=True)

        assert len(parses) == 2, parses
        assert accounts(edited) == ["Expenses:Fuel", "Assets:Broker"]
        assert accounts(_read(ledger, feed_server, offline=True)) == ["Expenses:Fuel", "Assets:Broker"]
        assert len(parses) == 2, parses
    finally:
        for module in [module for module in sys.modules if module == name or module.startswith(f"{name}.")]:
            del sys.modules[module]


def test_disable_variable_forces_a_fresh_managed_load_and_removes_the_cache(
    feed_server: str, tmp_path: Path, parses: list[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """`BEANCOUNT_DISABLE_LOAD_CACHE` bypasses the `.managed` cache like upstream's (w5/776)."""
    ledger = tmp_path / "main.bean"
    ledger.write_text(_managed_ledger(feed_server) + TXNS)
    _read(ledger, feed_server)
    assert len(parses) == 1
    assert list((tmp_path / "xdg-cache").rglob("*.managed"))

    before = ledger.stat()
    ledger.write_text(_managed_ledger(feed_server) + TXNS.replace("Expenses:Food", "Expenses:Fodo"))
    os.utime(ledger, ns=(before.st_atime_ns, before.st_mtime_ns))
    stale = _read(ledger, feed_server, offline=True)

    assert len(parses) == 1, parses
    assert [error.message for error in stale.errors] == []

    monkeypatch.setenv("BEANCOUNT_DISABLE_LOAD_CACHE", "1")
    fresh = _read(ledger, feed_server, offline=True)

    assert len(parses) == 2, parses
    assert any("Expenses:Fodo" in error.message for error in fresh.errors)
    assert list((tmp_path / "xdg-cache").rglob("*.managed")) == []
