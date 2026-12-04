"""The ledger cache is invalidated when a file a plugin reads changes (w1/497).

The cached load recorded the plugin modules and the local modules they import,
but not the data files they open. A categorizer reading payee rules from
`rules.json` beside the ledger kept answering from the cache with the old
rules after an edit: reads were stale, `check` said valid, and every write was
refused for an error the ledger already had, `--allow-errors` included, until
a ledger file changed.

The same held for rules kept as Python and loaded by path
(`spec_from_file_location`, `runpy.run_path`): every `.py` name was skipped as
a module the helper record covers, and that record lists only imported
modules (w1/500).
"""

from __future__ import annotations

import importlib
import importlib.util
import json
import os
import runpy
import secrets
import subprocess
import sys
import sysconfig
from hashlib import sha256
from pathlib import Path

import pytest

from bea_engine.managed_load import (
    _ENGINE_CACHE_MARK,
    _PLUGIN_READS,
    _PLUGIN_RECORD,
    _files_changed,
    _helper_fingerprint,
    _plugin_record,
)
from tests.conftest import MONOTONIC_LOAD_CLOCK
from tests.test_import_source_facts import _bea

ROOT = Path(__file__).resolve().parents[1]
LEDGER = """option "operating_currency" "USD"
option "insert_pythonpath" "TRUE"
plugin "cat_rules"
2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Fuel USD
2026-01-01 open Expenses:Uncategorized USD

2026-01-05 * "Cafe" "Lunch"
  Assets:Checking  -12.00 USD
  Expenses:Uncategorized
"""
QUERY = "SELECT account WHERE payee = 'Cafe' AND account ~ '^Expenses'"
# The sleep makes the load slow enough for Beancount to write its cache, timed
# on the monotonic clock (`MONOTONIC_LOAD_CLOCK`). `runs.txt` is opened to be
# appended to, which is no input: it counts the loads that ran the plugin.
PLUGIN = """import json, os, time
from beancount.core import data

__plugins__ = ("cat_rules",)

def cat_rules(entries, options_map, config=None):
    time.sleep(1.05)
    folder = os.path.dirname(options_map["filename"])
    with open(os.path.join(folder, "runs.txt"), "a") as runs:
        runs.write("x")
    with open(os.path.join(folder, "rules.json")) as stream:
        rules = json.load(stream)
    result = []
    for entry in entries:
        if isinstance(entry, data.Transaction) and entry.payee in rules:
            entry = entry._replace(postings=[
                posting._replace(account=rules[entry.payee]) if posting.account == "Expenses:Uncategorized" else posting
                for posting in entry.postings
            ])
        result.append(entry)
    return result, []
"""


# The same categorizer with its rules kept as Python, loaded by path the way
# the plugin's config says: no module of that name is ever imported.
CODE_PLUGIN = PLUGIN.replace(
    """    with open(os.path.join(folder, "rules.json")) as stream:
        rules = json.load(stream)
""",
    """    path = os.path.join(folder, "rules.py")
    if config == "runpy":
        rules = runpy.run_path(path)["RULES"]
    else:
        spec = importlib.util.spec_from_file_location("cat_rules_settings", path)
        settings = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(settings)
        rules = settings.RULES
""",
).replace("import json, os, time", "import importlib.util, os, runpy, time")


def _books(tmp_path: Path, account: str) -> Path:
    (tmp_path / "main.bean").write_text(LEDGER)
    (tmp_path / "cat_rules.py").write_text(PLUGIN)
    rules = tmp_path / "rules.json"
    _rule(rules, account)
    return rules


def _rule(rules: Path, account: str) -> None:
    rules.write_text(json.dumps({"Cafe": account}))


def _account(tmp_path: Path) -> str:
    result = _bea(tmp_path, "query", QUERY, pythonpath=MONOTONIC_LOAD_CLOCK)
    assert result.returncode == 0, result.stderr
    return str(json.loads(result.stdout)["data"]["rows"][0][0])


def _runs(tmp_path: Path) -> int:
    """How many times the plugin has actually run: a cached read does not run it."""
    marker = tmp_path / "runs.txt"
    return len(marker.read_text()) if marker.exists() else 0


def _native_check(tmp_path: Path) -> subprocess.CompletedProcess[str]:
    """Text `bea check`, which ends in bean-check reading the same cache."""
    env = {k: v for k, v in os.environ.items() if not k.startswith(("BEA_", "BEANCOUNT_")) and k != "CI"}
    env.update(
        BEA_CONFIG_DIR=str(tmp_path / "config"),
        XDG_CACHE_HOME=str(tmp_path / "cache"),
        BEA_NO_UPDATE_NOTIFIER="1",
        PYTHONPATH=os.pathsep.join([str(ROOT / "src"), str(MONOTONIC_LOAD_CLOCK)]),
        NO_COLOR="1",
    )
    return subprocess.run(
        [sys.executable, "-m", "cli.main", "--file", str(tmp_path / "main.bean"), "check"],
        env=env,
        cwd=tmp_path,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=120,
    )


def test_editing_the_rules_file_reloads_the_plugin_output(tmp_path: Path) -> None:
    rules = _books(tmp_path, "Expenses:Food")

    assert _account(tmp_path) == "Expenses:Food"
    assert _account(tmp_path) == "Expenses:Food"
    assert _runs(tmp_path) == 1
    ledger_before = (tmp_path / "main.bean").read_bytes()
    # The same size: the file's bytes are its identity.
    _rule(rules, "Expenses:Fuel")

    assert _account(tmp_path) == "Expenses:Fuel"
    assert _runs(tmp_path) == 2
    assert _account(tmp_path) == "Expenses:Fuel"
    assert _runs(tmp_path) == 2
    assert (tmp_path / "main.bean").read_bytes() == ledger_before


@pytest.mark.parametrize("loader", ["spec_from_file_location", "runpy"])
def test_editing_rules_kept_as_python_reloads_the_plugin_output(tmp_path: Path, loader: str) -> None:
    """A `.py` file the plugin runs by path is a file it reads (w1/500)."""
    (tmp_path / "main.bean").write_text(LEDGER.replace('plugin "cat_rules"', f'plugin "cat_rules" "{loader}"'))
    (tmp_path / "cat_rules.py").write_text(CODE_PLUGIN)
    rules = tmp_path / "rules.py"
    rules.write_text('RULES = {"Cafe": "Expenses:Food"}\n')

    assert _account(tmp_path) == "Expenses:Food"
    assert _account(tmp_path) == "Expenses:Food"
    assert _runs(tmp_path) == 1
    ledger_before = (tmp_path / "main.bean").read_bytes()
    # The same size: the file's bytes are its identity.
    rules.write_text('RULES = {"Cafe": "Expenses:Fuel"}\n')

    assert _account(tmp_path) == "Expenses:Fuel"
    assert _runs(tmp_path) == 2
    # Unchanged rules keep serving the cache.
    assert _account(tmp_path) == "Expenses:Fuel"
    assert _runs(tmp_path) == 2
    assert (tmp_path / "main.bean").read_bytes() == ledger_before


def test_check_and_writes_answer_from_the_edited_rules(tmp_path: Path) -> None:
    rules = _books(tmp_path, "Expenses:Food")
    assert _account(tmp_path) == "Expenses:Food"

    _rule(rules, "Expenses:Nope")
    checked = _bea(tmp_path, "check", pythonpath=MONOTONIC_LOAD_CLOCK)
    assert checked.returncode == 1, checked.stdout
    [detail] = json.loads(checked.stderr)["error"]["details"]
    assert detail.endswith("main.bean:9: Invalid reference to unknown account 'Expenses:Nope'")
    native = _native_check(tmp_path)
    assert native.returncode == 1, native.stdout + native.stderr
    assert "Expenses:Nope" in native.stdout + native.stderr

    # The other way: a warm cache holding the error does not outlive the fix.
    _rule(rules, "Expenses:Food")
    healed = _bea(tmp_path, "check", pythonpath=MONOTONIC_LOAD_CLOCK)
    assert healed.returncode == 0, healed.stdout
    assert json.loads(healed.stdout)["data"]["valid"] is True
    assert _native_check(tmp_path).returncode == 0

    # The error is the ledger's own, so `--allow-errors` writes past it.
    _rule(rules, "Expenses:Nope")
    written = _bea(
        tmp_path,
        "add",
        "transaction",
        "--date",
        "2026-01-06",
        "Bus",
        "-p",
        "Assets:Checking -2.00 USD",
        "-p",
        "Expenses:Food",
        "--allow-errors",
        pythonpath=MONOTONIC_LOAD_CLOCK,
    )
    assert written.returncode == 0, written.stdout + written.stderr
    assert '"Bus"' in (tmp_path / "main.bean").read_text()


def test_reads_are_noted_while_plugins_run_and_writes_are_not(tmp_path: Path) -> None:
    read = tmp_path / "read.json"
    read.write_text("{}")
    written = tmp_path / "written.txt"
    module = tmp_path / "module.py"
    module.write_text("x = 1\n")
    missing = tmp_path / "missing.json"
    fifo = tmp_path / "fifo"
    os.mkfifo(fifo)
    before = tmp_path / "before.json"
    before.write_text("{}")
    options = {"plugin": [("cat_rules", None)], "filename": str(tmp_path / "main.bean"), "include": []}

    before.read_text()
    with _PLUGIN_READS.watching(options):
        read.read_text()
        read.read_text()
        written.write_text("x")
        with written.open("a") as stream:
            stream.write("y")
        # Python source read as data is read like any file (w1/500).
        module.read_text()
        try:
            missing.read_text()
        except FileNotFoundError:
            pass
        # A FIFO has no identity to keep, and is not read to find one.
        os.close(os.open(fifo, os.O_RDONLY | os.O_NONBLOCK))

    recorded = _PLUGIN_READS.record(options)
    assert recorded == sorted(
        [
            [str(read), [2, sha256(b"{}").hexdigest()]],
            [str(module), [6, sha256(b"x = 1\n").hexdigest()]],
            [str(missing), None],
        ],
        key=lambda item: str(item[0]),
    )
    assert _files_changed(recorded) is False
    missing.write_text("{}")
    assert _files_changed(recorded) is True


def test_python_a_plugin_runs_by_path_is_read_and_engine_or_imported_code_is_not(tmp_path: Path) -> None:
    """Rules run by path are recorded once, from source or bytecode; engine code and imports are not (w1/500)."""
    options = {"plugin": [("cat_rules", None)], "filename": str(tmp_path / "main.bean"), "include": []}
    by_spec = tmp_path / "rules.py"
    by_spec.write_text('RULES = {"Cafe": "Expenses:Food"}\n')
    by_runpy = tmp_path / "settings.py"
    by_runpy.write_text("RATE = 1\n")
    # Bytecode beside a source stands for that source.
    compiled = tmp_path / "compiled.py"
    compiled.write_text("RATE = 2\n")
    bytecode = Path(importlib.util.cache_from_source(str(compiled)))
    bytecode.parent.mkdir(exist_ok=True)
    bytecode.write_bytes(b"not really bytecode")
    # A standard-library file the plugin reads but no one imports.
    stdlib = Path(sysconfig.get_path("stdlib")) / "this.py"
    assert stdlib.is_file()
    name = f"imported_{secrets.token_hex(4)}"
    imported = tmp_path / f"{name}.py"
    imported.write_text("X = 1\n")

    # A standard-library module the plugin imports for the first time.
    fresh = sys.modules.pop("colorsys", None)
    sys.path.insert(0, str(tmp_path))
    try:
        with _PLUGIN_READS.watching(options):
            spec = importlib.util.spec_from_file_location("cat_rules_settings", by_spec)
            assert spec is not None and spec.loader is not None
            spec.loader.exec_module(importlib.util.module_from_spec(spec))
            runpy.run_path(str(by_runpy))
            bytecode.read_bytes()
            stdlib.read_bytes()
            importlib.import_module(name)
            colorsys = importlib.import_module("colorsys")
        recorded = _PLUGIN_READS.record(options)
        helpers = [path for path, _identity in _helper_fingerprint()]
    finally:
        sys.path.remove(str(tmp_path))
        sys.modules.pop(name, None)
        if fresh is not None:
            sys.modules["colorsys"] = fresh

    assert recorded == sorted(
        [
            [str(path), [path.stat().st_size, sha256(path.read_bytes()).hexdigest()]]
            for path in (by_spec, by_runpy, compiled)
        ],
        key=lambda item: str(item[0]),
    )
    # The imported module is the helper record's alone; the engine's own code is in neither.
    assert os.path.realpath(imported) in helpers
    assert os.path.realpath(stdlib) not in helpers
    assert os.path.realpath(str(colorsys.__file__)) not in helpers
    by_spec.write_text('RULES = {"Cafe": "Expenses:Fuel"}\n')
    assert _files_changed(recorded) is True


def test_a_ledger_without_plugins_watches_nothing(tmp_path: Path) -> None:
    data = tmp_path / "data.json"
    data.write_text("{}")
    options = {"plugin": [], "filename": str(tmp_path / "main.bean"), "include": []}

    with _PLUGIN_READS.watching(options):
        data.read_text()

    assert _PLUGIN_READS.record(options) == []


def test_a_long_record_is_still_found(tmp_path: Path) -> None:
    """A plugin that read hundreds of files leaves a record past the first span read."""
    reads = [[str(tmp_path / f"receipt-{index:05}.pdf"), None] for index in range(2000)]
    record = {"names": [], "pythonpath": [], "modules": [], "helpers": [], "reads": reads, "date": "2026-12-04"}
    payload = json.dumps(record).encode("utf-8")
    assert len(payload) > 65536
    cache = tmp_path / "ledger.picklecache"
    cache.write_bytes(b"pickled load" * 50000 + _PLUGIN_RECORD + payload + _ENGINE_CACHE_MARK)

    assert _plugin_record(cache) == record
