"""A coin sale whose proceeds are quoted in the coin sold is refused with postings that book its gain (w1/711).

`-0.1 BTC {} @ 70000.00 USD` beside `7000.00 USD @@ 0.1 BTC` gives the coin up
twice, by its lot and by what the cash is quoted in. Beancount filled a blank
`Income:Gains` with both halves, 3000.00 USD and -0.1 BTC, and it was written with
exit 0: a loss in the income statement, where `report capital-gains` has a gain of
4000.00 USD. It is the mirror of a purchase stated twice (w1/710).
"""

from __future__ import annotations

import json
import re
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from beancount.core.inventory import from_string
from typer.testing import CliRunner

from cli.main import app
from tests.test_twice_stated_purchase_refused import FEES, GAINS, LEFT, NOTHING_LEFT, _lists, _says
from tests.test_uncosted_fee_in_coin_refused import _balances
from tests.test_uncosted_payment_refused import (
    COINS,
    EUROS,
    IMPORTER,
    LATER,
    LATER_COINS,
    LOT,
    PLAIN_EUROS,
    SHORT,
    STAKED_MORE,
    _add,
    _books,
    _entry,
    _gains,
    _holdings,
    _ledger,
    _refusal,
    _row,
    _write,
)
from tests.test_uncosted_sale_refused import _bea

SOLD = "Assets:Exchange -0.1 BTC"
PRICED = f"{SOLD} {{}} @ 70000.00 USD"
AT_COST = f"{SOLD} {{30000.00 USD}}"
EMPTY = f"{SOLD} {{}}"
NAMED = f"{SOLD} {LOT} @ 70000.00 USD"
CASH = "Assets:Cash 7000.00 USD @@ 0.1 BTC"
PAID = "Assets:Cash 7000.00 USD"
CASH_NET = "Assets:Cash 6930.00 USD @@ 0.099 BTC"  # with 0.001 BTC kept as a fee
PAID_NET = "Assets:Cash 6930.00 USD"
FEE_PAID = f"{FEES} 70.00 USD"
THIRD = "Assets:Cash 1000.00 USD @@ 0.03 BTC"  # 33333.33... each
WHY = "is quoted in {coin} that {account} already gives up at a cost in USD. That states the sale twice, and Beancount "
COIN_WHY = WHY.format(coin="BTC", account="Assets:Exchange")
FILLED = "balanced it by filling {blank}, which was given no amount, with both: {units}."
GAINS_FILLED = FILLED.format(blank=GAINS, units="-0.1 BTC and 3000.00 USD")
NO_LOT = "reads the {} of a sale with no price as a cost in BTC, which no lot has."
DROP = "Drop the BTC price from '{leg}', which is already in USD (the price makes it weigh BTC)."
DROP_TWO = "Drop the BTC price from '{one}' and '{two}', which are already in USD (the price makes them weigh BTC)."
IN_DOLLARS = "Write the other postings in BTC, and what is quoted in it, in USD instead: {legs}."
FORM = "For a sale of shares held at cost, reduce the lot and price it, with a gains leg to balance: "
TAKES = LEFT.format(account=GAINS, left="-4000.00")
GAINS_TAKES = LEFT.format(account="The gains leg", left="{left}")
STRICT = (
    "STRICT booking matches {} only to an account's one lot or its whole holding, and Assets:Exchange holds 2 BTC lots."
)
NEVER_FILLS = "NONE booking never fills {} from a held lot, so a sale names the lot it reduces"
FREE_COINS = _entry("2025-01-10", "Assets:Exchange  0.5 BTC {0 USD}", "Income:Staking  0.00 USD")
OTHER_PLAIN = _entry("2025-01-15", "Assets:Other  0.2 BTC", "Income:Staking  -0.2 BTC")
FIFO, LIFO, NONE = ' "FIFO"', ' "LIFO"', ' "NONE"'


def _form(*legs: str, gains: str = f"'{GAINS}'") -> str:
    """The sale form with these postings, `gains` the income one it ends in."""
    return f"{FORM}{', '.join(f"'{leg}'" for leg in legs)} and {gains} with no amount."


NEW_GAINS = f"an income account such as '{GAINS}'"
ROWS = {
    "priced": (PRICED, f"{GAINS_FILLED} {DROP.format(leg=PAID)} {TAKES}"),
    "lot-with-no-price": (AT_COST, f"{GAINS_FILLED} {DROP.format(leg=PAID)} {_form(NAMED)} {TAKES}"),
    "empty-with-no-price": (EMPTY, f"{NO_LOT} {DROP.format(leg=PAID)} {_form(PRICED)} {TAKES}"),
}


@pytest.mark.parametrize("json_output", [False, True], ids=["text", "json"])
@pytest.mark.parametrize("booking", ["", FIFO], ids=["strict", "fifo"])
@pytest.mark.parametrize("row", ROWS)
def test_a_sale_stated_twice_is_refused(tmp_path: Path, row: str, booking: str, json_output: bool) -> None:
    sold, says = ROWS[row]
    content = _books(COINS, booking=booking)
    ledger = _ledger(tmp_path, content)

    result = _add(ledger, sold, CASH, GAINS, json_output=json_output)

    assert _says(result, json_output) == f"--posting 2 '{CASH}' {COIN_WHY}{says} Nothing was written."
    assert ledger.read_text() == content


@pytest.mark.parametrize("sold", [PRICED, NAMED], ids=["empty", "lot"])
def test_both_pieces_of_advice_book_the_reports_gain(tmp_path: Path, sold: str) -> None:
    ledger = _ledger(tmp_path, _books(COINS))

    result = _add(ledger, sold, PAID, GAINS)

    assert result.returncode == 0, result.stderr
    assert _balances(ledger) == {"Assets:Cash": "7000.00 USD", GAINS: "-4000.00 USD"}
    assert _gains(ledger) == (Decimal("4000"), ["2025-01-10"])
    assert _holdings(ledger) == {"Assets:Exchange": [f"0.4 BTC {LOT}"]}


# Each entry, what the refusal says to do about it, the entry that makes of it, what that books, and the gain.
@pytest.mark.parametrize(
    ("content", "postings", "advice", "corrected", "balances", "gain"),
    [
        # Several lots.
        (
            _books(COINS, LATER_COINS, booking=LIFO),
            [PRICED, CASH, GAINS],
            f"{DROP.format(leg=PAID)} {LEFT.format(account=GAINS, left='-3000.00')}",
            [PRICED, PAID, GAINS],
            {"Assets:Cash": "7000.00 USD", GAINS: "-3000.00 USD"},
            "3000",
        ),
        (
            _books(COINS, LATER_COINS, booking=FIFO),
            ["Assets:Exchange -0.6 BTC {}", "Assets:Cash 42000.00 USD @@ 0.6 BTC", GAINS],
            f"{DROP.format(leg='Assets:Cash 42000.00 USD')} {_form('Assets:Exchange -0.6 BTC {} @ 70000.00 USD')} "
            f"{LEFT.format(account=GAINS, left='-23000.00')}",
            ["Assets:Exchange -0.6 BTC {} @ 70000.00 USD", "Assets:Cash 42000.00 USD", GAINS],
            {"Assets:Cash": "42000.00 USD", GAINS: "-23000.00 USD"},
            "23000",
        ),
        (
            _books(COINS, LATER_COINS),
            ["Assets:Exchange -0.6 BTC {}", "Assets:Cash 42000.00 USD @@ 0.6 BTC", GAINS],
            f"{DROP.format(leg='Assets:Cash 42000.00 USD')} {STRICT} "
            + _form(
                f"Assets:Exchange -0.5 BTC {LOT} @ 70000.00 USD", f"Assets:Exchange -0.1 BTC {LATER} @ 70000.00 USD"
            )
            + f" {LEFT.format(account=GAINS, left='-23000.00')}",
            [
                f"Assets:Exchange -0.5 BTC {LOT} @ 70000.00 USD",
                f"Assets:Exchange -0.1 BTC {LATER} @ 70000.00 USD",
                "Assets:Cash 42000.00 USD",
                GAINS,
            ],
            {"Assets:Cash": "42000.00 USD", GAINS: "-23000.00 USD"},
            "23000",
        ),
        # A price that does not divide is a total for each lot, and they add up to what was paid.
        (
            _books(COINS, LATER_COINS),
            [
                "Assets:Exchange -0.01 BTC {30000.00 USD}",
                "Assets:Exchange -0.02 BTC {40000.00 USD}",
                THIRD,
                GAINS,
            ],
            f"{DROP.format(leg='Assets:Cash 1000.00 USD')} "
            + _form(
                f"Assets:Exchange -0.01 BTC {LOT} @@ 333.33 USD", f"Assets:Exchange -0.02 BTC {LATER} @@ 666.67 USD"
            )
            + f" {LEFT.format(account=GAINS, left='100.00')}",
            [
                f"Assets:Exchange -0.01 BTC {LOT} @@ 333.33 USD",
                f"Assets:Exchange -0.02 BTC {LATER} @@ 666.67 USD",
                "Assets:Cash 1000.00 USD",
                GAINS,
            ],
            {"Assets:Cash": "1000.00 USD", GAINS: "100.00 USD"},
            "-100",
        ),
        (
            _books(COINS),
            ["Assets:Exchange -0.03 BTC {}", THIRD, GAINS],
            f"{DROP.format(leg='Assets:Cash 1000.00 USD')} {_form('Assets:Exchange -0.03 BTC {} @@ 1000.00 USD')} "
            f"{LEFT.format(account=GAINS, left='-100.00')}",
            ["Assets:Exchange -0.03 BTC {} @@ 1000.00 USD", "Assets:Cash 1000.00 USD", GAINS],
            {"Assets:Cash": "1000.00 USD", GAINS: "-100.00 USD"},
            "100",
        ),
        # A fee stated in the coin is given its value, and one left blank is told it.
        (
            _books(COINS),
            [PRICED, CASH_NET, f"{FEES} 0.001 BTC", GAINS],
            f"{IN_DOLLARS.format(legs=f"'{FEE_PAID}' and '{PAID_NET}'")} {TAKES}",
            [PRICED, FEE_PAID, PAID_NET, GAINS],
            {FEES: "70.00 USD", "Assets:Cash": "6930.00 USD", GAINS: "-4000.00 USD"},
            "4000",
        ),
        (
            _books(COINS),
            [AT_COST, CASH_NET, f"{FEES} 0.001 BTC", GAINS],
            f"{IN_DOLLARS.format(legs=f"'{FEE_PAID}' and '{PAID_NET}'")} {_form(NAMED)} {TAKES}",
            [NAMED, FEE_PAID, PAID_NET, GAINS],
            {FEES: "70.00 USD", "Assets:Cash": "6930.00 USD", GAINS: "-4000.00 USD"},
            "4000",
        ),
        (
            _books(COINS),
            ["Assets:Exchange -0.0303 BTC {30000.00 USD}", THIRD, f"{FEES} 0.0003 BTC", GAINS],
            f"{IN_DOLLARS.format(legs=f"'{FEES} 10.00 USD' and 'Assets:Cash 1000.00 USD'")} "
            f"{_form(f'Assets:Exchange -0.0303 BTC {LOT} @@ 1010.00 USD')} "
            f"{LEFT.format(account=GAINS, left='-101.00')}",
            [
                f"Assets:Exchange -0.0303 BTC {LOT} @@ 1010.00 USD",
                f"{FEES} 10.00 USD",
                "Assets:Cash 1000.00 USD",
                GAINS,
            ],
            {FEES: "10.00 USD", "Assets:Cash": "1000.00 USD", GAINS: "-101.00 USD"},
            "101",
        ),
        (
            _books(COINS),
            [EMPTY, CASH_NET, FEES],
            f"{DROP.format(leg=PAID_NET)} {_form(PRICED, FEE_PAID, gains=NEW_GAINS)} "
            f"{GAINS_TAKES.format(left='-4000.00')}",
            [PRICED, PAID_NET, FEE_PAID, GAINS],
            {FEES: "70.00 USD", "Assets:Cash": "6930.00 USD", GAINS: "-4000.00 USD"},
            "4000",
        ),
        (
            _books(COINS),
            [PRICED, CASH_NET, FEES, f"{GAINS} -4000.00 USD"],
            f"{DROP.format(leg=PAID_NET)} {LEFT.format(account=FEES, left='70.00')}",
            [PRICED, PAID_NET, FEES, f"{GAINS} -4000.00 USD"],
            {FEES: "70.00 USD", "Assets:Cash": "6930.00 USD", GAINS: "-4000.00 USD"},
            "4000",
        ),
        # A dollar fee is in neither quote: the gain stated in money gives the price.
        (
            _books(COINS),
            [AT_COST, "Assets:Cash 6995.00 USD @@ 0.1 BTC", FEES, f"{GAINS} -4000.00 USD"],
            f"{DROP.format(leg='Assets:Cash 6995.00 USD')} {_form(NAMED, f'{FEES} 5.00 USD')} "
            f"{GAINS_TAKES.format(left='-4000.00')}",
            [NAMED, "Assets:Cash 6995.00 USD", f"{FEES} 5.00 USD", GAINS],
            {FEES: "5.00 USD", "Assets:Cash": "6995.00 USD", GAINS: "-4000.00 USD"},
            "4000",
        ),
        (
            _books(COINS),
            [PRICED, CASH, FEES, f"{GAINS} -4000.00 USD"],
            f"{DROP.format(leg=PAID)} {NOTHING_LEFT.format(account=FEES)}",
            [PRICED, PAID, f"{GAINS} -4000.00 USD"],
            {"Assets:Cash": "7000.00 USD", GAINS: "-4000.00 USD"},
            "4000",
        ),
        # The cash is the blank one, all of it or half.
        (
            _books(COINS),
            [PRICED, "Assets:Cash", f"{FEE_PAID} @@ 0.001 BTC", f"{GAINS} -4000.00 USD"],
            f"{DROP.format(leg=FEE_PAID)} {LEFT.format(account='Assets:Cash', left='6930.00')}",
            [PRICED, "Assets:Cash", FEE_PAID, f"{GAINS} -4000.00 USD"],
            {FEES: "70.00 USD", "Assets:Cash": "6930.00 USD", GAINS: "-4000.00 USD"},
            "4000",
        ),
        (
            _books(COINS),
            [AT_COST, "Assets:Cash", f"{FEE_PAID} @@ 0.001 BTC"],
            f"{DROP.format(leg=FEE_PAID)} {_form(NAMED, PAID_NET, gains=NEW_GAINS)} "
            f"{GAINS_TAKES.format(left='-4000.00')}",
            [NAMED, PAID_NET, FEE_PAID, GAINS],
            {FEES: "70.00 USD", "Assets:Cash": "6930.00 USD", GAINS: "-4000.00 USD"},
            "4000",
        ),
        (
            _books(COINS),
            [EMPTY, "Assets:Cash", "Expenses:Food 3500.00 USD @@ 0.05 BTC", f"{GAINS} -4000.00 USD"],
            f"{DROP.format(leg='Expenses:Food 3500.00 USD')} {_form(PRICED, 'Assets:Cash 3500.00 USD')} "
            f"{GAINS_TAKES.format(left='-4000.00')}",
            [PRICED, "Assets:Cash 3500.00 USD", "Expenses:Food 3500.00 USD", GAINS],
            {"Expenses:Food": "3500.00 USD", "Assets:Cash": "3500.00 USD", GAINS: "-4000.00 USD"},
            "4000",
        ),
        (
            _books(COINS),
            [AT_COST, "Assets:Cash 3500.00 USD @@ 0.05 BTC", "Expenses:Food 3500.00 USD @@ 0.05 BTC", GAINS],
            f"{DROP_TWO.format(one='Assets:Cash 3500.00 USD', two='Expenses:Food 3500.00 USD')} {_form(NAMED)} {TAKES}",
            [NAMED, "Assets:Cash 3500.00 USD", "Expenses:Food 3500.00 USD", GAINS],
            {"Expenses:Food": "3500.00 USD", "Assets:Cash": "3500.00 USD", GAINS: "-4000.00 USD"},
            "4000",
        ),
        # Other lots: at a loss, that cost nothing, in an account that matches none, and euros.
        (
            _books(COINS),
            [f"{EMPTY} @ 20000.00 USD", "Assets:Cash 2000.00 USD @@ 0.1 BTC", GAINS],
            f"{DROP.format(leg='Assets:Cash 2000.00 USD')} {LEFT.format(account=GAINS, left='1000.00')}",
            [f"{EMPTY} @ 20000.00 USD", "Assets:Cash 2000.00 USD", GAINS],
            {"Assets:Cash": "2000.00 USD", GAINS: "1000.00 USD"},
            "-1000",
        ),
        (
            _books(FREE_COINS),
            [EMPTY, CASH, GAINS],
            f"{DROP.format(leg=PAID)} {_form(PRICED)} {LEFT.format(account=GAINS, left='-7000.00')}",
            [PRICED, PAID, GAINS],
            {"Assets:Cash": "7000.00 USD", GAINS: "-7000.00 USD"},
            "7000",
        ),
        (
            _books(COINS, booking=NONE),
            [f"{SOLD} {LOT}", CASH, GAINS],
            f"{DROP.format(leg=PAID)} {_form(NAMED)} {TAKES}",
            [NAMED, PAID, GAINS],
            {"Assets:Cash": "7000.00 USD", GAINS: "-4000.00 USD"},
            "4000",
        ),
        (
            _books(EUROS),
            ["Assets:Euros -1000.00 EUR {}", "Assets:Cash 1100.00 USD @@ 1000.00 EUR", GAINS],
            f"{DROP.format(leg='Assets:Cash 1100.00 USD').replace('BTC', 'EUR')} "
            f"{_form('Assets:Euros -1000.00 EUR {} @ 1.10 USD')} {LEFT.format(account=GAINS, left='-50.00')}",
            ["Assets:Euros -1000.00 EUR {} @ 1.10 USD", "Assets:Cash 1100.00 USD", GAINS],
            {"Assets:Cash": "1100.00 USD", GAINS: "-50.00 USD"},
            "50",
        ),
        # Coin beside the lot: paid for with it, moved, and bought or sold for cash of its own, which stays as it is.
        (
            _books(COINS, OTHER_PLAIN),
            [AT_COST, "Assets:Other -0.05 BTC", "Assets:Cash 10500.00 USD @@ 0.15 BTC", GAINS],
            f"{IN_DOLLARS.format(legs="'Assets:Other -0.05 BTC @ 70000.00 USD' and 'Assets:Cash 10500.00 USD'")} "
            f"{_form(NAMED)} {TAKES}",
            [NAMED, "Assets:Other -0.05 BTC @ 70000.00 USD", "Assets:Cash 10500.00 USD", GAINS],
            {"Assets:Cash": "10500.00 USD", GAINS: "-4000.00 USD"},
            "4000",
        ),
        (
            _books(COINS),
            [AT_COST, "Assets:Other 0.02 BTC", "Assets:Cash 5600.00 USD @@ 0.08 BTC", GAINS],
            f"{DROP.format(leg='Assets:Cash 5600.00 USD')} "
            + _form(
                f"Assets:Exchange -0.08 BTC {LOT} @ 70000.00 USD",
                f"Assets:Exchange -0.02 BTC {LOT}",
                f"Assets:Other 0.02 BTC {LOT}",
            )
            + f" {LEFT.format(account=GAINS, left='-3200.00')}",
            [
                f"Assets:Exchange -0.08 BTC {LOT} @ 70000.00 USD",
                f"Assets:Exchange -0.02 BTC {LOT}",
                f"Assets:Other 0.02 BTC {LOT}",
                "Assets:Cash 5600.00 USD",
                GAINS,
            ],
            {"Assets:Cash": "5600.00 USD", GAINS: "-3200.00 USD"},
            "3200",
        ),
        (
            _books(COINS),
            [AT_COST, CASH, "Assets:Other 0.2 BTC", "Assets:Cash -14000.00 USD @@ 0.2 BTC", GAINS],
            f"{DROP.format(leg=PAID)} {_form(NAMED)} {TAKES}",
            [NAMED, PAID, "Assets:Other 0.2 BTC", "Assets:Cash -14000.00 USD @@ 0.2 BTC", GAINS],
            {"Assets:Cash": "-7000.00 USD", GAINS: "-4000.00 USD"},
            "4000",
        ),
        (
            _books(COINS),
            [PRICED, CASH, "Income:Staking -0.01 BTC", "Assets:Cash 700.00 USD @@ 0.01 BTC", GAINS],
            f"{DROP.format(leg=PAID)} {TAKES}",
            [PRICED, PAID, "Income:Staking -0.01 BTC", "Assets:Cash 700.00 USD @@ 0.01 BTC", GAINS],
            {"Assets:Cash": "7700.00 USD", "Income:Staking": "-0.01 BTC", GAINS: "-4000.00 USD"},
            "4000",
        ),
    ],
    ids=[
        "lifo",
        "fifo-two-lots",
        "strict-two-lots",
        "two-lots-repeating",
        "repeating",
        "fee-in-coin",
        "fee-in-coin-and-no-price",
        "fee-in-coin-repeating",
        "fee-blank",
        "fee-blank-gain-stated",
        "fee-in-dollars-blank",
        "fee-blank-nothing-left",
        "cash-blank",
        "cash-blank-and-no-price",
        "half-the-cash-blank",
        "two-payments",
        "loss",
        "free-coins",
        "none-booking-with-the-lot",
        "euros",
        "coin-with-no-cost-too",
        "part-moved",
        "more-coin-bought-beside",
        "rewards-sold-beside",
    ],
)
def test_the_advice_writes_and_the_gain_is_the_reports(
    tmp_path: Path,
    content: str,
    postings: list[str],
    advice: str,
    corrected: list[str],
    balances: dict[str, str],
    gain: str,
) -> None:
    ledger = _ledger(tmp_path, content)

    message = _refusal(ledger, *postings)

    assert message.endswith(advice)
    assert re.fullmatch(
        r".* That states the sale twice, and Beancount (balanced it by filling \S+, which was given no amount, with "
        r"(both: \S+ \S+ and \S+ USD|\S+ BTC)|reads the \{\} of a sale with no price as a cost in \S+, which no lot "
        r"has)\. ",
        message.removesuffix(advice),
    )
    _write(ledger, *corrected)
    assert _balances(ledger) == balances
    assert abs(_gains(ledger)[0] - Decimal(gain)) < Decimal("0.01")  # The report rounds a basis to the cent.


@pytest.mark.parametrize(("sold", "form"), [(PRICED, ""), (AT_COST, _form(NAMED)), (EMPTY, _form(PRICED))], ids=ROWS)
def test_a_forgotten_fee_is_named(tmp_path: Path, sold: str, form: str) -> None:
    ledger = _ledger(tmp_path, _books(COINS))

    message = _refusal(ledger, sold, CASH_NET, GAINS)

    takes = LEFT.format(account=GAINS, left="-3930.00")
    assert message.endswith(
        f"{' '.join(filter(None, [DROP.format(leg=PAID_NET), form, takes]))} That is 70.00 USD less than the gain at "
        f"the sale's price: for a fee, add '{FEE_PAID}'."
    )
    _write(ledger, PRICED, PAID_NET, FEE_PAID, GAINS)
    assert _gains(ledger)[0] == Decimal("4000")


@pytest.mark.parametrize(
    ("content", "postings", "books"),
    [
        # The gains leg of a sale stated once.
        (_books(COINS), [PRICED, PAID, GAINS], {GAINS: "-4000.00 USD"}),
        (
            _books(COINS, LATER_COINS, booking=FIFO),
            ["Assets:Exchange -0.6 BTC {} @ 70000.00 USD", "Assets:Cash 41995.00 USD", f"{FEES} 5.00 USD", GAINS],
            {GAINS: "-23000.00 USD"},
        ),
        (
            _books(COINS, LATER_COINS, booking=LIFO),
            [PRICED, "Assets:Cash 6995.00 USD", f"{FEES} 5.00 USD", GAINS],
            {GAINS: "-3000.00 USD"},
        ),
        (_books(COINS), [PRICED, f"{FEES} 0.001 BTC @ 70000.00 USD", PAID_NET, GAINS], {GAINS: "-4000.00 USD"}),
        (_books(COINS, booking=NONE), [NAMED, PAID, GAINS], {GAINS: "-4000.00 USD"}),
        # Proceeds in another currency, and a swap, both in the lot's.
        (_books(COINS), [PRICED, "Assets:Euros 6500.00 EUR @@ 7000.00 USD", GAINS], {GAINS: "-4000.00 USD"}),
        (
            _books(COINS),
            [f"{EMPTY} @ 60000.00 USD", "Assets:Stock 2 ETH {3000.00 USD}", GAINS],
            {GAINS: "-3000.00 USD"},
        ),
        # Every amount is stated, and they balance.
        (
            _books(COINS),
            [PRICED, CASH, f"{GAINS} 3000.00 USD", f"{GAINS} -0.1 BTC"],
            {GAINS: "3000.00 USD, -0.1 BTC"},
        ),
        # A trading account takes two currencies on purpose.
        (_books(STAKED_MORE), [PAID, SOLD, "Equity:Opening"], {"Equity:Opening": "-7000.00 USD, 0.1 BTC"}),
        (
            _books(COINS),
            [NAMED, PAID, "Assets:Euros 10.00 EUR", "Equity:Opening"],
            {"Equity:Opening": "-4000.00 USD, -10.00 EUR"},
        ),
        # A sale beside another deal, which is quoted in the coin.
        (
            _books(COINS),
            [PRICED, PAID, "Assets:Other 0.05 BTC", "Assets:Cash -3500.00 USD @@ 0.05 BTC", GAINS],
            {GAINS: "-4000.00 USD", "Assets:Cash": "3500.00 USD"},
        ),
        (
            _books(COINS),
            [PRICED, PAID, "Assets:Other", "Assets:Cash -3500.00 USD @@ 0.05 BTC", f"{GAINS} -4000.00 USD"],
            {GAINS: "-4000.00 USD", "Assets:Cash": "3500.00 USD"},
        ),
        (
            _books(COINS),
            [PRICED, PAID, "Assets:Other 0.05 BTC {70000.00 USD}", "Assets:Cash -3500.00 USD", GAINS],
            {GAINS: "-4000.00 USD", "Assets:Cash": "3500.00 USD"},
        ),
        (
            _books(COINS),
            [PRICED, PAID, "Income:Staking", "Assets:Cash 14000.00 USD @@ 0.2 BTC", f"{GAINS} -4000.00 USD"],
            {"Income:Staking": "-0.2 BTC", GAINS: "-4000.00 USD"},
        ),
        (
            _books(COINS, PLAIN_EUROS),
            [PRICED, PAID, "Expenses:Food 20.00 EUR", "Assets:Cash -22.00 USD @@ 20.00 EUR", GAINS],
            {GAINS: "-4000.00 USD", "Assets:Cash": "6978.00 USD"},
        ),
        # A move and a sale in one.
        (
            _books(COINS),
            [
                f"{SOLD} {LOT}",
                f"Assets:Other 0.1 BTC {LOT}",
                f"Assets:Exchange -0.05 BTC {LOT} @ 70000.00 USD",
                "Assets:Cash 3500.00 USD",
                GAINS,
            ],
            {GAINS: "-2000.00 USD"},
        ),
        # A short, and its cover.
        (_books(), [f"{SOLD} {{70000.00 USD}}", PAID], {"Assets:Cash": "7000.00 USD"}),
        (
            _books(SHORT),
            ["Assets:Exchange 0.1 BTC {} @ 20000.00 USD", "Assets:Cash -2005.00 USD", f"{FEES} 5.00 USD", GAINS],
            {"Assets:Cash": "-2005.00 USD", FEES: "5.00 USD"},
        ),
    ],
    ids=[
        "sale",
        "fifo-with-a-fee",
        "lifo-with-a-fee",
        "fee-in-coin-priced",
        "none-booking",
        "proceeds-in-euros",
        "swap",
        "every-amount-stated",
        "trading",
        "trading-at-cost",
        "coin-bought",
        "coin-bought-blank",
        "coin-bought-at-cost",
        "rewards-sold-blank",
        "euros-spent",
        "move-and-sale",
        "short",
        "cover",
    ],
)
def test_an_entry_that_states_nothing_twice_is_still_written(
    tmp_path: Path, content: str, postings: list[str], books: dict[str, str]
) -> None:
    ledger = _ledger(tmp_path, content)

    result = _add(ledger, *postings)

    assert result.returncode == 0, result.stderr
    booked = _balances(ledger)
    assert {account: from_string(booked[account]) for account in books} == {
        account: from_string(units) for account, units in books.items()
    }


@pytest.mark.parametrize(
    ("content", "postings", "says"),
    [
        (
            _lists(_books(COINS), GAINS, "USD"),
            [PRICED, CASH, GAINS],
            f"{GAINS} was given no amount, so Beancount filled in BTC from the other legs. If it was charged in USD, "
            f"drop the BTC price from '{PAID}', which is already in USD (the price makes it weigh BTC)",
        ),
        (
            _books(COINS, LATER_COINS),
            [PRICED, CASH, GAINS],
            f'Ambiguous matches for "-0.1 BTC {{}}": 0.5 BTC {LOT}, 0.5 BTC {LATER}',
        ),
        (
            _books(COINS),
            ["Assets:Exchange -0.6 BTC {}", "Assets:Cash 42000.00 USD @@ 0.6 BTC", GAINS],
            "No position matches -0.6 BTC {} in Assets:Exchange",
        ),
        (
            _books(),
            [EMPTY, CASH, GAINS],
            'Assets:Exchange holds no BTC on 2025-06-01, so "-0.1 BTC {}" has no lot to sell.',
        ),
        # `{}` matches no lot there, whatever the cash is quoted in (w1/473).
        (_books(COINS, booking=NONE), [EMPTY, CASH, GAINS], NEVER_FILLS),
        (_books(COINS, booking=NONE), [PRICED, CASH, GAINS], NEVER_FILLS),
    ],
    ids=[
        "gains-account-in-dollars-only",
        "ambiguous-lots",
        "more-than-held",
        "no-lots",
        "none-booking",
        "none-booking-priced",
    ],
)
def test_other_refusals_keep_their_words(tmp_path: Path, content: str, postings: list[str], says: str) -> None:
    ledger = _ledger(tmp_path, content)

    result = _add(ledger, *postings)

    assert result.returncode == 1, result.stdout
    message = " ".join(result.stderr.split())
    assert says in message
    assert "states the sale twice" not in message
    assert ledger.read_text() == content


def test_bulk_rows_are_refused_per_row_and_partial_writes_the_rest(tmp_path: Path) -> None:
    content = _books(COINS)
    ledger = _ledger(tmp_path, content)
    rows = tmp_path / "rows.json"
    cash, gains = ("Assets:Cash", "7000.00 USD @@ 0.1 BTC"), (GAINS, None)
    lots = ["{} @ 70000.00 USD", "{30000.00 USD}", "{}"]
    written = [
        _row("2025-06-01", ("Expenses:Food", "20.00 EUR"), (FEES, "5.00 USD"), ("Assets:Cash", None)),
        *(
            _row(f"2025-06-0{day}", ("Assets:Exchange", f"-0.1 BTC {lot}"), cash, gains)
            for day, lot in enumerate(lots, 2)
        ),
        _row("2025-06-05", gains, ("Assets:Cash", "7000.00 USD"), ("Assets:Exchange", "-0.1 BTC {} @ 70000.00 USD")),
    ]
    rows.write_text(json.dumps(written))
    args = ["--json", "--file", str(ledger), "add", "transactions", "--from", str(rows)]

    whole = _bea(tmp_path, *args)

    assert whole.returncode == 1, whole.stdout
    assert json.loads(whole.stderr)["error"]["details"] == [
        f"Row {row}, postings.1: '{CASH}' {COIN_WHY}{says}" for row, (_, says) in enumerate(ROWS.values(), 2)
    ]
    assert ledger.read_text() == content

    partial = _bea(tmp_path, *args, "--partial")

    error = json.loads(partial.stderr)["error"]
    assert partial.returncode == 1, partial.stdout
    assert error["message"] == "Added 2 of 5 transactions; 3 rows were rejected."
    assert error["result"]["written_rows"] == [0, 4]
    assert "@@" not in ledger.read_text()[len(content) :]
    assert _gains(ledger) == (Decimal("4000"), ["2025-01-10"])


@pytest.mark.parametrize("row", ROWS)
def test_import_marks_the_sale_invalid(tmp_path: Path, row: str) -> None:
    sold, says = ROWS[row]
    content = _books(COINS)
    ledger = _ledger(tmp_path, content)
    (tmp_path / "imp.py").write_text(IMPORTER)
    (tmp_path / "swap.txt").write_text(_entry("2025-06-01", sold, CASH, GAINS, narration="Sell"))
    args = ["--json", "--no-input", "--file", str(ledger), "import", str(tmp_path / "swap.txt")]
    args += ["--config", str(tmp_path / "imp.py")]
    runner = CliRunner()

    payload: dict[str, Any] = json.loads(runner.invoke(app, args).stdout)

    [marked] = (payload.get("data") or payload["error"]["result"])["rows"]
    assert marked["status"] == "invalid"
    assert f"{COIN_WHY}{says}" in marked["reason"]
    assert runner.invoke(app, [*args, "--apply"]).exit_code == 1
    assert ledger.read_text() == content
