"""`list --on-disk` answers each row as its lines write it, whatever a plugin made of it (w1/509).

`--on-disk` picked the written rows but answered each with the loaded entry,
after every plugin had run. A row the plugins dropped (w1/479) was answered as
written, so two identically written `amortize_months` entries listed two
ways, and the filters matched names no file line holds: a categorizer's
account, a payee rewrite, an `open` rename, a `link_documents` link. Each
written row a plugin replaced in place now reads as booking handed it to the
plugins. The repro tests drive the real `bea` command; the load record is
checked in-process.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

from bea_engine import managed_load
from tests.report_helpers import bea

AMORTIZED = """\
option "operating_currency" "USD"
plugin "fava.plugins.amortize_over"

2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Insurance USD
2026-01-01 open Assets:Prepaid USD

2026-01-10 * "Insurer" "Annual policy"
  amortize_months: 3
  Expenses:Insurance  300.00 USD
  Assets:Prepaid

2099-06-10 * "Insurer" "Annual policy"
  amortize_months: 3
  Expenses:Insurance  300.00 USD
  Assets:Prepaid
"""

#: Rewrites the `Cafe` entry's review leg into a category, and drops `Later`.
CATEGORIZER = """\
from beancount.core import data

__plugins__ = ["cat_rules"]


def cat_rules(entries, options_map, config=None):
    out = []
    for e in entries:
        if isinstance(e, data.Transaction) and e.payee == "Later":
            continue
        if isinstance(e, data.Transaction) and e.payee == "Cafe":
            e = e._replace(
                postings=[
                    p._replace(account="Expenses:Food") if p.account == "Expenses:Uncategorized" else p
                    for p in e.postings
                ]
            )
        out.append(e)
    return out, []
"""
CATEGORIZED = """\
option "operating_currency" "USD"
option "insert_pythonpath" "TRUE"
plugin "cat_rules"

2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Uncategorized USD

2026-01-05 * "Cafe" "Team lunch"
  import-id: "c1"
  Expenses:Uncategorized  12.00 USD
  Assets:Checking

2026-01-06 * "Later" "Something"
  Expenses:Uncategorized  5.00 USD
  Assets:Checking
"""

#: Renames an account in its `open` and its postings, and normalizes a payee with a tag.
RENAMER = """\
from beancount.core import data

__plugins__ = ["rename"]


def rename(entries, options_map, config=None):
    out = []
    for e in entries:
        if isinstance(e, data.Open) and e.account == "Expenses:Uncategorized":
            e = e._replace(account="Expenses:Inbox")
        elif isinstance(e, data.Transaction):
            e = e._replace(
                postings=[
                    p._replace(account="Expenses:Inbox") if p.account == "Expenses:Uncategorized" else p
                    for p in e.postings
                ]
            )
            if e.payee == "AMZN MKTP US*2K4":
                e = e._replace(payee="Amazon", tags=frozenset({*e.tags, "shopping"}))
        out.append(e)
    return out, []
"""
RENAMED = """\
option "operating_currency" "USD"
option "insert_pythonpath" "TRUE"
plugin "rename"

2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Uncategorized USD

2026-01-05 * "AMZN MKTP US*2K4" "Order"
  Expenses:Uncategorized  12.00 USD
  Assets:Checking
"""

LINKED = """\
option "operating_currency" "USD"
option "documents" "docs"
plugin "fava.plugins.link_documents"

2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Shopping USD

2026-01-05 * "Store" "Order"
  document: "2026-01-05.receipt.pdf"
  Expenses:Shopping  20.00 USD
  Assets:Checking
"""


def _bea(tmp_path: Path, *args: str, as_json: bool = True) -> Any:
    argv = [*(["--json"] if as_json else []), "--no-input", "--offline", "--file", "main.bean", *args]
    done = bea(argv, tmp_path)
    assert done.returncode == 0, done.stderr
    # An empty answer's sentence is on stderr.
    return json.loads(done.stdout)["data"] if as_json else done.stdout + done.stderr


def _ledger(tmp_path: Path, text: str, **plugins: str) -> Path:
    for name, code in plugins.items():
        (tmp_path / f"{name}.py").write_text(code)
    file = tmp_path / "main.bean"
    file.write_text(text)
    return file


def _legs(row: dict[str, Any], key: str = "postings") -> list[tuple[str, str]]:
    return [(posting["account"], posting["units"]["number"]) for posting in row[key]]


def test_an_amortized_line_lists_as_written_like_its_held_back_twin(tmp_path: Path) -> None:
    file = _ledger(tmp_path, AMORTIZED)

    rows = _bea(tmp_path, "list", "transaction", "--on-disk", "--sort", "oldest")

    written = [("Expenses:Insurance", "300.00"), ("Assets:Prepaid", "-300.00")]
    assert [(row["date"], row["narration"], _legs(row), row.get("held_back_by")) for row in rows] == [
        ("2026-01-10", "Annual policy", written, None),
        ("2099-06-10", "Annual policy", written, "fava.plugins.amortize_over"),
    ]
    assert rows[0]["source"] == {"filename": str(file.resolve()), "lineno": 8}
    assert "generated" not in rows[0]

    text = _bea(tmp_path, "list", "transaction", "--on-disk", "--details", "--sort", "oldest", as_json=False)
    assert (
        f"; {file.resolve()}:8\n"
        '2026-01-10 * "Insurer" "Annual policy"\n'
        "  amortize_months: 3\n"
        "  Expenses:Insurance   300.00 USD\n"
        "  Assets:Prepaid      -300.00 USD\n"
    ) in text
    assert "(1/3)" not in text


def test_on_disk_search_does_not_find_the_plugins_narration(tmp_path: Path) -> None:
    _ledger(tmp_path, AMORTIZED)

    assert _bea(tmp_path, "list", "transaction", "--on-disk", "--search", "(1/3)") == []
    text = _bea(tmp_path, "list", "transaction", "--on-disk", "--search", "(1/3)", as_json=False)
    assert "No transactions found." in text
    # Plain `list` keeps the loaded answer.
    [row] = _bea(tmp_path, "list", "transaction", "--search", "(1/3)")
    assert (row["narration"], _legs(row)) == (
        "Annual policy (1/3)",
        [("Expenses:Insurance", "100.00"), ("Assets:Prepaid", "-100.00")],
    )


def test_a_categorized_leg_lists_and_filters_by_the_account_its_line_writes(tmp_path: Path) -> None:
    _ledger(tmp_path, CATEGORIZED, cat_rules=CATEGORIZER)

    rows = _bea(tmp_path, "list", "transaction", "--on-disk", "-a", "uncategorized", "--sort", "oldest")

    assert [(row["payee"], row.get("held_back_by")) for row in rows] == [("Cafe", None), ("Later", "cat_rules")]
    assert [_legs(row, "matching_postings") for row in rows] == [
        [("Expenses:Uncategorized", "12.00")],
        [("Expenses:Uncategorized", "5.00")],
    ]
    text = _bea(tmp_path, "list", "transaction", "--on-disk", "-a", "uncategorized", as_json=False)
    assert "Cafe" in text and "Expenses:Uncategorized: 12.00 USD" in text

    assert _bea(tmp_path, "list", "transaction", "--on-disk", "-a", "food") == []
    assert "No transactions found." in _bea(tmp_path, "list", "transaction", "--on-disk", "-a", "food", as_json=False)
    details = _bea(tmp_path, "list", "transaction", "--on-disk", "--details", as_json=False)
    assert "Expenses:Food" not in details
    # Plain `list` keeps the plugin's category.
    assert [row["payee"] for row in _bea(tmp_path, "list", "transaction", "-a", "food")] == ["Cafe"]


def test_a_renamed_open_payee_and_tag_list_as_written(tmp_path: Path) -> None:
    _ledger(tmp_path, RENAMED, rename=RENAMER)

    opens = _bea(tmp_path, "list", "open", "--on-disk")
    assert [row["account"] for row in opens] == ["Assets:Checking", "Expenses:Uncategorized"]
    [row] = _bea(tmp_path, "list", "open", "--on-disk", "-a", "uncategorized")
    assert row["account"] == "Expenses:Uncategorized"
    assert "Expenses:Inbox" not in _bea(tmp_path, "list", "open", "--on-disk", as_json=False)

    [row] = _bea(tmp_path, "list", "transaction", "--on-disk", "--search", "amzn")
    assert (row["payee"], row["tags"], _legs(row)[0]) == ("AMZN MKTP US*2K4", [], ("Expenses:Uncategorized", "12.00"))
    assert _bea(tmp_path, "list", "transaction", "--on-disk", "--tag", "shopping") == []

    # Plain `list` keeps what the plugin made of them.
    assert "Expenses:Inbox" in [row["account"] for row in _bea(tmp_path, "list", "open")]
    [row] = _bea(tmp_path, "list", "transaction", "--tag", "shopping")
    assert row["payee"] == "Amazon"


def test_a_linked_document_lists_without_the_plugins_link(tmp_path: Path) -> None:
    file = _ledger(tmp_path, LINKED)
    folder = tmp_path / "docs" / "Expenses" / "Shopping"
    folder.mkdir(parents=True)
    (folder / "2026-01-05.receipt.pdf").write_bytes(b"%PDF-1.4\n")

    assert _bea(tmp_path, "list", "transaction", "--on-disk", "--link", "dok-2026-01-05") == []
    details = _bea(tmp_path, "list", "transaction", "--on-disk", "--details", as_json=False)
    assert f'; {file.resolve()}:8\n2026-01-05 * "Store" "Order"\n' in details
    assert "dok-" not in details

    [row] = _bea(tmp_path, "list", "transaction", "--link", "dok-2026-01-05")
    assert row["links"] == ["dok-2026-01-05"]


#: Stamps every transaction with metadata no line writes.
STAMPER = """\
from beancount.core import data

__plugins__ = ["stamp"]


def stamp(entries, options_map, config=None):
    return [e._replace(meta={**e.meta, "seen": True}) if isinstance(e, data.Transaction) else e for e in entries], []
"""


def test_a_stamped_row_keeps_its_written_metadata_and_open_lot_date(tmp_path: Path) -> None:
    # Whether booking dated a lot is decided in ledger order, so the written
    # row stands in the ledger walk too, or the purchase's date reads as written (w1/406).
    _ledger(
        tmp_path,
        'option "insert_pythonpath" "TRUE"\nplugin "stamp"\n\n'
        "2026-01-01 open Assets:Broker\n2026-01-01 open Assets:Cash USD\n\n"
        '2026-01-05 * "Buy"\n  Assets:Broker  2 HOOL {10.00 USD}\n  Assets:Cash\n',
        stamp=STAMPER,
    )

    [row] = _bea(tmp_path, "list", "transaction", "--on-disk")

    assert row["meta"] == {}
    assert row["postings"][0]["cost"]["date"] is None
    [row] = _bea(tmp_path, "list", "transaction")
    assert row["meta"] == {"seen": True}
    assert row["postings"][0]["cost"]["date"] is None


def test_metadata_a_plugin_sets_that_cannot_be_compared_is_an_edit_not_a_failed_load(tmp_path: Path) -> None:
    odd = (
        STAMPER.replace('"seen": True', '"seen": Odd()')
        + "\n\nclass Odd:\n    def __eq__(self, other):\n        raise TypeError('no')\n\n    __hash__ = None\n"
    )
    _ledger(
        tmp_path,
        'option "insert_pythonpath" "TRUE"\nplugin "stamp"\n\n2026-01-01 open Assets:Cash USD\n'
        "2026-01-01 open Expenses:Food USD\n\n"
        '2026-01-05 * "Lunch"\n  seen: "no"\n  Expenses:Food  5.00 USD\n  Assets:Cash\n',
        stamp=odd,
    )

    [row] = _bea(tmp_path, "list", "transaction", "--on-disk")

    assert (row["narration"], row["meta"]) == ("Lunch", {"seen": "no"})


def test_plugins_that_edit_no_written_line_record_nothing(tmp_path: Path) -> None:
    # Adding directives is no edit, and neither is the difference Beancount's
    # balance check records on a failing assertion.
    file = _ledger(
        tmp_path,
        'plugin "beancount.plugins.auto_accounts"\nplugin "beancount.plugins.implicit_prices"\n\n'
        '2026-01-05 * "Buy"\n  Assets:Broker  2 HOOL @ 10.00 USD\n  Assets:Cash\n\n'
        "2026-01-06 balance Assets:Cash  5.00 USD\n",
    )

    _, errors, options = managed_load.load_file(file)

    assert len(errors) == 1 and "Balance failed" in errors[0].message
    assert managed_load.REWRITTEN_KEY not in options
    [row] = _bea(tmp_path, "list", "balance", "--on-disk", "--allow-errors")
    assert (row["account"], row["amount"]["number"]) == ("Assets:Cash", "5.00")


def test_a_plugin_free_ledger_records_nothing(tmp_path: Path) -> None:
    file = _ledger(tmp_path, AMORTIZED.replace('plugin "fava.plugins.amortize_over"\n', ""))

    _, _, options = managed_load.load_file(file)

    assert managed_load.REWRITTEN_KEY not in options
    rows = _bea(tmp_path, "list", "transaction", "--on-disk")
    assert [row["narration"] for row in rows] == ["Annual policy", "Annual policy"]


#: Loads one ledger twice with every load cached, the second from the cache, and
#: prints the written narrations each load recorded. A subprocess:
#: `loader.initialize` binds the cache threshold, so patching it here would leak.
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
first = reader.rewritten(managed_load.load_file(file)[2])
stored = cache.exists()
parsed = []
original = loader._load
loader._load = lambda *args, **kwargs: parsed.append(1) or original(*args, **kwargs)
second = reader.rewritten(managed_load.load_file(file)[2])
rows = [[[key[1], entry.narration] for key, entry in written.items()] for written in (first, second)]
print(json.dumps({"stored": stored, "reparsed": bool(parsed), "written": rows}))
"""


def test_the_written_form_survives_the_load_cache(tmp_path: Path) -> None:
    file = _ledger(tmp_path, AMORTIZED)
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
    assert result["written"] == [[[8, "Annual policy"]]] * 2
