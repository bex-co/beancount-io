"""A transfer of units held at cost that names no lot is refused with the postings that keep it (w1/696).

`-4 VTI` beside `4 VTI` balances, and Beancount reduces no lot for it. It was
written with exit 0 and no warning: the old account kept `10 VTI {100.00 USD}`
beside `-4 VTI`, the new one got 4 shares with no cost and no purchase date,
and `report capital-gains` never listed their sale. Units held with no cost,
and moves no lot can be matched for, still write.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from bea_engine import managed_load, protocol
from bea_engine.ledger import appending
from cli.main import app
from tests.test_uncosted_sale_refused import _bea

OPENS = """option "operating_currency" "USD"
{option}
2025-01-01 open Assets:Old{old}
2025-01-01 open Assets:Old2
2025-01-01 open Assets:New{new}
2025-01-01 open Assets:Third
2025-01-01 open Assets:Cash
2025-01-01 open Expenses:Fees
2025-01-01 open Income:Gains
2025-01-01 open Income:Staking

"""


def _entry(date: str, *legs: str, narration: str = "Entry") -> str:
    return f'{date} * "{narration}"\n' + "".join(f"  {leg}\n" for leg in legs) + "\n"


def _books(*entries: str, option: str = "", old: str = "", new: str = "") -> str:
    return OPENS.format(option=option, old=old, new=new) + "".join(entries)


BUY = _entry("2025-01-10", "Assets:Old  10 VTI {100.00 USD}", "Assets:Cash  -1000.00 USD")
BUY_LATER = _entry("2025-02-10", "Assets:Old  10 VTI {150.00 USD}", "Assets:Cash  -1500.00 USD")
NEW_HOLDS = _entry("2025-03-10", "Assets:New  2 VTI {200.00 USD}", "Assets:Cash  -400.00 USD")
COINS = _entry("2025-01-10", "Assets:Old  0.3 BTC {40000.00 USD}", "Assets:Cash  -12000.00 USD")
MOVE = ["Assets:Old -4 VTI", "Assets:New 4 VTI"]
LOT = "{100.00 USD, 2025-01-10}"
LATER = "{150.00 USD, 2025-02-10}"
COIN = "{40000.00 USD, 2025-01-10}"
PAIR = [f"Assets:Old -4 VTI {LOT}", f"Assets:New 4 VTI {LOT}"]
TAIL = (
    "moves VTI that Assets:Old holds at cost to Assets:New with neither a cost nor a price, which Beancount books as "
    "a new VTI short beside the lot: the lot stays whole, and the units arrive with no cost basis and no purchase date."
)
HINT = f"For a transfer, name the lot in both postings: '{PAIR[0]}' and '{PAIR[1]}'."
REFUSAL = f"'{MOVE[0]}' {TAIL} {HINT}"


def _ledger(tmp_path: Path, content: str) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(content)
    return ledger


def _add(ledger: Path, *postings: str, date: str = "2025-06-01", json_output: bool = False) -> Any:
    args = ["--json"] if json_output else []
    args += ["--file", str(ledger), "add", "transaction", "Move", "--date", date]
    return _bea(ledger.parent, *args, *[arg for posting in postings for arg in ("--posting", posting)])


def _write(ledger: Path, *postings: str) -> None:
    appending.answer(ledger, _entry("2025-06-01", *postings, narration="Move"))


def _refusal(ledger: Path, *postings: str) -> str:
    before = ledger.read_text()
    with pytest.raises(protocol.UsageError) as refused:
        _write(ledger, *postings)
    assert ledger.read_text() == before
    return str(refused.value)


def _advised(message: str) -> list[str]:
    advice = re.search(r"For a transfer.*?: ('.*?')\.(?: |$)", message)
    assert advice is not None, message
    return re.findall(r"'([^']*)'", advice[1])


def _holdings(ledger: Path) -> dict[str, list[str]]:
    from beancount.core.data import Transaction
    from beancount.core.inventory import Inventory

    entries, errors, _ = managed_load.load_file(ledger)
    assert not errors, errors
    held: dict[str, Inventory] = {}
    for entry in entries:
        for posting in entry.postings if isinstance(entry, Transaction) else ():
            if posting.units.currency in ("VTI", "BTC"):
                held.setdefault(posting.account, Inventory()).add_position(posting)
    return {account: sorted(map(str, lots)) for account, lots in held.items() if not lots.is_empty()}


@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
@pytest.mark.parametrize("booking", ["", ' "FIFO"'], ids=["strict", "fifo"])
def test_a_transfer_that_names_no_lot_is_refused_with_the_lot(tmp_path: Path, booking: str, json_output: bool) -> None:
    content = _books(BUY, old=booking)
    ledger = _ledger(tmp_path, content)

    result = _add(ledger, *MOVE, json_output=json_output)

    assert result.returncode == 2, result.stdout + result.stderr
    if json_output:
        error = json.loads(result.stderr)["error"]
        assert error["category"] == "usage"
        message = error["message"]
    else:
        message = " ".join(result.stderr.split()).removeprefix("Error: ")
    assert message == f"--posting 1 {REFUSAL} Nothing was written."
    assert ledger.read_text() == content


def test_following_the_advice_keeps_the_lot_and_a_later_sale_books_its_gain(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books(BUY))
    refused = _add(ledger, *MOVE)
    advised = _advised(" ".join(refused.stderr.split()))
    assert advised == PAIR

    moved = _add(ledger, *advised)
    assert moved.returncode == 0, moved.stderr
    assert _holdings(ledger) == {"Assets:Old": [f"6 VTI {LOT}"], "Assets:New": [f"4 VTI {LOT}"]}
    report = ["--file", str(ledger), "--json", "report", "capital-gains"]
    assert json.loads(_bea(tmp_path, *report).stdout)["data"]["rows"] == []

    sold = _add(
        ledger, "Assets:New -4 VTI {} @ 180.00 USD", "Assets:Cash 720.00 USD", "Income:Gains", date="2025-07-01"
    )
    assert sold.returncode == 0, sold.stderr
    gains = json.loads(_bea(tmp_path, *report).stdout)["data"]
    assert gains["totals"]["one_year_or_less"] == {"USD": "320.00"}
    assert [sale["acquired"] for sale in gains["rows"]] == ["2025-01-10"]


LABELED = _entry(
    "2025-01-10", 'Assets:Old  3 VTI {100.00 USD, "rsu"}', "Assets:Old  7 VTI {100.00 USD}", "Assets:Cash  -1000.00 USD"
)
BARE_COINS = _entry("2025-01-10", "Assets:Old  0.7 BTC {{1000.00 USD}}", "Assets:Cash  -1000.00 USD")
LONG = "{1428.571428571428571428571429 USD, 2025-01-10}"
GIFT = _entry("2025-02-01", "Assets:Old  3 VTI", "Income:Staking  -3 VTI")
OTHER_SOURCE = _entry("2025-02-10", "Assets:Old2  5 VTI {120.00 USD}", "Assets:Cash  -600.00 USD")
FOURTEEN = ["Assets:Old -14 VTI", "Assets:New 14 VTI"]
OLDEST_FIRST = [
    f"Assets:Old -10 VTI {LOT}",
    f"Assets:New 10 VTI {LOT}",
    f"Assets:Old -4 VTI {LATER}",
    f"Assets:New 4 VTI {LATER}",
]
NEWEST_FIRST = [
    f"Assets:Old -10 VTI {LATER}",
    f"Assets:New 10 VTI {LATER}",
    f"Assets:Old -4 VTI {LOT}",
    f"Assets:New 4 VTI {LOT}",
]
WALLET = [f"Assets:Old -0.2 BTC {COIN}", f"Assets:New 0.1999 BTC {COIN}", f"Expenses:Fees 0.0001 BTC {COIN}"]


@pytest.mark.parametrize(
    ("content", "postings", "advised", "says", "kept"),
    [
        (_books(BUY, BUY_LATER), FOURTEEN, OLDEST_FIRST, "Assets:Old holds 2 VTI lots, taken here oldest first", []),
        (_books(BUY, BUY_LATER, old=' "FIFO"'), FOURTEEN, OLDEST_FIRST, "name each lot in its own postings", []),
        (_books(BUY, BUY_LATER, old=' "LIFO"'), FOURTEEN, NEWEST_FIRST, "taken here newest first", []),
        # A network fee takes the same lot cost, and may be the leg Beancount fills, which it rounds to nothing.
        (_books(COINS), ["Assets:Old -0.2 BTC", "Assets:New 0.1999 BTC", "Expenses:Fees 0.0001 BTC"], WALLET, "", []),
        (_books(COINS), ["Assets:Old -0.2 BTC", "Assets:New 0.1999 BTC", "Expenses:Fees"], WALLET, "", []),
        # Parts of a cost that long, each rounded to 28 digits, would not sum to the whole.
        (
            _books(BARE_COINS),
            ["Assets:Old -0.7 BTC", "Assets:New 0.6993 BTC", "Expenses:Fees 0.0007 BTC"],
            [
                f"Assets:Old -0.6993 BTC {LONG}",
                f"Assets:New 0.6993 BTC {LONG}",
                f"Assets:Old -0.0007 BTC {LONG}",
                f"Expenses:Fees 0.0007 BTC {LONG}",
            ],
            "name the lot in each posting",
            [],
        ),
        (_books(BUY, NEW_HOLDS), ["Assets:Old -4 VTI", "Assets:New"], PAIR, TAIL, []),
        (_books(BUY, new=" VTI"), ["Assets:Old -4 VTI", "Assets:New"], PAIR, TAIL, []),
        (_books(BUY), ["Assets:New 4 VTI", "Assets:Old"], PAIR, "so Beancount filled in -4 VTI. That moves VTI", []),
        # An account with no VTI could be the cash of a sale, so it gets both forms.
        (_books(BUY), ["Assets:Old -4 VTI", "Assets:New"], PAIR, "'Assets:New PROCEEDS USD'", []),
        (
            _books(BUY),
            [*MOVE, "Expenses:Fees 5 USD", "Assets:Cash"],
            PAIR,
            "Keep the other postings, Assets:Cash with no amount among them.",
            ["Expenses:Fees 5 USD", "Assets:Cash"],
        ),
        (
            _books(BUY),
            [*MOVE, "Assets:Old -6 VTI {} @ 180 USD", "Assets:Cash 1080 USD", "Income:Gains"],
            PAIR,
            "Keep the other postings",
            ["Assets:Old -6 VTI {} @ 180 USD", "Assets:Cash 1080 USD", "Income:Gains"],
        ),
        (
            _books(BUY, COINS),
            [*MOVE, "Assets:Old -0.1 BTC", "Assets:New 0.1 BTC"],
            [*PAIR, f"Assets:Old -0.1 BTC {COIN}", f"Assets:New 0.1 BTC {COIN}"],
            "",
            [],
        ),
        (
            _books(BUY, OTHER_SOURCE),
            ["Assets:Old -4 VTI", "Assets:Old2 -3 VTI", "Assets:New 7 VTI"],
            [*PAIR, "Assets:Old2 -3 VTI {120.00 USD, 2025-02-10}", "Assets:New 3 VTI {120.00 USD, 2025-02-10}"],
            "",
            [],
        ),
        # Only the unit past the three held with no cost needs the lot.
        (
            _books(BUY, GIFT),
            MOVE,
            [f"Assets:Old -1 VTI {LOT}", f"Assets:New 1 VTI {LOT}", "Assets:Old -3 VTI", "Assets:New 3 VTI"],
            "The 3 VTI Assets:Old holds with no cost move without one.",
            [],
        ),
        # A spec with no label matches the labeled lot too, until that lot is gone.
        (
            _books(LABELED),
            ["Assets:Old -5 VTI", "Assets:New 5 VTI"],
            [
                'Assets:Old -3 VTI {100.00 USD, 2025-01-10, "rsu"}',
                'Assets:New 3 VTI {100.00 USD, 2025-01-10, "rsu"}',
                f"Assets:Old -2 VTI {LOT}",
                f"Assets:New 2 VTI {LOT}",
            ],
            "",
            [],
        ),
        (
            _books(BUY),
            FOURTEEN,
            [f"Assets:Old -10 VTI {LOT}", f"Assets:New 10 VTI {LOT}"],
            "Assets:Old holds only 10 VTI at cost, 4 fewer than it gives up here.",
            [],
        ),
        (
            _books(COINS),
            ["Assets:Old -0.21 BTC", "Assets:New 0.2 BTC"],
            [f"Assets:Old -0.20 BTC {COIN}", f"Assets:New 0.2 BTC {COIN}"],
            "differ by 0.01, which Beancount's tolerance hides here",
            [],
        ),
        (
            _books(COINS),
            ["Assets:Old -0.0005 BTC", "Expenses:Fees 0.0005 BTC"],
            [f"Assets:Old -0.0005 BTC {COIN}", f"Expenses:Fees 0.0005 BTC {COIN}"],
            "books no gain; for units sold or spent at their value, price the posting",
            [],
        ),
    ],
    ids=[
        "two-lots-strict",
        "two-lots-fifo",
        "two-lots-lifo",
        "network-fee",
        "network-fee-filled",
        "network-fee-of-a-long-cost",
        "filled-destination-holding-lots",
        "filled-destination-listing-the-commodity",
        "filled-source",
        "filled-empty-destination",
        "cash-fee",
        "sale-beside-it",
        "two-commodities",
        "two-sources",
        "partly-held-with-no-cost",
        "labeled-lots",
        "more-than-held",
        "within-tolerance",
        "fee-alone",
    ],
)
def test_each_refused_move_is_given_postings_that_write(
    tmp_path: Path, content: str, postings: list[str], advised: list[str], says: str, kept: list[str]
) -> None:
    ledger = _ledger(tmp_path, content)

    message = _refusal(ledger, *postings)

    assert _advised(message) == advised
    assert says in message
    _write(ledger, *advised, *kept)
    held = {account: lots for account, lots in _holdings(ledger).items() if account.startswith("Assets:")}
    assert not [lot for lots in held.values() for lot in lots if lot.startswith("-")]


BARE_MOVE = _entry("2025-03-01", "Assets:Old  -4 VTI", "Assets:New  4 VTI")
SHORT = _entry("2025-01-10", "Assets:Old  -10 VTI {100.00 USD}", "Assets:Cash  1000.00 USD")
NEW_SHORT = _entry("2025-01-12", "Assets:New  -10 VTI {110.00 USD}", "Assets:Cash  1100.00 USD")
PRICED = _entry("2025-02-01", "Assets:Old  5 VTI @ 100 USD", "Income:Staking  -500 USD")
POINTS = _entry("2025-01-05", "Assets:Third  500 PTS", "Income:Staking  -500 PTS")


@pytest.mark.parametrize(
    ("content", "postings"),
    [
        (_books(BUY), ["Assets:Cash -30 USD", "Expenses:Fees 30 USD"]),
        (_books(BUY, POINTS), ["Assets:Third -100 PTS", "Assets:New 100 PTS"]),
        (_books(BUY, PRICED), MOVE),
        (
            _books(BUY, PRICED, POINTS),
            [*MOVE, "Assets:Third -9 PTS", "Assets:New 9 PTS", "Expenses:Fees 5 USD", "Assets:Cash"],
        ),
        (_books(BUY), ["Assets:Old2 -4 VTI", "Assets:New 4 VTI"]),
        (_books(BUY, option='option "booking_method" "NONE"'), MOVE),
        (_books(BUY, old=' "NONE"'), MOVE),
        (_books(BUY, option='option "booking_method" "AVERAGE"'), MOVE),
        (_books(SHORT), ["Assets:New -4 VTI", "Assets:Old 4 VTI"]),
        (_books(BUY, NEW_SHORT), MOVE),
        (_books(BUY, BARE_MOVE), ["Assets:New -4 VTI", "Assets:Old 4 VTI"]),
        (_books(BUY, NEW_HOLDS, BARE_MOVE), ["Assets:New -4 VTI", "Assets:Old"]),
        (_books(BUY, BARE_MOVE), ["Assets:New -4 VTI", "Assets:Old 4 VTI", *PAIR]),
        (_books(BUY, BARE_MOVE), ["Assets:Cash -5 USD", "Expenses:Fees 5 USD"]),
        (_books(BUY), ["Assets:Old -4 VTI", "Assets:Old 4 VTI"]),
        (_books(BUY), PAIR),
    ],
    ids=[
        "cash",
        "points",
        "held-with-no-cost-beside-a-lot",
        "several-moves-with-no-cost",
        "no-lots",
        "none-booking",
        "none-account-booking",
        "average-booking",
        "short-position",
        "covering-a-short",
        "undoing-a-transfer",
        "undoing-a-transfer-into-lots",
        "correcting-a-transfer-in-one-entry",
        "unrelated-to-an-old-transfer",
        "same-account",
        "lot-named",
    ],
)
def test_a_move_that_takes_no_lot_is_still_written(tmp_path: Path, content: str, postings: list[str]) -> None:
    ledger = _ledger(tmp_path, content)

    _write(ledger, *postings)

    assert '"Move"' in ledger.read_text()


def test_a_ledger_already_holding_such_a_transfer_checks_and_can_correct_it(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books(BUY, BARE_MOVE))

    assert _bea(tmp_path, "--file", str(ledger), "check").returncode == 0
    undone = _add(ledger, "Assets:New -4 VTI", "Assets:Old 4 VTI")
    assert undone.returncode == 0, undone.stderr
    moved = _add(ledger, *PAIR)

    assert moved.returncode == 0, moved.stderr
    assert _holdings(ledger) == {"Assets:Old": [f"6 VTI {LOT}"], "Assets:New": [f"4 VTI {LOT}"]}


@pytest.mark.parametrize(
    ("postings", "says"),
    [
        (["Assets:Old -4 VTI", "Assets:Nowhere 4 VTI"], "Invalid reference to unknown account 'Assets:Nowhere'"),
        (["Assets:Old -4 VTI", "Assets:New 3 VTI"], "Transaction does not balance: (-1 VTI)"),
    ],
    ids=["unknown-account", "unbalanced"],
)
def test_a_transfer_the_load_refuses_keeps_that_refusal(tmp_path: Path, postings: list[str], says: str) -> None:
    ledger = _ledger(tmp_path, _books(BUY))

    result = _add(ledger, *postings)

    assert result.returncode == 1, result.stdout + result.stderr
    text = " ".join(result.stderr.split())
    assert says in text
    assert "For a transfer" not in text


def test_a_sale_whose_gains_account_already_holds_the_shares_is_still_told_the_sale_form(tmp_path: Path) -> None:
    sale = ["Assets:Old -3 VTI", "Assets:Cash 390 USD", "Income:Gains"]
    ledger = _ledger(tmp_path, _books(BUY, _entry("2025-03-01", *sale)))

    message = _refusal(ledger, *sale)

    assert "'Assets:Old -3 VTI {} @ 130 USD' and 'Income:Gains' with no amount." in message
    assert "For a transfer" not in message


def _row(date: str, *legs: tuple[str, str]) -> dict[str, Any]:
    postings = [{"account": account, "amount": amount} for account, amount in legs]
    return {"date": date, "narration": "Move", "postings": postings}


def test_bulk_rows_are_refused_per_row_and_partial_writes_the_rest(tmp_path: Path) -> None:
    content = _books(BUY)
    ledger = _ledger(tmp_path, content)
    rows = tmp_path / "rows.json"
    move = _row("2025-06-01", ("Assets:Old", "-4 VTI"), ("Assets:New", "4 VTI"))
    fee = _row("2025-06-02", ("Expenses:Fees", "5 USD"), ("Assets:Cash", "-5 USD"))
    rows.write_text(json.dumps([fee, move]))
    args = ["--json", "--file", str(ledger), "add", "transactions", "--from", str(rows)]

    whole = _bea(tmp_path, *args)
    assert whole.returncode == 1, whole.stdout
    assert json.loads(whole.stderr)["error"]["details"] == [f"Row 2, postings.0: {REFUSAL}"]
    assert ledger.read_text() == content

    partial = _bea(tmp_path, *args, "--partial")
    error = json.loads(partial.stderr)["error"]
    assert partial.returncode == 1, partial.stdout
    assert error["message"] == "Added 1 of 2 transactions; 1 row was rejected."
    assert error["details"] == [f"Row 2, postings.0: {REFUSAL}"]
    assert error["result"]["written_rows"] == [0]
    assert "VTI" not in ledger.read_text()[len(content) :]


def test_bulk_transfers_are_each_given_the_lots_the_rows_before_leave(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books(BUY, BUY_LATER))
    rows = tmp_path / "rows.json"
    dates = ["2025-06-01", "2025-06-02", "2025-06-03"]
    out, back = ("Assets:Old", "-8 VTI"), ("Assets:New", "8 VTI")
    moves = [_row(dates[0], out, back), _row(dates[1], out, back)]
    moves.append(_row(dates[2], ("Assets:New", "-4 VTI"), ("Assets:Third", "4 VTI")))
    rows.write_text(json.dumps(moves))
    args = ["--json", "--file", str(ledger), "add", "transactions", "--from", str(rows)]

    details = json.loads(_bea(tmp_path, *args).stderr)["error"]["details"]
    assert [detail.split(":", 1)[0] for detail in details] == [f"Row {n}, postings.0" for n in (1, 2, 3)]
    fixed = []
    for date, detail in zip(dates, details, strict=True):
        legs = [leg.split(" ", 1) for leg in _advised(detail)]
        fixed.append(_row(date, *[(account, amount) for account, amount in legs]))
    rows.write_text(json.dumps(fixed))
    written = _bea(tmp_path, *args)

    assert written.returncode == 0, written.stderr
    assert _holdings(ledger) == {
        "Assets:Old": [f"4 VTI {LATER}"],
        "Assets:New": [f"6 VTI {LOT}", f"6 VTI {LATER}"],
        "Assets:Third": [f"4 VTI {LOT}"],
    }


IMPORTER = """\
import datetime
from decimal import Decimal
from beancount.core import amount, data


class Transfers:
    name = "transfers"

    def identify(self, filepath):
        return filepath.endswith("moves.txt")

    def account(self, filepath):
        return "Assets:Old"

    def extract(self, filepath, existing):
        legs = [
            data.Posting(account, amount.Amount(Decimal(number), "VTI"), None, None, None, None)
            for account, number in (("Assets:Old", "-4"), ("Assets:New", "4"))
        ]
        meta = data.new_metadata(filepath, 1)
        return [data.Transaction(meta, datetime.date(2025, 6, 1), "*", None, "Move", frozenset(), frozenset(), legs)]


CONFIG = [Transfers()]
"""


def test_import_marks_the_transfer_invalid_and_ask_refuses_its_preview(tmp_path: Path) -> None:
    content = _books(BUY)
    ledger = _ledger(tmp_path, content)
    (tmp_path / "imp.py").write_text(IMPORTER)
    (tmp_path / "moves.txt").write_text("VTI")
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "moves.txt")]
    args += ["--config", str(tmp_path / "imp.py")]
    runner = CliRunner()

    payload = json.loads(runner.invoke(app, args).stdout)
    data = payload.get("data") or payload["error"]["result"]
    assert [row["status"] for row in data["rows"]] == ["invalid"]
    assert REFUSAL in data["rows"][0]["reason"]
    assert runner.invoke(app, [*args, "--apply"]).exit_code == 1

    with pytest.raises(protocol.UsageError) as refused:
        appending.answer(ledger, _entry("2025-06-01", *MOVE), dry_run=True)
    assert str(refused.value) == f"Write rejected: {MOVE[0]} {TAIL} {HINT}"
    assert ledger.read_text() == content
