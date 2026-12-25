"""A split, a return of capital or a sell-and-buy-back in an account that does not hold the lot is refused (w1/737).

The shares were at Schwab and the split was typed at Vanguard. A sale typed so was refused already (w1/735), but the
20 new shares counted as held there, so the split went in with exit 0: Schwab kept its 10 old shares and Vanguard had
20 new ones beside a short of 10 old ones. A purchase moved by `bea update` with its split left behind ended the same
way, and a later gain of 100.00 USD was reported as a loss of 400.00. Beancount matches a posting only against what
its account held before the transaction, never against what the transaction adds.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from bea_engine import managed_load
from bea_engine.ledger import adding, appending
from cli.main import app
from tests.test_lot_named_where_none_is_held import TITLE, _add, _forms, _ledger, _refused, _row, _said
from tests.test_uncosted_sale_refused import _bea
from tests.test_update_names_what_loses_its_lot import BATCH, PLACE, _at, _held
from tests.test_update_names_what_loses_its_lot import _said as _updated

OPENS = """option "operating_currency" "USD"
2025-01-01 open Assets:Schwab
2025-01-01 open Assets:Vanguard
2025-01-01 open Assets:Fidelity
2025-01-01 open Assets:Bank USD
2025-01-01 open Liabilities:Friend
2025-01-01 open Income:Gains
2025-01-01 open Income:Options
2025-01-01 open Expenses:Fees
2025-01-01 open Equity:Opening
2025-01-02 * "Opening"
  Assets:Bank  20000.00 USD
  Equity:Opening
"""
SCHWAB, VANGUARD, FIDELITY = "Assets:Schwab", "Assets:Vanguard", "Assets:Fidelity"
BUY = f'2025-02-10 * "Buy HOOL"\n  {SCHWAB}  10 HOOL {{100.00 USD}}\n  Assets:Bank  -1000.00 USD\n'
MORE = f'2025-03-10 * "Buy more HOOL"\n  {SCHWAB}  10 HOOL {{150.00 USD}}\n  Assets:Bank  -1500.00 USD\n'
BOOKS = OPENS + BUY
LOT, HALF = "{100.00 USD, 2025-02-10}", "{50.00 USD, 2025-02-10}"
DAY = "2025-08-01"
SPLIT = (f"{VANGUARD} -10 HOOL {LOT}", f"{VANGUARD} 20 HOOL {HALF}")
MOVE = f'2025-03-01 * "Move"\n  {SCHWAB}  -10 HOOL {LOT}\n  {VANGUARD}  10 HOOL {LOT}\n'
SHORT = f'2025-02-10 * "Short"\n  {VANGUARD}  -10 HOOL {{100.00 USD}} @ 100.00 USD\n  Assets:Bank  1000.00 USD\n'
GAINS, PAID = "Income:Gains", "Assets:Bank 20.00 USD"
HOLDS_NONE = f"{VANGUARD} holds no HOOL on {DAY}, so"
HELD = f"HOOL is held at a cost in USD in {SCHWAB}: 10 HOOL {LOT}."
RECORD = f"To record it in {SCHWAB}, name that account in each posting: "
RIGHT = f"{RECORD}'{SCHWAB} -10 HOOL {LOT}' and '{SCHWAB} 20 HOOL {HALF}'."
HAD_IT = f"If {VANGUARD} had it by then, record first how it got there."
SPLIT_LEAD = f'{HOLDS_NONE} "-10 HOOL {LOT}" has no lot to split'


def _entry(date: str, title: str, *postings: str) -> str:
    return f'{date} * "{title}"\n' + "".join(f"  {posting.replace(' ', '  ', 1)}\n" for posting in postings)


def _here(account: str, *postings: str) -> tuple[str, ...]:
    """The postings of an entry typed at Vanguard, typed at `account`."""
    return tuple(posting.replace(VANGUARD, account) for posting in postings)


def _recorded(said: str, postings: tuple[str, ...]) -> list[str]:
    """The entry a refusal gives: the postings it writes, and those it says to keep."""
    lead = re.search(rf"To record it in {SCHWAB}, name that account in (?:each|the) posting: ", said)
    assert lead is not None, said
    kept = [posting for posting in postings if not posting.startswith(f"{VANGUARD} ")]
    assert ("Keep the other postings" in said) is bool(kept)
    return [*_forms(said, lead[0]), *kept]


def test_the_commands_of_the_report_in_text_and_json(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS)
    entry = ["add", "transaction", "HOOL 2:1 split", "--date", DAY, "-p", SPLIT[0], "-p", SPLIT[1]]

    text = _bea(tmp_path, "--file", str(ledger), *entry)
    as_json = _bea(tmp_path, "--json", "--file", str(ledger), *entry)

    assert text.returncode == as_json.returncode == 1, text.stdout + as_json.stdout
    said = " ".join(text.stderr.split())
    assert TITLE in said
    assert SPLIT_LEAD in said
    assert f"{HELD} {RIGHT} {HAD_IT}" in said
    error = json.loads(as_json.stderr)["error"]
    assert (error["category"], error["message"]) == ("validation", TITLE)
    assert error["details"] == [f"Proposed append (not written): {SPLIT_LEAD}", f"{HELD} {RIGHT} {HAD_IT}"]
    assert ledger.read_text() == BOOKS


ROOF = f"{VANGUARD} 10 HOOL {{120.00 USD, 2025-02-10}}"
RETURNED = f"{VANGUARD} 10 HOOL {{98.00 USD, 2025-02-10}}"
BACK = f"{VANGUARD} 10 HOOL {{60.00 USD}}"
RENAMED = f"{VANGUARD} 10 GOOX {LOT}"
#: What each entry typed at the wrong broker does with the old units, and what every account holds once it is right.
REFUSED: dict[str, tuple[tuple[str, ...], str, dict[str, str]]] = {
    "split": (SPLIT, "split", {"Schwab": "20 at 50"}),
    "split, new units first": (SPLIT[::-1], "split", {"Schwab": "20 at 50"}),
    "split, old units undated": ((f"{VANGUARD} -10 HOOL {{100.00 USD}}", SPLIT[1]), "split", {"Schwab": "20 at 50"}),
    "split, no date at all": (
        (f"{VANGUARD} -10 HOOL {{100.00 USD}}", f"{VANGUARD} 20 HOOL {{50.00 USD}}"),
        "split",
        {"Schwab": "20 at 50"},
    ),
    "split, {}": ((f"{VANGUARD} -10 HOOL {{}}", SPLIT[1]), "split", {"Schwab": "20 at 50"}),
    "split, new units into another account too": (
        (SPLIT[0], f"{VANGUARD} 10 HOOL {HALF}", f"{FIDELITY} 10 HOOL {HALF}"),
        "split",
        {"Schwab": "10 at 50", "Fidelity": "10 at 50"},
    ),
    "new roof": ((SPLIT[0], ROOF, "Assets:Bank -200.00 USD"), "give up", {"Schwab": "10 at 120"}),
    "new roof, old basis undated": (
        (f"{VANGUARD} -10 HOOL {{100.00 USD}}", ROOF, "Assets:Bank -200.00 USD"),
        "give up",
        {"Schwab": "10 at 120"},
    ),
    "return of capital": ((SPLIT[0], RETURNED, PAID), "give up", {"Schwab": "10 at 98"}),
    "return of capital, {}": ((f"{VANGUARD} -10 HOOL {{}}", RETURNED, PAID), "give up", {"Schwab": "10 at 98"}),
    "return of capital, no date at all": (
        (f"{VANGUARD} -10 HOOL {{100.00 USD}}", f"{VANGUARD} 10 HOOL {{98.00 USD}}", PAID),
        "give up",
        {"Schwab": "10 at 98"},
    ),
    "return of capital, reinvested that day": (
        (SPLIT[0], RETURNED, f"{VANGUARD} 0.20 HOOL {{100.00 USD}}"),
        "split",
        {"Schwab": "10 at 98, 0.20 at 100"},
    ),
    "sold and bought back": ((f"{SPLIT[0]} @ 60.00 USD", BACK, GAINS), "sell", {"Schwab": "10 at 60"}),
    "sold and bought back, undated": (
        (f"{VANGUARD} -10 HOOL {{100.00 USD}} @ 60.00 USD", BACK, GAINS),
        "sell",
        {"Schwab": "10 at 60"},
    ),
    "sold and bought back, {}": (
        (f"{VANGUARD} -10 HOOL {{}} @ 60.00 USD", BACK, "Income:Gains 400.00 USD"),
        "sell",
        {"Schwab": "10 at 60"},
    ),
    "spin-off": (
        (SPLIT[0], f"{VANGUARD} 10 HOOL {{90.00 USD, 2025-02-10}}", f"{VANGUARD} 2 NEWCO {{50.00 USD, 2025-02-10}}"),
        "give up",
        {"Schwab": "10 at 90, 2 at 50"},
    ),
    "ticker change": ((SPLIT[0], RENAMED), "give up", {"Schwab": "10 at 100"}),
    "ticker change, undated": (
        (f"{VANGUARD} -10 HOOL {{100.00 USD}}", f"{VANGUARD} 10 GOOX {{100.00 USD}}"),
        "give up",
        {"Schwab": "10 at 100"},
    ),
    "merger with cash": (
        (SPLIT[0], f"{VANGUARD} 5 GOOX {{180.00 USD, 2025-02-10}}", "Assets:Bank 100.00 USD"),
        "give up",
        {"Schwab": "5 at 180"},
    ),
}


@pytest.mark.parametrize(("postings", "verb", "held"), REFUSED.values(), ids=REFUSED)
def test_an_entry_that_adds_units_beside_a_lot_it_does_not_hold_is_given_where_the_lot_is(
    tmp_path: Path, postings: tuple[str, ...], verb: str, held: dict[str, str]
) -> None:
    ledger = _ledger(tmp_path, BOOKS)

    said = _refused(ledger, *postings, date=DAY)

    typed = re.search(r"-10 HOOL \{.*?\}", " ".join(postings))
    assert typed is not None
    assert f'{HOLDS_NONE} "{typed[0]}" has no lot to {verb}' in said
    assert HELD in said
    assert "To open a short" not in said
    if verb != "sell":
        assert "Income" not in said
        assert " @ " not in said
        assert "gain" not in said
        assert "sell" not in said
    assert _add(ledger, *_recorded(said, postings), date=DAY) == ""
    assert _held(ledger) == held


def test_new_units_with_no_date_take_the_lots_at_a_third_account_too(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS)
    beside = f"{FIDELITY} 10 HOOL {{50.00 USD}}"

    said = _refused(ledger, SPLIT[0], f"{VANGUARD} 10 HOOL {{50.00 USD}}", beside, date=DAY)

    form = _forms(said, RECORD) + _forms(said, "Name that lot's date in the other new units as well: ")
    assert form == [*_here(SCHWAB, SPLIT[0]), f"{SCHWAB} 10 HOOL {HALF}", f"{FIDELITY} 10 HOOL {HALF}"]
    assert _add(ledger, *form, date=DAY) == ""


def test_a_split_of_two_lots_and_one_no_account_can_take(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS + MORE)
    both = (*SPLIT, f"{VANGUARD} -10 HOOL {{150.00 USD, 2025-03-10}}", f"{VANGUARD} 20 HOOL {{75.00 USD, 2025-03-10}}")

    said = _refused(ledger, *both, date=DAY)

    assert f'"-10 HOOL {LOT}" and "-10 HOOL {{150.00 USD, 2025-03-10}}" have no lots to split' in said
    too_many = _refused(ledger, f"{VANGUARD} -30 HOOL {LOT}", f"{VANGUARD} 60 HOOL {HALF}", date=DAY)
    assert f"{SCHWAB} does not hold 30 HOOL: correct the units." in too_many
    assert _add(ledger, *_recorded(said, both), date=DAY) == ""
    assert _held(ledger) == {"Schwab": "20 at 50, 20 at 75"}

    # Sold already, so that a split of them too would leave the sale without its lot.
    sold = _entry("2025-09-01", "Sell", f"{SCHWAB} -10 HOOL {LOT} @ 120.00 USD", "Assets:Bank 1200.00 USD", GAINS)
    said = _refused(_ledger(tmp_path, BOOKS + sold), *SPLIT, date=DAY)
    assert f"{SCHWAB} gives it up on 2025-09-01: correct this date" in said


def test_a_day_trade_at_the_cost_of_shares_held_elsewhere_is_given_both_ways_on(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS)
    sold = (f"{VANGUARD} -10 HOOL {{100.00 USD}} @ 65.00 USD", OWN[0], OWN[2], GAINS)

    said = _refused(ledger, *sold, date=DAY)

    [own] = _forms(said, f"To sell units this transaction buys in {VANGUARD}, name their cost in the leg: ")
    assert _add(ledger, own, *sold[1:], date=DAY) == ""
    assert _held(ledger) == {"Schwab": "10 at 100"}
    ledger.write_text(BOOKS)
    assert _add(ledger, *_recorded(said, sold), date=DAY) == ""
    assert _held(ledger) == {"Schwab": "10 at 60"}


def test_a_split_beside_one_of_a_lot_the_account_does_hold_moves_alone(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS + MORE.replace(SCHWAB, VANGUARD))
    held = (f"{VANGUARD} -10 HOOL {{150.00 USD, 2025-03-10}}", f"{VANGUARD} 20 HOOL {{75.00 USD, 2025-03-10}}")

    said = _refused(ledger, *held, *SPLIT, date=DAY)

    assert f"{VANGUARD} holds no more HOOL on {DAY} than the 10 HOOL this transaction's other posting gives up" in said
    form = _forms(said, RECORD)
    assert form == list(_here(SCHWAB, *SPLIT))
    assert _add(ledger, *held, *form, date=DAY) == ""
    assert _held(ledger) == {"Schwab": "20 at 50", "Vanguard": "20 at 75"}


def test_an_undated_split_beside_one_typed_where_its_lot_is(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS + MORE)
    right = (f"{SCHWAB} -10 HOOL {{150.00 USD, 2025-03-10}}", f"{SCHWAB} 20 HOOL {{75.00 USD, 2025-03-10}}")

    said = _refused(ledger, SPLIT[0], f"{VANGUARD} 20 HOOL {{50.00 USD}}", *right, date=DAY)

    form = _forms(said, RECORD)
    assert form == list(_here(SCHWAB, *SPLIT))
    assert _add(ledger, *form, *right, date=DAY) == ""
    assert _held(ledger) == {"Schwab": "20 at 50, 20 at 75"}


def test_a_split_of_a_lot_no_account_holds_is_told_how_to_record_it(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, OPENS)

    said = _refused(ledger, *SPLIT, date=DAY)

    assert f"{SPLIT_LEAD} No account holds HOOL at a cost in USD on {DAY}." in said
    bring = _forms(said, f"record first what brought it there, on {DAY} or before: ")
    assert _add(ledger, *bring, "Equity:Opening", date="2025-02-10") == ""
    assert _add(ledger, *SPLIT, date=DAY) == ""
    assert _held(ledger) == {"Vanguard": "20 at 50"}


def test_a_ledger_that_holds_such_an_entry_takes_other_writes(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS + _entry("2025-07-01", "Split", *SPLIT))
    assert _bea(tmp_path, "--file", str(ledger), "check").returncode == 0
    assert _add(ledger, "Expenses:Fees 5.00 USD", "Assets:Bank", date=DAY) == ""
    assert _add(ledger, f"{VANGUARD} -5 HOOL {HALF} @ 60.00 USD", "Assets:Bank 300.00 USD", GAINS, date=DAY) == ""

    # A sale that opened a short there is no reason to give up more that way.
    sold = _entry("2025-07-01", "Sell", f"{VANGUARD} -5 HOOL {LOT} @ 120.00 USD", "Assets:Bank 600.00 USD", GAINS)
    said = _refused(_ledger(tmp_path, BOOKS + sold), SPLIT[0], RENAMED, date=DAY)
    assert f'{HOLDS_NONE} "-10 HOOL {LOT}" has no lot to give up' in said


OWN = (f"{VANGUARD} 10 HOOL {{60.00 USD}}", f"{VANGUARD} -10 HOOL {{60.00 USD}} @ 65.00 USD", "Assets:Bank 50.00 USD")
#: What is written as before: the ledger, then the entry.
WRITTEN: dict[str, tuple[str, tuple[str, ...]]] = {
    "split": (BOOKS, _here(SCHWAB, *SPLIT)),
    "split, new units first": (BOOKS, _here(SCHWAB, *SPLIT[::-1])),
    "split of two lots": (
        BOOKS + MORE,
        _here(SCHWAB, *SPLIT, f"{SCHWAB} -10 HOOL {{150.00 USD}}", f"{SCHWAB} 20 HOOL {{75.00 USD, 2025-03-10}}"),
    ),
    "return of capital, {}": (BOOKS, _here(SCHWAB, f"{VANGUARD} -10 HOOL {{}}", RETURNED, PAID)),
    "new roof": (BOOKS, _here(SCHWAB, SPLIT[0], ROOF, "Assets:Bank -200.00 USD")),
    "ticker change": (BOOKS, _here(SCHWAB, SPLIT[0], RENAMED)),
    "sold and bought back": (BOOKS, _here(SCHWAB, f"{SPLIT[0]} @ 60.00 USD", BACK, GAINS)),
    "sold here, bought back there": (BOOKS, (*_here(SCHWAB, f"{SPLIT[0]} @ 60.00 USD"), BACK, GAINS)),
    "passed on as the same lot": (
        BOOKS,
        (*_here(SCHWAB, SPLIT[0]), f"{VANGUARD} 10 HOOL {LOT}", SPLIT[0], f"{FIDELITY} 10 HOOL {LOT}"),
    ),
    "moved in earlier": (BOOKS + MOVE, SPLIT),
    "moved in the same day": (BOOKS + MOVE.replace("2025-03-01", DAY), SPLIT),
    "day trade": (BOOKS, (*OWN, GAINS)),
    "day trade, sale first": (BOOKS, (OWN[1], OWN[0], OWN[2], GAINS)),
    "day trade, sold {}": (BOOKS, (OWN[0], f"{VANGUARD} -10 HOOL {{}} @ 65.00 USD", OWN[2], "Income:Gains -50.00 USD")),
    "day trade, another cost than bought at": (BOOKS, (OWN[0], OWN[1].replace("{60.00", "{61.00"), OWN[2], GAINS)),
    "day trade at the cost another account holds": (
        BOOKS,
        (OWN[0], f"{VANGUARD} -10 HOOL {{100.00 USD}} @ 100.00 USD", "Assets:Bank 400.00 USD"),
    ),
    "options exercised and sold": (
        BOOKS,
        (
            f"{VANGUARD} 10 HOOL {{150.00 USD}}",
            f"{VANGUARD} -10 HOOL {{150.00 USD}} @ 151.00 USD",
            "Assets:Bank 510.00 USD",
            "Income:Options -500.00 USD",
            GAINS,
        ),
    ),
    "short sold and covered": (
        BOOKS,
        (
            f"{VANGUARD} -10 HOOL {{100.00 USD}} @ 100.00 USD",
            f"{VANGUARD} 10 HOOL {{100.00 USD}} @ 95.00 USD",
            "Assets:Bank 50.00 USD",
            GAINS,
        ),
    ),
    "short, its cover's cost left open": (
        BOOKS,
        (
            f"{VANGUARD} -10 HOOL {{100.00 USD}} @ 100.00 USD",
            f"{VANGUARD} 10 HOOL {{}} @ 90.00 USD",
            "Assets:Bank 100 USD",
        ),
    ),
    "a short's own split": (
        OPENS + SHORT,
        (f"{VANGUARD} 10 HOOL {LOT}", f"{VANGUARD} -20 HOOL {HALF}"),
    ),
    "a short's cover": (OPENS + SHORT, (f"{VANGUARD} 10 HOOL {LOT} @ 90.00 USD", "Assets:Bank -900.00 USD", GAINS)),
    "more of a short": (OPENS + SHORT, (f"{VANGUARD} -10 HOOL {{90.00 USD}} @ 90.00 USD", "Assets:Bank 900.00 USD")),
    "through equity": (BOOKS, (*SPLIT, "Equity:Opening 0.00 USD")),
    "owed": (BOOKS, _here("Liabilities:Friend", *SPLIT)),
    "NONE booking": (BOOKS.replace(f"open {VANGUARD}", f'open {VANGUARD} "NONE"'), SPLIT),
}


@pytest.mark.parametrize(("books", "postings"), WRITTEN.values(), ids=WRITTEN)
def test_what_holds_the_lot_or_brings_it_in_or_is_short_is_written(
    tmp_path: Path, books: str, postings: tuple[str, ...]
) -> None:
    ledger = _ledger(tmp_path, books)

    assert _add(ledger, *postings, date=DAY) == ""
    _held(ledger)  # the ledger loads


def test_a_day_trade_beside_a_split_and_an_undone_sale_are_written(tmp_path: Path) -> None:
    # The date of the split's new units says nothing about the shares bought and sold beside them.
    assert _add(_ledger(tmp_path, BOOKS), *_here(SCHWAB, *SPLIT), *OWN, GAINS, date=DAY) == ""

    sold = _entry("2025-05-01", "Sell", f"{SCHWAB} -10 HOOL {LOT} @ 120.00 USD", "Assets:Bank 1200.00 USD", GAINS)
    ledger = _ledger(tmp_path, BOOKS + sold)
    undone = (f"{SCHWAB} 10 HOOL {LOT} @ 120.00 USD", f"{SCHWAB} -10 HOOL {LOT} @ 130.00 USD")
    assert _add(ledger, *undone, "Assets:Bank 100.00 USD", GAINS, date=DAY) == ""
    assert _held(ledger) == {}


def test_a_lot_put_under_another_label_where_it_is_not_held_is_refused(tmp_path: Path) -> None:
    labeled = '{100.00 USD, 2025-02-10, "old"}'
    ledger = _ledger(tmp_path, BOOKS.replace("{100.00 USD}", '{100.00 USD, "old"}'))
    relabeled = (f"{VANGUARD} -10 HOOL {labeled}", f"{VANGUARD} 10 HOOL {labeled.replace('old', 'new')}")

    said = _refused(ledger, *relabeled, date=DAY)

    assert _add(ledger, *_recorded(said, relabeled), date=DAY) == ""
    # The very lot, label and all, passes through.
    assert _add(ledger, relabeled[0], f"{VANGUARD} 10 HOOL {labeled}", date=DAY) == ""
    assert _held(ledger) == {"Schwab": "10 at 100"}


def test_average_booking_and_renamed_roots(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS.replace(f"open {VANGUARD}", f'open {VANGUARD} "AVERAGE"'))
    assert f"{HELD} {RIGHT}" in _refused(ledger, *SPLIT, date=DAY)

    ledger.write_text('option "name_assets" "Aktiva"\n' + BOOKS.replace("Assets:", "Aktiva:"))
    said = _refused(ledger, *(posting.replace("Assets", "Aktiva") for posting in SPLIT), date=DAY)
    assert f"{HELD} {RIGHT}".replace("Assets:", "Aktiva:") in said


def test_a_lot_an_included_file_a_pad_or_a_plugin_brings_in_is_split(tmp_path: Path) -> None:
    (tmp_path / "moves.bean").write_text(MOVE)
    assert _add(_ledger(tmp_path, 'include "moves.bean"\n' + BOOKS), *SPLIT, date=DAY) == ""
    pad = f"2025-03-01 pad {VANGUARD} Equity:Opening\n2025-03-02 balance {VANGUARD} 10 HOOL\n"
    assert _add(_ledger(tmp_path, BOOKS + pad), *SPLIT, date=DAY) == ""
    (tmp_path / "split_giver.py").write_text(
        "from beancount.core import data\n"
        "__plugins__ = ['give']\n"
        "def give(entries, options):\n"
        "    [buy] = [entry for entry in data.filter_txns(entries) if entry.narration == 'Buy HOOL']\n"
        "    [bought, _] = buy.postings\n"
        f"    legs = [bought._replace(units=-bought.units), bought._replace(account={VANGUARD!r})]\n"
        "    return data.sorted([*entries, buy._replace(postings=legs)]), []\n"
    )
    plugged = 'option "insert_pythonpath" "TRUE"\nplugin "split_giver"\n' + BOOKS
    assert _add(_ledger(tmp_path, plugged), *SPLIT, date=DAY) == ""


def _bulk(date: str, title: str, *postings: str) -> dict[str, Any]:
    return _row(date, title, *((name, amount) for name, _, amount in (posting.partition(" ") for posting in postings)))


@pytest.mark.parametrize("partial", [False, True], ids=["all-or-nothing", "partial"])
def test_bulk_rows(tmp_path: Path, partial: bool) -> None:
    ledger = _ledger(tmp_path, BOOKS)
    source = tmp_path / "rows.json"
    args = ["--json", "--file", str(ledger), "add", "transactions", "--from", str(source), *["--partial"] * partial]
    split, food = _bulk(DAY, "Split", *SPLIT), _bulk("2025-07-01", "Food", "Expenses:Fees 5.00 USD", "Assets:Bank")
    undated = _bulk(DAY, "Split", f"{VANGUARD} -10 HOOL {{100.00 USD}}", f"{VANGUARD} 20 HOOL {{50.00 USD}}")

    for row, typed in (split, LOT), (undated, "{100.00 USD}"):
        ledger.write_text(BOOKS)
        source.write_text(json.dumps([food, row]))
        refused = _bea(tmp_path, *args)
        assert refused.returncode == 1, refused.stdout
        error = json.loads(refused.stderr)["error"]
        [detail] = [line for line in error["details"] if line.startswith("Row ")]
        assert detail.startswith(
            f'Row 2: Proposed append (not written): {HOLDS_NONE} "-10 HOOL {typed}" has no lot to split; {HELD} '
            f"{RECORD}'{SCHWAB} -10 HOOL {typed}' and '{SCHWAB} 20 HOOL {HALF}'."
        )
        assert ("Food" in ledger.read_text()) is partial

    # The row that brings the lot in, wherever it stands in the batch and on the split's own day.
    ledger.write_text(BOOKS)
    source.write_text(
        json.dumps([split, _bulk(DAY, "Move", SPLIT[0].replace(VANGUARD, SCHWAB), f"{VANGUARD} 10 HOOL {LOT}")])
    )
    assert _bea(tmp_path, *args).returncode == 0
    assert _held(ledger) == {"Vanguard": "20 at 50"}


IMPORTER = """\
import datetime
from decimal import Decimal
from beancount.core import amount, data, position


class Vanguard:
    name = "vanguard"

    def identify(self, filepath):
        return filepath.endswith("vanguard.txt")

    def account(self, filepath):
        return "Assets:Vanguard"

    def date(self, filepath):
        return datetime.date(2025, 8, 1)

    def filename(self, filepath):
        return None

    def extract(self, filepath, existing):
        meta = data.new_metadata(filepath, 1)
        legs = []
        for units, number in (("-10", "100.00"), ("20", "50.00")):
            cost = position.Cost(Decimal(number), "USD", datetime.date(2025, 2, 10), None)
            shares = amount.Amount(Decimal(units), "HOOL")
            legs.append(data.Posting("Assets:Vanguard", shares, cost, None, None, None))
        day = datetime.date(2025, 8, 1)
        return [data.Transaction(meta, day, "*", None, "Split", frozenset(), frozenset(), legs)]


CONFIG = [Vanguard()]
"""


def test_ask_text_and_an_imported_row(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS)
    text = _entry(DAY, "Split", *SPLIT)
    assert f"{SPLIT_LEAD} {HELD} {RIGHT}" in _said(lambda: appending.answer(ledger, text), ledger)

    (tmp_path / "imp.py").write_text(IMPORTER)
    (tmp_path / "vanguard.txt").write_text("split")
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "vanguard.txt")]
    applied = CliRunner().invoke(app, [*args, "--config", str(tmp_path / "imp.py"), "--apply"])

    assert applied.exit_code == 1, applied.stdout
    [row] = json.loads(applied.stderr)["error"]["result"]["rows"]
    assert row["status"] == "invalid"
    assert f"{SPLIT_LEAD} {HELD} {RIGHT}" in row["reason"]
    assert ledger.read_text() == BOOKS


def _asked(said: list[str]) -> list[tuple[str, str]]:
    """The batch rows a refusal asks for."""
    rows = []
    for line in said:
        if whole := re.search(
            rf"under the \w+ at ({PLACE}).* (?:in|from) (\S+): with .* Retarget that \w+ to (\S+) ", line
        ):
            rows.append((whole[1], f"{whole[2]}={whole[3]}"))
        elif legs := re.search(rf"Retarget its legs? at ((?:{PLACE}(?: and )?)+) with '([^']+)'", line):
            rows += [(at, legs[2]) for at in re.findall(PLACE, legs[1])]
        rows += re.findall(rf"The \w+ at ({PLACE}) [^:]* also gives up .*? add a row for it with '([^']+)'", line)
    return rows


MOVED = f"{SCHWAB}={VANGUARD}"
AT_SCHWAB = _entry(DAY, "Split", *_here(SCHWAB, *SPLIT))
SOLD = _entry("2025-09-01", "Sell", f"{SCHWAB} -10 HOOL {{}} @ 60.00 USD", "Assets:Bank 600.00 USD", GAINS)
PURCHASE = '2025-02-10 * "Buy HOOL"'


def test_the_update_of_the_report_names_the_split_it_leaves_behind(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS + AT_SCHWAB)
    update = ("update", "transaction", "--id", _at(ledger, PURCHASE), "--account", MOVED)
    left = (
        'This write takes the lot out from under the split at main.bean:17 "Split" dated 2025-08-01, which splits '
        f'"-10 HOOL {LOT}" in {SCHWAB}: with the transaction rewritten at main.bean:14 "Buy HOOL" dated 2025-02-10, '
        f"{SCHWAB} holds no HOOL on {DAY}, so that split has no lot to split. Retarget that split to {VANGUARD} "
        f"{BATCH}, or leave the rewritten transaction's leg in {SCHWAB}."
    )

    for options in (), ("--apply",):
        ran = _bea(tmp_path, "--file", str(ledger), *update, *options)
        assert ran.returncode == 1, ran.stdout
        assert left in " ".join(ran.stderr.replace(f"{tmp_path.resolve()}/", "").replace(f"{tmp_path}/", "").split())
    as_json = _bea(tmp_path, "--json", "--file", str(ledger), *update, "--apply")
    assert as_json.returncode == 1
    [detail] = json.loads(as_json.stderr)["error"]["details"]
    assert left in detail.replace(f"{tmp_path.resolve()}/", "").replace(f"{tmp_path}/", "")
    assert ledger.read_text() == BOOKS + AT_SCHWAB

    rows = tmp_path / "rows.csv"
    rows.write_text(f"id,account\nmain.bean:14,{MOVED}\nmain.bean:17,{MOVED}\n")
    ran = _bea(tmp_path, "--file", str(ledger), "update", "transactions", "--from", str(rows), "--apply")
    assert ran.returncode == 0, ran.stderr
    assert _held(ledger) == {"Vanguard": "20 at 50"}
    # What the report lost: ten of them cost 50.00 USD each since the split.
    assert _add(ledger, *_here(VANGUARD, f"{VANGUARD} -10 HOOL {{}} @ 60.00 USD"), "Assets:Bank 600 USD", GAINS) == ""
    assert "-100.00 USD" in _bea(tmp_path, "--file", str(ledger), "balance", GAINS).stdout


BOTH_AT_SCHWAB = _entry(
    DAY,
    "Split",
    *_here(SCHWAB, *SPLIT),
    f"{SCHWAB} -10 HOOL {{150.00 USD, 2025-03-10}}",
    f"{SCHWAB} 20 HOOL {{75.00 USD, 2025-03-10}}",
)
#: What follows the purchase, how many rows the refusal asks for, and what each account holds after them.
FOLLOWED: dict[str, tuple[str, int, dict[str, str]]] = {
    "split {}": (AT_SCHWAB.replace(LOT, "{}"), 1, {"Vanguard": "20 at 50"}),
    "split, then a sale": (AT_SCHWAB + SOLD, 2, {"Vanguard": "10 at 50"}),
    "split, then a transfer": (
        AT_SCHWAB + _entry("2025-09-01", "Move", f"{SCHWAB} -20 HOOL {HALF}", f"{FIDELITY} 20 HOOL {HALF}"),
        2,
        {"Fidelity": "20 at 50"},
    ),
    "split, then a transfer to the new account": (
        AT_SCHWAB + _entry("2025-09-01", "Move", f"{SCHWAB} -20 HOOL {HALF}", f"{VANGUARD} 20 HOOL {HALF}"),
        1,
        {"Vanguard": "20 at 50"},
    ),
    "two lots split, one of them moved": (MORE + BOTH_AT_SCHWAB, 2, {"Vanguard": "20 at 50", "Schwab": "20 at 75"}),
    "return of capital, then a sale": (
        _entry(DAY, "Return", *_here(SCHWAB, SPLIT[0], RETURNED, PAID)) + SOLD,
        2,
        {},
    ),
    "sold and bought back": (
        _entry(DAY, "Swap", *_here(SCHWAB, f"{SPLIT[0]} @ 60.00 USD", BACK, GAINS)),
        1,
        {"Vanguard": "10 at 60"},
    ),
    "ticker change, then a sale": (
        _entry(DAY, "Renamed", *_here(SCHWAB, SPLIT[0], RENAMED)) + SOLD.replace("HOOL", "GOOX"),
        2,
        {},
    ),
}


@pytest.mark.parametrize(("content", "rows", "held"), FOLLOWED.values(), ids=FOLLOWED)
def test_the_batch_asked_for_moves_the_purchase_and_what_followed_it(
    tmp_path: Path, content: str, rows: int, held: dict[str, str]
) -> None:
    ledger = _ledger(tmp_path, BOOKS + content)
    purchase = (_at(ledger, PURCHASE), MOVED)

    said = _updated(ledger, purchase)

    assert said, "accepted"
    assert _updated(ledger, purchase, apply=True) == said
    assert ledger.read_text() == BOOKS + content
    asked = _asked(said)
    assert len(asked) == rows, said
    assert _updated(ledger, purchase, *asked, apply=True) == []
    assert _held(ledger) == held


def test_a_batch_that_moves_the_sale_and_forgets_the_split(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS + AT_SCHWAB + SOLD)
    rows = [(_at(ledger, PURCHASE), MOVED), (_at(ledger, '2025-09-01 * "Sell"'), MOVED)]

    asked = _asked(_updated(ledger, *rows))

    assert set(asked) == {(_at(ledger, f'{DAY} * "Split"'), MOVED)}
    assert _updated(ledger, *rows, asked[0], apply=True) == []
    assert _held(ledger) == {"Vanguard": "10 at 50"}


def test_an_update_that_repairs_a_split_or_finds_it_broken_goes_through(tmp_path: Path) -> None:
    broken = BOOKS + _entry(DAY, "Split", *SPLIT)
    split = f'{DAY} * "Split"'

    ledger = _ledger(tmp_path, broken)
    assert _updated(ledger, (_at(ledger, split), f"{VANGUARD}={SCHWAB}"), apply=True) == []
    assert _held(ledger) == {"Schwab": "20 at 50"}
    ledger = _ledger(tmp_path, broken)
    assert _updated(ledger, (_at(ledger, PURCHASE), MOVED), apply=True) == []
    assert _held(ledger) == {"Vanguard": "20 at 50"}
    ledger = _ledger(tmp_path, broken)
    assert _updated(ledger, (_at(ledger, PURCHASE), f"Assets:Bank={FIDELITY}"), apply=True) == []


def test_a_transfer_dated_before_a_split_is_written_with_a_warning(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS + AT_SCHWAB)
    move = [f"{SCHWAB} -10 HOOL {LOT}", f"{VANGUARD} 10 HOOL {LOT}"]

    [warning] = adding.answer(ledger, "transaction", {"date": "2025-03-01", "narration": "Moved", "postings": move})[
        "warnings"
    ]

    assert f'which splits "-10 HOOL {LOT}" in {SCHWAB}: with the new transaction "Moved" dated 2025-03-01' in warning
    assert f"Retarget it to {VANGUARD}: " in warning


@pytest.mark.parametrize("postings", [SPLIT, _here(SCHWAB, *SPLIT)], ids=["refused", "written"])
def test_the_ledger_is_loaded_once(tmp_path: Path, postings: tuple[str, ...], monkeypatch: pytest.MonkeyPatch) -> None:
    ledger = _ledger(tmp_path, BOOKS)
    loads = []
    load = managed_load.load_file

    def counted(file: Path, *args: object, **options: object) -> object:
        loads.append(file)
        return load(file, *args, **options)

    monkeypatch.setattr(managed_load, "load_file", counted)
    _add(ledger, *postings, date=DAY)
    assert len(loads) <= 1
