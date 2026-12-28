"""An error a plugin returns without `source`, `message` or `entry` is reported and tolerated like any other (w1/715).

Beancount asks a plugin for errors with those three fields and checks none of
them. `bea check` handed such a ledger to stock bean-check, which ended in a
traceback that never said the message and hid every error after it, and each
write failed with `'RuleError' object has no attribute 'entry'`, with
`--allow-errors` too. The load now completes the error, so every reader gets
one with the three fields. An error with no line names the plugin at its line.
"""

from __future__ import annotations

import json
import pickle
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

from bea_engine import managed_load
from bea_engine.query import format_errors
from tests import test_encrypted_root_plugin_line as encrypted
from tests.report_helpers import bea, engine, run_env

#: Returns, for the `Cafe` transaction, each error its config names.
RULES = """\
from collections import namedtuple
from dataclasses import dataclass

from beancount.core import data

__plugins__ = ["rules"]
RuleError = namedtuple("RuleError", "source message entry")
NoEntry = namedtuple("NoEntry", "source message")
NoSource = namedtuple("NoSource", "message entry")
Misnamed = namedtuple("Misnamed", "source text entry")
SAID = "needs a receipt"


@dataclass
class OwnClass:
    source: object
    message: object
    entry: object


class Hostile:
    @property
    def source(self):
        raise RuntimeError("no")

    message = entry = source

    def __repr__(self):
        raise RuntimeError("no")


def shapes(e, options):
    file, budget = {"filename": options["filename"]}, data.new_metadata("<budget>", 0)
    return {
        "control": RuleError(e.meta, SAID, e),
        "control two lines": RuleError(e.meta, SAID + "\\nor a note", e),
        "control no line": RuleError(budget, SAID, None),
        "control own class": OwnClass(e.meta, SAID, e),
        "no entry": NoEntry(e.meta, SAID),
        "no entry or line": NoEntry(budget, SAID),
        "source None": RuleError(None, SAID, None),
        "source None, entry": RuleError(None, SAID, e),
        "source empty": RuleError({}, SAID, None),
        "source without line": RuleError(file, SAID, None),
        "source without file": RuleError({"lineno": 4}, SAID, None),
        "source line None": RuleError({**file, "lineno": None}, SAID, None),
        "source the entry": RuleError(e, SAID, e),
        "source a string": RuleError("main.bean", SAID, None),
        "no source": NoSource(SAID, None),
        "a string": SAID,
        "two lines": SAID + "\\nor a note",
        "an exception": ValueError(SAID),
        "a dict": {"source": e.meta, "message": SAID, "entry": e},
        "a tuple": (e.meta, SAID, e),
        "entry a string": RuleError(e.meta, SAID, "Cafe"),
        "entry a posting": RuleError(None, SAID, e.postings[1]),
        "entry a tuple": RuleError(e.meta, SAID, (e, e)),
        "entry broken": RuleError(e.meta, SAID, e._replace(postings=None)),
        "message a number": RuleError(e.meta, 5, e),
        "message an exception": RuleError(e.meta, ValueError(SAID), e),
        "no message": Misnamed(e.meta, SAID, e),
        "message None": RuleError(e.meta, None, e),
        "None": None,
        "an object": object(),
        "a directive": e,
        "hostile": Hostile(),
    }


def rules(entries, options, config=""):
    found = []
    for entry in entries:
        if getattr(entry, "payee", None) == "Cafe":
            made = shapes(entry, options)
            found += [made[name] for name in (config.split("|") if config else made)]
    return entries, found
"""
LEDGER = """\
option "insert_pythonpath" "TRUE"
option "operating_currency" "USD"
plugin "rules" "CONFIG"
2026-01-01 open Assets:Bank USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Uncategorized USD
2026-01-05 * "Cafe" "coffee"
  Expenses:Food  5.00 USD
  Assets:Bank
2026-01-06 * "Shop" "bread"
  import-id: "s1"
  Expenses:Uncategorized  3.00 USD
  Assets:Bank
"""
FAILING = "2026-01-08 balance Assets:Bank  100 USD\n"
AT_ENTRY = "main.bean:7: needs a receipt"
AT_PLUGIN = 'main.bean:3: Plugin "rules" reports: needs a receipt'
#: The two shapes of the report and a plain string, with the line each is reported at.
REPORTED = {"no entry": AT_ENTRY, "source None": AT_PLUGIN, "a string": AT_PLUGIN}


def _books(tmp_path: Path, config: str, extra: str = "") -> Path:
    (tmp_path / "rules.py").write_text(RULES)
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER.replace("CONFIG", config) + extra)
    return ledger


def _bea(tmp_path: Path, *args: str) -> tuple[int, str]:
    """The exit status and both streams, with the ledger named by its file name alone."""
    done = bea(["--no-input", "--offline", *args], tmp_path)
    text = (done.stdout + done.stderr).replace(f"{tmp_path.resolve()}/", "").replace(f"{tmp_path}/", "")
    assert "Traceback" not in text and ".bea-" not in text, text
    return done.returncode, text


@pytest.fixture
def _fresh_rules() -> Any:
    sys.modules.pop("rules", None)
    yield
    sys.modules.pop("rules", None)


@pytest.mark.usefixtures("_fresh_rules")
def test_every_error_is_worded_and_has_the_three_fields(tmp_path: Path) -> None:
    from beancount.core.data import Transaction
    from beancount.parser import printer

    ledger = _books(tmp_path, "", FAILING)

    _, errors, _ = managed_load.load_file(ledger)

    said = [line.replace(f"{ledger}", "main.bean") for line in format_errors(errors, ledger)]
    unsaid = "an error with no message: "
    named = 'Plugin "rules" reports: '
    assert said == [
        *[AT_ENTRY, f"{AT_ENTRY}\nor a note", "<budget>:0: needs a receipt", AT_ENTRY],
        *[AT_ENTRY, f"<budget>:0: {named}needs a receipt"],
        *[AT_PLUGIN, AT_ENTRY, AT_PLUGIN],
        *[f"main.bean:0: {named}needs a receipt", f"<ledger>:4: {named}needs a receipt"],
        *[f"main.bean:0: {named}needs a receipt", AT_ENTRY, AT_PLUGIN],
        *[AT_PLUGIN, AT_PLUGIN, f"{AT_PLUGIN}\nor a note", AT_PLUGIN, AT_ENTRY, AT_ENTRY],
        *[AT_ENTRY, "main.bean:9: needs a receipt", AT_ENTRY, AT_ENTRY],
        *["main.bean:7: 5", AT_ENTRY],
        *[f"main.bean:7: {unsaid}Misnamed(text='needs a receipt')", f"main.bean:7: {unsaid}RuleError(message=None)"],
        *[f"main.bean:3: {named}{unsaid}None", f"main.bean:3: {named}{unsaid}<object object>"],
        *[f"main.bean:7: {unsaid}Transaction", f"main.bean:3: {named}{unsaid}Hostile"],
        "main.bean:14: Balance failed for 'Assets:Bank': expected 100 USD != accumulated -8.00 USD (108.00 too little)",
    ]
    for error in errors:
        assert isinstance(error.source["filename"], str) and isinstance(error.source["lineno"], int)
        assert isinstance(error.message, str)
        printer.format_error(error)
    # The entry an error names is kept, and one with its three fields is the plugin's own.
    assert [type(error).__name__ for error in errors[:5]] == ["RuleError"] * 3 + ["OwnClass", "LoadError"]
    assert isinstance(errors[7].entry, Transaction) and errors[20].entry is None


@pytest.mark.parametrize("shape", REPORTED)
def test_check_and_reads_report_it_with_the_ledgers_other_errors(tmp_path: Path, shape: str) -> None:
    _books(tmp_path, shape, FAILING)
    failed = "main.bean:14: Balance failed for 'Assets:Bank': expected 100 USD != accumulated -8.00 USD"

    code, text = _bea(tmp_path, "--file", "main.bean", "check")
    lines = text.splitlines()
    assert (code, lines[:2], len(lines)) == (1, ["Error: main.bean: 2 error(s).", f"  {REPORTED[shape]}"], 3), text
    assert lines[2].startswith(f"  {failed}")

    code, text = _bea(tmp_path, "--json", "--file", "main.bean", "check")
    error = json.loads(text)["error"]
    assert (code, error["message"], error["details"][0]) == (1, "main.bean: 2 error(s).", REPORTED[shape])
    assert error["details"][1].startswith(failed)

    for command in (["list", "transaction"], ["query", "SELECT account"], ["balance"]):
        code, text = _bea(tmp_path, "--file", "main.bean", *command)
        assert code == 1 and f"  {REPORTED[shape]}\n  {failed}" in text, text
        code, text = _bea(tmp_path, "--file", "main.bean", *command, "--allow-errors")
        assert code == 0 and REPORTED[shape] in text, text


@pytest.mark.parametrize("options", [("-C",), ("-v",), ("--auto",), ("--json",)], ids=" ".join)
def test_bean_check_options_report_every_error(tmp_path: Path, options: tuple[str, ...]) -> None:
    _books(tmp_path, "no entry|a string", FAILING)

    code, text = _bea(tmp_path, "--file", "main.bean", "check", *options)

    assert code == 1, text
    if options == ("--json",):
        found = [(error["filename"], error["lineno"], error["message"][:15]) for error in json.loads(text)["errors"]]
        assert found == [
            ("main.bean", 7, "needs a receipt"),
            ("main.bean", 3, 'Plugin "rules" '),
            ("main.bean", 14, "Balance failed "),
        ]
        return
    assert f"{AT_ENTRY}\n" in text and f"{AT_PLUGIN}\n" in text
    assert "main.bean:14: Balance failed" in text
    assert ("beancount.loader (total)" in text) is (options == ("-v",))


def test_debug_and_doctor_roundtrip_print_it_as_bean_check_does(tmp_path: Path) -> None:
    _books(tmp_path, "no entry|a string", FAILING)

    for command in (["--debug", "--file", "main.bean", "check"], ["doctor", "roundtrip", "main.bean"]):
        _, text = _bea(tmp_path, *command)
        assert f"{AT_ENTRY}\n\n{AT_PLUGIN}\n\nmain.bean:14: Balance failed" in text, text


@pytest.mark.parametrize("shape", ["entry broken", "message an exception"])
def test_what_only_one_of_bean_checks_forms_prints_is_whole_in_both(tmp_path: Path, shape: str) -> None:
    """Its text ends in a traceback on the first, its JSON on the second."""
    _books(tmp_path, shape, FAILING)

    _, text = _bea(tmp_path, "--file", "main.bean", "check", "-C")
    _, listed = _bea(tmp_path, "--file", "main.bean", "check", "--json")
    _, shell = _bea(tmp_path, "--file", "main.bean", "query", ".errors", "--allow-errors")

    for printed in (text, shell):
        assert AT_ENTRY in printed and "main.bean:14: Balance failed" in printed
    assert [error["message"][:15] for error in json.loads(listed)["errors"]] == ["needs a receipt", "Balance failed "]


def test_a_plugins_output_keeps_its_stream_under_bean_checks_options_and_in_doctor(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A load of over a second, as on a busy machine, is cached, and the next command does not run the plugin.
    monkeypatch.setenv("BEANCOUNT_DISABLE_LOAD_CACHE", "1")
    ledger = _books(tmp_path, "a string")
    rules = tmp_path / "rules.py"
    rules.write_text(rules.read_text().replace("    found = []\n", "    print('WORKING')\n    found = []\n"))

    for command in (["--file", "main.bean", "check", "-v"], ["doctor", "print-options", "main.bean"]):
        done = bea(command, tmp_path)
        assert "WORKING\n" in done.stdout, done.stderr
        # Nor does the ledger's `print-options` list anything of bea's own.
        assert "bea_" not in done.stdout.replace(str(ledger.parent), "")


def test_a_ledger_a_plugin_loads_names_its_own_plugin(tmp_path: Path) -> None:
    _books(tmp_path, "a string")
    (tmp_path / "outer.py").write_text(
        "from beancount import loader\n"
        '__plugins__ = ["outer"]\n'
        "def outer(entries, options):\n"
        "    _, errors, _ = loader.load_file(__file__.replace('outer.py', 'main.bean'))\n"
        "    return entries, ['main.bean says: ' + error.message for error in errors]\n"
    )
    (tmp_path / "top.bean").write_text('option "insert_pythonpath" "TRUE"\nplugin "outer"\n')

    _, text = _bea(tmp_path, "--file", "top.bean", "check")

    assert text.splitlines()[1:] == [
        '  top.bean:2: Plugin "outer" reports: main.bean says: Plugin "rules" reports: needs a receipt'
    ]


@pytest.mark.parametrize("shape", ["control", "message a number", "source line None"])
def test_bean_check_still_reports_what_it_can_print(tmp_path: Path, shape: str) -> None:
    ledger = _books(tmp_path, shape, FAILING)
    native = shutil.which("bean-check", path=str(Path(sys.executable).parent))
    assert native is not None
    env = run_env(tmp_path)
    stock = subprocess.run([native, "--no-cache", str(ledger)], env=env, capture_output=True, text=True, timeout=120)

    done = bea(["--file", str(ledger), "check"], tmp_path)

    assert stock.returncode == 1 and "Balance failed" in stock.stderr
    assert (done.returncode, done.stdout, done.stderr) == (1, stock.stdout, stock.stderr)


ADD = ["add", "note", "--date", "2026-01-09", "-a", "Assets:Bank", "-m", "hi"]
UPDATE = ["update", "transaction", "--id", "s1", "--account", "Expenses:Food", "--apply"]
IMPORT = [
    *["import", "bank.csv", "--csv", "date=Date,amount=Amount,narration=Description"],
    *["--account", "Assets:Bank", "--default-account", "Expenses:Food", "--apply"],
]


@pytest.mark.parametrize("shape", ["control", *REPORTED])
@pytest.mark.parametrize("command", [ADD, UPDATE, IMPORT], ids=["add", "update", "import"])
def test_a_write_refuses_it_and_tolerates_it_when_told_to(tmp_path: Path, command: list[str], shape: str) -> None:
    ledger = _books(tmp_path, shape)
    (tmp_path / "bank.csv").write_text("Date,Description,Amount\n2026-01-08,Market,-7.00\n")
    before = ledger.read_text()
    said = REPORTED.get(shape, AT_ENTRY)

    code, text = _bea(tmp_path, "--file", "main.bean", *command)
    assert code == 1, text
    assert "The ledger already has 1 error(s); nothing was written. Pass --allow-errors" in text
    assert text.splitlines()[-1] == f"  {said}"
    assert ledger.read_text() == before

    code, text = _bea(tmp_path, "--file", "main.bean", *command, "--allow-errors")
    assert code == 0 and said in text, text
    assert ledger.read_text() != before


def test_asks_raw_text_write_treats_it_the_same(tmp_path: Path) -> None:
    ledger = _books(tmp_path, "no entry|None")
    argv = ["append", "--file", str(ledger), "--text", '2026-01-09 note Assets:Bank "hi"\n', "--dry-run"]
    said = [AT_ENTRY, 'main.bean:3: Plugin "rules" reports: an error with no message: None']

    refused = json.loads(engine(argv, tmp_path).stdout)["error"]
    allowed = json.loads(engine([*argv, "--allow-errors"], tmp_path).stdout)["data"]

    assert [line.replace(f"{ledger}", "main.bean") for line in refused["details"]] == said
    assert [line.replace(f"{ledger}", "main.bean") for line in allowed["warnings"]] == said


@pytest.mark.parametrize("allowed", [[], ["--allow-errors"]], ids=["strict", "allowed"])
@pytest.mark.parametrize(
    ("shape", "said"),
    [
        # The first names no plugin itself, so a line after it does (w1/716).
        (
            "no entry",
            ["Proposed append (not written): needs a receipt", "The ledger's plugin rules reports this error."],
        ),
        ("a string", [AT_PLUGIN]),
    ],
)
def test_one_the_write_adds_is_refused_either_way(
    tmp_path: Path, shape: str, said: list[str], allowed: list[str]
) -> None:
    ledger = _books(tmp_path, shape)
    ledger.write_text(ledger.read_text().replace('"Cafe"', '"Bistro"'))
    before = ledger.read_text()
    legs = ["-p", "Expenses:Food 9 USD", "-p", "Assets:Bank"]

    code, text = _bea(
        *(tmp_path, "--file", "main.bean", "add", "transaction", "lunch", "--payee", "Cafe"),
        *("--date", "2026-01-09", *legs, *allowed),
    )

    assert code == 1 and "nothing was written" in text.splitlines()[-len(said) - 1], text
    assert text.splitlines()[-len(said) :] == [f"  {line}" for line in said]
    assert ledger.read_text() == before


#: Says something else once the ledger holds a note, always against no line.
SWITCH = """\
from collections import namedtuple

from beancount.core import data

__plugins__ = ["rules"]
RuleError = namedtuple("RuleError", "source message entry")


def rules(entries, options, config):
    noted = any(isinstance(entry, data.Note) for entry in entries)
    said = "a note without a receipt" if noted and config != "same" else "the budget file is missing"
    return entries, [
        {
            "source None": RuleError(None, said, None),
            "source without line": RuleError({"filename": options["filename"]}, said, None),
            "a string": said,
            "same": said,
        }[config]
    ]
"""


@pytest.mark.parametrize("shape", ["source None", "source without line", "a string", "same"])
def test_an_old_error_with_no_line_excuses_only_itself(tmp_path: Path, shape: str) -> None:
    ledger = _books(tmp_path, shape)
    (tmp_path / "rules.py").write_text(SWITCH)
    before = ledger.read_text()

    code, text = _bea(tmp_path, "--file", "main.bean", *ADD, "--allow-errors")

    if shape == "same":
        assert code == 0 and 'Plugin "rules" reports: the budget file is missing' in text, text
        return
    assert code == 1 and "would introduce 1 new ledger error(s); nothing was written" in text, text
    assert 'Plugin "rules" reports: a note without a receipt' in text
    assert ledger.read_text() == before


def test_only_the_plugin_that_returned_it_is_named(tmp_path: Path) -> None:
    (tmp_path / "said.py").write_text(
        "import datetime\n"
        "from beancount.core import data\n"
        '__plugins__ = ["first", "second"]\n'
        "def first(entries, options, config):\n"
        "    return entries, []\n"
        "def second(entries, options, config):\n"
        "    made = data.Note({'lineno': 0}, datetime.date(2026, 1, 9), 'Assets:Nowhere', 'made', None, None)\n"
        "    return entries + [made] * (config == 'two'), [config]\n"
    )
    (tmp_path / "main.bean").write_text(
        'option "insert_pythonpath" "TRUE"\nplugin "said" "one"\nplugin "nosuch"\n'
        'plugin "beancount.plugins.leafonly"\nplugin "said" "two"\n2026-01-01 open Assets:Bank USD\n'
    )

    code, text = _bea(tmp_path, "--file", "main.bean", "check")

    assert code == 1
    assert [line.strip() for line in text.splitlines() if "nosuch" not in line] == [
        "Error: main.bean: 5 error(s).",
        'main.bean:2: Plugin "said" reports: one',
        'main.bean:5: Plugin "said" reports: two',
        # Beancount's own validation of a directive that names no file: no plugin returned these.
        "<ledger>:0: Invalid reference to unknown account 'Assets:Nowhere'",
        "<ledger>:0: Invalid data types: Missing filename in metadata",
    ]


def test_it_is_named_at_the_line_of_an_encrypted_roots_plugin(tmp_path: Path) -> None:
    _, root = encrypted._books(
        tmp_path, "says", '__plugins__ = ["says"]\ndef says(e, o):\n    return e, ["no budget"]\n'
    )
    said = f'{root}:8: Plugin "says" reports: no budget'

    listed = encrypted._bea(tmp_path, root, "check")
    native = encrypted._bea(tmp_path, root, "check", "-C")

    assert (listed.returncode, listed.stderr) == (1, f"Error: {root}: 1 error(s).\n  {said}\n")
    assert (native.returncode, native.stderr) == (1, f"{said}\n\n")


#: Loads a ledger three times with every load cached: afresh, from the cache,
#: and with the cache an older bea left, which held the error as the plugin made it.
CACHED = """\
import json, pickle, sys
from pathlib import Path

import beancount.loader as loader

loader.PICKLE_CACHE_THRESHOLD = 0.0
from bea_engine import managed_load
from bea_engine.ledger.write import pickle_cache_of

file = Path(sys.argv[1])
cache = pickle_cache_of(file)  # binds bea's resolver, and the threshold above
cache = managed_load._managed_cache_path(cache) if sys.argv[2] == "managed" else cache
parsed = []
original = loader._load
loader._load = lambda *args, **kwargs: parsed.append(1) or original(*args, **kwargs)


def load():
    parsed.clear()
    errors = managed_load.load_with_sources(file, offline=True).errors
    return [bool(parsed), [[error.source, error.message, error.entry is not None] for error in errors]]


loads = [load(), load()]
kept = cache.read_bytes()
if sys.argv[2] != "managed":
    end = kept.rindex(managed_load._PLUGIN_RECORD)
    entries, errors, options = pickle.loads(kept)
    older = pickle.dumps((entries, ["as the plugin made it"], options)) + kept[end:]
    cache.write_bytes(older.replace(managed_load._ENGINE_CACHE_MARK, b"\\nbea-engine-load 8\\n"))
    loads.append(load())
print(json.dumps(loads))
"""


@pytest.mark.parametrize("kind", ["plain", "managed"])
def test_a_cached_load_gives_the_same_errors(tmp_path: Path, kind: str) -> None:
    include = 'include "https://beancount.io/prices/BTC-USD"\n' if kind == "managed" else ""
    ledger = _books(tmp_path, "no entry|a string|None|an object|a dict", include)
    driver = tmp_path / "driver.py"
    driver.write_text(CACHED)
    env = {**run_env(tmp_path), "HOME": str(tmp_path)}
    env = {key: value for key, value in env.items() if not key.startswith("BEANCOUNT_")}

    done = subprocess.run(
        [sys.executable, str(driver), str(ledger), kind],
        env=env,
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=120,
    )

    assert done.returncode == 0, done.stderr
    (_, fresh), (reparsed, cached), *older = json.loads(done.stdout)
    assert not reparsed and cached == fresh
    assert older == ([] if kind == "managed" else [[True, fresh]])
    noted = [(source["filename"], source["lineno"], message) for source, message, _ in fresh[:3]]
    said = 'Plugin "rules" reports: '
    assert noted == [
        (str(ledger), 7, "needs a receipt"),
        (str(ledger), 3, f"{said}needs a receipt"),
        (str(ledger), 3, f"{said}an error with no message: None"),
    ]


def test_a_completed_error_pickles_as_beancounts_own() -> None:
    [error] = [managed_load._completed("no budget", ("rules", None), lambda *run: None)]

    assert b"bea_engine" not in pickle.dumps(error)
    assert (type(error).__module__, error.source["filename"], error.source["lineno"]) == (
        "beancount.loader",
        "<ledger>",
        0,
    )


def test_a_plugins_own_class_names_no_staged_copy_in_a_managed_ledger(tmp_path: Path) -> None:
    _books(tmp_path, "control own class|no entry", 'include "https://beancount.io/prices/BTC-USD"\n')

    code, text = _bea(tmp_path, "--file", "main.bean", "check")

    assert code == 1
    assert [line for line in text.splitlines() if "receipt" in line] == [f"  {AT_ENTRY}"] * 2
