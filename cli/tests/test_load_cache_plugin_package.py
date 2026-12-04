"""The ledger cache is invalidated when any module of a plugin package changes, wherever the package lives (w1/499).

The cached load fingerprinted the module a `plugin` line names and the
modules it imported from under the ledger's directory or its `pythonpath`.
A plugin package kept in its own folder and found through `PYTHONPATH` was
fingerprinted by its `__init__.py` alone: after an edit to `myplug/rates.py`
every read served the old output until a ledger file changed. The helper
record now holds every Python file a load imported outside the engine's own
installation.
"""

from __future__ import annotations

import importlib
import json
import os
import secrets
import sys
from pathlib import Path

import beancount
from beancount.core import data

from bea_engine import managed_load
from bea_engine.managed_load import _helper_fingerprint
from tests.conftest import MONOTONIC_LOAD_CLOCK
from tests.test_import_source_facts import _bea

# No `insert_pythonpath`: the package is outside the ledger's folder.
LEDGER = """option "operating_currency" "USD"
plugin "myplug"
2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Fuel USD

2026-01-05 * "Cafe" "Lunch"
  Assets:Checking  -12.00 USD
  Expenses:Food
"""
QUERY = "SELECT account WHERE payee = 'Cafe' AND account ~ '^Expenses'"
# The sleep makes the load slow enough for Beancount to write its cache, timed
# on the monotonic clock (`MONOTONIC_LOAD_CLOCK`). `runs.txt` counts the loads
# that ran the plugin.
INIT = """import os, time
from beancount.core import data
from myplug.rates import ACCOUNT

__plugins__ = ("run",)

def run(entries, options_map, config=None):
    time.sleep(1.05)
    with open(os.path.join(os.path.dirname(options_map["filename"]), "runs.txt"), "a") as runs:
        runs.write("x")
    return [
        entry._replace(postings=[
            posting._replace(account=ACCOUNT) if posting.account == "Expenses:Food" else posting
            for posting in entry.postings
        ])
        if isinstance(entry, data.Transaction)
        else entry
        for entry in entries
    ], []
"""


def _books(tmp_path: Path) -> Path:
    books = tmp_path / "books"
    books.mkdir()
    (books / "main.bean").write_text(LEDGER)
    package = tmp_path / "plugins" / "myplug"
    package.mkdir(parents=True)
    (package / "__init__.py").write_text(INIT)
    rates = package / "rates.py"
    rates.write_text('ACCOUNT = "Expenses:Food"\n')
    return rates


def _account(tmp_path: Path) -> str:
    result = _bea(
        tmp_path, "query", QUERY, ledger="books/main.bean", pythonpath=[MONOTONIC_LOAD_CLOCK, tmp_path / "plugins"]
    )
    assert result.returncode == 0, result.stderr
    return str(json.loads(result.stdout)["data"]["rows"][0][0])


def _runs(tmp_path: Path) -> int:
    """How many times the plugin has actually run: a cached read does not run it."""
    marker = tmp_path / "books" / "runs.txt"
    return len(marker.read_text()) if marker.exists() else 0


def test_editing_a_module_of_a_plugin_package_on_pythonpath_reloads(tmp_path: Path) -> None:
    rates = _books(tmp_path)

    assert _account(tmp_path) == "Expenses:Food"
    assert _account(tmp_path) == "Expenses:Food"
    assert _runs(tmp_path) == 1
    ledger_before = (tmp_path / "books" / "main.bean").read_bytes()
    # The same size: the file's bytes are its identity.
    rates.write_text('ACCOUNT = "Expenses:Fuel"\n')

    assert _account(tmp_path) == "Expenses:Fuel"
    assert _runs(tmp_path) == 2
    # An unchanged package keeps serving the cache.
    assert _account(tmp_path) == "Expenses:Fuel"
    assert _runs(tmp_path) == 2
    assert (tmp_path / "books" / "main.bean").read_bytes() == ledger_before


def test_the_helper_record_is_the_users_code_and_not_the_engines(tmp_path: Path) -> None:
    """Code imported from any folder counts; the standard library, installed packages and bea's runtime do not."""
    name = f"elsewhere_{secrets.token_hex(4)}"
    folder = tmp_path / "elsewhere"
    folder.mkdir()
    (folder / f"{name}.py").write_text("X = 1\n")
    sys.path.insert(0, str(folder))
    try:
        importlib.import_module(name)
        recorded = [path for path, _identity in _helper_fingerprint()]
    finally:
        sys.path.remove(str(folder))
        sys.modules.pop(name, None)

    assert os.path.realpath(folder / f"{name}.py") in recorded
    for engine_module in (json, data, beancount, managed_load):
        assert os.path.realpath(str(engine_module.__file__)) not in recorded
