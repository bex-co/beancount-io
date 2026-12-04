"""A written line a plugin consumes is named, not lost (w1/479).

`fava.plugins.amortize_over` keeps no part of a transaction dated after
today, and `beancount.plugins.close_tree` drops the close of a parent that was
never opened. Every read of the loaded ledger missed those lines: `list
--on-disk` disagreed with grep, `update --id` said the entry was not in the
ledger, and the `add` that wrote one exited 0 without a word, so an agent
checking its write found nothing and added it again.

The repro tests drive the real `bea` command; the load record is checked
in-process.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

from bea_engine import managed_load
from tests.report_helpers import bea

AMORTIZED = """\
option "operating_currency" "USD"
plugin "fava.plugins.amortize_over"

2026-01-01 open Assets:Bank USD
2026-01-01 open Assets:Prepaid USD
2026-01-01 open Expenses:Insurance USD
2026-01-01 open Expenses:Uncategorized USD
2026-01-01 open Equity:Opening USD

2026-01-02 * "Opening"
  Assets:Bank      10000.00 USD
  Equity:Opening

2026-01-20 * "Pay 2099 insurance"
  Assets:Bank     -1200.00 USD
  Assets:Prepaid
"""
#: The line `add` writes the amortized transaction at, and its first posting's line.
HEADER, POSTING = 18, 21

CLOSE_TREE = """\
option "operating_currency" "USD"
plugin "beancount.plugins.close_tree"

2024-01-01 open Assets:Broker:Cash USD
2024-01-01 open Assets:Broker:HOOL HOOL
"""
PARENT_CLOSE = "\n2024-03-02 close Assets:Broker\n"
PLAIN = AMORTIZED.replace('plugin "fava.plugins.amortize_over"\n', "")
HELD = "held back: fava.plugins.amortize_over keeps no copy of it in the loaded ledger"


def _bea(tmp_path: Path, *args: str, as_json: bool = True) -> tuple[int, Any, str]:
    argv = [*(["--json"] if as_json else []), "--no-input", "--offline", "--file", "main.bean", *args]
    done = bea(argv, tmp_path)
    if not as_json:
        return done.returncode, done.stdout, done.stderr
    # A refusal's envelope is on stderr.
    return done.returncode, json.loads(done.stdout or done.stderr or "{}"), done.stderr


def _add_amortized(tmp_path: Path, date: str = "2099-01-01", *, as_json: bool = True) -> tuple[int, Any, str]:
    return _bea(
        tmp_path,
        "add",
        "transaction",
        "Amortize insurance",
        "--date",
        date,
        "--flag",
        "!",
        "--meta",
        "import-id:amort-1",
        "--meta",
        "amortize_months:12",
        "-p",
        "Assets:Prepaid -1200.00 USD",
        "-p",
        "Expenses:Uncategorized",
        as_json=as_json,
    )


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    file = tmp_path / "main.bean"
    file.write_text(AMORTIZED)
    return file


def test_adding_an_entry_a_plugin_holds_back_warns(tmp_path: Path, ledger: Path) -> None:
    code, out, err = _add_amortized(tmp_path)

    assert code == 0, err
    assert out["data"]["written"] == 1
    [warning] = out["data"]["warnings"]
    assert f"The transaction written at {ledger.resolve()}:{HEADER} is {HELD}" in warning
    assert "(it is dated 2099-01-01, after today)" in warning
    assert "`bea list transaction --on-disk` does" in warning
    assert "do not add it again" in warning
    assert ledger.read_text().splitlines()[HEADER - 1] == '2099-01-01 ! "Amortize insurance"'


def test_the_warning_prints_in_text_mode(tmp_path: Path, ledger: Path) -> None:
    code, out, err = _add_amortized(tmp_path, as_json=False)

    assert code == 0, err
    assert HELD in err
    assert "Added 1 transaction" in out


def test_on_disk_lists_the_held_back_line_and_names_the_plugin(tmp_path: Path, ledger: Path) -> None:
    assert _add_amortized(tmp_path)[0] == 0

    code, out, err = _bea(tmp_path, "list", "transaction", "--on-disk", "--flag", "!")
    assert code == 0, err
    [row] = out["data"]
    assert row["narration"] == "Amortize insurance"
    assert row["source"] == {"filename": str(ledger.resolve()), "lineno": HEADER}
    assert row["held_back_by"] == "fava.plugins.amortize_over"
    assert "generated" not in row
    assert [(p["account"], p["units"]["number"]) for p in row["postings"]] == [
        ("Assets:Prepaid", "-1200.00"),
        ("Expenses:Uncategorized", "1200.00"),
    ]

    code, text, err = _bea(tmp_path, "list", "transaction", "--on-disk", "--sort", "oldest", as_json=False)
    assert code == 0, err
    lines = text.splitlines()
    assert "SOURCE" in lines[0]
    assert "held back by fava.plugins.amortize_over" in lines[-1]
    assert "Amortize insurance" in lines[-1]

    code, text, err = _bea(tmp_path, "list", "transaction", "--on-disk", "--flag", "!", "--details", as_json=False)
    assert code == 0, err
    assert f"; {ledger.resolve()}:{HEADER} (held back by fava.plugins.amortize_over)" in text


def test_plain_list_keeps_the_loaded_answer(tmp_path: Path, ledger: Path) -> None:
    assert _add_amortized(tmp_path)[0] == 0

    code, out, err = _bea(tmp_path, "list", "transaction")
    assert code == 0, err
    assert [row["narration"] for row in out["data"]] == ["Pay 2099 insurance", "Opening"]
    assert all("held_back_by" not in row for row in out["data"])


def test_an_on_disk_row_feeds_back_into_bulk_add(tmp_path: Path, ledger: Path) -> None:
    assert _add_amortized(tmp_path)[0] == 0
    [row] = _bea(tmp_path, "list", "transaction", "--on-disk", "--flag", "!")[1]["data"]
    row["date"], row["meta"]["import-id"] = "2099-02-01", "amort-2"
    (tmp_path / "rows.json").write_text(json.dumps([row]))

    code, out, err = _bea(tmp_path, "add", "transactions", "--from", "rows.json")

    assert code == 0, err
    assert any("2099-02-01, after today" in warning for warning in out["data"]["warnings"])


@pytest.mark.parametrize("named", ["amort-1", f"main.bean:{HEADER}", f"main.bean:{POSTING}"])
def test_update_names_the_held_back_entry_instead_of_denying_it(tmp_path: Path, ledger: Path, named: str) -> None:
    assert _add_amortized(tmp_path)[0] == 0
    before = ledger.read_text()

    code, out, _ = _bea(tmp_path, "update", "transaction", "--id", named, "--account", "Expenses:Insurance")

    assert code == 2
    message = out["error"]["message"]
    assert "No transaction" not in message
    assert f"written at {ledger.resolve()}:{HEADER}" in message or f"at {ledger.resolve()}:{HEADER} is" in message
    assert HELD in message
    assert "Edit the entry in the file instead. Nothing was written." in message
    assert ledger.read_text() == before


def test_batch_update_rejects_only_the_held_back_row(tmp_path: Path, ledger: Path) -> None:
    assert _add_amortized(tmp_path)[0] == 0
    rows = [{"id": "amort-1", "account": "Expenses:Insurance"}, {"id": "main.bean:14", "narration": "Paid"}]
    (tmp_path / "rows.json").write_text(json.dumps(rows))

    code, out, err = _bea(tmp_path, "update", "transactions", "--from", "rows.json")

    assert code == 0, err
    first, second = out["data"]["rows"]
    assert first["status"] == "rejected"
    assert "import-id 'amort-1', written at" in first["reason"]
    assert HELD in first["reason"]
    assert second["status"] == "ok"


def test_a_line_the_plugin_keeps_reads_as_before(tmp_path: Path, ledger: Path) -> None:
    # Control: dated in the past, the plugin's first part keeps the line.
    code, out, err = _add_amortized(tmp_path, "2026-01-01")
    assert code == 0, err
    assert out["data"]["warnings"] == []

    [row] = _bea(tmp_path, "list", "transaction", "--on-disk", "--flag", "!")[1]["data"]
    # As its line writes it, not as the plugin's first part reads (w1/509).
    assert row["narration"] == "Amortize insurance"
    assert "held_back_by" not in row

    code, out, err = _bea(tmp_path, "update", "transaction", "--id", "amort-1", "--account", "Expenses:Insurance")
    assert code == 0, err
    assert out["data"]["written"] == 0


def test_close_tree_drops_an_unopened_parents_close(tmp_path: Path) -> None:
    (tmp_path / "main.bean").write_text(CLOSE_TREE)

    code, out, err = _bea(tmp_path, "add", "close", "--date", "2024-03-02", "-a", "Assets:Broker")
    assert code == 0, err
    [warning] = out["data"]["warnings"]
    assert "The close written at" in warning
    assert "held back: beancount.plugins.close_tree keeps no copy of it in the loaded ledger," in warning
    assert "after today" not in warning
    assert "`bea list close --on-disk` does" in warning

    code, out, err = _bea(tmp_path, "list", "close", "--on-disk")
    assert code == 0, err
    assert [(row["account"], row.get("held_back_by")) for row in out["data"]] == [
        ("Assets:Broker", "beancount.plugins.close_tree")
    ]

    code, text, err = _bea(tmp_path, "list", "close", "--on-disk", as_json=False)
    assert code == 0, err
    assert "held back by beancount.plugins.close_tree" in text

    # The loaded ledger still holds only the plugin's child closes.
    code, out, err = _bea(tmp_path, "list", "close")
    assert code == 0, err
    assert sorted((row["account"], row.get("generated")) for row in out["data"]) == [
        ("Assets:Broker:Cash", True),
        ("Assets:Broker:HOOL", True),
    ]


def test_each_line_names_the_plugin_that_dropped_it(tmp_path: Path) -> None:
    plugins = (
        'plugin "beancount.plugins.implicit_prices"\nplugin "beancount.plugins.close_tree"\n'
        'plugin "fava.plugins.amortize_over"\n'
    )
    text = CLOSE_TREE.replace('plugin "beancount.plugins.close_tree"\n', plugins)
    (tmp_path / "main.bean").write_text(
        text
        + PARENT_CLOSE
        + '\n2099-01-01 * "Later"\n  amortize_months: 2\n  Assets:Broker:Cash  -10.00 USD\n  Assets:Broker:Cash\n'
    )

    [close] = _bea(tmp_path, "list", "close", "--on-disk")[1]["data"]
    [later] = _bea(tmp_path, "list", "transaction", "--on-disk")[1]["data"]

    assert close["held_back_by"] == "beancount.plugins.close_tree"
    assert later["held_back_by"] == "fava.plugins.amortize_over"


def test_a_plugin_free_ledger_answers_as_before(tmp_path: Path) -> None:
    file = tmp_path / "main.bean"
    file.write_text(PLAIN)

    code, out, err = _add_amortized(tmp_path)
    assert code == 0, err
    assert out["data"]["warnings"] == []
    rows = _bea(tmp_path, "list", "transaction", "--on-disk")[1]["data"]
    assert all("held_back_by" not in row for row in rows)
    assert "Amortize insurance" in [row["narration"] for row in rows]
    _, _, options = managed_load.load_file(file)
    assert managed_load.HELD_BACK_KEY not in options


#: Loads one ledger twice with every load cached, the second from the cache, and
#: prints what each load held back. A subprocess: `loader.initialize` binds the
#: cache threshold, so patching it here would leak into every later test.
CACHED_TWICE = """\
import json, sys
from pathlib import Path

import beancount.loader as loader

loader.PICKLE_CACHE_THRESHOLD = 0.0
from bea_engine import managed_load
from bea_engine.ledger import reader
from bea_engine.ledger.write import pickle_cache_of

file = Path(sys.argv[1])
cache = pickle_cache_of(file)  # binds bea's resolver, and the threshold above
first = reader.held_back(managed_load.load_file(file)[2])
stored = cache.exists()
parsed = []
original = loader._load
loader._load = lambda *args, **kwargs: parsed.append(1) or original(*args, **kwargs)
second = reader.held_back(managed_load.load_file(file)[2])
rows = [[[plugin, entry.account, entry.meta["lineno"]] for plugin, entry in held] for held in (first, second)]
print(json.dumps({"stored": stored, "reparsed": bool(parsed), "held": rows}))
"""


def test_the_record_survives_the_load_cache(tmp_path: Path) -> None:
    file = tmp_path / "main.bean"
    file.write_text(CLOSE_TREE + PARENT_CLOSE)
    driver = tmp_path / "driver.py"
    driver.write_text(CACHED_TWICE)
    env = {key: value for key, value in os.environ.items() if not key.startswith("BEA_")}
    env["PYTHONPATH"] = str(Path(__file__).resolve().parents[1] / "src")

    done = subprocess.run(
        [sys.executable, str(driver), str(file)], env=env, cwd=tmp_path, capture_output=True, text=True, timeout=120
    )

    assert done.returncode == 0, done.stderr
    result = json.loads(done.stdout)
    assert (result["stored"], result["reparsed"]) == (True, False)
    assert result["held"] == [[["beancount.plugins.close_tree", "Assets:Broker", 7]]] * 2
