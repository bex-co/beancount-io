"""A return of capital, ticker change or merger whose old units find no lot is told the lot, not a sale (w1/705).

`-10 VTI {}` beside `10 VTI {95.00 USD, 2025-01-10}` and 50.00 USD in cash was
refused with the advice for a sale at 5.00 USD a share, which wrote a loss
nobody made; `-10 VTI` beside `10 META {100.00 USD, 2025-01-10}` was told to
price itself too. A sale keeps that advice word for word.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from typer.testing import CliRunner

from bea_engine import managed_load, protocol
from bea_engine.ledger import appending
from cli.main import app
from tests.test_transfer_lot_not_found import _sales
from tests.test_uncosted_sale_refused import _bea
from tests.test_uncosted_transfer_refused import (
    BUY,
    BUY_LATER,
    COINS,
    IMPORTER,
    LATER,
    LOT,
    _add,
    _books,
    _entry,
    _ledger,
    _refusal,
    _row,
    _write,
)

EMPTY, BARE, CASH = "Assets:Old -10 VTI {}", "Assets:Old -10 VTI", "Assets:Cash 50.00 USD"
JAN, FEB = f"Assets:Old -10 VTI {LOT}", f"Assets:Old -10 VTI {LATER}"
RETURNED = "Assets:Old 10 VTI {95.00 USD, 2025-01-10}"
RENAMED = f"Assets:Old 10 META {LOT}"
MERGED = "Assets:Old 5 NEWCO {200.00 USD, 2025-01-10}"
TWO = [BUY, BUY_LATER]
FIFO, NONE = ' "FIFO"', ' "NONE"'

RETURNS = "gives up VTI that Assets:Old takes back at another cost with no gain booked, as a return of capital does,"
RENAMES = "gives up VTI for META that takes its cost over, as a ticker change or a merger does,"
NO_COST = " with no cost, so Beancount reduces no lot for it."
STRICT = (
    " with a {}, which STRICT booking matches only to an account's one lot or its whole holding, and Assets:Old holds "
    "2 VTI lots."
)
NEVER = " with a {}, which NONE booking never fills from a held lot."
RETURN = "For a return of capital or a spin-off, name the lot on the old units"
MERGER = "For a ticker change or a share-for-share merger, name the lot on the old units"
CARRIED = (
    "For a ticker change or a share-for-share merger that carries the cost over, name the lot on the old units and its "
    "cost and date on the new ones"
)
CARRIED_EACH = CARRIED.replace("the lot on the old units", "each lot on its old units")
KEEP = "Keep the other postings."

SALE = "For a sale of shares held at cost, reduce the lot and price it, with a gains leg to balance:"
SWAP = (
    "For a sale of shares held at cost, price it in its lot's currency: Assets:Old holds VTI only at a cost in USD, "
    "and Beancount reduces a lot only at a price in its cost currency, not at one in META. Price the sale in USD, and "
    "the META proceeds at their USD rate, with a gains leg to balance."
)
TAKEN = "Assets:Old holds 2 VTI lots, taken here oldest first; name the lots that were exchanged if they are others."


def _advised(message: str) -> list[str]:
    advice = re.search(r"(?:capital or a spin-off|share merger)[^:']*: ('[^']*'(?:(?:, | and )'[^']*')*)\.", message)
    assert advice is not None, message
    return re.findall(r"'([^']*)'", advice[1])


def _lots(ledger: Path) -> list[str]:
    from beancount.core.data import Transaction
    from beancount.core.inventory import Inventory

    entries, errors, _ = managed_load.load_file(ledger)
    assert not errors, errors
    held = Inventory()
    for entry in entries:
        for posting in entry.postings if isinstance(entry, Transaction) else ():
            if posting.units.currency != "USD":
                held.add_position(posting)
    return sorted(map(str, held))


def _told(ledger: Path, *postings: str) -> list[str]:
    before = ledger.read_text()
    with pytest.raises(protocol.LedgerError) as refused:
        _write(ledger, *postings)
    assert ledger.read_text() == before
    return list(map(str, refused.value.details or []))


@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
@pytest.mark.parametrize(
    ("entries", "postings", "says", "kept", "held"),
    [
        (
            TWO,
            [EMPTY, RETURNED, CASH],
            f"{RETURNS}{STRICT} {RETURN}: '{JAN}'.",
            [RETURNED, CASH],
            ["10 VTI {95.00 USD, 2025-01-10}", f"10 VTI {LATER}"],
        ),
        ([BUY], [BARE, RENAMED], f"{RENAMES}{NO_COST} {MERGER}: '{JAN}'.", [RENAMED], [f"10 META {LOT}"]),
        (
            TWO,
            [EMPTY, MERGED],
            f"{RENAMES.replace('META', 'NEWCO')}{STRICT} {MERGER}: '{JAN}'.",
            [MERGED],
            ["5 NEWCO {200.00 USD, 2025-01-10}", f"10 VTI {LATER}"],
        ),
    ],
    ids=["return-of-capital", "ticker-change", "two-for-one-merger"],
)
def test_the_refusal_names_the_lot_and_following_it_books_no_sale(
    tmp_path: Path,
    entries: list[str],
    postings: list[str],
    says: str,
    kept: list[str],
    held: list[str],
    json_output: bool,
) -> None:
    content = _books(*entries)
    ledger = _ledger(tmp_path, content)

    result = _add(ledger, *postings, json_output=json_output)

    assert result.returncode == 2, result.stdout + result.stderr
    if json_output:
        error = json.loads(result.stderr)["error"]
        assert error["category"] == "usage"
        message = error["message"]
    else:
        message = " ".join(result.stderr.split()).removeprefix("Error: ")
    assert message == f"--posting 1 '{postings[0]}' {says} {KEEP} Nothing was written."
    assert ledger.read_text() == content

    followed = _add(ledger, *_advised(message), *kept)
    assert followed.returncode == 0, followed.stderr
    assert _lots(ledger) == sorted(held)
    assert _sales(ledger) == []


@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
def test_two_bare_sides_are_told_the_swap_and_then_the_ticker_change(tmp_path: Path, json_output: bool) -> None:
    ledger = _ledger(tmp_path, _books(BUY))

    result = _add(ledger, BARE, "Assets:Old 10 META", json_output=json_output)

    assert result.returncode == 1, result.stdout + result.stderr
    if json_output:
        details = json.loads(result.stderr)["error"]["details"]
        assert details[0].endswith("Transaction does not balance: (-10 VTI, 10 META)")
        assert details[1:] == [SWAP, f"{CARRIED}: '{JAN}' and '{RENAMED}'."]
        text = details[2]
    else:
        text = " ".join(result.stderr.replace("- For", "For").split())
        assert f"{SWAP} {CARRIED}: '{JAN}' and '{RENAMED}'." in text

    followed = _add(ledger, *_advised(text))
    assert followed.returncode == 0, followed.stderr
    assert _lots(ledger) == [f"10 META {LOT}"]
    assert _sales(ledger) == []


SAME_COST = _entry("2025-02-10", "Assets:Old  10 VTI {100.00 USD}", "Assets:Cash  -1000.00 USD")
WHOLE = _entry("2025-01-10", "Assets:Old  7 VTI {{1000.00 USD}}", "Assets:Cash  -1000.00 USD")
LONG = "{142.8571428571428571428571429 USD, 2025-01-10}"
NEITHER = "or 10 VTI {100.00 USD, 2025-02-10}, taken here oldest first; name the lots given up if they are others."
UNEVEN = ["Assets:Old 2 META {333.33 USD, 2025-01-10}", "Assets:Old 1 META {333.34 USD, 2025-01-10}"]
REDATED = "The new units are dated 2025-01-10, when the old ones were acquired, not 2025-06-01,"


@pytest.mark.parametrize(
    ("content", "postings", "advised", "says", "kept"),
    [
        (_books(*TWO), [EMPTY, "Assets:Old 10 VTI {95.00 USD}", CASH], [JAN, RETURNED], f"{RETURN} and its", [CASH]),
        (
            _books(*TWO),
            [EMPTY, "Assets:Old 10 VTI {145.00 USD}", CASH],
            [FEB, "Assets:Old 10 VTI {145.00 USD, 2025-02-10}"],
            RETURNS + STRICT,
            [CASH],
        ),
        (
            _books(*TWO),
            [EMPTY, "Assets:Old 10 VTI {95.00 USD, 2025-06-01}", CASH],
            [JAN, RETURNED],
            REDATED,
            [CASH],
        ),
        (_books(BUY), [BARE, RETURNED, CASH], [JAN], RETURNS + NO_COST, [RETURNED, CASH]),
        # Cash left to fill balances with any lot: the date the new units carry says which.
        (
            _books(*TWO),
            [EMPTY, RETURNED, "Assets:Cash"],
            [JAN],
            "Keep the other postings, Assets:Cash with no amount among them.",
            [RETURNED, "Assets:Cash"],
        ),
        (_books(BUY), [BARE, RETURNED, "Assets:Cash"], [JAN], RETURNS + NO_COST, [RETURNED, "Assets:Cash"]),
        (
            _books(*TWO),
            [EMPTY, "Assets:Old 10 VTI {80.00 USD, 2025-01-10}", "Assets:Old 1 SPN {200.00 USD, 2025-01-10}"],
            [JAN],
            RETURNS + STRICT,
            ["Assets:Old 10 VTI {80.00 USD, 2025-01-10}", "Assets:Old 1 SPN {200.00 USD, 2025-01-10}"],
        ),
        (
            _books(*TWO),
            [EMPTY, RETURNED, EMPTY, "Assets:Old 10 VTI {145.00 USD, 2025-02-10}", "Assets:Cash 100.00 USD"],
            [JAN, FEB],
            "name each lot on its old units:",
            [RETURNED, "Assets:Old 10 VTI {145.00 USD, 2025-02-10}", "Assets:Cash 100.00 USD"],
        ),
        (
            _books(*TWO),
            [EMPTY, RETURNED, "Assets:Cash 45.00 USD", "Expenses:Fees 5.00 USD"],
            [JAN],
            RETURNS,
            [RETURNED, "Assets:Cash 45.00 USD", "Expenses:Fees 5.00 USD"],
        ),
        # Two lots the entry balances with: it says so instead of picking one as if certain.
        (
            _books(BUY, SAME_COST),
            [EMPTY, "Assets:Old 10 VTI {95.00 USD}", CASH],
            [JAN, RETURNED],
            f"The other postings balance with 10 VTI {LOT} {NEITHER}",
            [CASH],
        ),
        (
            _books(*TWO, old=FIFO),
            [EMPTY, "Assets:Old 10 VTI {145.00 USD, 2025-02-10}", CASH],
            [FEB],
            f"with a {{}}, which FIFO booking fills from 10 VTI {LOT}, not from the lot the other postings fit.",
            ["Assets:Old 10 VTI {145.00 USD, 2025-02-10}", CASH],
        ),
        # NONE booking fills no `{}` from a held lot, and wrote a short beside it.
        (_books(BUY, old=NONE), [EMPTY, RETURNED, CASH], [JAN], RETURNS + NEVER, [RETURNED, CASH]),
        (_books(BUY, old=NONE), [EMPTY, RENAMED], [JAN], RENAMES + NEVER, [RENAMED]),
        (
            _books(*TWO),
            [EMPTY, f"Assets:Old 10 META {LATER}"],
            [FEB],
            RENAMES + STRICT,
            [f"Assets:Old 10 META {LATER}"],
        ),
        (_books(BUY), [BARE, f"Assets:New 10 META {LOT}"], [JAN], RENAMES + NO_COST, [f"Assets:New 10 META {LOT}"]),
        # Cash paid beside the shares that stays within what the lot cost.
        (
            _books(*TWO),
            [EMPTY, "Assets:Old 10 META {95.00 USD, 2025-01-10}", CASH],
            [JAN],
            RENAMES,
            ["Assets:Old 10 META {95.00 USD, 2025-01-10}", CASH],
        ),
        (
            _books(BUY),
            [BARE, RENAMED, "Assets:Cash"],
            [JAN],
            "Leave out Assets:Cash: the postings balance without it.",
            [RENAMED],
        ),
        # A total no cost per unit carries, and one typed to the cent.
        (_books(BUY), [BARE, "Assets:Old 3 META {{1000.00 USD, 2025-01-10}}"], [JAN, *UNEVEN], RENAMES + NO_COST, []),
        (_books(BUY), [BARE, "Assets:Old 3 META {333.33 USD, 2025-01-10}"], [JAN, *UNEVEN], "999.99 USD, not the", []),
        (
            _books(WHOLE, BUY_LATER),
            ["Assets:Old -7 VTI {}", "Assets:Old 5 META {200.00 USD, 2025-01-10}"],
            [f"Assets:Old -7 VTI {LONG}"],
            RENAMES + STRICT,
            ["Assets:Old 5 META {200.00 USD, 2025-01-10}"],
        ),
    ],
    ids=[
        "no-date",
        "no-date-later-lot",
        "dated-today",
        "no-cost",
        "cash-to-fill",
        "no-cost-cash-to-fill",
        "spin-off",
        "both-lots",
        "fee",
        "either-lot",
        "fifo",
        "none-booking",
        "none-booking-ticker",
        "ticker-later-lot",
        "ticker-other-account",
        "ticker-and-cash",
        "ticker-spare-cash",
        "uneven-total",
        "uneven-per-unit",
        "long-cost",
    ],
)
def test_each_refused_corporate_action_is_given_postings_that_write(
    tmp_path: Path, content: str, postings: list[str], advised: list[str], says: str, kept: list[str]
) -> None:
    ledger = _ledger(tmp_path, content)
    dates = {re.findall(r"\d{4}-\d\d-\d\d", lot)[0] for lot in _lots(ledger)}

    message = _refusal(ledger, *postings)

    assert _advised(message) == advised
    assert says in message
    assert "@" not in message and "Income:" not in message
    _write(ledger, *advised, *kept)
    held = _lots(ledger)
    assert {re.findall(r"\d{4}-\d\d-\d\d", lot)[0] for lot in held} == dates
    assert not [lot for lot in held if lot.startswith("-")]
    assert _sales(ledger) == []


AMBIGUOUS = (
    "STRICT booking matches {} only to an account's one lot or its whole holding, and Assets:Old holds 2 VTI lots. "
)
AT_COST = f"'{JAN} @ 100.00 USD' and an income account such as 'Income:Gains' with no amount."
SALE_AT_COST = f"{SALE.replace('with a gains leg to balance', 'and leave the rest as it is')} '{JAN} @ 100.00 USD'."


@pytest.mark.parametrize(
    ("content", "postings", "told", "advised"),
    [
        (_books(BUY), [BARE, "Assets:Old 5 META"], [SWAP], [JAN, "Assets:Old 5 META {200.00 USD, 2025-01-10}"]),
        (_books(BUY), [BARE, "Assets:Old 3 META"], [SWAP], [JAN, *UNEVEN]),
        (_books(*TWO), [BARE, "Assets:Old 10 META"], [SWAP], [JAN, RENAMED]),
        (_books(*TWO), [EMPTY, "Assets:Old 10 META"], [SWAP], [JAN, RENAMED]),
        (
            _books(*TWO),
            ["Assets:Old -14 VTI", "Assets:Old 7 META"],
            [SWAP],
            [
                JAN,
                f"Assets:Old -4 VTI {LATER}",
                "Assets:Old 5 META {200.00 USD, 2025-01-10}",
                "Assets:Old 2 META {300.00 USD, 2025-02-10}",
            ],
        ),
        # New units with no date may have been bought for what the lot fetched, or made of it (w1/776).
        (
            _books(*TWO),
            [EMPTY, "Assets:Old 10 META {100.00 USD}"],
            [
                "The 10 VTI given up cost 1000.00 USD, as much as the other postings add up to. If nothing was sold, "
                f"name the lot, with no price, and leave the rest as it is: '{JAN}'.",
                f"{AMBIGUOUS}{SALE_AT_COST}",
            ],
            [JAN, RENAMED],
        ),
    ],
    ids=["ratio", "uneven-ratio", "two-lots", "empty-cost", "across-lots", "new-units-undated"],
)
def test_an_exchange_that_may_be_a_sale_is_told_both(
    tmp_path: Path, content: str, postings: list[str], told: list[str], advised: list[str]
) -> None:
    ledger = _ledger(tmp_path, content)

    details = _told(ledger, *postings)

    assert details[1:-1] == told
    assert details[-1].startswith((f"{CARRIED}: ", f"{CARRIED_EACH}: "))
    assert _advised(details[-1]) == advised
    # Several lots the bare units could have left, and not the whole holding.
    assert (TAKEN in details[-1]) is (len(_lots(ledger)) > 1 and "{100.00 USD}" not in postings[1])
    _write(ledger, *advised)
    assert not [lot for lot in _lots(ledger) if lot.startswith("-")]
    assert _sales(ledger) == []


def test_a_return_of_capital_no_lot_balances_is_told_what_its_lot_cost(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books(*TWO))

    details = _told(ledger, EMPTY, RETURNED, "Assets:Cash 60.00 USD")

    # 950.00 USD of the fund and 60.00 in cash is what a sale brought in, not the cash alone.
    assert details[1] == f"{AMBIGUOUS}{SALE} {AT_COST.replace('@ 100.00', '@ 101.00')}"
    assert details[2] == (
        "If nothing was sold, as in a return of capital or a spin-off, the units given up cost what the other postings "
        f"add up to, 1010.00 USD, and no one lot held did: the nearest, 10 VTI {LOT}, cost 1000.00 USD. Correct the "
        "amounts, then name the lot on the old units."
    )


GAINS = "'Income:Gains' with no amount."
AT_180 = f"{AMBIGUOUS}{SALE} '{JAN} @ 180.00 USD' and {GAINS}"


@pytest.mark.parametrize(
    ("content", "postings", "told"),
    [
        (_books(*TWO), [EMPTY, "Assets:Cash 1800.00 USD", "Income:Gains"], AT_180),
        (_books(*TWO), [f"{EMPTY} @ 180.00 USD", RETURNED, "Assets:Cash 850.00 USD", "Income:Gains"], AT_180),
        (
            _books(*TWO),
            [EMPTY, RETURNED, "Assets:Cash 850.00 USD", "Income:Gains -800.00 USD"],
            f"{AMBIGUOUS}{SALE} '{JAN} @ 180.00 USD' and an income account such as {GAINS}",
        ),
        (
            _books(*TWO),
            [EMPTY, RETURNED, "Assets:Cash 60.00 USD", "Income:Gains -10.00 USD"],
            f"{AMBIGUOUS}{SALE} '{JAN} @ 101.00 USD' and an income account such as {GAINS}",
        ),
        (
            _books(COINS, COINS.replace("2025-01-10", "2025-02-10")),
            ["Assets:Old -0.1 BTC {} @ 60000.00 USD", "Assets:Old 2 ETH {3000.00 USD}", "Income:Gains"],
            f"{AMBIGUOUS}{SALE} 'Assets:Old -0.1 BTC {{40000.00 USD, 2025-01-10}} @ 60000.00 USD' and {GAINS}".replace(
                "2 VTI", "2 BTC"
            ),
        ),
        # Half the fund came back at what it had cost: the cash is for the other half.
        (
            _books(*TWO),
            [EMPTY, f"Assets:Old 5 VTI {LOT}", "Assets:Cash 500.00 USD"],
            f"{AMBIGUOUS}{SALE_AT_COST}",
        ),
    ],
    ids=["two-lots", "wash-sale", "buy-back-with-a-gain", "a-gain-beside-the-cash", "crypto-swap", "half-back"],
)
def test_a_sale_keeps_its_advice_word_for_word(tmp_path: Path, content: str, postings: list[str], told: str) -> None:
    ledger = _ledger(tmp_path, content)

    details = _told(ledger, *postings)

    assert "Ambiguous matches for " in details[0]
    assert details[1:] == [told]


@pytest.mark.parametrize("bought", ["1500 EUR", "3 GOLD"])
def test_units_sold_for_a_currency_are_told_no_ticker_change(tmp_path: Path, bought: str) -> None:
    gift = _entry("2025-03-10", "Assets:New  3 GOLD", "Income:Staking")
    ledger = _ledger(tmp_path, _books(BUY, gift))

    details = _told(ledger, BARE, f"Assets:Old {bought}")

    assert details[1:] == [SWAP.replace("META", bought.split()[1])]


def test_cash_to_fill_beside_new_units_with_no_date_is_told_both(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, _books(BUY))

    message = _refusal(ledger, BARE, "Assets:Old 10 VTI {95.00 USD}", "Assets:Cash")

    assert f"{SALE} 'Assets:Old -10 VTI {{}} @ PRICE USD', 'Assets:Cash PROCEEDS USD' and an income account" in message
    assert f"{RETURN} and its date on the new ones: '{JAN}' and '{RETURNED}'." in message
    _write(ledger, *_advised(message), "Assets:Cash")
    assert _lots(ledger) == ["10 VTI {95.00 USD, 2025-01-10}"]
    assert _sales(ledger) == []


@pytest.mark.parametrize(
    ("content", "postings", "held"),
    [
        (_books(BUY), [EMPTY, RENAMED], [f"10 META {LOT}"]),
        (_books(BUY), [EMPTY, RETURNED, CASH], ["10 VTI {95.00 USD, 2025-01-10}"]),
        (_books(*TWO, old=FIFO), [EMPTY, RETURNED, CASH], ["10 VTI {95.00 USD, 2025-01-10}", f"10 VTI {LATER}"]),
        (
            _books(*TWO),
            ["Assets:Old -20 VTI {}", RENAMED, f"Assets:Old 10 META {LATER}"],
            [f"10 META {LOT}", f"10 META {LATER}"],
        ),
    ],
    ids=["ticker-one-lot", "return-one-lot", "return-fifo", "ticker-whole-holding"],
)
def test_a_corporate_action_that_finds_its_lot_is_still_written(
    tmp_path: Path, content: str, postings: list[str], held: list[str]
) -> None:
    ledger = _ledger(tmp_path, content)

    _write(ledger, *postings)

    assert _lots(ledger) == sorted(held)
    assert _sales(ledger) == []


def test_bulk_rows_are_given_the_lots_left_and_partial_writes_the_rest(tmp_path: Path) -> None:
    content = _books(*TWO)
    ledger = _ledger(tmp_path, content)
    path = tmp_path / "rows.json"
    rows = [
        _row(
            "2025-06-01", ("Assets:Old", "-10 VTI {}"), ("Assets:Old", "10 VTI {95.00 USD}"), ("Assets:Cash", "50 USD")
        ),
        _row("2025-06-02", ("Expenses:Fees", "5 USD"), ("Assets:Cash", "-5 USD")),
        _row("2025-06-03", ("Assets:Old", "-10 VTI"), ("Assets:Old", "5 NEWCO {190.00 USD, 2025-01-10}")),
        _row("2025-06-04", ("Assets:Old", "-10 VTI"), ("Assets:Old", "10 META")),
    ]
    path.write_text(json.dumps(rows))
    args = ["--json", "--file", str(ledger), "add", "transactions", "--from", str(path)]

    refused = _bea(tmp_path, *args)
    assert refused.returncode == 1, refused.stdout
    details = json.loads(refused.stderr)["error"]["details"]
    assert ledger.read_text() == content
    assert [detail.split(":", 1)[0] for detail in details] == ["Row 1, postings.0", "Row 3, postings.0"]
    assert _advised(details[0]) == [JAN, RETURNED]
    # The merger is given the lot the return of capital left, at its new cost.
    assert _advised(details[1]) == ["Assets:Old -10 VTI {95.00 USD, 2025-01-10}"]
    partial = _bea(tmp_path, *args, "--partial")
    error = json.loads(partial.stderr)["error"]
    assert partial.returncode == 1, partial.stdout
    assert error["result"]["written_rows"] == [1]
    assert "VTI" not in ledger.read_text()[len(content) :]

    ledger.write_text(content)
    rows[0] = _row("2025-06-01", *[tuple(leg.split(" ", 1)) for leg in [*_advised(details[0]), CASH]])
    rows[2]["postings"][0] = dict(zip(("account", "amount"), _advised(details[1])[0].split(" ", 1), strict=True))
    path.write_text(json.dumps(rows))
    refused = _bea(tmp_path, *args)
    details = json.loads(refused.stderr)["error"]["details"]
    assert SWAP in " ".join(details)
    advised = _advised(" ".join(details))
    assert advised == [FEB, f"Assets:Old 10 META {LATER}"]

    rows[3] = _row("2025-06-04", *[tuple(leg.split(" ", 1)) for leg in advised])
    path.write_text(json.dumps(rows))
    written = _bea(tmp_path, *args)
    assert written.returncode == 0, written.stderr
    assert _lots(ledger) == sorted(["5 NEWCO {190.00 USD, 2025-01-10}", f"10 META {LATER}"])
    assert _sales(ledger) == []


def test_import_marks_the_return_of_capital_invalid_and_ask_refuses_its_preview(tmp_path: Path) -> None:
    content = _books(*TWO)
    ledger = _ledger(tmp_path, content)
    importer = IMPORTER.replace(
        "from beancount.core import amount, data\n",
        "from beancount.core import amount, data\n"
        "from beancount.core.number import MISSING\n"
        "from beancount.core.position import CostSpec\n\n"
        "OLD = CostSpec(MISSING, None, MISSING, None, None, False)\n"
        "NEW = CostSpec(Decimal('95.00'), None, 'USD', datetime.date(2025, 1, 10), None, False)\n",
    )
    importer = importer.replace('"VTI"), None, None', "currency), cost, None").replace(
        "for account, number in", "for account, number, currency, cost in"
    )
    importer = importer.replace(
        '("Assets:Old", "-4"), ("Assets:New", "4")',
        '("Assets:Old", "-10", "VTI", OLD), ("Assets:Old", "10", "VTI", NEW), ("Assets:Cash", "50.00", "USD", None)',
    )
    (tmp_path / "imp.py").write_text(importer)
    (tmp_path / "moves.txt").write_text("VTI")
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "moves.txt")]
    args += ["--config", str(tmp_path / "imp.py")]
    refusal = f"{RETURNS}{STRICT} {RETURN}: '{JAN}'. {KEEP}"

    payload = json.loads(CliRunner().invoke(app, args).stdout)
    data = payload.get("data") or payload["error"]["result"]
    assert [row["status"] for row in data["rows"]] == ["invalid"]
    assert f"'{EMPTY}' {refusal}" in data["rows"][0]["reason"]

    with pytest.raises(protocol.UsageError) as refused:
        appending.answer(ledger, _entry("2025-06-01", f"{EMPTY}  ; 5.00 a share", RETURNED, CASH), dry_run=True)
    assert str(refused.value) == f"Write rejected: {EMPTY} {refusal}"
    assert ledger.read_text() == content
