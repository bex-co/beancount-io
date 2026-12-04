"""A retarget matches the posting lines as the file writes them, whatever a plugin reads them as (w1/508).

A local categorizer plugin rewrites the `Expenses:Uncategorized` leg that
`bea import` writes into a category. `bea update transaction` decided OLD
from the loaded entry and then looked for it among the written lines, so no
name satisfied both: the bare form and a posting-line id asked for OLD=NEW
naming the plugin's account, that form was "no posting line names it", and
the written account was "no posting to it". The single and batch forms share
the planner, so a mapping row was rejected the same way. The tests drive the
real `bea` command.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from tests.report_helpers import bea

PLUGIN = """\
from beancount.core import data

__plugins__ = ["cat_rules"]
RULES = {"Cafe": "Expenses:Food"}


def cat_rules(entries, options_map, config=None):
    out = []
    for e in entries:
        if isinstance(e, data.Transaction) and e.payee in RULES:
            e = e._replace(
                postings=[
                    p._replace(account=RULES[e.payee]) if p.account == "Expenses:Uncategorized" else p
                    for p in e.postings
                ]
            )
        out.append(e)
    return out, []
"""
LEDGER = """\
option "operating_currency" "USD"
option "insert_pythonpath" "TRUE"
plugin "cat_rules"

2026-01-01 open Assets:Checking USD
2026-01-01 open Expenses:Food USD
2026-01-01 open Expenses:Dining USD
2026-01-01 open Expenses:Uncategorized USD

2026-01-05 * "Cafe" "Team lunch"
  import-id: "c1"
  Expenses:Uncategorized  12.00 USD
  Assets:Checking
"""
#: The entry's header line and the written review leg's line.
HEADER, LEG = 10, 12
PLAIN = LEDGER.replace('plugin "cat_rules"\n', "")
DINING = "  Expenses:Dining  12.00 USD"
#: The forms the note's repro shows refused: the review-queue form, the written account, the leg's own line.
FORMS = [
    ("c1", "Expenses:Dining"),
    ("c1", "Expenses:Uncategorized=Expenses:Dining"),
    (f"main.bean:{LEG}", "Expenses:Dining"),
]


@pytest.fixture
def ledger(tmp_path: Path) -> Path:
    (tmp_path / "cat_rules.py").write_text(PLUGIN)
    file = tmp_path / "main.bean"
    file.write_text(LEDGER)
    return file


def _bea(tmp_path: Path, *args: str) -> tuple[int, dict[str, Any], str]:
    completed = bea(["--json", "--no-input", "--offline", "--file", "main.bean", *args], tmp_path)
    # A refusal's envelope is on stderr.
    return completed.returncode, json.loads(completed.stdout or completed.stderr or "{}"), completed.stderr


def _expenses(tmp_path: Path) -> dict[str, dict[str, str]]:
    code, out, err = _bea(tmp_path, "balance", "Expenses")
    assert code == 0, err
    return {child["account"]: child["balance"] for child in out["data"]["expenses"]["children"]}


def _changed(diff: str) -> list[str]:
    return [line for line in diff.splitlines() if line[:1] in "+-" and line[:3] not in ("+++", "---")]


def _mapping(tmp_path: Path, *rows: tuple[str, str]) -> str:
    (tmp_path / "map.csv").write_text("id,account\n" + "".join(f"{id_},{account}\n" for id_, account in rows))
    return "map.csv"


@pytest.mark.parametrize(("id_", "account"), FORMS)
def test_every_form_previews_the_written_leg(tmp_path: Path, ledger: Path, id_: str, account: str) -> None:
    code, out, err = _bea(tmp_path, "update", "transaction", "--id", id_, "--account", account)

    assert code == 0, err
    assert _changed(out["data"]["diff"]) == ["-  Expenses:Uncategorized  12.00 USD", f"+{DINING}"]
    assert out["data"].get("warnings", []) == []
    assert ledger.read_text() == LEDGER


@pytest.mark.parametrize(("id_", "account"), FORMS)
def test_every_form_writes_the_written_leg(tmp_path: Path, ledger: Path, id_: str, account: str) -> None:
    code, out, err = _bea(tmp_path, "update", "transaction", "--id", id_, "--account", account, "--apply")

    assert code == 0, err
    assert out["data"]["written"] == 1
    assert ledger.read_text() == LEDGER.replace("  Expenses:Uncategorized  12.00 USD", DINING)
    assert _bea(tmp_path, "check")[0] == 0
    # The plugin leaves a leg it does not categorize alone.
    assert _expenses(tmp_path)["Expenses:Dining"] == {"USD": "12.00"}
    assert _expenses(tmp_path)["Expenses:Food"] == {}


def test_the_loaded_account_is_refused_naming_the_written_one(tmp_path: Path, ledger: Path) -> None:
    code, out, _ = _bea(tmp_path, "update", "transaction", "--id", "c1", "--account", "Expenses:Food=Expenses:Dining")

    assert code == 2
    message = out["error"]["message"]
    assert f"No posting line of the entry at {ledger}:{HEADER} writes Expenses:Food" in message
    assert f"{ledger}:{LEG} writes Expenses:Uncategorized, which plugin cat_rules reads as Expenses:Food" in message
    # The form it names is one the next attempt takes.
    assert "name that account: Expenses:Uncategorized=Expenses:Dining." in message
    assert ledger.read_text() == LEDGER


def test_an_account_the_entry_lacks_lists_the_written_names(tmp_path: Path, ledger: Path) -> None:
    code, out, _ = _bea(tmp_path, "update", "transaction", "--id", "c1", "--account", "Expenses:Rent=Expenses:Dining")

    assert code == 2
    assert (
        f"No posting to Expenses:Rent in the entry at {ledger}:{HEADER}; it posts to Expenses:Uncategorized "
        "(which plugin cat_rules reads as Expenses:Food), Assets:Checking." in out["error"]["message"]
    )


def test_a_batch_row_writes_the_written_leg(tmp_path: Path, ledger: Path) -> None:
    mapping = _mapping(tmp_path, ("c1", "Expenses:Dining"))

    code, out, err = _bea(tmp_path, "update", "transactions", "--from", mapping, "--apply")

    assert code == 0, err
    [row] = out["data"]["rows"]
    assert row["status"] == "ok"
    assert row["changes"] == ["account: Expenses:Uncategorized → Expenses:Dining"]
    assert ledger.read_text() == LEDGER.replace("  Expenses:Uncategorized  12.00 USD", DINING)
    assert _expenses(tmp_path)["Expenses:Dining"] == {"USD": "12.00"}


def test_a_batch_row_naming_the_loaded_account_is_rejected_naming_the_written_one(tmp_path: Path, ledger: Path) -> None:
    mapping = _mapping(tmp_path, ("c1", "Expenses:Food=Expenses:Dining"))

    code, out, _ = _bea(tmp_path, "update", "transactions", "--from", mapping)

    assert code == 0
    [row] = out["data"]["rows"]
    assert row["status"] == "rejected"
    assert "writes Expenses:Uncategorized, which plugin cat_rules reads as Expenses:Food" in row["reason"]
    assert "Expenses:Uncategorized=Expenses:Dining" in row["reason"]


def test_an_edit_the_plugin_rewrites_again_says_so(tmp_path: Path, ledger: Path) -> None:
    ledger.write_text(LEDGER.replace("  Expenses:Uncategorized  12.00 USD", DINING))
    note = (
        f"After the edit, {ledger}:{LEG} writes Expenses:Uncategorized, which plugin cat_rules reads as "
        "Expenses:Food: reports and `bea list` show Expenses:Food there, not Expenses:Uncategorized."
    )

    code, out, err = _bea(
        tmp_path, "update", "transaction", "--id", "c1", "--account", "Expenses:Dining=Expenses:Uncategorized"
    )
    assert code == 0, err
    assert out["data"]["warnings"] == [note]

    mapping = _mapping(tmp_path, ("c1", "Expenses:Dining=Expenses:Uncategorized"))
    code, out, err = _bea(tmp_path, "update", "transactions", "--from", mapping)
    assert code == 0, err
    assert out["data"]["warnings"] == [note]

    code, out, err = _bea(tmp_path, "update", "transactions", "--from", mapping, "--apply")
    assert code == 0, err
    assert out["data"]["warnings"] == [note]
    assert _expenses(tmp_path)["Expenses:Food"] == {"USD": "12.00"}


def test_a_split_review_entry_the_plugin_categorizes_names_its_legs(tmp_path: Path, ledger: Path) -> None:
    """Both written review legs read as one category; each is still named by its own line (w1/476)."""
    ledger.write_text(
        LEDGER.replace("  Expenses:Uncategorized  12.00 USD\n", "  Expenses:Uncategorized  5.00 USD\n" * 2)
    )

    code, out, _ = _bea(tmp_path, "update", "transaction", "--id", "c1", "--account", "Expenses:Dining")
    assert code == 2
    message = out["error"]["message"]
    assert "posts to the holding account Expenses:Uncategorized twice" in message
    assert f"{ledger}:{LEG} for 5.00 USD, {ledger}:{LEG + 1} for 5.00 USD" in message

    code, out, err = _bea(
        tmp_path, "update", "transaction", "--id", f"main.bean:{LEG + 1}", "--account", "Expenses:Dining", "--apply"
    )
    assert code == 0, err
    assert ledger.read_text().splitlines()[LEG - 1 : LEG + 1] == [
        "  Expenses:Uncategorized  5.00 USD",
        "  Expenses:Dining         5.00 USD",
    ]
    assert _expenses(tmp_path)["Expenses:Dining"] == {"USD": "5.00"}
    assert _expenses(tmp_path)["Expenses:Food"] == {"USD": "5.00"}


ADD_LEG = """\
from decimal import Decimal

from beancount.core import amount, data

__plugins__ = ["add_leg"]


def add_leg(entries, options_map, config=None):
    out = []
    for e in entries:
        if isinstance(e, data.Transaction):
            units = amount.Amount(Decimal("1"), "TRK")
            e = e._replace(
                postings=[
                    *e.postings,
                    data.Posting("Equity:Tracking", units, None, None, None, dict(e.meta)),
                    data.Posting("Equity:Tracking", -units, None, None, None, None),
                ]
            )
        out.append(e)
    return out, []
"""


def test_a_posting_a_plugin_adds_is_never_offered(tmp_path: Path, ledger: Path) -> None:
    """No line writes it, so no update can retarget it, and no refusal lists it as a leg to name."""
    (tmp_path / "add_leg.py").write_text(ADD_LEG)
    ledger.write_text(
        PLAIN.replace('option "insert_pythonpath" "TRUE"\n', 'option "insert_pythonpath" "TRUE"\nplugin "add_leg"\n')
        .replace("2026-01-01 open Expenses:Uncategorized USD\n", "2026-01-01 open Equity:Tracking\n")
        .replace("Expenses:Uncategorized", "Expenses:Food")
    )
    listed = "posts to Expenses:Food, Assets:Checking"

    code, out, _ = _bea(tmp_path, "update", "transaction", "--id", "c1", "--account", "Expenses:Dining")
    assert code == 2
    assert f"{listed}, so Expenses:Dining alone does not say which leg" in out["error"]["message"]

    code, out, _ = _bea(tmp_path, "update", "transaction", "--id", "c1", "--account", "Equity:Tracking=Expenses:Dining")
    assert code == 2
    assert f"No posting to Equity:Tracking in the entry at {ledger}:{HEADER}; it {listed}." in out["error"]["message"]

    code, out, err = _bea(tmp_path, "update", "transaction", "--id", "c1", "--account", "Expenses:Food=Expenses:Dining")
    assert code == 0, err
    assert _changed(out["data"]["diff"]) == ["-  Expenses:Food  12.00 USD", f"+{DINING}"]


def test_without_the_plugin_every_form_answers_as_before(tmp_path: Path, ledger: Path) -> None:
    ledger.write_text(PLAIN)
    leg = LEG - 1

    for id_, account in [*FORMS[:2], (f"main.bean:{leg}", "Expenses:Dining")]:
        code, out, err = _bea(tmp_path, "update", "transaction", "--id", id_, "--account", account)
        assert code == 0, err
        assert _changed(out["data"]["diff"]) == ["-  Expenses:Uncategorized  12.00 USD", f"+{DINING}"]
        assert out["data"].get("warnings", []) == []

    code, out, _ = _bea(tmp_path, "update", "transaction", "--id", "c1", "--account", "Expenses:Food=Expenses:Dining")
    assert code == 2
    assert (
        f"No posting to Expenses:Food in the entry at {ledger}:{HEADER - 1}; it posts to Expenses:Uncategorized, "
        "Assets:Checking. Nothing was written." == out["error"]["message"]
    )
    assert ledger.read_text() == PLAIN
