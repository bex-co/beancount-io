"""`list --on-disk` answers each row as its lines write it, whatever a plugin made of it (w1/509, w1/714, w1/721).

`--on-disk` picked the written rows but answered each with the loaded entry,
after every plugin had run. A row the plugins dropped (w1/479) was answered as
written, so two identically written `amortize_months` entries listed two
ways, and the filters matched names no file line holds: a categorizer's
account, a payee rewrite, an `open` rename, a `link_documents` link. Each
written row a plugin replaced in place now reads as booking handed it to the
plugins. A plugin that edited the entry it was handed, instead of returning a
new one, still had its edits listed (w1/714): both now list alike. An entry a
plugin edited and also copied to the same line and date was in neither listing
as the file's own (w1/721): one row now stands for each line, whatever a plugin
left there. The repro tests drive the real `bea` command; the load record is
checked in-process.
"""

from __future__ import annotations

import json
import os
import pickle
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


def test_a_directive_a_plugin_rebuilds_alike_is_no_edit(tmp_path: Path) -> None:
    # A plugin that returns new objects for every entry would otherwise double the load cache.
    (tmp_path / "more.bean").write_text(EDITS_INCLUDED)
    entries, _, _ = managed_load.load_file(_ledger(tmp_path, EDITS.replace("plugin ", "; plugin ", 1)))

    assert len(entries) > 20
    assert all(managed_load._unchanged(pickle.loads(pickle.dumps(entry)), entry) for entry in entries)


def test_a_plugin_free_ledger_records_nothing(tmp_path: Path) -> None:
    file = _ledger(tmp_path, AMORTIZED.replace('plugin "fava.plugins.amortize_over"\n', ""))

    _, _, options = managed_load.load_file(file)

    assert managed_load.REWRITTEN_KEY not in options
    rows = _bea(tmp_path, "list", "transaction", "--on-disk")
    assert [row["narration"] for row in rows] == ["Annual policy", "Annual policy"]


#: Moves the `Cafe` entry's review leg into a category inside the entry it was handed.
IN_PLACE = """\
from beancount.core.data import Transaction

__plugins__ = ["cats"]


def cats(entries, options_map):
    for entry in entries:
        if isinstance(entry, Transaction) and entry.payee == "Cafe":
            for i, posting in enumerate(entry.postings):
                if posting.account == "Expenses:Uncategorized":
                    entry.postings[i] = posting._replace(account="Expenses:Food")
    return entries, []
"""
EDITED_IN_PLACE = """\
option "insert_pythonpath" "TRUE"
plugin "cats"
plugin "beancount.plugins.currency_accounts" "Equity:Conv"

2026-01-01 open Assets:Bank
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Uncategorized USD

2026-01-05 * "Cafe" "coffee"
  Expenses:Uncategorized  5.00 USD
  Assets:Bank            -5.00 USD

2026-01-06 * "Exchange"
  Assets:Bank   100.00 EUR @ 1.10 USD
  Assets:Bank  -110.00 USD
"""


def test_an_entry_a_plugin_edits_in_place_lists_as_its_lines_write_it(tmp_path: Path) -> None:
    file = _ledger(tmp_path, EDITED_IN_PLACE, cats=IN_PLACE)

    details = _bea(tmp_path, "list", "transaction", "--on-disk", "--details", "--sort", "oldest", as_json=False)
    assert (
        f"; {file.resolve()}:9\n"
        '2026-01-05 * "Cafe" "coffee"\n'
        "  Expenses:Uncategorized   5.00 USD\n"
        "  Assets:Bank             -5.00 USD\n"
        f"\n; {file.resolve()}:13\n"
        '2026-01-06 * "Exchange"\n'
        "  Assets:Bank   100.00 EUR @ 1.10 USD\n"
        "  Assets:Bank  -110.00 USD\n"
    ) in details

    [row] = _bea(tmp_path, "list", "transaction", "--on-disk", "--account", "Uncategorized")
    assert _legs(row, "matching_postings") == [("Expenses:Uncategorized", "5.00")]
    assert _bea(tmp_path, "list", "transaction", "--on-disk", "--account", "Food") == []

    # Plain `list` keeps the plugins' answer.
    cafe, exchange = _bea(tmp_path, "list", "transaction", "--sort", "oldest")
    assert _legs(cafe)[0] == ("Expenses:Food", "5.00")
    assert exchange["meta"] == {"currency_accounts_processed": True}


def test_on_disk_rows_added_to_another_ledger_carry_no_plugin_metadata(tmp_path: Path) -> None:
    _ledger(tmp_path, EDITED_IN_PLACE, cats=IN_PLACE)
    listed = bea(["--json", "--offline", "--file", "main.bean", "list", "transaction", "--on-disk"], tmp_path)
    assert listed.returncode == 0, listed.stderr
    (tmp_path / "rows.json").write_text(json.dumps(json.loads(listed.stdout)["data"]))
    copy = tmp_path / "copy.bean"
    copy.write_text("".join(line + "\n" for line in EDITED_IN_PLACE.splitlines() if " open " in line))

    added = bea(
        ["--no-input", "--offline", "--file", "copy.bean", "add", "transactions", "--from", "rows.json"], tmp_path
    )

    assert added.returncode == 0, added.stderr
    text = copy.read_text()
    assert "currency_accounts_processed" not in text
    assert "Expenses:Uncategorized" in text.split('"Cafe"')[1] and "100.00 EUR @ 1.10 USD" in text


#: Edits each transaction the way its narration names, plus an `open` and a
#: `custom`. Configured `copies` it edits copies and returns those; `raises`
#: fails once it is done.
EDITOR = """\
import copy

from beancount.core.amount import Amount
from beancount.core.data import Custom, Open, Posting, Transaction
from beancount.core.number import D

__plugins__ = ["edit"]


def edit(entries, options_map, how):
    if how == "copies":
        entries = copy.deepcopy(entries)
    out = []
    for e in entries:
        did = e.narration if isinstance(e, Transaction) else None
        if isinstance(e, Open) and e.account == "Expenses:Food":
            e.currencies.append("EUR")
        elif isinstance(e, Custom):
            e.values.append(e.values[0])
            e.meta["memo"] = "changed"
        elif did == "replace a leg":
            e.postings[0] = e.postings[0]._replace(account="Expenses:Food")
        elif did == "append a leg":
            e.postings.append(Posting("Expenses:Food", Amount(D("0"), "USD"), None, None, None, None))
        elif did == "remove a leg":
            del e.postings[0]
        elif did == "reorder the legs":
            e.postings.reverse()
        elif did == "respell an amount":
            e.postings[0] = e.postings[0]._replace(units=Amount(D("5.00"), "USD"))
        elif did == "edit metadata":
            e.meta.update(memo="changed", stamped=True)
            del e.meta["gone"]
        elif did == "respell metadata":
            e.meta["memo"] = e.meta.pop("memo")
            e.meta["checked"] = 1
        elif did == "edit a leg's metadata":
            e.postings[0].meta["stamped"] = True
            e.postings[1].meta["memo"] = "changed"
        elif did == "tag and link":
            e = e._replace(tags=set(e.tags), links=set(e.links))
            e.tags.add("plugin")
            e.links.clear()
        elif did == "edit, then drop":
            e.postings[0] = e.postings[0]._replace(account="Expenses:Food")
            continue
        elif did == "nest metadata":
            e.meta["odd"] = {"nested": [1]}
        elif did == "add an entry":
            out.append(e._replace(date=e.date.replace(year=2027), postings=list(e.postings)))
        out.append(e)
    if how == "raises":
        entries[:] = out
        raise ValueError("after editing")
    return out, []
"""
EDITS = """\
option "insert_pythonpath" "TRUE"
plugin "editor" "HOW"

2026-01-01 open Assets:Bank
2026-01-01 open Assets:Savings USD
2026-01-01 open Equity:Opening
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Review USD

2026-01-01 custom "budget" Expenses:Food "monthly" 100.00 USD
  memo: "written"

; The loaded ledger gains the padding, which no line holds.
2026-01-02 pad Assets:Savings Equity:Opening
2026-01-03 balance Assets:Savings  50.00 USD

2026-01-05 * "replace a leg"
  Expenses:Review  5.00 USD
  Assets:Bank

2026-01-06 * "append a leg"
  Expenses:Review  5.00 USD
  Assets:Bank

2026-01-07 * "remove a leg"
  Expenses:Review  0.00 USD
  Expenses:Review  5.00 USD
  Assets:Bank

2026-01-08 * "reorder the legs"
  Expenses:Review  5.00 USD
    memo: "written"
  Assets:Bank

2026-01-09 * "respell an amount"
  Expenses:Review   5.000 USD
  Assets:Bank      -5.000 USD

2026-01-10 * "edit metadata"
  memo: "written"
  gone: 2026-01-01
  Expenses:Review  5.00 USD
  Assets:Bank

2026-01-11 * "respell metadata"
  memo: "written"
  checked: TRUE
  Expenses:Review  5.00 USD
  Assets:Bank

2026-01-12 * "edit a leg's metadata"
  Expenses:Review  5.00 USD
  Assets:Bank
    memo: "written"

2026-01-13 * "tag and link" #trip ^receipt
  Expenses:Review  5.00 USD
  Assets:Bank

2026-01-14 * "edit, then drop"
  Expenses:Review  5.00 USD
  Assets:Bank

2026-01-15 * "nest metadata"
  Expenses:Review  5.00 USD
  Assets:Bank

include "more.bean"
"""
#: An included file, holding a leg on an account never opened and a balance that fails.
EDITS_INCLUDED = """\
2026-01-16 * "add an entry"
  Expenses:Review  5.00 USD
  Assets:Bank

2026-01-17 * "replace a leg"
  Expenses:Review  5.00 USD
  Assets:Nowhere

2026-01-18 balance Assets:Bank  1.00 USD
"""


def test_every_edit_a_plugin_makes_lists_like_the_ledger_without_the_plugin(tmp_path: Path) -> None:
    (tmp_path / "more.bean").write_text(EDITS_INCLUDED)
    file = _ledger(tmp_path, EDITS.replace("plugin ", "; plugin ", 1), editor=EDITOR)

    def listings() -> tuple[Any, str, Any, Any]:
        reading = ["--offline", "--file", "main.bean", "list"]
        disk = ["--on-disk", "--allow-errors", "--sort", "oldest"]
        rows, opens, customs = (
            json.loads(bea(["--json", *reading, kind, *disk], tmp_path).stdout)["data"]
            for kind in ("transaction", "open", "custom")
        )
        # The entries alone: the load's errors, on stderr, count what the plugin made of them.
        return rows, bea([*reading, "transaction", *disk, "--details"], tmp_path).stdout, opens, customs

    rows, details, opens, customs = listings()
    assert len(rows) == 13 and "  Expenses:Review   5.000 USD\n" in details

    for how in ("in place", "copies", "raises"):
        file.write_text(EDITS.replace("HOW", how))
        edited, edited_details, edited_opens, edited_customs = listings()
        held = [(row["narration"], by) for row in edited if (by := row.pop("held_back_by", None))]
        assert held == [("edit, then drop", "editor")], how
        assert edited == rows, how
        assert edited_details.replace(" (held back by editor)", "") == details, how
        assert (edited_opens, edited_customs) == (opens, customs), how


#: Does to the `Cafe` entry, and to each `note`, what its config names.
SHARER = """\
from beancount.core.data import Note, Transaction

__plugins__ = ["share"]


def food(entry):
    return [p._replace(account=p.account.replace("Uncategorized", "Food")) for p in entry.postings]


def share(entries, options_map, how):
    out = []
    for e in entries:
        if isinstance(e, Note):
            out += [e, e]
        elif not isinstance(e, Transaction) or e.payee != "Cafe":
            out.append(e)
        elif how == "replaced":
            out += [e._replace(postings=food(e)), e._replace(postings=food(e), narration="copy")]
        elif how == "in place":
            e.postings[:] = food(e)
            out += [e, e._replace(narration="copy")]
        elif how == "copied":
            out += [e, e._replace(narration="copy")]
        elif how == "copied first":
            out += [e._replace(postings=food(e), narration="copy"), e]
        elif how == "stamped first":
            out += [e._replace(meta={**e.meta, "stamped": True}), e]
        elif how == "twice":
            out += [e, e]
    return out, []
"""
#: The forecast copies its template to other dates, and `Expenses:Rent` is opened by `auto_accounts`.
SHARED = """\
option "insert_pythonpath" "TRUE"
plugin "sharer" "HOW"
plugin "fava.plugins.forecast"
plugin "beancount.plugins.auto_accounts"
2026-01-01 open Assets:Bank
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Uncategorized USD
2026-01-05 * "Cafe" "coffee"
  Expenses:Uncategorized  5.00 USD
  Assets:Bank            -5.00 USD
2026-01-06 # "Landlord" "Rent [MONTHLY REPEAT 2 TIMES]"
  Expenses:Rent  10.00 USD
  Assets:Bank
2026-01-07 note Assets:Bank "called"
"""


@pytest.mark.parametrize(
    ("how", "loaded"),
    [
        # Which loaded rows stand at line 8: narration, first account, whether a plugin made it.
        ("replaced", [("coffee", "Expenses:Food", False), ("copy", "Expenses:Food", True)]),
        ("in place", [("coffee", "Expenses:Food", False), ("copy", "Expenses:Food", True)]),
        ("copied", [("coffee", "Expenses:Uncategorized", False), ("copy", "Expenses:Uncategorized", True)]),
        ("copied first", [("copy", "Expenses:Food", True), ("coffee", "Expenses:Uncategorized", False)]),
        ("stamped first", [("coffee", "Expenses:Uncategorized", True), ("coffee", "Expenses:Uncategorized", False)]),
        ("twice", [("coffee", "Expenses:Uncategorized", False), ("coffee", "Expenses:Uncategorized", True)]),
    ],
)
def test_an_entry_a_plugin_copies_at_its_own_line_is_on_disk_once(
    tmp_path: Path, how: str, loaded: list[tuple[str, str, bool]]
) -> None:
    file = _ledger(tmp_path, SHARED.replace("HOW", how), sharer=SHARER)
    coffee = '2026-01-05 * "Cafe" "coffee"\n  Expenses:Uncategorized   5.00 USD\n  Assets:Bank             -5.00 USD\n'

    rows = _bea(tmp_path, "list", "transaction", "--on-disk", "--sort", "oldest")
    assert [(row["narration"], _legs(row)[0], row["meta"], row["source"]["lineno"]) for row in rows] == [
        ("coffee", ("Expenses:Uncategorized", "5.00"), {}, 8),
        ("Rent [MONTHLY REPEAT 2 TIMES]", ("Expenses:Rent", "10.00"), {}, 11),
    ]
    assert not any("generated" in row or "held_back_by" in row for row in rows)
    details = _bea(tmp_path, "list", "transaction", "--on-disk", "--details", as_json=False)
    assert details.count('"Cafe"') == 1 and f"; {file.resolve()}:8\n{coffee}" in details

    rows = _bea(tmp_path, "list", "transaction", "--sort", "oldest")
    here = [row for row in rows if row["payee"] == "Cafe"]
    assert [(row["narration"], _legs(row)[0][0], row.get("generated", False)) for row in here] == loaded
    # A copy on another date is told by its date, as before.
    assert [(row["date"], "generated" in row) for row in rows if row["payee"] == "Landlord"] == [
        ("2026-01-06", False),
        ("2026-02-06", True),
    ]
    table = _bea(tmp_path, "list", "transaction", "--account", "Bank", "--search", "cafe", as_json=False)
    assert table.count("generated") == 1


def test_a_directive_of_another_kind_that_a_plugin_returns_twice_is_on_disk_once(tmp_path: Path) -> None:
    _ledger(tmp_path, SHARED.replace("HOW", "copied"), sharer=SHARER)

    assert len(_bea(tmp_path, "list", "note", "--on-disk")) == 1
    assert [row.get("generated", False) for row in _bea(tmp_path, "list", "note")] == [False, True]


def test_an_update_acts_on_no_entry_a_plugin_edited_and_copied(tmp_path: Path) -> None:
    file = _ledger(tmp_path, SHARED.replace("HOW", "replaced"), sharer=SHARER)
    before = file.read_text()

    for named in ("main.bean:8", "main.bean:9"):
        update = ["update", "transaction", "--id", named, "--narration", "x", "--apply"]
        done = bea(["--offline", "--file", "main.bean", *update], tmp_path)
        assert done.returncode == 2 and "Nothing was written." in done.stderr, done.stderr
    assert file.read_text() == before


def test_an_edited_entry_two_implied_prices_share_a_line_with_is_the_files_own(tmp_path: Path) -> None:
    # `implicit_prices` stamps both prices with the transaction's line; neither claims to be the transaction.
    _ledger(
        tmp_path,
        'option "insert_pythonpath" "TRUE"\nplugin "cat_rules"\nplugin "beancount.plugins.implicit_prices"\n'
        "2026-01-01 open Assets:Bank\n2026-01-01 open Expenses:Food\n2026-01-01 open Expenses:Uncategorized\n"
        '2026-01-05 * "Cafe" "two currencies"\n'
        "  Expenses:Uncategorized  5.00 EUR @ 1.10 USD\n  Expenses:Uncategorized  5.00 GBP @ 1.20 USD\n"
        "  Assets:Bank            -11.50 USD\n",
        cat_rules=CATEGORIZER,
    )

    [row] = _bea(tmp_path, "list", "transaction", "--on-disk")
    assert [account for account, _ in _legs(row)] == ["Expenses:Uncategorized", "Expenses:Uncategorized", "Assets:Bank"]
    [row] = _bea(tmp_path, "list", "transaction")
    assert _legs(row)[0][0] == "Expenses:Food" and "generated" not in row
    assert [row["generated"] for row in _bea(tmp_path, "list", "price")] == [True, True]


#: Moves the `Away` entry to a line the file does not have, inside the entry it was handed.
MOVER = """\
from beancount.core.data import Transaction

__plugins__ = ["move"]


def move(entries, options_map):
    for entry in entries:
        if isinstance(entry, Transaction) and entry.payee == "Away":
            entry.meta["lineno"] = 900
    return entries, []
"""


def test_an_entry_a_plugin_moves_to_another_line_is_held_back(tmp_path: Path) -> None:
    text = SHARED.replace("sharer", "mover").replace(' "HOW"', "").replace("Cafe", "Away")
    file = _ledger(tmp_path, text, mover=MOVER)

    [row] = _bea(tmp_path, "list", "transaction", "--on-disk", "--search", "away")
    assert row["source"] == {"filename": str(file.resolve()), "lineno": 8}
    # The load cannot say which plugin moved it, so the row names all three.
    assert row["held_back_by"] == "mover or fava.plugins.forecast or beancount.plugins.auto_accounts"
    done = bea(["--file", "main.bean", "update", "transaction", "--id", "main.bean:8", "--flag", "!"], tmp_path)
    assert done.returncode == 2 and "is held back" in done.stderr, done.stderr


#: Books each purchase back at its own line, before it, and drops the `Later` ones.
REVERSER = """\
from beancount.core.data import Transaction

__plugins__ = ["back"]


def back(entries, options_map):
    out = []
    for e in entries:
        if isinstance(e, Transaction):
            if e.payee == "Later":
                continue
            legs = [p._replace(units=p.units._replace(number=-p.units.number)) for p in e.postings]
            out.append(e._replace(postings=legs, narration="back"))
        out.append(e)
    return out, []
"""


def test_a_lot_date_no_line_writes_stays_open_beside_a_plugins_copy(tmp_path: Path) -> None:
    # The reversal in front of it made the purchase look like the sale of a
    # lot, whose date a line does write (w1/406); a held-back one was not looked up.
    lots = "  Assets:Broker  2 HOOL {10.00 USD}\n  Assets:Cash\n"
    _ledger(
        tmp_path,
        'option "insert_pythonpath" "TRUE"\nplugin "back"\n'
        "2026-01-01 open Assets:Broker\n2026-01-01 open Assets:Cash USD\n"
        f'2026-01-05 * "Now" "buy"\n{lots}2026-01-06 * "Later" "buy"\n{lots}',
        back=REVERSER,
    )

    rows = _bea(tmp_path, "list", "transaction", "--on-disk", "--sort", "oldest")

    assert [(row["payee"], row["postings"][0]["units"]["number"], row.get("held_back_by")) for row in rows] == [
        ("Now", "2", None),
        ("Later", "2", "back"),
    ]
    assert [row["postings"][0]["cost"]["date"] for row in rows] == [None, None]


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
