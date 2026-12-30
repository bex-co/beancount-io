"""An entry that closes a short may open another in its place, however the closed one came (w1/794).

A naked call assigned into short stock was refused, `Assets:Stock holds no AAPL ... has no lot to sell`, where the call
had been split, renamed or moved, or where its sale named an earlier trade day. The check asks whether an entry closes
a short, and it had left such shorts out. What it left them out for stays refused: a sale of a lot held elsewhere
leaves a short too, which is no reason to give up more.
"""

from __future__ import annotations

import json
import random
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from beancount import loader
from beancount.core.data import Transaction
from beancount.core.inventory import Inventory

from bea_engine import protocol
from bea_engine.ledger import adding, appending
from tests.test_lot_named_where_none_is_held import _add, _ledger, _refused
from tests.test_uncosted_sale_refused import _bea

METHODS = ["STRICT", "FIFO", "LIFO", "HIFO"]
CASH, OPTIONS, STOCK = "Assets:Cash", "Assets:RH:Options", "Assets:RH:Stock"
THERE, STOCK_THERE = "Assets:IB:Options", "Assets:IB:Stock"
GAINS = "Income:Gains"
OPENS = """option "operating_currency" "USD"
2026-01-01 open Assets:Cash
2026-01-01 open Assets:RH:Options
2026-01-01 open Assets:RH:Stock
2026-01-01 open Assets:IB:Options
2026-01-01 open Assets:IB:Stock
2026-01-01 open Liabilities:Margin
2026-01-01 open Income:Gains
2026-01-01 open Expenses:Fees
2026-01-01 open Equity:Opening
"""
DAY = "2026-06-05"


def _entry(date: str, *postings: str) -> str:
    return f'\n{date} * "Entry"\n' + "".join(f"  {posting}\n" for posting in postings)


def _lots(ledger: Path) -> dict[str, str]:
    """What each account holds at cost, checking that the ledger loads."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert not errors, errors
    held: dict[str, Inventory] = {}
    for entry in entries:
        for leg in entry.postings if isinstance(entry, Transaction) else ():
            if leg.cost is not None:
                held.setdefault(leg.account.removeprefix("Assets:"), Inventory()).add_position(leg)
    return {
        name: ", ".join(sorted(f"{lot.units.number:f} {lot.units.currency} {lot.cost.number:f}" for lot in lots))
        for name, lots in held.items()
        if not lots.is_empty()
    }


LOT, HALF = "{126.00 USD, 2026-04-22}", "{63.00 USD, 2026-04-22}"
SOLD = _entry("2026-04-22", f"{CASH} 504.00 USD", f"{OPTIONS} -4 CALL140 {{126.00 USD}}")
SOLD_EARLIER = _entry("2026-04-23", f"{CASH} 504.00 USD", f"{OPTIONS} -4 CALL140 {LOT}")
SPLIT = (f"{OPTIONS} 4 CALL140 {LOT}", f"{OPTIONS} -8 CALL70 {HALF}")
RENAMED = (f"{OPTIONS} 8 CALL70 {HALF}", f"{OPTIONS} -8 CALLX {HALF}")
MOVED = (f"{OPTIONS} 8 CALL70 {HALF}", f"{THERE} -8 CALL70 {HALF}")
ASSIGNED = (f"{CASH} 56000.00 USD", f"{OPTIONS} 8 CALL70 {{63.00 USD}}", f"{STOCK} -800 AAPL {{70.63 USD}}")
UNSPLIT = (f"{CASH} 56000.00 USD", f"{OPTIONS} 4 CALL140 {{126.00 USD}}", f"{STOCK} -400 AAPL {{141.26 USD}}")
ROLLED = _entry("2026-05-10", f"{OPTIONS} 4 CALL140 {LOT}", f"{OPTIONS} -4 CALL145 {{150.00 USD}}", f"{CASH} 96.00 USD")
FEE_IN_COST = _entry(
    "2026-05-10", f"{OPTIONS} 4 CALL140 {LOT} @ 50.00 USD", f"{OPTIONS} -4 CALL145 {{149.35 USD}} @ 150.00 USD",
    f"{CASH} 397.40 USD", GAINS,
)  # fmt: skip
SPREAD = _entry(
    "2026-04-23", f"{OPTIONS} -1 CALL140 {{100.00 USD, 2026-04-22}}",
    f"{OPTIONS} 1 CALL130 {{250.00 USD, 2026-04-22}}", f"{CASH} -150.00 USD",
)  # fmt: skip
SPLIT_ONCE, TWICE = SOLD + _entry("2026-05-19", *SPLIT), _entry("2026-05-20", *RENAMED)
SHORT_AAPL = _entry("2026-05-25", *ASSIGNED[:1], f"{OPTIONS} 8 CALL70 {HALF}", ASSIGNED[2])
SHORT_LOT = "{70.63 USD, 2026-05-25}"
FINAL = {"RH:Stock": "-800 AAPL 70.63"}

#: What was refused: the ledger, the entry, and the lots that are left.
IN_PLACE: dict[str, tuple[str, tuple[str, ...], dict[str, str]]] = {
    "split": (SPLIT_ONCE, ASSIGNED, FINAL),
    "split, {}": (SPLIT_ONCE, (ASSIGNED[0], f"{OPTIONS} 8 CALL70 {{}}", ASSIGNED[2]), FINAL),
    "split, the lot's date": (SPLIT_ONCE, (ASSIGNED[0], f"{OPTIONS} 8 CALL70 {HALF}", ASSIGNED[2]), FINAL),
    "split, a part": (
        SPLIT_ONCE,
        (f"{CASH} 28000.00 USD", f"{OPTIONS} 4 CALL70 {{}}", f"{STOCK} -400 AAPL {{70.63 USD}}"),
        {"RH:Options": "-4 CALL70 63.00", "RH:Stock": "-400 AAPL 70.63"},
    ),
    "split, a fee": (SPLIT_ONCE, (f"{CASH} 55995.00 USD", *ASSIGNED[1:], "Expenses:Fees 5.00 USD"), FINAL),
    "split, on margin": (SPLIT_ONCE, ("Liabilities:Margin 56000.00 USD", *ASSIGNED[1:]), FINAL),
    "split, the shares' trade day": (
        SPLIT_ONCE, (*ASSIGNED[:2], f"{STOCK} -800 AAPL {{70.63 USD, 2026-06-04}}"), FINAL,
    ),
    "reverse split": (
        SOLD + _entry("2026-05-19", SPLIT[0], f"{OPTIONS} -2 CALL280 {{252.00 USD, 2026-04-22}}"),
        (ASSIGNED[0], f"{OPTIONS} 2 CALL280 {{}}", f"{STOCK} -200 AAPL {{282.52 USD}}"),
        {"RH:Stock": "-200 AAPL 282.52"},
    ),
    "split, renamed": (SPLIT_ONCE + TWICE, (ASSIGNED[0], f"{OPTIONS} 8 CALLX {{}}", ASSIGNED[2]), FINAL),
    "split, moved": (
        SPLIT_ONCE + _entry("2026-05-20", *MOVED),
        (ASSIGNED[0], f"{THERE} 8 CALL70 {{}}", f"{STOCK_THERE} -800 AAPL {{70.63 USD}}"),
        {"IB:Stock": "-800 AAPL 70.63"},
    ),
    "earlier trade day": (SOLD_EARLIER, UNSPLIT, {"RH:Stock": "-400 AAPL 141.26"}),
    "earlier trade day, its price": (
        SOLD_EARLIER.replace(LOT, f"{LOT} @ 126.00 USD"), UNSPLIT, {"RH:Stock": "-400 AAPL 141.26"},
    ),
    "earlier trade day, split": (SOLD_EARLIER + _entry("2026-05-19", *SPLIT), ASSIGNED, FINAL),
    "leg of a debit spread": (
        SPREAD,
        (f"{CASH} 14000.00 USD", f"{OPTIONS} 1 CALL140 {{}}", f"{STOCK} -100 AAPL {{141.00 USD}}"),
        {"RH:Options": "1 CALL130 250.00", "RH:Stock": "-100 AAPL 141.00"},
    ),
    "rolled for cash": (
        SOLD + ROLLED,
        (f"{CASH} 58000.00 USD", f"{OPTIONS} 4 CALL145 {{}}", f"{STOCK} -400 AAPL {{146.50 USD}}"),
        {"RH:Stock": "-400 AAPL 146.50"},
    ),
    "rolled, the fee in its cost": (
        SOLD + FEE_IN_COST,
        (f"{CASH} 58000.00 USD", f"{OPTIONS} 4 CALL145 {{}}", f"{STOCK} -400 AAPL {{146.4935 USD}}"),
        {"RH:Stock": "-400 AAPL 146.4935"},
    ),
    "into another contract, no cash": (
        SPLIT_ONCE, (f"{OPTIONS} 8 CALL70 {{}}", f"{OPTIONS} -8 CALL75 {{63.00 USD}}"),
        {"RH:Options": "-8 CALL75 63.00"},
    ),
    "a roll that names its trade day": (
        SPLIT_ONCE,
        (
            f"{OPTIONS} 8 CALL70 {HALF} @ 12.50 USD", f"{OPTIONS} -8 CALL75 {{25.00 USD, 2026-06-04}}",
            f"{CASH} 100.00 USD", GAINS,
        ),
        {"RH:Options": "-8 CALL75 25.00"},
    ),
    "short shares moved": (
        SPLIT_ONCE + SHORT_AAPL, (f"{STOCK} 800 AAPL {{}}", f"{STOCK_THERE} -800 AAPL {SHORT_LOT}"),
        {"IB:Stock": "-800 AAPL 70.63"},
    ),
    "short shares split": (
        SPLIT_ONCE + SHORT_AAPL,
        (f"{STOCK} 800 AAPL {SHORT_LOT}", f"{STOCK} -1600 AAPL {{35.315 USD, 2026-05-25}}"),
        {"RH:Stock": "-1600 AAPL 35.315"},
    ),
    "short shares renamed": (
        SPLIT_ONCE + SHORT_AAPL, (f"{STOCK} 800 AAPL {SHORT_LOT}", f"{STOCK} -800 AAPX {SHORT_LOT}"),
        {"RH:Stock": "-800 AAPX 70.63"},
    ),
}  # fmt: skip


@pytest.mark.parametrize("method", METHODS)
@pytest.mark.parametrize(("before", "postings", "left"), IN_PLACE.values(), ids=IN_PLACE)
def test_an_entry_that_closes_a_short_opens_another(
    tmp_path: Path, before: str, postings: tuple[str, ...], left: dict[str, str], method: str
) -> None:
    ledger = _ledger(tmp_path, f'option "booking_method" "{method}"\n{OPENS}{before}')

    assert _add(ledger, *postings, date=DAY) == ""

    assert _lots(ledger) == left


def test_the_commands_of_the_report_in_text_and_json(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, OPENS + SPLIT_ONCE)
    legs = [part for posting in ASSIGNED for part in ("-p", posting)]
    command = ("--file", str(ledger), "--no-input", "add", "transaction", "ASSN 8 AAPL 70C", "--date", DAY, *legs)

    done = _bea(tmp_path, *command)
    assert (done.returncode, done.stderr) == (0, "")
    assert _lots(ledger) == FINAL

    _ledger(tmp_path, OPENS + SOLD_EARLIER)
    legs = [part for posting in UNSPLIT for part in ("-p", posting)]
    done = _bea(tmp_path, "--json", *command[:4], "transaction", "ASSN 4 AAPL 140C", "--date", DAY, *legs)
    assert done.returncode == 0, done.stdout
    assert json.loads(done.stdout)["data"]["warnings"] == []
    assert _lots(ledger) == {"RH:Stock": "-400 AAPL 141.26"}


NO_AAPL = f'Assets:RH:Stock holds no AAPL on {DAY}, so "-800 AAPL'
HELD_THERE = _entry("2026-03-20", f"{STOCK_THERE} 800 AAPL {{74.00 USD}}", CASH)
SHARES = "{74.00 USD, 2026-03-20}"
#: Entries that close a split short, or seem to, and name a lot that is not held.
NOT_IN_PLACE: dict[str, tuple[str, tuple[str, ...], str]] = {
    "covered call, the shares elsewhere": (
        SPLIT_ONCE + HELD_THERE, (*ASSIGNED[:2], f"{STOCK} -800 AAPL {SHARES} @ 70.63 USD", GAINS), NO_AAPL,
    ),
    "covered call, no shares": (SPLIT_ONCE, (*ASSIGNED[:2], f"{STOCK} -800 AAPL {SHARES} @ 70.63 USD", GAINS), NO_AAPL),
    "covered call, no price": (SPLIT_ONCE, (*ASSIGNED[:2], f"{STOCK} -800 AAPL {SHARES}", GAINS), NO_AAPL),
    "covered call, no price, shares newer than the call": (
        SPLIT_ONCE, (*ASSIGNED[:2], f"{STOCK} -800 AAPL {{74.00 USD, 2026-05-20}}", GAINS), NO_AAPL,
    ),
    "bought back, the shares sold elsewhere": (
        SPLIT_ONCE + HELD_THERE.replace("03-20", "05-20").replace("74.00 USD", '74.00 USD, "first"'),
        (
            f"{CASH} 56400.00 USD", f"{OPTIONS} 8 CALL70 {{}} @ 12.50 USD",
            f"{STOCK} -800 AAPL {{74.00 USD, 2026-05-20}}", GAINS,
        ),
        NO_AAPL,
    ),
    "bought back, shares older than the call": (
        SPLIT_ONCE,
        (f"{CASH} 56400.00 USD", f"{OPTIONS} 8 CALL70 {{}} @ 12.50 USD", f"{STOCK} -800 AAPL {SHARES}", GAINS),
        NO_AAPL,
    ),
    "bought back at its cost, so the gain is the shares'": (
        SPLIT_ONCE,
        (
            f"{CASH} 56000.00 USD", f"{OPTIONS} 8 CALL70 {HALF} @ 63.00 USD",
            f"{STOCK} -800 AAPL {{74.00 USD, 2026-05-20}}", GAINS,
        ),
        NO_AAPL,
    ),
    "more of the call sold, and nothing closed": (
        SPLIT_ONCE,
        (f"{CASH} 59704.00 USD", f"{OPTIONS} -8 CALL70 {HALF}", f"{STOCK} -800 AAPL {{74.00 USD, 2026-05-20}}"),
        NO_AAPL,
    ),
    "another strike": (SPLIT_ONCE, (ASSIGNED[0], f"{OPTIONS} 8 CALL75 {HALF}", ASSIGNED[2]), NO_AAPL),
    "another broker": (SPLIT_ONCE, (ASSIGNED[0], f"{THERE} 8 CALL70 {HALF}", ASSIGNED[2]), NO_AAPL),
    "the split left out": (SOLD, (ASSIGNED[0], f"{OPTIONS} 8 CALL70 {HALF}", ASSIGNED[2]), NO_AAPL),
    "assigned already": (
        SOLD_EARLIER + _entry("2026-05-25", *UNSPLIT), (UNSPLIT[0], f"{OPTIONS} 4 CALL140 {LOT}", UNSPLIT[2]),
        f'Assets:RH:Stock holds no AAPL on {DAY}, so "-400 AAPL',
    ),
    "renamed into another account": (
        SPLIT_ONCE, (f"{OPTIONS} 8 CALL70 {HALF}", f"{THERE} -8 CALLX {HALF}"),
        f'Assets:IB:Options holds no CALLX on {DAY}, so "-8 CALLX {HALF}" has no lot to give up',
    ),
    "renamed into another account, for a fee": (
        SPLIT_ONCE,
        (f"{OPTIONS} 8 CALL70 {HALF}", f"{THERE} -8 CALLX {{62.50 USD, 2026-04-22}}", "Expenses:Fees -4.00 USD"),
        f'Assets:IB:Options holds no CALLX on {DAY}, so "-8 CALLX {{62.50 USD, 2026-04-22}}" has no lot to',
    ),
}  # fmt: skip


@pytest.mark.parametrize(("before", "postings", "lead"), NOT_IN_PLACE.values(), ids=NOT_IN_PLACE)
def test_what_names_a_lot_or_closes_no_short_is_refused(
    tmp_path: Path, before: str, postings: tuple[str, ...], lead: str
) -> None:
    assert lead in _refused(_ledger(tmp_path, OPENS + before), *postings, date=DAY)


HELD = _entry("2026-02-10", f"{THERE} 4 CALL140 {{126.00 USD}}", CASH)
BOUGHT = "{126.00 USD, 2026-02-10}"
SOLD_AT_A_GAIN = _entry("2026-04-01", f"{OPTIONS} -4 CALL140 {BOUGHT} @ 150.00 USD", f"{CASH} 600.00 USD", GAINS)
SOLD_AT_COST = _entry("2026-04-01", f"{OPTIONS} -4 CALL140 {BOUGHT}", f"{CASH} 504.00 USD")
MOVED_AWAY = _entry("2026-04-01", f"{OPTIONS} -4 CALL140 {BOUGHT}", f"{THERE} 4 CALL140 {BOUGHT}")
RESTATED = _entry(
    "2026-04-01",
    f"{OPTIONS} -4 CALL140 {BOUGHT}",
    f"{OPTIONS} 4 CALL140 {{120.00 USD, 2026-02-10}}",
    f"{CASH} 24.00 USD",
)
ON_TO_STOCK = (f"{OPTIONS} 4 CALL140 {BOUGHT}", f"{STOCK} -4 CALL140 {BOUGHT}")
MORE = (f"{OPTIONS} -2 CALL140 {BOUGHT}", f"{CASH} 252.00 USD")


@pytest.mark.parametrize(
    ("before", "postings"),
    [
        (HELD + SOLD_AT_A_GAIN, ON_TO_STOCK),
        (SOLD_AT_A_GAIN, ON_TO_STOCK),
        (HELD + SOLD_AT_COST, ON_TO_STOCK),
        (HELD + MOVED_AWAY, ON_TO_STOCK),
        (MOVED_AWAY, ON_TO_STOCK),
        (HELD + SOLD_AT_A_GAIN, MORE),
        (HELD + SOLD_AT_COST, MORE),
        (HELD + SOLD_AT_A_GAIN, (f"{OPTIONS} -2 CALL140 {BOUGHT}", f"{OPTIONS} 2 CALLX {BOUGHT}")),
        (HELD + SOLD_AT_COST, (UNSPLIT[0], f"{OPTIONS} 4 CALL140 {BOUGHT}", UNSPLIT[2])),
    ],
    ids=[
        "gain, lot elsewhere", "gain, no lot", "at cost, lot elsewhere", "moved, lot elsewhere", "moved, no lot",
        "gain, then more", "at cost, then more", "gain, then renamed", "at cost, lot elsewhere, then assigned",
    ],
)  # fmt: skip
def test_the_short_that_a_mistake_left_is_no_reason_for_another(
    tmp_path: Path, before: str, postings: tuple[str, ...]
) -> None:
    ledger = _ledger(tmp_path, OPENS + before)

    assert f" on {DAY}, so " in _refused(ledger, *postings, date=DAY)


def test_a_short_that_was_restated_for_cash_where_none_was_held_is_a_mistake_too(tmp_path: Path) -> None:
    # A return of capital has cash beside it, and yet sells nothing.
    ledger = _ledger(tmp_path, OPENS + RESTATED)

    assert "holds no CALL140" in _refused(ledger, *ON_TO_STOCK, date=DAY)


def _row(date: str, narration: str, *postings: str) -> dict[str, Any]:
    legs = [dict(zip(("account", "amount"), posting.split(" ", 1), strict=False)) for posting in postings]
    return {"date": date, "narration": narration, "postings": legs}


SPLIT_DAY = "2026-05-19"
DATED_ASSIGNMENT = (ASSIGNED[0], f"{OPTIONS} 8 CALL70 {HALF}", ASSIGNED[2])
ROLLED_OPEN = (
    f"{OPTIONS} 8 CALL70 {{}} @ 12.50 USD", f"{OPTIONS} -8 CALL75 {{25.00 USD}}", f"{CASH} 100.00 USD", GAINS,
)  # fmt: skip
#: Rows that pass a short on in one day, on a ledger that has sold the call.
DAYS = {
    "split and assigned": ((SPLIT, DATED_ASSIGNMENT), FINAL),
    "split and rolled, {}": (
        (SPLIT, ROLLED_OPEN), {"RH:Options": "-8 CALL75 25.00"},
    ),
    "split and renamed": ((SPLIT, RENAMED), {"RH:Options": "-8 CALLX 63.00"}),
    "split and moved": ((SPLIT, MOVED), {"IB:Options": "-8 CALL70 63.00"}),
    "split, renamed and assigned": (
        (SPLIT, RENAMED, (ASSIGNED[0], f"{OPTIONS} 8 CALLX {HALF}", ASSIGNED[2])), FINAL,
    ),
}  # fmt: skip


@pytest.mark.parametrize("partial", [False, True], ids=["whole", "partial"])
@pytest.mark.parametrize("newest_first", [False, True], ids=["oldest first", "newest first"])
@pytest.mark.parametrize(("rows", "left"), DAYS.values(), ids=DAYS)
def test_a_batch_passes_a_short_on_in_one_day(
    tmp_path: Path, rows: tuple[tuple[str, ...], ...], left: dict[str, str], newest_first: bool, partial: bool
) -> None:
    """The row that the split makes right was read ahead of it, and called wrong in every order."""
    ledger = _ledger(tmp_path, OPENS + SOLD)
    listed = [_row(SPLIT_DAY, str(number), *postings) for number, postings in enumerate(rows)]

    done = adding.answer(ledger, "transactions", {"rows": listed[::-1] if newest_first else listed, "partial": partial})

    assert (done["written"], done.get("rejected") or []) == (len(rows), [])
    assert _lots(ledger) == left


def test_a_batch_rolls_a_split_call_into_more_of_a_short(tmp_path: Path) -> None:
    more = _entry("2026-05-01", f"{CASH} 40.00 USD", f"{OPTIONS} -2 CALL75 {{20.00 USD}}")
    rows = [_row(SPLIT_DAY, "Split", *SPLIT), _row(SPLIT_DAY, "Rolled", *ROLLED_OPEN)]
    for listed in (rows, rows[::-1]):
        ledger = _ledger(tmp_path, OPENS + SOLD + more)
        assert adding.answer(ledger, "transactions", {"rows": listed})["written"] == 2
        assert _lots(ledger) == {"RH:Options": "-2 CALL75 20.00, -8 CALL75 25.00"}


def test_a_row_that_closes_nothing_is_refused_beside_the_split(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, OPENS + SOLD)
    wrong = (ASSIGNED[0], f"{OPTIONS} 8 CALL75 {HALF}", ASSIGNED[2])
    rows = [_row(SPLIT_DAY, "Split", *SPLIT), _row(SPLIT_DAY, "Assigned", *wrong)]

    with pytest.raises(protocol.LedgerError) as refused:
        adding.answer(ledger, "transactions", {"rows": rows})

    said = " ".join(map(str, refused.value.details or []))
    assert f'Row 2: Proposed append (not written): Assets:RH:Stock holds no AAPL on {SPLIT_DAY}, so "-800 AAPL' in said
    assert "Row 1: " not in said
    assert ledger.read_text() == OPENS + SOLD


def test_the_short_that_a_row_opens_lets_no_other_row_name_a_lot(tmp_path: Path) -> None:
    """A batch refuses what the same entries are refused for one by one."""
    ledger = _ledger(tmp_path, OPENS + SPLIT_ONCE)
    sold = (f"{STOCK} -800 AAPL {SHARES}", f"{CASH} 59200.00 USD")
    rows = [_row(DAY, "Assigned", *ASSIGNED), _row(DAY, "Sold", *sold)]

    with pytest.raises(protocol.LedgerError) as refused:
        adding.answer(ledger, "transactions", {"rows": rows})

    said = " ".join(map(str, refused.value.details or []))
    assert f"Row 2: Proposed append (not written): {NO_AAPL}" in said
    assert "Row 1: " not in said
    assert _add(ledger, *ASSIGNED, date=DAY) == ""
    assert NO_AAPL in _refused(ledger, *sold, date=DAY)


def test_a_dated_first_sale_is_refused_with_the_row_that_closes_it(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, OPENS)
    rows = [
        _row("2026-04-23", "Sold", f"{CASH} 504.00 USD", f"{OPTIONS} -4 CALL140 {LOT}"),
        _row(DAY, "Assigned", *UNSPLIT),
    ]

    with pytest.raises(protocol.LedgerError) as refused:
        adding.answer(ledger, "transactions", {"rows": rows})

    said = " ".join(map(str, refused.value.details or []))
    assert 'Row 1: Proposed append (not written): Assets:RH:Options holds no CALL140 on 2026-04-23, so "-4' in said
    assert "Row 2: " not in said


@pytest.mark.parametrize("split_first", [True, False], ids=["included first", "included last"])
def test_a_split_in_an_included_file(tmp_path: Path, split_first: bool) -> None:
    (tmp_path / "options.bean").write_text(_entry(SPLIT_DAY, *SPLIT))
    include = 'include "options.bean"\n'
    ledger = _ledger(tmp_path, include + OPENS + SOLD if split_first else f"{OPENS}{SOLD}\n{include}")

    assert _add(ledger, *ASSIGNED, date=DAY, into=tmp_path / "options.bean") == ""
    assert _lots(ledger) == FINAL


def test_a_plugin_that_makes_the_entries_anew_or_copies_them(tmp_path: Path) -> None:
    (tmp_path / "again.py").write_text(
        "from beancount.core import data\n"
        "__plugins__ = ['anew', 'copied']\n"
        "def anew(entries, options):\n"
        "    return [e._replace(tags=e.tags | {'x'}) if isinstance(e, data.Transaction) else e for e in entries], []\n"
        "def copied(entries, options):\n"
        "    there = lambda leg: leg._replace(account=leg.account.replace('RH', 'IB'))\n"
        "    copies = [e._replace(postings=[there(leg) for leg in e.postings]) for e in data.filter_txns(entries)]\n"
        "    return data.sorted([*entries, *copies]), []\n"
    )
    ledger = _ledger(tmp_path, f'option "insert_pythonpath" "TRUE"\nplugin "again"\n{OPENS}{SPLIT_ONCE}')

    assert NO_AAPL in _refused(ledger, ASSIGNED[0], f"{OPTIONS} 8 CALL75 {HALF}", ASSIGNED[2], date=DAY)
    assert _add(ledger, *ASSIGNED, date=DAY) == ""


def test_an_account_for_each_commodity(tmp_path: Path) -> None:
    opens = "".join(f"2026-01-01 open Assets:RH:{name}\n" for name in ("ABC", "ABD", "ABE"))
    lot = "{50.00 USD, 2026-04-22}"
    sold = _entry("2026-04-22", f"{CASH} 500.00 USD", "Assets:RH:ABC -10 ABC {50.00 USD}")
    renamed = _entry("2026-05-01", f"Assets:RH:ABC 10 ABC {lot}", f"Assets:RH:ABD -10 ABD {lot}")
    ledger = _ledger(tmp_path, OPENS + opens + sold + renamed)

    assert "holds no ABE" in _refused(ledger, f"Assets:RH:ABD 10 ABD {lot}", f"{STOCK} -10 ABE {lot}", date=DAY)
    assert _add(ledger, f"Assets:RH:ABD 10 ABD {lot}", f"Assets:RH:ABE -10 ABE {lot}", date=DAY) == ""


def test_text_that_the_engine_appends(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, OPENS + SPLIT_ONCE)

    appending.answer(ledger, _entry(DAY, *ASSIGNED))

    assert _lots(ledger) == FINAL


def _history(seed: int) -> tuple[list[tuple[str, tuple[str, ...]]], dict[str, str]]:
    """A short that is sold, then split, renamed, moved and rolled at random, and assigned into one of shares that goes
    on in the same way: its entries, and what is left."""
    chance = random.Random(seed)
    day, account, name, units, cost = 1, OPTIONS, "CALL0", 8, Decimal(chance.randint(2, 90) * 16)
    dated = "2026-03-01"
    entries = [("2026-03-02", (f"{CASH} {units * cost} USD", f"{account} -{units} {name} {{{cost} USD, {dated}}}"))]
    assigned = chance.randint(2, 5)
    for step in range(1, 8):
        day += chance.choice([0, 1, 3]) + (step == 1)
        date = f"2026-03-{day:02d}"
        closed = f"{account} {units} {name} {{{cost:f} USD, {dated}}}"
        cash: tuple[str, ...] = ()
        kind = "assigned" if step == assigned else chance.choice(["split", "renamed", "moved", "rolled"])
        if kind == "split":
            units, cost, name = units * 2, cost / 2, f"{name[:4]}{step}"
        elif kind == "renamed":
            name = f"{name[:4]}{step}"
        elif kind == "moved":
            account = account.replace("RH", "XX").replace("IB", "RH").replace("XX", "IB")
        elif kind == "rolled":
            name, dated, cash = f"{name[:4]}{step}", date, (f"{CASH} {units * 3} USD",)
            cost += 3
        else:
            strike, held = chance.randint(5, 90), units * cost
            units, account, name, dated = units * 100, account.replace("Options", "Stock"), "SHRS", date
            cost, cash = strike + held / units, (f"{CASH} {units * strike} USD",)
        opened = f"{account} -{units} {name} {{{cost:f} USD, {dated}}}"
        entries.append((date, (closed, opened, *cash)))
    return entries, {account.removeprefix("Assets:"): f"-{units} {name} {cost:f}"}


@pytest.mark.parametrize("seed", range(12))
def test_a_short_passed_on_many_times(tmp_path: Path, seed: int) -> None:
    (first, *others), left = _history(seed)
    ledger = _ledger(tmp_path, OPENS + _entry(first[0], *first[1]))
    for date, postings in others:
        assert _add(ledger, *postings, date=date) == ""
    assert _lots(ledger) == left

    rows = [_row(date, "Entry", *postings) for date, postings in others]
    for listed in (rows, rows[::-1]):
        _ledger(tmp_path, OPENS + _entry(first[0], *first[1]))
        assert adding.answer(ledger, "transactions", {"rows": listed})["written"] == len(rows)
        assert _lots(ledger) == left
