"""A sale or a transfer that names a lot its account does not hold is refused, and told where the lot is (w1/735).

The coin was at Coinbase and the sale was typed against Kraken. With `{}` it was refused (w1/550). With the lot
written out Beancount opened a short at Kraken instead: `bea check` passed, 1,000.00 USD of gain was booked, the lot
stayed whole at Coinbase and `report capital-gains` said "No sales." A purchase moved to another wallet by
`bea update`, with its sale left behind, ended the same way.
"""

from __future__ import annotations

import json
import re
import shlex
from collections.abc import Callable
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from beancount import loader
from beancount.core.data import Transaction
from beancount.core.inventory import Inventory
from typer.testing import CliRunner

from bea_engine import protocol
from bea_engine.ledger import adding, appending, updating
from cli.main import app
from tests.test_uncosted_sale_refused import _bea

OPENS = """option "operating_currency" "USD"
2026-01-01 open Assets:Bank USD
2026-01-01 open Assets:Coinbase
2026-01-01 open Assets:Kraken
2026-01-01 open Assets:Ledger
2026-01-01 open Liabilities:Friend
2026-01-01 open Income:Gains
2026-01-01 open Expenses:Fees
2026-01-01 open Equity:Opening
"""
BUY = '\n2026-01-10 * "Buy BTC"\n  Assets:Coinbase  0.10 BTC {60000.00 USD}\n  Assets:Bank  -6000.00 USD\n'
BOOKS = OPENS + BUY
LOT = "{60000.00 USD, 2026-01-10}"
SOLD = f"-0.05 BTC {LOT} @ 80000.00 USD"
CASH, GAINS = "Assets:Bank 4000.00 USD", "Income:Gains"
SELL = f'\n2026-08-01 * "Sell"\n  Assets:Coinbase  {SOLD}\n  Assets:Bank  4000.00 USD\n  Income:Gains\n'
MOVE = f'\n2026-03-01 * "Move"\n  Assets:Coinbase  -0.05 BTC {LOT}\n  Assets:Kraken  0.05 BTC {LOT}\n'
SHORT = '\n2026-02-01 * "Short"\n  Assets:Kraken  -0.05 BTC {70000.00 USD} @ 70000.00 USD\n  Assets:Bank  3500.00 USD\n'
TITLE = "A posting gives up a lot its account does not hold; nothing was written."
HOLDS_NONE = "Assets:Kraken holds no BTC on 2026-08-01, so"
LEAD = f'{HOLDS_NONE} "-0.05 BTC {LOT}" has no lot to sell'
HELD = f"BTC is held at a cost in USD in Assets:Coinbase: 0.10 BTC {LOT}."
FROM_COINBASE = f"To sell from Assets:Coinbase, name it in the leg: 'Assets:Coinbase {SOLD}'."
ON_PURPOSE = (
    "To open a short in Assets:Kraken on purpose, state its cost and leave out Income:Gains, since opening a short "
    "books no gain: 'Assets:Kraken -0.05 BTC {80000.00 USD} @ 80000.00 USD'."
)
WHOLE_LEDGER = {"Assets:Coinbase": Decimal("0.10")}

IMPORTER = """\
import datetime
from decimal import Decimal
from beancount.core import amount, data, position


class Kraken:
    name = "kraken"

    def identify(self, filepath):
        return filepath.endswith("kraken.txt")

    def account(self, filepath):
        return "Assets:Kraken"

    def date(self, filepath):
        return datetime.date(2026, 8, 1)

    def filename(self, filepath):
        return None

    def extract(self, filepath, existing):
        usd = lambda number: amount.Amount(Decimal(number), "USD")
        cost = position.Cost(Decimal("60000.00"), "USD", datetime.date(2026, 1, 10), None)
        meta = data.new_metadata(filepath, 1)
        return [data.Transaction(meta, datetime.date(2026, 8, 1), "*", None, "Sell", frozenset(), frozenset(), [
            data.Posting("Assets:Kraken", amount.Amount(Decimal("-0.05"), "BTC"), cost, usd("80000.00"), None, None),
            data.Posting("Assets:Bank", usd("4000.00"), None, None, None, None),
            data.Posting("Income:Gains", usd("-1000.00"), None, None, None, None),
        ])]


CONFIG = [Kraken()]
"""


def _ledger(tmp_path: Path, content: str = BOOKS) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(content)
    return ledger


def _said(call: Callable[[], dict[str, Any]], ledger: Path) -> str:
    """What a refusal says, in one line with the ledger's folder left out, or "" for a write."""
    try:
        call()
    except protocol.EngineError as error:
        text = " ".join([str(error), *(str(line) for line in error.details or [])])
        return " ".join(text.replace(f"{ledger.parent.resolve()}/", "").replace(f"{ledger.parent}/", "").split())
    return ""


def _add(ledger: Path, *postings: str, date: str = "2026-08-01", **options: Any) -> str:
    request = {"date": date, "narration": "Entry", "postings": list(postings)}
    return _said(lambda: adding.answer(ledger, "transaction", request, **options), ledger)


def _refused(ledger: Path, *postings: str, date: str = "2026-08-01", **options: Any) -> str:
    """The refusal of a write that must change nothing."""
    before = ledger.read_text()
    said = _add(ledger, *postings, date=date, **options)
    assert said, "written"
    assert ledger.read_text() == before
    return said


def _coins(ledger: Path) -> dict[str, Decimal]:
    """The BTC each account holds, checking that the ledger loads."""
    entries, errors, _ = loader.load_file(str(ledger))
    assert not errors, errors
    held: dict[str, Inventory] = {}
    for entry in entries:
        for posting in entry.postings if isinstance(entry, Transaction) else ():
            if posting.units.currency == "BTC":
                held.setdefault(posting.account, Inventory()).add_position(posting)
    return {name: sum(lot.units.number for lot in lots) for name, lots in held.items() if not lots.is_empty()}


def _forms(said: str, lead: str) -> list[str]:
    """The postings an advice quotes after `lead`."""
    quoted = re.match(r"(?:(?:, | and )?'(?:[^']|'\"'\"')*')+", said.split(lead, 1)[1])
    assert quoted is not None, said
    return [part for part in shlex.split(re.sub(r"'(?:, | and )'", "' '", quoted[0]))]


def _row(date: str, narration: str, *postings: tuple[str, str]) -> dict[str, Any]:
    legs = [{"account": name, "amount": amount} if amount else {"account": name} for name, amount in postings]
    return {"date": date, "narration": narration, "postings": legs}


SALE_ROW = _row("2026-08-01", "Sell", ("Assets:Kraken", SOLD), ("Assets:Bank", "4000.00 USD"), ("Income:Gains", ""))
MOVE_ROW = _row("2026-03-01", "Move", ("Assets:Coinbase", f"-0.05 BTC {LOT}"), ("Assets:Kraken", f"0.05 BTC {LOT}"))
FOOD_ROW = _row("2026-02-01", "Food", ("Expenses:Fees", "5.00 USD"), ("Assets:Bank", ""))


def test_the_commands_of_the_report_in_text_and_json(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    sale = ["--date", "2026-08-01", "-p", f"Assets:Kraken {SOLD}", "-p", CASH, "-p", GAINS]
    move = ["--date", "2026-08-01", "-p", f"Assets:Kraken -0.05 BTC {LOT}", "-p", f"Assets:Ledger 0.05 BTC {LOT}"]

    text = _bea(tmp_path, "--file", str(ledger), "add", "transaction", "Sell", *sale)
    as_json = _bea(tmp_path, "--json", "--file", str(ledger), "add", "transaction", "Sell", *sale)
    moved = _bea(tmp_path, "--json", "--file", str(ledger), "add", "transaction", "Move", *move)

    assert text.returncode == as_json.returncode == moved.returncode == 1, text.stdout + as_json.stdout + moved.stdout
    said = " ".join(text.stderr.split())
    assert TITLE in said
    assert LEAD in said
    assert f"{HELD} {FROM_COINBASE}" in said
    error = json.loads(as_json.stderr)["error"]
    assert (error["category"], error["message"]) == ("validation", TITLE)
    assert error["details"][0] == f"Proposed append (not written): {LEAD}"
    assert error["details"][1] == (
        f"{HELD} {FROM_COINBASE} If Assets:Kraken had it by then, record first how it got there. {ON_PURPOSE}"
    )
    assert json.loads(moved.stderr)["error"]["details"] == [
        f'Proposed append (not written): {HOLDS_NONE} "-0.05 BTC {LOT}" has no lot to move',
        f"{HELD} For a transfer from Assets:Coinbase, name the lot in both postings: 'Assets:Coinbase -0.05 BTC {LOT}' "
        f"and 'Assets:Ledger 0.05 BTC {LOT}'. If Assets:Kraken had it by then, record first how it got there.",
    ]
    assert ledger.read_text() == BOOKS
    assert _bea(tmp_path, "--file", str(ledger), "check").returncode == 0


@pytest.mark.parametrize(
    ("typed", "quoted"),
    [
        ("{60000.00 USD} @ 80000.00 USD", "{60000.00 USD}"),
        ("{{3000.00 USD}} @ 80000.00 USD", "{{3000.00 USD}}"),
        ("{2026-01-10} @ 80000.00 USD", "{2026-01-10}"),
        ("{USD} @ 80000.00 USD", "{USD}"),
        (f"{LOT} @@ 4000.00 USD", LOT),
    ],
    ids=["cost", "total-cost", "date", "currency", "total-price"],
)
def test_each_way_to_name_the_lot_is_told_where_it_is_and_both_ways_on_write(
    tmp_path: Path, typed: str, quoted: str
) -> None:
    ledger = _ledger(tmp_path)

    said = _refused(ledger, f"Assets:Kraken -0.05 BTC {typed}", CASH, GAINS)

    assert f'{HOLDS_NONE} "-0.05 BTC {quoted}" has no lot to sell' in said
    assert HELD in said
    sale = _forms(said, "To sell from Assets:Coinbase, name it in the leg: ")
    assert sale == [f"Assets:Coinbase -0.05 BTC {typed}"]
    short = _forms(said, "since opening a short books no gain: ")
    assert _add(ledger, *sale, CASH, GAINS) == ""
    assert _coins(ledger) == {"Assets:Coinbase": Decimal("0.05")}
    ledger.write_text(BOOKS)
    assert _add(ledger, *short, CASH) == ""
    assert _coins(ledger) == {**WHOLE_LEDGER, "Assets:Kraken": Decimal("-0.05")}


def test_a_label_names_the_labeled_lot_first(tmp_path: Path) -> None:
    cold = '\n2026-01-12 * "Buy"\n  Assets:Ledger  0.05 BTC {61000.00 USD, "cold"}\n  Assets:Bank  -3050.00 USD\n'
    ledger = _ledger(tmp_path, BOOKS + cold)

    said = _refused(ledger, 'Assets:Kraken -0.05 BTC {"cold"} @ 80000.00 USD', CASH, GAINS)

    assert "Too many missing numbers" in said
    assert 'BTC is held at a cost in USD in Assets:Ledger: 0.05 BTC {61000.00 USD, 2026-01-12, "cold"}; ' in said
    assert _forms(said, "To sell from Assets:Ledger, name it in the leg: ") == [
        'Assets:Ledger -0.05 BTC {"cold"} @ 80000.00 USD'
    ]


@pytest.mark.parametrize("gain", ["Income:Gains -1000.00 USD", "Income:Gains"])
def test_a_sale_with_its_gain_stated_is_no_short_either(tmp_path: Path, gain: str) -> None:
    ledger = _ledger(tmp_path)

    assert LEAD in _refused(ledger, f"Assets:Kraken {SOLD}", CASH, gain)
    assert f'{HOLDS_NONE} "-0.05 BTC {{}}" has no lot to sell' in _refused(
        ledger, "Assets:Kraken -0.05 BTC {} @ 80000.00 USD", CASH, gain
    )


@pytest.mark.parametrize(
    "postings",
    [
        (f"Assets:Kraken -0.05 BTC {LOT}", f"Assets:Ledger 0.05 BTC {LOT}"),
        (f"Assets:Ledger 0.05 BTC {LOT}", f"Assets:Kraken -0.05 BTC {LOT}"),
        ("Assets:Kraken -0.05 BTC {60000.00 USD}", "Assets:Ledger 0.05 BTC {60000.00 USD}"),
        ("Assets:Kraken -0.05 BTC {}", f"Assets:Ledger 0.05 BTC {LOT}"),
        (f"Assets:Kraken -0.05 BTC {LOT}", f"Assets:Ledger 0.049 BTC {LOT}", f"Expenses:Fees 0.001 BTC {LOT}"),
    ],
    ids=["dated", "arrival-first", "undated", "empty-out", "fee-in-kind"],
)
def test_a_transfer_is_given_from_the_account_that_holds_the_lot(tmp_path: Path, postings: tuple[str, ...]) -> None:
    ledger = _ledger(tmp_path)

    said = _refused(ledger, *postings)

    assert "has no lot to move" in said
    assert "To open a short" not in said
    form = _forms(said, "name the lot in both postings: " if len(postings) == 2 else "name the lot in each posting: ")
    assert _add(ledger, *form) == ""
    assert _coins(ledger)["Assets:Coinbase"] == Decimal("0.05")
    assert "Assets:Kraken" not in _coins(ledger)


def test_a_transfer_written_backwards_is_turned_round(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    said = _refused(ledger, f"Assets:Kraken -0.05 BTC {LOT}", f"Assets:Coinbase 0.05 BTC {LOT}")

    form = _forms(said, "For a transfer the other way, out of Assets:Coinbase, name the lot in both postings: ")
    assert _add(ledger, *form) == ""
    assert _coins(ledger) == {"Assets:Coinbase": Decimal("0.05"), "Assets:Kraken": Decimal("0.05")}


def test_a_lot_no_account_holds_is_told_how_to_record_it(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, OPENS)
    sale = (f"Assets:Kraken {SOLD}", CASH, GAINS)

    said = _refused(ledger, *sale)

    assert f"{LEAD} No account holds BTC at a cost in USD on 2026-08-01." in said
    bring = _forms(said, "record first what brought it there, on 2026-08-01 or before: ")
    assert _add(ledger, *bring, "Equity:Opening", date="2026-01-10") == ""
    assert _add(ledger, *sale) == ""
    assert _coins(ledger) == {}


def test_two_lots_in_two_accounts_are_each_named_where_they_are(tmp_path: Path) -> None:
    other = "{61000.00 USD, 2026-01-12}"
    ledger = _ledger(
        tmp_path,
        BOOKS + '\n2026-01-12 * "Buy"\n  Assets:Ledger  0.10 BTC {61000.00 USD}\n  Assets:Bank  -6100.00 USD\n',
    )
    proceeds = ("Assets:Bank 8000.00 USD", GAINS)

    said = _refused(
        ledger, f"Assets:Kraken {SOLD}", f"Assets:Kraken -0.05 BTC {other} @ 80000.00 USD", *proceeds
    )  # fmt: skip

    assert f'"-0.05 BTC {LOT}" and "-0.05 BTC {other}" have no lots to sell' in said
    form = _forms(said, "Name the account that holds each lot in its leg: ")
    assert form == [f"Assets:Coinbase {SOLD}", f"Assets:Ledger -0.05 BTC {other} @ 80000.00 USD"]
    assert _add(ledger, *form, *proceeds) == ""


def test_a_sale_at_another_cost_than_the_holder_paid_is_given_the_lot_it_has(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)

    said = _refused(
        ledger, "Assets:Kraken -0.05 BTC {61000.00 USD, 2026-01-11} @ 80000.00 USD", CASH, "Income:Gains -950.00 USD"
    )

    assert f"{HELD} To sell from Assets:Coinbase, name it in the leg." in said
    form = _forms(said, "with a gains leg to balance: ")
    assert _add(ledger, *form, CASH) == ""
    assert "Assets:Coinbase does not hold 0.5 BTC: correct the units." in _refused(
        ledger, f"Assets:Kraken -0.5 BTC {LOT} @ 80000.00 USD", "Assets:Bank 40000.00 USD", GAINS
    )


def test_an_account_whose_open_lists_no_btc_is_told_where_the_lot_is(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS.replace("open Assets:Kraken", "open Assets:Kraken USD"))

    said = _refused(ledger, f"Assets:Kraken {SOLD}", CASH, GAINS)

    assert f"{LEAD} {HELD} {FROM_COINBASE}" in said
    assert "Invalid currency" not in said
    assert "To open a short" not in said


def test_a_lot_beyond_the_one_another_leg_takes_is_not_said_to_be_missing_whole(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS + MOVE)

    said = _refused(
        ledger, f"Assets:Kraken {SOLD}", "Assets:Kraken -0.05 BTC {50000.00 USD, 2026-01-02} @ 80000.00 USD",
        "Assets:Bank 8000.00 USD", GAINS,
    )  # fmt: skip

    assert (
        "Assets:Kraken holds no more BTC on 2026-08-01 than the 0.05 BTC this transaction's other posting gives up, "
        'so "-0.05 BTC {50000.00 USD, 2026-01-02}" has no lot to sell'
    ) in said


def test_a_second_sale_from_the_short_a_first_one_left_is_refused_too(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS + SELL.replace("Coinbase", "Kraken"))

    assert "holds no BTC on 2026-09-01" in _refused(ledger, f"Assets:Kraken {SOLD}", CASH, GAINS, date="2026-09-01")
    assert _add(ledger, "Expenses:Fees 5.00 USD", "Assets:Bank", date="2026-09-01") == ""
    assert _add(ledger, f"Assets:Coinbase {SOLD}", CASH, GAINS, date="2026-09-01") == ""


def test_allow_errors_does_not_write_it(tmp_path: Path) -> None:
    assert LEAD in _refused(_ledger(tmp_path), f"Assets:Kraken {SOLD}", CASH, GAINS, allow_errors=True)


BORROWED = f"Liabilities:Friend -0.05 BTC {LOT}"


@pytest.mark.parametrize(
    ("before", "postings"),
    [
        ("", ("Assets:Kraken -0.05 BTC {80000.00 USD} @ 80000.00 USD", CASH)),
        ("", ("Assets:Kraken -0.05 BTC {80000.00 USD, 2026-08-01} @ 80000.00 USD", CASH)),
        ("", ("Assets:Kraken -0.05 BTC {80000.00 USD}", CASH)),
        ("", ("Assets:Kraken -0.05 BTC {} @ 80000.00 USD", CASH)),
        ("", ("Assets:Kraken -0.05 BTC {80000.00 USD} @ 80000.00 USD", "Assets:Bank 3990.00 USD", "Expenses:Fees")),
        ("", (f"Assets:Kraken -0.05 BTC {LOT}", "Equity:Opening")),
        ("", (f"Assets:Kraken -0.05 BTC {LOT}", f"Equity:Opening 0.05 BTC {LOT}")),
        ("", (f"Assets:Kraken 0.05 BTC {LOT}", BORROWED)),
        (SHORT, ("Assets:Kraken -0.05 BTC {80000.00 USD} @ 80000.00 USD", CASH)),
        (SHORT, (f"Assets:Kraken -0.05 BTC {LOT}", "Assets:Bank 3000.00 USD")),
        (SHORT, ("Assets:Kraken 0.05 BTC {70000.00 USD} @ 60000.00 USD", "Assets:Bank -3000.00 USD", GAINS)),
        (
            SHORT,
            ("Assets:Ledger -0.05 BTC {70000.00 USD, 2026-02-01}", "Assets:Kraken 0.05 BTC {70000.00 USD, 2026-02-01}"),
        ),
        ("", (f"Assets:Ledger 0.05 BTC {LOT}", f"Assets:Coinbase -0.05 BTC {LOT}")),
        (
            "",
            (
                f"Assets:Kraken -0.05 BTC {LOT}",
                f"Assets:Ledger 0.05 BTC {LOT}",
                f"Assets:Coinbase -0.05 BTC {LOT}",
                f"Assets:Kraken 0.05 BTC {LOT}",
            ),
        ),
        (MOVE.replace("2026-03-01", "2026-08-01"), (f"Assets:Kraken {SOLD}", CASH, GAINS)),
    ],
    ids=[
        "short", "short-dated-its-day", "short-at-its-proceeds", "short-filled", "short-with-a-fee", "short-brought-in",
        "conversion", "borrowed", "more-of-a-short", "more-of-a-short-dated-earlier", "cover", "short-moved",
        "transfer-arrival-first", "through-the-account", "moved-in-the-same-day",
    ],
)  # fmt: skip
def test_what_opens_adds_to_or_covers_a_short_and_what_is_held_is_written(
    tmp_path: Path, before: str, postings: tuple[str, ...]
) -> None:
    ledger = _ledger(tmp_path, BOOKS + before)

    assert _add(ledger, *postings) == ""
    _coins(ledger)


def test_a_cover_of_the_whole_short_is_undone(tmp_path: Path) -> None:
    """The short it closed comes back, which is no lot missing from the account (w1/733)."""
    short = "{70000.00 USD, 2026-02-01}"
    ledger = _ledger(tmp_path, BOOKS + SHORT)
    cover = (f"Assets:Kraken 0.05 BTC {short} @ 60000.00 USD", "Assets:Bank -3000.00 USD", GAINS)
    undo = (f"Assets:Kraken -0.05 BTC {short} @ 60000.00 USD", "Assets:Bank 3000.00 USD", GAINS)

    # An account that covered no such short has no lot to give up at a gain.
    assert HOLDS_NONE in _refused(_ledger(tmp_path), *undo)
    _ledger(tmp_path, BOOKS + SHORT)
    assert _add(ledger, *cover) == ""
    assert "Assets:Kraken" not in _coins(ledger)
    assert _add(ledger, *undo, date="2026-08-02") == ""
    assert _coins(ledger)["Assets:Kraken"] == Decimal("-0.05")


def test_none_booking_and_a_renamed_assets_root(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS.replace("open Assets:Kraken", 'open Assets:Kraken "NONE"'))
    assert _add(ledger, f"Assets:Kraken {SOLD}", CASH, GAINS) == ""

    ledger.write_text('option "name_assets" "Aktiva"\n' + BOOKS.replace("Assets:", "Aktiva:"))
    said = _refused(ledger, f"Aktiva:Kraken {SOLD}", CASH.replace("Assets", "Aktiva"), GAINS)
    assert f"To sell from Aktiva:Coinbase, name it in the leg: 'Aktiva:Coinbase {SOLD}'." in said


def test_a_lot_an_included_file_a_pad_or_a_plugin_brings_in_is_held(tmp_path: Path) -> None:
    sale = (f"Assets:Kraken {SOLD}", CASH, GAINS)
    (tmp_path / "moves.bean").write_text(MOVE)
    assert _add(_ledger(tmp_path, 'include "moves.bean"\n' + BOOKS), *sale) == ""
    pad = "\n2026-02-01 pad Assets:Kraken Equity:Opening\n2026-02-02 balance Assets:Kraken 0.05 BTC\n"
    assert _add(_ledger(tmp_path, BOOKS + pad), *sale) == ""
    (tmp_path / "giver.py").write_text(
        "from beancount.core import data\n"
        "from beancount.parser import parser\n"
        "__plugins__ = ['give']\n"
        "def give(entries, options):\n"
        "    lot = next(leg.cost for entry in entries for leg in getattr(entry, 'postings', ()) if leg.cost)\n"
        f"    [move], _, _ = parser.parse_string({MOVE!r})\n"
        "    legs = [leg._replace(cost=lot) for leg in move.postings]\n"
        "    return data.sorted([*entries, move._replace(postings=legs)]), []\n"
    )
    plugged = 'option "insert_pythonpath" "TRUE"\nplugin "giver"\n' + BOOKS
    assert _add(_ledger(tmp_path, plugged), *sale) == ""


def test_what_a_plugin_makes_of_a_right_sale_is_not_refused(tmp_path: Path) -> None:
    # The plugin books each sale again on Kraken, which holds none: the user typed no such posting.
    (tmp_path / "mirror.py").write_text(
        "from beancount.core import data\n"
        "__plugins__ = ['mirror']\n"
        "def mirror(entries, options):\n"
        "    def moved(leg):\n"
        "        return leg._replace(account=leg.account.replace('Coinbase', 'Kraken'))\n"
        "    sales = [entry for entry in data.filter_txns(entries) if any(leg.price for leg in entry.postings)]\n"
        "    copies = [sale._replace(postings=[moved(leg) for leg in sale.postings]) for sale in sales]\n"
        "    return data.sorted([*entries, *copies]), []\n"
    )
    ledger = _ledger(tmp_path, 'option "insert_pythonpath" "TRUE"\nplugin "mirror"\n' + BOOKS)
    assert _add(ledger, f"Assets:Coinbase {SOLD}", CASH, GAINS) == ""
    said = _refused(ledger, f"Assets:Ledger {SOLD}", CASH, GAINS)
    assert LEAD.replace("Kraken", "Ledger") in said


def test_a_purchase_the_ledger_could_not_book_is_not_said_to_be_missing(tmp_path: Path) -> None:
    # Booking gives the purchase up beside the short, so the loaded ledger does not show the lot.
    unbooked = BUY.replace("Coinbase", "Kraken").replace("01-10", "03-01")
    cover = SHORT.replace("02-01", "04-01").replace("-0.05", "0.05").replace("3500", "-3500")
    ledger = _ledger(tmp_path, OPENS + SHORT + unbooked + cover)
    sale = ("Assets:Kraken -0.05 BTC {60000.00 USD, 2026-03-01} @ 80000.00 USD", CASH, GAINS)

    assert "No position matches 0.10 BTC {60000.00 USD}" in _refused(ledger, *sale)
    assert _add(ledger, *sale, allow_errors=True) == ""


@pytest.mark.parametrize("partial", [False, True], ids=["all-or-nothing", "partial"])
def test_bulk_rows(tmp_path: Path, partial: bool) -> None:
    ledger = _ledger(tmp_path)
    source = tmp_path / "rows.json"
    args = ["--json", "--file", str(ledger), "add", "transactions", "--from", str(source), *["--partial"] * partial]

    source.write_text(json.dumps([FOOD_ROW, SALE_ROW]))
    refused = _bea(tmp_path, *args)

    assert refused.returncode == 1, refused.stdout
    error = json.loads(refused.stderr)["error"]
    [detail] = [line for line in error["details"] if line.startswith("Row ")]
    assert detail.startswith(f"Row 2: Proposed append (not written): {LEAD}; {HELD} {FROM_COINBASE}")
    assert error["result"]["written"] == int(partial)
    assert ("Food" in ledger.read_text()) is partial

    # The row that brings the lot in, wherever it stands in the batch.
    ledger.write_text(BOOKS)
    source.write_text(json.dumps([SALE_ROW, MOVE_ROW]))
    assert _bea(tmp_path, *args).returncode == 0
    ledger.write_text(BOOKS)
    source.write_text(json.dumps([SALE_ROW, {**MOVE_ROW, "date": "2026-08-01"}]))
    assert _bea(tmp_path, *args).returncode == 0
    assert _coins(ledger) == {"Assets:Coinbase": Decimal("0.05")}


def test_ask_text_and_an_imported_row(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path)
    text = SELL.replace("Coinbase", "Kraken")
    assert f"{LEAD} {HELD} {FROM_COINBASE}" in _said(lambda: appending.answer(ledger, text), ledger)

    (tmp_path / "imp.py").write_text(IMPORTER)
    (tmp_path / "kraken.txt").write_text("kraken")
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "kraken.txt")]
    applied = CliRunner().invoke(app, [*args, "--config", str(tmp_path / "imp.py"), "--apply"])

    assert applied.exit_code == 1, applied.stdout
    rows = json.loads(applied.stderr)["error"]["result"]["rows"]
    assert [row["status"] for row in rows] == ["invalid"]
    assert f"{LEAD} {HELD} {FROM_COINBASE}" in rows[0]["reason"]
    assert ledger.read_text() == BOOKS

    ledger.write_text(BOOKS + MOVE)
    applied = CliRunner().invoke(app, [*args, "--config", str(tmp_path / "imp.py"), "--apply"])
    assert applied.exit_code == 0, applied.stdout + applied.stderr
    assert _coins(ledger) == {"Assets:Coinbase": Decimal("0.05")}


def _at(content: str, header: str) -> str:
    return f"main.bean:{content[: content.index(header)].count(chr(10)) + 1}"


def _update(ledger: Path, header: str, account: str, *, apply: bool = True) -> str:
    request = {"id": _at(ledger.read_text(), header), "account": account}
    return _said(lambda: updating.answer(ledger, "transaction", request, apply=apply), ledger)


def _updates(ledger: Path, *rows: tuple[str, str]) -> str:
    content = ledger.read_text()
    items = [{"id": _at(content, header), "account": account} for header, account in rows]
    return _said(lambda: updating.answer(ledger, "transactions", {"rows": items}, apply=True), ledger)


PURCHASE, SALE, MOVED = '2026-01-10 * "Buy', "2026-08-01", "2026-03-01"
TO_KRAKEN = "Assets:Coinbase=Assets:Kraken"


@pytest.mark.parametrize("apply", [False, True], ids=["preview", "apply"])
def test_an_update_of_the_purchase_names_the_sale_it_strands(tmp_path: Path, apply: bool) -> None:
    ledger = _ledger(tmp_path, BOOKS + SELL)

    said = _update(ledger, PURCHASE, TO_KRAKEN, apply=apply)

    assert said == (
        "The change would leave a posting with no lot to give up; nothing was written. main.bean:16: This write takes "
        f'the lot out from under the sale at main.bean:15 "Sell" dated 2026-08-01, which sells "-0.05 BTC {LOT}" from '
        'Assets:Coinbase: with the transaction rewritten at main.bean:11 "Buy BTC" dated 2026-01-10, Assets:Coinbase '
        "holds no BTC on 2026-08-01, so that sale has no lot to sell. Retarget that sale to Assets:Kraken in the same "
        "bea update transactions batch, one row each, or leave the rewritten transaction's leg in Assets:Coinbase."
    )
    assert ledger.read_text() == BOOKS + SELL
    # The batch it asks for.
    assert _updates(ledger, (PURCHASE, TO_KRAKEN), (SALE, TO_KRAKEN)) == ""
    assert _coins(ledger) == {"Assets:Kraken": Decimal("0.05")}


def test_an_update_of_a_transfer_into_the_wallet_names_the_sale_too(tmp_path: Path) -> None:
    content = BOOKS + MOVE + SELL.replace("Coinbase", "Kraken")
    ledger = _ledger(tmp_path, content)
    to_ledger = "Assets:Kraken=Assets:Ledger"

    said = _update(ledger, MOVED, to_ledger)

    assert f'which sells "-0.05 BTC {LOT}" from Assets:Kraken' in said
    assert 'with the transaction rewritten at main.bean:15 "Move" dated 2026-03-01' in said
    assert "Retarget that sale to Assets:Ledger in the same bea update transactions batch" in said
    assert ledger.read_text() == content
    assert _updates(ledger, (MOVED, to_ledger), (SALE, to_ledger)) == ""
    assert _coins(ledger) == {"Assets:Coinbase": Decimal("0.05")}


def test_an_update_that_strands_a_transfer_or_moves_the_sale_itself(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS + MOVE + SELL)

    away = _update(ledger, PURCHASE, "Assets:Coinbase=Assets:Ledger")
    assert f'the transfer at main.bean:15 "Move" dated 2026-03-01, which moves "-0.05 BTC {LOT}"' in away
    onto = _update(ledger, PURCHASE, TO_KRAKEN)
    assert "The lot would be in Assets:Kraken already, so take that transfer out first" in onto
    sale = _update(ledger, SALE, "Assets:Coinbase=Assets:Ledger")
    assert (
        f'This write moves "-0.05 BTC {LOT}" of the sale "Sell" dated 2026-08-01 from Assets:Coinbase to '
        "Assets:Ledger, which holds no BTC on 2026-08-01, so that sale has no lot to sell."
    ) in sale
    assert ledger.read_text() == BOOKS + MOVE + SELL


def test_a_batch_refuses_only_the_row_that_strands_a_sale_and_moves_both_over_two_files(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS + SELL)

    said = _updates(ledger, (PURCHASE, TO_KRAKEN), (SALE, "Assets:Bank=Assets:Ledger"))

    assert said.startswith("Updated 1 of 2 transactions; 1 row was rejected. Row 1: ")
    assert "This write takes the lot out from under the sale at main.bean:15" in said
    assert "Assets:Ledger     4000.00 USD" in ledger.read_text()

    (tmp_path / "sales.bean").write_text(SELL.lstrip())
    ledger.write_text(BOOKS + '\ninclude "sales.bean"\n')
    rows = [
        {"id": _at(ledger.read_text(), PURCHASE), "account": TO_KRAKEN},
        {"id": "sales.bean:1", "account": TO_KRAKEN},
    ]
    assert "sales.bean:2: This write takes the lot out" in _update(ledger, PURCHASE, TO_KRAKEN)
    assert updating.answer(ledger, "transactions", {"rows": rows}, apply=True)["written"] == 2
    assert _coins(ledger) == {"Assets:Kraken": Decimal("0.05")}


def test_an_update_that_repairs_one_or_finds_it_broken_goes_through(tmp_path: Path) -> None:
    broken = BOOKS + SELL.replace("Coinbase", "Kraken")
    back = "Assets:Kraken=Assets:Coinbase"

    assert _update(_ledger(tmp_path, broken), SALE, back) == ""
    assert _coins(tmp_path / "main.bean") == {"Assets:Coinbase": Decimal("0.05")}
    assert _update(_ledger(tmp_path, broken), PURCHASE, TO_KRAKEN) == ""
    assert _coins(tmp_path / "main.bean") == {"Assets:Kraken": Decimal("0.05")}
    assert _update(_ledger(tmp_path, broken), SALE, "Assets:Bank=Assets:Ledger") == ""
    assert _update(_ledger(tmp_path, broken), SALE, "Assets:Kraken=Assets:Ledger") == ""


def test_a_new_entry_that_takes_the_lot_from_a_later_sale_is_written_with_a_warning(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, BOOKS + SELL)
    request = {
        "date": "2026-03-01", "narration": "Moved", "postings": [f"Assets:Coinbase -0.10 BTC {LOT}",
        f"Assets:Kraken 0.10 BTC {LOT}"],
    }  # fmt: skip

    [warning] = adding.answer(ledger, "transaction", request)["warnings"]

    assert 'main.bean:15 "Sell" dated 2026-08-01' in warning
    assert 'with the new transaction "Moved" dated 2026-03-01, Assets:Coinbase holds no BTC on 2026-08-01' in warning
    command = shlex.split(warning.split("Retarget it to Assets:Kraken: ", 1)[1].removesuffix("."))
    assert command[0] == "bea"
    applied = _bea(tmp_path, *command[1:])
    assert applied.returncode == 0, applied.stderr
    assert _coins(ledger) == {"Assets:Kraken": Decimal("0.05")}
